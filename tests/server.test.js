/**
 * @fileoverview Testes do servidor e da persistência: concorrência (409), validação estrita,
 * gravação incremental, histórico de XP e migração de bancos das versões anteriores.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'smartplanner-server-'));
process.env.SMARTPLANNER_DB_PATH = path.join(TEST_DIR, 'server.db');

const dbLayer = require('../server/db.js');
const { server } = require('../server/server.js');
const { createClient } = require('./helpers/http-client.js');

let port;
let c;

test.before(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
    c = createClient(port);
    const reg = await c.register('servidor.teste');
    assert.equal(reg.status, 201);
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    dbLayer.closeDb();
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('Estado inicial traz tarefas, histórico de XP e revisão', async () => {
    const res = await c.get('/api/state');
    assert.equal(res.status, 200);
    assert.ok(res.body.tasks.length >= 6);
    assert.ok(Array.isArray(res.body.xpLedger) && res.body.xpLedger.length > 0);
    assert.equal(typeof res.body.revision, 'number');
    assert.equal(res.body.settings.includeFocusBonus, false, 'Score canônico por padrão (Equação 1)');
    assert.ok(res.body.tasks.filter((t) => t.startTime).every((t) => /^\d{4}-\d{2}-\d{2}$/.test(t.scheduledDate)));
});

test('Concorrência: gravação baseada em revisão antiga recebe 409 com o estado atual', async () => {
    const { body: s } = await c.get('/api/state');
    const ok = await c.put('/api/state', { tasks: s.tasks, baseRevision: s.revision });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.revision, s.revision + 1);

    const stale = await c.put('/api/state', { tasks: [], baseRevision: s.revision });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.revision, s.revision + 1);
    assert.ok(stale.body.state.tasks.length >= 6, 'nada foi apagado');

    const forced = await c.put('/api/state', { tasks: s.tasks, baseRevision: s.revision, force: true });
    assert.equal(forced.status, 200);
});

test('Validação estrita: IDs maliciosos e horários inválidos são recusados (400)', async () => {
    const { body: s } = await c.get('/api/state');
    const bad = await c.put('/api/state', { tasks: [{ id: "x');alert(1);('", title: 'a', deadline: '2026-11-30' }], baseRevision: s.revision });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.details.some((d) => d.includes('id inválido')));

    const badTime = await c.put('/api/state', { tasks: [{ id: 'task_ok', title: 'a', startTime: '<b>', deadline: '2026-11-30' }], baseRevision: s.revision });
    assert.equal(badTime.status, 400);

    assert.equal((await c.get('/api/state')).body.revision, s.revision, 'gravação recusada não altera a revisão');
});

test('Gravação incremental preserva subtarefas e histórico de XP', async () => {
    const { body: s } = await c.get('/api/state');
    const tasks = s.tasks.map((t, i) => (i === 0 ? { ...t, title: 'Título alterado' } : t));
    const extraEvent = { id: 'focus:task_demo_1:1', type: 'focus', taskId: 'task_demo_1', xp: 15, at: new Date().toISOString(), meta: { minutes: 10 } };
    const res = await c.put('/api/state', { tasks, xpLedger: [...s.xpLedger, extraEvent], baseRevision: s.revision });
    assert.equal(res.status, 200);

    const after = (await c.get('/api/state')).body;
    assert.equal(after.tasks[0].title, 'Título alterado');
    assert.deepEqual(after.tasks[1].subtasks, s.tasks[1].subtasks);
    assert.ok(after.xpLedger.some((e) => e.id === extraEvent.id && e.meta.minutes === 10));
});

test('Subtarefas com o mesmo ID em tarefas diferentes são aceitas', async () => {
    const { body: s } = await c.get('/api/state');
    const tasks = [
        { ...s.tasks[0], subtasks: [{ id: 's1', title: 'a', done: false }] },
        { ...s.tasks[1], subtasks: [{ id: 's1', title: 'b', done: true }] }
    ];
    assert.equal((await c.put('/api/state', { tasks, baseRevision: s.revision })).status, 200);
    const after = (await c.get('/api/state')).body;
    assert.equal(after.tasks.length, 2);
    assert.equal(after.tasks[1].subtasks[0].title, 'b');
});

test('Agenda esvaziada pelo usuário continua vazia ao reabrir', async () => {
    const { body: s } = await c.get('/api/state');
    await c.put('/api/state', { tasks: [], baseRevision: s.revision });
    dbLayer.closeDb();
    assert.equal((await c.get('/api/state')).body.tasks.length, 0);
});

test('Restaurar demonstração afeta só a conta logada', async () => {
    const other = createClient(port);
    await other.register('outra.conta', 'Estudo#2026!', { withDemo: false });
    assert.equal((await c.post('/api/reset-demo', {})).status, 200);
    assert.ok((await c.get('/api/state')).body.tasks.length >= 6);
    assert.equal((await other.get('/api/state')).body.tasks.length, 0);
});

function createLegacyV1(file) {
    const legacy = new DatabaseSync(file);
    legacy.exec(`
        CREATE TABLE tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT DEFAULT '',
            category TEXT NOT NULL DEFAULT 'Geral', deadline TEXT NOT NULL, duration INTEGER NOT NULL DEFAULT 60,
            urgency REAL NOT NULL DEFAULT 3.0, importance REAL NOT NULL DEFAULT 3.0, is_fixed INTEGER NOT NULL DEFAULT 0,
            start_time TEXT DEFAULT NULL, end_time TEXT DEFAULT NULL, completed INTEGER NOT NULL DEFAULT 0,
            actual_minutes INTEGER NOT NULL DEFAULT 0, study_method TEXT DEFAULT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')));
        CREATE TABLE subtasks (id TEXT PRIMARY KEY, task_id TEXT NOT NULL, title TEXT NOT NULL,
            done INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE);
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE focus_sessions (id TEXT PRIMARY KEY, task_id TEXT, minutes INTEGER NOT NULL);
        INSERT INTO settings (key, value) VALUES ('includeFocusBonus', 'true');
        INSERT INTO tasks (id, title, deadline, start_time, end_time, completed, actual_minutes)
            VALUES ('task_old', 'Tarefa antiga', '2026-11-01', '09:00', '10:00', 1, 30);
        INSERT INTO subtasks (id, task_id, title, done) VALUES ('sub_old', 'task_old', 'Passo', 1);
    `);
    legacy.close();
}

test('Migração: banco v1 (usuário único) vira multiusuário e a 1ª conta assume os dados', () => {
    const legacyPath = path.join(TEST_DIR, 'legacy.db');
    createLegacyV1(legacyPath);

    // Processo isolado apontando para o banco legado
    const script = `
        const db = require(${JSON.stringify(path.join(__dirname, '..', 'server', 'db.js'))});
        const before = { legacy: db.hasLegacyData(), users: db.countUsers() };
        const first = db.createUser({ username: 'primeiro', passwordHash: 'scrypt$x', recoveryHashes: [] });
        const second = db.createUser({ username: 'segundo', passwordHash: 'scrypt$x', recoveryHashes: [] });
        const s1 = db.getAllState(first.user.id);
        const s2 = db.getAllState(second.user.id);
        console.log(JSON.stringify({
            before,
            claimed: first.claimedLegacy, secondClaimed: second.claimedLegacy,
            legacyAfter: db.hasLegacyData(),
            s1: { tasks: s1.tasks.map(t => ({ id: t.id, scheduledDate: t.scheduledDate, completedAt: t.completedAt, subs: t.subtasks.length })), events: s1.xpLedger.map(e => e.type), focusBonus: s1.settings.includeFocusBonus },
            s2tasks: s2.tasks.map(t => t.id)
        }));
        db.closeDb();
    `;
    const out = execFileSync(process.execPath, ['-e', script], { env: { ...process.env, SMARTPLANNER_DB_PATH: legacyPath }, encoding: 'utf-8' });
    const r = JSON.parse(out.trim().split('\n').pop());

    assert.deepEqual(r.before, { legacy: true, users: 0 });
    assert.equal(r.claimed, true);
    assert.equal(r.secondClaimed, false);
    assert.equal(r.legacyAfter, false);
    assert.equal(r.s1.tasks.length, 1);
    assert.equal(r.s1.tasks[0].id, 'task_old');
    assert.match(r.s1.tasks[0].scheduledDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(r.s1.tasks[0].completedAt);
    assert.equal(r.s1.tasks[0].subs, 1);
    assert.ok(r.s1.events.includes('task') && r.s1.events.includes('focus') && r.s1.events.includes('subtask'));
    assert.equal(r.s1.focusBonus, false, 'ajuste de foco volta ao padrão canônico');
    assert.ok(r.s2tasks.includes('task_demo_1'), 'a segunda conta recebe a demonstração');

    const check = new DatabaseSync(legacyPath, { readOnly: true });
    const tables = check.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((row) => row.name);
    const taskCols = check.prepare('PRAGMA table_info(tasks)').all().map((col) => col.name);
    check.close();
    assert.ok(!tables.includes('focus_sessions'));
    assert.ok(!tables.some((t) => t.endsWith('_legacy')), 'tabelas temporárias removidas');
    assert.ok(tables.includes('users') && tables.includes('sessions'));
    assert.ok(taskCols.includes('user_id'));
});

test('Migração: banco v3 (formato da versão anterior) também é convertido', () => {
    const v3Path = path.join(TEST_DIR, 'v3.db');
    createLegacyV1(v3Path);
    // Leva o banco a v3 com o próprio módulo de migração e depois converte
    const script = `
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync(${JSON.stringify(v3Path)});
        db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema_version','3'),('revision','7');");
        db.exec("CREATE TABLE xp_events (id TEXT PRIMARY KEY, type TEXT NOT NULL, task_id TEXT, xp INTEGER NOT NULL, at TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}');");
        db.exec("ALTER TABLE tasks ADD COLUMN scheduled_date TEXT; ALTER TABLE tasks ADD COLUMN completed_at TEXT; ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;");
        db.exec("INSERT INTO xp_events VALUES ('task:task_old','task','task_old',99,'2026-11-01T10:00:00.000Z','{}')");
        db.close();
        const layer = require(${JSON.stringify(path.join(__dirname, '..', 'server', 'db.js'))});
        const u = layer.createUser({ username: 'dono', passwordHash: 'scrypt$x', recoveryHashes: [] });
        const s = layer.getAllState(u.user.id);
        console.log(JSON.stringify({ revision: s.revision, xp: s.xpLedger.map(e => e.xp), tasks: s.tasks.length }));
        layer.closeDb();
    `;
    const out = execFileSync(process.execPath, ['-e', script], { env: { ...process.env, SMARTPLANNER_DB_PATH: v3Path }, encoding: 'utf-8' });
    const r = JSON.parse(out.trim().split('\n').pop());
    assert.equal(r.tasks, 1);
    assert.equal(r.revision, 7, 'revisão do banco antigo preservada');
    assert.deepEqual(r.xp, [99], 'histórico de XP existente preservado (não reconstruído)');
});
