/**
 * Análise estática (ESLint 9, configuração "flat").
 * Uso: npm run lint
 */
const js = require('@eslint/js');
const globals = require('globals');

const sharedRules = {
    'no-unused-vars': ['error', { args: 'after-used', ignoreRestSiblings: true, caughtErrors: 'none' }],
    'no-empty': ['error', { allowEmptyCatch: true }],
    eqeqeq: ['error', 'always', { null: 'ignore' }],
    'no-var': 'error',
    'prefer-const': ['error', { destructuring: 'all' }],
    'no-shadow': ['error', { builtinGlobals: false, hoist: 'functions' }],
    'no-implicit-globals': 'error',
    'no-eval': 'error',
    'no-new-func': 'error',
    'no-implied-eval': 'error',
    'no-return-await': 'error',
    'no-throw-literal': 'error',
    'no-useless-escape': 'error',
    'no-console': ['error', { allow: ['warn', 'error'] }],
    curly: ['error', 'multi-line'],
    'object-shorthand': ['error', 'properties']
};

module.exports = [
    {
        ignores: ['node_modules/**', 'vendor/**', 'coverage/**']
    },
    js.configs.recommended,
    {
        // Módulos do navegador no formato UMD (também carregados pelo Node nos testes)
        files: ['src/**/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'script',
            globals: {
                ...globals.browser,
                module: 'readonly',
                require: 'readonly',
                Buffer: 'readonly',
                Chart: 'readonly'
            }
        },
        rules: sharedRules
    },
    {
        files: ['server/**/*.js', 'tests/**/*.js', 'tailwind.config.js', 'eslint.config.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'commonjs',
            globals: { ...globals.node }
        },
        rules: sharedRules
    },
    {
        // O servidor e os scripts de teste/ferramentas podem escrever no terminal
        files: ['server/server.js', 'tests/e2e/**/*.mjs', 'tools/**/*.mjs'],
        rules: { 'no-console': 'off' }
    },
    {
        files: ['tests/e2e/**/*.mjs', 'tools/**/*.mjs'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: { ...globals.node }
        },
        rules: { ...sharedRules, 'no-console': 'off' }
    },
    {
        files: ['sw.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'script',
            globals: { ...globals.serviceworker }
        },
        rules: sharedRules
    }
];
