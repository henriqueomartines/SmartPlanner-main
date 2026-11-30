/**
 * @fileoverview Testes das correções e melhorias do code review:
 * heurística, validação, IDs, agenda por dia, transição, histórico de XP,
 * iCalendar, retenção e sincronização do repositório.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const Heuristics = require('../src/domain/heuristics.js');
const Scheduler = require('../src/domain/scheduler.js');
const Gamification = require('../src/domain/gamification.js');
const Validation = require('../src/domain/validation.js');
const Ids = require('../src/domain/ids.js');
const Calendar = require('../src/domain/calendar.js');
const Repository = require('../src/storage/repository.js');

// ---------------------------------------------------------------------------
// RN-06 — Heurística
// ---------------------------------------------------------------------------
test('RN-06: duração "1h30" não é confundida com horário fixo', () => {
    const p = Heuristics.parseQuickTaskInput('Estudar cálculo 1h30');
    assert.equal(p.duration, 90);
    assert.equal(p.startTime, null);
    assert.equal(p.isFixed, false);

    const q = Heuristics.parseQuickTaskInput('Revisar artigo por 2h15');
    assert.equal(q.duration, 135);
    assert.equal(q.startTime, null);
});

test('RN-06: horário com marcador não vira duração ("às 9h" ≠ 9 horas)', () => {
    const p = Heuristics.parseQuickTaskInput('Reunião às 9h');
    assert.equal(p.startTime, '09:00');
    assert.equal(p.duration, 60);
    assert.equal(p.durationExtracted, false);

    const q = Heuristics.parseQuickTaskInput('Reunião às 9h30 por 45min');
    assert.equal(q.startTime, '09:30');
    assert.equal(q.duration, 45);

    assert.equal(Heuristics.parseQuickTaskInput('Daily @ 8:00 15min').startTime, '08:00');
    assert.equal(Heuristics.parseQuickTaskInput('Prova 14:00').startTime, '14:00');
});

test('RN-06: palavra-chave só casa como palavra inteira; frase longa tem precedência', () => {
    assert.equal(Heuristics.detectCategoryByKeywords('Atualizar contatos da agenda').category, 'Geral');
    assert.equal(Heuristics.detectCategoryByKeywords('Comprar presente de aniversário').category, 'Pessoal');
    assert.equal(Heuristics.detectCategoryByKeywords('Revisão de Banco de Dados').category, 'Acadêmico');
    assert.equal(Heuristics.detectCategoryByKeywords('Preparar relatórios da sprint').category, 'Trabalho');
});

// ---------------------------------------------------------------------------
// Validação e IDs
// ---------------------------------------------------------------------------
test('IDs: UUID único, formato seguro', () => {
    const ids = new Set(Array.from({ length: 2000 }, () => Ids.newId('task')));
    assert.equal(ids.size, 2000);
    for (const id of ids) assert.ok(Ids.isValidId(id), id);
    assert.equal(Ids.isValidId("x');alert(1);('"), false);
});

test('Validação: ID malicioso é regenerado e horário inválido descartado', () => {
    const [t] = Validation.sanitizeTasks([{
        id: "x');alert(document.domain);('",
        title: '  <b>Olá</b>  ',
        startTime: '<b>99:99</b>',
        deadline: '2026-02-31',
        urgency: 9,
        duration: 99999,
        subtasks: [{ id: 'ok_1', title: 'a' }, { id: 'ok_1', title: 'duplicada' }, { title: '' }]
    }]);
    assert.ok(Ids.isValidId(t.id));
    assert.notEqual(t.id, "x');alert(document.domain);('");
    assert.equal(t.title, '<b>Olá</b>'); // texto é preservado; o escape acontece na renderização
    assert.equal(t.startTime, null);
    assert.equal(t.isFixed, false);
    assert.ok(Validation.isValidDate(t.deadline));
    assert.equal(t.urgency, 5);
    assert.equal(t.duration, 720);
    assert.equal(t.subtasks.length, 2);
    assert.notEqual(t.subtasks[0].id, t.subtasks[1].id);
});

test('Validação estrita (servidor) recusa IDs inválidos e duplicados', () => {
    assert.deepEqual(Validation.validateStrictTasks([{ id: 'task_a' }]), []);
    assert.ok(Validation.validateStrictTasks([{ id: "x');" }]).length > 0);
    assert.ok(Validation.validateStrictTasks([{ id: 'a' }, { id: 'a' }]).length > 0);
    assert.ok(Validation.validateStrictTasks([{ id: 'a', startTime: '25:00' }]).length > 0);
});

test('Importação JSON: saneia IDs e não aceita script', () => {
    const imp = Repository.parseImportedJson(JSON.stringify({
        tasks: [{ id: "x');alert(1);('", title: 't', startTime: '<b>' }]
    }));
    assert.ok(Ids.isValidId(imp.tasks[0].id));
    assert.equal(imp.tasks[0].startTime, null);
    assert.throws(() => Repository.parseImportedJson('{"foo": 1}'), /tasks/);
    assert.throws(() => Repository.parseImportedJson('não é json'));
});

// ---------------------------------------------------------------------------
// RN-02 / RN-05 — Agenda por dia
// ---------------------------------------------------------------------------
const BASE_CFG = { workStart: '08:00', workEnd: '18:00', referenceDate: '2026-11-09', date: '2026-11-09' };

test('RN-02: tarefa concluída com horário bloqueia o agendamento', () => {
    const r = Scheduler.autoScheduleTimeBlocks([
        { id: 'done', title: 'Concluída', completed: true, startTime: '08:00', endTime: '09:00', scheduledDate: '2026-11-09', duration: 60, urgency: 3, importance: 3, deadline: '2026-11-09' },
        { id: 'new', title: 'Nova', duration: 60, urgency: 5, importance: 5, deadline: '2026-11-09' }
    ], BASE_CFG);
    assert.equal(r.tasks.find((t) => t.id === 'new').startTime, '09:00');
});

test('RN-02: transição também antes e depois de compromissos fixos', () => {
    const r = Scheduler.autoScheduleTimeBlocks([
        { id: 'fixed', title: 'Aula', isFixed: true, startTime: '09:00', scheduledDate: '2026-11-09', duration: 60, urgency: 3, importance: 3, deadline: '2026-11-09' },
        { id: 'a', title: 'A', duration: 50, urgency: 5, importance: 5, deadline: '2026-11-09' },
        { id: 'b', title: 'B', duration: 30, urgency: 4, importance: 4, deadline: '2026-11-09' }
    ], { ...BASE_CFG, bufferMinutes: 10 });
    const a = r.tasks.find((t) => t.id === 'a');
    const b = r.tasks.find((t) => t.id === 'b');
    assert.equal(a.startTime, '08:00'); // 08:00–08:50 + 10 min antes da aula das 09:00
    assert.equal(a.endTime, '08:50');
    assert.equal(b.startTime, '10:10'); // 10 min depois do fim da aula (10:00)
});

test('RN-02: agenda trabalha sobre um dia sem mexer em outros dias', () => {
    const r = Scheduler.autoScheduleTimeBlocks([
        { id: 'other', title: 'Amanhã', startTime: '08:00', endTime: '09:00', scheduledDate: '2026-11-10', duration: 60, urgency: 5, importance: 5, deadline: '2026-11-10' },
        { id: 'today', title: 'Hoje', duration: 60, urgency: 3, importance: 3, deadline: '2026-11-09' }
    ], BASE_CFG);
    const other = r.tasks.find((t) => t.id === 'other');
    const today = r.tasks.find((t) => t.id === 'today');
    assert.equal(other.scheduledDate, '2026-11-10');
    assert.equal(other.startTime, '08:00');
    assert.equal(today.scheduledDate, '2026-11-09');
    assert.equal(today.startTime, '08:00'); // tarefa de amanhã não ocupa o dia de hoje
});

test('RN-05: conflito considera só o mesmo dia e inclui concluídas', () => {
    const tasks = [
        { id: 'x', title: 'Feita', completed: true, startTime: '10:00', endTime: '11:00', scheduledDate: '2026-11-09', duration: 60 },
        { id: 'y', title: 'Outro dia', startTime: '14:00', endTime: '15:00', scheduledDate: '2026-11-10', duration: 60 }
    ];
    assert.equal(Scheduler.checkScheduleConflict('10:30', 30, tasks, null, '2026-11-09').hasConflict, true);
    assert.equal(Scheduler.checkScheduleConflict('14:00', 60, tasks, null, '2026-11-09').hasConflict, false);
});

test('Sugestão de horário livre respeita o almoço configurado', () => {
    const slot = Scheduler.findNextFreeSlot(
        [{ id: 'a', startTime: '08:00', endTime: '12:00', scheduledDate: '2026-11-09', duration: 240 }],
        60,
        { ...BASE_CFG, includeLunchBreak: true, lunchStart: '12:00', lunchEnd: '13:30' }
    );
    assert.equal(slot, '13:30');
});

// ---------------------------------------------------------------------------
// Gamificação — histórico de XP
// ---------------------------------------------------------------------------
const NOW = '2026-11-09T15:00:00.000Z';

function task(overrides = {}) {
    return { id: 'task_a', title: 'A', duration: 30, urgency: 3, importance: 3, completed: false, subtasks: [], ...overrides };
}

test('XP: editar tarefa já concluída não altera o XP ganho', () => {
    const done = Gamification.reconcileProgress([task({ completed: true })], [], NOW);
    const xpBefore = Gamification.computeGamificationProfile(done.tasks, done.ledger, NOW).totalXp;

    const edited = done.tasks.map((t) => ({ ...t, duration: 720, urgency: 5, importance: 5 }));
    const after = Gamification.reconcileProgress(edited, done.ledger, NOW);
    const xpAfter = Gamification.computeGamificationProfile(after.tasks, after.ledger, NOW).totalXp;
    assert.equal(xpAfter, xpBefore);
});

test('XP: reabrir tarefa remove o XP; subtarefa marcada/desmarcada/excluída', () => {
    let s = Gamification.reconcileProgress([task({ completed: true })], [], NOW);
    assert.ok(s.ledger.some((e) => e.type === 'task'));
    s = Gamification.reconcileProgress(s.tasks.map((t) => ({ ...t, completed: false })), s.ledger, NOW);
    assert.ok(!s.ledger.some((e) => e.type === 'task'));
    assert.equal(s.tasks[0].completedAt, null);

    s = Gamification.reconcileProgress([task({ subtasks: [{ id: 's1', title: 'x', done: true }, { id: 's2', title: 'y', done: false }] })], [], NOW);
    assert.equal(s.ledger.filter((e) => e.type === 'subtask').length, 1);
    s = Gamification.reconcileProgress(s.tasks.map((t) => ({ ...t, subtasks: [t.subtasks[1]] })), s.ledger, NOW);
    assert.equal(s.ledger.filter((e) => e.type === 'subtask').length, 0);
});

test('XP: RN-04 — todas as subtarefas concluídas concluem a tarefa e definem completedAt', () => {
    const s = Gamification.reconcileProgress([task({ subtasks: [{ id: 's1', title: 'x', done: true }] })], [], NOW);
    assert.equal(s.tasks[0].completed, true);
    assert.equal(s.tasks[0].completedAt, NOW);
});

test('XP: tarefa excluída mantém o XP no histórico', () => {
    const s = Gamification.reconcileProgress([task({ completed: true })], [], NOW);
    const after = Gamification.reconcileProgress([], s.ledger, NOW);
    assert.ok(after.ledger.some((e) => e.type === 'task' && e.taskId === 'task_a'));
});

test('XP: foco só conta minutos inteiros (sem XP de graça)', () => {
    assert.equal(Gamification.recordFocus([], 'task_a', 0, NOW).xp, 0);
    assert.equal(Gamification.recordFocus([], 'task_a', 0.9, NOW).xp, 0);
    const r = Gamification.recordFocus([], 'task_a', 10, NOW);
    assert.equal(r.xp, 15);
    assert.equal(r.ledger.length, 1);
});

test('Conquistas: "3 no mesmo dia" e "3 dias seguidos" usam datas reais', () => {
    const at = (day) => `${day}T12:00:00.000Z`;
    const ledger = [
        { id: 'task:a', type: 'task', taskId: 'a', xp: 10, at: at('2026-11-07'), meta: {} },
        { id: 'task:b', type: 'task', taskId: 'b', xp: 10, at: at('2026-11-08'), meta: {} },
        { id: 'task:c', type: 'task', taskId: 'c', xp: 10, at: at('2026-11-09'), meta: {} }
    ];
    const stats = Gamification.computeLedgerStats(ledger, '2026-11-09T18:00:00.000Z');
    assert.equal(stats.streakDays, 3);
    assert.equal(stats.bestDayCount, 1);
    assert.equal(stats.completedToday, 1);

    const r = Gamification.reconcileProgress([], ledger, '2026-11-09T18:00:00.000Z');
    const unlocked = r.ledger.filter((e) => e.type === 'achievement').map((e) => e.meta.achievementId);
    assert.ok(unlocked.includes('streak_3'));
    assert.ok(!unlocked.includes('combo_day'));
});

test('Migração: histórico montado a partir de tarefas antigas', () => {
    const ledger = Gamification.buildLedgerFromTasks([task({ completed: true, actualMinutes: 20 })], NOW);
    assert.ok(ledger.some((e) => e.type === 'task'));
    assert.ok(ledger.some((e) => e.type === 'focus' && e.meta.minutes === 20));
    assert.deepEqual(Validation.sanitizeXpLedger(ledger).length, ledger.length);
});

// ---------------------------------------------------------------------------
// iCalendar e retenção
// ---------------------------------------------------------------------------
test('iCalendar: gera VEVENT válido, escapa texto e dobra linhas', () => {
    const { content, count } = Calendar.buildICS([
        { id: 'task_a', title: 'Prova; Cálculo, II', description: 'Linha 1\nLinha 2', category: 'Acadêmico', scheduledDate: '2026-11-09', startTime: '14:00', duration: 90, subtasks: [] },
        { id: 'task_b', title: 'Sem horário', scheduledDate: null, startTime: null }
    ], { now: new Date('2026-11-09T12:00:00Z') });
    assert.equal(count, 1);
    assert.match(content, /^BEGIN:VCALENDAR\r\n/);
    assert.match(content, /DTSTART:20261109T140000\r\n/);
    assert.match(content, /DTEND:20261109T153000\r\n/);
    assert.match(content, /SUMMARY:Prova\\; Cálculo\\, II\r\n/);
    assert.match(content, /DESCRIPTION:Linha 1\\nLinha 2/);
    assert.ok(content.split('\r\n').every((l) => Buffer.byteLength(l, 'utf8') <= 75));
    assert.match(content, /END:VCALENDAR\r\n$/);
});

test('Retenção: remove só concluídas antigas quando configurado', () => {
    const now = new Date('2026-11-30T12:00:00Z');
    const tasks = [
        { id: 'old', completed: true, completedAt: '2026-08-01T12:00:00Z' },
        { id: 'recent', completed: true, completedAt: '2026-11-20T12:00:00Z' },
        { id: 'pending', completed: false, completedAt: null }
    ];
    assert.equal(Calendar.purgeExpiredTasks(tasks, 0, now).removed, 0);
    const r = Calendar.purgeExpiredTasks(tasks, 30, now);
    assert.deepEqual(r.tasks.map((t) => t.id), ['recent', 'pending']);
});

// ---------------------------------------------------------------------------
// Repositório — decisão de sincronização (offline / conflito)
// ---------------------------------------------------------------------------
test('Sincronização: decide entre usar servidor, enviar local ou pedir ao usuário', () => {
    const decide = Repository.decideSync;
    // Sem alterações locais pendentes: o servidor é a fonte da verdade
    assert.equal(decide({ dirty: false, baseRevision: 3 }, { revision: 5 }), 'use-remote');
    // Alterações offline e o servidor não mudou desde então: envia as locais
    assert.equal(decide({ dirty: true, baseRevision: 5 }, { revision: 5 }), 'push-local');
    // Os dois mudaram: conflito, o usuário escolhe
    assert.equal(decide({ dirty: true, baseRevision: 3 }, { revision: 5 }), 'conflict');
    // Nunca sincronizado antes, mas com dados locais: conflito (não perde nada em silêncio)
    assert.equal(decide({ dirty: true, baseRevision: null }, { revision: 2 }), 'conflict');
});
