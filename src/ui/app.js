/**
 * @fileoverview Inicialização do SmartPlanner: carrega o estado, liga os eventos,
 * atalhos de teclado, tema, abas, status de sincronização e o PWA.
 *
 * Módulos (carregados antes deste arquivo):
 *   ui/core.js        — utilitários, estado, commit e despachante de ações
 *   ui/views/*.js     — Atividades, Horários, Matriz, Ranking, Estudo/Estatísticas
 *   ui/modals.js      — diálogos (atividade, confirmação, privacidade)
 *   ui/timer.js       — cronômetro de foco
 *   ui/auth.js        — tela de entrada, códigos de recuperação, "Minha conta"
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Repository, Charts } = SP;
    const { utils, store, actions, state, modals, timer, study } = SP.UI;
    const { showToast } = utils;

    // =====================================================================
    // TEMA ESCURO
    // =====================================================================
    function applyDarkMode(on) {
        document.documentElement.classList.toggle('dark-theme', on);
        document.body.classList.toggle('dark-theme', on);
        try { localStorage.setItem('smartplanner_dark_mode', on ? '1' : '0'); } catch { /* sem armazenamento */ }
        const icon = document.getElementById('themeToggleIcon');
        if (icon) icon.className = on ? 'fa-solid fa-sun text-amber-400' : 'fa-solid fa-moon';
        document.getElementById('themeToggleBtn')?.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    // =====================================================================
    // ABAS
    // =====================================================================
    function switchTab(tabId) {
        const target = document.getElementById(`tab-${tabId}`);
        if (!target) return;
        state.ui.activeTab = tabId;
        document.querySelectorAll('.tab-content').forEach((sec) => sec.classList.add('hidden'));
        target.classList.remove('hidden');

        document.querySelectorAll('.nav-btn').forEach((btn) => {
            const active = btn.getAttribute('data-tab') === tabId;
            btn.classList.toggle('nav-btn-active', active);
            if (active) btn.setAttribute('aria-current', 'page');
            else btn.removeAttribute('aria-current');
        });

        const activeBtn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
        if (activeBtn) utils.announce(`Seção ${activeBtn.textContent.replace(/\s+/g, ' ').trim()}`);

        // Gráficos só medem corretamente quando visíveis
        if (tabId === 'analytics' || tabId === 'matrix') {
            requestAnimationFrame(() => Charts.updateAllCharts(state.tasks));
        }
    }

    // =====================================================================
    // STATUS DE SINCRONIZAÇÃO
    // =====================================================================
    const STATUS_VIEW = {
        synced: { dot: 'bg-emerald-500', text: 'SQLite', title: 'Salvo no navegador e no banco SQLite local' },
        saving: { dot: 'bg-sky-500 status-pulse', text: 'Salvando…', title: 'Enviando alterações ao servidor local' },
        local: { dot: 'bg-brand-500', text: 'Local', title: 'Modo offline: dados salvos só neste navegador' },
        offline: { dot: 'bg-amber-500', text: 'Offline', title: 'Servidor indisponível: alterações pendentes neste navegador' },
        error: { dot: 'bg-rose-500', text: 'Falha ao salvar', title: 'O servidor recusou a gravação; as alterações continuam abertas nesta aba' },
        conflict: { dot: 'bg-rose-500 status-pulse', text: 'Conflito', title: 'Há duas versões diferentes dos dados — clique para escolher' },
        auth: { dot: 'bg-rose-500 status-pulse', text: 'Sessão expirada', title: 'Entre novamente para salvar as alterações pendentes' }
    };
    let lastErrorShown = '';

    function renderStatus(status) {
        const badge = document.getElementById('persistenceBadge');
        if (!badge) return;
        const view = STATUS_VIEW[status.state] || STATUS_VIEW.local;
        badge.innerHTML = `<span class="w-1.5 h-1.5 rounded-full ${view.dot}" aria-hidden="true"></span> ${view.text}`;
        badge.title = status.message || view.title;
        badge.setAttribute('aria-label', `Status de salvamento: ${view.text}. ${status.message || view.title}`);

        if ((status.state === 'error' || status.state === 'offline') && status.message && status.message !== lastErrorShown) {
            lastErrorShown = status.message;
            showToast(status.message, status.state === 'error' ? 'error' : 'warning');
        }
        if (status.state === 'synced') lastErrorShown = '';
        if (status.state === 'conflict') openConflictDialog();
        if (status.state === 'auth') {
            const user = Repository.getUser();
            SP.UI.auth.showAuthScreen({
                tab: 'login',
                reauthUserId: user ? user.id : null,
                notice: 'Sua sessão expirou. Entre novamente: as alterações feitas nesta aba ainda não foram perdidas.'
            });
            const field = document.getElementById('loginUsername');
            if (field && user) field.value = user.username;
        }
    }

    let conflictOpen = false;
    async function openConflictDialog() {
        if (conflictOpen) return;
        conflictOpen = true;
        const choice = await modals.confirm({
            title: 'Duas versões dos seus dados',
            message: 'Seus dados foram alterados em outra janela/dispositivo (ou enquanto o servidor estava desligado). Qual versão você quer manter? A outra será descartada.',
            confirmLabel: 'Manter as alterações desta janela',
            extraLabel: 'Usar a versão salva no servidor',
            cancelLabel: 'Decidir depois'
        });
        conflictOpen = false;
        if (choice === 'cancel') return;
        const remote = await Repository.resolveConflict(choice === 'confirm' ? 'local' : 'remote', state);
        if (remote) {
            store.replaceState(remote);
            showToast('Versão do servidor carregada.', 'info');
        } else {
            showToast('Suas alterações foram mantidas e salvas.', 'success');
        }
    }

    // =====================================================================
    // ATALHOS DE TECLADO
    // =====================================================================
    function setupKeyboardShortcuts() {
        window.addEventListener('keydown', (e) => {
            const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
            const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable);

            if (e.key === 'Escape') {
                // Fecha apenas o diálogo do topo (o aviso de privacidade não fecha com Esc)
                if (modals.isOpen('confirmDialog')) return modals.resolveConfirm('cancel');
                if (modals.isOpen('a11yPanel')) return; // tratado por accessibility.js
                if (modals.isOpen('taskModal')) return modals.closeTaskModal();
                if (modals.isOpen('accountModal')) return modals.hide('accountModal');
                if (modals.isOpen('helpModal')) return modals.hide('helpModal');
                if (modals.isOpen('privacyCenterModal')) return modals.hide('privacyCenterModal');
                return;
            }

            if (!store.hasConsent() || modals.isOpen('consentModal') || modals.isOpen('authScreen') || modals.isOpen('recoveryModal')) return;
            if (e.altKey) return; // Alt+1..4 são atalhos de acessibilidade (accessibility.js)
            const withModifier = e.ctrlKey || e.metaKey;
            if (withModifier && e.key.toLowerCase() !== 'z') return; // não interfere em Ctrl+C, Ctrl+F etc.

            if (withModifier) {
                if (isTyping) return;
                e.preventDefault();
                store.undo();
                return;
            }
            if (isTyping) return;
            if (SP.UI.tour && SP.UI.tour.isActive()) return; // a apresentação trata as próprias teclas
            if (['taskModal', 'helpModal', 'privacyCenterModal', 'confirmDialog', 'a11yPanel', 'accountModal'].some(modals.isOpen)) return;

            const key = e.key.toLowerCase();
            if (key === 'p') {
                e.preventDefault();
                actions.run('tourStart');
            } else if (key === 'n') {
                e.preventDefault();
                actions.run('openNewTaskModal');
            } else if (key === 'o') {
                e.preventDefault();
                switchTab('schedule');
                actions.run('runAutoSchedule');
            } else if (e.key === '/') {
                e.preventDefault();
                switchTab('dashboard');
                document.getElementById('naturalInput')?.focus();
            } else if (e.key === '?') {
                e.preventDefault();
                actions.run('openHelpModal');
            }
        });
    }

    // =====================================================================
    // AÇÕES GLOBAIS
    // =====================================================================
    actions.register({
        switchTab: (el) => switchTab(el.getAttribute('data-tab')),
        toggleDarkMode: () => {
            const on = !document.documentElement.classList.contains('dark-theme');
            applyDarkMode(on);
            Charts.rebuildAllCharts(state.tasks);
        },
        undoLastAction: () => store.undo(),
        openSyncStatus: () => {
            const s = Repository.getStatus();
            if (s.state === 'conflict') openConflictDialog();
            else showToast(s.message || (STATUS_VIEW[s.state] || STATUS_VIEW.local).title, 'info');
        }
    });

    // Botão "Desfazer" acompanha a pilha
    store.registerRenderer(() => {
        const btn = document.getElementById('undoActionBtn');
        if (!btn) return;
        const top = state.undoStack[state.undoStack.length - 1];
        btn.disabled = !top;
        btn.title = top ? `Desfazer: ${top.description} (Ctrl+Z)` : 'Nada para desfazer (Ctrl+Z)';
        btn.setAttribute('aria-label', top ? `Desfazer: ${top.description}` : 'Nada para desfazer');
    });

    // =====================================================================
    // INICIALIZAÇÃO
    // =====================================================================
    function registerServiceWorker() {
        if (!/^https?:$/.test(location.protocol)) return; // PWA só existe em http(s)
        if (!document.querySelector('link[rel="manifest"]')) {
            const link = document.createElement('link');
            link.rel = 'manifest';
            link.href = 'manifest.webmanifest';
            document.head.appendChild(link);
        }
        if (!('serviceWorker' in navigator)) return;
        navigator.serviceWorker.register('sw.js').catch((err) => {
            console.warn('[SmartPlanner] Service worker não registrado:', err && err.message);
        });
    }

    async function init() {
        actions.installDelegation();
        setupKeyboardShortcuts();

        let darkPref = false;
        try { darkPref = localStorage.getItem('smartplanner_dark_mode') === '1'; } catch { /* sem armazenamento */ }
        applyDarkMode(darkPref);

        Repository.onStatusChange(renderStatus);

        // Daltonismo, alto contraste ou tamanho do texto mudaram: redesenha os gráficos com a nova paleta
        window.addEventListener('smartplanner:a11y-change', utils.debounce(() => Charts.rebuildAllCharts(state.tasks), 60));

        // Modo conta (servido pelo servidor local): exige login antes de carregar qualquer dado
        if (/^https?:$/.test(location.protocol)) {
            let status;
            try {
                status = await Repository.getAuthStatus();
            } catch {
                SP.UI.auth.showAuthScreen({
                    tab: 'login',
                    notice: 'O servidor do SmartPlanner não está respondendo. Inicie-o (iniciar.bat ou npm start) e recarregue a página.'
                });
                document.documentElement.setAttribute('data-app-ready', 'auth');
                return;
            }
            if (!status.authenticated) {
                SP.UI.auth.showAuthScreen({ hasUsers: status.hasUsers, legacyDataPending: status.legacyDataPending });
                document.documentElement.setAttribute('data-app-ready', 'auth');
                registerServiceWorker();
                return;
            }
            Repository.setCurrentUser(status.user);
        }

        let initialized;
        try {
            initialized = await Repository.initializeState();
        } catch (err) {
            if (err && err.code === 'AUTH_REQUIRED') {
                window.location.reload();
                return;
            }
            throw err;
        }
        state.backendConnected = initialized.mode === 'server';
        store.replaceState(initialized);
        renderStatus(Repository.getStatus());
        SP.UI.auth.refreshAccountButton();

        timer.init();
        study.renderStudyPreview();
        study.renderSimulator();
        switchTab('dashboard');

        if (!store.hasConsent()) {
            modals.openConsent();
        } else {
            modals.applyRetention();
        }

        // Outra aba alterou os dados, saiu da conta ou trocou de conta
        Repository.onExternalChange((next, info = {}) => {
            if (info.consentRevoked || info.loggedOut || info.accountChanged) {
                window.location.reload();
                return;
            }
            store.replaceState(next, { keepUndo: false });
            utils.announce('Dados atualizados a partir de outra aba.');
        });

        // Garante o envio do que estiver pendente ao sair da página
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') Repository.flush();
        });
        window.addEventListener('pagehide', () => Repository.flush());

        registerServiceWorker();
        document.documentElement.setAttribute('data-app-ready', 'true');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.SmartPlannerApp = { switchTab, state };
})();
