/**
 * @fileoverview Contas na interface: tela de entrada (entrar, criar conta, recuperar senha),
 * códigos de recuperação, "Minha conta" (trocar senha, novos códigos, sair) e novo login
 * quando a sessão expira sem perder alterações abertas.
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Repository } = SP;
    const { utils, actions } = SP.UI;
    const { showToast } = utils;

    const $ = (id) => document.getElementById(id);
    let reauthUserId = null;     // sessão expirada: id da conta que estava aberta
    let pendingCodes = [];
    let onCodesContinue = null;
    let onAuthenticated = null;   // callback do app.js após login

    // ---------------------------------------------------------------------
    // Regras (espelham as do servidor para feedback imediato; o servidor decide)
    // ---------------------------------------------------------------------
    function usernameError(u) {
        const v = String(u || '').trim().toLowerCase();
        if (v.length < 3 || v.length > 32) return 'O usuário deve ter entre 3 e 32 caracteres.';
        if (!/^[a-z0-9._-]+$/.test(v)) return 'Use apenas letras sem acento, números, ponto, hífen ou sublinhado no usuário.';
        if (/^[._-]|[._-]$/.test(v)) return 'O usuário não pode começar nem terminar com ponto, hífen ou sublinhado.';
        return null;
    }

    function passwordError(p, u) {
        if (String(p || '').length < 8) return 'A senha deve ter pelo menos 8 caracteres.';
        if (String(p).length > 128) return 'A senha pode ter no máximo 128 caracteres.';
        const user = String(u || '').trim().toLowerCase();
        if (user && String(p).toLowerCase().includes(user)) return 'A senha não pode conter o nome de usuário.';
        return null;
    }

    // ---------------------------------------------------------------------
    // Tela de entrada
    // ---------------------------------------------------------------------
    function setError(message, fieldId) {
        const box = $('authError');
        document.querySelectorAll('#authScreen [aria-invalid="true"]').forEach((el) => el.removeAttribute('aria-invalid'));
        if (!message) {
            box.classList.add('hidden');
            box.textContent = '';
            return;
        }
        box.textContent = message;
        box.classList.remove('hidden');
        if (fieldId && $(fieldId)) {
            $(fieldId).setAttribute('aria-invalid', 'true');
            $(fieldId).focus();
        }
    }

    function setNotice(message) {
        const n = $('authNotice');
        n.textContent = message || '';
        n.classList.toggle('hidden', !message);
    }

    function selectTab(tab) {
        for (const t of ['login', 'register', 'recover']) {
            const active = t === tab;
            $(`authTab-${t}`).setAttribute('aria-selected', active ? 'true' : 'false');
            $(`authTab-${t}`).classList.toggle('auth-tab-active', active);
            $(`authPanel-${t}`).classList.toggle('hidden', !active);
        }
        $('authSubtitle').textContent = {
            login: 'Entre na sua conta para ver sua agenda',
            register: 'Crie uma conta só sua neste computador',
            recover: 'Redefina a senha com um código de recuperação'
        }[tab];
        setError(null);
        setTimeout(() => $(`authPanel-${tab}`).querySelector('input')?.focus(), 30);
    }

    /**
     * @param {Object} opts
     * @param {'login'|'register'|'recover'} [opts.tab]
     * @param {string} [opts.notice]
     * @param {boolean} [opts.hasUsers]
     * @param {boolean} [opts.legacyDataPending]
     * @param {string|null} [opts.reauthUserId] - sessão expirada de uma conta já aberta
     * @param {Function} [opts.onSuccess]
     */
    function showAuthScreen(opts = {}) {
        reauthUserId = opts.reauthUserId || null;
        onAuthenticated = opts.onSuccess || null;
        setNotice(opts.notice || '');
        $('registerLegacyNotice').classList.toggle('hidden', !opts.legacyDataPending);
        $('registerDemoWrap').classList.toggle('hidden', Boolean(opts.legacyDataPending));
        $('authTab-register').classList.toggle('hidden', Boolean(reauthUserId));
        $('authTab-recover').classList.toggle('hidden', Boolean(reauthUserId));
        $('authTabs').classList.toggle('grid-cols-3', !reauthUserId);
        $('authTabs').classList.toggle('grid-cols-1', Boolean(reauthUserId));
        document.getElementById('accountBtn')?.classList.add('hidden');
        $('authScreen').classList.remove('hidden');
        document.body.classList.add('auth-open');
        selectTab(opts.tab || (opts.hasUsers === false ? 'register' : 'login'));
    }

    function hideAuthScreen() {
        $('authScreen').classList.add('hidden');
        document.body.classList.remove('auth-open');
        ['loginPassword', 'registerPassword', 'registerPassword2', 'recoverPassword', 'recoverPassword2', 'recoverCode'].forEach((id) => { if ($(id)) $(id).value = ''; });
    }

    function setBusy(form, busy, label) {
        const btn = form.querySelector('button[type="submit"]');
        if (!btn) return;
        if (busy) {
            btn.dataset.label = btn.textContent;
            btn.textContent = label;
            btn.disabled = true;
        } else {
            btn.textContent = btn.dataset.label || btn.textContent;
            btn.disabled = false;
        }
        form.setAttribute('aria-busy', busy ? 'true' : 'false');
    }

    function serverFieldId(form, field) {
        const map = {
            'authPanel-register': { username: 'registerUsername', password: 'registerPassword', consent: 'registerConsent' },
            'authPanel-recover': { newPassword: 'recoverPassword' }
        };
        return (map[form.id] || {})[field] || null;
    }

    async function finishAuth(user) {
        Repository.setCurrentUser(user);
        if (reauthUserId && reauthUserId === user.id) {
            hideAuthScreen();
            await Repository.resumeAfterReauth(user);
            showToast('Sessão renovada. As alterações pendentes foram salvas.', 'success');
            refreshAccountButton();
            return;
        }
        if (onAuthenticated) onAuthenticated(user);
        else window.location.reload();
    }

    function updatePasswordRules() {
        const u = $('registerUsername').value.trim().toLowerCase();
        const p = $('registerPassword').value;
        const p2 = $('registerPassword2').value;
        const rules = {
            length: p.length >= 8,
            username: p.length > 0 && (!u || !p.toLowerCase().includes(u)),
            match: p.length > 0 && p === p2
        };
        document.querySelectorAll('#registerPasswordRules [data-rule]').forEach((li) => {
            const ok = rules[li.getAttribute('data-rule')];
            li.classList.toggle('pw-rule-ok', ok);
            li.setAttribute('aria-label', `${li.textContent}: ${ok ? 'atendido' : 'pendente'}`);
        });
    }

    // ---------------------------------------------------------------------
    // Códigos de recuperação
    // ---------------------------------------------------------------------
    function showRecoveryCodes(codes, onContinue) {
        pendingCodes = codes.slice();
        onCodesContinue = onContinue;
        $('recoveryCodesList').innerHTML = codes.map((c) => `<li class="p-2 bg-slate-50 rounded-lg border border-slate-200 text-center tracking-wider">${utils.escapeHtml(c)}</li>`).join('');
        $('recoverySavedCheck').checked = false;
        $('recoveryContinueBtn').disabled = true;
        $('recoveryModal').classList.remove('hidden');
    }

    function codesText() {
        const user = Repository.getUser();
        return [
            'SmartPlanner — Códigos de recuperação de senha',
            `Usuário: ${user ? user.username : ''}`,
            `Gerados em: ${new Date().toLocaleString('pt-BR')}`,
            '',
            'Cada código funciona UMA vez. Guarde este arquivo em local seguro.',
            '',
            ...pendingCodes.map((c, i) => `${i + 1}. ${c}`),
            ''
        ].join('\r\n');
    }

    // ---------------------------------------------------------------------
    // Minha conta
    // ---------------------------------------------------------------------
    function refreshAccountButton() {
        const btn = $('accountBtn');
        const user = Repository.getUser();
        if (!btn) return;
        const show = Repository.getMode() === 'server' && Boolean(user);
        btn.classList.toggle('hidden', !show);
        btn.classList.toggle('inline-flex', show);
        if (show) {
            $('accountBtnName').textContent = user.username;
            btn.setAttribute('aria-label', `Minha conta (${user.username})`);
        }
    }

    function accountMessage(text, type = 'success') {
        const box = $('accountMessage');
        box.textContent = text || '';
        box.className = `p-2.5 rounded-lg text-xs ${type === 'error' ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-emerald-50 text-emerald-800 border border-emerald-200'}`;
        box.classList.toggle('hidden', !text);
    }

    function openAccountModal() {
        const user = Repository.getUser();
        if (!user) return;
        $('accountUsername').textContent = user.username;
        $('accountUsernameHidden').value = user.username;
        $('accountCreated').textContent = user.createdAt ? new Date(user.createdAt).toLocaleDateString('pt-BR') : '—';
        $('accountCodesLeft').textContent = `${user.recoveryCodesLeft ?? '—'} de 8${user.recoveryCodesLeft <= 2 ? ' — gere novos códigos!' : ''}`;
        accountMessage('');
        $('accountModal').classList.remove('hidden');
    }

    // ---------------------------------------------------------------------
    // Ações
    // ---------------------------------------------------------------------
    actions.register({
        authTab: (el) => selectTab(el.getAttribute('data-tab')),

        togglePasswordVisibility: (el) => {
            const input = $(el.getAttribute('data-target'));
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            el.setAttribute('aria-pressed', show ? 'true' : 'false');
            el.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
            el.innerHTML = show ? '<i class="fa-regular fa-eye-slash"></i>' : '<i class="fa-regular fa-eye"></i>';
        },

        authPasswordRules: updatePasswordRules,

        authLogin: async (form) => {
            const username = $('loginUsername').value.trim();
            const password = $('loginPassword').value;
            if (!username) return setError('Informe o usuário.', 'loginUsername');
            if (!password) return setError('Informe a senha.', 'loginPassword');
            setError(null);
            setBusy(form, true, 'Entrando…');
            try {
                const r = await Repository.login(username, password);
                if (!r.ok) {
                    setError(r.body.error || 'Não foi possível entrar.', r.status === 401 ? 'loginPassword' : null);
                    $('loginPassword').value = '';
                    return;
                }
                await finishAuth(r.body.user);
            } catch {
                setError('Servidor indisponível. Verifique se ele está em execução (iniciar.bat).');
            } finally {
                setBusy(form, false);
            }
        },

        authRegister: async (form) => {
            const username = $('registerUsername').value.trim().toLowerCase();
            const password = $('registerPassword').value;
            const uErr = usernameError(username);
            if (uErr) return setError(uErr, 'registerUsername');
            const pErr = passwordError(password, username);
            if (pErr) return setError(pErr, 'registerPassword');
            if (password !== $('registerPassword2').value) return setError('As senhas não conferem.', 'registerPassword2');
            if (!$('registerConsent').checked) return setError('Para criar a conta é preciso aceitar a Política de Privacidade.', 'registerConsent');
            setError(null);
            setBusy(form, true, 'Criando conta…');
            try {
                const r = await Repository.register({
                    username,
                    password,
                    consent: true,
                    withDemo: $('registerWithDemo').checked
                });
                if (!r.ok) {
                    setError(r.body.error || 'Não foi possível criar a conta.', serverFieldId(form, r.body.field));
                    return;
                }
                const user = r.body.user;
                showRecoveryCodes(r.body.recoveryCodes, () => finishAuth(user));
            } catch {
                setError('Servidor indisponível. Verifique se ele está em execução (iniciar.bat).');
            } finally {
                setBusy(form, false);
            }
        },

        authRecover: async (form) => {
            const username = $('recoverUsername').value.trim();
            const recoveryCode = $('recoverCode').value.trim();
            const newPassword = $('recoverPassword').value;
            if (!username) return setError('Informe o usuário.', 'recoverUsername');
            if (!recoveryCode) return setError('Informe um código de recuperação.', 'recoverCode');
            const pErr = passwordError(newPassword, username);
            if (pErr) return setError(pErr, 'recoverPassword');
            if (newPassword !== $('recoverPassword2').value) return setError('As senhas não conferem.', 'recoverPassword2');
            setError(null);
            setBusy(form, true, 'Redefinindo…');
            try {
                const r = await Repository.recover({ username, recoveryCode, newPassword });
                if (!r.ok) {
                    setError(r.body.error || 'Não foi possível redefinir a senha.', r.body.field === 'newPassword' ? 'recoverPassword' : 'recoverCode');
                    return;
                }
                showToast(`Senha redefinida. Restam ${r.body.user.recoveryCodesLeft} código(s) de recuperação.`, 'success');
                await finishAuth(r.body.user);
            } catch {
                setError('Servidor indisponível. Verifique se ele está em execução (iniciar.bat).');
            } finally {
                setBusy(form, false);
            }
        },

        recoverySavedToggled: (el) => { $('recoveryContinueBtn').disabled = !el.checked; },
        downloadRecoveryCodes: () => utils.downloadFile('smartplanner-codigos-de-recuperacao.txt', codesText(), 'text/plain;charset=utf-8'),
        copyRecoveryCodes: async () => {
            try {
                await navigator.clipboard.writeText(codesText());
                showToast('Códigos copiados. Cole-os em um local seguro.', 'success');
            } catch {
                showToast('Não foi possível copiar automaticamente. Use "Baixar .txt".', 'warning');
            }
        },
        recoveryContinue: () => {
            $('recoveryModal').classList.add('hidden');
            pendingCodes = [];
            const cb = onCodesContinue;
            onCodesContinue = null;
            if (cb) cb();
        },

        openAccountModal,
        closeAccountModal: () => $('accountModal').classList.add('hidden'),

        accountChangePassword: async (form) => {
            const current = $('accountCurrentPassword').value;
            const next = $('accountNewPassword').value;
            const user = Repository.getUser();
            if (!current) return accountMessage('Informe a senha atual.', 'error');
            const pErr = passwordError(next, user && user.username);
            if (pErr) return accountMessage(pErr, 'error');
            if (next !== $('accountNewPassword2').value) return accountMessage('As novas senhas não conferem.', 'error');
            setBusy(form, true, 'Salvando…');
            try {
                const r = await Repository.changePassword(current, next);
                if (!r.ok) return accountMessage(r.body.error || 'Não foi possível trocar a senha.', 'error');
                form.reset();
                accountMessage('Senha alterada. As outras sessões foram encerradas.');
            } catch {
                accountMessage('Servidor indisponível.', 'error');
            } finally {
                setBusy(form, false);
            }
        },

        accountRegenerateCodes: async (form) => {
            const password = $('accountCodesPassword').value;
            if (!password) return accountMessage('Confirme sua senha.', 'error');
            setBusy(form, true, 'Gerando…');
            try {
                const r = await Repository.regenerateRecoveryCodes(password);
                if (!r.ok) return accountMessage(r.body.error || 'Não foi possível gerar os códigos.', 'error');
                form.reset();
                $('accountModal').classList.add('hidden');
                showRecoveryCodes(r.body.recoveryCodes, () => openAccountModal());
            } catch {
                accountMessage('Servidor indisponível.', 'error');
            } finally {
                setBusy(form, false);
            }
        },

        logout: async () => {
            if (Repository.hasPendingChanges()) {
                await Repository.flush();
                if (Repository.hasPendingChanges()) {
                    const choice = await SP.UI.modals.confirm({
                        title: 'Há alterações não salvas',
                        message: 'Algumas alterações ainda não chegaram ao servidor (ele parece estar indisponível). Se sair agora, elas serão perdidas.',
                        confirmLabel: 'Sair mesmo assim',
                        cancelLabel: 'Continuar na conta',
                        danger: true
                    });
                    if (choice !== 'confirm') return;
                }
            }
            await Repository.logout();
            window.location.reload();
        }
    });

    SP.UI.auth = { showAuthScreen, hideAuthScreen, showRecoveryCodes, refreshAccountButton, openAccountModal };
})();
