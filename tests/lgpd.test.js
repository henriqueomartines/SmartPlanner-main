/**
 * @fileoverview Testes de conformidade com a LGPD (Lei nº 13.709/2018):
 * eliminação de dados (Art. 18, VI), medidas de segurança do servidor (Art. 46),
 * ausência de terceiros (Art. 33) e CSP estrita.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const TEST_DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'smartplanner-lgpd-'));
process.env.SMARTPLANNER_DB_PATH = path.join(TEST_DB_DIR, 'lgpd.db');

const dbLayer = require('../server/db.js');
const { server } = require('../server/server.js');
const { createClient } = require('./helpers/http-client.js');

let port;

test.before(async () => {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = server.address().port;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    dbLayer.closeDb();
    fs.rmSync(TEST_DB_DIR, { recursive: true, force: true });
});

test('Art. 18, VI: deleteUser elimina dados pessoais sem resíduos no arquivo nem no WAL', () => {
    const { user } = dbLayer.createUser({ username: 'titular', passwordHash: 'scrypt$x', recoveryHashes: [] });
    const state = dbLayer.getAllState(user.id);
    const secret = 'Consulta psiquiatra Dr. Fulano';
    dbLayer.saveAllState(user.id, {
        tasks: [...state.tasks, { id: 'pessoal_1', title: secret, deadline: '2026-12-01', subtasks: [{ id: 's1', title: 'segredo' }] }]
    });
    assert.ok(dbLayer.getAllState(user.id).tasks.some((t) => t.title === secret));

    dbLayer.deleteUser(user.id);
    assert.equal(dbLayer.getUserById(user.id), null);
    assert.equal(dbLayer.getAllState(user.id).tasks.length, 0);

    const db = dbLayer.getDb();
    assert.equal(db.prepare('PRAGMA secure_delete').get().secure_delete, 1);
    for (const file of [dbLayer.DB_PATH, dbLayer.DB_PATH + '-wal']) {
        if (fs.existsSync(file)) {
            assert.ok(!fs.readFileSync(file).includes(Buffer.from('psiquiatra')), `resíduo encontrado em ${path.basename(file)}`);
        }
    }
});

test('Art. 46: o banco de dados e o código do servidor nunca são servidos como arquivo estático', async () => {
    const c = createClient(port);
    for (const p of ['/smartplanner.db', '/smartplanner.db-wal', '/server/db.js', '/server/auth.js', '/database/schema.sql',
        '/package.json', '/tests/lgpd.test.js', '/src/../smartplanner.db', '/%2e%2e/smartplanner.db', '/src/..%2fsmartplanner.db']) {
        const res = await c.get(p);
        assert.equal(res.status, 404, `${p} deveria retornar 404, retornou ${res.status}`);
    }
    assert.equal((await c.get('/')).status, 200);
    assert.equal((await c.get('/privacidade.html')).status, 200);
    assert.equal((await c.get('/vendor/chartjs/chart.umd.min.js')).status, 200);
});

test('Art. 46: cabeçalhos de segurança, sem CORS aberto e API sem cache', async () => {
    const c = createClient(port);
    const page = await c.get('/');
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.equal(page.headers['referrer-policy'], 'no-referrer');
    assert.equal(page.headers['access-control-allow-origin'], undefined);

    const api = await c.get('/api/auth/status');
    assert.equal(api.status, 200);
    assert.equal(api.headers['cache-control'], 'no-store');
    assert.equal(api.headers['access-control-allow-origin'], undefined);
});

test('Art. 46: outros sites não conseguem alterar nem apagar a agenda (CSRF / DNS rebinding)', async () => {
    const owner = createClient(port);
    await owner.register('dono.agenda');
    const evil = createClient(port, { origin: 'https://site-malicioso.example' });
    evil.jar.set('sp_session', owner.jar.get('sp_session')); // mesmo com o cookie (o navegador não o enviaria: SameSite=Strict)

    assert.equal((await evil.put('/api/state', { tasks: [] })).status, 403);
    assert.equal((await evil.del('/api/account', { password: 'Estudo#2026!' })).status, 403);
    const rebinding = await owner.get('/api/state', { headers: { Host: 'site-malicioso.example' } });
    assert.equal(rebinding.status, 421);
    assert.ok((await owner.get('/api/state')).body.tasks.length > 0, 'os dados não podem ter sido apagados');

    const own = await owner.del('/api/account', { password: 'Estudo#2026!' });
    assert.equal(own.status, 200);
    assert.equal(own.body.deleted, true);
});

test('Art. 33 / RNF-03: nenhum recurso de terceiros (CDN, Google Fonts) é carregado pelo front-end', () => {
    const root = path.join(__dirname, '..');
    const files = ['index.html', 'privacidade.html', 'src/styles/main.css', 'src/styles/accessibility.css',
        'src/styles/dark.css', 'src/styles/policy.css', 'vendor/tailwind/app.css', 'manifest.webmanifest', 'sw.js'];
    const externalRef = /(?:src|href)\s*=\s*["']https?:\/\/|@import\s+url\(\s*["']?https?:\/\/|url\(\s*["']?https?:\/\//i;
    for (const f of files) {
        const content = fs.readFileSync(path.join(root, f), 'utf-8');
        assert.ok(!externalRef.test(content), `${f} referencia um recurso externo`);
    }
});

test('CSP estrita: nenhum handler, script ou estilo inline nos HTMLs', () => {
    const root = path.join(__dirname, '..');
    for (const f of ['index.html', 'privacidade.html']) {
        const html = fs.readFileSync(path.join(root, f), 'utf-8');
        assert.ok(!/\son[a-z]+\s*=/i.test(html), `${f} tem atributo on*= (handler inline)`);
        assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), `${f} tem <script> inline`);
        assert.ok(!/<style[\s>]/i.test(html), `${f} tem <style> inline`);
        assert.ok(!/\sstyle\s*=/i.test(html), `${f} tem atributo style=`);
    }
});

test('Erros internos não vazam detalhes ao cliente', async () => {
    const res = await createClient(port).request('POST', '/api/auth/login', { raw: '{json quebrado' });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: 'JSON inválido' });
});
