/**
 * @fileoverview Categorização Heurística Rápida e Extração Determinística de Entidades (RN-06).
 * Analisa entradas em linguagem natural sem dependência de LLMs ou APIs externas.
 *
 * Regras de extração (determinísticas):
 *  - Horário fixo: só é reconhecido com marcador explícito ("às 14h", "as 9h30", "@ 8:00",
 *    "das 10:00") ou no formato inequívoco HH:MM ("14:00"). Assim "Estudar 1h30" é DURAÇÃO,
 *    nunca horário.
 *  - O trecho do horário é removido antes de extrair a duração ("às 9h" não vira 9 horas).
 *  - Categorias: palavras-chave casam apenas como palavra inteira (com plural opcional);
 *    expressões mais longas têm precedência ("banco de dados" → Acadêmico, não "banco" → Pessoal)
 *    e vence a categoria com mais ocorrências (desempate pela ordem Acadêmico > Trabalho > Pessoal).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Heuristics = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /**
     * Remove acentos e normaliza texto para comparação determinística.
     * @param {string} text
     * @returns {string}
     */
    function normalizeText(text) {
        return String(text || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[̀-ͯ]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Dicionário léxico determinístico conforme RN-06.
     * As palavras são normalizadas (sem acento) na carga do módulo.
     */
    const CATEGORY_KEYWORDS = {
        'Acadêmico': [
            'prova', 'tcc', 'estudar', 'estudo', 'aula', 'faculdade', 'universidade',
            'calculo', 'algoritmo', 'banco de dados', 'engenharia', 'artigo', 'seminario',
            'monografia', 'dissertacao', 'exercicio', 'lista de exercicios', 'revisao', 'revisar materia',
            'laboratorio', 'disciplina', 'materia', 'capitulo', 'abnt', 'trabalho academico',
            'feynman', 'pomodoro', 'vestibular', 'leitura academica', 'resumo', 'orientador', 'simulado'
        ],
        'Trabalho': [
            'reuniao', 'reunioes', 'relatorio', 'projeto', 'cliente', 'sprint', 'deploy', 'entrega',
            'apresentacao', 'apresentacoes', 'alinhamento', 'orcamento', 'proposta', 'call', 'daily',
            'feedback', 'gestao', 'planilha', 'contrato', 'servidor', 'producao',
            'bug', 'feature', 'roadmap', 'expediente', 'escritorio', 'chefe', 'estagio'
        ],
        'Pessoal': [
            'treino', 'treinar', 'medico', 'compras', 'compra', 'comprar', 'pagar', 'academia',
            'corrida', 'caminhada', 'mercado', 'supermercado', 'consulta', 'dentista', 'exame',
            'farmacia', 'boleto', 'conta', 'banco', 'familia', 'casa', 'limpeza', 'almoco',
            'jantar', 'terapia', 'descanso', 'viagem', 'lazer', 'dormir', 'aniversario', 'presente'
        ]
    };

    const CATEGORY_ORDER = Object.keys(CATEGORY_KEYWORDS);

    function escapeRegex(s) {
        return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    /** Lista única de padrões, das expressões mais longas para as mais curtas. */
    const KEYWORD_PATTERNS = CATEGORY_ORDER
        .flatMap((category) => CATEGORY_KEYWORDS[category].map((kw) => ({ category, kw: normalizeText(kw) })))
        .sort((a, b) => b.kw.length - a.kw.length)
        .map((entry) => ({
            ...entry,
            // palavra inteira, com plural opcional (s | es)
            regex: new RegExp(`(^|[^a-z0-9])(${escapeRegex(entry.kw)}(?:es|s)?)(?=$|[^a-z0-9])`, 'g')
        }));

    /**
     * RN-06: Identifica a categoria automaticamente por varredura de palavras-chave.
     * @param {string} rawText
     * @returns {{ category: string, matchedKeyword: string|null, scores: Object<string, number> }}
     */
    function detectCategoryByKeywords(rawText) {
        let text = normalizeText(rawText);
        const scores = Object.fromEntries(CATEGORY_ORDER.map((c) => [c, 0]));
        const firstMatch = {};

        if (!text) {
            return { category: 'Geral', matchedKeyword: null, scores };
        }

        for (const { category, kw, regex } of KEYWORD_PATTERNS) {
            regex.lastIndex = 0;
            let found = false;
            text = text.replace(regex, (full, prefix, word) => {
                found = true;
                scores[category] += 1;
                // apaga o trecho para que expressões curtas contidas nele não contem de novo
                return prefix + ' '.repeat(word.length);
            });
            if (found && !firstMatch[category]) firstMatch[category] = kw;
        }

        let best = 'Geral';
        let bestScore = 0;
        for (const category of CATEGORY_ORDER) {
            if (scores[category] > bestScore) {
                best = category;
                bestScore = scores[category];
            }
        }

        return { category: best, matchedKeyword: bestScore > 0 ? firstMatch[best] : null, scores };
    }

    /**
     * Localiza um horário fixo no texto (já normalizado).
     * @param {string} normalized
     * @returns {{ time: string, start: number, end: number } | null}
     */
    function findStartTime(normalized) {
        const pad = (n) => String(parseInt(n, 10)).padStart(2, '0');

        // 1) Com marcador explícito: "as 14h", "as 9h30", "as 14:00", "@ 8:00", "das 10h", "a partir das 15h"
        const withMarker = /(?:^|[^a-z0-9])((?:a partir das?|as|das|@)\s*([01]?\d|2[0-3])\s*(?::\s*([0-5]\d)|h\s*([0-5]\d)?(?:min)?)(?![0-9]))/;
        let m = normalized.match(withMarker);
        if (m) {
            const start = m.index + m[0].indexOf(m[1]);
            return { time: `${pad(m[2])}:${pad(m[3] || m[4] || '0')}`, start, end: start + m[1].length };
        }

        // 2) Sem marcador, apenas o formato inequívoco HH:MM
        m = normalized.match(/(?:^|[^0-9:])(([01]?\d|2[0-3]):([0-5]\d))(?![0-9:])/);
        if (m) {
            const start = m.index + m[0].indexOf(m[1]);
            return { time: `${pad(m[2])}:${pad(m[3])}`, start, end: start + m[1].length };
        }
        return null;
    }

    /**
     * Extrai horário fixo se presente (ex: "às 14:00", "as 09h30", "16:00").
     * "Estudar 1h30" NÃO é horário (é duração).
     * @param {string} rawText
     * @returns {string|null} Horário no formato "HH:MM"
     */
    function extractStartTime(rawText) {
        const found = findStartTime(normalizeText(rawText));
        return found ? found.time : null;
    }

    /**
     * Extrai duração estimada em minutos a partir de expressões como:
     * "por 45min", "90 min", "1h30", "2 horas", "1.5h", "1h e 15min"
     * @param {string} rawText
     * @returns {number|null}
     */
    function extractDurationMinutes(rawText) {
        let normalized = normalizeText(rawText);

        // O horário fixo não pode ser confundido com duração ("às 9h" ≠ 9 horas)
        const time = findStartTime(normalized);
        if (time) {
            normalized = normalized.slice(0, time.start) + ' ' + normalized.slice(time.end);
        }

        const valid = (total) => (total >= 5 && total <= 720 ? total : null);

        // "1h30", "2h15m", "1 hora e 20 minutos"
        const hmMatch = normalized.match(/(?:^|[^0-9])(\d{1,2})\s*h(?:oras?)?\s*(?:e\s*)?(\d{1,2})\s*(?:m|min|minutos?)?(?![0-9a-z])/);
        if (hmMatch) {
            const total = valid(parseInt(hmMatch[1], 10) * 60 + parseInt(hmMatch[2], 10));
            if (total) return total;
        }

        // "45 min", "90min", "30 minutos"
        const minMatch = normalized.match(/(?:^|[^0-9])(\d{1,3})\s*(?:min|minutos?|m)(?![a-z0-9])/);
        if (minMatch) {
            const total = valid(parseInt(minMatch[1], 10));
            if (total) return total;
        }

        // "2h", "1 hora", "3 horas", "1,5h"
        const hourMatch = normalized.match(/(?:^|[^0-9])(\d{1,2}(?:[.,]\d)?)\s*(?:h|horas?)(?![a-z0-9])/);
        if (hourMatch) {
            const total = valid(Math.round(parseFloat(hourMatch[1].replace(',', '.')) * 60));
            if (total) return total;
        }

        return null;
    }

    /**
     * Extrai sinais heurísticos de urgência e importância do texto.
     * @param {string} rawText
     * @param {string} category
     * @returns {{ urgency: number, importance: number, daysOffset: number }}
     */
    function extractPrioritySignals(rawText, category) {
        const normalized = normalizeText(rawText);
        let urgency = 3.0;
        let importance = 3.5;
        let daysOffset = 0;

        if (category === 'Acadêmico') importance = 4.0;
        if (category === 'Trabalho') importance = 4.0;

        if (/\b(urgente|critico|imediato|agora|hoje|prova|entrega)\b/.test(normalized)) {
            urgency = Math.max(urgency, 4.5);
        }
        if (/\b(importante|tcc|exame|apresentacao|final|cliente)\b/.test(normalized)) {
            importance = Math.max(importance, 4.5);
        }
        if (/\b(opcional|depois|talvez|baixa prioridade|quando der)\b/.test(normalized)) {
            urgency = 2.0;
            importance = 2.0;
        }

        if (/\b(depois de amanha)\b/.test(normalized)) {
            daysOffset = 2;
        } else if (/\b(amanha)\b/.test(normalized)) {
            daysOffset = 1;
        } else if (/\b(semana que vem|proxima semana)\b/.test(normalized)) {
            daysOffset = 7;
        }

        return { urgency, importance, daysOffset };
    }

    const MONTHS = {
        janeiro: 1, jan: 1, fevereiro: 2, fev: 2, marco: 3, mar: 3, abril: 4, abr: 4,
        maio: 5, mai: 5, junho: 6, jun: 6, julho: 7, jul: 7, agosto: 8, ago: 8,
        setembro: 9, set: 9, outubro: 10, out: 10, novembro: 11, nov: 11, dezembro: 12, dez: 12
    };

    /** Cria a data local se dia/mês/ano formarem uma data real (rejeita 31/02 etc.). */
    function buildValidDate(year, month, day) {
        const d = new Date(year, month - 1, day);
        return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d : null;
    }

    /**
     * Extrai uma data explícita do texto: "04/12", "4/12/2026", "04-12-26", "4 de dezembro",
     * "dia 4 de dez de 2026", "dia 4". Sem ano, usa a próxima ocorrência (se já passou, ano seguinte);
     * "dia N" sozinho usa o mês atual, ou o próximo se o dia já passou.
     * @param {string} rawText
     * @param {Date} [referenceDate]
     * @returns {Date|null}
     */
    function extractExplicitDate(rawText, referenceDate) {
        const normalized = normalizeText(rawText);
        const ref = referenceDate ? new Date(referenceDate) : new Date();
        const today = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
        const fullYear = (y) => (y < 100 ? 2000 + y : y);

        const resolve = (day, month, year) => {
            if (year != null) return buildValidDate(fullYear(year), month, day);
            const thisYear = buildValidDate(today.getFullYear(), month, day);
            if (thisYear && thisYear >= today) return thisYear;
            return buildValidDate(today.getFullYear() + 1, month, day);
        };

        // "04/12", "4/12/2026", "04-12-26"
        let m = normalized.match(/(?:^|[^0-9])(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?(?![0-9])/);
        if (m) {
            const date = resolve(parseInt(m[1], 10), parseInt(m[2], 10), m[3] ? parseInt(m[3], 10) : null);
            if (date) return date;
        }

        // "4 de dezembro", "4 dez", "dia 4 de dezembro de 2026"
        const monthNames = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
        m = normalized.match(new RegExp(`(?:^|[^0-9])(\\d{1,2})\\s*(?:de\\s+)?(${monthNames})(?![a-z])(?:\\s*(?:de\\s+)?(\\d{4}))?`));
        if (m) {
            const date = resolve(parseInt(m[1], 10), MONTHS[m[2]], m[3] ? parseInt(m[3], 10) : null);
            if (date) return date;
        }

        // "dia 4" (sem mês)
        m = normalized.match(/\bdia\s+(\d{1,2})(?![0-9/:h-])/);
        if (m) {
            const day = parseInt(m[1], 10);
            const thisMonth = buildValidDate(today.getFullYear(), today.getMonth() + 1, day);
            if (thisMonth && thisMonth >= today) return thisMonth;
            const next = new Date(today.getFullYear(), today.getMonth() + 1, 1);
            const nextMonth = buildValidDate(next.getFullYear(), next.getMonth() + 1, day);
            if (nextMonth) return nextMonth;
        }

        return null;
    }

    /**
     * Realiza o parse completo de uma string da Caixa de Adição Rápida Heurística.
     * @param {string} rawInput
     * @param {Date} [referenceDate]
     * @returns {Object} Dados estruturados da tarefa + metadados de detecção
     */
    function parseQuickTaskInput(rawInput, referenceDate) {
        const text = String(rawInput || '').replace(/\s+/g, ' ').trim();
        const { category, matchedKeyword } = detectCategoryByKeywords(text);
        const extractedDuration = extractDurationMinutes(text);
        const extractedTime = extractStartTime(text);
        const { urgency, importance, daysOffset } = extractPrioritySignals(text, category);

        // Uma data explícita ("04/12", "4 de dezembro") tem precedência sobre "amanhã"/"semana que vem"
        let baseDate = extractExplicitDate(text, referenceDate);
        if (!baseDate) {
            baseDate = referenceDate ? new Date(referenceDate) : new Date();
            baseDate.setDate(baseDate.getDate() + daysOffset);
        }
        const deadline = `${baseDate.getFullYear()}-${String(baseDate.getMonth() + 1).padStart(2, '0')}-${String(baseDate.getDate()).padStart(2, '0')}`;

        return {
            title: text.slice(0, 200),
            category,
            matchedKeyword,
            duration: extractedDuration || 60,
            durationExtracted: Boolean(extractedDuration),
            startTime: extractedTime,
            isFixed: Boolean(extractedTime),
            urgency,
            importance,
            deadline
        };
    }

    return {
        normalizeText,
        CATEGORY_KEYWORDS,
        detectCategoryByKeywords,
        extractDurationMinutes,
        extractStartTime,
        extractExplicitDate,
        parseQuickTaskInput
    };
});
