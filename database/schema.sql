-- =============================================================================
-- SmartPlanner (Agenda Inteligente Determinística) — Esquema Relacional SQLite v4
-- Compatível com Node.js v22.13+ (node:sqlite sem flags)
--
-- Multiusuário: cada conta tem os próprios dados (coluna user_id em todas as tabelas).
-- Bancos das versões 1–3 são convertidos automaticamente por server/db.js; os dados
-- antigos ficam reservados ('__legacy__') e passam para a primeira conta criada.
-- =============================================================================

PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
-- LGPD (Art. 46 / Art. 18, VI): registros excluídos são sobrescritos com zeros no arquivo.
PRAGMA secure_delete = ON;

-- Contas. A senha é guardada apenas como hash scrypt (com sal); nunca em texto.
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    recovery_codes TEXT NOT NULL DEFAULT '[]',   -- hashes SHA-256 dos códigos de uso único
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT DEFAULT NULL,
    consent_version TEXT DEFAULT NULL,           -- LGPD Art. 8º, §2º: prova do consentimento
    consent_at TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    password_changed_at TEXT NOT NULL
);

-- Sessões. Guarda apenas o SHA-256 do token (o token em si fica só no cookie HttpOnly).
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tasks (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT DEFAULT '',
    category TEXT NOT NULL DEFAULT 'Geral' CHECK (category IN ('Acadêmico', 'Trabalho', 'Pessoal', 'Geral')),
    deadline TEXT NOT NULL,
    duration INTEGER NOT NULL DEFAULT 60 CHECK (duration >= 5 AND duration <= 720),
    urgency REAL NOT NULL DEFAULT 3.0 CHECK (urgency >= 1.0 AND urgency <= 5.0),
    importance REAL NOT NULL DEFAULT 3.0 CHECK (importance >= 1.0 AND importance <= 5.0),
    is_fixed INTEGER NOT NULL DEFAULT 0 CHECK (is_fixed IN (0, 1)),
    start_time TEXT DEFAULT NULL,
    end_time TEXT DEFAULT NULL,
    scheduled_date TEXT DEFAULT NULL,
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    completed_at TEXT DEFAULT NULL,
    actual_minutes INTEGER NOT NULL DEFAULT 0,
    study_method TEXT DEFAULT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS subtasks (
    user_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    id TEXT NOT NULL,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, task_id, id),
    FOREIGN KEY (user_id, task_id) REFERENCES tasks(user_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);

-- Histórico de XP. Não guarda títulos (minimização de dados — LGPD Art. 6º, III).
CREATE TABLE IF NOT EXISTS xp_events (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('task', 'subtask', 'focus', 'achievement')),
    task_id TEXT DEFAULT NULL,
    xp INTEGER NOT NULL,
    at TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '{}',
    PRIMARY KEY (user_id, id)
);

-- Metadados por conta (revisão para controle de concorrência, última alteração, etc.)
CREATE TABLE IF NOT EXISTS user_meta (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    PRIMARY KEY (user_id, key)
);

-- Metadados globais do banco (versão do esquema).
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_user_deadline ON tasks(user_id, deadline);
CREATE INDEX IF NOT EXISTS idx_xp_events_user_at ON xp_events(user_id, at);
