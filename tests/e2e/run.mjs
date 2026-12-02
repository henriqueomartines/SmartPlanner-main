/**
 * Testes ponta a ponta (E2E) no navegador real — `npm run test:e2e`.
 *
 * Sobe o servidor com um banco temporário, abre o Chrome/Edge headless via DevTools Protocol
 * e exercita os fluxos do usuário (contas, agenda, sincronização, LGPD, acessibilidade, PWA),
 * verificando também erros de console, violações de CSP e requisições externas.
 *
 * Sem dependências: usa apenas Node.js (fetch e WebSocket nativos).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import net from 'node:net';

const ROOT = resolve(import.meta.dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const USER = 'estudante.e2e';
const PASSWORD = 'Agenda#Segura2026';

// ---------------------------------------------------------------------------
// Infraestrutura
// ---------------------------------------------------------------------------
function findChrome() {
    return [
        process.env.CHROME_PATH,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser'
    ].filter(Boolean).find((p) => existsSync(p));
}

function freePort() {
    return new Promise((res, rej) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const { port } = srv.address();
            srv.close(() => res(port));
        });
        srv.on('error', rej);
    });
}

async function waitFor(fn, { timeout = 8000, interval = 100, label = 'condição' } = {}) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        try {
            const v = await fn();
            if (v) return v;
        } catch { /* tenta de novo */ }
        await sleep(interval);
    }
    throw new Error(`Tempo esgotado aguardando ${label}`);
}

class Page {
    constructor(wsUrl, name) {
        this.name = name;
        this.ws = new WebSocket(wsUrl);
        this.id = 0;
        this.pending = new Map();
        this.console = [];
        this.external = [];
        this.handlers = [];
    }

    async open(origin) {
        await new Promise((r, j) => {
            this.ws.addEventListener('open', r, { once: true });
            this.ws.addEventListener('error', j, { once: true });
        });
        this.ws.addEventListener('message', (ev) => {
            const msg = JSON.parse(ev.data);
            if (msg.id && this.pending.has(msg.id)) {
                const { resolve: res, reject } = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                if (msg.error) reject(new Error(msg.error.message));
                else res(msg.result);
                return;
            }
            if (msg.method === 'Runtime.exceptionThrown') {
                this.console.push(`EXCEÇÃO: ${msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text}`);
            }
            if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
                this.console.push(`${msg.params.type}: ${msg.params.args.map((a) => a.value ?? a.description).join(' ')}`);
            }
            if (msg.method === 'Log.entryAdded' && ['error', 'warning'].includes(msg.params.entry.level)) {
                this.console.push(`log ${msg.params.entry.level}: ${msg.params.entry.text} ${msg.params.entry.url || ''}`);
            }
            if (msg.method === 'Network.requestWillBeSent') {
                const u = msg.params.request.url;
                if (origin && !u.startsWith(origin) && !/^(data|blob|file|chrome-extension):/.test(u)) this.external.push(u);
            }
            for (const h of this.handlers) h(msg);
        });
        await this.send('Page.enable');
        await this.send('Runtime.enable');
        await this.send('Log.enable');
        await this.send('Network.enable');
    }

    send(method, params = {}) {
        const id = ++this.id;
        this.ws.send(JSON.stringify({ id, method, params }));
        return new Promise((res, reject) => this.pending.set(id, { resolve: res, reject }));
    }

    async eval(expression) {
        const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(`[${this.name}] ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
        return r.result.value;
    }

    /** Aguarda o app ficar pronto: 'true' (agenda carregada) ou 'auth' (tela de entrada). */
    waitReady(expected = null) {
        return waitFor(async () => {
            const v = await this.eval("document.documentElement.getAttribute('data-app-ready')");
            return expected ? v === expected : (v === 'true' || v === 'auth');
        }, { timeout: 12000, label: `app pronto (${expected || 'qualquer'})` });
    }

    async navigate(url, fire) {
        const loaded = new Promise((res) => {
            const h = (msg) => {
                if (msg.method === 'Page.loadEventFired') {
                    this.handlers = this.handlers.filter((x) => x !== h);
                    res();
                }
            };
            this.handlers.push(h);
        });
        await fire();
        await loaded;
    }

    async goto(url, expected) {
        await this.navigate(url, () => this.send('Page.navigate', { url }));
        await this.waitReady(expected);
    }

    async reload(expected) {
        await this.eval("document.documentElement.removeAttribute('data-app-ready')").catch(() => {});
        await this.navigate(null, () => this.send('Page.reload', { ignoreCache: true }));
        await this.waitReady(expected);
    }

    click(selector) {
        return this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) throw new Error('não encontrado: ' + ${JSON.stringify(selector)}); el.click(); return true; })()`);
    }

    async type(selector, text, { clear = true } = {}) {
        await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); ${clear ? "el.value = '';" : ''} })()`);
        await this.send('Input.insertText', { text });
    }

    async key(key, code, keyCode, modifiers = 0) {
        await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers });
        await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
    }

    /** fetch feito de dentro da página (usa o cookie de sessão HttpOnly do navegador). */
    fetchJson(path, options = {}) {
        return this.eval(`fetch(${JSON.stringify(path)}, ${JSON.stringify({ credentials: 'same-origin', ...options })}).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }))`);
    }
}

// ---------------------------------------------------------------------------
// Execução
// ---------------------------------------------------------------------------
const results = [];
async function step(name, fn) {
    const t0 = Date.now();
    try {
        await fn();
        results.push({ name, ok: true, ms: Date.now() - t0 });
        console.log(`  ✔ ${name}`);
    } catch (err) {
        results.push({ name, ok: false, ms: Date.now() - t0, error: err.message });
        console.log(`  ✖ ${name}\n      ${err.message}`);
    }
}

function assert(cond, message) {
    if (!cond) throw new Error(message);
}

/** Respostas HTTP de erro esperadas nos fluxos de conta (o Chrome as registra no console). */
const EXPECTED_HTTP_ERRORS = /status of (400|401|409|429)|ERR_CONNECTION_REFUSED|net::ERR_FAILED/i;

async function main() {
    const chromePath = findChrome();
    if (!chromePath) {
        console.log('Chrome/Edge não encontrado — testes E2E ignorados (defina CHROME_PATH).');
        process.exit(0);
    }

    const work = mkdtempSync(join(tmpdir(), 'smartplanner-e2e-'));
    const downloads = join(work, 'downloads');
    const port = await freePort();
    const cdpPort = await freePort();
    const origin = `http://localhost:${port}`;

    const startServer = () => spawn(process.execPath, [join(ROOT, 'server', 'server.js')], {
        env: { ...process.env, PORT: String(port), SMARTPLANNER_DB_PATH: join(work, 'e2e.db') },
        stdio: 'ignore'
    });
    let server = startServer();
    const stopServer = async () => {
        server.kill();
        await waitFor(async () => {
            try { await fetch(`${origin}/api/health`); return false; } catch { return true; }
        }, { label: 'servidor parar' });
    };
    const restartServer = async () => {
        server = startServer();
        await waitFor(async () => (await fetch(`${origin}/api/health`)).ok, { timeout: 15000, label: 'servidor voltar' });
    };
    const chrome = spawn(chromePath, [
        '--headless=new', `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${join(work, 'profile')}`,
        '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-timer-throttling',
        'about:blank'
    ], { stdio: 'ignore' });

    const cleanup = () => {
        try { chrome.kill(); } catch { /* já encerrado */ }
        try { server.kill(); } catch { /* já encerrado */ }
    };
    process.on('exit', cleanup);

    const newPage = async (name, browserContextId) => {
        const created = await page.send('Target.createTarget', { url: 'about:blank', ...(browserContextId ? { browserContextId } : {}) });
        const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
        const target = list.find((t) => t.id === created.targetId);
        const p = new Page(target.webSocketDebuggerUrl, name);
        p.targetId = created.targetId;
        await p.open(origin);
        return p;
    };

    let page;
    try {
        await waitFor(async () => (await fetch(`${origin}/api/health`)).ok, { timeout: 15000, label: 'servidor' });
        const targets = await waitFor(async () => {
            const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
            return list.find((t) => t.type === 'page') ? list : null;
        }, { timeout: 15000, label: 'Chrome' });

        page = new Page(targets.find((t) => t.type === 'page').webSocketDebuggerUrl, 'aba A');
        await page.open(origin);
        await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
        await page.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }).catch(() =>
            page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads }));

        console.log(`\nSmartPlanner E2E — ${origin}\n`);

        const xp = () => page.eval('SmartPlanner.UI.state.profile.totalXp');
        const tasks = () => page.eval('SmartPlanner.UI.state.tasks.map(t => ({...t}))');
        const toastText = () => page.eval("document.getElementById('activeSmartToast')?.textContent.replace(/\\s+/g,' ').trim() || ''");
        const authVisible = () => page.eval("!document.getElementById('authScreen').classList.contains('hidden')");
        const authError = () => page.eval("document.getElementById('authError').textContent.trim()");
        const quickAdd = async (p, text) => {
            await p.type('#naturalInput', text);
            await p.eval("document.querySelector('[data-submit=\"submitQuickTask\"]').requestSubmit()");
        };
        const serverTasks = async () => (await page.fetchJson('/api/state')).body.tasks;
        let recoveryCode = null;

        // ===================================================================
        // CONTAS
        // ===================================================================
        await step('Sem login: tela de entrada aparece e a API de dados recusa acesso (401)', async () => {
            await page.goto(`${origin}/`, 'auth');
            assert(await authVisible(), 'tela de entrada não apareceu');
            assert(await page.eval("document.getElementById('authTab-register').getAttribute('aria-selected') === 'true'"), 'sem contas, deveria abrir em "Criar conta"');
            assert((await page.fetchJson('/api/state')).status === 401, 'API de dados acessível sem login');
            assert(await page.eval('SmartPlanner.UI.state.tasks.length === 0'), 'dados carregados sem login');
            await waitFor(() => page.eval("document.getElementById('authScreen').contains(document.activeElement)"), { timeout: 2000, label: 'foco na tela de entrada' });
        });

        await step('Cadastro valida usuário, senha, confirmação e consentimento', async () => {
            await page.type('#registerUsername', 'ab');
            await page.eval("document.getElementById('authPanel-register').requestSubmit()");
            assert((await authError()).includes('3 e 32'), `erro de usuário: ${await authError()}`);
            assert(await page.eval("document.getElementById('registerUsername').getAttribute('aria-invalid') === 'true'"), 'campo inválido não marcado');

            await page.type('#registerUsername', USER);
            await page.type('#registerPassword', PASSWORD);
            await page.type('#registerPassword2', 'outra-senha');
            await page.eval("document.getElementById('authPanel-register').requestSubmit()");
            assert((await authError()).includes('não conferem'), `erro de confirmação: ${await authError()}`);

            await page.type('#registerPassword2', PASSWORD);
            assert(await page.eval("[...document.querySelectorAll('#registerPasswordRules .pw-rule-ok')].length === 3"), 'regras de senha não marcadas como atendidas');
            await page.eval("document.getElementById('authPanel-register').requestSubmit()");
            assert((await authError()).includes('Política de Privacidade'), `consentimento não exigido: ${await authError()}`);
        });

        await step('Criar conta: códigos de recuperação exibidos uma vez e agenda carregada', async () => {
            await page.click('#registerConsent');
            await page.eval("document.getElementById('authPanel-register').requestSubmit()");
            await waitFor(() => page.eval("!document.getElementById('recoveryModal').classList.contains('hidden')"), { label: 'códigos de recuperação' });
            const codes = await page.eval("[...document.querySelectorAll('#recoveryCodesList li')].map(li => li.textContent.trim())");
            assert(codes.length === 8 && codes.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)), `códigos: ${codes}`);
            recoveryCode = codes[0];
            assert(await page.eval("document.getElementById('recoveryContinueBtn').disabled"), '"Continuar" deveria exigir a confirmação');
            await page.click('#recoverySavedCheck');
            await page.eval("document.documentElement.removeAttribute('data-app-ready')");
            await page.click('#recoveryContinueBtn');
            await page.waitReady('true');
            assert(!(await authVisible()), 'tela de entrada continua aberta');
            assert((await tasks()).length >= 6, 'conta nova sem os exemplos');
            assert(await page.eval(`document.getElementById('accountBtnName').textContent === '${USER}'`), 'botão da conta sem o usuário');
            assert(await page.eval("document.getElementById('consentModal').classList.contains('hidden')"), 'consentimento já foi dado no cadastro');
        });

        await step('LGPD: nenhum dado pessoal fica gravado no navegador (modo conta)', async () => {
            await quickAdd(page, 'Consulta médica sigilosa');
            await sleep(600);
            const keys = await page.eval('Object.keys(localStorage)');
            const personal = keys.filter((k) => /smartplanner_v2_|lgpd_consent/.test(k));
            assert(personal.length === 0, `chaves com dados pessoais no navegador: ${personal.join(', ')}`);
            const dump = await page.eval('JSON.stringify(localStorage) + JSON.stringify(sessionStorage)');
            assert(!dump.includes('sigilosa'), 'título da atividade encontrado no armazenamento do navegador');
            assert((await serverTasks()).some((t) => t.title === 'Consulta médica sigilosa'), 'atividade não chegou ao servidor');
        });

        await step('Sair e entrar novamente mostra a mesma agenda; senha errada é recusada', async () => {
            const before = (await tasks()).length;
            await page.click('#accountBtn');
            await page.eval("document.documentElement.removeAttribute('data-app-ready')");
            await page.click('[data-action="logout"]');
            await page.waitReady('auth');
            assert(await page.eval("document.getElementById('authTab-login').getAttribute('aria-selected') === 'true'"), 'deveria abrir em "Entrar"');
            assert((await page.fetchJson('/api/state')).status === 401, 'sessão continuou válida após sair');

            await page.type('#loginUsername', USER);
            await page.type('#loginPassword', 'SenhaErrada#99');
            await page.eval("document.getElementById('authPanel-login').requestSubmit()");
            await waitFor(async () => (await authError()).includes('incorretos'), { label: 'erro de senha' });

            await page.type('#loginPassword', PASSWORD);
            await page.eval("document.documentElement.removeAttribute('data-app-ready')");
            await page.eval("document.getElementById('authPanel-login').requestSubmit()");
            await page.waitReady('true');
            assert((await tasks()).length === before, `agenda diferente após login (${before} → ${(await tasks()).length})`);
        });

        await step('Sessão expirada no meio do uso: novo login salva as alterações pendentes', async () => {
            // Encerra a sessão no servidor sem a interface saber (como uma expiração)
            await page.fetchJson('/api/auth/logout', { method: 'POST' });
            await quickAdd(page, 'Criada com a sessão expirada');
            await waitFor(authVisible, { timeout: 6000, label: 'pedido de novo login' });
            assert(await page.eval(`document.getElementById('loginUsername').value === '${USER}'`), 'usuário não veio preenchido');
            assert(await page.eval("document.getElementById('authTab-register').classList.contains('hidden')"), 'no novo login não deveria oferecer criar conta');
            await page.type('#loginPassword', PASSWORD);
            await page.eval("document.getElementById('authPanel-login').requestSubmit()");
            await waitFor(async () => !(await authVisible()), { label: 'tela fechar' });
            await waitFor(async () => (await serverTasks()).some((t) => t.title === 'Criada com a sessão expirada'), { label: 'alteração pendente salva' });
            assert((await tasks()).some((t) => t.title === 'Criada com a sessão expirada'), 'alteração perdida na interface');
        });

        await step('Recuperação de senha com código de uso único', async () => {
            await page.click('#accountBtn');
            await page.eval("document.documentElement.removeAttribute('data-app-ready')");
            await page.click('[data-action="logout"]');
            await page.waitReady('auth');
            await page.click('#authTab-recover');
            await page.type('#recoverUsername', USER);
            await page.type('#recoverCode', recoveryCode.toLowerCase());
            await page.type('#recoverPassword', 'NovaSenha#Recuperada1');
            await page.type('#recoverPassword2', 'NovaSenha#Recuperada1');
            await page.eval("document.documentElement.removeAttribute('data-app-ready')");
            await page.eval("document.getElementById('authPanel-recover').requestSubmit()");
            await page.waitReady('true');
            const account = await page.fetchJson('/api/account');
            assert(account.body.user.recoveryCodesLeft === 7, `códigos restantes: ${account.body.user.recoveryCodesLeft}`);
            const reuse = await page.fetchJson('/api/auth/recover', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, recoveryCode, newPassword: 'Outra#Senha2026' }) });
            assert(reuse.status === 400, 'código reutilizado foi aceito');
        });

        await step('Isolamento: outra conta (outro navegador) não vê os dados desta', async () => {
            // Contextos de navegador separados (cookies próprios) só podem ser criados pela conexão do navegador
            const version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
            const browser = new Page(version.webSocketDebuggerUrl, 'navegador');
            await new Promise((r) => browser.ws.addEventListener('open', r, { once: true }));
            browser.ws.addEventListener('message', (ev) => {
                const msg = JSON.parse(ev.data);
                if (msg.id && browser.pending.has(msg.id)) {
                    const { resolve: res, reject } = browser.pending.get(msg.id);
                    browser.pending.delete(msg.id);
                    if (msg.error) reject(new Error(msg.error.message)); else res(msg.result);
                }
            });
            const { browserContextId } = await browser.send('Target.createBrowserContext');
            const created = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId });
            const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
            const other = new Page(list.find((t) => t.id === created.targetId).webSocketDebuggerUrl, 'outra conta');
            await other.open(origin);
            await other.goto(`${origin}/`, 'auth');
            assert(await other.eval("document.getElementById('authTab-login').getAttribute('aria-selected') === 'true'"), 'com contas existentes deveria abrir em "Entrar"');
            await other.click('#authTab-register');
            await other.type('#registerUsername', 'colega.lab');
            await other.type('#registerPassword', 'Colega#Lab2026');
            await other.type('#registerPassword2', 'Colega#Lab2026');
            await other.click('#registerConsent');
            await other.eval("document.getElementById('authPanel-register').requestSubmit()");
            await waitFor(() => other.eval("!document.getElementById('recoveryModal').classList.contains('hidden')"), { label: 'códigos (outra conta)' });
            await other.click('#recoverySavedCheck');
            await other.eval("document.documentElement.removeAttribute('data-app-ready')");
            await other.click('#recoveryContinueBtn');
            await other.waitReady('true');
            const titles = await other.eval('SmartPlanner.UI.state.tasks.map(t => t.title)');
            assert(!titles.some((t) => /sigilosa|sessão expirada/.test(t)), 'outra conta viu dados desta');
            assert(titles.length === 6, `outra conta deveria ter só os 6 exemplos (tem ${titles.length})`);
            const errs = other.console.filter((m) => !EXPECTED_HTTP_ERRORS.test(m));
            assert(errs.length === 0, `erros na outra conta: ${errs.join(' | ')}`);
            other.ws.close();
            await browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
            browser.ws.close();
        });

        // ===================================================================
        // AGENDA
        // ===================================================================
        await step('Captura rápida: "Estudar cálculo 1h30" vira 90 min, sem horário fixo', async () => {
            await quickAdd(page, 'Estudar cálculo 1h30');
            const t = (await tasks()).find((x) => x.title === 'Estudar cálculo 1h30');
            assert(t, 'tarefa não criada');
            assert(t.duration === 90, `duração ${t.duration}`);
            assert(t.startTime === null && t.isFixed === false, 'virou horário fixo');
            assert(/^task_[0-9a-f-]{36}$/.test(t.id), `ID não é UUID: ${t.id}`);
        });

        await step('Captura rápida com horário: "às 18h" é fixa às 18:00 e dura 60 min', async () => {
            await quickAdd(page, 'Reunião do projeto às 18h');
            const t = (await tasks()).find((x) => x.title === 'Reunião do projeto às 18h');
            assert(t && t.duration === 60 && t.startTime === '18:00' && t.isFixed, `tarefa: ${JSON.stringify(t)}`);
        });

        await step('Captura rápida em horário ocupado avisa o conflito e salva como flexível (RN-05)', async () => {
            await quickAdd(page, 'Ligar para o banco às 8h');
            const t = (await tasks()).find((x) => x.title === 'Ligar para o banco às 8h');
            assert(t && t.startTime === null && !t.isFixed, 'deveria ter sido salva sem horário');
            assert((await toastText()).includes('ocupado'), `aviso de conflito ausente: ${await toastText()}`);
        });

        await step('Concluir atividade concede XP; editar depois NÃO altera o XP', async () => {
            const target = (await tasks()).find((x) => x.title === 'Estudar cálculo 1h30');
            const before = await xp();
            await page.eval(`(() => { const el = document.querySelector('[data-change="toggleTaskComplete"][data-id="${target.id}"]'); el.checked = !el.checked; el.dispatchEvent(new Event('change', {bubbles: true})); })()`);
            const afterComplete = await xp();
            assert(afterComplete > before, `XP não aumentou (${before} → ${afterComplete})`);
            await page.eval(`SmartPlanner.UI.actions.run('openEditTaskModal', { getAttribute: () => '${target.id}' })`);
            await page.eval("document.getElementById('taskDuration').value = '720'; document.getElementById('taskUrgency').value = '5'; document.getElementById('taskImportance').value = '5';");
            await page.eval("document.getElementById('taskModalForm').requestSubmit()");
            assert((await tasks()).find((x) => x.id === target.id).duration === 720, 'edição não salva');
            assert(await xp() === afterComplete, 'XP mudou após editar a tarefa concluída');
        });

        await step('Desfazer (Ctrl+Z) restaura a tarefa excluída', async () => {
            const target = (await tasks()).find((x) => x.title === 'Reunião do projeto às 18h');
            await page.eval(`SmartPlanner.UI.actions.run('deleteTask', { getAttribute: () => '${target.id}' })`);
            assert(!(await tasks()).some((x) => x.id === target.id), 'não excluiu');
            await page.eval('document.activeElement && document.activeElement.blur()');
            await page.key('z', 'KeyZ', 90, 2);
            assert((await tasks()).some((x) => x.id === target.id), 'Ctrl+Z não restaurou');
        });

        await step('Linha da atividade é acessível por teclado (Enter expande)', async () => {
            await page.eval("document.querySelector('[data-action=\"toggleTaskExpand\"]').focus()");
            const id = await page.eval("document.activeElement.getAttribute('data-id')");
            await page.key('Enter', 'Enter', 13);
            assert(await page.eval(`document.querySelector('[data-action="toggleTaskExpand"][data-id="${id}"]').getAttribute('aria-expanded') === 'true'`), 'não expandiu');
        });

        await step('Importação de JSON malicioso não executa código e saneia IDs', async () => {
            const payload = JSON.stringify({ tasks: [
                { id: "x');window.__pwned=1;('", title: '<img src=x onerror="window.__pwned=2">', deadline: '2026-12-01', startTime: '"><script>window.__pwned=3</script>' },
                { id: 'task_ok_import', title: 'Importada OK', subtasks: [{ id: "s');window.__pwned=4;('", title: 'sub' }] }
            ] });
            await page.eval(`(() => {
                const input = document.getElementById('importJsonInput');
                const dt = new DataTransfer();
                dt.items.add(new File([${JSON.stringify(payload)}], 'ataque.json', { type: 'application/json' }));
                input.files = dt.files;
                input.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await waitFor(() => page.eval("!document.getElementById('confirmDialog').classList.contains('hidden')"), { label: 'diálogo de importação' });
            await page.click('#confirmExtra');
            await waitFor(() => page.eval("SmartPlanner.UI.state.tasks.some(t => t.title === 'Importada OK')"), { label: 'importação' });
            await page.eval("SmartPlanner.UI.state.tasks.forEach(t => SmartPlanner.UI.state.ui.expandedTaskIds.add(t.id)); SmartPlanner.UI.store.renderAll()");
            await sleep(300);
            assert(await page.eval('window.__pwned === undefined'), 'código executado');
            const bad = await page.eval("[...document.querySelectorAll('[data-id]')].map(e => e.getAttribute('data-id')).filter(id => !/^[A-Za-z0-9_-]{1,64}$/.test(id))");
            assert(bad.length === 0, `IDs inválidos no DOM: ${bad.join(', ')}`);
            await page.eval("SmartPlanner.UI.state.ui.expandedTaskIds.clear(); SmartPlanner.UI.store.renderAll()");
        });

        await step('Restaurar Demo pede confirmação (cancelar não altera nada)', async () => {
            const before = (await tasks()).length;
            await page.click('[data-action="resetDemo"]');
            await waitFor(() => page.eval("!document.getElementById('confirmDialog').classList.contains('hidden')"), { label: 'confirmação' });
            await page.click('#confirmCancel');
            assert((await tasks()).length === before, 'dados alterados apesar de cancelar');
        });

        await step('Agenda por dia: organizar AMANHÃ não mexe em HOJE', async () => {
            const today = await page.eval('SmartPlanner.UI.utils.todayIso()');
            await page.click('[data-action="switchTab"][data-tab="schedule"]');
            const todayBefore = (await tasks()).filter((t) => t.scheduledDate === today).map((t) => `${t.id}@${t.startTime}`).sort();
            await page.click('[data-action="nextDay"]');
            const tomorrow = await page.eval('SmartPlanner.UI.state.ui.selectedDay');
            await page.eval("SmartPlanner.UI.actions.run('openNewTaskAtSlot', { getAttribute: (k) => ({ 'data-start': '15:00', 'data-duration': '45' })[k] })");
            await page.eval("document.getElementById('taskTitle').value = 'Compromisso de amanhã'");
            await page.eval("document.getElementById('taskModalForm').requestSubmit()");
            const created = (await tasks()).find((t) => t.title === 'Compromisso de amanhã');
            assert(created && created.scheduledDate === tomorrow && created.startTime === '15:00', 'compromisso não ficou em amanhã às 15:00');
            await page.click('[data-action="runAutoSchedule"]');
            const todayAfter = (await tasks()).filter((t) => t.scheduledDate === today).map((t) => `${t.id}@${t.startTime}`).sort();
            assert(JSON.stringify(todayBefore) === JSON.stringify(todayAfter), 'tarefas de hoje foram alteradas');
            await page.click('[data-action="goToday"]');
        });

        await step('Linha do tempo sem sobreposições após organizar hoje', async () => {
            await page.click('[data-action="runAutoSchedule"]');
            const overlaps = await page.eval(`SmartPlanner.Scheduler.buildDayTimeline(SmartPlanner.UI.state.tasks, { ...SmartPlanner.UI.state.settings, date: SmartPlanner.UI.state.ui.selectedDay }).filter(b => b.overlaps).length`);
            assert(overlaps === 0, `${overlaps} sobreposição(ões)`);
        });

        await step('Exportar .ics gera arquivo iCalendar válido', async () => {
            await page.click('[data-action="exportIcs"][data-scope="all"]');
            const file = await waitFor(() => (existsSync(downloads) ? readdirSync(downloads).filter((f) => f.endsWith('.ics'))[0] : null), { label: 'download do .ics' });
            const content = readFileSync(join(downloads, file), 'utf-8');
            assert(content.startsWith('BEGIN:VCALENDAR') && content.includes('SUMMARY:Compromisso de amanhã'), 'conteúdo .ics inválido');
        });

        await step('Cronômetro: sessão < 1 min não concede XP', async () => {
            await page.click('[data-action="switchTab"][data-tab="dashboard"]');
            const pending = (await tasks()).find((t) => !t.completed);
            const before = await xp();
            await page.eval(`SmartPlanner.UI.actions.run('startFocusOnTask', { getAttribute: () => '${pending.id}' })`);
            assert(await page.eval("document.title.startsWith('⏱')"), 'título não indica cronômetro');
            await page.click('[data-action="completeFocusSession"]');
            assert((await toastText()).includes('menos de 1 minuto'), `aviso ausente: ${await toastText()}`);
            assert(await xp() === before, 'XP concedido indevidamente');
        });

        await step('Cronômetro sobrevive a recarregar a página (por conta) e registra minutos inteiros', async () => {
            const pending = (await tasks()).find((t) => !t.completed);
            await page.eval(`SmartPlanner.UI.actions.run('startFocusOnTask', { getAttribute: () => '${pending.id}' })`);
            const key = await page.eval("Object.keys(localStorage).find(k => k.startsWith('smartplanner_focus_timer:user_'))");
            assert(key, 'cronômetro não está separado por conta');
            await page.eval(`(() => { const t = JSON.parse(localStorage.getItem('${key}')); t.endsAt -= 3 * 60 * 1000; localStorage.setItem('${key}', JSON.stringify(t)); })()`);
            await page.reload('true');
            const remaining = await page.eval('SmartPlanner.UI.timer.remaining()');
            const total = await page.eval(`JSON.parse(localStorage.getItem('${key}')).totalSec`);
            assert(remaining <= total - 179 && remaining > 0, `tempo restante incorreto: ${remaining}/${total}`);
            const minutesBefore = (await tasks()).find((t) => t.id === pending.id).actualMinutes;
            await page.click('[data-action="completeFocusSession"]');
            const after = (await tasks()).find((t) => t.id === pending.id);
            assert(after.actualMinutes - minutesBefore === 3, `minutos registrados: ${after.actualMinutes - minutesBefore}`);
        });

        await step('Persistência: servidor e interface têm o mesmo estado', async () => {
            await page.eval('SmartPlanner.Repository.flush()');
            await sleep(800);
            const remote = (await page.fetchJson('/api/state')).body;
            const ui = await tasks();
            assert(remote.tasks.length === ui.length, `servidor ${remote.tasks.length} × interface ${ui.length}`);
            assert(remote.xpLedger.length === (await page.eval('SmartPlanner.UI.state.xpLedger.length')), 'histórico de XP divergente');
            assert(await page.eval("document.getElementById('persistenceBadge').textContent.includes('SQLite')"), 'selo não indica SQLite');
        });

        await step('Sincronização entre abas da mesma conta', async () => {
            const pageB = await newPage('aba B');
            await pageB.goto(`${origin}/`, 'true');
            await quickAdd(page, 'Criada na aba A');
            await waitFor(() => pageB.eval("SmartPlanner.UI.state.tasks.some(t => t.title === 'Criada na aba A')"), { label: 'sincronização na aba B' });
            assert(await pageB.eval("document.getElementById('taskListContainer').textContent.includes('Criada na aba A')"), 'aba B não re-renderizou');
            const errs = pageB.console.filter((m) => !EXPECTED_HTTP_ERRORS.test(m));
            assert(errs.length === 0, `erros na aba B: ${errs.join(' | ')}`);
            pageB.ws.close();
            await page.send('Target.closeTarget', { targetId: pageB.targetId }).catch(() => {});
        });

        await step('Conflito de versões (409): o usuário escolhe e nada se perde em silêncio', async () => {
            await page.eval('SmartPlanner.Repository.flush()');
            await sleep(600);
            // Outro dispositivo grava diretamente no servidor (revisão avança sem esta aba saber)
            const put = await page.eval(`(async () => {
                const s = await (await fetch('/api/state')).json();
                const tasks = [...s.tasks, { id: 'task_outro_dispositivo', title: 'Criada em outro dispositivo', deadline: s.tasks[0].deadline, subtasks: [] }];
                const r = await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tasks, baseRevision: s.revision }) });
                return r.status;
            })()`);
            assert(put === 200, 'gravação simulada falhou');
            await quickAdd(page, 'Alteração local conflitante');
            await waitFor(() => page.eval("!document.getElementById('confirmDialog').classList.contains('hidden') && document.getElementById('confirmTitle').textContent.includes('versões')"), { label: 'diálogo de conflito' });
            await page.click('#confirmExtra');
            await waitFor(() => page.eval("SmartPlanner.UI.state.tasks.some(t => t.id === 'task_outro_dispositivo')"), { label: 'versão do servidor carregada' });
        });

        await step('Offline: alterações feitas com o servidor fora do ar são enviadas quando ele volta', async () => {
            await stopServer();
            await quickAdd(page, 'Criada sem servidor');
            await waitFor(() => page.eval("document.getElementById('persistenceBadge').textContent.includes('Offline')"), { timeout: 12000, label: 'selo offline' });
            assert(await page.eval('SmartPlanner.Repository.hasPendingChanges()'), 'alteração não ficou pendente');
            await restartServer();
            await waitFor(async () => (await serverTasks()).some((t) => t.title === 'Criada sem servidor'), { timeout: 20000, label: 'reenvio automático' });
            await waitFor(() => page.eval("document.getElementById('persistenceBadge').textContent.includes('SQLite')"), { timeout: 5000, label: 'selo sincronizado' });
            assert(!(await page.eval('SmartPlanner.Repository.hasPendingChanges()')), 'pendência não foi limpa');
        });

        // ===================================================================
        // APARÊNCIA, ACESSIBILIDADE, PWA
        // ===================================================================
        await step('Modo Apresentação: demonstra de verdade cada regra e restaura os dados no final', async () => {
            await page.click('[data-action="switchTab"][data-tab="dashboard"]');
            const before = await page.eval(`JSON.stringify({
                ids: SmartPlanner.UI.state.tasks.map(t => t.id + ':' + (t.startTime || '') + ':' + t.subtasks.length).sort(),
                xp: SmartPlanner.UI.state.profile.totalXp,
                a11y: SmartPlannerA11y.getPrefs(),
                dark: document.documentElement.classList.contains('dark-theme')
            })`);
            const total = await page.eval('SmartPlanner.UI.tour.steps.length');
            const idx = () => page.eval('SmartPlanner.UI.tour.currentIndex()');
            const next = async () => {
                const i = await idx();
                await page.click('#tourNextBtn');
                await waitFor(async () => (await idx()) === i + 1 && !(await page.eval('SmartPlanner.UI.tour.isBusy()')), { timeout: 5000, label: `passo ${i + 2}` });
                await sleep(150);
            };
            const demo = () => page.eval(`(() => { const t = SmartPlanner.UI.state.tasks.find(x => x.title.includes('Cálculo') && x.deadline > SmartPlanner.UI.utils.todayIso()); return t ? { ...t } : null; })()`);

            await page.click('#tourStartBtn');
            await waitFor(() => page.eval('SmartPlanner.UI.tour.isActive()'), { timeout: 3000, label: 'apresentação iniciar' });
            assert(await page.eval("!document.getElementById('tourCard').classList.contains('hidden') && document.getElementById('tourCard').getAttribute('role') === 'dialog'"), 'cartão do tour não visível');

            await next(); // visão do dia
            await next(); // captura rápida (digitação)
            await waitFor(() => page.eval("document.getElementById('naturalInput').value.endsWith('90min')"), { timeout: 6000, label: 'digitação da captura rápida' });
            assert((await page.eval("document.getElementById('quickAddPreview').textContent")).includes('Acadêmico'), 'prévia da heurística não mostrou a categoria');
            await next(); // cria a atividade
            let t = await demo();
            assert(t && t.category === 'Acadêmico' && t.duration === 90 && t.urgency === 4.5 && t.importance === 4.5, `atividade de exemplo incorreta: ${JSON.stringify(t)}`);
            await next(); // RN-01
            assert((await page.eval("document.getElementById('tourBody').textContent")).includes('13,60'), 'fórmula do Score não exibida com os valores');
            await next(); // RN-04
            t = await demo();
            assert(t.subtasks.length === 3 && t.subtasks.filter(s => s.done).length === 1, 'subtarefas da demonstração incorretas');
            await next(); // RN-03
            assert(await page.eval("SmartPlanner.UI.state.ui.activeTab === 'matrix'"), 'não abriu a Matriz');
            await next(); // RN-02
            assert(await page.eval("SmartPlanner.UI.state.ui.activeTab === 'schedule'"), 'não abriu os Horários');
            const scheduleText = await page.eval("document.getElementById('tourBody').textContent");
            assert(/ficou em|não coube/.test(scheduleText), `resultado do Organizar não explicado: ${scheduleText}`);
            await next(); // RN-05
            assert(await page.eval("!document.getElementById('modalConflictAlert').classList.contains('hidden') && document.getElementById('modalSaveSubmitBtn').disabled"), 'conflito não demonstrado');
            await next(); // RN-07
            assert(await page.eval("document.getElementById('taskModal').classList.contains('hidden')"), 'formulário do conflito não foi fechado');
            await next(); // ranking
            await next(); // RNF-01
            await next(); // acessibilidade
            assert(await page.eval("document.documentElement.getAttribute('data-cvd') === 'red-green'"), 'modo daltonismo não demonstrado');
            await waitFor(() => page.eval("JSON.stringify(Chart.getChart('categoryChart').data.datasets[0].backgroundColor).includes('#0072B2')"), { timeout: 2000, label: 'gráfico com a paleta para daltonismo' });
            await next(); // modo noturno
            assert(JSON.stringify(await page.eval('SmartPlannerA11y.getPrefs()')) === JSON.stringify(JSON.parse(before).a11y), 'preferências de acessibilidade não restauradas');
            assert(await page.eval("document.documentElement.classList.contains('dark-theme')"), 'modo noturno não demonstrado');
            await next(); // LGPD
            assert(await page.eval("document.documentElement.classList.contains('dark-theme')") === JSON.parse(before).dark, 'tema não restaurado');
            await next(); // resumo
            assert((await idx()) === total - 1, 'não chegou ao último passo');

            await page.click('#tourNextBtn'); // Concluir
            await waitFor(() => page.eval("!document.getElementById('confirmDialog').classList.contains('hidden')"), { timeout: 3000, label: 'pergunta de restauração' });
            await page.click('#confirmOk');
            await sleep(200);
            const after = await page.eval(`JSON.stringify({
                ids: SmartPlanner.UI.state.tasks.map(t => t.id + ':' + (t.startTime || '') + ':' + t.subtasks.length).sort(),
                xp: SmartPlanner.UI.state.profile.totalXp,
                a11y: SmartPlannerA11y.getPrefs(),
                dark: document.documentElement.classList.contains('dark-theme')
            })`);
            assert(after === before, `dados não restaurados:\n antes ${before}\n depois ${after}`);
            assert(!(await page.eval('SmartPlanner.UI.tour.isActive()')), 'tour continua ativo');

            // Atalho P inicia; Esc antes de qualquer alteração encerra sem perguntar nada
            await page.eval('document.activeElement && document.activeElement.blur()');
            await page.key('p', 'KeyP', 80);
            await waitFor(() => page.eval('SmartPlanner.UI.tour.isActive()'), { timeout: 3000, label: 'apresentação reiniciar' });
            await page.key('Escape', 'Escape', 27);
            await waitFor(async () => !(await page.eval('SmartPlanner.UI.tour.isActive()')), { timeout: 3000, label: 'Esc encerrar' });
            assert(await page.eval("document.getElementById('confirmDialog').classList.contains('hidden')"), 'perguntou restauração sem alterações');
        });

        await step('Tema escuro, alto contraste e daltonismo sem erros', async () => {
            await page.click('[data-action="toggleDarkMode"]');
            assert(await page.eval("document.documentElement.classList.contains('dark-theme')"), 'tema escuro não aplicado');
            await page.eval("SmartPlannerA11y.toggle('highContrast'); SmartPlannerA11y.setColorVision('red-green')");
            await page.click('[data-action="switchTab"][data-tab="analytics"]');
            await sleep(300);
            await page.eval('SmartPlannerA11y.resetAll()');
            await page.click('[data-action="toggleDarkMode"]');
            await page.click('[data-action="switchTab"][data-tab="dashboard"]');
        });

        await step('Acessibilidade: todo controle visível tem nome acessível (inclusive "Minha conta")', async () => {
            await page.click('#accountBtn');
            const check = () => page.eval(`[...document.querySelectorAll('input:not([type=hidden]), select, textarea, button')]
                .filter(el => el.offsetParent !== null)
                .filter(el => el.tagName === 'BUTTON'
                    ? !(el.textContent.trim() || el.getAttribute('aria-label') || el.title)
                    : !((el.labels && el.labels.length) || el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')))
                .map(el => el.id || el.outerHTML.slice(0, 80))`);
            let unlabeled = await check();
            assert(unlabeled.length === 0, `sem nome (Minha conta): ${unlabeled.join(' | ')}`);
            await page.click('[data-action="closeAccountModal"]');
            unlabeled = await check();
            assert(unlabeled.length === 0, `sem nome: ${unlabeled.join(' | ')}`);
            const inlineHandlers = await page.eval("[...document.querySelectorAll('*')].filter(el => [...el.attributes].some(a => /^on/i.test(a.name))).length");
            assert(inlineHandlers === 0, `${inlineHandlers} handler(s) inline no DOM`);
        });

        await step('Responsivo: sem rolagem horizontal em nenhuma aba (400px e texto a 200%)', async () => {
            const TABS = ['dashboard', 'ranking', 'schedule', 'matrix', 'study-generator', 'analytics', 'academic-docs'];
            const overflowingTabs = async () => {
                const bad = [];
                for (const tab of TABS) {
                    await page.eval(`SmartPlannerApp.switchTab('${tab}')`);
                    await sleep(120);
                    if (await page.eval('document.documentElement.scrollWidth > window.innerWidth + 1')) bad.push(tab);
                }
                return bad;
            };
            await page.send('Emulation.setDeviceMetricsOverride', { width: 400, height: 860, deviceScaleFactor: 1, mobile: true });
            let bad = await overflowingTabs();
            assert(bad.length === 0, `overflow a 400px: ${bad.join(', ')}`);
            await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
            await page.eval('for (let i = 0; i < 6; i++) SmartPlannerA11y.changeFontSize(1)');
            bad = await overflowingTabs();
            assert(bad.length === 0, `overflow com texto a 200%: ${bad.join(', ')}`);
            await page.eval("SmartPlannerA11y.resetAll(); SmartPlannerApp.switchTab('dashboard')");
        });

        await step('PWA: service worker ativo, manifesto válido e dados (API) fora do cache', async () => {
            await waitFor(() => page.eval("navigator.serviceWorker.getRegistration().then(r => !!(r && r.active))"), { timeout: 10000, label: 'service worker ativo' });
            const manifest = await (await fetch(`${origin}/manifest.webmanifest`)).json();
            assert(manifest.display === 'standalone' && manifest.icons.some((i) => i.purpose === 'maskable'), 'manifesto incompleto');
            const cachedApi = await page.eval("caches.keys().then(ks => Promise.all(ks.map(k => caches.open(k).then(c => c.keys())))).then(all => all.flat().map(r => r.url).filter(u => u.includes('/api/')))");
            assert(cachedApi.length === 0, `API em cache: ${cachedApi.join(', ')}`);
        });

        // ===================================================================
        // LGPD: EXCLUSÃO DA CONTA
        // ===================================================================
        await step('Excluir conta exige a senha e elimina tudo; a conta deixa de existir', async () => {
            await page.click('[data-action="openPrivacyCenter"]');
            assert(await page.eval("document.getElementById('privEraseTitle').textContent.includes('Excluir minha conta')"), 'texto do modo conta ausente');
            await page.click('[data-action="requestEraseAllData"]');
            await page.click('#eraseConfirmBtn'); // sem senha
            assert((await toastText()).includes('senha'), 'deveria exigir a senha');
            await page.type('#erasePassword', 'senha-errada');
            await page.click('#eraseConfirmBtn');
            await waitFor(async () => (await toastText()).includes('incorreta'), { label: 'senha incorreta' });
            await page.type('#erasePassword', 'NovaSenha#Recuperada1');
            await page.eval("document.documentElement.removeAttribute('data-app-ready')");
            await page.click('#eraseConfirmBtn');
            await page.waitReady('auth');
            const login = await page.fetchJson('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: 'NovaSenha#Recuperada1' }) });
            assert(login.status === 401, 'conta ainda existe');
            const timerKeys = await page.eval("Object.keys(localStorage).filter(k => k.startsWith('smartplanner_focus_timer'))");
            assert(timerKeys.length === 0, 'cronômetro da conta excluída ficou no navegador');
        });

        // ===================================================================
        // MODO LOCAL (sem servidor)
        // ===================================================================
        await step('Modo local (index.html aberto direto): funciona sem conta, com consentimento local', async () => {
            const local = await newPage('modo local');
            const fileUrl = pathToFileURL(join(ROOT, 'index.html')).href;
            local.external = [];
            await local.goto(fileUrl, 'true');
            assert(await local.eval("document.getElementById('authScreen').classList.contains('hidden')"), 'modo local não deveria pedir login');
            assert(await local.eval("!document.getElementById('consentModal').classList.contains('hidden')"), 'aviso de consentimento local ausente');
            assert(await local.eval("document.getElementById('accountBtn').classList.contains('hidden')"), 'botão de conta não deveria aparecer');
            await local.click('[data-action="acceptPrivacyConsent"]');
            await quickAdd(local, 'Tarefa no modo local');
            assert(await local.eval("JSON.parse(localStorage.getItem('smartplanner_v2_tasks')).some(t => t.title === 'Tarefa no modo local')"), 'não salvou no navegador');
            assert(await local.eval("document.getElementById('persistenceBadge').textContent.includes('Local')"), 'selo deveria indicar Local');
            const errs = local.console.filter((m) => !/favicon/i.test(m));
            assert(errs.length === 0, `erros no modo local: ${errs.join(' | ')}`);
            local.ws.close();
            await page.send('Target.closeTarget', { targetId: local.targetId }).catch(() => {});
        });

        await step('Nenhuma violação de CSP, erro inesperado de console ou requisição externa', async () => {
            const relevant = page.console.filter((m) => !/favicon/i.test(m) && !EXPECTED_HTTP_ERRORS.test(m));
            assert(relevant.length === 0, `console: ${relevant.join(' | ')}`);
            assert(page.external.length === 0, `requisições externas: ${page.external.join(', ')}`);
        });
    } finally {
        cleanup();
        await sleep(500);
        rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }

    const failed = results.filter((r) => !r.ok);
    console.log(`\n${results.length - failed.length}/${results.length} cenários aprovados${failed.length ? ` — ${failed.length} falha(s)` : ''}.\n`);
    process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
