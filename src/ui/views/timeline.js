/**
 * @fileoverview Aba "Horários do Dia": navegação entre dias, time-blocking automático (RN-02),
 * linha do tempo e exportação iCalendar (.ics).
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Scheduler, Calendar, Validation } = SP;
    const { utils, store, actions, state } = SP.UI;
    const { escapeHtml, showToast, todayIso, addDays, formatDayLabel, formatDateBR } = utils;
    const { info, commit } = store;

    function renderDayNav() {
        const day = state.ui.selectedDay;
        const label = document.getElementById('timelineDayLabel');
        const input = document.getElementById('timelineDayInput');
        const todayBtn = document.getElementById('timelineTodayBtn');
        if (label) label.textContent = `${formatDayLabel(day)} • ${formatDateBR(day)}`;
        if (input && input.value !== day) input.value = day;
        if (todayBtn) todayBtn.disabled = day === todayIso();
    }

    function renderSettingsInputs() {
        const s = state.settings;
        const set = (id, prop, value) => {
            const el = document.getElementById(id);
            if (el && el[prop] !== value) el[prop] = value;
        };
        set('cfgWorkStart', 'value', s.workStart);
        set('cfgWorkEnd', 'value', s.workEnd);
        set('cfgBufferMinutes', 'value', String(s.bufferMinutes));
        set('cfgLunchBreak', 'checked', Boolean(s.includeLunchBreak));
        const lunchLabel = document.getElementById('cfgLunchLabel');
        if (lunchLabel) lunchLabel.textContent = `Pausa ${s.lunchStart}–${s.lunchEnd}`;
    }

    function renderTimeline() {
        renderDayNav();
        renderSettingsInputs();

        const container = document.getElementById('timelineContainer');
        if (!container) return;
        const day = state.ui.selectedDay;
        const timeline = Scheduler.buildDayTimeline(state.tasks, { ...state.settings, date: day });

        // Pendentes sem horário (candidatas a alocação) — tarefas agendadas em outros dias não contam
        const unscheduled = state.tasks.filter((t) => !t.completed && !t.startTime);
        const banner = document.getElementById('unscheduledTasksBanner');
        if (banner) {
            banner.classList.toggle('hidden', unscheduled.length === 0);
            banner.innerHTML = unscheduled.length === 0 ? '' : `
                <div class="flex flex-wrap items-center justify-between gap-3 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 text-xs">
                    <span class="text-amber-900"><strong>${unscheduled.length} atividade(s)</strong> ainda sem horário.</span>
                    <button type="button" data-action="runAutoSchedule" class="bg-amber-600 hover:bg-amber-700 text-white font-semibold px-3 py-1.5 rounded-xl transition">
                        Alocar em ${escapeHtml(formatDayLabel(day).toLowerCase())}
                    </button>
                </div>`;
        }

        const timeCol = (block, cls) => `<div class="w-24 font-mono-code text-[11px] ${cls} text-right flex-shrink-0">${block.startTime} – ${block.endTime}</div>`;

        container.innerHTML = timeline.map((block) => {
            if (block.type === 'free') {
                return `
                    <div class="flex items-center gap-3 py-1.5">
                        ${timeCol(block, 'text-slate-400')}
                        <div class="flex-1 border border-dashed border-slate-300 rounded-xl px-3.5 py-2 flex items-center justify-between text-xs text-slate-500">
                            <span>Livre (${block.duration} min)</span>
                            <button type="button" data-action="openNewTaskAtSlot" data-start="${block.startTime}" data-duration="${Math.min(120, block.duration)}"
                                class="text-brand-600 hover:underline font-medium" aria-label="Agendar atividade às ${block.startTime}">+ Agendar</button>
                        </div>
                    </div>`;
            }
            if (block.type === 'break') {
                return `
                    <div class="flex items-center gap-3 py-1.5">
                        ${timeCol(block, 'text-amber-600')}
                        <div class="flex-1 bg-amber-50/60 border border-amber-200/80 rounded-xl px-3.5 py-2 text-xs text-amber-900 font-medium">
                            <i class="fa-solid fa-mug-saucer mr-1.5 text-amber-600"></i>${escapeHtml(block.title)}
                        </div>
                    </div>`;
            }
            const t = block.task;
            const d = info(t);
            const xp = t.completed ? `+${d.earnedXp} XP ganhos` : `+${d.xp.totalPotentialXp} XP`;
            return `
                <div class="flex items-center gap-3 py-1.5">
                    ${timeCol(block, 'font-semibold text-slate-700')}
                    <div class="flex-1 bg-slate-50 border border-slate-200/90 border-l-4 ${block.isFixed ? 'border-l-slate-700' : 'border-l-brand-600'} rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div class="min-w-0">
                            <span class="text-xs font-semibold text-slate-900 ${block.completed ? 'line-through opacity-60' : ''}">${escapeHtml(block.title)}</span>
                            <span class="text-[11px] text-slate-500 ml-2">${block.duration}m • ${xp}${block.isFixed ? ' • fixo' : ''}${block.completed ? ' • concluída' : ''}</span>
                            ${block.overlaps ? '<span class="block text-[11px] text-rose-700 font-semibold mt-0.5"><i class="fa-solid fa-triangle-exclamation mr-1"></i>Sobreposição com o bloco anterior — ajuste o horário.</span>' : ''}
                        </div>
                        <button type="button" data-action="openEditTaskModal" data-id="${t.id}" aria-label="Editar &quot;${escapeHtml(t.title)}&quot;" title="Editar"
                            class="text-slate-500 hover:text-slate-800 text-xs px-1.5"><i class="fa-solid fa-pen"></i></button>
                    </div>
                </div>`;
        }).join('');
    }

    store.registerRenderer(renderTimeline);

    function readScheduleSettingsFromForm() {
        const patch = {};
        const ws = document.getElementById('cfgWorkStart')?.value;
        const we = document.getElementById('cfgWorkEnd')?.value;
        const buf = document.getElementById('cfgBufferMinutes')?.value;
        const lunch = document.getElementById('cfgLunchBreak');
        if (ws) patch.workStart = ws;
        if (we) patch.workEnd = we;
        if (buf !== undefined) patch.bufferMinutes = Number(buf);
        if (lunch) patch.includeLunchBreak = lunch.checked;
        return Validation.sanitizeSettings({ ...state.settings, ...patch });
    }

    function runSchedule() {
        const day = state.ui.selectedDay;
        const settings = readScheduleSettingsFromForm();
        let result = null;
        const ok = commit(`Organizar ${formatDayLabel(day)}`, (s) => {
            s.settings = settings;
            result = Scheduler.autoScheduleTimeBlocks(s.tasks, { ...settings, date: day });
            s.tasks = result.tasks.map((t) => {
                // remove campos calculados do motor (não fazem parte do modelo salvo)
                const { score, scoreBreakdown, timeSlot, unscheduledReason, ...clean } = t;
                return clean;
            });
        });
        if (!ok || !result) return;
        const msg = result.unscheduledCount > 0
            ? `${result.scheduledCount} atividade(s) em ${formatDayLabel(day).toLowerCase()}; ${result.unscheduledCount} não couberam no expediente.`
            : `Horários organizados: ${result.scheduledCount} atividade(s) em ${formatDayLabel(day).toLowerCase()}.`;
        showToast(msg, result.unscheduledCount > 0 ? 'warning' : 'success', true);
    }

    actions.register({
        runAutoSchedule: runSchedule,

        scheduleSettingChanged: () => {
            const ws = Scheduler.timeToMinutes(document.getElementById('cfgWorkStart')?.value);
            const we = Scheduler.timeToMinutes(document.getElementById('cfgWorkEnd')?.value);
            if (ws === null || we === null || we <= ws) {
                showToast('O fim do expediente precisa ser depois do início.', 'warning');
                renderSettingsInputs(); // volta aos valores válidos
                return;
            }
            runSchedule();
        },

        prevDay: () => { state.ui.selectedDay = addDays(state.ui.selectedDay, -1); renderTimeline(); },
        nextDay: () => { state.ui.selectedDay = addDays(state.ui.selectedDay, 1); renderTimeline(); },
        goToday: () => { state.ui.selectedDay = todayIso(); renderTimeline(); },
        pickDay: (el) => {
            if (Validation.isValidDate(el.value)) {
                state.ui.selectedDay = el.value;
                renderTimeline();
            }
        },

        exportIcs: (el) => {
            const scope = el.getAttribute('data-scope');
            const day = state.ui.selectedDay;
            const { content, count } = Calendar.buildICS(state.tasks, scope === 'day' ? { date: day } : {});
            if (count === 0) {
                showToast(scope === 'day' ? `Nenhuma atividade com horário em ${formatDayLabel(day).toLowerCase()}.` : 'Nenhuma atividade com horário para exportar.', 'warning');
                return;
            }
            const name = scope === 'day' ? `smartplanner-${day}.ics` : `smartplanner-agenda-${todayIso()}.ics`;
            utils.downloadFile(name, content, 'text/calendar;charset=utf-8');
            showToast(`${count} atividade(s) exportada(s) para ${name}.`, 'success');
        }
    });
})();
