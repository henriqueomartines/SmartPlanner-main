/**
 * @fileoverview Módulo de Acessibilidade do SmartPlanner (WCAG 2.2 AA + eMAG 3.1).
 *
 * Carregado no <head> para aplicar as preferências ANTES da primeira pintura
 * (evita "piscar" a tela clara para quem usa alto contraste).
 *
 * Recursos:
 *  - Tamanho do texto (A- / A / A+), de 90% a 200%;
 *  - Alto contraste (padrão gov.br);
 *  - Modos de visão de cores: vermelho-verde (protanopia/deuteranopia),
 *    azul-amarelo (tritanopia) e monocromático (acromatopsia);
 *  - Fonte de alta legibilidade (Atkinson Hyperlegible) com espaçamento ampliado;
 *  - Sublinhar links, reduzir animações;
 *  - Atalhos de navegação do eMAG (Alt+1 conteúdo, Alt+2 menu, Alt+3 busca, Alt+4 acessibilidade);
 *  - Gestão de foco em diálogos (foco inicial, Tab preso no diálogo, retorno do foco ao fechar);
 *  - Associação automática de <label> a campos e ícones decorativos ocultos de leitores de tela.
 *
 * Preferências ficam apenas no navegador (localStorage), sem dados pessoais.
 */
(function () {
    'use strict';

    const PREF_KEY = 'smartplanner_a11y';
    const FONT_STEPS = [0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
    const CVD_MODES = ['none', 'red-green', 'blue-yellow', 'mono'];

    const DEFAULTS = {
        fontScale: 1,
        highContrast: false,
        cvd: 'none',
        readable: false,
        underline: false,
        reduceMotion: false
    };

    /** Paletas usadas nos gráficos (Chart.js), coerentes com accessibility.css. */
    const CHART_PALETTES = {
        none: {
            categories: { 'Acadêmico': '#2563eb', 'Trabalho': '#6366f1', 'Pessoal': '#10b981', 'Geral': '#64748b' },
            planned: '#93c5fd', executed: '#2563eb',
            bubble: 'rgba(37, 99, 235, 0.65)', bubbleBorder: '#1d4ed8',
            threshold: '#f43f5e', grid: '#f1f5f9', text: '#475569', border: '#ffffff'
        },
        'red-green': {
            categories: { 'Acadêmico': '#0072B2', 'Trabalho': '#CC79A7', 'Pessoal': '#009E73', 'Geral': '#7a7a7a' },
            planned: '#56B4E9', executed: '#0072B2',
            bubble: 'rgba(0, 114, 178, 0.7)', bubbleBorder: '#003f63',
            threshold: '#D55E00', grid: '#e5e7eb', text: '#374151', border: '#ffffff'
        },
        'blue-yellow': {
            categories: { 'Acadêmico': '#0077BB', 'Trabalho': '#EE7733', 'Pessoal': '#009988', 'Geral': '#888888' },
            planned: '#33BBEE', executed: '#0077BB',
            bubble: 'rgba(0, 119, 187, 0.7)', bubbleBorder: '#004a75',
            threshold: '#CC3311', grid: '#e5e7eb', text: '#374151', border: '#ffffff'
        },
        mono: {
            categories: { 'Acadêmico': '#111111', 'Trabalho': '#555555', 'Pessoal': '#999999', 'Geral': '#cccccc' },
            planned: '#bbbbbb', executed: '#333333',
            bubble: 'rgba(40, 40, 40, 0.65)', bubbleBorder: '#000000',
            threshold: '#000000', grid: '#e5e5e5', text: '#222222', border: '#ffffff'
        },
        contrast: {
            categories: { 'Acadêmico': '#ffff00', 'Trabalho': '#00ffff', 'Pessoal': '#ffffff', 'Geral': '#ff80ff' },
            planned: '#ffffff', executed: '#ffff00',
            bubble: 'rgba(255, 255, 0, 0.85)', bubbleBorder: '#ffffff',
            threshold: '#00ffff', grid: '#555555', text: '#ffffff', border: '#000000'
        }
    };

    let prefs = loadPrefs();
    const lastFocusBeforeDialog = new WeakMap();

    function loadPrefs() {
        try {
            const raw = localStorage.getItem(PREF_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            const merged = { ...DEFAULTS, ...parsed };
            if (!CVD_MODES.includes(merged.cvd)) merged.cvd = 'none';
            if (!FONT_STEPS.includes(merged.fontScale)) merged.fontScale = 1;
            return merged;
        } catch {
            return { ...DEFAULTS };
        }
    }

    function savePrefs() {
        try {
            localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
        } catch { /* armazenamento indisponível: a preferência vale só nesta sessão */ }
    }

    function applyPrefs() {
        const html = document.documentElement;
        html.style.setProperty('--a11y-font-scale', String(prefs.fontScale));
        html.toggleAttribute('data-font-scale-large', prefs.fontScale >= 1.3);
        html.classList.toggle('a11y-contrast', prefs.highContrast);
        html.classList.toggle('a11y-readable', prefs.readable);
        html.classList.toggle('a11y-underline', prefs.underline);
        html.classList.toggle('a11y-reduce-motion', prefs.reduceMotion || prefersReducedMotion());
        if (prefs.cvd === 'none') html.removeAttribute('data-cvd');
        else html.setAttribute('data-cvd', prefs.cvd);

        if (typeof window.CustomEvent === 'function' && document.readyState !== 'loading') {
            window.dispatchEvent(new CustomEvent('smartplanner:a11y-change', { detail: { ...prefs } }));
        }
        updatePanelUI();
    }

    function prefersReducedMotion() {
        return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function update(partial, message) {
        prefs = { ...prefs, ...partial };
        savePrefs();
        applyPrefs();
        if (message) announce(message);
    }

    // ---------------------------------------------------------------------
    // Ações do painel
    // ---------------------------------------------------------------------
    function changeFontSize(direction) {
        let idx = FONT_STEPS.indexOf(prefs.fontScale);
        if (idx < 0) idx = 1;
        if (direction === 0) idx = 1;
        else idx = Math.max(0, Math.min(FONT_STEPS.length - 1, idx + direction));
        update({ fontScale: FONT_STEPS[idx] }, `Tamanho do texto: ${Math.round(FONT_STEPS[idx] * 100)}%`);
    }

    function toggle(key) {
        const labels = {
            highContrast: 'Alto contraste',
            readable: 'Fonte de alta legibilidade',
            underline: 'Sublinhar links',
            reduceMotion: 'Reduzir animações'
        };
        const next = !prefs[key];
        update({ [key]: next }, `${labels[key] || key} ${next ? 'ativado' : 'desativado'}`);
    }

    function setColorVision(mode) {
        if (!CVD_MODES.includes(mode)) return;
        const names = {
            none: 'Cores padrão',
            'red-green': 'Modo vermelho-verde (protanopia e deuteranopia)',
            'blue-yellow': 'Modo azul-amarelo (tritanopia)',
            mono: 'Modo monocromático'
        };
        update({ cvd: mode }, `${names[mode]} ativado`);
    }

    function resetAll() {
        prefs = { ...DEFAULTS };
        savePrefs();
        applyPrefs();
        announce('Preferências de acessibilidade restauradas para o padrão');
    }

    function getChartPalette() {
        if (prefs.highContrast) return CHART_PALETTES.contrast;
        const base = CHART_PALETTES[prefs.cvd] || CHART_PALETTES.none;
        if (!document.documentElement.classList.contains('dark-theme')) return base;
        // Modo noturno: grade, textos e bordas escuros; cores de dados um pouco mais luminosas.
        const darkOverrides = {
            none: { planned: '#3b5b8f', executed: '#60a5fa', bubble: 'rgba(96, 165, 250, 0.7)', bubbleBorder: '#93c5fd', threshold: '#fb7185',
                categories: { 'Acadêmico': '#3b82f6', 'Trabalho': '#818cf8', 'Pessoal': '#34d399', 'Geral': '#64748b' } },
            mono: { planned: '#555555', executed: '#d4d4d4', bubble: 'rgba(220, 220, 220, 0.7)', bubbleBorder: '#ffffff', threshold: '#ffffff',
                categories: { 'Acadêmico': '#f5f5f5', 'Trabalho': '#b5b5b5', 'Pessoal': '#7a7a7a', 'Geral': '#4a4a4a' } }
        };
        return { ...base, ...(darkOverrides[prefs.cvd] || {}), grid: '#26334a', text: '#b9c5d6', border: '#131c2e' };
    }

    function getPrefs() {
        return { ...prefs };
    }

    /** Define várias preferências de uma vez (usado pelo modo Apresentação para demonstrar e restaurar). */
    function setPrefs(partial) {
        const next = { ...partial };
        if ('cvd' in next && !CVD_MODES.includes(next.cvd)) delete next.cvd;
        if ('fontScale' in next && !FONT_STEPS.includes(next.fontScale)) delete next.fontScale;
        for (const key of Object.keys(next)) {
            if (!(key in DEFAULTS)) delete next[key];
        }
        update(next);
    }

    // ---------------------------------------------------------------------
    // Painel (UI)
    // ---------------------------------------------------------------------
    function openPanel() {
        const panel = document.getElementById('a11yPanel');
        if (!panel) return;
        updatePanelUI();
        panel.classList.remove('hidden');
    }

    function closePanel() {
        document.getElementById('a11yPanel')?.classList.add('hidden');
    }

    function updatePanelUI() {
        if (typeof document === 'undefined' || !document.getElementById) return;
        const pct = document.getElementById('a11yFontPct');
        if (pct) pct.textContent = `${Math.round(prefs.fontScale * 100)}%`;

        const setPressed = (id, on) => {
            const el = document.getElementById(id);
            if (el) el.setAttribute('aria-pressed', on ? 'true' : 'false');
        };
        setPressed('a11yToggleContrast', prefs.highContrast);
        setPressed('a11yToggleReadable', prefs.readable);
        setPressed('a11yToggleUnderline', prefs.underline);
        setPressed('a11yToggleMotion', prefs.reduceMotion);

        document.querySelectorAll('[data-cvd-option]').forEach((el) => {
            el.setAttribute('aria-checked', el.getAttribute('data-cvd-option') === prefs.cvd ? 'true' : 'false');
        });

        const dec = document.getElementById('a11yFontDec');
        const inc = document.getElementById('a11yFontInc');
        if (dec) dec.disabled = prefs.fontScale <= FONT_STEPS[0];
        if (inc) inc.disabled = prefs.fontScale >= FONT_STEPS[FONT_STEPS.length - 1];
    }

    // ---------------------------------------------------------------------
    // Região de anúncio para leitores de tela (WCAG 4.1.3)
    // ---------------------------------------------------------------------
    function announce(message, assertive) {
        const el = document.getElementById(assertive ? 'a11yAlertRegion' : 'a11yLiveRegion');
        if (!el) return;
        el.textContent = '';
        setTimeout(() => { el.textContent = message; }, 40);
    }

    // ---------------------------------------------------------------------
    // Melhorias semânticas automáticas
    // ---------------------------------------------------------------------
    function hideDecorativeIcons(root) {
        (root || document).querySelectorAll('i[class*="fa-"]:not([aria-hidden])').forEach((icon) => {
            icon.setAttribute('aria-hidden', 'true');
        });
    }

    let autoLabelSeq = 0;
    function associateLabels(root) {
        (root || document).querySelectorAll('label:not([for])').forEach((label) => {
            if (label.querySelector('input, select, textarea')) return;
            let control = label.nextElementSibling;
            if (control && !control.matches('input, select, textarea')) {
                control = control.querySelector && control.querySelector('input, select, textarea');
            }
            if (!control) return;
            if (!control.id) control.id = `a11y-auto-${++autoLabelSeq}`;
            label.htmlFor = control.id;
        });
    }

    // ---------------------------------------------------------------------
    // Diálogos: foco inicial, Tab preso e retorno do foco (WCAG 2.4.3)
    // ---------------------------------------------------------------------
    const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    function isVisible(el) {
        return !el.classList.contains('hidden') && el.offsetParent !== null;
    }

    function getOpenDialogs() {
        return Array.from(document.querySelectorAll('[role="dialog"]')).filter((d) => !d.classList.contains('hidden'));
    }

    function focusFirstIn(dialog) {
        const preferred = dialog.querySelector('[autofocus], input:not([type="hidden"]):not([disabled]), select, textarea');
        const target = preferred && isVisible(preferred)
            ? preferred
            : Array.from(dialog.querySelectorAll(FOCUSABLE)).find(isVisible);
        if (target) target.focus();
    }

    function watchDialogs() {
        const observer = new MutationObserver((mutations) => {
            for (const m of mutations) {
                const dialog = m.target;
                if (!(dialog instanceof HTMLElement) || dialog.getAttribute('role') !== 'dialog') continue;
                const wasHidden = String(m.oldValue || '').split(/\s+/).includes('hidden');
                const isHidden = dialog.classList.contains('hidden');
                if (wasHidden && !isHidden) {
                    lastFocusBeforeDialog.set(dialog, document.activeElement);
                    setTimeout(() => focusFirstIn(dialog), 30);
                } else if (!wasHidden && isHidden) {
                    const prev = lastFocusBeforeDialog.get(dialog);
                    if (prev && typeof prev.focus === 'function' && document.contains(prev)) prev.focus();
                }
            }
        });
        document.querySelectorAll('[role="dialog"]').forEach((d) => {
            observer.observe(d, { attributes: true, attributeFilter: ['class'], attributeOldValue: true });
        });
    }

    function trapTab(e) {
        if (e.key !== 'Tab') return;
        const dialogs = getOpenDialogs();
        if (!dialogs.length) return;
        // O diálogo ativo é o de maior z-index (empate: o último no DOM).
        const z = (el) => parseInt(getComputedStyle(el).zIndex, 10) || 0;
        const dialog = dialogs.reduce((top, d) => (z(d) >= z(top) ? d : top), dialogs[0]);
        const items = Array.from(dialog.querySelectorAll(FOCUSABLE)).filter(isVisible);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (!dialog.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
        } else if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
        }
    }

    // ---------------------------------------------------------------------
    // Atalhos de navegação (eMAG 3.1, recomendação 1.5)
    // ---------------------------------------------------------------------
    function handleAccessKeys(e) {
        if (!e.altKey || e.ctrlKey || e.metaKey) return;
        const map = {
            '1': () => focusTarget('conteudo'),
            '2': () => focusTarget('menu-principal'),
            '3': () => {
                if (window.SmartPlannerApp) window.SmartPlannerApp.switchTab('dashboard');
                document.getElementById('searchTaskInput')?.focus();
            },
            '4': () => openPanel()
        };
        const action = map[e.key];
        if (action) {
            e.preventDefault();
            action();
        }
    }

    function focusTarget(id) {
        const el = document.getElementById(id);
        if (!el) return;
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
        el.focus();
        el.scrollIntoView({ block: 'start', behavior: prefs.reduceMotion ? 'auto' : 'smooth' });
    }

    // ---------------------------------------------------------------------
    // Inicialização
    // ---------------------------------------------------------------------
    // Modo noturno aplicado antes da primeira pintura (evita o "flash" de tela clara).
    try {
        if (localStorage.getItem('smartplanner_dark_mode') === '1') {
            document.documentElement.classList.add('dark-theme');
        }
    } catch { /* sem armazenamento */ }

    applyPrefs();

    if (window.matchMedia) {
        const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
        if (mq.addEventListener) mq.addEventListener('change', applyPrefs);
    }

    document.addEventListener('DOMContentLoaded', () => {
        hideDecorativeIcons();
        associateLabels();
        watchDialogs();
        applyPrefs();

        // Ícones criados dinamicamente (listas renderizadas via innerHTML).
        new MutationObserver((mutations) => {
            for (const m of mutations) {
                m.addedNodes.forEach((node) => {
                    if (node.nodeType === 1) hideDecorativeIcons(node);
                });
            }
        }).observe(document.body, { childList: true, subtree: true });

        document.addEventListener('keydown', (e) => {
            trapTab(e);
            handleAccessKeys(e);
            if (e.key === 'Escape') closePanel();
        });
    });

    window.SmartPlannerA11y = {
        openPanel,
        closePanel,
        changeFontSize,
        toggle,
        setColorVision,
        resetAll,
        getChartPalette,
        getPrefs,
        setPrefs,
        announce
    };

    // Ações declarativas (data-action) — registradas no despachante da interface (ui/core.js)
    const SP = (window.SmartPlanner = window.SmartPlanner || {});
    const a11yActions = {
        a11yOpen: () => openPanel(),
        a11yClose: () => closePanel(),
        a11yFont: (el) => changeFontSize(Number(el.getAttribute('data-delta'))),
        a11yToggle: (el) => toggle(el.getAttribute('data-key')),
        a11yVision: (el) => setColorVision(el.getAttribute('data-mode')),
        a11yReset: () => resetAll(),
        skipToContent: (el, e) => {
            if (e) e.preventDefault();
            focusTarget('conteudo');
        }
    };
    if (SP.pendingActions && typeof SP.pendingActions.push === 'function') SP.pendingActions.push(a11yActions);
    else SP.pendingActions = [a11yActions];
})();
