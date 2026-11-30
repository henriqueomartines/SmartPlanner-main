/**
 * @fileoverview Testes do sistema de contas: cadastro, login, sessões, bloqueio por tentativas,
 * isolamento entre usuários, troca e recuperação de senha e exclusão de conta (LGPD).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const TEST_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'smartplanner-auth-'));
process.env.SMARTPLANNER_DB_PATH = path.join(TEST_DIR, 'auth.db');

const dbLayer = require('../server/db.js');
const Auth = require('../server/auth.js');
const { server } = require('../server/server.js');
const { createClient } = require('./helpers/http-client.js');

let port;
const client = () => createClient(port);
const PASSWORD = 'Estudo#2026!';

test.before(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    dbLayer.closeDb();
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
});

test('Status inicial: sem contas e sem sessão', async () => {
    const res = await client().get('/api/auth/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.authenticated, false);
    assert.equal(res.body.hasUsers, false);
    assert.equal(res.body.policyVersion, require('../src/domain/validation.js').PRIVACY_POLICY_VERSION);
});

test('Rotas de dados exigem login (401)', async () => {
    const c = client();
    assert.equal((await c.get('/api/state')).status, 401);
    assert.equal((await c.put('/api/state', { tasks: [] })).status, 401);
    assert.equal((await c.del('/api/account', { password: 'x' })).status, 401);
});

test('Cadastro valida usuário, senha e consentimento', async () => {
    const c = client();
    const cases = [
        [{ username: 'ab', password: PASSWORD, consent: true }, 'username'],
        [{ username: 'joão', password: PASSWORD, consent: true }, 'username'],
        [{ username: 'maria', password: 'curta', consent: true }, 'password'],
        [{ username: 'maria', password: '12345678', consent: true }, 'password'],
        [{ username: 'maria', password: 'maria2026xx', consent: true }, 'password'],
        [{ username: 'maria', password: PASSWORD, consent: false }, 'consent']
    ];
    for (const [body, field] of cases) {
        const res = await c.post('/api/auth/register', body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.equal(res.body.field, field, JSON.stringify(body));
    }
    assert.equal(dbLayer.countUsers(), 0);
});

test('Cadastro cria conta, sessão segura, códigos de recuperação e dados de exemplo', async () => {
    const c = client();
    const res = await c.register('Ana.Silva');
    assert.equal(res.status, 201);
    assert.equal(res.body.user.username, 'ana.silva', 'usuário normalizado em minúsculas');
    assert.equal(res.body.recoveryCodes.length, 8);
    assert.ok(res.body.recoveryCodes.every((code) => /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code)));

    const cookie = [].concat(res.headers['set-cookie'])[0];
    assert.match(cookie, /^sp_session=[A-Za-z0-9_-]{43};/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    assert.match(cookie, /Path=\//);

    const state = await c.get('/api/state');
    assert.equal(state.status, 200);
    assert.ok(state.body.tasks.length >= 6, 'conta nova começa com a demonstração');
    assert.equal(res.body.user.consentVersion, require('../src/domain/validation.js').PRIVACY_POLICY_VERSION);
    assert.ok(res.body.user.consentAt);
});

test('Senha nunca é guardada em texto; token de sessão também não', async () => {
    const db = new DatabaseSync(process.env.SMARTPLANNER_DB_PATH, { readOnly: true });
    const user = db.prepare("SELECT * FROM users WHERE username = 'ana.silva'").get();
    const sessions = db.prepare('SELECT token_hash FROM sessions WHERE user_id = ?').all(user.id);
    db.close();
    assert.match(user.password_hash, /^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    assert.ok(!user.password_hash.includes(PASSWORD));
    assert.ok(!fs.readFileSync(process.env.SMARTPLANNER_DB_PATH).includes(Buffer.from(PASSWORD)));
    assert.ok(sessions.every((s) => /^[0-9a-f]{64}$/.test(s.token_hash)));
});

test('Nome de usuário duplicado (sem diferenciar maiúsculas) é recusado', async () => {
    const res = await client().register('ANA.SILVA');
    assert.equal(res.status, 409);
    assert.equal(res.body.field, 'username');
});

test('Login: senha errada e usuário inexistente recebem a MESMA mensagem', async () => {
    const wrong = await client().login('ana.silva', 'SenhaErrada#1');
    const unknown = await client().login('ninguem', 'SenhaErrada#1');
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.error, unknown.body.error);
    const ok = await client().login('ANA.SILVA', PASSWORD);
    assert.equal(ok.status, 200, 'login não diferencia maiúsculas no usuário');
});

test('Bloqueio temporário após 5 tentativas erradas (inclusive com a senha certa depois)', async () => {
    const c = client();
    await c.register('bloqueio.teste');
    for (let i = 0; i < 4; i++) assert.equal((await c.login('bloqueio.teste', 'Errada#123')).status, 401);
    const fifth = await c.login('bloqueio.teste', 'Errada#123');
    assert.equal(fifth.status, 429);
    assert.ok(fifth.body.retryAfterSeconds > 0);
    assert.equal((await c.login('bloqueio.teste', PASSWORD)).status, 429, 'bloqueado mesmo com a senha correta');

    // Usuário inexistente também é "bloqueado" (não revela quais contas existem)
    for (let i = 0; i < 4; i++) await c.login('fantasma', 'Errada#123');
    assert.equal((await c.login('fantasma', 'Errada#123')).status, 429);
});

test('Isolamento: cada conta vê apenas os próprios dados (mesmo com IDs iguais)', async () => {
    const a = client();
    const b = client();
    await a.register('usuario.a');
    await b.register('usuario.b');

    const sa = (await a.get('/api/state')).body;
    const sb = (await b.get('/api/state')).body;
    assert.ok(sa.tasks.some((t) => t.id === 'task_demo_1') && sb.tasks.some((t) => t.id === 'task_demo_1'));

    const secretTasks = sa.tasks.map((t) => (t.id === 'task_demo_1' ? { ...t, title: 'Segredo do usuário A' } : t));
    assert.equal((await a.put('/api/state', { tasks: secretTasks, baseRevision: sa.revision })).status, 200);

    const sb2 = (await b.get('/api/state')).body;
    assert.ok(!sb2.tasks.some((t) => t.title === 'Segredo do usuário A'), 'B viu dado de A');
    assert.equal(sb2.revision, sb.revision, 'revisão de B não pode mudar por gravação de A');

    // B apagar tudo não afeta A
    await b.put('/api/state', { tasks: [], baseRevision: sb2.revision });
    assert.ok((await a.get('/api/state')).body.tasks.some((t) => t.title === 'Segredo do usuário A'));
});

test('Conta sem exemplos começa vazia', async () => {
    const c = client();
    await c.register('sem.exemplos', PASSWORD, { withDemo: false });
    const s = (await c.get('/api/state')).body;
    assert.equal(s.tasks.length, 0);
    assert.equal(s.xpLedger.length, 0);
});

test('Logout encerra a sessão no servidor', async () => {
    const c = client();
    await c.login('usuario.a');
    const token = c.jar.get('sp_session');
    assert.equal((await c.post('/api/auth/logout', {})).status, 200);
    assert.equal(c.jar.has('sp_session'), false);
    // Reutilizar o token antigo não funciona
    const replay = createClient(port);
    replay.jar.set('sp_session', token);
    assert.equal((await replay.get('/api/state')).status, 401);
});

test('Troca de senha: exige a atual e encerra as outras sessões', async () => {
    const pc = client();
    const phone = client();
    await pc.login('usuario.a');
    await phone.login('usuario.a');

    const bad = await pc.post('/api/auth/change-password', { currentPassword: 'Errada#123', newPassword: 'NovaSenha#2027' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.field, 'currentPassword');

    const ok = await pc.post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'NovaSenha#2027' });
    assert.equal(ok.status, 200);
    assert.equal((await pc.get('/api/state')).status, 200, 'sessão atual continua válida');
    assert.equal((await phone.get('/api/state')).status, 401, 'outras sessões foram encerradas');
    assert.equal((await client().login('usuario.a', PASSWORD)).status, 401, 'senha antiga não funciona');
    assert.equal((await client().login('usuario.a', 'NovaSenha#2027')).status, 200);
});

test('Recuperação de senha: código de uso único, encerra sessões e faz login', async () => {
    const c = client();
    const reg = await c.register('recupera.teste');
    const code = reg.body.recoveryCodes[0];
    const other = client();
    await other.login('recupera.teste');

    const wrong = await client().post('/api/auth/recover', { username: 'recupera.teste', recoveryCode: 'AAAA-BBBB-CCCC', newPassword: 'Recuperada#2026' });
    assert.equal(wrong.status, 400);

    const fresh = client();
    const ok = await fresh.post('/api/auth/recover', { username: 'recupera.teste', recoveryCode: code.toLowerCase().replace(/-/g, ' '), newPassword: 'Recuperada#2026' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.user.recoveryCodesLeft, 7);
    assert.equal((await fresh.get('/api/state')).status, 200, 'já entra logado');
    assert.equal((await other.get('/api/state')).status, 401, 'sessões antigas encerradas');

    const reuse = await client().post('/api/auth/recover', { username: 'recupera.teste', recoveryCode: code, newPassword: 'OutraSenha#2026' });
    assert.equal(reuse.status, 400, 'código não pode ser reutilizado');
});

test('Gerar novos códigos de recuperação exige a senha', async () => {
    const c = client();
    await c.login('recupera.teste', 'Recuperada#2026');
    assert.equal((await c.post('/api/auth/recovery-codes', { password: 'errada' })).status, 400);
    const ok = await c.post('/api/auth/recovery-codes', { password: 'Recuperada#2026' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.recoveryCodes.length, 8);
    assert.equal((await c.get('/api/account')).body.user.recoveryCodesLeft, 8);
});

test('Sessão expirada por inatividade é recusada', async () => {
    const c = client();
    await c.login('usuario.b');
    const tokenHash = Auth.hashToken(c.jar.get('sp_session'));
    const db = dbLayer.getDb();
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(new Date(Date.now() - Auth.SESSION_IDLE_MS - 1000).toISOString(), tokenHash);
    assert.equal((await c.get('/api/state')).status, 401);
});

test('LGPD: excluir conta exige senha e elimina todos os dados, sem resíduo no arquivo', async () => {
    const c = client();
    await c.register('apagar.conta');
    const s = (await c.get('/api/state')).body;
    const secret = 'Consulta dermatologista CPF 987.654.321-00';
    await c.put('/api/state', { tasks: [...s.tasks, { id: 'task_secreta', title: secret, deadline: s.tasks[0].deadline, subtasks: [] }], baseRevision: s.revision });

    assert.equal((await c.del('/api/account', { password: 'errada' })).status, 400);
    const res = await c.del('/api/account', { password: PASSWORD });
    assert.equal(res.status, 200);
    assert.equal(res.body.deleted, true);
    assert.equal(c.jar.has('sp_session'), false);
    assert.equal((await client().login('apagar.conta')).status, 401);
    assert.equal(dbLayer.findUserByUsername('apagar.conta'), null);

    for (const file of [dbLayer.DB_PATH, dbLayer.DB_PATH + '-wal']) {
        if (fs.existsSync(file)) {
            assert.ok(!fs.readFileSync(file).includes(Buffer.from('dermatologista')), `resíduo em ${path.basename(file)}`);
        }
    }
});

test('Login vindo de outro site é recusado (CSRF)', async () => {
    const evil = createClient(port, { origin: 'https://site-malicioso.example' });
    assert.equal((await evil.login('usuario.b')).status, 403);
    assert.equal((await evil.register('invasor')).status, 403);
});
