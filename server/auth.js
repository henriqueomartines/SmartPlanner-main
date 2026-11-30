/**
 * @fileoverview Primitivas de autenticação (sem dependências externas — `node:crypto`).
 *
 *  - Senhas: scrypt (função de derivação lenta e com uso de memória, resistente a força bruta
 *    com GPU), sal aleatório por usuário e comparação em tempo constante.
 *  - Sessões: token aleatório de 256 bits entregue em cookie HttpOnly; no banco fica só o
 *    SHA-256 do token (se o arquivo .db vazar, as sessões não podem ser reaproveitadas).
 *  - Códigos de recuperação: 8 códigos de uso único (o app é offline, não envia e-mail).
 */
const crypto = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(crypto.scrypt);

const SCRYPT = { N: 32768, r: 8, p: 1, keylen: 64, maxmem: 96 * 1024 * 1024 };
const SESSION_COOKIE = 'sp_session';
const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias sem uso
const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000; // no máximo 30 dias
const RECOVERY_CODE_COUNT = 8;
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_MS = 15 * 60 * 1000;

/** Senhas mais comuns em vazamentos (amostra) — recusadas no cadastro. */
const COMMON_PASSWORDS = new Set([
    '12345678', '123456789', '1234567890', '87654321', '11111111', '00000000', '12341234',
    'password', 'password1', 'senha123', 'senha1234', 'senhasenha', 'qwertyui', 'qwerty123',
    'abcd1234', 'abc12345', 'iloveyou', 'admin123', 'brasil123', 'mudar123', 'smartplanner'
]);

// -----------------------------------------------------------------------------
// Senhas
// -----------------------------------------------------------------------------
async function hashPassword(password) {
    const salt = crypto.randomBytes(16);
    const key = await scrypt(String(password).normalize('NFKC'), salt, SCRYPT.keylen, SCRYPT);
    return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, N, r, p, saltB64, keyB64] = parts;
    const expected = Buffer.from(keyB64, 'base64');
    const key = await scrypt(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
        N: Number(N), r: Number(r), p: Number(p), maxmem: SCRYPT.maxmem
    });
    return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

/** Hash "de mentira" com o mesmo custo: usado quando o usuário não existe (evita descobrir contas pelo tempo de resposta). */
let dummyHash = null;
async function burnPasswordTime(password) {
    if (!dummyHash) dummyHash = await hashPassword('senha-inexistente-' + crypto.randomUUID());
    await verifyPassword(password, dummyHash);
}

// -----------------------------------------------------------------------------
// Validação
// -----------------------------------------------------------------------------
function normalizeUsername(username) {
    return String(username || '').trim().toLowerCase();
}

/** @returns {string|null} mensagem de erro ou null se válido */
function validateUsername(username) {
    const u = normalizeUsername(username);
    if (u.length < 3 || u.length > 32) return 'O usuário deve ter entre 3 e 32 caracteres.';
    if (!/^[a-z0-9._-]+$/.test(u)) return 'Use apenas letras sem acento, números, ponto, hífen ou sublinhado no usuário.';
    if (/^[._-]|[._-]$/.test(u)) return 'O usuário não pode começar nem terminar com ponto, hífen ou sublinhado.';
    return null;
}

/** @returns {string|null} mensagem de erro ou null se válido */
function validatePassword(password, username) {
    const p = String(password || '');
    if (p.length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
    if (p.length > 128) return 'A senha pode ter no máximo 128 caracteres.';
    if (COMMON_PASSWORDS.has(p.toLowerCase())) return 'Essa senha é muito comum. Escolha outra.';
    if (username && p.toLowerCase().includes(normalizeUsername(username))) return 'A senha não pode conter o nome de usuário.';
    if (/^(.)\1+$/.test(p)) return 'A senha não pode ser um único caractere repetido.';
    return null;
}

// -----------------------------------------------------------------------------
// Sessões
// -----------------------------------------------------------------------------
function generateToken() {
    return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function parseCookies(header) {
    const out = {};
    for (const part of String(header || '').split(';')) {
        const idx = part.indexOf('=');
        if (idx < 0) continue;
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (name) {
            try { out[name] = decodeURIComponent(value); } catch { out[name] = value; }
        }
    }
    return out;
}

/**
 * Cookie de sessão: HttpOnly (JavaScript não lê), SameSite=Strict (não é enviado por outros sites).
 * Sem "Secure" porque o servidor roda em http://localhost (contexto local).
 */
function sessionCookie(token, maxAgeMs = SESSION_ABSOLUTE_MS) {
    return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxAgeMs / 1000)}`;
}

function clearSessionCookie() {
    return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;
}

// -----------------------------------------------------------------------------
// Códigos de recuperação
// -----------------------------------------------------------------------------
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'; // sem caracteres ambíguos (0/O, 1/I/L, U)

function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
    const codes = [];
    for (let i = 0; i < count; i++) {
        let raw = '';
        const bytes = crypto.randomBytes(12);
        for (const b of bytes) raw += CODE_ALPHABET[b % CODE_ALPHABET.length];
        codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`);
    }
    return codes;
}

function normalizeRecoveryCode(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Códigos têm ~58 bits de entropia: SHA-256 é suficiente (não há o que adivinhar como numa senha). */
function hashRecoveryCode(code) {
    return crypto.createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex');
}

module.exports = {
    SESSION_COOKIE,
    SESSION_IDLE_MS,
    SESSION_ABSOLUTE_MS,
    LOCKOUT_THRESHOLD,
    LOCKOUT_MS,
    hashPassword,
    verifyPassword,
    burnPasswordTime,
    normalizeUsername,
    validateUsername,
    validatePassword,
    generateToken,
    hashToken,
    parseCookies,
    sessionCookie,
    clearSessionCookie,
    generateRecoveryCodes,
    hashRecoveryCode
};
