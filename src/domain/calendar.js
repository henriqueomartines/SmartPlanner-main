/**
 * @fileoverview Exportação iCalendar (RFC 5545) e política de retenção de dados.
 *
 *  - buildICS: gera um arquivo .ics com as atividades agendadas, compatível com Google Agenda,
 *    Outlook e Apple Calendário (trabalho futuro proposto no artigo).
 *  - purgeExpiredTasks: remove atividades concluídas há mais de N dias
 *    (LGPD Art. 6º, III — necessidade; Art. 15 — término do tratamento).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Calendar = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /** Escapa texto conforme RFC 5545 §3.3.11. */
    function escapeText(value) {
        return String(value ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/;/g, '\\;')
            .replace(/,/g, '\\,')
            .replace(/\r?\n/g, '\\n');
    }

    /** Dobra linhas longas em 75 octetos (RFC 5545 §3.1), sem quebrar caracteres UTF-8. */
    function foldLine(line) {
        const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
        const byteLen = (s) => (encoder ? encoder.encode(s).length : Buffer.byteLength(s, 'utf8'));
        if (byteLen(line) <= 75) return line;
        const parts = [];
        let current = '';
        for (const ch of line) {
            const limit = parts.length === 0 ? 75 : 74; // linhas de continuação começam com espaço
            if (byteLen(current + ch) > limit) {
                parts.push(current);
                current = ch;
            } else {
                current += ch;
            }
        }
        parts.push(current);
        return parts.map((p, i) => (i === 0 ? p : ` ${p}`)).join('\r\n');
    }

    function toLocalStamp(day, time) {
        return `${day.replace(/-/g, '')}T${time.replace(':', '')}00`;
    }

    function addMinutes(day, time, minutes) {
        const [y, mo, d] = day.split('-').map(Number);
        const [h, mi] = time.split(':').map(Number);
        const dt = new Date(y, mo - 1, d, h, mi + minutes);
        const pad = (n) => String(n).padStart(2, '0');
        return `${dt.getFullYear()}${pad(dt.getMonth() + 1)}${pad(dt.getDate())}T${pad(dt.getHours())}${pad(dt.getMinutes())}00`;
    }

    function utcStamp(date) {
        return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    }

    /**
     * @param {Array<Object>} tasks
     * @param {Object} [opts]
     * @param {string} [opts.date] - exporta só este dia (YYYY-MM-DD); omitido = todos os agendados
     * @param {Date} [opts.now]
     * @returns {{ content: string, count: number }}
     */
    function buildICS(tasks, opts = {}) {
        const now = opts.now || new Date();
        const stamp = utcStamp(now);
        const events = (tasks || []).filter((t) =>
            t && t.scheduledDate && /^\d{2}:\d{2}$/.test(t.startTime || '') && (!opts.date || t.scheduledDate === opts.date)
        );

        const lines = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//SmartPlanner//Agenda Inteligente Deterministica//PT-BR',
            'CALSCALE:GREGORIAN',
            'METHOD:PUBLISH',
            'X-WR-CALNAME:SmartPlanner'
        ];

        for (const t of events) {
            const duration = Math.max(5, Number(t.duration) || 60);
            const descParts = [];
            if (t.description) descParts.push(t.description);
            if (Array.isArray(t.subtasks) && t.subtasks.length) {
                descParts.push('Subtarefas:\n' + t.subtasks.map((s) => `${s.done ? '[x]' : '[ ]'} ${s.title}`).join('\n'));
            }
            lines.push(
                'BEGIN:VEVENT',
                `UID:${t.id}@smartplanner.local`,
                `DTSTAMP:${stamp}`,
                // Horário "flutuante" (local), como o usuário vê na agenda
                `DTSTART:${toLocalStamp(t.scheduledDate, t.startTime)}`,
                `DTEND:${addMinutes(t.scheduledDate, t.startTime, duration)}`,
                `SUMMARY:${escapeText(t.title)}`,
                ...(descParts.length ? [`DESCRIPTION:${escapeText(descParts.join('\n\n'))}`] : []),
                `CATEGORIES:${escapeText(t.category || 'Geral')}`,
                `STATUS:${t.completed ? 'COMPLETED' : 'CONFIRMED'}`,
                'TRANSP:OPAQUE',
                'END:VEVENT'
            );
        }

        lines.push('END:VCALENDAR');
        return { content: lines.map(foldLine).join('\r\n') + '\r\n', count: events.length };
    }

    /**
     * Remove atividades concluídas há mais de `retentionDays` dias.
     * @param {Array<Object>} tasks
     * @param {number} retentionDays - 0 = nunca remover
     * @param {Date} [now]
     * @returns {{ tasks: Array<Object>, removed: number }}
     */
    function purgeExpiredTasks(tasks, retentionDays, now) {
        const days = Number(retentionDays) || 0;
        const list = Array.isArray(tasks) ? tasks : [];
        if (days <= 0) return { tasks: list, removed: 0 };
        const limit = (now ? now.getTime() : Date.now()) - days * 24 * 60 * 60 * 1000;
        const kept = list.filter((t) => !(t.completed && t.completedAt && Date.parse(t.completedAt) < limit));
        return { tasks: kept, removed: list.length - kept.length };
    }

    return { buildICS, purgeExpiredTasks, escapeText };
});
