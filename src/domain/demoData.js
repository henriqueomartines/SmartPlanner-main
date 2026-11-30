/**
 * @fileoverview Fonte única dos dados de demonstração e das configurações padrão.
 * Usado pelo servidor (seed do SQLite) e pelo navegador (modo offline), evitando duplicação.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.DemoData = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    function isoDay(offsetDays = 0, ref) {
        const d = ref ? new Date(ref) : new Date();
        d.setDate(d.getDate() + offsetDays);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /**
     * Configurações padrão.
     * `includeFocusBonus` começa DESLIGADO para que o Score exibido seja exatamente a
     * Equação (1) do artigo (RN-01). O ajuste por nível de foco é uma extensão opcional.
     */
    function getDefaultSettings() {
        return {
            userEnergy: 80,
            workStart: '08:00',
            workEnd: '18:00',
            bufferMinutes: 10,
            includeLunchBreak: true,
            lunchStart: '12:00',
            lunchEnd: '13:00',
            includeFocusBonus: false,
            retentionDays: 0
        };
    }

    /**
     * Tarefas fictícias de demonstração (IDs fixos e legíveis).
     * @param {Date|string} [ref] - data de referência (padrão: agora)
     */
    function getDefaultDemoTasks(ref) {
        const today = isoDay(0, ref);
        const nowIso = (ref ? new Date(ref) : new Date()).toISOString();
        return [
            {
                id: 'task_demo_1',
                title: 'Redigir Capítulo de Metodologia e Regras de Negócio (TCC)',
                description: 'Documentar o modelo matemático RN-01, corte 3,5 da Matriz de Eisenhower e algoritmo First-Fit Decreasing.',
                category: 'Acadêmico',
                deadline: today,
                duration: 90,
                urgency: 5,
                importance: 5,
                isFixed: false,
                startTime: '08:00',
                endTime: '09:30',
                scheduledDate: today,
                completed: false,
                completedAt: null,
                actualMinutes: 25,
                studyMethod: null,
                subtasks: [
                    { id: 'sub_1_1', title: 'Formalizar equação do Score de Prioridade (RN-01)', done: true },
                    { id: 'sub_1_2', title: 'Descrever tabela de corte da Matriz de Eisenhower (RN-03)', done: true },
                    { id: 'sub_1_3', title: 'Revisar requisitos funcionais e não-funcionais (RNF-01 < 100ms)', done: false }
                ]
            },
            {
                id: 'task_demo_2',
                title: 'Aula Presencial: Arquitetura e Engenharia de Software',
                description: 'Compromisso acadêmico com horário fixo (bloqueado contra sobreposição conforme RN-05).',
                category: 'Acadêmico',
                deadline: today,
                duration: 90,
                urgency: 4,
                importance: 4.5,
                isFixed: true,
                startTime: '10:00',
                endTime: '11:30',
                scheduledDate: today,
                completed: false,
                completedAt: null,
                actualMinutes: 0,
                studyMethod: null,
                subtasks: [
                    { id: 'sub_2_1', title: 'Apresentar protótipo funcional da Agenda Inteligente', done: false },
                    { id: 'sub_2_2', title: 'Anotar feedback do professor orientador', done: false }
                ]
            },
            {
                id: 'task_demo_3',
                title: 'Revisão de Banco de Dados Relacional e Normalização 3FN',
                description: 'Estudo dirigido com resolução de consultas SQL e verificação de chaves estrangeiras.',
                category: 'Acadêmico',
                deadline: isoDay(1, ref),
                duration: 60,
                urgency: 3,
                importance: 4.5,
                isFixed: false,
                startTime: '13:00',
                endTime: '14:00',
                scheduledDate: today,
                completed: false,
                completedAt: null,
                actualMinutes: 0,
                studyMethod: null,
                subtasks: [
                    { id: 'sub_3_1', title: 'Revisar formas normais 1FN, 2FN e 3FN', done: true },
                    { id: 'sub_3_2', title: 'Testar script DDL no SQLite', done: false }
                ]
            },
            {
                id: 'task_demo_4',
                title: 'Reunião de Alinhamento da Sprint e Relatório Técnico',
                description: 'Sincronização rápida de pendências do projeto e envio de status semanal.',
                category: 'Trabalho',
                deadline: today,
                duration: 45,
                urgency: 4,
                importance: 2.5,
                isFixed: false,
                startTime: '14:15',
                endTime: '15:00',
                scheduledDate: today,
                completed: false,
                completedAt: null,
                actualMinutes: 0,
                studyMethod: null,
                subtasks: [
                    { id: 'sub_4_1', title: 'Consolidar indicadores da semana', done: false }
                ]
            },
            {
                id: 'task_demo_5',
                title: 'Treino Funcional / Academia e Saúde Física',
                description: 'Pausa ativa para manutenção de foco cognitivo e redução de estresse.',
                category: 'Pessoal',
                deadline: isoDay(2, ref),
                duration: 60,
                urgency: 2,
                importance: 4,
                isFixed: false,
                startTime: '16:30',
                endTime: '17:30',
                scheduledDate: today,
                completed: true,
                completedAt: nowIso,
                actualMinutes: 60,
                studyMethod: null,
                subtasks: [
                    { id: 'sub_5_1', title: 'Aquecimento e mobilidade (15 min)', done: true },
                    { id: 'sub_5_2', title: 'Treino principal (45 min)', done: true }
                ]
            },
            {
                id: 'task_demo_6',
                title: 'Limpar caixa de entrada de e-mails antigos e notificações',
                description: 'Atividade de baixa urgência e baixa importância (Quadrante Q4).',
                category: 'Geral',
                deadline: isoDay(5, ref),
                duration: 30,
                urgency: 2,
                importance: 2,
                isFixed: false,
                startTime: null,
                endTime: null,
                scheduledDate: null,
                completed: false,
                completedAt: null,
                actualMinutes: 0,
                studyMethod: null,
                subtasks: []
            }
        ];
    }

    return { getDefaultSettings, getDefaultDemoTasks, isoDay };
});
