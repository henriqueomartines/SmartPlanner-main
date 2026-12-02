/**
 * @fileoverview Aba "Atividades": métricas do dia, captura rápida (RN-06), filtros,
 * lista de atividades com gaveta de detalhes e checklist (RN-04).
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Heuristics, Scheduler, Gamification, Ids, Validation } = SP;
    const { utils, store, actions, state } = SP.UI;
    const { escapeHtml, showToast, todayIso, formatDayLabel, formatHumanDeadline, formatScore, debounce } = utils;
    const { info, commit, findTask } = store;

    const CATEGORY_BADGE = {
        'Acadêmico': 'bg-brand-50 text-brand-700',
        'Trabalho': 'bg-indigo-50 text-indigo-700',
        'Pessoal': 'bg-emerald-50 text-emerald-700',
        'Geral': 'bg-slate-100 text-slate-600'
    };
    const QUADRANT_DOT = { Q1: 'bg-rose-500', Q2: 'bg-indigo-500', Q3: 'bg-amber-500', Q4: 'bg-slate-400' };

    function isToday(iso) {
        return Boolean(iso) && todayIso(new Date(iso)) === todayIso();
    }

    // =====================================================================
    // MÉTRICAS DO DIA
    // =====================================================================
    function renderMetrics() {
        const today = todayIso();
        // "Hoje" = agendadas para hoje, pendentes com prazo até hoje e concluídas hoje
        const dueToday = state.tasks.filter((t) =>
            t.scheduledDate === today || (!t.completed && t.deadline <= today) || isToday(t.completedAt)
        );
        const doneToday = dueToday.filter((t) => t.completed && isToday(t.completedAt)).length;
        const pct = dueToday.length > 0 ? Math.round((doneToday / dueToday.length) * 100) : 0;

        const plannedTodayMin = state.tasks
            .filter((t) => t.scheduledDate === today && !t.completed)
            .reduce((acc, t) => acc + (Number(t.duration) || 0), 0);

        const topTask = state.tasks.find((t) => !t.completed) || null;
        const set = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };

        set('metricCompleted', `${doneToday} de ${dueToday.length}`);
        set('metricCompletedSub', `${pct}%`);
        set('metricPendingXp', `+${state.profile.pendingPotentialXp} XP`);
        set('metricPlanned', `${(plannedTodayMin / 60).toFixed(1).replace('.', ',')}h agendadas hoje`);
        set('metricTopPriority', topTask ? topTask.title : 'Tudo concluído!');
        set('metricTopPrioritySub', topTask ? `${info(topTask).quadrant.code} • +${info(topTask).xp.totalPotentialXp} XP` : '100%');
    }

    // =====================================================================
    // LISTA
    // =====================================================================
    function filteredTasks() {
        const cat = state.ui.filterCategory || 'all';
        const status = document.getElementById('filterStatus')?.value || 'all';
        const query = Heuristics.normalizeText(document.getElementById('searchTaskInput')?.value || '');

        document.getElementById('activeFilterBanner')?.classList.toggle('hidden', cat === 'all' && status === 'all' && !query);

        return state.tasks.filter((t) => {
            if (cat !== 'all' && t.category !== cat) return false;
            if (status === 'pending' && t.completed) return false;
            if (status === 'completed' && !t.completed) return false;
            if (query) {
                const hay = Heuristics.normalizeText(`${t.title} ${t.description || ''} ${t.category}`);
                if (!hay.includes(query)) return false;
            }
            return true;
        });
    }

    function scheduleChip(task) {
        if (!task.startTime || !task.scheduledDate) return `${task.duration}m`;
        const day = task.scheduledDate === todayIso() ? '' : `${formatDayLabel(task.scheduledDate)} `;
        return `${day}${task.startTime} – ${task.endTime}`;
    }

    function renderTaskRow(task) {
        const d = info(task);
        const sb = d.scoreBreakdown;
        const quad = d.quadrant;
        const prog = d.progress;
        const isExpanded = state.ui.expandedTaskIds.has(task.id);
        const safeTitle = escapeHtml(task.title);
        const xpLabel = task.completed ? `+${d.earnedXp} XP` : `+${d.xp.totalPotentialXp} XP`;
        const drawerId = `drawer-${task.id}`;

        return `
            <div class="task-row surface-card rounded-2xl border ${isExpanded ? 'border-brand-300 bg-white shadow-sm' : 'border-slate-200/80 bg-white/95'}">
                <div class="task-row-head px-4 py-3 flex items-center justify-between gap-3 cursor-pointer select-none rounded-2xl"
                     role="button" tabindex="0" aria-expanded="${isExpanded}" aria-controls="${drawerId}"
                     data-action="toggleTaskExpand" data-id="${task.id}">
                    <div class="flex items-center gap-3 min-w-0 flex-1">
                        <input type="checkbox" ${task.completed ? 'checked' : ''} data-click-ignore
                            data-change="toggleTaskComplete" data-id="${task.id}"
                            aria-label="Marcar &quot;${safeTitle}&quot; como ${task.completed ? 'pendente' : 'concluída'}"
                            class="h-4 w-4 text-brand-600 rounded border-slate-300 cursor-pointer flex-shrink-0">
                        <span class="w-2.5 h-2.5 rounded-full ${QUADRANT_DOT[quad.id]} flex-shrink-0" aria-hidden="true"></span>
                        <span class="sr-only-a11y">Quadrante ${quad.code}, ${escapeHtml(quad.title)}.</span>
                        <span class="text-xs sm:text-sm font-semibold text-slate-800 truncate ${task.completed ? 'line-through text-slate-400' : ''}">${safeTitle}</span>
                    </div>
                    <div class="task-row-meta flex items-center gap-2 flex-shrink-0 text-[11px]">
                        <span class="font-mono-code font-bold px-2 py-0.5 rounded-lg ${task.completed ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-indigo-50 text-indigo-700 border border-indigo-200/70'}">
                            <i class="fa-solid fa-bolt text-amber-500 mr-0.5"></i>${xpLabel}
                        </span>
                        ${prog.totalSubtasks > 0 ? `<span class="hidden sm:inline-block text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-slate-100 text-slate-600" title="Subtarefas concluídas">${prog.completedSubtasks}/${prog.totalSubtasks}</span>` : ''}
                        <span class="hidden md:inline text-slate-500">${escapeHtml(scheduleChip(task))}</span>
                        <span class="hidden sm:inline-block text-[10px] px-2 py-0.5 rounded-md font-medium ${CATEGORY_BADGE[task.category] || CATEGORY_BADGE.Geral}">${escapeHtml(task.category)}</span>
                        <i class="fa-solid fa-chevron-${isExpanded ? 'up' : 'down'} text-[10px] text-slate-400 w-3 text-center"></i>
                    </div>
                </div>

                ${isExpanded ? `
                    <div id="${drawerId}" class="task-details-drawer px-4 pb-4 pt-2 border-t border-slate-100 space-y-3 text-xs bg-slate-50/50 rounded-b-2xl">
                        ${task.description ? `<p class="text-slate-600 leading-relaxed whitespace-pre-line">${escapeHtml(task.description)}</p>` : ''}

                        <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                            <span class="px-2.5 py-1 rounded-lg bg-white border border-slate-200/80"><strong>Quadrante:</strong> ${quad.code} — ${escapeHtml(quad.title)}</span>
                            <span class="px-2.5 py-1 rounded-lg bg-white border border-slate-200/80"><strong>Prazo:</strong> ${escapeHtml(formatHumanDeadline(sb.daysUntilDeadline, task.deadline))}</span>
                            <span class="px-2.5 py-1 rounded-lg bg-white border border-slate-200/80"><strong>Duração:</strong> ${task.duration} min ${task.isFixed ? '(Fixo)' : '(Flexível)'}${task.actualMinutes > 0 ? ` • ${task.actualMinutes}m focados` : ''}</span>
                            <span class="px-2.5 py-1 rounded-lg bg-white border border-slate-200/80 font-mono-code" title="Equação (1): (U×0,4) + (I×0,4) + ([100/(Dias+1)]×0,2)">
                                <strong>RN-01:</strong> ${formatScore(sb.baseScore)}${sb.focusBonus ? ` <span class="text-slate-400">(+${formatScore(sb.focusBonus)} ajuste de foco)</span>` : ''}
                            </span>
                            ${task.completed && task.completedAt ? `<span class="px-2.5 py-1 rounded-lg bg-white border border-slate-200/80"><strong>Concluída:</strong> ${escapeHtml(new Date(task.completedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}</span>` : ''}
                        </div>

                        <div class="bg-white p-3 rounded-xl border border-slate-200/80 space-y-2">
                            <div class="flex items-center justify-between text-[11px] text-slate-500">
                                <span class="font-semibold text-slate-700">Subtarefas (${prog.completedSubtasks}/${prog.totalSubtasks}) • <span class="text-indigo-600">+${Gamification.SUBTASK_XP} XP por etapa</span></span>
                                <span class="font-mono-code font-bold text-brand-600">${prog.percentage}%</span>
                            </div>
                            ${prog.totalSubtasks > 0 ? `
                                <div class="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog.percentage}" aria-label="Progresso das subtarefas">
                                    <div class="h-full bg-brand-600 transition-all duration-300" data-progress="${prog.percentage}"></div>
                                </div>
                                <ul class="space-y-1 pt-1">
                                    ${task.subtasks.map((st) => `
                                        <li>
                                            <label class="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer py-0.5 hover:text-brand-700">
                                                <span class="flex items-center gap-2 min-w-0">
                                                    <input type="checkbox" ${st.done ? 'checked' : ''} data-change="toggleSubtask" data-id="${task.id}" data-sub="${st.id}"
                                                        class="h-3.5 w-3.5 rounded border-slate-300 text-brand-600 flex-shrink-0">
                                                    <span class="${st.done ? 'line-through text-slate-400' : ''} break-words">${escapeHtml(st.title)}</span>
                                                </span>
                                                <span class="text-[10px] font-mono-code flex-shrink-0 ${st.done ? 'text-emerald-600 font-bold' : 'text-slate-400'}">+${Gamification.SUBTASK_XP} XP</span>
                                            </label>
                                        </li>
                                    `).join('')}
                                </ul>
                            ` : ''}
                            <div class="flex items-center gap-1.5 pt-1">
                                <input type="text" id="inlineSubtaskInput_${task.id}" maxlength="200"
                                    data-enter="addInlineSubtask" data-id="${task.id}"
                                    aria-label="Nova subtarefa para &quot;${safeTitle}&quot;"
                                    placeholder="Adicionar subtarefa (+${Gamification.SUBTASK_XP} XP)..."
                                    class="flex-1 text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none">
                                <button type="button" data-action="addInlineSubtask" data-id="${task.id}"
                                    class="text-[11px] bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold px-3 py-1.5 rounded-lg transition">+ Incluir</button>
                            </div>
                        </div>

                        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button type="button" data-action="startFocusOnTask" data-id="${task.id}" ${task.completed ? 'disabled' : ''}
                                class="bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-700 hover:to-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold px-3.5 py-1.5 rounded-xl transition flex items-center gap-1.5">
                                <i class="fa-solid fa-play text-[10px]"></i> Iniciar Foco (${Math.min(60, Math.max(5, task.duration))}m)
                            </button>
                            <div class="flex items-center gap-2">
                                <button type="button" data-action="openEditTaskModal" data-id="${task.id}"
                                    class="text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-200 px-3 py-1.5 rounded-xl text-xs font-medium transition">
                                    <i class="fa-solid fa-pen mr-1"></i>Editar
                                </button>
                                <button type="button" data-action="deleteTask" data-id="${task.id}"
                                    class="text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 px-2.5 py-1.5 rounded-xl text-xs font-medium transition">
                                    <i class="fa-solid fa-trash-can mr-1"></i>Excluir
                                </button>
                            </div>
                        </div>
                    </div>
                ` : ''}
            </div>
        `;
    }

    function renderList() {
        const container = document.getElementById('taskListContainer');
        if (!container) return;
        const list = filteredTasks();
        if (list.length === 0) {
            container.innerHTML = `
                <div class="text-center py-10 text-xs text-slate-500">
                    ${state.tasks.length === 0
                        ? 'Nenhuma atividade ainda. Use a captura rápida acima ou o botão <strong>Nova Atividade</strong>.'
                        : 'Nenhuma atividade encontrada com os filtros atuais.'}
                </div>`;
            return;
        }
        container.innerHTML = list.map(renderTaskRow).join('');
    }

    function renderDashboard() {
        renderMetrics();
        renderList();
    }

    store.registerRenderer(renderDashboard);

    // =====================================================================
    // CAPTURA RÁPIDA (RN-06)
    // =====================================================================
    function renderQuickPreview(rawVal) {
        const previewEl = document.getElementById('quickAddPreview');
        if (!previewEl) return;
        const trimmed = String(rawVal || '').trim();
        if (!trimmed) {
            previewEl.classList.add('hidden');
            previewEl.innerHTML = '';
            return;
        }
        const parsed = Heuristics.parseQuickTaskInput(trimmed);
        const xpEst = Gamification.calculateTaskXp(parsed);
        previewEl.classList.remove('hidden');
        previewEl.innerHTML = `
            <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <span>Detectado:</span>
                <span class="font-semibold text-brand-600">${escapeHtml(parsed.category)}</span>
                <span>• ${parsed.duration} min${parsed.durationExtracted ? '' : ' (padrão)'}</span>
                <span class="font-mono-code font-bold text-indigo-600">• +${xpEst.totalPotentialXp} XP</span>
                ${parsed.startTime ? `<span class="text-amber-600 font-semibold">• Fixo ${parsed.deadline === todayIso() ? 'hoje' : escapeHtml(formatDayLabel(parsed.deadline))} às ${parsed.startTime}</span>` : ''}
                ${parsed.deadline !== todayIso() ? `<span>• Prazo ${escapeHtml(formatDayLabel(parsed.deadline))}</span>` : ''}
            </div>`;
    }

    const debouncedPreview = debounce(renderQuickPreview, 120);

    actions.register({
        quickInputPreview: (el) => debouncedPreview(el.value),

        submitQuickTask: () => {
            const inputEl = document.getElementById('naturalInput');
            const raw = (inputEl?.value || '').trim();
            if (!raw) {
                inputEl?.focus();
                return;
            }
            const parsed = Heuristics.parseQuickTaskInput(raw);
            // Horário fixo vale para o dia do prazo ("consulta 15/01 às 14h"); sem data, é hoje
            const day = parsed.deadline;
            let startTime = parsed.startTime;
            let conflictMsg = '';

            if (startTime) {
                const check = Scheduler.checkScheduleConflict(startTime, parsed.duration, state.tasks, null, day);
                if (check.hasConflict) {
                    conflictMsg = `O horário ${startTime} está ocupado por "${check.conflicts[0].title}", então ela ficou sem horário fixo.`;
                    startTime = null;
                }
            }

            const task = Validation.sanitizeTask({
                id: Ids.newId('task'),
                title: parsed.title,
                category: parsed.category,
                deadline: parsed.deadline,
                duration: parsed.duration,
                urgency: parsed.urgency,
                importance: parsed.importance,
                isFixed: Boolean(startTime),
                startTime,
                scheduledDate: startTime ? day : null
            });

            const ok = commit(`Adicionar "${task.title}"`, (s) => { s.tasks.push(task); });
            if (!ok) return;
            inputEl.value = '';
            renderQuickPreview('');
            if (conflictMsg) showToast(`"${task.title}" adicionada. ${conflictMsg}`, 'warning', true);
            else showToast(`"${task.title}" adicionada!`, 'success', true);
        },

        // -----------------------------------------------------------------
        // Filtros
        // -----------------------------------------------------------------
        setCategoryFilter: (el) => {
            state.ui.filterCategory = el.getAttribute('data-cat');
            document.querySelectorAll('.cat-pill-btn').forEach((btn) => {
                const active = btn.getAttribute('data-cat') === state.ui.filterCategory;
                btn.setAttribute('aria-pressed', active ? 'true' : 'false');
                btn.classList.toggle('cat-pill-active', active);
            });
            renderList();
            utils.applyProgressWidths();
        },

        clearAllFilters: () => {
            const statusEl = document.getElementById('filterStatus');
            const searchEl = document.getElementById('searchTaskInput');
            if (statusEl) statusEl.value = 'all';
            if (searchEl) searchEl.value = '';
            actions.run('setCategoryFilter', document.querySelector('.cat-pill-btn[data-cat="all"]'));
        },

        filterChanged: debounce(() => {
            renderList();
            utils.applyProgressWidths();
        }, 120),

        // -----------------------------------------------------------------
        // Ações por tarefa
        // -----------------------------------------------------------------
        toggleTaskExpand: (el) => {
            const id = el.getAttribute('data-id');
            const set = state.ui.expandedTaskIds;
            if (set.has(id)) set.delete(id);
            else set.add(id);
            renderList();
            utils.applyProgressWidths();
            // Mantém o foco do teclado na linha após re-renderizar
            document.querySelector(`[data-action="toggleTaskExpand"][data-id="${id}"]`)?.focus();
        },

        toggleTaskComplete: (el, e) => {
            const task = findTask(el.getAttribute('data-id'));
            if (!task) return;
            const willComplete = !task.completed;
            const xpBefore = state.profile.totalXp;
            commit(`${willComplete ? 'Concluir' : 'Reabrir'} "${task.title}"`, (s) => {
                const t = s.tasks.find((x) => x.id === task.id);
                t.completed = willComplete;
                t.subtasks.forEach((st) => { st.done = willComplete; });
            });
            const gained = state.profile.totalXp - xpBefore;
            if (gained > 0) SP.UI.effects.xpPop(gained, e);
        },

        toggleSubtask: (el, e) => {
            const taskId = el.getAttribute('data-id');
            const subId = el.getAttribute('data-sub');
            const task = findTask(taskId);
            const st = task && task.subtasks.find((x) => x.id === subId);
            if (!st) return;
            const xpBefore = state.profile.totalXp;
            commit(`Etapa "${st.title}"`, (s) => {
                const t = s.tasks.find((x) => x.id === taskId);
                const sub = t.subtasks.find((x) => x.id === subId);
                sub.done = !sub.done;
            });
            const gained = state.profile.totalXp - xpBefore;
            if (gained > 0) SP.UI.effects.xpPop(gained, e);
            document.querySelector(`[data-change="toggleSubtask"][data-sub="${subId}"][data-id="${taskId}"]`)?.focus();
        },

        addInlineSubtask: (el) => {
            const taskId = el.getAttribute('data-id');
            const inputEl = document.getElementById(`inlineSubtaskInput_${taskId}`);
            const title = (inputEl?.value || '').trim().slice(0, 200);
            if (!title) {
                inputEl?.focus();
                return;
            }
            const task = findTask(taskId);
            if (!task) return;
            if (task.subtasks.length >= Validation.LIMITS.subtasksMax) {
                showToast(`Limite de ${Validation.LIMITS.subtasksMax} subtarefas por atividade.`, 'warning');
                return;
            }
            commit(`Adicionar subtarefa em "${task.title}"`, (s) => {
                s.tasks.find((x) => x.id === taskId).subtasks.push({ id: Ids.newId('sub'), title, done: false });
            });
            document.getElementById(`inlineSubtaskInput_${taskId}`)?.focus();
        },

        deleteTask: (el) => {
            const task = findTask(el.getAttribute('data-id'));
            if (!task) return;
            const ok = commit(`Excluir "${task.title}"`, (s) => {
                s.tasks = s.tasks.filter((t) => t.id !== task.id);
                state.ui.expandedTaskIds.delete(task.id);
            });
            if (ok) showToast(`"${task.title}" excluída.`, 'info', true);
        }
    });
})();
