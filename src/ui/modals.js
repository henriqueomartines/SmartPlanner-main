/**
 * @fileoverview Diálogos: criar/editar atividade, confirmação, conflito de versões,
 * consentimento LGPD, Central de Privacidade e ações de dados (importar/exportar/restaurar).
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Scheduler, Scoring, Gamification, Repository, Ids, Validation, Calendar } = SP;
    const { utils, store, actions, state } = SP.UI;
    const { escapeHtml, showToast, todayIso, formatDayLabel } = utils;
    const { commit, findTask } = store;

    const $ = (id) => document.getElementById(id);
    const show = (id) => $(id)?.classList.remove('hidden');
    const hide = (id) => $(id)?.classList.add('hidden');
    const isOpen = (id) => $(id) && !$(id).classList.contains('hidden');

    // =====================================================================
    // DIÁLOGO DE CONFIRMAÇÃO GENÉRICO
    // =====================================================================
    let confirmResolver = null;

    /**
     * @param {Object} opts
     * @param {string} opts.title
     * @param {string} opts.message
     * @param {string} [opts.confirmLabel]
     * @param {string} [opts.cancelLabel]
     * @param {string} [opts.extraLabel] - terceira opção (ex.: "Exportar antes")
     * @param {boolean} [opts.danger]
     * @returns {Promise<'confirm'|'extra'|'cancel'>}
     */
    function confirmDialog(opts) {
        if (confirmResolver) confirmResolver('cancel');
        $('confirmTitle').textContent = opts.title;
        $('confirmMessage').textContent = opts.message;
        const ok = $('confirmOk');
        ok.textContent = opts.confirmLabel || 'Confirmar';
        ok.className = `px-4 py-2 rounded-xl font-semibold text-white transition ${opts.danger ? 'bg-rose-700 hover:bg-rose-800' : 'bg-brand-600 hover:bg-brand-700'}`;
        $('confirmCancel').textContent = opts.cancelLabel || 'Cancelar';
        const extra = $('confirmExtra');
        extra.textContent = opts.extraLabel || '';
        extra.classList.toggle('hidden', !opts.extraLabel);
        show('confirmDialog');
        return new Promise((resolve) => { confirmResolver = resolve; });
    }

    function resolveConfirm(value) {
        hide('confirmDialog');
        const r = confirmResolver;
        confirmResolver = null;
        if (r) r(value);
    }

    // =====================================================================
    // MODAL DE ATIVIDADE
    // =====================================================================
    function modalDay() {
        const v = $('taskScheduledDate')?.value;
        return Validation.isValidDate(v) ? v : state.ui.selectedDay;
    }

    function openTaskModal({ task = null, startTime = null, duration = null, day = null } = {}) {
        state.ui.editingTaskId = task ? task.id : null;
        state.ui.modalSubtasks = task ? task.subtasks.map((s) => ({ ...s })) : [];
        $('taskModalForm').reset();

        $('modalTitleHeading').textContent = task ? 'Editar Atividade' : 'Nova Atividade';
        $('taskTitle').value = task ? task.title : '';
        $('taskDescription').value = task ? task.description || '' : '';
        $('taskCategory').value = task ? task.category : 'Acadêmico';
        $('taskDeadline').value = task ? task.deadline : todayIso();
        $('taskDuration').value = String(task ? task.duration : (duration || 60));
        $('taskUrgency').value = String(task ? task.urgency : 3.5);
        $('taskImportance').value = String(task ? task.importance : 4);
        const fixed = task ? Boolean(task.isFixed) : Boolean(startTime);
        $('taskIsFixed').checked = fixed;
        $('taskStartTime').value = task ? task.startTime || '' : (startTime || '');
        $('taskScheduledDate').value = task && task.scheduledDate ? task.scheduledDate : (day || state.ui.selectedDay);

        toggleFixedWrapper();
        updateLivePreview();
        renderModalSubtasks();
        validateConflictLive();
        show('taskModal');
        setTimeout(() => $('taskTitle')?.focus(), 40);
    }

    function closeTaskModal() {
        hide('taskModal');
        state.ui.editingTaskId = null;
        state.ui.modalSubtasks = [];
    }

    function toggleFixedWrapper() {
        $('fixedTimeInputWrapper')?.classList.toggle('hidden', !$('taskIsFixed')?.checked);
        if ($('taskIsFixed')?.checked && !$('taskStartTime').value) {
            const suggestion = Scheduler.findNextFreeSlot(state.tasks, Number($('taskDuration').value) || 60, { ...state.settings, date: modalDay() }, state.ui.editingTaskId);
            if (suggestion) $('taskStartTime').value = suggestion;
        }
    }

    function updateLivePreview() {
        const u = parseFloat($('taskUrgency')?.value || '3.5');
        const i = parseFloat($('taskImportance')?.value || '4');
        const deadline = $('taskDeadline')?.value;
        const duration = parseInt($('taskDuration')?.value || '60', 10);
        $('modalUrgencyLabel').textContent = u.toFixed(1).replace('.', ',');
        $('modalImportanceLabel').textContent = i.toFixed(1).replace('.', ',');

        const quad = Scoring.classifyEisenhower({ urgency: u, importance: i });
        const sb = Scoring.calculatePriorityScore({ urgency: u, importance: i, deadline, duration }, {
            userEnergy: state.settings.userEnergy,
            includeFocusBonus: state.settings.includeFocusBonus === true
        });
        const xp = Gamification.calculateTaskXp({ urgency: u, importance: i, duration, deadline, subtasks: state.ui.modalSubtasks });
        $('modalQuadrantPreviewBadge').innerHTML = `
            <span><strong>${quad.code} (${escapeHtml(quad.title)})</strong> • RN-01 ${utils.formatScore(sb.baseScore)}${sb.focusBonus ? ` (+${utils.formatScore(sb.focusBonus)})` : ''}</span>
            <span class="font-mono-code font-bold text-indigo-600"><i class="fa-solid fa-bolt text-amber-500 mr-0.5"></i>+${xp.totalPotentialXp} XP</span>`;
    }

    function validateConflictLive() {
        const alertEl = $('modalConflictAlert');
        const submitBtn = $('modalSaveSubmitBtn');
        const fixed = $('taskIsFixed')?.checked;
        const startTime = $('taskStartTime')?.value;
        const duration = Number($('taskDuration')?.value || 60);

        if (!fixed || !startTime) {
            alertEl.classList.add('hidden');
            submitBtn.disabled = false;
            return { hasConflict: false };
        }
        const day = modalDay();
        const check = Scheduler.checkScheduleConflict(startTime, duration, state.tasks, state.ui.editingTaskId, day);
        if (check.hasConflict) {
            const c = check.conflicts[0];
            const suggested = Scheduler.findNextFreeSlot(state.tasks, duration, { ...state.settings, date: day }, state.ui.editingTaskId);
            alertEl.classList.remove('hidden');
            alertEl.innerHTML = `
                <div>Conflito com <strong>"${escapeHtml(c.title)}"</strong> (${c.startTime}–${c.endTime}) em ${escapeHtml(formatDayLabel(day).toLowerCase())}.</div>
                ${suggested ? `<button type="button" data-action="applySuggestedSlot" data-time="${suggested}" class="mt-1.5 bg-rose-700 hover:bg-rose-800 text-white text-[11px] font-semibold px-2.5 py-1 rounded">Usar próximo horário livre (${suggested})</button>` : '<div class="mt-1">Não há outro horário livre com essa duração neste dia.</div>'}`;
            submitBtn.disabled = true;
        } else {
            alertEl.classList.add('hidden');
            submitBtn.disabled = false;
        }
        return check;
    }

    function renderModalSubtasks() {
        const ul = $('manualSubtaskList');
        if (!ul) return;
        ul.innerHTML = state.ui.modalSubtasks.map((st, idx) => `
            <li class="flex items-center justify-between gap-2 bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
                <span class="truncate text-slate-700 ${st.done ? 'line-through text-slate-400' : ''}">${escapeHtml(st.title)}</span>
                <button type="button" data-action="removeModalSubtask" data-index="${idx}" class="text-slate-500 hover:text-rose-600 ml-2 flex-shrink-0" aria-label="Remover subtarefa &quot;${escapeHtml(st.title)}&quot;">
                    <i class="fa-solid fa-xmark"></i>
                </button>
            </li>`).join('');
    }

    function saveTaskModal() {
        const title = $('taskTitle').value.trim().slice(0, Validation.LIMITS.titleMax);
        if (!title) {
            $('taskTitle').focus();
            return;
        }
        const deadline = $('taskDeadline').value;
        if (!Validation.isValidDate(deadline)) {
            showToast('Informe um prazo válido.', 'warning');
            $('taskDeadline').focus();
            return;
        }
        const duration = Math.round(Math.max(5, Math.min(720, parseInt($('taskDuration').value, 10) || 60)));
        const fixed = $('taskIsFixed').checked;
        const startInput = $('taskStartTime').value;
        if (fixed && !Validation.isValidTime(startInput)) {
            showToast('Informe o horário de início do compromisso fixo.', 'warning');
            $('taskStartTime').focus();
            return;
        }
        if (fixed && validateConflictLive().hasConflict) return;

        const editing = state.ui.editingTaskId ? findTask(state.ui.editingTaskId) : null;
        let startTime = null;
        let scheduledDate = null;
        let keptSlotLost = false;

        if (fixed) {
            startTime = startInput;
            scheduledDate = modalDay();
        } else if (editing && editing.startTime && editing.scheduledDate) {
            // Flexível já agendada: mantém o horário (recalculando o fim) se ainda couber
            const check = Scheduler.checkScheduleConflict(editing.startTime, duration, state.tasks, editing.id, editing.scheduledDate);
            if (check.hasConflict) {
                keptSlotLost = true;
            } else {
                startTime = editing.startTime;
                scheduledDate = editing.scheduledDate;
            }
        }

        const fields = Validation.sanitizeTask({
            id: editing ? editing.id : Ids.newId('task'),
            title,
            description: $('taskDescription').value,
            category: $('taskCategory').value,
            deadline,
            duration,
            urgency: $('taskUrgency').value,
            importance: $('taskImportance').value,
            isFixed: fixed,
            startTime,
            scheduledDate,
            completed: editing ? editing.completed : false,
            completedAt: editing ? editing.completedAt : null,
            actualMinutes: editing ? editing.actualMinutes : 0,
            studyMethod: editing ? editing.studyMethod : null,
            subtasks: state.ui.modalSubtasks
        });

        const ok = commit(editing ? `Editar "${title}"` : `Criar "${title}"`, (s) => {
            if (editing) {
                const idx = s.tasks.findIndex((t) => t.id === editing.id);
                if (idx >= 0) s.tasks[idx] = fields;
            } else {
                s.tasks.push(fields);
            }
        });
        if (!ok) return;
        closeTaskModal();
        if (keptSlotLost) {
            showToast('Com a nova duração o horário anterior não cabe mais; a atividade ficou sem horário. Use "Organizar Dia".', 'warning', true);
        } else {
            showToast('Atividade salva!', 'success', true);
        }
    }

    // =====================================================================
    // CONSENTIMENTO E CENTRAL DE PRIVACIDADE (LGPD)
    // =====================================================================
    function openConsent() {
        hide('consentDeclinedNotice');
        show('consentModal');
    }

    function openPrivacyCenter() {
        const data = Repository.describeStoredData(state);
        const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };
        set('privacyTaskCount', String(data.taskCount));
        set('privacySubtaskCount', String(data.subtaskCount));
        set('privacyDescCount', String(data.withDescription));
        set('privacyXpCount', String(data.xpEventCount));
        set('privacyLocations', data.locations.join(' + '));
        set('privacyPolicyVersion', data.policyVersion);
        set('privacyConsentDate', data.consent && data.consent.acceptedAt
            ? new Date(data.consent.acceptedAt).toLocaleString('pt-BR')
            : 'não registrado');
        const retention = $('privacyRetention');
        if (retention) retention.value = String(state.settings.retentionDays || 0);

        const accountMode = Repository.getMode() === 'server';
        set('privEraseTitle', accountMode
            ? 'Excluir minha conta e todos os dados (Art. 18, VI e IX)'
            : 'Revogar consentimento e apagar tudo (Art. 18, VI e IX)');
        set('privEraseDesc', accountMode
            ? 'Exclui sua conta, todas as atividades, subtarefas, preferências, histórico de XP e o registro de consentimento do banco deste computador, com sobrescrita segura. A ação não pode ser desfeita. Exporte antes se quiser guardar uma cópia.'
            : 'Apaga definitivamente todas as atividades, subtarefas, preferências, histórico de XP e o registro de consentimento deste navegador. A ação não pode ser desfeita. Exporte antes se quiser guardar uma cópia.');
        set('eraseRequestBtn', accountMode ? 'Excluir minha conta…' : 'Apagar todos os meus dados…');
        $('erasePasswordWrap')?.classList.toggle('hidden', !accountMode);
        if ($('erasePassword')) $('erasePassword').value = '';

        hide('accountModal');
        hide('eraseConfirmBox');
        show('eraseRequestBtn');
        show('privacyCenterModal');
    }

    function exportJson() {
        const json = Repository.exportToJson(state);
        utils.downloadFile(`smartplanner-${todayIso()}.json`, json, 'application/json;charset=utf-8');
        showToast('Arquivo JSON exportado. Guarde-o com cuidado: ele contém suas atividades.', 'success');
    }

    /** Aplica a política de retenção (pode ser chamada na inicialização). */
    function applyRetention({ silent = false } = {}) {
        const days = Number(state.settings.retentionDays) || 0;
        if (!days) return 0;
        const { removed } = Calendar.purgeExpiredTasks(state.tasks, days);
        if (removed > 0) {
            commit(null, (s) => { s.tasks = Calendar.purgeExpiredTasks(s.tasks, days).tasks; });
            if (!silent) showToast(`${removed} atividade(s) concluída(s) há mais de ${days} dias foram excluídas (política de retenção).`, 'info');
        }
        return removed;
    }

    // =====================================================================
    // AÇÕES
    // =====================================================================
    actions.register({
        confirmResolve: (el) => resolveConfirm(el.getAttribute('data-value')),
        confirmBackdrop: () => resolveConfirm('cancel'),

        // ---- Atividade
        openNewTaskModal: () => openTaskModal(),
        openNewTaskAtSlot: (el) => openTaskModal({
            startTime: el.getAttribute('data-start'),
            duration: Number(el.getAttribute('data-duration')) || 60,
            day: state.ui.selectedDay
        }),
        openEditTaskModal: (el) => {
            const task = findTask(el.getAttribute('data-id'));
            if (task) openTaskModal({ task });
        },
        closeTaskModal,
        modalFixedToggled: () => { toggleFixedWrapper(); validateConflictLive(); },
        modalScheduleChanged: () => { validateConflictLive(); updateLivePreview(); },
        modalPreviewChanged: updateLivePreview,
        setModalDurationPreset: (el) => {
            $('taskDuration').value = el.getAttribute('data-minutes');
            validateConflictLive();
            updateLivePreview();
        },
        applySuggestedSlot: (el) => {
            $('taskStartTime').value = el.getAttribute('data-time');
            validateConflictLive();
            $('taskStartTime').focus();
        },
        addModalSubtask: () => {
            const input = $('manualSubtaskInput');
            const title = (input.value || '').trim().slice(0, Validation.LIMITS.titleMax);
            if (!title) { input.focus(); return; }
            if (state.ui.modalSubtasks.length >= Validation.LIMITS.subtasksMax) {
                showToast(`Limite de ${Validation.LIMITS.subtasksMax} subtarefas por atividade.`, 'warning');
                return;
            }
            state.ui.modalSubtasks.push({ id: Ids.newId('sub'), title, done: false });
            input.value = '';
            renderModalSubtasks();
            updateLivePreview();
            input.focus();
        },
        removeModalSubtask: (el) => {
            state.ui.modalSubtasks.splice(Number(el.getAttribute('data-index')), 1);
            renderModalSubtasks();
            updateLivePreview();
            $('manualSubtaskInput')?.focus();
        },
        saveTaskModal,

        // ---- Ajuda
        openHelpModal: () => show('helpModal'),
        closeHelpModal: () => hide('helpModal'),

        // ---- Consentimento
        acceptPrivacyConsent: async () => {
            if (Repository.getMode() === 'server') {
                // Política atualizada: renova o consentimento registrado na conta
                const r = await Repository.recordConsent().catch(() => null);
                if (!r || !r.ok) {
                    showToast('Não foi possível registrar o consentimento. Verifique o servidor e tente de novo.', 'error');
                    return;
                }
            } else {
                Repository.saveConsent();
            }
            hide('consentModal');
            store.persist();
            showToast('Preferências de privacidade registradas.', 'success');
        },
        declinePrivacyConsent: () => show('consentDeclinedNotice'),

        // ---- Central de privacidade
        openPrivacyCenter,
        closePrivacyCenter: () => hide('privacyCenterModal'),
        exportJson,
        setRetention: (el) => {
            const days = Number(el.value) || 0;
            commit(null, (s) => { s.settings = Validation.sanitizeSettings({ ...s.settings, retentionDays: days }); });
            if (days) applyRetention();
            else showToast('Retenção automática desativada.', 'info');
        },
        requestEraseAllData: () => {
            show('eraseConfirmBox');
            hide('eraseRequestBtn');
            (Repository.getMode() === 'server' ? $('erasePassword') : $('eraseConfirmBtn'))?.focus();
        },
        cancelEraseAllData: () => {
            hide('eraseConfirmBox');
            show('eraseRequestBtn');
            $('eraseRequestBtn')?.focus();
        },
        confirmEraseAllData: async () => {
            const btn = $('eraseConfirmBtn');
            const accountMode = Repository.getMode() === 'server';
            const password = $('erasePassword') ? $('erasePassword').value : '';
            if (accountMode && !password) {
                showToast('Confirme sua senha para excluir a conta.', 'warning');
                $('erasePassword')?.focus();
                return;
            }
            btn.disabled = true;
            try {
                SP.UI.timer && SP.UI.timer.reset({ silent: true });
                await Repository.eraseAllPersonalData({ password });
                state.undoStack = [];
                window.location.reload();
            } catch (err) {
                btn.disabled = false;
                if (err.field === 'password') {
                    $('erasePassword').value = '';
                    $('erasePassword').focus();
                    showToast('Senha incorreta. A conta não foi excluída.', 'error');
                } else {
                    showToast(`Não foi possível apagar os dados: ${err.message}`, 'error');
                }
            }
        },

        // ---- Dados
        triggerImportJson: () => $('importJsonInput')?.click(),
        importFileChosen: async (el) => {
            const file = el.files && el.files[0];
            el.value = '';
            if (!file) return;
            if (file.size > 5 * 1024 * 1024) {
                showToast('Arquivo muito grande (máximo de 5 MB).', 'error');
                return;
            }
            let imported;
            try {
                imported = Repository.parseImportedJson(await file.text());
            } catch (err) {
                showToast(`Não foi possível importar: ${err.message}`, 'error');
                return;
            }
            const choice = await confirmDialog({
                title: `Importar ${imported.tasks.length} atividade(s)?`,
                message: 'Você pode SUBSTITUIR toda a agenda atual pelo arquivo ou ADICIONAR as atividades do arquivo às que já existem.',
                confirmLabel: 'Substituir tudo',
                extraLabel: 'Adicionar às atuais',
                danger: true
            });
            if (choice === 'cancel') return;
            if (choice === 'confirm') {
                commit('Importar JSON (substituir)', (s) => {
                    s.tasks = imported.tasks;
                    if (imported.settings) s.settings = imported.settings;
                    s.xpLedger = imported.xpLedger || Gamification.buildLedgerFromTasks(imported.tasks);
                });
                showToast(`${imported.tasks.length} atividades importadas (agenda substituída).`, 'success', true);
            } else {
                commit('Importar JSON (adicionar)', (s) => {
                    const used = new Set(s.tasks.map((t) => t.id));
                    const incoming = imported.tasks.map((t) => (used.has(t.id) ? { ...t, id: Ids.newId('task') } : t));
                    s.tasks.push(...incoming);
                });
                showToast(`${imported.tasks.length} atividades adicionadas à agenda.`, 'success', true);
            }
        },
        resetDemo: async () => {
            const choice = await confirmDialog({
                title: 'Restaurar a demonstração?',
                message: 'Todas as suas atividades e o seu XP serão substituídos pelos dados fictícios de demonstração. Você pode exportar uma cópia antes.',
                confirmLabel: 'Restaurar',
                extraLabel: 'Exportar e restaurar',
                danger: true
            });
            if (choice === 'cancel') return;
            if (choice === 'extra') exportJson();
            const demo = Repository.demoState();
            commit('Restaurar Demo', (s) => {
                s.tasks = demo.tasks;
                s.settings = demo.settings;
                s.xpLedger = demo.xpLedger;
            });
            showToast('Dados de demonstração restaurados.', 'info', true);
        },

        // ---- Foco / energia
        energyInput: (el) => { $('energyLabel').textContent = `${el.value}%`; },
        energyCommit: (el) => {
            const value = Number(el.value);
            if (value === state.settings.userEnergy) return;
            commit(null, (s) => { s.settings = Validation.sanitizeSettings({ ...s.settings, userEnergy: value }); });
        },
        toggleFocusBonus: (el) => {
            commit(null, (s) => { s.settings = Validation.sanitizeSettings({ ...s.settings, includeFocusBonus: el.checked }); });
            showToast(el.checked
                ? 'Ajuste por nível de foco ativado (extensão: a ordem considera sua energia).'
                : 'Ajuste desativado: o Score segue exatamente a Equação (1) do artigo.', 'info');
        }
    });

    /** Reflete as configurações de foco/energia na barra lateral. */
    store.registerRenderer(() => {
        const energy = $('energyRange');
        if (energy && document.activeElement !== energy) energy.value = String(state.settings.userEnergy);
        const label = $('energyLabel');
        if (label) label.textContent = `${state.settings.userEnergy}%`;
        const toggle = $('focusBonusToggle');
        if (toggle) toggle.checked = state.settings.includeFocusBonus === true;
        if (energy) energy.disabled = state.settings.includeFocusBonus !== true;
        $('energyBlock')?.classList.toggle('opacity-50', state.settings.includeFocusBonus !== true);
    });

    SP.UI.modals = {
        confirm: confirmDialog,
        resolveConfirm,
        openConsent,
        openPrivacyCenter,
        closeTaskModal,
        applyRetention,
        isOpen,
        hide
    };
})();
