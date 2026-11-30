/**
 * @fileoverview Geração de identificadores únicos (UUID v4) para tarefas, subtarefas e eventos.
 * Substitui `task_${Date.now()}`, que colidia quando dois itens eram criados no mesmo milissegundo.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SmartPlanner = root.SmartPlanner || {};
        root.SmartPlanner.Ids = factory();
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /** Formato aceito para IDs em todo o sistema (também validado no servidor). */
    const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

    function getCrypto() {
        if (typeof globalThis !== 'undefined' && globalThis.crypto) return globalThis.crypto;
        try {
            return require('node:crypto').webcrypto;
        } catch {
            return null;
        }
    }

    function uuid() {
        const c = getCrypto();
        if (c && typeof c.randomUUID === 'function') return c.randomUUID();
        // Fallback (navegadores antigos em file://): UUID v4 a partir de getRandomValues
        const bytes = new Uint8Array(16);
        if (c && typeof c.getRandomValues === 'function') {
            c.getRandomValues(bytes);
        } else {
            for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    /**
     * @param {string} [prefix] - 'task', 'sub', 'xp'...
     * @returns {string} Ex.: "task_3f2b8c1e-...". Sempre compatível com ID_PATTERN.
     */
    function newId(prefix = 'id') {
        const safePrefix = String(prefix).replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'id';
        return `${safePrefix}_${uuid()}`;
    }

    function isValidId(value) {
        return typeof value === 'string' && ID_PATTERN.test(value);
    }

    return { ID_PATTERN, newId, isValidId, uuid };
});
