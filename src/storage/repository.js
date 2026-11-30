/**
 * @fileoverview Repositório de dados do SmartPlanner — dois modos:
 *
 *  • MODO CONTA (app servido pelo servidor local, http://localhost):
 *    - exige login; os dados ficam SOMENTE no banco SQLite, por conta. Nada de dados pessoais
 *      é gravado no navegador (num computador compartilhado, outra pessoa poderia lê-los);
 *    - envio agrupado (debounce), confirmação por res.ok, revisão otimista (409 → usuário escolhe);
 *    - servidor fora do ar: alterações ficam pendentes em memória e são reenviadas sozinhas;
 *    - sessão expirada: alterações ficam pendentes até o novo login;
 *    - abas da mesma conta se mantêm sincronizadas (BroadcastChannel).
 *
 *  • MODO LOCAL (index.html aberto direto, sem servidor — RNF-03):
 *    - sem conta; dados no LocalStorage deste navegador; consentimento LGPD local.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(
            require('../domain/validation.js'),
            require('../domain/demoData.js'),
            require('../domain/gamification.js')
        );
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Repository = factory(
            root.SmartPlanner.Validation,
            root.SmartPlanner.DemoData,
            root.SmartPlanner.Gamification
        );
    }
})(typeof self !== 'undefined' ? self : this, function (Validation, DemoData, Gamification) {
    'use strict';

    const KEYS = {
        tasks: 'smartplanner_v2_tasks',
        settings: 'smartplanner_v2_settings',
        xp: 'smartplanner_v2_xp',
        meta: 'smartplanner_v2_meta',
        consent: 'smartplanner_lgpd_consent'
    };
    const STORAGE_KEY_PREFIX = 'smartplanner_';
    const PERSONAL_LOCAL_KEYS = [KEYS.tasks, KEYS.settings, KEYS.xp, KEYS.meta];
    const SYNC_DEBOUNCE_MS = 350;
    const REQUEST_TIMEOUT_MS = 8000;
    const RETRY_DELAYS_MS = [3000, 5000, 10000, 20000, 30000];
    const PRIVACY_POLICY_VERSION = Validation.PRIVACY_POLICY_VERSION;

    const hasWindow = typeof window !== 'undefined';
    const servedOverHttp = () => hasWindow && window.location && /^https?:$/.test(window.location.protocol);

    let mode = 'local';
    let currentUser = null;
    let backendEngineInfo = 'LocalStorage (100% Client-Side)';
    let serverMeta = { baseRevision: null, dirty: false };
    let latestState = null;
    let syncTimer = null;
    let retryTimer = null;
    let retryIndex = 0;
    let syncInFlight = null;
    let pendingConflict = null;
    let channel = null;
    const statusListeners = new Set();
    const externalListeners = new Set();
    let lastStatus = { state: 'local', message: '' };

    // ---------------------------------------------------------------------
    // Utilidades
    // ---------------------------------------------------------------------
    function storage() {
        try {
            return typeof localStorage !== 'undefined' ? localStorage : null;
        } catch {
            return null;
        }
    }

    function readJson(key) {
        const ls = storage();
        if (!ls) return null;
        try {
            const raw = ls.getItem(key);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    }

    function writeJson(key, value) {
        const ls = storage();
        if (!ls) return false;
        try {
            ls.setItem(key, JSON.stringify(value));
            return true;
        } catch (err) {
            console.warn('[SmartPlanner Storage]: falha ao gravar', key, err && err.name);
            return false;
        }
    }

    function removeKeys(keys) {
        const ls = storage();
        if (!ls) return;
        try { keys.forEach((k) => ls.removeItem(k)); } catch { /* ignora */ }
    }

    function getDefaultSettings() {
        return DemoData.getDefaultSettings();
    }

    function getDefaultDemoTasks() {
        return DemoData.getDefaultDemoTasks();
    }

    function demoState() {
        const tasks = getDefaultDemoTasks();
        return { tasks, settings: getDefaultSettings(), xpLedger: Gamification.buildLedgerFromTasks(tasks) };
    }

    /** Normaliza qualquer estado (local legado, servidor, importação) para o formato atual. */
    function normalizeState(raw) {
        const tasks = Validation.sanitizeTasks(raw && raw.tasks);
        const settings = Validation.sanitizeSettings({ ...getDefaultSettings(), ...((raw && raw.settings) || {}) });
        const xpLedger = Array.isArray(raw && raw.xpLedger)
            ? Validation.sanitizeXpLedger(raw.xpLedger)
            : Gamification.buildLedgerFromTasks(tasks);
        return { tasks, settings, xpLedger };
    }

    function setStatus(state, message = '', extra = {}) {
        lastStatus = { state, message, ...extra };
        for (const cb of statusListeners) {
            try { cb(lastStatus); } catch { /* ignora erro de ouvinte */ }
        }
    }

    function onStatusChange(cb) {
        statusListeners.add(cb);
        return () => statusListeners.delete(cb);
    }

    function emitExternal(state, info) {
        for (const cb of externalListeners) {
            try { cb(state, info); } catch { /* ignora */ }
        }
    }

    async function request(path, options = {}) {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
        try {
            return await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options, signal: controller ? controller.signal : undefined });
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function api(method, path, body) {
        const res = await request(path, {
            method,
            headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
            body: body !== undefined ? JSON.stringify(body) : undefined
        });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, body: data };
    }

    // =====================================================================
    // CONTAS (modo conta)
    // =====================================================================
    async function getAuthStatus() {
        const r = await api('GET', '/api/auth/status');
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.body;
    }

    function afterAuthSuccess(user) {
        currentUser = user;
        // Cópias locais de versões anteriores (sem login) não devem ficar no navegador
        removeKeys(PERSONAL_LOCAL_KEYS);
        broadcast({ type: 'login', userId: user.id });
    }

    async function login(username, password) {
        const r = await api('POST', '/api/auth/login', { username, password });
        if (r.ok) afterAuthSuccess(r.body.user);
        return r;
    }

    async function register({ username, password, consent, withDemo }) {
        const r = await api('POST', '/api/auth/register', { username, password, consent, withDemo });
        if (r.ok) afterAuthSuccess(r.body.user);
        return r;
    }

    async function recover({ username, recoveryCode, newPassword }) {
        const r = await api('POST', '/api/auth/recover', { username, recoveryCode, newPassword });
        if (r.ok) afterAuthSuccess(r.body.user);
        return r;
    }

    async function logout() {
        await flush().catch(() => {});
        const userId = currentUser && currentUser.id;
        await api('POST', '/api/auth/logout', {}).catch(() => {});
        clearSessionMemory();
        broadcast({ type: 'logout', userId });
    }

    async function changePassword(currentPassword, newPassword) {
        return api('POST', '/api/auth/change-password', { currentPassword, newPassword });
    }

    async function regenerateRecoveryCodes(password) {
        const r = await api('POST', '/api/auth/recovery-codes', { password });
        if (r.ok && currentUser) currentUser = { ...currentUser, recoveryCodesLeft: r.body.recoveryCodes.length };
        return r;
    }

    async function recordConsent() {
        const r = await api('POST', '/api/account/consent', { policyVersion: PRIVACY_POLICY_VERSION });
        if (r.ok) currentUser = r.body.user;
        return r;
    }

    function clearSessionMemory() {
        if (syncTimer) clearTimeout(syncTimer);
        if (retryTimer) clearTimeout(retryTimer);
        syncTimer = null;
        retryTimer = null;
        latestState = null;
        pendingConflict = null;
        serverMeta = { baseRevision: null, dirty: false };
        currentUser = null;
    }

    // ---------------------------------------------------------------------
    // Sincronização entre abas (modo conta)
    // ---------------------------------------------------------------------
    function openChannel() {
        if (channel || typeof BroadcastChannel === 'undefined') return;
        channel = new BroadcastChannel('smartplanner-sync');
        channel.onmessage = async (ev) => {
            const msg = ev.data || {};
            if (msg.type === 'logout' && currentUser && msg.userId === currentUser.id) {
                emitExternal(null, { loggedOut: true });
            } else if (msg.type === 'login' && (!currentUser || msg.userId !== currentUser.id)) {
                emitExternal(null, { accountChanged: true });
            } else if (msg.type === 'saved' && currentUser && msg.userId === currentUser.id && msg.revision > (serverMeta.baseRevision || 0)) {
                if (serverMeta.dirty) return; // há alterações locais pendentes: o envio delas decidirá (409 se preciso)
                try {
                    const r = await api('GET', '/api/state');
                    if (!r.ok) return;
                    serverMeta.baseRevision = r.body.revision;
                    emitExternal(normalizeState(r.body), { fromOtherTab: true });
                } catch { /* servidor indisponível: ignora */ }
            } else if (msg.type === 'account-deleted' && currentUser && msg.userId === currentUser.id) {
                emitExternal(null, { loggedOut: true });
            }
        };
    }

    function broadcast(msg) {
        try {
            openChannel();
            if (channel) channel.postMessage(msg);
        } catch { /* ignora */ }
    }

    // =====================================================================
    // INICIALIZAÇÃO
    // =====================================================================
    /**
     * Modo local: lê o estado salvo no navegador (ou a demonstração, no primeiro uso).
     */
    function loadLocal() {
        const rawTasks = readJson(KEYS.tasks);
        if (!Array.isArray(rawTasks)) return { ...demoState(), fresh: true };
        return { ...normalizeState({ tasks: rawTasks, settings: readJson(KEYS.settings), xpLedger: readJson(KEYS.xp) }), fresh: false };
    }

    function writeLocal(state) {
        writeJson(KEYS.tasks, state.tasks);
        writeJson(KEYS.settings, state.settings);
        writeJson(KEYS.xp, state.xpLedger);
    }

    /**
     * Decide como reconciliar alterações pendentes e o servidor.
     * @param {{dirty: boolean, baseRevision: number|null}} localMeta
     * @param {{revision: number}} remote
     * @returns {'use-remote'|'push-local'|'conflict'}
     */
    function decideSync(localMeta, remote) {
        if (!localMeta || !localMeta.dirty) return 'use-remote';
        if (localMeta.baseRevision !== null && Number(localMeta.baseRevision) === Number(remote.revision)) return 'push-local';
        return 'conflict';
    }

    /**
     * Carrega o estado da conta logada (modo conta) ou do navegador (modo local).
     * @returns {Promise<Object>} { tasks, settings, xpLedger, mode, user? }
     */
    async function initializeState() {
        if (servedOverHttp()) {
            mode = 'server';
            openChannel();
            const r = await api('GET', '/api/state');
            if (r.status === 401) {
                const err = new Error('AUTH_REQUIRED');
                err.code = 'AUTH_REQUIRED';
                throw err;
            }
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            serverMeta = { baseRevision: r.body.revision, dirty: false };
            backendEngineInfo = 'SQLite (conta)';
            setStatus('synced');
            return { ...normalizeState(r.body), mode, user: currentUser };
        }

        mode = 'local';
        const local = loadLocal();
        if (local.fresh) writeLocal(local);
        setStatus('local');
        return { ...local, mode };
    }

    // =====================================================================
    // GRAVAÇÃO
    // =====================================================================
    /** Navegadores recusam `keepalive` com corpo acima de 64 KB; acima disso, envio normal. */
    const KEEPALIVE_MAX_BYTES = 60 * 1024;

    async function putState(state, { force = false, keepalive = false } = {}) {
        const payload = JSON.stringify({ tasks: state.tasks, settings: state.settings, xpLedger: state.xpLedger, baseRevision: serverMeta.baseRevision, force });
        const res = await request('/api/state', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            keepalive: keepalive && new Blob([payload]).size <= KEEPALIVE_MAX_BYTES,
            body: payload
        });
        const body = await res.json().catch(() => ({}));
        if (res.status === 409) return { ok: false, conflict: true, remote: body.state || null };
        if (res.status === 401) return { ok: false, auth: true };
        if (!res.ok) return { ok: false, status: res.status, message: body.error || `HTTP ${res.status}` };
        serverMeta = { baseRevision: body.revision, dirty: false };
        broadcast({ type: 'saved', userId: currentUser && currentUser.id, revision: body.revision });
        return { ok: true, revision: body.revision };
    }

    function scheduleRetry() {
        if (retryTimer) return;
        const delay = RETRY_DELAYS_MS[Math.min(retryIndex, RETRY_DELAYS_MS.length - 1)];
        retryIndex += 1;
        retryTimer = setTimeout(async () => {
            retryTimer = null;
            await runSync();
        }, delay);
    }

    async function runSync(opts = {}) {
        if (mode !== 'server' || !latestState || pendingConflict) return lastStatus;
        if (syncInFlight) await syncInFlight;
        if (!serverMeta.dirty && !opts.force) return lastStatus;
        const snapshot = latestState;
        setStatus('saving');
        syncInFlight = (async () => {
            try {
                const result = await putState(snapshot, opts);
                if (result.ok) {
                    retryIndex = 0;
                    if (latestState !== snapshot) {
                        serverMeta.dirty = true;
                        scheduleSync();
                    } else {
                        setStatus('synced');
                    }
                } else if (result.conflict) {
                    pendingConflict = result.remote ? { ...normalizeState(result.remote), revision: result.remote.revision } : null;
                    setStatus('conflict', 'Seus dados foram alterados em outra janela ou dispositivo.', { remote: pendingConflict });
                } else if (result.auth) {
                    setStatus('auth', 'Sua sessão expirou. Entre novamente para salvar as alterações pendentes.');
                } else {
                    setStatus('error', `O servidor recusou a gravação (${result.message}). Suas alterações continuam abertas nesta aba.`);
                }
            } catch {
                setStatus('offline', 'Servidor indisponível. Não feche esta aba: as alterações serão enviadas quando ele voltar.');
                scheduleRetry();
            } finally {
                syncInFlight = null;
            }
        })();
        await syncInFlight;
        return lastStatus;
    }

    function scheduleSync() {
        if (syncTimer) clearTimeout(syncTimer);
        syncTimer = setTimeout(() => {
            syncTimer = null;
            runSync();
        }, SYNC_DEBOUNCE_MS);
    }

    /**
     * Persiste o estado. Modo conta: memória + servidor (debounce). Modo local: LocalStorage.
     */
    function saveState(state) {
        const normalized = { tasks: state.tasks, settings: state.settings, xpLedger: state.xpLedger };
        if (mode === 'server') {
            latestState = normalized;
            serverMeta.dirty = true;
            if (lastStatus.state !== 'auth' && lastStatus.state !== 'conflict') scheduleSync();
            return lastStatus;
        }
        writeLocal(normalized);
        setStatus('local');
        return lastStatus;
    }

    /** Envia imediatamente o que estiver pendente (ex.: ao fechar a aba ou sair). */
    function flush() {
        if (mode !== 'server') return Promise.resolve(lastStatus);
        if (syncTimer) {
            clearTimeout(syncTimer);
            syncTimer = null;
        }
        if (serverMeta.dirty && latestState) return runSync({ keepalive: true });
        return Promise.resolve(lastStatus);
    }

    /** Depois de entrar de novo (sessão expirada), reenvia as alterações pendentes. */
    async function resumeAfterReauth(user) {
        currentUser = user;
        setStatus(serverMeta.dirty ? 'saving' : 'synced');
        if (serverMeta.dirty) await runSync();
        return lastStatus;
    }

    function hasPendingChanges() {
        return mode === 'server' && serverMeta.dirty;
    }

    /**
     * Resolve um conflito de versões.
     * @param {'local'|'remote'} choice
     * @returns {Promise<Object|null>} estado remoto a exibir (se escolhido)
     */
    async function resolveConflict(choice, localState) {
        const remote = pendingConflict;
        pendingConflict = null;
        if (choice === 'remote' && remote) {
            serverMeta = { baseRevision: remote.revision, dirty: false };
            latestState = null;
            setStatus('synced');
            return remote;
        }
        latestState = { tasks: localState.tasks, settings: localState.settings, xpLedger: localState.xpLedger };
        serverMeta.dirty = true;
        await runSync({ force: true });
        return null;
    }

    /** Recebe atualizações vindas de outras abas (dados, logout, troca de conta). */
    function onExternalChange(cb) {
        externalListeners.add(cb);
        if (hasWindow) {
            // Modo local: o evento `storage` sinaliza mudança feita por outra aba
            const handler = (e) => {
                if (mode !== 'local') return;
                if (e.key === KEYS.tasks || e.key === KEYS.xp || e.key === KEYS.settings) {
                    const local = loadLocal();
                    cb({ tasks: local.tasks, settings: local.settings, xpLedger: local.xpLedger });
                }
                if (e.key === KEYS.consent && !e.newValue) cb(null, { consentRevoked: true });
            };
            window.addEventListener('storage', handler);
        }
        return () => externalListeners.delete(cb);
    }

    // =====================================================================
    // PORTABILIDADE (RNF-04)
    // =====================================================================
    function exportToJson({ tasks, settings, xpLedger }) {
        return JSON.stringify({
            schema: 'SmartPlanner.Export.v3',
            exportedAt: new Date().toISOString(),
            // LGPD Art. 18, II e V: todos os dados que o sistema guarda sobre o titular
            privacy: {
                policyVersion: PRIVACY_POLICY_VERSION,
                account: mode === 'server' && currentUser ? { username: currentUser.username, createdAt: currentUser.createdAt } : null,
                consent: getConsent(),
                storageLocations: mode === 'server' ? ['Banco SQLite local (smartplanner.db), na sua conta'] : ['LocalStorage do navegador']
            },
            settings,
            tasks,
            xpLedger
        }, null, 2);
    }

    /**
     * Valida e importa arquivo JSON (v2, v3 ou lista simples de tarefas). Todo conteúdo é saneado.
     * @returns {{ tasks: Array, settings: Object|null, xpLedger: Array|null }}
     */
    function parseImportedJson(rawJsonString) {
        let parsed;
        try {
            parsed = JSON.parse(rawJsonString);
        } catch {
            throw new Error('o arquivo não é um JSON válido.');
        }
        const tasksSource = Array.isArray(parsed) ? parsed : parsed && parsed.tasks;
        if (!Array.isArray(tasksSource)) throw new Error('formato inválido: propriedade "tasks" não encontrada.');
        return {
            tasks: Validation.sanitizeTasks(tasksSource),
            settings: parsed && parsed.settings ? Validation.sanitizeSettings({ ...getDefaultSettings(), ...parsed.settings }) : null,
            xpLedger: parsed && Array.isArray(parsed.xpLedger) ? Validation.sanitizeXpLedger(parsed.xpLedger) : null
        };
    }

    // =====================================================================
    // LGPD — CONSENTIMENTO E DIREITOS DO TITULAR
    // =====================================================================
    /** Registro do consentimento: da conta (modo conta) ou do navegador (modo local). */
    function getConsent() {
        if (mode === 'server') {
            return currentUser && currentUser.consentAt
                ? { accepted: true, policyVersion: currentUser.consentVersion, acceptedAt: currentUser.consentAt }
                : null;
        }
        return readJson(KEYS.consent);
    }

    function hasValidConsent() {
        const c = getConsent();
        return Boolean(c && c.accepted === true && c.policyVersion === PRIVACY_POLICY_VERSION);
    }

    /** Modo local: registra o aceite no navegador (Art. 5º, XII e Art. 8º, §2º). */
    function saveConsent() {
        const record = {
            accepted: true,
            policyVersion: PRIVACY_POLICY_VERSION,
            acceptedAt: new Date().toISOString(),
            purposes: ['Armazenar e organizar as atividades da agenda', 'Calcular prioridade, horários, progresso e XP']
        };
        writeJson(KEYS.consent, record);
        return record;
    }

    /**
     * Art. 18, VI e IX: eliminação.
     *  - modo conta: exclui a conta e todos os dados no servidor (exige a senha);
     *  - modo local: apaga todas as chaves do SmartPlanner neste navegador.
     */
    async function eraseAllPersonalData({ password } = {}) {
        if (mode === 'server') {
            if (syncTimer) clearTimeout(syncTimer);
            syncTimer = null;
            latestState = null;
            let r;
            try {
                r = await api('DELETE', '/api/account', { password });
            } catch {
                throw new Error('o servidor não respondeu. Verifique se ele está em execução e tente de novo.');
            }
            if (!r.ok) {
                const err = new Error(r.body.error || `HTTP ${r.status}`);
                err.field = r.body.field;
                throw err;
            }
            const userId = currentUser && currentUser.id;
            clearSessionMemory();
            removeAllAppKeys({ keepPreferences: true });
            broadcast({ type: 'account-deleted', userId });
            return { serverErased: true, localErased: true };
        }
        removeAllAppKeys({ keepPreferences: false });
        return { serverErased: false, localErased: true };
    }

    function removeAllAppKeys({ keepPreferences }) {
        const ls = storage();
        if (!ls) return;
        try {
            const keep = new Set(keepPreferences ? ['smartplanner_a11y', 'smartplanner_dark_mode'] : []);
            const keys = [];
            for (let i = 0; i < ls.length; i++) {
                const k = ls.key(i);
                if (k && k.startsWith(STORAGE_KEY_PREFIX) && !keep.has(k)) keys.push(k);
            }
            keys.forEach((k) => ls.removeItem(k));
            if (typeof sessionStorage !== 'undefined') sessionStorage.clear();
        } catch { /* ignora */ }
    }

    /** Resumo transparente de quais dados estão armazenados e onde (Art. 9º e Art. 18, I). */
    function describeStoredData({ tasks, settings, xpLedger }) {
        const list = Array.isArray(tasks) ? tasks : [];
        return {
            taskCount: list.length,
            subtaskCount: list.reduce((acc, t) => acc + (Array.isArray(t.subtasks) ? t.subtasks.length : 0), 0),
            withDescription: list.filter((t) => String(t.description || '').trim()).length,
            xpEventCount: Array.isArray(xpLedger) ? xpLedger.length : 0,
            settingKeys: Object.keys(settings || {}).length,
            locations: mode === 'server'
                ? [`Banco SQLite neste computador (conta "${currentUser ? currentUser.username : ''}")`, 'nada fica salvo no navegador']
                : ['Navegador (LocalStorage)'],
            consent: getConsent(),
            policyVersion: PRIVACY_POLICY_VERSION,
            account: mode === 'server' ? currentUser : null
        };
    }

    /** Chave de armazenamento local separada por conta (ex.: cronômetro em andamento). */
    function scopedKey(base) {
        return mode === 'server' && currentUser ? `${base}:${currentUser.id}` : base;
    }

    function setCurrentUser(user) {
        currentUser = user;
    }

    return {
        KEYS,
        PRIVACY_POLICY_VERSION,
        getDefaultSettings,
        getDefaultDemoTasks,
        demoState,
        normalizeState,
        loadLocal,
        decideSync,
        initializeState,
        saveState,
        flush,
        hasPendingChanges,
        resumeAfterReauth,
        resolveConflict,
        onStatusChange,
        onExternalChange,
        exportToJson,
        parseImportedJson,
        getConsent,
        hasValidConsent,
        saveConsent,
        recordConsent,
        eraseAllPersonalData,
        describeStoredData,
        scopedKey,
        // contas
        getAuthStatus,
        login,
        register,
        recover,
        logout,
        changePassword,
        regenerateRecoveryCodes,
        setCurrentUser,
        getMode: () => mode,
        getUser: () => currentUser,
        getStatus: () => ({ mode, user: currentUser, backendConnected: mode === 'server', backendEngineInfo, ...lastStatus })
    };
});
