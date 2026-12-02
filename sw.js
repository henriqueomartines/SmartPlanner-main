/**
 * Service Worker do SmartPlanner (PWA instalável e offline).
 *
 * Estratégia:
 *  - Arquivos do aplicativo: rede primeiro (atualizações aparecem na hora) com fallback
 *    para o cache quando offline.
 *  - API (/api/*): NUNCA passa pelo cache. Dados pessoais não ficam duplicados no
 *    armazenamento do navegador (LGPD Art. 6º, III — necessidade); eles já estão no
 *    LocalStorage, que o titular controla e pode apagar pela Central de Privacidade.
 */
const CACHE = 'smartplanner-v3.2.0';

const APP_SHELL = [
    './',
    './index.html',
    './privacidade.html',
    './manifest.webmanifest',
    './icons/icon.svg',
    './icons/icon-192.png',
    './icons/icon-512.png',
    './vendor/tailwind/app.css',
    './vendor/fontawesome/css/all.min.css',
    './vendor/fontawesome/webfonts/fa-solid-900.woff2',
    './vendor/fontawesome/webfonts/fa-regular-400.woff2',
    './vendor/fontawesome/webfonts/fa-brands-400.woff2',
    './vendor/fonts/inter-latin-wght-normal.woff2',
    './vendor/fonts/jetbrains-mono-latin-wght-normal.woff2',
    './vendor/fonts/atkinson-hyperlegible-latin-400-normal.woff2',
    './vendor/fonts/atkinson-hyperlegible-latin-700-normal.woff2',
    './vendor/chartjs/chart.umd.min.js',
    './src/styles/main.css',
    './src/styles/accessibility.css',
    './src/styles/dark.css',
    './src/styles/policy.css',
    './src/ui/accessibility.js',
    './src/ui/policy-page.js',
    './src/domain/ids.js',
    './src/domain/validation.js',
    './src/domain/demoData.js',
    './src/domain/scoring.js',
    './src/domain/heuristics.js',
    './src/domain/scheduler.js',
    './src/domain/studyPlans.js',
    './src/domain/gamification.js',
    './src/domain/calendar.js',
    './src/storage/repository.js',
    './src/ui/charts.js',
    './src/ui/core.js',
    './src/ui/views/tasks.js',
    './src/ui/views/timeline.js',
    './src/ui/views/matrix.js',
    './src/ui/views/ranking.js',
    './src/ui/views/study.js',
    './src/ui/modals.js',
    './src/ui/timer.js',
    './src/ui/auth.js',
    './src/ui/tour.js',
    './src/ui/app.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE)
            .then((cache) => cache.addAll(APP_SHELL))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/')) return; // dados nunca são cacheados

    event.respondWith(
        fetch(req)
            .then((res) => {
                if (res.ok && res.type === 'basic') {
                    const copy = res.clone();
                    caches.open(CACHE).then((cache) => cache.put(req, copy));
                }
                return res;
            })
            .catch(() => caches.match(req, { ignoreSearch: true })
                .then((hit) => hit || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
    );
});

// Clique na notificação de fim de foco: traz o app para a frente
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    event.waitUntil(
        self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
            const win = wins.find((w) => 'focus' in w);
            return win ? win.focus() : self.clients.openWindow('./index.html');
        })
    );
});
