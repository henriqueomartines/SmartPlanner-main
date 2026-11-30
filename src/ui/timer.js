/**
 * @fileoverview Cronômetro de Foco (Pomodoro / time-boxing) com XP.
 *
 *  - Conta pelo horário real de término (Date.now): não atrasa quando a aba fica em segundo
 *    plano (navegadores reduzem setInterval para ~1×/min em abas inativas);
 *  - A sessão sobrevive a recarregar a página (estado salvo no navegador);
 *  - Ao terminar: som curto, notificação do sistema (se permitida) e registro do foco;
 *  - Só minutos inteiros contam XP — clicar em "concluir" sem focar não rende nada.
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Gamification } = SP;
    const { utils, store, actions, state } = SP.UI;
    const { showToast } = utils;

    // Chave separada por conta (o cronômetro de uma pessoa não aparece para outra)
    const KEY_BASE = 'smartplanner_focus_timer';
    const key = () => SP.Repository.scopedKey(KEY_BASE);
    const DEFAULT_SECONDS = 25 * 60;
    const BASE_TITLE = document.title;

    let timer = { taskId: null, totalSec: DEFAULT_SECONDS, endsAt: null, remainingSec: DEFAULT_SECONDS, running: false };
    let intervalId = null;

    function save() {
        try {
            if (timer.taskId) localStorage.setItem(key(), JSON.stringify(timer));
            else localStorage.removeItem(key());
        } catch { /* sem armazenamento */ }
    }

    function load() {
        try {
            const raw = JSON.parse(localStorage.getItem(key()) || 'null');
            if (raw && typeof raw.taskId === 'string' && Number.isFinite(raw.totalSec)) {
                timer = {
                    taskId: raw.taskId,
                    totalSec: Math.max(60, Math.min(3600, raw.totalSec)),
                    endsAt: Number.isFinite(raw.endsAt) ? raw.endsAt : null,
                    remainingSec: Math.max(0, Math.min(3600, Number(raw.remainingSec) || 0)),
                    running: Boolean(raw.running)
                };
            }
        } catch { /* ignora estado corrompido */ }
    }

    function remaining() {
        if (timer.running && timer.endsAt) {
            return Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));
        }
        return timer.remainingSec;
    }

    function fmt(sec) {
        return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
    }

    function render() {
        const rem = remaining();
        const task = timer.taskId ? store.findTask(timer.taskId) : null;
        const display = document.getElementById('focusTimerDisplay');
        if (display) display.textContent = fmt(rem);
        const title = document.getElementById('focusTimerTaskTitle');
        if (title) title.textContent = task ? task.title : 'Sem tarefa ativa';
        const bar = document.getElementById('focusTimerProgressBar');
        const pct = Math.min(100, Math.round(((timer.totalSec - rem) / Math.max(1, timer.totalSec)) * 100));
        if (bar) bar.style.width = `${pct}%`;
        document.getElementById('focusTimerTrack')?.setAttribute('aria-valuenow', String(pct));

        const btn = document.getElementById('focusTimerToggleBtn');
        if (btn) {
            btn.innerHTML = timer.running ? '<i class="fa-solid fa-pause"></i>' : '<i class="fa-solid fa-play"></i>';
            btn.setAttribute('aria-label', timer.running ? 'Pausar cronômetro de foco' : 'Iniciar cronômetro de foco');
            btn.setAttribute('aria-pressed', timer.running ? 'true' : 'false');
        }
        document.title = timer.running ? `⏱ ${fmt(rem)} · ${BASE_TITLE}` : BASE_TITLE;
    }

    function stopInterval() {
        if (intervalId) clearInterval(intervalId);
        intervalId = null;
    }

    function tick() {
        if (!timer.running) return;
        if (remaining() <= 0) {
            finish({ auto: true });
            return;
        }
        render();
    }

    function startInterval() {
        stopInterval();
        intervalId = setInterval(tick, 1000);
    }

    function beep() {
        try {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) return;
            const ctx = new Ctx();
            [0, 0.25, 0.5].forEach((offset) => {
                const osc = ctx.createOscillator();
                const gain = ctx.createGain();
                osc.type = 'sine';
                osc.frequency.value = 880;
                gain.gain.setValueAtTime(0.0001, ctx.currentTime + offset);
                gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + offset + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + offset + 0.2);
                osc.connect(gain).connect(ctx.destination);
                osc.start(ctx.currentTime + offset);
                osc.stop(ctx.currentTime + offset + 0.22);
            });
            setTimeout(() => ctx.close(), 1200);
        } catch { /* áudio indisponível */ }
    }

    async function notify(title, body) {
        try {
            if (!('Notification' in window) || Notification.permission !== 'granted') return;
            const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
            if (reg && reg.showNotification) await reg.showNotification(title, { body, icon: 'icons/icon-192.png', tag: 'smartplanner-focus' });
            else new Notification(title, { body, icon: 'icons/icon-192.png', tag: 'smartplanner-focus' });
        } catch { /* notificações indisponíveis */ }
    }

    function askNotificationPermission() {
        try {
            if ('Notification' in window && Notification.permission === 'default') {
                Notification.requestPermission().catch(() => {});
            }
        } catch { /* ignora */ }
    }

    function start(taskId) {
        const task = store.findTask(taskId);
        if (!task) return;
        if (task.completed) {
            showToast('Esta atividade já está concluída.', 'info');
            return;
        }
        const minutes = Math.min(60, Math.max(5, Number(task.duration) || 25));
        timer = { taskId, totalSec: minutes * 60, endsAt: Date.now() + minutes * 60 * 1000, remainingSec: minutes * 60, running: true };
        save();
        startInterval();
        render();
        askNotificationPermission();
        showToast(`Foco iniciado: "${task.title}" (${minutes} min).`, 'info');
    }

    function toggle() {
        if (!timer.taskId) {
            const first = state.tasks.find((t) => !t.completed);
            if (!first) {
                showToast('Não há atividades pendentes para focar.', 'info');
                return;
            }
            start(first.id);
            return;
        }
        if (timer.running) {
            timer.remainingSec = remaining();
            timer.endsAt = null;
            timer.running = false;
            stopInterval();
        } else {
            timer.endsAt = Date.now() + timer.remainingSec * 1000;
            timer.running = true;
            startInterval();
        }
        save();
        render();
    }

    function reset({ silent = false } = {}) {
        stopInterval();
        timer = { taskId: null, totalSec: DEFAULT_SECONDS, endsAt: null, remainingSec: DEFAULT_SECONDS, running: false };
        save();
        render();
        if (!silent) utils.announce('Cronômetro reiniciado');
    }

    /**
     * Encerra a sessão e registra os minutos efetivamente focados.
     * @param {{auto?: boolean}} opts - auto = tempo esgotado
     */
    function finish({ auto = false } = {}) {
        const rem = remaining();
        const elapsedSec = Math.max(0, timer.totalSec - rem);
        const minutes = Math.floor(elapsedSec / 60);
        const taskId = timer.taskId;
        const task = taskId ? store.findTask(taskId) : null;
        stopInterval();

        if (!task) {
            reset({ silent: true });
            if (!auto) showToast('Inicie o cronômetro em uma atividade para registrar foco.', 'info');
            return;
        }
        if (minutes < 1) {
            reset({ silent: true });
            showToast('Sessões com menos de 1 minuto não contam XP.', 'warning');
            return;
        }

        let gained = 0;
        const ok = store.commit(`Registrar foco em "${task.title}"`, (s) => {
            const t = s.tasks.find((x) => x.id === taskId);
            if (t) t.actualMinutes = (Number(t.actualMinutes) || 0) + minutes;
            const r = Gamification.recordFocus(s.xpLedger, taskId, minutes);
            s.xpLedger = r.ledger;
            gained = r.xp;
        });
        reset({ silent: true });
        if (!ok) return;

        SP.UI.effects.xpPop(gained);
        const msg = `${minutes} min de foco em "${task.title}" (+${gained} XP).`;
        showToast(auto ? `⏰ Tempo esgotado! ${msg}` : `+${msg}`, 'success', true);
        if (auto) {
            beep();
            notify('Sessão de foco concluída', `${msg} Hora de uma pausa!`);
        }
    }

    function init() {
        load();
        if (timer.taskId && !store.findTask(timer.taskId)) {
            reset({ silent: true });
            return;
        }
        if (timer.running) {
            if (remaining() <= 0) finish({ auto: true });
            else startInterval();
        }
        render();
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') tick();
        });
    }

    actions.register({
        startFocusOnTask: (el) => start(el.getAttribute('data-id')),
        toggleFocusTimer: toggle,
        resetFocusTimer: () => reset(),
        completeFocusSession: () => finish({ auto: false })
    });

    // Atualiza o título da tarefa no cronômetro quando ela muda
    store.registerRenderer(render);

    SP.UI.timer = { init, start, toggle, reset, finish, remaining };
})();
