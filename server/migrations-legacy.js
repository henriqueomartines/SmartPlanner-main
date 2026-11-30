/**
 * @fileoverview Migração de bancos das versões 1–3 (usuário único) para a versão 4 (multiusuário).
 *
 * Etapas, todas dentro de uma transação:
 *   1. Atualiza o formato antigo até a v3 (colunas novas, histórico de XP, Score canônico);
 *   2. Renomeia as tabelas antigas, cria o esquema v4 e copia os dados para o dono
 *      provisório '__legacy__' (assumido pela primeira conta criada);
 *   3. Remove as tabelas antigas.
 */
const Validation = require('../src/domain/validation.js');
const Gamification = require('../src/domain/gamification.js');

const LEGACY_OWNER = '__legacy__';

function tableExists(db, name) {
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name));
}

function columnNames(db, table) {
    return new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
}

/** Banco no formato antigo = tabela tasks sem a coluna user_id. */
function isLegacyDatabase(db) {
    return tableExists(db, 'tasks') && !columnNames(db, 'tasks').has('user_id');
}

function getMeta(db, key) {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : null;
}

function setMeta(db, key, value) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

function readLegacyTasks(db) {
    const cols = columnNames(db, 'tasks');
    const rows = db.prepare('SELECT * FROM tasks').all();
    const subs = db.prepare('SELECT * FROM subtasks ORDER BY position ASC').all();
    const byTask = new Map();
    for (const s of subs) {
        if (!byTask.has(s.task_id)) byTask.set(s.task_id, []);
        byTask.get(s.task_id).push({ id: s.id, title: s.title, done: Boolean(s.done) });
    }
    return rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description || '',
        category: r.category,
        deadline: r.deadline,
        duration: Number(r.duration),
        urgency: Number(r.urgency),
        importance: Number(r.importance),
        isFixed: Boolean(r.is_fixed),
        startTime: r.start_time || null,
        endTime: r.end_time || null,
        scheduledDate: cols.has('scheduled_date') ? r.scheduled_date : null,
        completed: Boolean(r.completed),
        completedAt: cols.has('completed_at') ? r.completed_at : null,
        actualMinutes: Number(r.actual_minutes || 0),
        studyMethod: r.study_method || null,
        subtasks: byTask.get(r.id) || []
    }));
}

/** Etapa 1: leva qualquer banco v1/v2 ao formato v3 (ainda usuário único). */
function upgradeLegacyToV3(db) {
    db.exec(`
        CREATE TABLE IF NOT EXISTS xp_events (
            id TEXT PRIMARY KEY, type TEXT NOT NULL, task_id TEXT DEFAULT NULL,
            xp INTEGER NOT NULL, at TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}'
        );
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        DROP TABLE IF EXISTS focus_sessions;
    `);
    const taskCols = columnNames(db, 'tasks');
    if (!taskCols.has('scheduled_date')) db.exec('ALTER TABLE tasks ADD COLUMN scheduled_date TEXT DEFAULT NULL');
    if (!taskCols.has('completed_at')) db.exec('ALTER TABLE tasks ADD COLUMN completed_at TEXT DEFAULT NULL');
    if (!taskCols.has('position')) db.exec('ALTER TABLE tasks ADD COLUMN position INTEGER NOT NULL DEFAULT 0');

    const version = Number(getMeta(db, 'schema_version') || 1);
    if (version < 2) {
        db.prepare('UPDATE tasks SET scheduled_date = ? WHERE start_time IS NOT NULL AND scheduled_date IS NULL').run(Validation.todayIso());
        db.prepare('UPDATE tasks SET completed_at = ? WHERE completed = 1 AND completed_at IS NULL').run(new Date().toISOString());
        const hasEvents = db.prepare('SELECT COUNT(*) AS n FROM xp_events').get().n > 0;
        if (!hasEvents) {
            const insert = db.prepare('INSERT OR IGNORE INTO xp_events (id, type, task_id, xp, at, meta) VALUES (?, ?, ?, ?, ?, ?)');
            for (const e of Gamification.buildLedgerFromTasks(readLegacyTasks(db))) {
                insert.run(e.id, e.type, e.taskId, e.xp, e.at, JSON.stringify(e.meta || {}));
            }
        }
    }
    if (version < 3) {
        db.prepare("INSERT INTO settings (key, value) VALUES ('includeFocusBonus', 'false') ON CONFLICT(key) DO UPDATE SET value = 'false'").run();
    }
}

/**
 * Etapa 2 e 3: converte para o esquema multiusuário (v4).
 * @param {DatabaseSync} db
 * @param {string} schemaSql - conteúdo de database/schema.sql (v4)
 */
function upgradeLegacyToV4(db, schemaSql) {
    db.exec(`
        DROP INDEX IF EXISTS idx_tasks_deadline;
        DROP INDEX IF EXISTS idx_tasks_category;
        DROP INDEX IF EXISTS idx_subtasks_task_id;
        DROP INDEX IF EXISTS idx_xp_events_at;
        ALTER TABLE subtasks RENAME TO subtasks_legacy;
        ALTER TABLE tasks RENAME TO tasks_legacy;
        ALTER TABLE settings RENAME TO settings_legacy;
        ALTER TABLE xp_events RENAME TO xp_events_legacy;
    `);
    db.exec(schemaSql);

    db.prepare(`
        INSERT INTO tasks (user_id, id, title, description, category, deadline, duration, urgency, importance,
            is_fixed, start_time, end_time, scheduled_date, completed, completed_at, actual_minutes, study_method, position, created_at)
        SELECT ?, id, title, description, category, deadline, duration, urgency, importance,
            is_fixed, start_time, end_time, scheduled_date, completed, completed_at, actual_minutes, study_method, position, created_at
        FROM tasks_legacy
    `).run(LEGACY_OWNER);
    db.prepare(`
        INSERT OR IGNORE INTO subtasks (user_id, task_id, id, title, done, position)
        SELECT ?, task_id, id, title, done, position FROM subtasks_legacy
        WHERE task_id IN (SELECT id FROM tasks_legacy)
    `).run(LEGACY_OWNER);
    db.prepare('INSERT INTO settings (user_id, key, value) SELECT ?, key, value FROM settings_legacy').run(LEGACY_OWNER);
    db.prepare('INSERT INTO xp_events (user_id, id, type, task_id, xp, at, meta) SELECT ?, id, type, task_id, xp, at, meta FROM xp_events_legacy').run(LEGACY_OWNER);

    const putUserMeta = db.prepare('INSERT OR REPLACE INTO user_meta (user_id, key, value) VALUES (?, ?, ?)');
    putUserMeta.run(LEGACY_OWNER, 'revision', getMeta(db, 'revision') || '1');
    putUserMeta.run(LEGACY_OWNER, 'updated_at', getMeta(db, 'updated_at') || new Date().toISOString());
    db.prepare("DELETE FROM meta WHERE key IN ('revision', 'updated_at', 'seeded')").run();

    db.exec(`
        DROP TABLE subtasks_legacy;
        DROP TABLE tasks_legacy;
        DROP TABLE settings_legacy;
        DROP TABLE xp_events_legacy;
    `);
}

/** Executa toda a migração de um banco antigo. Retorna true se havia algo a migrar. */
function migrateLegacyDatabase(db, schemaSql) {
    if (!isLegacyDatabase(db)) return false;
    upgradeLegacyToV3(db);
    upgradeLegacyToV4(db, schemaSql);
    // Banco antigo vazio não precisa reservar nada para a primeira conta
    const hasData = db.prepare('SELECT 1 FROM tasks WHERE user_id = ? UNION SELECT 1 FROM xp_events WHERE user_id = ? LIMIT 1').get(LEGACY_OWNER, LEGACY_OWNER);
    if (!hasData) {
        db.prepare('DELETE FROM settings WHERE user_id = ?').run(LEGACY_OWNER);
        db.prepare('DELETE FROM user_meta WHERE user_id = ?').run(LEGACY_OWNER);
    }
    return true;
}

module.exports = { LEGACY_OWNER, isLegacyDatabase, migrateLegacyDatabase, setMeta, getMeta, tableExists };
