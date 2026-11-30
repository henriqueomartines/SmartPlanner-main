/**
 * Configuração do Tailwind CSS (compilado com `npm run build:css`).
 *
 * As cores semânticas (rose, emerald, amber, indigo) são lidas de variáveis CSS definidas em
 * src/styles/accessibility.css. Assim os modos de daltonismo trocam a paleta inteira — fundos,
 * textos, bordas, gradientes e opacidades — sem tocar no HTML.
 *
 * O CSS gerado (vendor/tailwind/app.css) é versionado junto com o projeto: o app continua
 * rodando sem nenhum `npm install`.
 */
const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const fromVars = (name) => Object.fromEntries(SHADES.map((s) => [s, `rgb(var(--c-${name}-${s}) / <alpha-value>)`]));

module.exports = {
    content: [
        './index.html',
        './privacidade.html',
        './src/**/*.js'
    ],
    theme: {
        extend: {
            colors: {
                rose: fromVars('rose'),
                emerald: fromVars('emerald'),
                amber: fromVars('amber'),
                indigo: fromVars('indigo'),
                brand: {
                    50: '#eff6ff',
                    100: '#dbeafe',
                    200: '#bfdbfe',
                    300: '#93c5fd',
                    400: '#60a5fa',
                    500: '#3b82f6',
                    600: '#2563eb',
                    700: '#1d4ed8'
                }
            }
        }
    }
};
