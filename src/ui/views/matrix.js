/**
 * @fileoverview Aba "Matriz de Eisenhower" (RN-03) com ajuste rápido de urgência/importância.
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { utils, store, actions, state } = SP.UI;
    const { escapeHtml } = utils;
    const { info, commit, findTask } = store;

    function renderMatrix() {
        const quadrants = { Q1: [], Q2: [], Q3: [], Q4: [] };
        for (const task of state.tasks) quadrants[info(task).quadrant.id].push(task);

        for (const qId of ['Q1', 'Q2', 'Q3', 'Q4']) {
            const countEl = document.getElementById(`count${qId}`);
            const listEl = document.getElementById(`matrix${qId}`);
            if (countEl) countEl.textContent = String(quadrants[qId].length);
            if (!listEl) continue;

            if (quadrants[qId].length === 0) {
                listEl.innerHTML = '<div class="text-center py-6 text-xs text-slate-400">Vazio</div>';
                continue;
            }

            listEl.innerHTML = quadrants[qId].map((t) => {
                const isOpen = state.ui.expandedMatrixTaskIds.has(t.id);
                const d = info(t);
                const panelId = `matrix-panel-${t.id}`;
                return `
                    <div class="bg-slate-50/70 rounded-xl border border-slate-200/80 p-2.5 text-xs">
                        <div class="flex items-center justify-between gap-2 cursor-pointer select-none rounded-lg"
                             role="button" tabindex="0" aria-expanded="${isOpen}" aria-controls="${panelId}"
                             data-action="toggleMatrixTaskExpand" data-id="${t.id}">
                            <span class="font-medium text-slate-800 truncate ${t.completed ? 'line-through text-slate-400' : ''}">${escapeHtml(t.title)}</span>
                            <div class="flex items-center gap-2 flex-shrink-0 text-[11px] text-slate-500">
                                <span class="font-mono-code text-indigo-600 font-semibold">+${t.completed ? d.earnedXp : d.xp.totalPotentialXp} XP</span>
                                <i class="fa-solid fa-chevron-${isOpen ? 'up' : 'down'} text-[9px]"></i>
                            </div>
                        </div>
                        ${isOpen ? `
                            <div id="${panelId}" class="mt-2.5 pt-2.5 border-t border-slate-200/80 grid grid-cols-2 gap-3 text-[11px]">
                                ${['urgency', 'importance'].map((field) => `
                                    <div>
                                        <div class="flex justify-between text-slate-600 mb-0.5">
                                            <label for="mx-${field}-${t.id}">${field === 'urgency' ? 'Urgência' : 'Importância'}</label>
                                            <strong class="font-mono-code">${Number(t[field]).toFixed(1).replace('.', ',')}</strong>
                                        </div>
                                        <input type="range" id="mx-${field}-${t.id}" min="1" max="5" step="0.5" value="${t[field]}"
                                            data-change="updateTaskPriorityInline" data-id="${t.id}" data-field="${field}"
                                            class="w-full h-1.5 cursor-pointer">
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                    </div>`;
            }).join('');
        }
    }

    store.registerRenderer(renderMatrix);

    actions.register({
        toggleMatrixTaskExpand: (el) => {
            const id = el.getAttribute('data-id');
            const set = state.ui.expandedMatrixTaskIds;
            if (set.has(id)) set.delete(id);
            else set.add(id);
            renderMatrix();
            document.querySelector(`[data-action="toggleMatrixTaskExpand"][data-id="${id}"]`)?.focus();
        },

        updateTaskPriorityInline: (el) => {
            const task = findTask(el.getAttribute('data-id'));
            const field = el.getAttribute('data-field');
            if (!task || (field !== 'urgency' && field !== 'importance')) return;
            const value = Math.round(Math.max(1, Math.min(5, parseFloat(el.value) || 3)) * 2) / 2;
            commit(`Ajustar ${field === 'urgency' ? 'urgência' : 'importância'} de "${task.title}"`, (s) => {
                s.tasks.find((t) => t.id === task.id)[field] = value;
            });
            const quad = info(store.findTask(task.id)).quadrant;
            utils.announce(`${task.title} agora está no quadrante ${quad.code}, ${quad.title}.`);
            document.getElementById(`mx-${field}-${task.id}`)?.focus();
        }
    });
})();
