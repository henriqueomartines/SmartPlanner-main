/**
 * Cliente HTTP mínimo para testes, com "pote" de cookies por instância (simula um navegador).
 */
const http = require('node:http');

function createClient(port, { origin } = {}) {
    const jar = new Map();

    function request(method, urlPath, { body, headers = {}, raw } = {}) {
        return new Promise((resolve, reject) => {
            const payload = raw !== undefined ? raw : body === undefined ? null : JSON.stringify(body);
            const cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
            const req = http.request({
                host: '127.0.0.1',
                port,
                method,
                path: urlPath,
                headers: {
                    Host: `localhost:${port}`,
                    ...(origin ? { Origin: origin } : {}),
                    ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
                    ...(cookie ? { Cookie: cookie } : {}),
                    ...headers
                }
            }, (res) => {
                let data = '';
                res.on('data', (c) => { data += c; });
                res.on('end', () => {
                    for (const sc of [].concat(res.headers['set-cookie'] || [])) {
                        const [pair] = sc.split(';');
                        const idx = pair.indexOf('=');
                        const name = pair.slice(0, idx).trim();
                        const value = pair.slice(idx + 1).trim();
                        if (!value || /Max-Age=0/i.test(sc)) jar.delete(name);
                        else jar.set(name, value);
                    }
                    let parsed = null;
                    try { parsed = data ? JSON.parse(data) : null; } catch { parsed = data; }
                    resolve({ status: res.statusCode, headers: res.headers, body: parsed, text: data });
                });
            });
            req.on('error', reject);
            if (payload !== null) req.write(payload);
            req.end();
        });
    }

    return {
        jar,
        request,
        get: (p, o) => request('GET', p, o),
        post: (p, body, o = {}) => request('POST', p, { ...o, body }),
        put: (p, body, o = {}) => request('PUT', p, { ...o, body }),
        del: (p, body, o = {}) => request('DELETE', p, { ...o, body }),
        async register(username, password = 'Estudo#2026!', extra = {}) {
            return request('POST', '/api/auth/register', { body: { username, password, consent: true, ...extra } });
        },
        async login(username, password = 'Estudo#2026!') {
            return request('POST', '/api/auth/login', { body: { username, password } });
        }
    };
}

module.exports = { createClient };
