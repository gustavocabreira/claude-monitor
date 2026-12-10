#!/usr/bin/env node
// Claude Monitor — zero dependencies. Lê os logs de ferramentas de IA via provedores (providers/*.js)
// e envia o estado ao navegador por SSE. Contrato dos provedores: docs/PROVIDERS.md.
const fs = require('fs'), path = require('path'), http = require('http');
const { createRegistry } = require('./providers');
const { createBroker } = require('./bridge/broker');
const { createApprovals } = require('./bridge/approvals');

const PORT = +process.env.PORT || 7777;
const POLL_MS = 1000;
const registry = createRegistry();
const broker = createBroker();
const approvals = createApprovals(() => push());

const rank = s => ({ waiting: 0, busy: 1, idle: 2 }[s.status] ?? 3);

// Agregação multi-provedor: daily somado (cost null conta como 0), ordenação global, limite de 60.
function snapshot() {
  const now = Date.now(), daily = {}, all = registry.sessions(now);
  for (const s of all) {
    for (const [k, v] of Object.entries(s.daily)) { const o = daily[k] || (daily[k] = { cost: 0, tokens: 0 }); o.cost += v.cost || 0; o.tokens += v.tokens || 0; }
    delete s.daily;
  }
  // "bloqueado" exato: pedido de permissão/pergunta pendente (vindo dos hooks) vence a heurística dos logs
  const pend = {}; for (const a of approvals.list()) (pend[a.sid] ||= []).push(a);
  for (const s of all) {
    const l = pend[s.id];
    if (l && s.status !== 'ended') { s.status = 'waiting'; const a = l[0]; s.blocked = { kind: a.kind === 'question' ? 'question' : 'permission', tool: a.tool, summary: a.summary, sub: !!a.agent, count: l.length }; }
    else if (s.status === 'waiting') s.blocked = { kind: 'unknown' };
  }
  all.sort((a, b) => (rank(a) - rank(b)) || b.lastTs - a.lastTs);
  return { now, sessions: all.slice(0, 60), daily, bridge: broker.recent(), approvals: approvals.list() };
}

// ── Bridge: API local para sessões trocarem mensagens (usada pelo MCP e pelo hook em bridge/) ──
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
function bridgeApi(req, res) {
  // defesa contra páginas web externas (CSRF) e DNS rebinding: só aceita Host/Origin locais
  const local = h => !h || /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?$/.test(h);
  if (!local(req.headers.host) || !local(req.headers.origin)) return json(res, 403, { error: 'origem não permitida' });
  const u = new URL(req.url, 'http://x'), route = u.pathname.replace('/api/bridge/', ''), live = () => registry.sessions().filter(s => s.status !== 'ended');
  if (req.method === 'GET' && route === 'peers') return json(res, 200, live().flatMap(s => [{ id: s.id, title: s.title, project: s.project, branch: s.branch, cwd: s.cwd, status: s.status },
    ...(s.agentList || []).filter(a => a.running).map(a => ({ id: s.id + '/' + a.id, title: a.desc || a.type, project: s.project, branch: s.branch, cwd: s.cwd, status: 'busy', subagent: a.type || 'subagente' }))]));
  if (req.method === 'GET' && route === 'inbox') return json(res, 200, broker.inbox(u.searchParams.get('to'), registry.sessions(), u.searchParams.get('peek') !== '1'));
  if (req.method === 'POST' && route === 'send') {
    let body = ''; req.on('data', c => { body += c; if (body.length > 20000) req.destroy(); });
    return req.on('end', () => {
      let d; try { d = JSON.parse(body); } catch { return json(res, 400, { error: 'JSON inválido' }); }
      const r = broker.send(d || {}, live());
      json(res, r.error ? 400 : 200, r.error ? r : { ok: true, id: r.message.id });
    });
  }
  json(res, 404, { error: 'rota desconhecida' });
}


// ── Aprovações: o hook PermissionRequest espera aqui; o painel decide. Só com aba do monitor aberta. ──
const isLocal = req => { const ok = h => !h || /^(https?:\/\/)?(localhost|127\.0\.0\.1)(:\d+)?$/.test(h); return ok(req.headers.host) && ok(req.headers.origin); };
function readJson(req, res, cb) {
  let body = ''; req.on('data', c => { body += c; if (body.length > 100000) req.destroy(); });
  req.on('end', () => { let d; try { d = JSON.parse(body); } catch { return json(res, 400, { error: 'JSON inválido' }); } cb(d || {}); });
}
function approvalsApi(req, res) {
  if (!isLocal(req)) return json(res, 403, { error: 'origem não permitida' });
  const route = new URL(req.url, 'http://x').pathname.replace('/api/approvals/', '');
  if (req.method === 'POST' && route === 'request') return readJson(req, res, async d => {
    // sem painel aberto, o hook não espera: o diálogo do terminal segue normalmente
    if (!clients.size || !d.session_id) return json(res, 200, { decision: null, reason: clients.size ? 'sem session_id' : 'sem painel' });
    const ac = new AbortController(); res.on('close', () => ac.abort());
    const r = await approvals.request({ sid: d.session_id, agent: d.agent_id, tool: d.tool_name, input: d.tool_input, cwd: d.cwd, kind: d.kind }, (+d.wait_ms || 30000), ac.signal);
    if (!res.writableEnded) json(res, 200, { decision: r });
  });
  const m = route.match(/^([\w-]+)\/decide$/);
  if (req.method === 'POST' && m) return readJson(req, res, d => {
    const ok = approvals.decide(m[1], d.behavior, d.message, d.answers);
    json(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'pedido não encontrado, já decidido ou resposta inválida' });
  });
  json(res, 404, { error: 'rota desconhecida' });
}

const clients = new Set();
function push() { if (clients.size) { const data = `data: ${JSON.stringify(snapshot())}\n\n`; for (const c of clients) c.write(data); } }
const pub = path.join(__dirname, 'public');
http.createServer((req, res) => {
  if (req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    clients.add(res); req.on('close', () => clients.delete(res));
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`); return;
  }
  if (req.url.startsWith('/api/bridge/')) return bridgeApi(req, res);
  if (req.url.startsWith('/api/approvals/')) return approvalsApi(req, res);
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
  push();
}, POLL_MS);
