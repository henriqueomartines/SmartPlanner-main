/**
 * @fileoverview Motor Determinístico de Gamificação, Cálculo de XP, Patentes (Elos)
 * e Ranking Acadêmico de Produtividade.
 *
 * O XP conquistado é registrado em um HISTÓRICO DE EVENTOS (ledger) no momento em que a
 * conquista acontece. Editar uma tarefa já concluída não altera o XP ganho, e o histórico
 * permite estatísticas por dia reais ("concluídas hoje", "3 no mesmo dia", "dias seguidos").
 *
 * Minimização de dados (LGPD Art. 6º, III): os eventos não guardam títulos, só IDs e números.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Gamification = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /** XP inicial de boas-vindas, para o estudante já começar com progresso visível. */
    const BASE_XP = 120;
    const SUBTASK_XP = 15;
    const FOCUS_XP_PER_MINUTE = 1.5;

    /**
     * Tabela de Patentes / Elos de Produtividade
     */
    const RANKS = [
        {
            level: 1,
            id: 'bronze',
            name: 'Bronze • Iniciante',
            shortTitle: 'Bronze',
            minXp: 0,
            maxXp: 250,
            icon: 'fa-seedling',
            gradient: 'from-amber-700 to-amber-500',
            badgeBg: 'bg-amber-500/15 text-amber-700 border-amber-300'
        },
        {
            level: 2,
            id: 'prata',
            name: 'Prata • Organizado',
            shortTitle: 'Prata',
            minXp: 250,
            maxXp: 550,
            icon: 'fa-shield-halved',
            gradient: 'from-slate-500 to-slate-400',
            badgeBg: 'bg-slate-200 text-slate-700 border-slate-300'
        },
        {
            level: 3,
            id: 'ouro',
            name: 'Ouro • Estrategista',
            shortTitle: 'Ouro',
            minXp: 550,
            maxXp: 950,
            icon: 'fa-crown',
            gradient: 'from-amber-500 to-yellow-400',
            badgeBg: 'bg-amber-100 text-amber-800 border-amber-300'
        },
        {
            level: 4,
            id: 'platina',
            name: 'Platina • Especialista',
            shortTitle: 'Platina',
            minXp: 950,
            maxXp: 1450,
            icon: 'fa-gem',
            gradient: 'from-cyan-500 to-teal-400',
            badgeBg: 'bg-cyan-100 text-cyan-800 border-cyan-300'
        },
        {
            level: 5,
            id: 'diamante',
            name: 'Diamante • Mestre do Tempo',
            shortTitle: 'Diamante',
            minXp: 1450,
            maxXp: 2100,
            icon: 'fa-bolt-lightning',
            gradient: 'from-indigo-600 to-purple-500',
            badgeBg: 'bg-indigo-100 text-indigo-800 border-indigo-300'
        },
        {
            level: 6,
            id: 'lenda',
            name: 'Lenda • Produtividade Máxima',
            shortTitle: 'Lenda',
            minXp: 2100,
            maxXp: 5000,
            icon: 'fa-trophy',
            gradient: 'from-rose-600 via-amber-500 to-indigo-600',
            badgeBg: 'bg-rose-100 text-rose-800 border-rose-300'
        }
    ];

    /**
     * Participantes de referência da Liga Acadêmica para o Ranking comparativo.
     * LGPD: são personagens FICTÍCIOS (apelidos, sem nomes de pessoas reais). O ranking é
     * calculado apenas localmente; nenhum dado do usuário é comparado com outras pessoas.
     */
    const BASE_COMPETITORS = [
        { id: 'peer_1', name: 'Coruja Noturna (fictício)', course: 'Eng. de Software', xp: 1520, avatar: 'CN', color: 'from-purple-500 to-indigo-600' },
        { id: 'peer_2', name: 'Mente Afiada (fictício)', course: 'Ciência da Computação', xp: 1040, avatar: 'MA', color: 'from-cyan-500 to-blue-600' },
        { id: 'peer_3', name: 'Foco Total (fictício)', course: 'Sistemas de Informação', xp: 680, avatar: 'FT', color: 'from-amber-500 to-orange-500' },
        { id: 'peer_4', name: 'Ritmo Certo (fictício)', course: 'Eng. de Computação', xp: 390, avatar: 'RC', color: 'from-emerald-500 to-teal-600' },
        { id: 'peer_5', name: 'Passo a Passo (fictício)', course: 'Análise de Sistemas', xp: 180, avatar: 'PP', color: 'from-slate-500 to-slate-600' }
    ];

    /** Conquistas: concedem XP uma única vez, de forma permanente. */
    const ACHIEVEMENTS = [
        { id: 'first_task', title: 'Primeira Entrega', description: 'Concluir pelo menos 1 atividade', xpReward: 50, icon: 'fa-flag-checkered', test: (s) => s.completedCount >= 1 },
        { id: 'q1_slayer', title: 'Domador de Crises (Q1)', description: 'Concluir uma tarefa crítica do Quadrante Q1 (Fazer Agora)', xpReward: 100, icon: 'fa-fire', test: (s) => s.completedQ1Count >= 1 },
        { id: 'subtask_master', title: 'Mestre do Checklist', description: 'Concluir 4 ou mais subtarefas', xpReward: 80, icon: 'fa-list-check', test: (s) => s.subtasksDone >= 4 },
        { id: 'deep_focus', title: 'Imersão Profunda', description: 'Acumular 60+ minutos de foco registrado', xpReward: 120, icon: 'fa-brain', test: (s) => s.focusMinutes >= 60 },
        { id: 'combo_day', title: 'Combo de Produtividade', description: 'Concluir 3 ou mais tarefas no mesmo dia', xpReward: 150, icon: 'fa-bolt', test: (s) => s.bestDayCount >= 3 },
        { id: 'streak_3', title: 'Constância', description: 'Concluir atividades em 3 dias seguidos', xpReward: 200, icon: 'fa-calendar-check', test: (s) => s.streakDays >= 3 }
    ];

    /** Bônus máximo de prazo (vence no dia da conclusão). */
    const DEADLINE_XP_MAX = 60;

    /** Dia local (meia-noite) de "YYYY-MM-DD", ISO ou Date. */
    function toLocalMidnight(value) {
        if (value instanceof Date) return new Date(value.getFullYear(), value.getMonth(), value.getDate());
        const str = String(value || '').trim();
        const m = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const d = new Date(str);
        return isNaN(d.getTime()) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
    }

    /**
     * Bônus de XP pelo prazo, na mesma curva do fator prazo do score (RN-01): MAX / (dias + 1).
     * Dias contados até o prazo a partir da CONCLUSÃO (ou de hoje, para tarefas pendentes):
     * hoje +60, amanhã +30, 2 dias +20, 6 dias +9... Prazo já vencido não ganha bônus.
     * @param {Object} task
     * @param {Date|string} [referenceDate]
     * @returns {number}
     */
    function calculateDeadlineBonus(task, referenceDate) {
        const deadline = toLocalMidnight(task && task.deadline);
        const ref = toLocalMidnight(referenceDate || (task && task.completedAt) || new Date());
        if (!deadline || !ref) return 0;
        const days = Math.round((deadline.getTime() - ref.getTime()) / 86400000);
        if (days < 0) return 0;
        return Math.round(DEADLINE_XP_MAX / (days + 1));
    }

    /**
     * XP POTENCIAL de uma tarefa (usado nas prévias "+X XP"), com base em:
     * - Duração estimada (0.8 XP por minuto), Importância (15/ponto), Urgência (10/ponto)
     * - Prazo: quanto mais perto, mais XP (ver `calculateDeadlineBonus`)
     * - Subtarefas (+15 XP cada)
     * - Multiplicador de 1.2x para tarefas críticas do Quadrante Q1 (U >= 3.5 e I >= 3.5)
     *
     * @param {Object} task
     * @param {Date|string} [referenceDate] - "agora" para o bônus de prazo (padrão: conclusão ou hoje)
     * @returns {{ totalPotentialXp: number, earnedXp: number, baseTaskXp: number, subtaskXp: number, focusBonusXp: number, deadlineBonusXp: number }}
     */
    function calculateTaskXp(task, referenceDate) {
        const duration = Math.max(5, Number(task.duration) || 60);
        const urgency = Math.min(5, Math.max(1, Number(task.urgency) || 3));
        const importance = Math.min(5, Math.max(1, Number(task.importance) || 3));
        const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
        const actualMinutes = Math.max(0, Number(task.actualMinutes) || 0);

        const isQ1 = urgency >= 3.5 && importance >= 3.5;
        const multiplier = isQ1 ? 1.2 : 1.0;

        const deadlineBonusXp = calculateDeadlineBonus(task, referenceDate);
        const rawBase = 30 + (duration * 0.8) + (importance * 15) + (urgency * 10) + deadlineBonusXp;
        const baseTaskXp = Math.round(rawBase * multiplier);

        const totalSubtasksXp = subtasks.length * SUBTASK_XP;
        const completedSubtasksCount = subtasks.filter((s) => Boolean(s && s.done)).length;
        const earnedSubtaskXp = completedSubtasksCount * SUBTASK_XP;

        const focusBonusXp = Math.round(actualMinutes * FOCUS_XP_PER_MINUTE);
        const totalPotentialXp = baseTaskXp + totalSubtasksXp;

        let earnedXp = earnedSubtaskXp + focusBonusXp;
        if (task.completed) {
            earnedXp = baseTaskXp + totalSubtasksXp + focusBonusXp;
        }

        return { totalPotentialXp, earnedXp, baseTaskXp, subtaskXp: earnedSubtaskXp, focusBonusXp, deadlineBonusXp, isQ1 };
    }

    /**
     * Determina o Elo / Patente correspondente a uma quantidade de XP.
     * @param {number} xp
     * @returns {Object}
     */
    function getRankByXp(xp) {
        const totalXp = Math.max(0, Math.round(Number(xp) || 0));
        let currentRank = RANKS[0];

        for (const r of RANKS) {
            if (totalXp >= r.minXp) currentRank = r;
        }

        const nextRank = RANKS.find((r) => r.level === currentRank.level + 1) || null;
        const span = Math.max(1, currentRank.maxXp - currentRank.minXp);
        const intoLevel = Math.max(0, totalXp - currentRank.minXp);
        const progressPct = nextRank ? Math.min(100, Math.round((intoLevel / span) * 100)) : 100;

        return {
            ...currentRank,
            totalXp,
            nextRank,
            xpIntoLevel: intoLevel,
            xpNeededForNext: nextRank ? Math.max(0, nextRank.minXp - totalXp) : 0,
            progressPct
        };
    }

    // =========================================================================
    // HISTÓRICO DE EVENTOS DE XP (LEDGER)
    // =========================================================================

    /** Data local (YYYY-MM-DD) de um instante ISO. */
    function localDay(iso) {
        const d = new Date(iso);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    function addDays(day, delta) {
        const [y, m, d] = day.split('-').map(Number);
        const dt = new Date(y, m - 1, d + delta);
        return localDay(dt.toISOString());
    }

    const taskEventId = (taskId) => `task:${taskId}`;
    const subtaskEventId = (taskId, subId) => `sub:${taskId}:${subId}`;
    const achievementEventId = (achId) => `ach:${achId}`;

    /**
     * Estatísticas derivadas do histórico (não dos campos editáveis das tarefas).
     * @param {Array<Object>} ledger
     * @param {Date|string} [ref] - "agora"
     */
    function computeLedgerStats(ledger, ref) {
        const today = localDay((ref ? new Date(ref) : new Date()).toISOString());
        const byDay = new Map();
        let completedCount = 0;
        let completedQ1Count = 0;
        let subtasksDone = 0;
        let focusMinutes = 0;
        let xpTotal = 0;

        for (const ev of ledger || []) {
            xpTotal += Number(ev.xp) || 0;
            if (ev.type === 'task') {
                completedCount += 1;
                if (ev.meta && ev.meta.q1) completedQ1Count += 1;
                const day = localDay(ev.at);
                byDay.set(day, (byDay.get(day) || 0) + 1);
            } else if (ev.type === 'subtask') {
                subtasksDone += 1;
            } else if (ev.type === 'focus') {
                focusMinutes += Number(ev.meta && ev.meta.minutes) || 0;
            }
        }

        let bestDayCount = 0;
        for (const count of byDay.values()) bestDayCount = Math.max(bestDayCount, count);

        // Sequência de dias seguidos terminando hoje (ou ontem, se hoje ainda não houve conclusão)
        let streakDays = 0;
        let cursor = byDay.has(today) ? today : addDays(today, -1);
        while (byDay.has(cursor)) {
            streakDays += 1;
            cursor = addDays(cursor, -1);
        }

        return {
            completedCount,
            completedQ1Count,
            subtasksDone,
            focusMinutes,
            bestDayCount,
            streakDays,
            completedToday: byDay.get(today) || 0,
            xpTotal
        };
    }

    /**
     * Reconcilia tarefas e histórico após qualquer alteração (função pura).
     *  - RN-04: tarefa com subtarefas fica concluída somente com 100% delas concluídas;
     *  - `completedAt` é definido na conclusão e limpo ao reabrir;
     *  - concluir gera evento de XP com o valor do MOMENTO; reabrir remove o evento;
     *  - subtarefa marcada gera +15; desmarcada ou excluída remove o evento;
     *  - eventos de tarefas excluídas permanecem (histórico do que foi feito);
     *  - conquistas desbloqueadas geram evento permanente.
     *
     * @param {Array<Object>} tasks
     * @param {Array<Object>} ledger
     * @param {string} [nowIso]
     * @returns {{ tasks: Array<Object>, ledger: Array<Object>, newAchievements: Array<Object> }}
     */
    function reconcileProgress(tasks, ledger, nowIso) {
        const now = nowIso || new Date().toISOString();
        const byId = new Map((ledger || []).map((ev) => [ev.id, ev]));

        const nextTasks = (tasks || []).map((task) => {
            const t = { ...task, subtasks: Array.isArray(task.subtasks) ? task.subtasks.map((s) => ({ ...s })) : [] };

            if (t.subtasks.length > 0) {
                t.completed = t.subtasks.every((s) => s.done);
            }
            t.completed = Boolean(t.completed);
            t.completedAt = t.completed ? (t.completedAt || now) : null;

            // Evento da tarefa
            const tId = taskEventId(t.id);
            if (t.completed && !byId.has(tId)) {
                const xp = calculateTaskXp(t);
                byId.set(tId, { id: tId, type: 'task', taskId: t.id, xp: xp.baseTaskXp, at: t.completedAt, meta: xp.isQ1 ? { q1: true } : {} });
            } else if (!t.completed && byId.has(tId)) {
                byId.delete(tId);
            }

            // Eventos das subtarefas
            const presentSubIds = new Set();
            for (const s of t.subtasks) {
                const sId = subtaskEventId(t.id, s.id);
                presentSubIds.add(sId);
                if (s.done && !byId.has(sId)) {
                    byId.set(sId, { id: sId, type: 'subtask', taskId: t.id, xp: SUBTASK_XP, at: now, meta: { subtaskId: s.id } });
                } else if (!s.done && byId.has(sId)) {
                    byId.delete(sId);
                }
            }
            // Subtarefa excluída de uma tarefa que ainda existe: remove o XP dela
            for (const [evId, ev] of byId) {
                if (ev.type === 'subtask' && ev.taskId === t.id && !presentSubIds.has(evId)) byId.delete(evId);
            }

            return t;
        });

        // Conquistas (permanentes)
        const stats = computeLedgerStats([...byId.values()], now);
        const newAchievements = [];
        for (const ach of ACHIEVEMENTS) {
            const aId = achievementEventId(ach.id);
            if (!byId.has(aId) && ach.test(stats)) {
                byId.set(aId, { id: aId, type: 'achievement', taskId: null, xp: ach.xpReward, at: now, meta: { achievementId: ach.id } });
                newAchievements.push(ach);
            }
        }

        const nextLedger = [...byId.values()].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id.localeCompare(b.id)));
        return { tasks: nextTasks, ledger: nextLedger, newAchievements };
    }

    /**
     * Registra minutos de foco (cronômetro). Retorna um NOVO histórico.
     * @returns {{ ledger: Array<Object>, xp: number }}
     */
    function recordFocus(ledger, taskId, minutes, nowIso) {
        const mins = Math.max(0, Math.floor(Number(minutes) || 0));
        if (mins < 1) return { ledger: [...(ledger || [])], xp: 0 };
        const at = nowIso || new Date().toISOString();
        const xp = Math.round(mins * FOCUS_XP_PER_MINUTE);
        let id = `focus:${taskId}:${Date.parse(at)}`;
        const existing = new Set((ledger || []).map((e) => e.id));
        let n = 1;
        while (existing.has(id)) id = `focus:${taskId}:${Date.parse(at)}-${n++}`;
        return {
            ledger: [...(ledger || []), { id, type: 'focus', taskId, xp, at, meta: { minutes: mins } }],
            xp
        };
    }

    /**
     * Migração: monta o histórico a partir de tarefas antigas (sem ledger).
     * Inclui os minutos de foco já registrados em `actualMinutes`.
     */
    function buildLedgerFromTasks(tasks, nowIso) {
        const now = nowIso || new Date().toISOString();
        let ledger = [];
        for (const t of tasks || []) {
            const mins = Math.floor(Number(t.actualMinutes) || 0);
            if (mins > 0) {
                ledger.push({ id: `focus:${t.id}:migrated`, type: 'focus', taskId: t.id, xp: Math.round(mins * FOCUS_XP_PER_MINUTE), at: t.completedAt || now, meta: { minutes: mins } });
            }
        }
        ledger = reconcileProgress(tasks, ledger, now).ledger;
        return ledger;
    }

    /** XP efetivamente ganho com uma tarefa (somatório dos eventos dela). */
    function taskEarnedXp(ledger, taskId) {
        return (ledger || []).reduce((sum, ev) => (ev.taskId === taskId ? sum + (Number(ev.xp) || 0) : sum), 0);
    }

    /**
     * Consolida o perfil gamificado completo do usuário, medalhas e posição no Ranking.
     * @param {Array<Object>} tasks
     * @param {Array<Object>} [ledger] - histórico de XP; se ausente, é derivado das tarefas
     * @param {Date|string} [ref] - "agora"
     * @returns {Object}
     */
    function computeGamificationProfile(tasks, ledger, ref) {
        const list = Array.isArray(tasks) ? tasks : [];
        const events = Array.isArray(ledger) ? ledger : buildLedgerFromTasks(list, ref ? new Date(ref).toISOString() : undefined);
        const stats = computeLedgerStats(events, ref);

        const totalXp = BASE_XP + stats.xpTotal;
        let pendingPotentialXp = 0;
        for (const task of list) {
            if (task.completed) continue;
            const xp = calculateTaskXp(task);
            pendingPotentialXp += xp.totalPotentialXp - xp.subtaskXp;
        }

        const unlockedIds = new Set(events.filter((e) => e.type === 'achievement').map((e) => e.meta && e.meta.achievementId));
        const achievements = ACHIEVEMENTS.map((a) => ({
            id: a.id,
            title: a.title,
            description: a.description,
            xpReward: a.xpReward,
            icon: a.icon,
            unlocked: unlockedIds.has(a.id) || a.test(stats)
        }));

        const rankInfo = getRankByXp(totalXp);

        const userEntry = {
            id: 'current_user',
            name: 'Você (Estudante)',
            course: `${stats.completedToday} concluída(s) hoje`,
            xp: totalXp,
            avatar: 'VC',
            color: 'from-brand-600 to-indigo-600',
            isCurrentUser: true,
            rank: rankInfo
        };

        const leaderboard = [
            ...BASE_COMPETITORS.map((c) => ({ ...c, isCurrentUser: false, rank: getRankByXp(c.xp) })),
            userEntry
        ]
            .sort((a, b) => b.xp - a.xp || (a.isCurrentUser ? -1 : b.isCurrentUser ? 1 : 0))
            .map((entry, idx) => ({ ...entry, position: idx + 1 }));

        const userStanding = leaderboard.find((e) => e.isCurrentUser);

        return {
            totalXp,
            pendingPotentialXp,
            completedCount: stats.completedCount,
            completedToday: stats.completedToday,
            completedSubtasksTotal: stats.subtasksDone,
            totalFocusMinutes: stats.focusMinutes,
            streakDays: stats.streakDays,
            bestDayCount: stats.bestDayCount,
            rankInfo,
            achievements,
            leaderboard,
            userPosition: userStanding ? userStanding.position : 1
        };
    }

    return {
        BASE_XP,
        SUBTASK_XP,
        FOCUS_XP_PER_MINUTE,
        RANKS,
        ACHIEVEMENTS,
        calculateTaskXp,
        calculateDeadlineBonus,
        getRankByXp,
        computeLedgerStats,
        reconcileProgress,
        recordFocus,
        buildLedgerFromTasks,
        taskEarnedXp,
        computeGamificationProfile
    };
});
