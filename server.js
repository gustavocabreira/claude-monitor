#!/usr/bin/env node
// Claude Monitor — zero dependencies. Lê os logs de ferramentas de IA via provedores (providers/*.js)
// e envia o estado ao navegador por SSE. Contrato dos provedores: docs/PROVIDERS.md.
const fs = require('fs'), path = require('path'), http = require('http');
const { createRegistry } = require('./providers');

const PORT = +process.env.PORT || 7777;
const POLL_MS = 1000;
const registry = createRegistry();

const rank = s => ({ waiting: 0, busy: 1, idle: 2 }[s.status] ?? 3);

// Agregação multi-provedor: daily somado (cost null conta como 0), ordenação global, limite de 60.
function snapshot() {
  const now = Date.now(), daily = {}, all = registry.sessions(now);
  for (const s of all) {
    for (const [k, v] of Object.entries(s.daily)) { const o = daily[k] || (daily[k] = { cost: 0, tokens: 0 }); o.cost += v.cost || 0; o.tokens += v.tokens || 0; }
    delete s.daily;
  }
  all.sort((a, b) => (rank(a) - rank(b)) || b.lastTs - a.lastTs);
  return { now, sessions: all.slice(0, 60), daily };
}

const clients = new Set();
const pub = path.join(__dirname, 'public');
http.createServer((req, res) => {
  if (req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    clients.add(res); req.on('close', () => clients.delete(res));
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`); return;
  }
  const m = req.url.match(/^\/api\/session\/([\w:.-]+)$/);
  if (m) { const d = registry.detail(m[1]); res.writeHead(d ? 200 : 404, { 'content-type': 'application/json' }); return res.end(JSON.stringify(d || {})); }
  const f = req.url === '/' ? 'index.html' : req.url.replace(/[^\w.\-]/g, '');
  fs.readFile(path.join(pub, f), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const mime = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json' };
    res.writeHead(200, { 'content-type': mime[f.split('.').pop()] || 'text/plain' }); res.end(buf);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Claude Monitor → http://localhost:${PORT}`));

registry.poll();
setInterval(() => { registry.poll();
  // time-based changes (subagent running state, "now") also need refresh while clients are watching
  if (clients.size) { const data = `data: ${JSON.stringify(snapshot())}\n\n`; for (const c of clients) c.write(data); }
}, POLL_MS);
