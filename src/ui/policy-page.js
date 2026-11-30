/**
 * Aplica, na página de Política de Privacidade, as preferências escolhidas no SmartPlanner
 * (tamanho da letra, alto contraste, fonte legível e tema). Carregado no <head> para evitar "piscar".
 */
(function () {
    'use strict';
    try {
        const html = document.documentElement;
        const a11y = JSON.parse(localStorage.getItem('smartplanner_a11y') || '{}');
        if (a11y.fontScale) html.style.setProperty('--a11y-font-scale', String(a11y.fontScale));
        if (a11y.highContrast) html.classList.add('a11y-contrast');
        if (a11y.readable) html.classList.add('a11y-readable');
        const dark = localStorage.getItem('smartplanner_dark_mode');
        if (dark === '1') html.classList.add('dark-theme');
        else if (dark === '0') html.classList.add('light-theme');
    } catch { /* sem preferências salvas */ }
})();
