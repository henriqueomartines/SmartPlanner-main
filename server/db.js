/**
 * @fileoverview Camada de Persistência Relacional SQLite Nativa (Node.js `node:sqlite`) — multiusuário.
 *
 *  - Contas, sessões e dados isolados por `user_id`;
 *  - Migração automática de bancos antigos (usuário único) — os dados passam para a 1ª conta;
 *  - Gravação incremental: só as tarefas que mudaram são escritas;
 *  - Controle de concorrência otimista por conta (revisão → HTTP 409 em conflito).
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const DemoData = require('../src/domain/demoData.js');
const Validation = require('../src/domain/validation.js');
const Gamification = require('../src/domain/gamification.js');
const Legacy = require('./migrations-legacy.js');

// SMARTPLANNER_DB_PATH permite isolar o banco (ex.: testes automatizados usam um
// arquivo temporário e nunca tocam nos dados pessoais reais do usuário).
const DB_PATH = process.env.SMARTPLANNER_DB_PATH
    ? path.resolve(process.env.SMARTPLANNER_DB_PATH)
    : path.join(__dirname, '..', 'smartplanner.db');
const SCHEMA_PATH = path.join(__dirname, '..', 'database', 'schema.sql');
const SCHEMA_VERSION = 4;
const LEGACY_OWNER = Legacy.LEGACY_OWNER;

let dbInstance = null;

class ConflictError extends Error {
    constructor(current) {
        super('O estado foi alterado por outra janela ou dispositivo.');
        this.name = 'ConflictError';
        this.current = current;
    }
}

class UsernameTakenError extends Error {
    constructor() {
        super('Esse nome de usuário já está em uso.');
        this.name = 'UsernameTakenError';
    }
}

function getDefaultSettings() {
    return DemoData.getDefaultSettings();
}

function getDefaultDemoTasks() {
    return DemoData.getDefaultDemoTasks();
}

function nowIso() {
    return new Date().toISOString();
}

// -----------------------------------------------------------------------------
// Conexão e migrações
// -----------------------------------------------------------------------------
function transaction(db, fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
        const out = fn();
        db.exec('COMMIT');
        return out;
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    }
}

function getDb() {
    if (dbInstance) return dbInstance;

    const db = new DatabaseSync(DB_PATH);
    try {
        db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 3000;');
        const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf-8');
        transaction(db, () => {
            if (!Legacy.migrateLegacyDatabase(db, schemaSql)) {
                db.exec(schemaSql);
            }
            Legacy.setMeta(db, 'schema_version', String(SCHEMA_VERSION));
        });
    } catch (err) {
        db.close(); // não deixa o arquivo preso se a migração falhar
        throw err;
    }

    dbInstance = db;
    purgeExpiredSessions();
    return db;
}

function closeDb() {
    if (dbInstance) {
        try {
            dbInstance.exec('PRAGMA wal_checkpoint(TRUNCATE)');
            dbInstance.close();
        } catch { /* já fechado */ }
        dbInstance = null;
    }
}

function getUserMeta(db, userId, key) {
    const row = db.prepare('SELECT value FROM user_meta WHERE user_id = ? AND key = ?').get(userId, key);
    return row ? row.value : null;
}

function setUserMeta(db, userId, key, value) {
    db.prepare('INSERT INTO user_meta (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value').run(userId, key, String(value));
}

// -----------------------------------------------------------------------------
// Contas
// -----------------------------------------------------------------------------
function mapUser(row) {
    if (!row) return null;
    return {
        id: row.id,
        username: row.username,
        passwordHash: row.password_hash,
        recoveryCodes: JSON.parse(row.recovery_codes || '[]'),
        failedAttempts: Number(row.failed_attempts || 0),
        lockedUntil: row.locked_until || null,
        consentVersion: row.consent_version || null,
        consentAt: row.consent_at || null,
        createdAt: row.created_at,
        passwordChangedAt: row.password_changed_at
    };
}

/** Dados da conta que podem ir para o navegador (sem hashes). */
function publicUser(user) {
    if (!user) return null;
    return {
        id: user.id,
        username: user.username,
        createdAt: user.createdAt,
        consentVersion: user.consentVersion,
        consentAt: user.consentAt,
        recoveryCodesLeft: user.recoveryCodes.length
    };
}

function countUsers() {
    return getDb().prepare('SELECT COUNT(*) AS n FROM users').get().n;
}

function hasLegacyData() {
    const db = getDb();
    return Boolean(db.prepare('SELECT 1 FROM tasks WHERE user_id = ? UNION SELECT 1 FROM xp_events WHERE user_id = ? LIMIT 1').get(LEGACY_OWNER, LEGACY_OWNER));
}

function findUserByUsername(username) {
    return mapUser(getDb().prepare('SELECT * FROM users WHERE username = ?').get(String(username)));
}

function getUserById(id) {
    return mapUser(getDb().prepare('SELECT * FROM users WHERE id = ?').get(String(id)));
}

/**
 * Cria a conta. A primeira conta assume os dados existentes no computador (versão sem login);
 * as demais começam com a demonstração (ou vazias, se `withDemo` for falso).
 * @returns {{ user: Object, claimedLegacy: boolean }}
 */
function createUser({ username, passwordHash, recoveryHashes, consentVersion, withDemo = true }) {
    const db = getDb();
    const id = `user_${crypto.randomUUID()}`;
    const now = nowIso();
    let claimedLegacy = false;

    transaction(db, () => {
        try {
            db.prepare(`
                INSERT INTO users (id, username, password_hash, recovery_codes, consent_version, consent_at, created_at, password_changed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).run(id, username, passwordHash, JSON.stringify(recoveryHashes || []), consentVersion || null, consentVersion ? now : null, now, now);
        } catch (err) {
            if (/UNIQUE/i.test(String(err.message))) throw new UsernameTakenError();
            throw err;
        }

        const legacy = db.prepare('SELECT 1 FROM tasks WHERE user_id = ? UNION SELECT 1 FROM xp_events WHERE user_id = ? LIMIT 1').get(LEGACY_OWNER, LEGACY_OWNER);
        if (legacy) {
            for (const table of ['tasks', 'settings', 'xp_events', 'user_meta']) {
                db.prepare(`UPDATE ${table} SET user_id = ? WHERE user_id = ?`).run(id, LEGACY_OWNER);
            }
            claimedLegacy = true;
        } else {
            setUserMeta(db, id, 'revision', 0);
        }
    });

    if (!claimedLegacy) {
        if (withDemo) seedUser(id);
        else saveAllState(id, { tasks: [], settings: getDefaultSettings(), xpLedger: [], force: true });
    }
    return { user: getUserById(id), claimedLegacy };
}

function updatePassword(userId, passwordHash) {
    getDb().prepare('UPDATE users SET password_hash = ?, password_changed_at = ?, failed_attempts = 0, locked_until = NULL WHERE id = ?')
        .run(passwordHash, nowIso(), userId);
}

/** LGPD Art. 8º, §2º e §6º: registra (ou renova, se a política mudou) o consentimento da conta. */
function setConsent(userId, version) {
    getDb().prepare('UPDATE users SET consent_version = ?, consent_at = ? WHERE id = ?').run(version, nowIso(), userId);
}

function setRecoveryCodes(userId, hashes) {
    getDb().prepare('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(hashes), userId);
}

/** Remove o código usado (uso único). @returns {boolean} se o código era válido */
function consumeRecoveryCode(userId, codeHash) {
    const db = getDb();
    return transaction(db, () => {
        const user = mapUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
        if (!user) return false;
        const idx = user.recoveryCodes.indexOf(codeHash);
        if (idx < 0) return false;
        user.recoveryCodes.splice(idx, 1);
        db.prepare('UPDATE users SET recovery_codes = ? WHERE id = ?').run(JSON.stringify(user.recoveryCodes), userId);
        return true;
    });
}

function recordFailedLogin(userId, threshold, lockMs) {
    const db = getDb();
    const user = getUserById(userId);
    if (!user) return null;
    const attempts = user.failedAttempts + 1;
    const lockedUntil = attempts >= threshold ? new Date(Date.now() + lockMs).toISOString() : null;
    db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(lockedUntil ? 0 : attempts, lockedUntil, userId);
    return lockedUntil;
}

function resetFailedLogins(userId) {
    getDb().prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?').run(userId);
}

/**
 * LGPD Art. 18, VI e IX: exclui a conta e TODOS os dados dela, sem resíduos no arquivo.
 */
function deleteUser(userId) {
    const db = getDb();
    transaction(db, () => {
        db.prepare('DELETE FROM subtasks WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM tasks WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM settings WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM xp_events WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM user_meta WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    });
    db.exec('VACUUM');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
}

// -----------------------------------------------------------------------------
// Sessões
// -----------------------------------------------------------------------------
function createSession(userId, tokenHash, absoluteMs) {
    const now = new Date();
    getDb().prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)')
        .run(tokenHash, userId, now.toISOString(), new Date(now.getTime() + absoluteMs).toISOString(), now.toISOString());
}

/**
 * Valida a sessão (expiração absoluta e por inatividade) e devolve o usuário.
 * Atualiza `last_seen_at` no máximo a cada 5 minutos (evita escrita a cada requisição).
 */
function getSessionUser(tokenHash, idleMs) {
    const db = getDb();
    const row = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash);
    if (!row) return null;
    const now = Date.now();
    if (Date.parse(row.expires_at) <= now || Date.parse(row.last_seen_at) + idleMs <= now) {
        db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
        return null;
    }
    if (now - Date.parse(row.last_seen_at) > 5 * 60 * 1000) {
        db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(new Date(now).toISOString(), tokenHash);
    }
    return getUserById(row.user_id);
}

function deleteSession(tokenHash) {
    getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

/** Encerra todas as sessões da conta (exceto, opcionalmente, a atual). */
function deleteUserSessions(userId, exceptTokenHash = null) {
    getDb().prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash IS NOT ?').run(userId, exceptTokenHash);
}

function purgeExpiredSessions() {
    const db = dbInstance;
    if (!db) return;
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
}

// -----------------------------------------------------------------------------
// Leitura de dados da conta
// -----------------------------------------------------------------------------
function readTasks(db, userId) {
    const taskRows = db.prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY position ASC, created_at ASC, id ASC').all(userId);
    const subtaskRows = db.prepare('SELECT * FROM subtasks WHERE user_id = ? ORDER BY position ASC').all(userId);

    const subtasksByTask = new Map();
    for (const st of subtaskRows) {
        if (!subtasksByTask.has(st.task_id)) subtasksByTask.set(st.task_id, []);
        subtasksByTask.get(st.task_id).push({ id: st.id, title: st.title, done: Boolean(st.done) });
    }

    return taskRows.map((row) => ({
        id: row.id,
        title: row.title,
        description: row.description || '',
        category: row.category,
        deadline: row.deadline,
        duration: Number(row.duration),
        urgency: Number(row.urgency),
        importance: Number(row.importance),
        isFixed: Boolean(row.is_fixed),
        startTime: row.start_time || null,
        endTime: row.end_time || null,
        scheduledDate: row.scheduled_date || null,
        completed: Boolean(row.completed),
        completedAt: row.completed_at || null,
        actualMinutes: Number(row.actual_minutes || 0),
        studyMethod: row.study_method || null,
        subtasks: subtasksByTask.get(row.id) || []
    }));
}

function readXpLedger(db, userId) {
    return db.prepare('SELECT * FROM xp_events WHERE user_id = ? ORDER BY at ASC, id ASC').all(userId).map((row) => {
        let meta = {};
        try { meta = JSON.parse(row.meta || '{}'); } catch { meta = {}; }
        return { id: row.id, type: row.type, taskId: row.task_id || null, xp: Number(row.xp), at: row.at, meta };
    });
}

function readSettings(db, userId) {
    const raw = {};
    for (const s of db.prepare('SELECT key, value FROM settings WHERE user_id = ?').all(userId)) {
        try { raw[s.key] = JSON.parse(s.value); } catch { raw[s.key] = s.value; }
    }
    return Validation.sanitizeSettings({ ...getDefaultSettings(), ...raw });
}

function getAllState(userId) {
    const db = getDb();
    return {
        tasks: readTasks(db, userId),
        settings: readSettings(db, userId),
        xpLedger: readXpLedger(db, userId),
        revision: Number(getUserMeta(db, userId, 'revision') || 0),
        updatedAt: getUserMeta(db, userId, 'updated_at')
    };
}

// -----------------------------------------------------------------------------
// Escrita incremental
// -----------------------------------------------------------------------------
function writeTasks(db, userId, tasks, existing) {
    const existingById = new Map(existing.map((t) => [t.id, JSON.stringify(t)]));
    const incomingIds = new Set(tasks.map((t) => t.id));

    const del = db.prepare('DELETE FROM tasks WHERE user_id = ? AND id = ?');
    for (const t of existing) {
        if (!incomingIds.has(t.id)) del.run(userId, t.id);
    }

    const upsert = db.prepare(`
        INSERT INTO tasks (
            user_id, id, title, description, category, deadline, duration, urgency, importance,
            is_fixed, start_time, end_time, scheduled_date, completed, completed_at,
            actual_minutes, study_method, position
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, id) DO UPDATE SET
            title = excluded.title, description = excluded.description, category = excluded.category,
            deadline = excluded.deadline, duration = excluded.duration, urgency = excluded.urgency,
            importance = excluded.importance, is_fixed = excluded.is_fixed, start_time = excluded.start_time,
            end_time = excluded.end_time, scheduled_date = excluded.scheduled_date, completed = excluded.completed,
            completed_at = excluded.completed_at, actual_minutes = excluded.actual_minutes,
            study_method = excluded.study_method, position = excluded.position
    `);
    const delSubs = db.prepare('DELETE FROM subtasks WHERE user_id = ? AND task_id = ?');
    const insSub = db.prepare('INSERT INTO subtasks (user_id, task_id, id, title, done, position) VALUES (?, ?, ?, ?, ?, ?)');
    const setPos = db.prepare('UPDATE tasks SET position = ? WHERE user_id = ? AND id = ?');

    tasks.forEach((t, idx) => {
        if (existingById.get(t.id) !== JSON.stringify(t)) {
            upsert.run(
                userId, t.id, t.title, t.description, t.category, t.deadline, t.duration, t.urgency, t.importance,
                t.isFixed ? 1 : 0, t.startTime, t.endTime, t.scheduledDate, t.completed ? 1 : 0, t.completedAt,
                t.actualMinutes, t.studyMethod, idx
            );
            delSubs.run(userId, t.id);
            t.subtasks.forEach((s, sIdx) => insSub.run(userId, t.id, s.id, s.title, s.done ? 1 : 0, sIdx));
        } else {
            setPos.run(idx, userId, t.id);
        }
    });
}

function writeXpLedger(db, userId, ledger, existing) {
    const existingById = new Map(existing.map((e) => [e.id, JSON.stringify(e)]));
    const incomingIds = new Set(ledger.map((e) => e.id));
    const del = db.prepare('DELETE FROM xp_events WHERE user_id = ? AND id = ?');
    for (const e of existing) {
        if (!incomingIds.has(e.id)) del.run(userId, e.id);
    }
    const upsert = db.prepare(`
        INSERT INTO xp_events (user_id, id, type, task_id, xp, at, meta) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, id) DO UPDATE SET type = excluded.type, task_id = excluded.task_id,
            xp = excluded.xp, at = excluded.at, meta = excluded.meta
    `);
    for (const e of ledger) {
        if (existingById.get(e.id) !== JSON.stringify(e)) {
            upsert.run(userId, e.id, e.type, e.taskId, e.xp, e.at, JSON.stringify(e.meta || {}));
        }
    }
}

function writeSettings(db, userId, settings) {
    const upsert = db.prepare('INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value');
    for (const [k, v] of Object.entries(settings)) upsert.run(userId, k, JSON.stringify(v));
}

/**
 * Grava o estado de uma conta.
 * @param {string} userId
 * @param {Object} payload - { tasks?, settings?, xpLedger?, baseRevision?, force? }
 * @returns {{ revision: number, updatedAt: string }}
 * @throws {ConflictError}
 */
function saveAllState(userId, { tasks, settings, xpLedger, baseRevision, force } = {}) {
    const db = getDb();
    return transaction(db, () => {
        const currentRevision = Number(getUserMeta(db, userId, 'revision') || 0);
        if (!force && baseRevision !== undefined && baseRevision !== null && Number(baseRevision) !== currentRevision) {
            throw new ConflictError({ revision: currentRevision, updatedAt: getUserMeta(db, userId, 'updated_at') });
        }
        if (Array.isArray(tasks)) writeTasks(db, userId, Validation.sanitizeTasks(tasks), readTasks(db, userId));
        if (settings && typeof settings === 'object') {
            writeSettings(db, userId, Validation.sanitizeSettings({ ...readSettings(db, userId), ...settings }));
        }
        if (Array.isArray(xpLedger)) writeXpLedger(db, userId, Validation.sanitizeXpLedger(xpLedger), readXpLedger(db, userId));

        const revision = currentRevision + 1;
        const updatedAt = nowIso();
        setUserMeta(db, userId, 'revision', revision);
        setUserMeta(db, userId, 'updated_at', updatedAt);
        return { revision, updatedAt };
    });
}

/** Restaura a demonstração da conta (tarefas, configurações e histórico de XP coerente). */
function seedUser(userId) {
    const tasks = getDefaultDemoTasks();
    return saveAllState(userId, {
        tasks,
        settings: getDefaultSettings(),
        xpLedger: Gamification.buildLedgerFromTasks(tasks),
        force: true
    });
}

module.exports = {
    DB_PATH,
    LEGACY_OWNER,
    ConflictError,
    UsernameTakenError,
    getDb,
    closeDb,
    getDefaultDemoTasks,
    getDefaultSettings,
    // contas
    countUsers,
    hasLegacyData,
    findUserByUsername,
    getUserById,
    publicUser,
    createUser,
    updatePassword,
    setConsent,
    setRecoveryCodes,
    consumeRecoveryCode,
    recordFailedLogin,
    resetFailedLogins,
    deleteUser,
    // sessões
    createSession,
    getSessionUser,
    deleteSession,
    deleteUserSessions,
    purgeExpiredSessions,
    // dados
    getAllState,
    saveAllState,
    seedUser
};
