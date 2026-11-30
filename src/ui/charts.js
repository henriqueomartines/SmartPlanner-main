/**
 * @fileoverview Módulo de Visualização Analítica e Gráficos Dinâmicos (Chart.js — RF-06).
 * Atualiza em tempo real com os dados reais da agenda (sem valores estáticos fixos).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Charts = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    let categoryChartInstance = null;
    let executionChartInstance = null;
    let scatterChartInstance = null;
    let lastTasks = [];

    const CATEGORIES = ['Acadêmico', 'Trabalho', 'Pessoal', 'Geral'];
    const DEFAULT_PALETTE = {
        categories: { 'Acadêmico': '#2563eb', 'Trabalho': '#6366f1', 'Pessoal': '#10b981', 'Geral': '#64748b' },
        planned: '#93c5fd', executed: '#2563eb',
        bubble: 'rgba(37, 99, 235, 0.65)', bubbleBorder: '#1d4ed8',
        threshold: '#f43f5e', grid: '#f1f5f9', text: '#475569', border: '#ffffff'
    };

    /** Paleta acessível vigente (alto contraste / modos de daltonismo). */
    function palette() {
        const a11y = typeof window !== 'undefined' && window.SmartPlannerA11y;
        return a11y ? a11y.getChartPalette() : DEFAULT_PALETTE;
    }

    function fontScale() {
        const a11y = typeof window !== 'undefined' && window.SmartPlannerA11y;
        return a11y ? a11y.getPrefs().fontScale : 1;
    }

    function px(size) {
        return Math.round(size * fontScale());
    }

    /** Descrição textual do gráfico para leitores de tela (WCAG 1.1.1). */
    function describeCanvas(canvas, text) {
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', text);
        canvas.textContent = text;
    }

    /**
     * Renderiza ou atualiza todos os gráficos analíticos com base nas tarefas atuais.
     * @param {Array<Object>} tasks
     */
    function updateAllCharts(tasks) {
        if (typeof Chart === 'undefined') return;
        const list = Array.isArray(tasks) ? tasks : [];
        lastTasks = list;

        Chart.defaults.color = palette().text;

        renderCategoryDistributionChart(list);
        renderPlannedVsExecutedChart(list);
        renderEisenhowerScatterChart(list);
    }

    /** Recria os gráficos do zero (usado quando cores ou tamanho da fonte mudam). */
    function rebuildAllCharts(tasks) {
        [categoryChartInstance, executionChartInstance, scatterChartInstance].forEach((c) => c && c.destroy());
        categoryChartInstance = null;
        executionChartInstance = null;
        scatterChartInstance = null;
        updateAllCharts(tasks || lastTasks);
    }

    function renderCategoryDistributionChart(tasks) {
        const canvas = document.getElementById('categoryChart');
        if (!canvas) return;

        const minutesByCategory = CATEGORIES.map((cat) =>
            tasks
                .filter((t) => t.category === cat)
                .reduce((sum, t) => sum + (Number(t.duration) || 0), 0)
        );

        const totalSum = minutesByCategory.reduce((a, b) => a + b, 0);
        const dataValues = totalSum > 0 ? minutesByCategory : [1, 1, 1, 1];
        const pal = palette();

        describeCanvas(canvas, totalSum > 0
            ? 'Distribuição de minutos por categoria: ' + CATEGORIES.map((c, i) =>
                `${c} ${minutesByCategory[i]} minutos (${Math.round((minutesByCategory[i] / totalSum) * 100)}%)`).join('; ') + '.'
            : 'Distribuição de minutos por categoria: nenhuma atividade cadastrada.');

        if (categoryChartInstance) {
            categoryChartInstance.data.datasets[0].data = dataValues;
            categoryChartInstance.update();
            return;
        }

        categoryChartInstance = new Chart(canvas.getContext('2d'), {
            type: 'doughnut',
            data: {
                labels: CATEGORIES.map((c) => `${c} (min)`),
                datasets: [{
                    data: dataValues,
                    backgroundColor: CATEGORIES.map((c) => pal.categories[c]),
                    borderWidth: 2,
                    borderColor: pal.border
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '66%',
                animation: !reducedMotion(),
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: { boxWidth: 12, color: pal.text, font: { size: px(11) } }
                    }
                }
            }
        });
    }

    function reducedMotion() {
        const a11y = typeof window !== 'undefined' && window.SmartPlannerA11y;
        return Boolean(a11y && a11y.getPrefs().reduceMotion)
            || Boolean(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function renderPlannedVsExecutedChart(tasks) {
        const canvas = document.getElementById('executionChart');
        if (!canvas) return;

        const plannedByCat = CATEGORIES.map((cat) =>
            tasks
                .filter((t) => t.category === cat)
                .reduce((sum, t) => sum + (Number(t.duration) || 0), 0)
        );

        const executedByCat = CATEGORIES.map((cat) =>
            tasks
                .filter((t) => t.category === cat)
                .reduce((sum, t) => {
                    if (t.completed) return sum + Math.max(Number(t.duration) || 0, Number(t.actualMinutes) || 0);
                    const subtasks = Array.isArray(t.subtasks) ? t.subtasks : [];
                    const ratio = subtasks.length > 0
                        ? subtasks.filter((s) => s.done).length / subtasks.length
                        : 0;
                    const estimatedDone = Math.round((Number(t.duration) || 0) * ratio);
                    return sum + Math.max(Number(t.actualMinutes) || 0, estimatedDone);
                }, 0)
        );

        const pal = palette();
        describeCanvas(canvas, 'Minutos planejados versus executados por categoria: ' + CATEGORIES.map((c, i) =>
            `${c}: ${plannedByCat[i]} planejados, ${executedByCat[i]} executados`).join('; ') + '.');

        if (executionChartInstance) {
            executionChartInstance.data.datasets[0].data = plannedByCat;
            executionChartInstance.data.datasets[1].data = executedByCat;
            executionChartInstance.update();
            return;
        }

        executionChartInstance = new Chart(canvas.getContext('2d'), {
            type: 'bar',
            data: {
                labels: CATEGORIES,
                datasets: [
                    {
                        label: 'Planejado (min)',
                        data: plannedByCat,
                        backgroundColor: pal.planned,
                        borderColor: pal.executed,
                        borderWidth: 2,
                        borderRadius: 6
                    },
                    {
                        label: 'Executado / Concluído (min)',
                        data: executedByCat,
                        backgroundColor: pal.executed,
                        borderRadius: 6
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: !reducedMotion(),
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: { color: pal.text, font: { size: px(11) } },
                        grid: { color: pal.grid }
                    },
                    x: {
                        ticks: { color: pal.text, font: { size: px(11) } },
                        grid: { display: false }
                    }
                },
                plugins: {
                    legend: {
                        position: 'bottom',
                        labels: { boxWidth: 12, color: pal.text, font: { size: px(11) } }
                    }
                }
            }
        });
    }

    function renderEisenhowerScatterChart(tasks) {
        const canvas = document.getElementById('eisenhowerScatterChart');
        if (!canvas) return;

        const points = tasks.map((t) => ({
            x: Number(t.urgency) || 3,
            y: Number(t.importance) || 3,
            r: Math.max(6, Math.min(16, Math.round((Number(t.score) || 10) * 0.6))),
            title: t.title,
            category: t.category
        }));

        const pal = palette();
        const countQ = (fn) => points.filter(fn).length;
        describeCanvas(canvas, `Matriz de Eisenhower com ${points.length} atividades: ` +
            `Q1 fazer agora ${countQ((p) => p.x >= 3.5 && p.y >= 3.5)}, ` +
            `Q2 agendar ${countQ((p) => p.x < 3.5 && p.y >= 3.5)}, ` +
            `Q3 delegar ${countQ((p) => p.x >= 3.5 && p.y < 3.5)}, ` +
            `Q4 eliminar ${countQ((p) => p.x < 3.5 && p.y < 3.5)}.`);

        if (scatterChartInstance) {
            scatterChartInstance.data.datasets[0].data = points;
            scatterChartInstance.update();
            return;
        }

        const gridColor = (ctx) => (ctx.tick && ctx.tick.value === 3.5 ? pal.threshold : pal.grid);
        const gridWidth = (ctx) => (ctx.tick && ctx.tick.value === 3.5 ? 2.5 : 1);

        scatterChartInstance = new Chart(canvas.getContext('2d'), {
            type: 'bubble',
            data: {
                datasets: [{
                    label: 'Tarefas (Urgência × Importância)',
                    data: points,
                    backgroundColor: pal.bubble,
                    borderColor: pal.bubbleBorder,
                    borderWidth: 1.5
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: !reducedMotion(),
                scales: {
                    x: {
                        min: 0.5,
                        max: 5.5,
                        title: { display: true, color: pal.text, text: 'Urgência (Corte RN-03 = 3,5)', font: { size: px(11), weight: 'bold' } },
                        ticks: { color: pal.text, font: { size: px(11) } },
                        grid: { color: gridColor, lineWidth: gridWidth }
                    },
                    y: {
                        min: 0.5,
                        max: 5.5,
                        title: { display: true, color: pal.text, text: 'Importância (Corte RN-03 = 3,5)', font: { size: px(11), weight: 'bold' } },
                        ticks: { color: pal.text, font: { size: px(11) } },
                        grid: { color: gridColor, lineWidth: gridWidth }
                    }
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (ctx) => {
                                const raw = ctx.raw || {};
                                return `${raw.title || 'Tarefa'} (U: ${raw.x}, I: ${raw.y})`;
                            }
                        }
                    },
                    legend: { display: false }
                }
            }
        });
    }

    return {
        updateAllCharts,
        rebuildAllCharts
    };
});
