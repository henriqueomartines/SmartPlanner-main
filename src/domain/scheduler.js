/**
 * @fileoverview Motor Determinístico de Agendamento (Time-Blocking — RN-02)
 * e Validador de Conflitos de Intervalo Horário (RN-05).
 *
 * Modelo de dia: cada tarefa com horário pertence a um dia (`scheduledDate`, YYYY-MM-DD).
 * O agendamento e a linha do tempo trabalham sempre sobre UM dia, sem tocar nos demais.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        const Scoring = require('./scoring.js');
        module.exports = factory(Scoring);
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Scheduler = factory(root.SmartPlanner.Scoring);
    }
})(typeof self !== 'undefined' ? self : this, function (Scoring) {
    'use strict';

    /**
     * Converte horário "HH:MM" para minutos desde 00:00.
     * @param {string} timeStr
     * @returns {number|null}
     */
    function timeToMinutes(timeStr) {
        if (!timeStr || typeof timeStr !== 'string') return null;
        const match = timeStr.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
        if (!match) return null;
        return parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
    }

    /**
     * Converte minutos desde 00:00 para string "HH:MM".
     * @param {number} totalMinutes
     * @returns {string}
     */
    function minutesToTime(totalMinutes) {
        const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
        const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
        const mm = String(clamped % 60).padStart(2, '0');
        return `${hh}:${mm}`;
    }

    /**
     * Formata um intervalo em minutos para "HH:MM - HH:MM".
     * @param {number} startMin
     * @param {number} endMin
     * @returns {string}
     */
    function formatSlot(startMin, endMin) {
        return `${minutesToTime(startMin)} - ${minutesToTime(endMin)}`;
    }

    function todayIso(ref) {
        const d = ref ? new Date(ref) : new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /** Dia ao qual a tarefa com horário pertence (dados legados sem data contam como "hoje"). */
    function taskDay(task, fallbackDay) {
        return task.scheduledDate || fallbackDay;
    }

    /** Intervalo [início, fim) em minutos de uma tarefa com horário, ou null. */
    function taskInterval(task) {
        const s = timeToMinutes(task.startTime);
        if (s === null) return null;
        const dur = Math.max(5, Number(task.duration) || 60);
        const e = timeToMinutes(task.endTime);
        return { startMin: s, endMin: e !== null && e > s ? e : s + dur };
    }

    /**
     * RN-05: Prevenção de Conflitos de Horário.
     * Verifica se [startMin, endMin) colide com qualquer tarefa do MESMO dia — inclusive
     * tarefas concluídas, pois o horário delas já foi usado.
     *
     * @param {string} startTime - "HH:MM"
     * @param {number} duration - duração em minutos
     * @param {Array<Object>} existingTasks - lista de tarefas existentes
     * @param {string|null} [ignoreTaskId] - ID da própria tarefa em caso de edição
     * @param {string} [date] - dia (YYYY-MM-DD); padrão: hoje
     * @returns {{ hasConflict: boolean, conflicts: Array<Object>, startTime: string, endTime: string }}
     */
    function checkScheduleConflict(startTime, duration, existingTasks, ignoreTaskId = null, date) {
        const startMin = timeToMinutes(startTime);
        const dur = Math.max(5, Number(duration) || 60);
        const day = date || todayIso();
        const fallbackDay = day;

        if (startMin === null) {
            return { hasConflict: false, conflicts: [], startTime: null, endTime: null };
        }

        const endMin = startMin + dur;
        const conflicts = [];

        for (const t of existingTasks || []) {
            if (!t || (ignoreTaskId && String(t.id) === String(ignoreTaskId))) continue;
            if (taskDay(t, fallbackDay) !== day) continue;
            const iv = taskInterval(t);
            if (!iv) continue;

            // Interseção de intervalos semiabertos [startMin, endMin) e [tStart, tEnd)
            if (startMin < iv.endMin && endMin > iv.startMin) {
                conflicts.push({
                    id: t.id,
                    title: t.title,
                    startTime: minutesToTime(iv.startMin),
                    endTime: minutesToTime(iv.endMin),
                    isFixed: Boolean(t.isFixed),
                    completed: Boolean(t.completed)
                });
            }
        }

        return {
            hasConflict: conflicts.length > 0,
            conflicts,
            startTime: minutesToTime(startMin),
            endTime: minutesToTime(endMin)
        };
    }

    /**
     * Calcula as janelas contínuas livres dentro do expediente a partir de intervalos ocupados.
     * Intervalos com `padding` recebem o tempo de transição antes e depois.
     *
     * @param {number} dayStartMin
     * @param {number} dayEndMin
     * @param {Array<{startMin: number, endMin: number, padding?: number}>} occupiedIntervals
     * @returns {Array<{startMin: number, endMin: number, duration: number}>}
     */
    function computeFreeWindows(dayStartMin, dayEndMin, occupiedIntervals) {
        const sorted = [...occupiedIntervals]
            .map((i) => ({
                startMin: i.startMin - (i.padding || 0),
                endMin: i.endMin + (i.padding || 0)
            }))
            .filter((i) => i.endMin > dayStartMin && i.startMin < dayEndMin)
            .map((i) => ({
                startMin: Math.max(dayStartMin, i.startMin),
                endMin: Math.min(dayEndMin, i.endMin)
            }))
            .sort((a, b) => a.startMin - b.startMin);

        // Mescla intervalos sobrepostos ou adjacentes
        const merged = [];
        for (const interval of sorted) {
            if (merged.length === 0 || merged[merged.length - 1].endMin < interval.startMin) {
                merged.push({ ...interval });
            } else {
                merged[merged.length - 1].endMin = Math.max(merged[merged.length - 1].endMin, interval.endMin);
            }
        }

        const freeWindows = [];
        let cursor = dayStartMin;

        for (const block of merged) {
            if (block.startMin > cursor) {
                freeWindows.push({ startMin: cursor, endMin: block.startMin, duration: block.startMin - cursor });
            }
            cursor = Math.max(cursor, block.endMin);
        }

        if (cursor < dayEndMin) {
            freeWindows.push({ startMin: cursor, endMin: dayEndMin, duration: dayEndMin - cursor });
        }

        return freeWindows;
    }

    function readDayConfig(config) {
        const dayStartMin = timeToMinutes(config.workStart || '08:00') ?? 480;
        let dayEndMin = timeToMinutes(config.workEnd || '18:00') ?? 1080;
        if (dayEndMin <= dayStartMin) dayEndMin = Math.min(24 * 60 - 1, dayStartMin + 600);

        const lunch = [];
        if (config.includeLunchBreak) {
            const lStart = timeToMinutes(config.lunchStart || '12:00');
            const lEnd = timeToMinutes(config.lunchEnd || '13:00');
            if (lStart !== null && lEnd !== null && lEnd > lStart) {
                lunch.push({ startMin: lStart, endMin: lEnd, padding: 0, type: 'lunch' });
            }
        }

        return {
            dayStartMin,
            dayEndMin,
            buffer: Math.max(0, Number(config.bufferMinutes) || 0),
            lunch,
            date: config.date || todayIso(config.referenceDate)
        };
    }

    /**
     * Blocos ocupados de um dia: almoço, compromissos fixos e tarefas concluídas com horário.
     * @returns {Array<{startMin, endMin, padding, type, taskId}>}
     */
    function collectOccupied(tasks, cfg, ignoreTaskId) {
        const fallbackDay = cfg.date;
        const occupied = [...cfg.lunch];
        for (const t of tasks || []) {
            if (!t || (ignoreTaskId && String(t.id) === String(ignoreTaskId))) continue;
            if (taskDay(t, fallbackDay) !== cfg.date) continue;
            const iv = taskInterval(t);
            if (!iv) continue;
            if (t.completed || t.isFixed) {
                occupied.push({ ...iv, padding: cfg.buffer, type: t.completed ? 'done' : 'fixed', taskId: t.id });
            }
        }
        return occupied;
    }

    /**
     * Primeiro horário livre do dia que comporta `duration` (usado para sugerir horário no modal).
     * Considera tarefas fixas, concluídas e também as flexíveis já agendadas no dia.
     */
    function findNextFreeSlot(tasks, duration, config = {}, ignoreTaskId = null) {
        const cfg = readDayConfig(config);
        const fallbackDay = cfg.date;
        const occupied = [...cfg.lunch];
        for (const t of tasks || []) {
            if (!t || (ignoreTaskId && String(t.id) === String(ignoreTaskId))) continue;
            if (taskDay(t, fallbackDay) !== cfg.date) continue;
            const iv = taskInterval(t);
            if (iv) occupied.push({ ...iv, padding: cfg.buffer });
        }
        const dur = Math.max(5, Number(duration) || 60);
        const win = computeFreeWindows(cfg.dayStartMin, cfg.dayEndMin, occupied).find((w) => w.duration >= dur);
        return win ? minutesToTime(win.startMin) : null;
    }

    /**
     * RN-02: Algoritmo Determinístico de Agendamento Automático em Blocos Livres (Time-Blocking)
     * - Trabalha sobre UM dia (`config.date`, padrão: hoje); tarefas de outros dias não são tocadas.
     * - Respeita compromissos fixos, tarefas concluídas com horário e a pausa de almoço.
     * - O tempo de transição (`bufferMinutes`) separa cada atividade das vizinhas — inclusive
     *   de compromissos fixos e tarefas concluídas (não se aplica ao almoço, que já é pausa).
     * - Ordena tarefas flexíveis pendentes em ordem decrescente de Score (RN-01).
     * - Aloca cada tarefa na primeira janela contínua com duração suficiente (First-Fit Decreasing).
     *
     * @param {Array<Object>} tasks - Lista de tarefas
     * @param {Object} [config] - Parâmetros do expediente
     * @returns {Object} Resultado do agendamento + métricas de desempenho (RNF-01)
     */
    function autoScheduleTimeBlocks(tasks, config = {}) {
        const startPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const cfg = readDayConfig(config);
        const userEnergy = config.userEnergy !== undefined ? Number(config.userEnergy) : 80;
        const referenceDate = config.referenceDate || new Date();
        const includeFocusBonus = config.includeFocusBonus === true;
        const fallbackDay = cfg.date;

        const clonedTasks = (tasks || []).map((t) => ({
            ...t,
            subtasks: Array.isArray(t.subtasks) ? t.subtasks.map((s) => ({ ...s })) : []
        }));

        const occupied = collectOccupied(clonedTasks, cfg);
        const fixedTasks = [];
        const flexiblePendingTasks = [];
        const untouched = [];

        for (const task of clonedTasks) {
            const scoreData = Scoring.calculatePriorityScore(task, { userEnergy, referenceDate, includeFocusBonus });
            task.score = scoreData.total;
            task.scoreBreakdown = scoreData;

            const hasTime = timeToMinutes(task.startTime) !== null;
            const onThisDay = hasTime && taskDay(task, fallbackDay) === cfg.date;
            const onOtherDay = hasTime && !onThisDay;

            if (task.completed || onOtherDay) {
                untouched.push(task);
            } else if (task.isFixed && onThisDay) {
                const iv = taskInterval(task);
                task.startTime = minutesToTime(iv.startMin);
                task.endTime = minutesToTime(iv.endMin);
                task.scheduledDate = cfg.date;
                task.timeSlot = formatSlot(iv.startMin, iv.endMin);
                task.unscheduledReason = null;
                fixedTasks.push(task);
            } else {
                // Flexível sem horário ou já agendada neste dia: será (re)alocada
                task.isFixed = false;
                flexiblePendingTasks.push(task);
            }
        }

        // Ordena por Score; desempate: menor prazo -> maior importância -> menor duração -> id
        flexiblePendingTasks.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            if (a.scoreBreakdown.daysUntilDeadline !== b.scoreBreakdown.daysUntilDeadline) {
                return a.scoreBreakdown.daysUntilDeadline - b.scoreBreakdown.daysUntilDeadline;
            }
            if (b.importance !== a.importance) return b.importance - a.importance;
            if ((a.duration || 60) !== (b.duration || 60)) return (a.duration || 60) - (b.duration || 60);
            return String(a.id).localeCompare(String(b.id));
        });

        const freeWindows = computeFreeWindows(cfg.dayStartMin, cfg.dayEndMin, occupied);
        const scheduledFlexible = [];
        const unscheduledTasks = [];

        for (const task of flexiblePendingTasks) {
            const dur = Math.max(5, Number(task.duration) || 60);
            let allocated = false;

            for (let i = 0; i < freeWindows.length; i++) {
                const win = freeWindows[i];
                if (win.duration >= dur) {
                    const allocStart = win.startMin;
                    const allocEnd = allocStart + dur;

                    task.startTime = minutesToTime(allocStart);
                    task.endTime = minutesToTime(allocEnd);
                    task.scheduledDate = cfg.date;
                    task.timeSlot = formatSlot(allocStart, allocEnd);
                    task.unscheduledReason = null;

                    scheduledFlexible.push(task);
                    occupied.push({ startMin: allocStart, endMin: allocEnd, padding: cfg.buffer, type: 'scheduled', taskId: task.id });

                    // Desconta a tarefa e a transição da janela
                    const nextStart = Math.min(win.endMin, allocEnd + cfg.buffer);
                    win.startMin = nextStart;
                    win.duration = win.endMin - nextStart;
                    if (win.duration <= 0) freeWindows.splice(i, 1);
                    allocated = true;
                    break;
                }
            }

            if (!allocated) {
                task.startTime = null;
                task.endTime = null;
                task.scheduledDate = null;
                task.timeSlot = null;
                task.unscheduledReason = 'Sem janela contínua suficiente no horário operacional';
                unscheduledTasks.push(task);
            }
        }

        const allUpdatedTasks = [...fixedTasks, ...scheduledFlexible, ...unscheduledTasks, ...untouched].sort((a, b) => {
            if (Boolean(a.completed) !== Boolean(b.completed)) return a.completed ? 1 : -1;
            if ((b.score || 0) !== (a.score || 0)) return (b.score || 0) - (a.score || 0);
            return String(a.id).localeCompare(String(b.id));
        });

        const finalFreeWindows = computeFreeWindows(cfg.dayStartMin, cfg.dayEndMin, occupied.map((o) => ({ ...o, padding: 0 })));
        const totalWorkMinutes = Math.max(1, cfg.dayEndMin - cfg.dayStartMin);
        const totalFreeMinutes = finalFreeWindows.reduce((acc, w) => acc + w.duration, 0);
        const totalOccupiedMinutes = Math.max(0, totalWorkMinutes - totalFreeMinutes);
        const occupancyRate = Math.min(100, Math.round((totalOccupiedMinutes / totalWorkMinutes) * 100));

        const endPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const executionTimeMs = Number(Math.max(0.05, endPerf - startPerf).toFixed(2));

        return {
            tasks: allUpdatedTasks,
            date: cfg.date,
            scheduledCount: fixedTasks.length + scheduledFlexible.length,
            unscheduledCount: unscheduledTasks.length,
            freeWindows: finalFreeWindows.map((w) => ({
                startTime: minutesToTime(w.startMin),
                endTime: minutesToTime(w.endMin),
                duration: w.duration,
                label: formatSlot(w.startMin, w.endMin)
            })),
            occupancyRate,
            totalWorkMinutes,
            totalOccupiedMinutes,
            totalFreeMinutes,
            executionTimeMs
        };
    }

    /**
     * Linha do tempo cronológica de um dia (ocupados + janelas livres intercaladas).
     * Itens que se sobrepõem (dados antigos) são marcados com `overlaps: true`.
     *
     * @param {Array<Object>} tasks
     * @param {Object} [config] - inclui `date` (YYYY-MM-DD)
     * @returns {Array<Object>} Blocos cronológicos ordenados
     */
    function buildDayTimeline(tasks, config = {}) {
        const cfg = readDayConfig(config);
        const fallbackDay = cfg.date;
        const scheduledItems = [];

        for (const l of cfg.lunch) {
            scheduledItems.push({
                type: 'break',
                id: 'lunch-break',
                title: 'Pausa de Almoço / Recuperação Cognitiva',
                startMin: l.startMin,
                endMin: l.endMin,
                startTime: minutesToTime(l.startMin),
                endTime: minutesToTime(l.endMin),
                duration: l.endMin - l.startMin
            });
        }

        for (const task of tasks || []) {
            if (taskDay(task, fallbackDay) !== cfg.date) continue;
            const iv = taskInterval(task);
            if (!iv) continue;

            scheduledItems.push({
                type: 'task',
                id: task.id,
                task,
                title: task.title,
                category: task.category,
                isFixed: Boolean(task.isFixed),
                completed: Boolean(task.completed),
                score: task.score,
                startMin: iv.startMin,
                endMin: iv.endMin,
                startTime: minutesToTime(iv.startMin),
                endTime: minutesToTime(iv.endMin),
                duration: iv.endMin - iv.startMin
            });
        }

        scheduledItems.sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin || String(a.id).localeCompare(String(b.id)));

        const timeline = [];
        let cursor = cfg.dayStartMin;

        for (const item of scheduledItems) {
            if (item.startMin > cursor) {
                timeline.push({
                    type: 'free',
                    startMin: cursor,
                    endMin: item.startMin,
                    startTime: minutesToTime(cursor),
                    endTime: minutesToTime(item.startMin),
                    duration: item.startMin - cursor
                });
            }
            if (item.startMin < cursor) item.overlaps = true;
            timeline.push(item);
            cursor = Math.max(cursor, item.endMin);
        }

        if (cursor < cfg.dayEndMin) {
            timeline.push({
                type: 'free',
                startMin: cursor,
                endMin: cfg.dayEndMin,
                startTime: minutesToTime(cursor),
                endTime: minutesToTime(cfg.dayEndMin),
                duration: cfg.dayEndMin - cursor
            });
        }

        return timeline;
    }

    return {
        timeToMinutes,
        minutesToTime,
        formatSlot,
        checkScheduleConflict,
        computeFreeWindows,
        findNextFreeSlot,
        autoScheduleTimeBlocks,
        buildDayTimeline
    };
});
