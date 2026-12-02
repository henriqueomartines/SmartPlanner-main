/**
 * @fileoverview Servidor HTTP + API REST (Node.js + SQLite nativo) com contas de usuário.
 *
 * Segurança (LGPD Art. 46):
 *  - Escuta apenas em 127.0.0.1; validação do cabeçalho Host (DNS rebinding);
 *  - Sem CORS e com verificação de Origin (CSRF); cookie de sessão HttpOnly + SameSite=Strict;
 *  - Senhas com scrypt; bloqueio temporário após tentativas erradas; mensagens que não revelam
 *    se um usuário existe; sessões com expiração por inatividade e absoluta;
 *  - Lista de arquivos estáticos permitidos (o .db e o código do servidor nunca são servidos);
 *  - CSP estrita e demais cabeçalhos de segurança; mensagens de erro genéricas.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const dbLayer = require('./db.js');
const Auth = require('./auth.js');
const Scheduler = require('../src/domain/scheduler.js');
const Validation = require('../src/domain/validation.js');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT_DIR = path.join(__dirname, '..');
const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_AUTH_BODY_BYTES = 4 * 1024;

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.webmanifest': 'application/manifest+json; charset=utf-8'
};

/** Somente estes arquivos/pastas podem ser servidos ao navegador. */
const PUBLIC_FILES = new Set(['/index.html', '/privacidade.html', '/manifest.webmanifest', '/sw.js']);
const PUBLIC_DIRS = ['/src/', '/vendor/', '/icons/'];

const ALLOWED_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

const SECURITY_HEADERS = {
    // CSP estrita: nenhum script ou estilo inline é permitido (todo o JavaScript usa
    // addEventListener e o CSS é compilado), e nenhum recurso de terceiros pode ser carregado.
    'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "worker-src 'self'",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'"
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin'
};

class HttpError extends Error {
    constructor(statusCode, message, extra = {}) {
        super(message);
        this.statusCode = statusCode;
        this.extra = extra;
    }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
    res.writeHead(statusCode, {
        ...SECURITY_HEADERS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders
    });
    res.end(JSON.stringify(payload));
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        let aborted = false;
        req.on('data', (chunk) => {
            if (aborted) return;
            size += chunk.length; // bytes reais (acentos ocupam mais de 1 byte)
            if (size > limit) {
                aborted = true;
                reject(new HttpError(413, 'Conteúdo muito grande'));
                return;
            }
            chunks.push(chunk);
        });
        req.on('end', () => {
            if (aborted) return;
            const raw = Buffer.concat(chunks).toString('utf8');
            if (!raw) return resolve({});
            try {
                const parsed = JSON.parse(raw);
                resolve(parsed && typeof parsed === 'object' ? parsed : {});
            } catch {
                reject(new HttpError(400, 'JSON inválido'));
            }
        });
        req.on('error', reject);
    });
}

function requireJson(req) {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) {
        throw new HttpError(415, 'Content-Type deve ser application/json');
    }
}

function isAllowedHost(req) {
    const hostHeader = String(req.headers.host || '');
    const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase();
    return ALLOWED_HOSTNAMES.has(hostname);
}

/**
 * Requisições que alteram dados só são aceitas da própria aplicação (proteção CSRF).
 * Navegadores sempre enviam Origin em POST/PUT/DELETE; ferramentas locais (curl) não enviam.
 */
function isSameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
        const o = new URL(origin);
        return ALLOWED_HOSTNAMES.has(o.hostname.toLowerCase()) && o.host === String(req.headers.host).toLowerCase();
    } catch {
        return false;
    }
}

function resolvePublicFile(pathname) {
    let decoded;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return null;
    }
    if (decoded.includes('\0') || decoded.includes('\\')) return null;
    // Normaliza ANTES de checar a lista de permitidos ("/src/../smartplanner.db" vira "/smartplanner.db").
    const normalized = path.posix.normalize(decoded);
    const requested = normalized === '/' ? '/index.html' : normalized;

    const isPublic = PUBLIC_FILES.has(requested) || PUBLIC_DIRS.some((dir) => requested.startsWith(dir));
    if (!isPublic) return null;

    const resolved = path.resolve(ROOT_DIR, '.' + requested);
    if (!resolved.startsWith(ROOT_DIR + path.sep)) return null;
    return resolved;
}

// -----------------------------------------------------------------------------
// Autenticação
// -----------------------------------------------------------------------------

/** Bloqueio para nomes de usuário inexistentes (em memória): evita descobrir contas pelo bloqueio. */
const unknownUserAttempts = new Map();

function lockedMessage(lockedUntil) {
    const minutes = Math.max(1, Math.ceil((Date.parse(lockedUntil) - Date.now()) / 60000));
    return { error: `Muitas tentativas incorretas. Tente novamente em ${minutes} minuto(s).`, retryAfterSeconds: minutes * 60 };
}

function checkUnknownUserLock(username) {
    const entry = unknownUserAttempts.get(username);
    if (entry && entry.lockedUntil && Date.parse(entry.lockedUntil) > Date.now()) return entry.lockedUntil;
    return null;
}

/** Mesmo comportamento de uma conta real (bloqueia na 5ª tentativa). @returns {string|null} lockedUntil */
function recordUnknownUserFailure(username) {
    if (unknownUserAttempts.size > 10000) unknownUserAttempts.clear();
    const entry = unknownUserAttempts.get(username) || { count: 0, lockedUntil: null };
    entry.count += 1;
    entry.lockedUntil = null;
    if (entry.count >= Auth.LOCKOUT_THRESHOLD) {
        entry.lockedUntil = new Date(Date.now() + Auth.LOCKOUT_MS).toISOString();
        entry.count = 0;
    }
    unknownUserAttempts.set(username, entry);
    return entry.lockedUntil;
}

function currentSession(req) {
    const token = Auth.parseCookies(req.headers.cookie)[Auth.SESSION_COOKIE];
    if (!token || token.length > 200) return null;
    const tokenHash = Auth.hashToken(token);
    const user = dbLayer.getSessionUser(tokenHash, Auth.SESSION_IDLE_MS);
    return user ? { user, tokenHash } : null;
}

function startSession(userId) {
    const token = Auth.generateToken();
    dbLayer.createSession(userId, Auth.hashToken(token), Auth.SESSION_ABSOLUTE_MS);
    return Auth.sessionCookie(token);
}

/**
 * Verifica usuário e senha com bloqueio progressivo.
 * @returns {Promise<Object>} usuário
 * @throws {HttpError} 401 (credenciais) ou 429 (bloqueado)
 */
async function authenticate(usernameRaw, password) {
    const username = Auth.normalizeUsername(usernameRaw);
    const user = username ? dbLayer.findUserByUsername(username) : null;

    if (!user) {
        const lock = checkUnknownUserLock(username);
        if (lock) throw new HttpError(429, lockedMessage(lock).error, lockedMessage(lock));
        await Auth.burnPasswordTime(password);
        const lockedUntil = recordUnknownUserFailure(username);
        if (lockedUntil) throw new HttpError(429, lockedMessage(lockedUntil).error, lockedMessage(lockedUntil));
        throw new HttpError(401, 'Usuário ou senha incorretos.');
    }
    if (user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
        throw new HttpError(429, lockedMessage(user.lockedUntil).error, lockedMessage(user.lockedUntil));
    }
    const ok = await Auth.verifyPassword(password, user.passwordHash);
    if (!ok) {
        const lockedUntil = dbLayer.recordFailedLogin(user.id, Auth.LOCKOUT_THRESHOLD, Auth.LOCKOUT_MS);
        if (lockedUntil) throw new HttpError(429, lockedMessage(lockedUntil).error, lockedMessage(lockedUntil));
        throw new HttpError(401, 'Usuário ou senha incorretos.');
    }
    dbLayer.resetFailedLogins(user.id);
    return user;
}

async function issueRecoveryCodes(userId) {
    const codes = Auth.generateRecoveryCodes();
    dbLayer.setRecoveryCodes(userId, codes.map(Auth.hashRecoveryCode));
    return codes;
}

// -----------------------------------------------------------------------------
// Rotas
// -----------------------------------------------------------------------------
const publicRoutes = {
    'GET /api/health': async () => ({
        body: { status: 'ok', engine: `Node.js ${process.version} + node:sqlite (WAL)`, dbFile: path.basename(dbLayer.DB_PATH), authRequired: true }
    }),

    'GET /api/auth/status': async (req) => {
        const session = currentSession(req);
        return {
            body: {
                authenticated: Boolean(session),
                user: session ? dbLayer.publicUser(session.user) : null,
                hasUsers: dbLayer.countUsers() > 0,
                legacyDataPending: dbLayer.hasLegacyData(),
                policyVersion: Validation.PRIVACY_POLICY_VERSION
            }
        };
    },

    'POST /api/auth/register': async (req) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const username = Auth.normalizeUsername(body.username);
        const usernameError = Auth.validateUsername(username);
        if (usernameError) throw new HttpError(400, usernameError, { field: 'username' });
        const passwordError = Auth.validatePassword(body.password, username);
        if (passwordError) throw new HttpError(400, passwordError, { field: 'password' });
        if (body.consent !== true) {
            throw new HttpError(400, 'Para criar a conta é preciso aceitar a Política de Privacidade.', { field: 'consent' });
        }

        const passwordHash = await Auth.hashPassword(body.password);
        const codes = Auth.generateRecoveryCodes();
        let created;
        try {
            created = dbLayer.createUser({
                username,
                passwordHash,
                recoveryHashes: codes.map(Auth.hashRecoveryCode),
                consentVersion: Validation.PRIVACY_POLICY_VERSION,
                withDemo: body.withDemo !== false
            });
        } catch (err) {
            if (err instanceof dbLayer.UsernameTakenError) throw new HttpError(409, err.message, { field: 'username' });
            throw err;
        }
        return {
            status: 201,
            headers: { 'Set-Cookie': startSession(created.user.id) },
            body: { user: dbLayer.publicUser(created.user), recoveryCodes: codes, claimedLegacy: created.claimedLegacy }
        };
    },

    'POST /api/auth/login': async (req) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const user = await authenticate(body.username, String(body.password || ''));
        // Nova sessão a cada login (evita fixação de sessão); a anterior deste navegador é encerrada
        const previous = currentSession(req);
        if (previous) dbLayer.deleteSession(previous.tokenHash);
        return {
            headers: { 'Set-Cookie': startSession(user.id) },
            body: { user: dbLayer.publicUser(user) }
        };
    },

    'POST /api/auth/logout': async (req) => {
        const session = currentSession(req);
        if (session) dbLayer.deleteSession(session.tokenHash);
        return { headers: { 'Set-Cookie': Auth.clearSessionCookie() }, body: { ok: true } };
    },

    'POST /api/auth/recover': async (req) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const username = Auth.normalizeUsername(body.username);
        const user = username ? dbLayer.findUserByUsername(username) : null;
        const generic = 'Usuário ou código de recuperação inválido.';

        if (!user) {
            const lock = checkUnknownUserLock(username);
            if (lock) throw new HttpError(429, lockedMessage(lock).error, lockedMessage(lock));
            const lockedUntil = recordUnknownUserFailure(username);
            if (lockedUntil) throw new HttpError(429, lockedMessage(lockedUntil).error, lockedMessage(lockedUntil));
            throw new HttpError(400, generic);
        }
        if (user.lockedUntil && Date.parse(user.lockedUntil) > Date.now()) {
            throw new HttpError(429, lockedMessage(user.lockedUntil).error, lockedMessage(user.lockedUntil));
        }
        const passwordError = Auth.validatePassword(body.newPassword, username);
        if (passwordError) throw new HttpError(400, passwordError, { field: 'newPassword' });
        if (!dbLayer.consumeRecoveryCode(user.id, Auth.hashRecoveryCode(body.recoveryCode))) {
            const lockedUntil = dbLayer.recordFailedLogin(user.id, Auth.LOCKOUT_THRESHOLD, Auth.LOCKOUT_MS);
            if (lockedUntil) throw new HttpError(429, lockedMessage(lockedUntil).error, lockedMessage(lockedUntil));
            throw new HttpError(400, generic);
        }
        dbLayer.updatePassword(user.id, await Auth.hashPassword(body.newPassword));
        dbLayer.deleteUserSessions(user.id); // encerra sessões abertas em outros lugares
        const fresh = dbLayer.getUserById(user.id);
        return {
            headers: { 'Set-Cookie': startSession(user.id) },
            body: { user: dbLayer.publicUser(fresh) }
        };
    }
};

const privateRoutes = {
    'GET /api/state': async (req, session) => ({ body: dbLayer.getAllState(session.user.id) }),

    'PUT /api/state': async (req, session) => {
        requireJson(req);
        const body = await readJsonBody(req);
        if (body.tasks !== undefined) {
            const errors = Validation.validateStrictTasks(body.tasks);
            if (errors.length) throw new HttpError(400, 'Dados inválidos', { details: errors });
        }
        if (body.xpLedger !== undefined && !Array.isArray(body.xpLedger)) {
            throw new HttpError(400, 'Dados inválidos', { details: ['"xpLedger" deve ser uma lista'] });
        }
        try {
            return {
                body: dbLayer.saveAllState(session.user.id, {
                    tasks: body.tasks,
                    settings: body.settings,
                    xpLedger: body.xpLedger,
                    baseRevision: body.baseRevision,
                    force: body.force === true
                })
            };
        } catch (err) {
            if (err instanceof dbLayer.ConflictError) {
                // Controle de concorrência: outra janela gravou depois da revisão do cliente.
                return { status: 409, body: { error: err.message, ...err.current, state: dbLayer.getAllState(session.user.id) } };
            }
            throw err;
        }
    },

    'POST /api/schedule': async (req, session, urlObj) => {
        const current = dbLayer.getAllState(session.user.id);
        const dateParam = urlObj.searchParams.get('date');
        const date = Validation.isValidDate(dateParam) ? dateParam : undefined;
        const result = Scheduler.autoScheduleTimeBlocks(current.tasks, { ...current.settings, date });
        const saved = dbLayer.saveAllState(session.user.id, { tasks: result.tasks, force: true });
        return { body: { ...result, ...saved } };
    },

    'POST /api/reset-demo': async (req, session) => {
        dbLayer.seedUser(session.user.id);
        return { body: dbLayer.getAllState(session.user.id) };
    },

    'GET /api/account': async (req, session) => ({ body: { user: dbLayer.publicUser(session.user) } }),

    'POST /api/account/consent': async (req, session) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        if (body.policyVersion !== Validation.PRIVACY_POLICY_VERSION) {
            throw new HttpError(400, 'Versão da política desatualizada. Recarregue a página.');
        }
        dbLayer.setConsent(session.user.id, Validation.PRIVACY_POLICY_VERSION);
        return { body: { user: dbLayer.publicUser(dbLayer.getUserById(session.user.id)) } };
    },

    'POST /api/auth/change-password': async (req, session) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const ok = await Auth.verifyPassword(String(body.currentPassword || ''), session.user.passwordHash);
        if (!ok) throw new HttpError(400, 'A senha atual está incorreta.', { field: 'currentPassword' });
        const passwordError = Auth.validatePassword(body.newPassword, session.user.username);
        if (passwordError) throw new HttpError(400, passwordError, { field: 'newPassword' });
        dbLayer.updatePassword(session.user.id, await Auth.hashPassword(body.newPassword));
        dbLayer.deleteUserSessions(session.user.id, session.tokenHash); // mantém só esta sessão
        return { body: { ok: true } };
    },

    'POST /api/auth/recovery-codes': async (req, session) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const ok = await Auth.verifyPassword(String(body.password || ''), session.user.passwordHash);
        if (!ok) throw new HttpError(400, 'Senha incorreta.', { field: 'password' });
        return { body: { recoveryCodes: await issueRecoveryCodes(session.user.id) } };
    },

    // LGPD Art. 18, VI e IX — exclusão da conta e eliminação de todos os dados (exige a senha).
    'DELETE /api/account': async (req, session) => {
        requireJson(req);
        const body = await readJsonBody(req, MAX_AUTH_BODY_BYTES);
        const ok = await Auth.verifyPassword(String(body.password || ''), session.user.passwordHash);
        if (!ok) throw new HttpError(400, 'Senha incorreta.', { field: 'password' });
        dbLayer.deleteUser(session.user.id);
        return { headers: { 'Set-Cookie': Auth.clearSessionCookie() }, body: { deleted: true, deletedAt: new Date().toISOString() } };
    }
};

const server = http.createServer(async (req, res) => {
    try {
        if (!isAllowedHost(req)) {
            return sendJson(res, 421, { error: 'Host não permitido' });
        }

        const urlObj = new URL(req.url, 'http://localhost');
        const pathname = urlObj.pathname;

        if (pathname.startsWith('/api/')) {
            if (req.method !== 'GET' && req.method !== 'HEAD' && !isSameOrigin(req)) {
                return sendJson(res, 403, { error: 'Origem não autorizada' });
            }
            const key = `${req.method} ${pathname}`;

            if (publicRoutes[key]) {
                const out = await publicRoutes[key](req, urlObj);
                return sendJson(res, out.status || 200, out.body, out.headers);
            }
            if (privateRoutes[key]) {
                const session = currentSession(req);
                if (!session) {
                    return sendJson(res, 401, { error: 'Faça login para continuar.', code: 'AUTH_REQUIRED' }, { 'Set-Cookie': Auth.clearSessionCookie() });
                }
                const out = await privateRoutes[key](req, session, urlObj);
                return sendJson(res, out.status || 200, out.body, out.headers);
            }
            return sendJson(res, 404, { error: 'Recurso não encontrado' });
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return sendJson(res, 405, { error: 'Método não permitido' });
        }

        const resolvedPath = resolvePublicFile(pathname);
        if (resolvedPath && fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()) {
            const ext = path.extname(resolvedPath).toLowerCase();
            const contentType = MIME_TYPES[ext] || 'application/octet-stream';
            const extraHeaders = pathname === '/sw.js'
                ? { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }
                : { 'Cache-Control': 'no-cache' };
            res.writeHead(200, { ...SECURITY_HEADERS, ...extraHeaders, 'Content-Type': contentType });
            return res.end(req.method === 'HEAD' ? undefined : fs.readFileSync(resolvedPath));
        }

        sendJson(res, 404, { error: 'Recurso não encontrado' });
    } catch (err) {
        if (err instanceof HttpError) {
            return sendJson(res, err.statusCode, { error: err.message, ...err.extra });
        }
        // O log fica apenas no terminal local; o cliente recebe mensagem genérica.
        console.error('[SmartPlanner Server Error]:', err && err.message);
        sendJson(res, 500, { error: 'Erro interno no servidor' });
    }
});

if (require.main === module) {
    dbLayer.getDb();
    setInterval(() => dbLayer.purgeExpiredSessions(), 60 * 60 * 1000).unref();

    // Encerramento limpo (Ctrl+C / fechar a janela): para de aceitar conexões e fecha o banco
    const shutdown = (signal) => {
        console.log(`\n${signal} recebido: encerrando o servidor...`);
        server.close(() => {
            dbLayer.closeDb();
            process.exit(0);
        });
        server.closeAllConnections?.();
        setTimeout(() => process.exit(0), 3000).unref();
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));

    server.listen(PORT, HOST, () => {
        console.log('==============================================================');
        console.log('  SmartPlanner v3.2 — Agenda Inteligente Determinística');
        console.log(`  Servidor Full-Stack Ativo: http://localhost:${PORT}`);
        console.log(`  Acesso restrito a:         ${HOST} (somente este computador)`);
        console.log(`  Contas cadastradas:        ${dbLayer.countUsers()}`);
        console.log(`  Banco de Dados SQLite:     ${dbLayer.DB_PATH}`);
        console.log('==============================================================');
    });
}

module.exports = { server, resolvePublicFile, isAllowedHost, isSameOrigin };
