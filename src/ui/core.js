/**
 * @fileoverview Núcleo da interface: utilitários, estado, ciclo de alteração (commit)
 * e despachante de ações por delegação de eventos.
 *
 * Nenhum HTML usa `onclick`/`onchange` inline: os elementos declaram `data-action`,
 * `data-change`, `data-input`, `data-submit` ou `data-enter`, e um único ouvinte por tipo
 * de evento encaminha para o handler registrado. Isso permite uma Content-Security-Policy
 * sem 'unsafe-inline' e impede que dados (IDs, títulos) virem código.
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Scoring, Gamification, Repository, Charts } = SP;
    const UI = (SP.UI = SP.UI || {});

    // =====================================================================
    // UTILITÁRIOS
    // =====================================================================
    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function todayIso(ref) {
        const d = ref ? new Date(ref) : new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function addDays(day, delta) {
        const [y, m, d] = day.split('-').map(Number);
        return todayIso(new Date(y, m - 1, d + delta));
    }

    function dayDiff(fromDay, toDay) {
        const [y1, m1, d1] = fromDay.split('-').map(Number);
        const [y2, m2, d2] = toDay.split('-').map(Number);
        return Math.round((new Date(y2, m2 - 1, d2) - new Date(y1, m1 - 1, d1)) / 86400000);
    }

    /** "Hoje", "Amanhã", "Ontem" ou "seg., 01/12". */
    function formatDayLabel(day) {
        const diff = dayDiff(todayIso(), day);
        if (diff === 0) return 'Hoje';
        if (diff === 1) return 'Amanhã';
        if (diff === -1) return 'Ontem';
        const [y, m, d] = day.split('-').map(Number);
        const dt = new Date(y, m - 1, d);
        const weekday = dt.toLocaleDateString('pt-BR', { weekday: 'short' });
        return `${weekday} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
    }

    function formatDateBR(day) {
        const [y, m, d] = day.split('-');
        return `${d}/${m}/${y}`;
    }

    function formatHumanDeadline(daysUntilDeadline, deadlineStr) {
        if (daysUntilDeadline < 0) return `Atrasado ${Math.abs(daysUntilDeadline)}d (${deadlineStr})`;
        if (daysUntilDeadline === 0) return `Hoje (${deadlineStr})`;
        if (daysUntilDeadline === 1) return `Amanhã (${deadlineStr})`;
        return `Em ${daysUntilDeadline} dias (${deadlineStr})`;
    }

    function formatScore(n) {
        return Number(n || 0).toFixed(2).replace('.', ',');
    }

    function debounce(fn, ms) {
        let t = null;
        const wrapped = (...args) => {
            clearTimeout(t);
            t = setTimeout(() => fn(...args), ms);
        };
        wrapped.cancel = () => clearTimeout(t);
        return wrapped;
    }

    function downloadFile(filename, content, mime) {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function announce(message, assertive) {
        if (window.SmartPlannerA11y) window.SmartPlannerA11y.announce(message, assertive);
    }

    /** Aplica larguras de barras de progresso via CSSOM (permitido pela CSP, ao contrário de style="..."). */
    function applyProgressWidths(root) {
        (root || document).querySelectorAll('[data-progress]').forEach((el) => {
            const pct = Math.max(0, Math.min(100, Number(el.getAttribute('data-progress')) || 0));
            el.style.width = `${pct}%`;
        });
    }

    let toastTimer = null;
    /**
     * @param {string} msg
     * @param {'success'|'info'|'warning'|'error'} [type]
     * @param {boolean} [allowUndo]
     */
    function showToast(msg, type = 'success', allowUndo = false) {
        document.getElementById('activeSmartToast')?.remove();
        clearTimeout(toastTimer);

        const toast = document.createElement('div');
        toast.id = 'activeSmartToast';
        toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
        toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
        const accent = { success: 'border-emerald-500', info: 'border-slate-600', warning: 'border-amber-500', error: 'border-rose-500' }[type] || 'border-slate-600';
        toast.className = `toast fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-sm bg-slate-900 text-white text-xs px-4 py-3 rounded-xl shadow-lg z-[80] flex items-center gap-3 border-l-4 ${accent}`;
        toast.innerHTML = `
            <span class="flex-1">${escapeHtml(msg)}</span>
            ${allowUndo && state.undoStack.length > 0 ? '<button type="button" data-action="undoFromToast" class="text-amber-300 font-semibold hover:underline flex-shrink-0">Desfazer</button>' : ''}
            <button type="button" data-action="dismissToast" class="text-slate-400 hover:text-white flex-shrink-0" aria-label="Fechar aviso"><i class="fa-solid fa-xmark"></i></button>
        `;
        document.body.appendChild(toast);
        toastTimer = setTimeout(() => toast.remove(), type === 'error' ? 8000 : 4500);
    }

    // =====================================================================
    // ESTADO
    // =====================================================================
    const MAX_UNDO_HISTORY = 20;

    const state = {
        tasks: [],
        settings: Repository.getDefaultSettings(),
        xpLedger: [],
        undoStack: [],
        backendConnected: false,
        ui: {
            activeTab: 'dashboard',
            filterCategory: 'all',
            selectedDay: todayIso(),
            expandedTaskIds: new Set(),
            expandedMatrixTaskIds: new Set(),
            editingTaskId: null,
            modalSubtasks: [],
            previousRankLevel: null,
            lastBenchmarkMs: 0
        },
        derived: new Map(),
        profile: null
    };

    /** Dados calculados de uma tarefa (score, quadrante, XP), sem poluir o objeto salvo. */
    function info(task) {
        let d = state.derived.get(task.id);
        if (!d) {
            d = deriveTask(task);
            state.derived.set(task.id, d);
        }
        return d;
    }

    function deriveTask(task) {
        const scoreBreakdown = Scoring.calculatePriorityScore(task, {
            userEnergy: state.settings.userEnergy,
            includeFocusBonus: state.settings.includeFocusBonus === true
        });
        return {
            score: scoreBreakdown.total,
            scoreBreakdown,
            quadrant: Scoring.classifyEisenhower(task),
            progress: Scoring.calculateTaskProgress(task),
            xp: Gamification.calculateTaskXp(task),
            earnedXp: Gamification.taskEarnedXp(state.xpLedger, task.id),
            timeSlot: task.startTime && task.endTime ? `${task.startTime} – ${task.endTime}` : null
        };
    }

    /** Recalcula dados derivados e a ordem da lista (pendentes por Score, concluídas por último). */
    function recompute() {
        const t0 = performance.now();
        state.derived = new Map();
        for (const task of state.tasks) state.derived.set(task.id, deriveTask(task));
        state.tasks.sort((a, b) => {
            if (a.completed !== b.completed) return a.completed ? 1 : -1;
            const diff = info(b).score - info(a).score;
            return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
        });
        state.profile = Gamification.computeGamificationProfile(state.tasks, state.xpLedger);
        state.ui.lastBenchmarkMs = Number(Math.max(0.05, performance.now() - t0).toFixed(2));
    }

    function snapshot() {
        return {
            tasks: JSON.parse(JSON.stringify(state.tasks)),
            settings: { ...state.settings },
            xpLedger: state.xpLedger.map((e) => ({ ...e, meta: { ...e.meta } }))
        };
    }

    // ---------------------------------------------------------------------
    // Renderização
    // ---------------------------------------------------------------------
    const renderers = [];
    function registerRenderer(fn) {
        renderers.push(fn);
    }

    function renderAll() {
        for (const fn of renderers) {
            try {
                fn(state);
            } catch (err) {
                console.error('[SmartPlanner] Falha ao renderizar:', err);
            }
        }
        applyProgressWidths();
        Charts.updateAllCharts(state.tasks);
    }

    // ---------------------------------------------------------------------
    // Ciclo de alteração
    // ---------------------------------------------------------------------
    function hasConsent() {
        return Repository.hasValidConsent();
    }

    /**
     * Aplica uma alteração ao estado: desfazer → mutação → reconciliação (RN-04 + XP) →
     * recálculo → renderização → persistência.
     *
     * @param {string|null} description - texto do "Desfazer" (null = sem desfazer)
     * @param {(s: typeof state) => void} mutator
     * @param {{ persist?: boolean }} [opts]
     * @returns {boolean} false se bloqueado (sem consentimento LGPD)
     */
    function commit(description, mutator, opts = {}) {
        // LGPD Art. 7º, I / Art. 8º: nada criado pelo usuário é gravado sem consentimento válido.
        if (!hasConsent()) {
            if (UI.modals) UI.modals.openConsent();
            return false;
        }

        // Alteração atômica: se a mutação falhar no meio, o estado volta exatamente ao anterior
        const before = snapshot();
        let result;
        try {
            mutator(state);
            result = Gamification.reconcileProgress(state.tasks, state.xpLedger);
        } catch (err) {
            state.tasks = before.tasks;
            state.settings = before.settings;
            state.xpLedger = before.xpLedger;
            throw err;
        }
        if (description) {
            state.undoStack.push({ description, ...before });
            if (state.undoStack.length > MAX_UNDO_HISTORY) state.undoStack.shift();
        }
        state.tasks = result.tasks;
        state.xpLedger = result.ledger;

        const oldLevel = state.ui.previousRankLevel;
        recompute();
        renderAll();

        for (const ach of result.newAchievements) {
            showToast(`🏅 Conquista desbloqueada: ${ach.title} (+${ach.xpReward} XP)`, 'success');
        }
        const newRank = state.profile.rankInfo;
        if (oldLevel && newRank.level > oldLevel) {
            showToast(`🎉 Subiu de Elo! Você alcançou ${newRank.name} (Nível ${newRank.level})!`, 'success');
        }
        state.ui.previousRankLevel = newRank.level;

        if (opts.persist !== false) persist();
        return true;
    }

    function persist() {
        Repository.saveState({ tasks: state.tasks, settings: state.settings, xpLedger: state.xpLedger });
    }

    /** Substitui todo o estado (carregamento inicial, outra aba, conflito resolvido). */
    function replaceState(next, { persist: shouldPersist = false, keepUndo = false } = {}) {
        const normalized = Repository.normalizeState(next);
        const result = Gamification.reconcileProgress(normalized.tasks, normalized.xpLedger);
        state.tasks = result.tasks;
        state.xpLedger = result.ledger;
        state.settings = normalized.settings;
        if (!keepUndo) state.undoStack = [];
        recompute();
        state.ui.previousRankLevel = state.profile.rankInfo.level;
        renderAll();
        if (shouldPersist && hasConsent()) persist();
    }

    function undo() {
        if (!hasConsent()) return;
        const last = state.undoStack.pop();
        if (!last) return;
        state.tasks = last.tasks;
        state.settings = last.settings;
        state.xpLedger = last.xpLedger;
        recompute();
        state.ui.previousRankLevel = state.profile.rankInfo.level;
        renderAll();
        persist();
        showToast(`Desfeito: ${last.description}`, 'info');
    }

    function findTask(taskId) {
        return state.tasks.find((t) => t.id === taskId) || null;
    }

    // =====================================================================
    // DESPACHANTE DE AÇÕES (delegação de eventos)
    // =====================================================================
    const actions = Object.create(null);

    function register(map) {
        for (const [name, fn] of Object.entries(map)) {
            if (typeof fn === 'function') actions[name] = fn;
        }
    }

    function run(name, el, event) {
        const fn = actions[name];
        if (!fn) {
            console.warn('[SmartPlanner] Ação não registrada:', name);
            return;
        }
        try {
            const out = fn(el, event);
            if (out && typeof out.catch === 'function') {
                out.catch((err) => {
                    console.error(`[SmartPlanner] Erro na ação "${name}":`, err);
                    showToast('Algo deu errado. Tente novamente.', 'error');
                });
            }
        } catch (err) {
            console.error(`[SmartPlanner] Erro na ação "${name}":`, err);
            showToast('Algo deu errado. Tente novamente.', 'error');
        }
    }

    function installDelegation() {
        document.addEventListener('click', (e) => {
            // Clique no fundo escurecido fecha o diálogo
            const backdrop = e.target.closest('[data-backdrop]');
            if (backdrop && e.target === backdrop) {
                run(backdrop.getAttribute('data-backdrop'), backdrop, e);
                return;
            }
            const el = e.target.closest('[data-action], [data-click-ignore]');
            if (!el || el.hasAttribute('data-click-ignore')) return;
            if (el.tagName === 'A' && el.getAttribute('href') === '#') e.preventDefault();
            run(el.getAttribute('data-action'), el, e);
        });

        document.addEventListener('change', (e) => {
            const el = e.target.closest('[data-change]');
            if (el) run(el.getAttribute('data-change'), el, e);
        });

        document.addEventListener('input', (e) => {
            const el = e.target.closest('[data-input]');
            if (el) run(el.getAttribute('data-input'), el, e);
        });

        document.addEventListener('submit', (e) => {
            const form = e.target.closest('[data-submit]');
            if (!form) return;
            e.preventDefault();
            run(form.getAttribute('data-submit'), form, e);
        });

        document.addEventListener('keydown', (e) => {
            const enterEl = e.target.closest && e.target.closest('[data-enter]');
            if (enterEl && e.key === 'Enter') {
                e.preventDefault();
                run(enterEl.getAttribute('data-enter'), enterEl, e);
                return;
            }
            // Elementos role="button" (ex.: linha da atividade) respondem a Enter e Espaço
            if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[role="button"][data-action]')) {
                e.preventDefault();
                run(e.target.getAttribute('data-action'), e.target, e);
            }
        });
    }

    // Toasts
    register({
        dismissToast: () => document.getElementById('activeSmartToast')?.remove(),
        undoFromToast: () => {
            document.getElementById('activeSmartToast')?.remove();
            undo();
        }
    });

    UI.utils = {
        escapeHtml,
        todayIso,
        addDays,
        dayDiff,
        formatDayLabel,
        formatDateBR,
        formatHumanDeadline,
        formatScore,
        debounce,
        downloadFile,
        announce,
        applyProgressWidths,
        showToast
    };
    UI.state = state;
    UI.store = { info, recompute, commit, persist, replaceState, undo, findTask, registerRenderer, renderAll, hasConsent, snapshot };
    UI.actions = { register, run, installDelegation };

    // Ações declaradas por módulos carregados antes deste (ex.: accessibility.js no <head>)
    (SP.pendingActions || []).forEach(register);
    SP.pendingActions = { push: register };
})();
