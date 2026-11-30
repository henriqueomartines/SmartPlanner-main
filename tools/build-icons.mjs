/**
 * Gera os ícones PNG do PWA a partir dos SVGs usando o Chrome/Edge em modo headless.
 * Uso: npm run build:icons
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const icons = join(root, 'icons');

const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser'
].filter(Boolean);
const chrome = candidates.find((p) => existsSync(p));
if (!chrome) {
    console.error('Chrome/Edge não encontrado. Defina CHROME_PATH.');
    process.exit(1);
}

const jobs = [
    { src: 'icon.svg', out: 'icon-192.png', size: 192 },
    { src: 'icon.svg', out: 'icon-512.png', size: 512 },
    { src: 'icon-maskable.svg', out: 'icon-maskable-512.png', size: 512 }
];

const profile = mkdtempSync(join(tmpdir(), 'sp-icons-'));
try {
    for (const job of jobs) {
        execFileSync(chrome, [
            '--headless=new',
            '--disable-gpu',
            '--hide-scrollbars',
            `--user-data-dir=${profile}`,
            '--default-background-color=00000000',
            '--window-size=512,512',
            '--force-device-scale-factor=' + job.size / 512,
            `--screenshot=${join(icons, job.out)}`,
            pathToFileURL(join(icons, job.src)).href
        ], { stdio: 'ignore' });
        console.log('gerado', job.out);
    }
} finally {
    rmSync(profile, { recursive: true, force: true });
}
