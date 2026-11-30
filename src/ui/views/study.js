/**
 * @fileoverview Abas "Planos de Estudo" (RN-07), "Estatísticas" (RF-06) e o simulador
 * do Score (RN-01) na aba "Documentação".
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { StudyPlans, Scheduler, Scoring, Gamification } = SP;
    const { utils, store, actions, state } = SP.UI;
    const { escapeHtml, showToast, todayIso, formatDayLabel, formatScore } = utils;
    const { commit } = store;

    // =====================================================================
    // PLANOS DE ESTUDO
    // =====================================================================
    function readPlanForm() {
        return {
            method: document.getElementById('planMethod')?.value || 'pomodoro',
            subjectA: (document.getElementById('planSubjectA')?.value || '').trim() || 'Disciplina Principal',
            subjectB: (document.getElementById('planSubjectB')?.value || '').trim() || 'Disciplina Complementar',
            difficulty: document.getElementById('planDifficulty')?.value || 'medium',
            autoSchedule: document.getElementById('planAutoSchedule')?.checked ?? true
        };
    }

    function renderStudyPreview() {
        const form = readPlanForm();
        document.getElementById('secondSubjectWrapper')?.classList.toggle('hidden', form.method !== 'intercalado');
        const container = document.getElementById('studyPlanLivePreview');
        if (!container) return;
        const tasks = StudyPlans.generateStudyPlanTasks(form);
        const totalMin = tasks.reduce((s, t) => s + t.duration, 0);
        container.innerHTML = `
            <ol class="space-y-2">
                ${tasks.map((pt, i) => `
                    <li class="p-3 bg-slate-50 rounded-xl border border-slate-200/80 text-xs flex items-center justify-between gap-3">
                        <div class="min-w-0">
                            <span class="font-semibold text-slate-800">${i + 1}. ${escapeHtml(pt.title)}</span>
                            <p class="text-[11px] text-slate-500 mt-0.5">${pt.subtasks.length} subtarefas incluídas • ${pt.duration} min</p>
                        </div>
                        <span class="font-mono-code text-indigo-600 font-bold bg-indigo-50 px-2.5 py-1 rounded-lg flex-shrink-0">+${Gamification.calculateTaskXp(pt).totalPotentialXp} XP</span>
                    </li>`).join('')}
            </ol>
            <p class="text-[11px] text-slate-500 mt-3">Total: ${tasks.length} blocos • ${totalMin} min (${(totalMin / 60).toFixed(1).replace('.', ',')}h)</p>`;
    }

    // =====================================================================
    // ESTATÍSTICAS
    // =====================================================================
    function renderAnalytics() {
        const total = state.tasks.length;
        const completed = state.tasks.filter((t) => t.completed).length;
        const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
        const plannedMin = state.tasks.reduce((s, t) => s + (Number(t.duration) || 0), 0);
        const executedMin = state.tasks.reduce((s, t) => {
            if (t.completed) return s + Math.max(Number(t.duration) || 0, Number(t.actualMinutes) || 0);
            return s + (Number(t.actualMinutes) || 0);
        }, 0);
        const effort = Math.round(state.tasks.reduce((s, t) => s + ((Number(t.duration) || 0) * (Number(t.importance) || 3) * (Number(t.urgency) || 3)) / 25, 0));

        const set = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        set('statCompletionRate', `${rate}% (${completed}/${total})`);
        set('statExecutedVsPlanned', `${executedMin}m / ${plannedMin}m`);
        set('statEffortVolume', `${effort} pts`);
        set('statStreak', `${state.profile.streakDays} dia(s)`);
        set('statBenchmark', `${state.ui.lastBenchmarkMs.toFixed(2).replace('.', ',')} ms`);
    }

    // =====================================================================
    // SIMULADOR RN-01 (Equação 1 do artigo, sem ajustes)
    // =====================================================================
    function renderSimulator() {
        const u = parseFloat(document.getElementById('simUrgency')?.value || '4');
        const i = parseFloat(document.getElementById('simImportance')?.value || '5');
        const days = parseInt(document.getElementById('simDays')?.value || '0', 10);
        const set = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        set('simUrgencyVal', u.toFixed(1).replace('.', ','));
        set('simImportanceVal', i.toFixed(1).replace('.', ','));
        set('simDaysVal', days < 0 ? `${days}d (vencido)` : `${days}d`);

        const ref = new Date();
        const deadline = utils.addDays(todayIso(ref), days);
        const sb = Scoring.calculatePriorityScore({ urgency: u, importance: i, deadline }, { referenceDate: ref, includeFocusBonus: false });
        const quad = Scoring.classifyEisenhower({ urgency: u, importance: i });
        const out = document.getElementById('simFormulaOutput');
        if (out) {
            out.innerHTML = `
                Score = (${u.toFixed(1)}×0,4) + (${i.toFixed(1)}×0,4) + (${formatScore(sb.deadlineFactor)}×0,2)
                = <strong>${formatScore(sb.baseScore)}</strong> • Quadrante: <strong>${quad.code} (${escapeHtml(quad.title)})</strong>`;
        }
    }

    store.registerRenderer(renderAnalytics);

    actions.register({
        studyPlanChanged: renderStudyPreview,
        simulatorChanged: renderSimulator,

        generateStudyPlan: () => {
            const form = readPlanForm();
            const generated = StudyPlans.generateStudyPlanTasks(form);
            const day = todayIso();
            let unscheduled = 0;
            const ok = commit('Gerar Plano de Estudo', (s) => {
                s.tasks.push(...generated);
                if (form.autoSchedule) {
                    const result = Scheduler.autoScheduleTimeBlocks(s.tasks, { ...s.settings, date: day });
                    unscheduled = result.tasks.filter((t) => generated.some((g) => g.id === t.id) && !t.startTime).length;
                    s.tasks = result.tasks.map(({ score, scoreBreakdown, timeSlot, unscheduledReason, ...clean }) => clean);
                }
            });
            if (!ok) return;
            window.SmartPlannerApp.switchTab('dashboard');
            showToast(
                unscheduled > 0
                    ? `${generated.length} blocos adicionados; ${unscheduled} não couberam em ${formatDayLabel(day).toLowerCase()}.`
                    : `${generated.length} blocos de estudo adicionados!`,
                unscheduled > 0 ? 'warning' : 'success',
                true
            );
        }
    });

    SP.UI.study = { renderStudyPreview, renderSimulator };
})();
