/**
 * @fileoverview Validação e saneamento de dados (compartilhado entre navegador e servidor).
 *
 * Toda informação que entra no sistema por uma fronteira externa — arquivo JSON importado,
 * localStorage legado ou requisição HTTP — passa por aqui. Isso impede, por exemplo, que um
 * ID malicioso (`x');alert(1);('`) chegue ao HTML (LGPD Art. 46 / OWASP A03 — Injeção).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(require('./ids.js'));
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Validation = factory(root.SmartPlanner.Ids);
    }
})(typeof self !== 'undefined' ? self : this, function (Ids) {
    'use strict';

    /** Versão da Política de Privacidade; ao mudar, o consentimento é solicitado novamente (LGPD Art. 8º, §6º). */
    const PRIVACY_POLICY_VERSION = '1.1'; // 1.1: contas de usuário (nome de usuário, senha com hash, sessões)

    const CATEGORIES = ['Acadêmico', 'Trabalho', 'Pessoal', 'Geral'];
    const STUDY_METHODS = ['pomodoro', 'feynman', 'intercalado'];
    const XP_EVENT_TYPES = ['task', 'subtask', 'focus', 'achievement'];

    const LIMITS = {
        titleMax: 200,
        descriptionMax: 2000,
        subtasksMax: 100,
        tasksMax: 5000,
        xpEventsMax: 50000
    };

    const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
    const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

    function isValidTime(value) {
        return typeof value === 'string' && TIME_RE.test(value);
    }

    /** Aceita apenas datas de calendário reais no formato YYYY-MM-DD. */
    function isValidDate(value) {
        if (typeof value !== 'string') return false;
        const m = value.match(DATE_RE);
        if (!m) return false;
        const y = Number(m[1]);
        const mo = Number(m[2]);
        const d = Number(m[3]);
        const dt = new Date(y, mo - 1, d);
        return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d && y >= 1970 && y <= 2999;
    }

    function isValidIsoDateTime(value) {
        return typeof value === 'string' && value.length <= 40 && !Number.isNaN(Date.parse(value)) && /^\d{4}-\d{2}-\d{2}T/.test(value);
    }

    function clampNumber(value, min, max, fallback) {
        const n = Number(value);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.min(max, n));
    }

    /** Arredonda para múltiplos de 0,5 (escala usada nos sliders de urgência/importância). */
    function clampScale(value, fallback) {
        return Math.round(clampNumber(value, 1, 5, fallback) * 2) / 2;
    }

    function cleanText(value, max) {
        return String(value ?? '')
            // Remove caracteres de controle (de propósito), preservando quebras de linha e tabulação
            // eslint-disable-next-line no-control-regex
            .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
            .trim()
            .slice(0, max);
    }

    function todayIso(ref) {
        const d = ref ? new Date(ref) : new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function minutesOf(time) {
        const [h, m] = time.split(':').map(Number);
        return h * 60 + m;
    }

    function timeOf(totalMinutes) {
        const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
        return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
    }

    /**
     * Saneia uma tarefa vinda de fonte não confiável.
     * IDs inválidos ou repetidos são regenerados (nunca rejeitam o arquivo inteiro).
     *
     * @param {Object} raw
     * @param {Object} [opts]
     * @param {Set<string>} [opts.usedIds] - IDs já usados (para evitar duplicatas)
     * @param {string} [opts.today] - YYYY-MM-DD usado como prazo padrão
     * @returns {Object} Tarefa válida
     */
    function sanitizeTask(raw, opts = {}) {
        const src = raw && typeof raw === 'object' ? raw : {};
        const usedIds = opts.usedIds || new Set();
        const today = opts.today || todayIso();

        let id = Ids.isValidId(src.id) ? src.id : Ids.newId('task');
        if (usedIds.has(id)) id = Ids.newId('task');
        usedIds.add(id);

        const duration = Math.round(clampNumber(src.duration, 5, 720, 60));
        const startTime = isValidTime(src.startTime) ? src.startTime : null;
        const endTime = startTime ? timeOf(minutesOf(startTime) + duration) : null;
        const completed = Boolean(src.completed);

        const subtasksSrc = Array.isArray(src.subtasks) ? src.subtasks.slice(0, LIMITS.subtasksMax) : [];
        const usedSubIds = new Set();
        const subtasks = subtasksSrc
            .map((st) => {
                const s = typeof st === 'string' ? { title: st } : (st && typeof st === 'object' ? st : {});
                let subId = Ids.isValidId(s.id) ? s.id : Ids.newId('sub');
                if (usedSubIds.has(subId)) subId = Ids.newId('sub');
                usedSubIds.add(subId);
                return { id: subId, title: cleanText(s.title, LIMITS.titleMax), done: Boolean(s.done) };
            })
            .filter((s) => s.title.length > 0);

        return {
            id,
            title: cleanText(src.title, LIMITS.titleMax) || 'Sem título',
            description: cleanText(src.description, LIMITS.descriptionMax),
            category: CATEGORIES.includes(src.category) ? src.category : 'Geral',
            deadline: isValidDate(src.deadline) ? src.deadline : today,
            duration,
            urgency: clampScale(src.urgency, 3),
            importance: clampScale(src.importance, 3),
            isFixed: Boolean(src.isFixed) && Boolean(startTime),
            startTime,
            endTime,
            scheduledDate: startTime ? (isValidDate(src.scheduledDate) ? src.scheduledDate : today) : null,
            completed,
            completedAt: completed && isValidIsoDateTime(src.completedAt) ? src.completedAt : null,
            actualMinutes: Math.round(clampNumber(src.actualMinutes, 0, 100000, 0)),
            studyMethod: STUDY_METHODS.includes(src.studyMethod) ? src.studyMethod : null,
            subtasks
        };
    }

    function sanitizeTasks(list, opts = {}) {
        const usedIds = new Set();
        return (Array.isArray(list) ? list : [])
            .slice(0, LIMITS.tasksMax)
            .map((t) => sanitizeTask(t, { ...opts, usedIds }));
    }

    /** Evento do histórico de XP. Não guarda títulos (minimização de dados — LGPD Art. 6º, III). */
    function sanitizeXpEvent(raw) {
        if (!raw || typeof raw !== 'object') return null;
        if (!Ids.isValidId(raw.id) && !/^[A-Za-z0-9_:-]{1,140}$/.test(String(raw.id || ''))) return null;
        if (!XP_EVENT_TYPES.includes(raw.type)) return null;
        if (!isValidIsoDateTime(raw.at)) return null;
        const meta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
        return {
            id: String(raw.id),
            type: raw.type,
            taskId: Ids.isValidId(raw.taskId) ? raw.taskId : null,
            xp: Math.round(clampNumber(raw.xp, -100000, 100000, 0)),
            at: raw.at,
            meta: {
                ...(meta.q1 ? { q1: true } : {}),
                ...(Number.isFinite(Number(meta.minutes)) && meta.minutes ? { minutes: Math.round(clampNumber(meta.minutes, 0, 100000, 0)) } : {}),
                ...(typeof meta.subtaskId === 'string' && Ids.isValidId(meta.subtaskId) ? { subtaskId: meta.subtaskId } : {}),
                ...(typeof meta.achievementId === 'string' && /^[a-z0-9_]{1,40}$/.test(meta.achievementId) ? { achievementId: meta.achievementId } : {})
            }
        };
    }

    function sanitizeXpLedger(list) {
        const seen = new Set();
        const out = [];
        for (const raw of (Array.isArray(list) ? list : []).slice(0, LIMITS.xpEventsMax)) {
            const ev = sanitizeXpEvent(raw);
            if (ev && !seen.has(ev.id)) {
                seen.add(ev.id);
                out.push(ev);
            }
        }
        return out;
    }

    const SETTINGS_SCHEMA = {
        userEnergy: (v) => Math.round(clampNumber(v, 20, 100, 80) / 10) * 10,
        workStart: (v) => (isValidTime(v) ? v : '08:00'),
        workEnd: (v) => (isValidTime(v) ? v : '18:00'),
        bufferMinutes: (v) => ([0, 5, 10, 15].includes(Number(v)) ? Number(v) : 10),
        includeLunchBreak: (v) => (v === undefined ? true : Boolean(v)),
        lunchStart: (v) => (isValidTime(v) ? v : '12:00'),
        lunchEnd: (v) => (isValidTime(v) ? v : '13:00'),
        includeFocusBonus: (v) => Boolean(v),
        retentionDays: (v) => ([0, 30, 90, 180, 365].includes(Number(v)) ? Number(v) : 0)
    };

    /** Mantém apenas chaves conhecidas, com valores válidos. */
    function sanitizeSettings(raw) {
        const src = raw && typeof raw === 'object' ? raw : {};
        const out = {};
        for (const [key, fix] of Object.entries(SETTINGS_SCHEMA)) {
            out[key] = fix(src[key]);
        }
        if (minutesOf(out.workEnd) <= minutesOf(out.workStart)) {
            out.workStart = '08:00';
            out.workEnd = '18:00';
        }
        if (minutesOf(out.lunchEnd) <= minutesOf(out.lunchStart)) {
            out.lunchStart = '12:00';
            out.lunchEnd = '13:00';
        }
        return out;
    }

    /**
     * Validação estrita usada pelo servidor: devolve a lista de problemas (vazia = válido).
     * O cliente legítimo sempre envia dados válidos; qualquer desvio indica adulteração.
     */
    function validateStrictTasks(list) {
        const errors = [];
        if (!Array.isArray(list)) return ['"tasks" deve ser uma lista'];
        if (list.length > LIMITS.tasksMax) errors.push(`Máximo de ${LIMITS.tasksMax} tarefas`);
        const ids = new Set();
        list.forEach((t, i) => {
            if (!t || typeof t !== 'object') { errors.push(`tarefa[${i}] inválida`); return; }
            if (!Ids.isValidId(t.id)) errors.push(`tarefa[${i}].id inválido`);
            else if (ids.has(t.id)) errors.push(`tarefa[${i}].id duplicado`);
            ids.add(t.id);
            if (t.startTime != null && !isValidTime(t.startTime)) errors.push(`tarefa[${i}].startTime inválido`);
            if (t.endTime != null && !isValidTime(t.endTime)) errors.push(`tarefa[${i}].endTime inválido`);
            if (t.deadline != null && !isValidDate(t.deadline)) errors.push(`tarefa[${i}].deadline inválido`);
            if (t.scheduledDate != null && !isValidDate(t.scheduledDate)) errors.push(`tarefa[${i}].scheduledDate inválido`);
            if (Array.isArray(t.subtasks)) {
                if (t.subtasks.length > LIMITS.subtasksMax) errors.push(`tarefa[${i}] excede ${LIMITS.subtasksMax} subtarefas`);
                t.subtasks.forEach((s, j) => {
                    if (!s || !Ids.isValidId(s.id)) errors.push(`tarefa[${i}].subtasks[${j}].id inválido`);
                });
            }
        });
        return errors.slice(0, 20);
    }

    return {
        PRIVACY_POLICY_VERSION,
        CATEGORIES,
        LIMITS,
        isValidTime,
        isValidDate,
        isValidIsoDateTime,
        sanitizeTask,
        sanitizeTasks,
        sanitizeXpEvent,
        sanitizeXpLedger,
        sanitizeSettings,
        validateStrictTasks,
        todayIso
    };
});
