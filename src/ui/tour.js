/**
 * @fileoverview Modo Apresentação: tour guiado que demonstra o SmartPlanner funcionando,
 * passo a passo, para bancas, aulas e novos usuários.
 *
 * Cada passo destaca uma parte da interface (holofote) e explica a regra de negócio
 * correspondente (RN-01 a RN-07). Alguns passos EXECUTAM a funcionalidade de verdade:
 * digitam na captura rápida, criam a atividade, adicionam subtarefas, organizam o dia e
 * simulam um conflito de horário. Antes de começar é tirado um retrato do estado e, ao
 * final, o usuário escolhe se quer restaurar os dados exatamente como estavam.
 *
 * Teclado: → / PageDown avançam, ← / PageUp voltam, Esc encerra (compatível com
 * passadores de slides). Respeita "Reduzir animações".
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Scheduler, Gamification, Ids } = SP;
    const { utils, store, actions, state, modals } = SP.UI;
    const { escapeHtml, formatScore, todayIso, showToast } = utils;
    const { info, commit, findTask } = store;

    const DEMO_TEXT = 'Estudar para a prova final de Cálculo amanhã por 90min';
    const DEMO_SUBTASKS = ['Revisar a teoria', 'Resolver a lista de exercícios', 'Fazer um simulado'];

    const $ = (id) => document.getElementById(id);
    const a11y = () => window.SmartPlannerA11y;
    const reduceMotion = () => document.documentElement.classList.contains('a11y-reduce-motion');
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, reduceMotion() ? 0 : ms));
    const fmt = (n) => String(Number(n)).replace('.', ',');

    /** Contexto de uma execução do tour (descartado ao encerrar). */
    let ctx = null;

    function switchTab(tab) {
        if (window.SmartPlannerApp) window.SmartPlannerApp.switchTab(tab);
    }

    function demoTask() {
        return ctx && ctx.taskId ? findTask(ctx.taskId) : null;
    }

    /** Executa uma alteração marcando que a demonstração mudou os dados. */
    function demoCommit(description, mutator) {
        const ok = commit(description, mutator);
        if (ok) ctx.changed = true;
        return ok;
    }

    function expandDemoTask() {
        const task = demoTask();
        if (!task) return;
        state.ui.expandedTaskIds.add(task.id);
        store.renderAll();
    }

    /** Digita o texto no campo com efeito de máquina de escrever (cancelável). */
    async function typeInto(input, text, token) {
        input.value = '';
        if (reduceMotion()) {
            input.value = text;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }
        for (const ch of text) {
            if (token.cancelled) return;
            input.value += ch;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            await wait(32);
        }
    }

    function clearQuickInput() {
        const input = $('naturalInput');
        if (input && input.value) {
            input.value = '';
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    function scoreFormula(task) {
        const sb = info(task).scoreBreakdown;
        const days = sb.isOverdue ? 'vencido → fator 100' : `100 ÷ (${sb.daysUntilDeadline} + 1)`;
        return `(${fmt(task.urgency)} × 0,4) + (${fmt(task.importance)} × 0,4) + (${days} × 0,2) = <strong>${formatScore(sb.baseScore)}</strong>`;
    }

    /** Primeiro bloco com horário no dia escolhido (de preferência a atividade da demo). */
    function scheduledBlockForConflict() {
        const timeline = Scheduler.buildDayTimeline(state.tasks, { ...state.settings, date: state.ui.selectedDay });
        const blocks = timeline.filter((b) => b.type !== 'free' && b.type !== 'break' && b.task);
        return blocks.find((b) => b.task.id === (ctx && ctx.taskId)) || blocks[0] || null;
    }

    // =====================================================================
    // ROTEIRO
    // =====================================================================
    /**
     * @typedef {Object} TourStep
     * @property {string} title
     * @property {string} [rule]          - etiqueta exibida (ex.: "RN-01")
     * @property {string} [tab]           - aba a abrir antes do passo
     * @property {() => Element|null} [target]
     * @property {() => string} body      - HTML (valores dinâmicos sempre escapados)
     * @property {(token: {cancelled: boolean}) => (void|Promise<void>)} [enter]
     * @property {() => void} [leave]
     */
    /** @type {TourStep[]} */
    const STEPS = [
        {
            title: 'SmartPlanner: agenda inteligente determinística',
            body: () => `
                <p>Prioriza, organiza e explica cada decisão com <strong>regras matemáticas explícitas</strong>:
                a mesma entrada sempre gera a mesma saída. Sem IA externa e 100% no computador do usuário.</p>
                <p class="text-xs text-slate-500">Vou mostrar o sistema funcionando de verdade. No final você escolhe se quer
                desfazer tudo o que a demonstração criou. Use <kbd>→</kbd> e <kbd>←</kbd> ou os botões.</p>`
        },
        {
            title: 'Visão do dia',
            tab: 'dashboard',
            target: () => document.querySelector('#tab-dashboard > .grid'),
            body: () => `
                <p>Atividades concluídas hoje, XP disponível na fila e o <strong>Foco Principal</strong>: a atividade
                de maior Score, recalculada a cada alteração.</p>`
        },
        {
            title: 'Captura rápida em linguagem natural',
            rule: 'RN-06',
            tab: 'dashboard',
            target: () => $('naturalInput')?.closest('.surface-card'),
            enter: async (token) => {
                if (ctx.taskId) return;
                const input = $('naturalInput');
                if (!input) return;
                await typeInto(input, DEMO_TEXT, token);
            },
            body: () => `
                <p>Um dicionário de palavras-chave (sem IA) extrai os dados da frase:</p>
                <ul class="list-disc pl-5 space-y-0.5 text-xs">
                    <li><em>Estudar, prova, Cálculo</em> → categoria <strong>Acadêmico</strong></li>
                    <li><em>prova</em> → urgente • <em>final</em> → importante</li>
                    <li><em>amanhã</em> → prazo • <em>90min</em> → duração</li>
                </ul>`
        },
        {
            title: 'Atividade criada e já priorizada',
            tab: 'dashboard',
            enter: () => {
                if (ctx.taskId) return;
                const before = new Set(state.tasks.map((t) => t.id));
                const input = $('naturalInput');
                if (input) input.value = DEMO_TEXT; // texto completo mesmo se a digitação foi interrompida
                actions.run('submitQuickTask');
                const created = state.tasks.find((t) => !before.has(t.id));
                if (created) {
                    ctx.taskId = created.id;
                    ctx.changed = true;
                }
            },
            target: () => {
                const task = demoTask();
                return task ? document.querySelector(`[data-action="toggleTaskExpand"][data-id="${task.id}"]`)?.closest('.task-row') : null;
            },
            body: () => {
                const task = demoTask();
                if (!task) return '<p>Não foi possível criar a atividade de exemplo (verifique o consentimento de privacidade).</p>';
                const d = info(task);
                return `
                    <p><strong>"${escapeHtml(task.title)}"</strong> entrou na lista, que é ordenada pelo Score:
                    quadrante <strong>${escapeHtml(d.quadrant.code)}</strong> e <strong>+${d.xp.totalPotentialXp} XP</strong> potenciais.</p>
                    <p class="text-xs text-slate-500">A bolinha colorida indica o quadrante da Matriz de Eisenhower.</p>`;
            }
        },
        {
            title: 'Score de prioridade: Equação (1)',
            rule: 'RN-01',
            tab: 'dashboard',
            enter: expandDemoTask,
            target: () => {
                const task = demoTask();
                const drawer = task ? $(`drawer-${task.id}`) : null;
                // Linha de etiquetas (Quadrante, Prazo, Duração, RN-01)
                return drawer ? drawer.querySelector(':scope > .flex.flex-wrap') || drawer : null;
            },
            body: () => {
                const task = demoTask();
                return `
                    <p class="font-mono-code text-xs">Score = (U × 0,4) + (I × 0,4) + ([100 ÷ (Dias + 1)] × 0,2)</p>
                    ${task ? `<p class="font-mono-code text-xs">${scoreFormula(task)}</p>` : ''}
                    <p>Prazo próximo pesa mais; prazo vencido usa fator 100. Cada número da conta aparece para o usuário:
                    a priorização é <strong>auditável</strong>.</p>`;
            }
        },
        {
            title: 'Subtarefas e progresso',
            rule: 'RN-04',
            tab: 'dashboard',
            enter: () => {
                const task = demoTask();
                if (!task) return;
                if (!ctx.subtasksAdded) {
                    demoCommit(`Subtarefas de "${task.title}"`, (s) => {
                        const t = s.tasks.find((x) => x.id === task.id);
                        DEMO_SUBTASKS.forEach((title, idx) => t.subtasks.push({ id: Ids.newId('sub'), title, done: idx === 0 }));
                    });
                    ctx.subtasksAdded = true;
                }
                expandDemoTask();
            },
            target: () => {
                const task = demoTask();
                const drawer = task ? $(`drawer-${task.id}`) : null;
                return drawer ? drawer.querySelector('[role="progressbar"]')?.parentElement : null;
            },
            body: () => {
                const task = demoTask();
                const p = task ? info(task).progress : null;
                return `
                    <p>Progresso = concluídas ÷ total${p ? ` → <strong>${p.completedSubtasks}/${p.totalSubtasks} = ${p.percentage}%</strong>` : ''}.
                    Ao chegar a 100% a atividade é concluída automaticamente.</p>
                    <p>Cada etapa vale <strong>+${Gamification.SUBTASK_XP} XP</strong>, registrado num histórico no momento
                    da conclusão: editar a atividade depois não altera o XP já ganho.</p>`;
            }
        },
        {
            title: 'Matriz de Eisenhower',
            rule: 'RN-03',
            tab: 'matrix',
            target: () => {
                const task = demoTask();
                const id = task ? info(task).quadrant.id : 'Q1';
                return $(`matrix${id}`)?.closest('section');
            },
            body: () => {
                const task = demoTask();
                const q = task ? info(task).quadrant : null;
                return `
                    <p>Urgência e importância a partir de <strong>3,5</strong> definem o quadrante: Q1 fazer agora, Q2 agendar,
                    Q3 delegar e Q4 eliminar.</p>
                    ${task ? `<p>A nova atividade (U ${fmt(task.urgency)}, I ${fmt(task.importance)}) caiu em
                    <strong>${escapeHtml(q.code)} — ${escapeHtml(q.title)}</strong>.</p>` : ''}`;
            }
        },
        {
            title: 'Time-blocking automático',
            rule: 'RN-02',
            tab: 'schedule',
            enter: () => {
                if (ctx.scheduled) return;
                state.ui.selectedDay = todayIso();
                actions.run('runAutoSchedule');
                ctx.scheduled = true;
                ctx.changed = true;
            },
            target: () => $('timelineContainer')?.closest('.surface-card'),
            body: () => {
                const task = demoTask();
                const where = task && task.startTime && task.scheduledDate === state.ui.selectedDay
                    ? `A atividade de exemplo ficou em <strong>${escapeHtml(task.startTime)}–${escapeHtml(task.endTime)}</strong>.`
                    : task ? 'A atividade de exemplo não coube no expediente de hoje e foi sinalizada.' : '';
                return `
                    <p>Ao clicar em <strong>Organizar</strong>, o algoritmo <em>First-Fit Decreasing</em> ordena as atividades
                    por Score e encaixa cada uma no primeiro intervalo livre, respeitando compromissos fixos, almoço
                    e o tempo de transição.</p>
                    ${where ? `<p>${where}</p>` : ''}`;
            }
        },
        {
            title: 'Prevenção de conflitos',
            rule: 'RN-05',
            tab: 'schedule',
            enter: () => {
                const block = scheduledBlockForConflict();
                ctx.conflictBlock = block ? { title: block.title, startTime: block.startTime, endTime: block.endTime } : null;
                if (!block) return;
                // Duração da reunião para a qual ainda exista horário livre (assim a sugestão aparece)
                const dayCfg = { ...state.settings, date: state.ui.selectedDay };
                const duration = [60, 45, 30, 20, 15, 10].find((d) => Scheduler.findNextFreeSlot(state.tasks, d, dayCfg)) || 60;
                actions.run('openNewTaskAtSlot', {
                    getAttribute: (name) => ({ 'data-start': block.startTime, 'data-duration': String(duration) })[name] || null
                });
                const title = $('taskTitle');
                if (title) title.value = 'Reunião do grupo de estudos';
            },
            leave: () => {
                if (modals.isOpen('taskModal')) modals.closeTaskModal();
            },
            target: () => {
                const alert = $('modalConflictAlert');
                if (alert && !alert.classList.contains('hidden')) return alert;
                return modals.isOpen('taskModal') ? $('taskModalForm') : null;
            },
            body: () => {
                const b = ctx.conflictBlock;
                if (!b) return '<p>Não há atividades com horário hoje para simular o conflito.</p>';
                return `
                    <p>Tentei marcar uma reunião às <strong>${escapeHtml(b.startTime)}</strong>, mas esse horário já é de
                    <strong>"${escapeHtml(b.title)}"</strong>. O sistema testa a interseção [S₁, E₁) ∩ [S₂, E₂) ≠ ∅,
                    bloqueia o salvamento e sugere o <strong>próximo horário livre</strong>.</p>
                    <p class="text-xs text-slate-500">A reunião não será salva: ao avançar, o formulário é fechado.</p>`;
            }
        },
        {
            title: 'Planos de estudo',
            rule: 'RN-07',
            tab: 'study-generator',
            target: () => $('studyPlanLivePreview')?.closest('.surface-card'),
            body: () => `
                <p>Três métodos prontos — <strong>Pomodoro</strong> (4 × 25 min), <strong>Feynman</strong> (45/30/30) e
                <strong>Intercalado</strong> (2 matérias) — viram atividades com XP e podem ser alocados nos horários livres.</p>`
        },
        {
            title: 'Gamificação e ranking',
            tab: 'ranking',
            target: () => document.querySelector('#tab-ranking > div'),
            body: () => `
                <p>Elos, conquistas e ranking motivam a constância. As conquistas usam datas reais
                (<em>3 no mesmo dia</em>, <em>3 dias seguidos</em>) e o XP vem de um histórico de eventos.</p>
                <p class="text-xs text-slate-500">Os participantes do ranking são fictícios: nenhum dado é compartilhado.</p>`
        },
        {
            title: 'Estatísticas e desempenho',
            rule: 'RNF-01',
            tab: 'analytics',
            target: () => document.querySelector('#tab-analytics > .grid'),
            body: () => `
                <p>Taxa de conclusão, planejado × executado e dias seguidos.</p>
                <p>O último recálculo completo (Score, Matriz e XP) levou <strong>${escapeHtml(String(state.ui.lastBenchmarkMs).replace('.', ','))} ms</strong>;
                o requisito RNF-01 exige menos de 100 ms.</p>`
        },
        {
            title: 'Acessibilidade (WCAG 2.2 AA e eMAG)',
            tab: 'analytics',
            enter: () => {
                const api = a11y();
                if (!api) return;
                if (!ctx.a11yBefore) ctx.a11yBefore = api.getPrefs();
                api.setPrefs({ fontScale: 1.3, cvd: 'red-green' });
            },
            leave: () => {
                const api = a11y();
                if (api && ctx.a11yBefore) api.setPrefs(ctx.a11yBefore);
            },
            target: () => document.querySelectorAll('#tab-analytics > .grid')[1] || null,
            body: () => `
                <p>Acabei de aumentar o texto para <strong>130%</strong> e ligar o modo para <strong>daltonismo
                vermelho-verde</strong>: os gráficos trocaram para uma paleta segura.</p>
                <p>Também há alto contraste, fonte de alta legibilidade, texto até 200% e navegação completa por teclado
                (<kbd>Alt</kbd>+<kbd>4</kbd> abre o painel). Ao avançar, tudo volta ao normal.</p>`
        },
        {
            title: 'Modo noturno',
            enter: () => {
                if (!document.documentElement.classList.contains('dark-theme')) {
                    actions.run('toggleDarkMode');
                    ctx.darkToggled = true;
                }
            },
            leave: () => {
                if (ctx.darkToggled) {
                    actions.run('toggleDarkMode');
                    ctx.darkToggled = false;
                }
            },
            target: () => $('themeToggleBtn'),
            body: () => `
                <p>Tema escuro com contraste verificado, sem "piscar" ao abrir a página. A preferência fica salva
                neste navegador.</p>`
        },
        {
            title: 'Privacidade e LGPD',
            tab: 'dashboard',
            target: () => document.querySelector('aside [data-action="openPrivacyCenter"]'),
            body: () => `
                <p>Consentimento registrado, política de privacidade, exportação dos dados (portabilidade) e exclusão
                definitiva com sobrescrita segura.</p>
                <p>Contas com senha protegida por <strong>scrypt</strong>, bloqueio após 5 tentativas e nenhuma
                requisição a serviços externos: <strong>os dados nunca saem do computador</strong>.</p>`
        },
        {
            title: 'Resumo',
            tab: 'dashboard',
            body: () => `
                <ul class="list-disc pl-5 space-y-1">
                    <li>Regras <strong>RN-01 a RN-07</strong> implementadas e explicáveis;</li>
                    <li><strong>64 testes</strong> automatizados e <strong>33 cenários</strong> no navegador real;</li>
                    <li>Acessível (WCAG 2.2 AA / eMAG) e em conformidade com a <strong>LGPD</strong>;</li>
                    <li>Funciona offline, sem IA externa e sem enviar dados a terceiros.</li>
                </ul>
                <p class="font-semibold text-slate-900">Obrigado!</p>`
        }
    ];

    // =====================================================================
    // HOLOFOTE E CARTÃO
    // =====================================================================
    let currentTarget = null;
    let rafId = 0;

    function placeCard() {
        const card = $('tourCard');
        const spot = $('tourSpotlight');
        if (!card || !spot) return;
        const margin = 16;
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const el = currentTarget && document.contains(currentTarget) && currentTarget.getClientRects().length ? currentTarget : null;

        if (!el) {
            // Sem alvo: escurece tudo e centraliza o cartão
            spot.style.top = `${vh / 2}px`;
            spot.style.left = `${vw / 2}px`;
            spot.style.width = '0px';
            spot.style.height = '0px';
            spot.classList.add('tour-spotlight-none');
            card.style.top = `${Math.max(margin, (vh - card.offsetHeight) / 2)}px`;
            card.style.left = `${Math.max(margin, (vw - card.offsetWidth) / 2)}px`;
            return;
        }

        spot.classList.remove('tour-spotlight-none');
        const pad = 8;
        const r = el.getBoundingClientRect();
        const top = Math.max(4, r.top - pad);
        const left = Math.max(4, r.left - pad);
        const bottom = Math.min(vh - 4, r.bottom + pad);
        const right = Math.min(vw - 4, r.right + pad);
        spot.style.top = `${top}px`;
        spot.style.left = `${left}px`;
        spot.style.width = `${Math.max(0, right - left)}px`;
        spot.style.height = `${Math.max(0, bottom - top)}px`;

        const h = card.offsetHeight;
        const w = card.offsetWidth;
        let cardTop;
        if (bottom + 12 + h <= vh - margin) cardTop = bottom + 12;
        else if (top - 12 - h >= margin) cardTop = top - 12 - h;
        else cardTop = vh - h - margin; // alvo grande: cartão sobre a parte de baixo
        const cardLeft = Math.min(Math.max(margin, r.left), vw - w - margin);
        card.style.top = `${Math.max(margin, cardTop)}px`;
        card.style.left = `${Math.max(margin, cardLeft)}px`;
    }

    /**
     * Rola a página para que o alvo e o cartão (abaixo dele) caibam juntos na tela.
     * Elementos do cabeçalho fixo ou de diálogos não rolam.
     */
    function scrollToTarget(el) {
        if (!el || el.closest('header, [role="dialog"], [role="alertdialog"]')) return;
        const vh = window.innerHeight;
        const headerBottom = Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom || 0);
        const r = el.getBoundingClientRect();
        const cardH = $('tourCard')?.offsetHeight || 0;
        const groupH = r.height + 20 + cardH;
        const available = vh - headerBottom;
        const desiredTop = groupH <= available
            ? headerBottom + (available - groupH) / 2
            : headerBottom + 12;
        const delta = r.top - desiredTop;
        if (Math.abs(delta) > 4) window.scrollBy({ top: delta, behavior: reduceMotion() ? 'auto' : 'smooth' });
    }

    function schedulePlace() {
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(placeCard);
    }

    function renderCard(step, index) {
        $('tourStepCounter').textContent = `Passo ${index + 1} de ${STEPS.length}`;
        const rule = $('tourRule');
        rule.textContent = step.rule || '';
        rule.classList.toggle('hidden', !step.rule);
        $('tourTitle').textContent = step.title;
        let html = '';
        try {
            html = step.body();
        } catch (err) {
            console.error('[SmartPlanner] Falha no texto do passo da apresentação:', err);
        }
        $('tourBody').innerHTML = html;
        const progress = $('tourProgress');
        progress.setAttribute('data-progress', String(Math.round(((index + 1) / STEPS.length) * 100)));
        utils.applyProgressWidths(progress.parentElement);
        $('tourPrevBtn').disabled = index === 0;
        $('tourNextBtn').textContent = index === STEPS.length - 1 ? 'Concluir' : 'Próximo';
        utils.announce(`Passo ${index + 1} de ${STEPS.length}: ${step.title}`);
    }

    // =====================================================================
    // NAVEGAÇÃO
    // =====================================================================
    async function goTo(index) {
        if (!ctx || ctx.busy) return;
        if (index < 0 || index >= STEPS.length) return;
        ctx.busy = true;
        if (ctx.token) ctx.token.cancelled = true;
        const token = { cancelled: false };
        ctx.token = token;

        try {
            const prev = STEPS[ctx.index];
            if (prev && prev !== STEPS[index] && typeof prev.leave === 'function') prev.leave();
            if (index !== 2) clearQuickInput();

            ctx.index = index;
            const step = STEPS[index];
            if (step.tab) switchTab(step.tab);

            // Mostra o cartão já no passo novo enquanto a ação acontece
            renderCard(step, index);
            currentTarget = step.target ? step.target() : null;
            scrollToTarget(currentTarget);
            schedulePlace();

            if (typeof step.enter === 'function') {
                ctx.busy = false; // permite avançar durante a digitação
                await step.enter(token);
                if (token.cancelled || !ctx) return;
                renderCard(step, index); // texto com os valores calculados depois da ação
            }

            currentTarget = step.target ? step.target() : null;
            if (currentTarget) {
                scrollToTarget(currentTarget);
                await wait(380);
                if (token.cancelled || !ctx) return;
            }
            placeCard();
            setTimeout(() => { if (ctx) $('tourNextBtn')?.focus(); }, 60);
        } catch (err) {
            console.error('[SmartPlanner] Erro na apresentação:', err);
        } finally {
            if (ctx && ctx.token === token) ctx.busy = false;
        }
    }

    function onKeyDown(e) {
        if (!ctx) return;
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const typing = (tag === 'input' || tag === 'textarea' || tag === 'select') && !$('tourCard').contains(e.target);
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            finish(false);
        } else if (!typing && (e.key === 'ArrowRight' || e.key === 'PageDown')) {
            e.preventDefault();
            e.stopPropagation();
            next();
        } else if (!typing && (e.key === 'ArrowLeft' || e.key === 'PageUp')) {
            e.preventDefault();
            e.stopPropagation();
            goTo(ctx.index - 1);
        }
    }

    function next() {
        if (!ctx) return;
        if (ctx.index >= STEPS.length - 1) finish(true);
        else goTo(ctx.index + 1);
    }

    function start() {
        if (ctx) return;
        if (!store.hasConsent()) {
            modals.openConsent();
            return;
        }
        ['taskModal', 'helpModal', 'privacyCenterModal', 'accountModal'].forEach((id) => modals.hide(id));
        a11y()?.closePanel();

        ctx = {
            index: -1,
            busy: false,
            token: null,
            changed: false,
            taskId: null,
            before: store.snapshot(),
            selectedDay: state.ui.selectedDay,
            activeTab: state.ui.activeTab
        };
        $('tourSpotlight').classList.remove('hidden');
        $('tourCard').classList.remove('hidden');
        document.documentElement.classList.add('tour-active');
        document.addEventListener('keydown', onKeyDown, true);
        window.addEventListener('resize', schedulePlace);
        window.addEventListener('scroll', schedulePlace, true);
        goTo(0);
    }

    async function finish(completed) {
        if (!ctx) return;
        const run = ctx;
        if (run.token) run.token.cancelled = true;
        const step = STEPS[run.index];
        if (step && typeof step.leave === 'function') {
            try { step.leave(); } catch (err) { console.error(err); }
        }
        ctx = null;
        currentTarget = null;
        clearQuickInput();
        $('tourSpotlight').classList.add('hidden');
        $('tourCard').classList.add('hidden');
        document.documentElement.classList.remove('tour-active');
        document.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('resize', schedulePlace);
        window.removeEventListener('scroll', schedulePlace, true);

        if (run.taskId) state.ui.expandedTaskIds.delete(run.taskId);
        state.ui.selectedDay = run.selectedDay;
        switchTab(completed ? 'dashboard' : run.activeTab);
        store.renderAll();

        if (!run.changed) return;
        const choice = await modals.confirm({
            title: completed ? 'Fim da apresentação' : 'Apresentação encerrada',
            message: 'A demonstração criou uma atividade de exemplo, subtarefas e reorganizou os horários de hoje. Quer voltar seus dados exatamente como estavam antes de começar?',
            confirmLabel: 'Restaurar como estava',
            cancelLabel: 'Manter as alterações'
        });
        if (choice === 'confirm') {
            store.replaceState(run.before, { persist: true });
            showToast('Dados restaurados: tudo voltou a ser como antes da apresentação.', 'success');
        } else {
            showToast(`Alterações da demonstração mantidas. Use "Desfazer" ou exclua "${run.taskId ? (findTask(run.taskId)?.title || 'a atividade') : 'a atividade'}" quando quiser.`, 'info');
        }
    }

    actions.register({
        tourStart: start,
        tourNext: next,
        tourPrev: () => ctx && goTo(ctx.index - 1),
        tourExit: () => finish(false)
    });

    SP.UI.tour = {
        start,
        finish,
        isActive: () => Boolean(ctx),
        currentIndex: () => (ctx ? ctx.index : -1),
        isBusy: () => Boolean(ctx && ctx.busy),
        steps: STEPS
    };
})();
