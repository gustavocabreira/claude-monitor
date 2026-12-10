#!/usr/bin/env node
// Claude Monitor — zero dependencies. Tails ~/.claude session logs and streams state to the browser via SSE.
const fs = require('fs'), path = require('path'), http = require('http'), os = require('os');

const CLAUDE = process.env.CLAUDE_DIR || path.join(os.homedir(), '.claude');
const PORT = +process.env.PORT || 7777;
const MAX_AGE_MS = 48 * 3600e3;      // ignore session files older than this
const POLL_MS = 1000;
const ACTIVE_SUB_MS = 30e3;          // subagent counts as running if written within this window

// $/million tokens — ESTIMATES, edit as needed. Matched by substring of model id.
const PRICES = [
  ['opus',   { in: 15, out: 75 }],
  ['sonnet', { in: 3,  out: 15 }],
  ['haiku',  { in: 1,  out: 5 }],
  ['fable',  { in: 15, out: 75 }],
];
const priceOf = m => (PRICES.find(([k]) => (m || '').includes(k)) || [0, { in: 3, out: 15 }])[1];
function costOf(model, u) {
  const p = priceOf(model);
  const cc = u.cache_creation || {};
  const w1h = cc.ephemeral_1h_input_tokens || 0;
  const w5m = cc.ephemeral_5m_input_tokens ?? Math.max(0, (u.cache_creation_input_tokens || 0) - w1h);
  return ((u.input_tokens || 0) * p.in + (u.output_tokens || 0) * p.out +
    (u.cache_read_input_tokens || 0) * p.in * 0.1 + w5m * p.in * 1.25 + w1h * p.in * 2) / 1e6;
}

const sessions = new Map();   // sessionId -> session
const tails = new Map();      // file -> {offset, sid, agentId, buf}
let dirty = true;

const short = (s, n = 140) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function getSession(sid, file) {
  let s = sessions.get(sid);
  if (!s) {
    s = { id: sid, project: '', cwd: '', title: '', branch: '', model: '', tokens: { in: 0, out: 0, cr: 0, cw: 0 }, cost: 0,
      tools: 0, errors: 0, lastTs: 0, startTs: 0, events: [], todos: [], agents: new Map(), pending: new Map(),
      daily: {}, proc: null, lastPrompt: '', turn: 0, act: {} };
    sessions.set(sid, s);
  }
  return s;
}

function toolSummary(name, i = {}) {
  switch (name) {
    case 'Bash': return i.command;
    case 'Read': case 'Edit': case 'Write': case 'NotebookEdit': return i.file_path || i.notebook_path;
    case 'Grep': case 'Glob': return i.pattern;
    case 'Skill': return { cat: 'skill', target: i.skill || 'skill', full: i.args || i.skill };
    case 'Agent': case 'Task': return `${i.subagent_type || 'agent'}: ${i.description || ''}`;
    case 'WebFetch': return i.url;
    case 'WebSearch': return i.query;
    default: return JSON.stringify(i);
  }
}

// Classifica uma chamada de ferramenta: categoria + alvo curto e legível
const base = p => String(p || '').split('/').filter(Boolean).pop() || String(p || '');
function describe(name, i = {}) {
  switch (name) {
    case 'Read': return { cat: 'read', target: base(i.file_path), full: i.file_path };
    case 'Edit': case 'NotebookEdit': return { cat: 'edit', target: base(i.file_path || i.notebook_path), full: i.file_path || i.notebook_path };
    case 'Write': return { cat: 'write', target: base(i.file_path), full: i.file_path };
    case 'Grep': case 'Glob': return { cat: 'search', target: i.pattern, full: i.pattern };
    case 'WebFetch': return { cat: 'web', target: (i.url || '').replace(/^https?:\/\//, ''), full: i.url };
    case 'WebSearch': return { cat: 'web', target: i.query, full: i.query };
    case 'Agent': case 'Task': return { cat: 'agent', target: i.description || i.subagent_type || 'subagente', full: i.prompt || i.description };
    case 'AskUserQuestion': return { cat: 'ask', target: i.questions?.[0]?.question || 'pergunta', full: JSON.stringify(i.questions || []) };
    case 'Bash': case 'bash': {
      const raw = String(i.command || ''), line = raw.split('\n').find(l => l.trim() && !l.trim().startsWith('#')) || raw;
      const t = line.replace(/^\s*(cd\s+[^;&|]+(&&|;)\s*)+/, '').trim();
      return { cat: 'run', target: short(t, 80), full: raw };
    }
    default: return { cat: 'other', target: name, full: JSON.stringify(i) };
  }
}

function ingest(s, d, agentId) {
  const ts = Date.parse(d.timestamp) || 0;
  if (ts > s.lastTs) s.lastTs = ts;
  if (ts && (!s.startTs || ts < s.startTs)) s.startTs = ts;
  const target = agentId ? (s.agents.get(agentId) || (s.agents.set(agentId, { id: agentId, type: '', desc: '', startTs: ts, lastTs: 0, tools: 0, last: null, cost: 0, events: [] }), s.agents.get(agentId))) : null;
  if (target) { target.lastTs = Math.max(target.lastTs, ts); }
  if (d.cwd && !agentId) { s.cwd = d.cwd; s.project = path.basename(d.cwd); }
  if (d.gitBranch && !agentId) s.branch = d.gitBranch;
  if (d.type === 'ai-title' && d.aiTitle) s.title = d.aiTitle;
  if (d.type === 'last-prompt' && d.lastPrompt) s.lastPrompt = d.lastPrompt;

  const push = (kind, text, extra = {}) => {
    const ev = { ts, kind, text: short(text, 220), turn: s.turn, ...extra };
    const list = target ? target.events : s.events, cap = target ? 60 : 400;
    list.push(ev); if (list.length > cap) list.shift();
    if (target && kind === 'tool') target.last = { cat: ev.cat, target: ev.target };
  };

  if (d.type === 'assistant' && d.message) {
    const m = d.message, u = m.usage;
    if (m.model && m.model !== '<synthetic>' && !agentId) s.model = m.model;
    if (u && m.model !== '<synthetic>') {
      const c = costOf(m.model, u);
      s.tokens.in += u.input_tokens || 0; s.tokens.out += u.output_tokens || 0;
      s.tokens.cr += u.cache_read_input_tokens || 0; s.tokens.cw += u.cache_creation_input_tokens || 0;
      s.cost += c; if (target) target.cost += c;
      if (ts) { const k = dayKey(ts); const o = s.daily[k] || (s.daily[k] = { cost: 0, tokens: 0 });
        o.cost += c; o.tokens += (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0); }
    }
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type === 'tool_use') {
        s.tools++; if (target) target.tools++;
        if (ts && !agentId) { const m = Math.floor(ts / 60000); s.act[m] = (s.act[m] || 0) + 1; }
        const ds = describe(b.name, b.input);
        if (!agentId) s.pending.set(b.id, { name: b.name, ts, cat: ds.cat, target: short(ds.target, 90) });
        push('tool', ds.full, { name: b.name, cat: ds.cat, target: short(ds.target, 120) });
        if (b.name === 'TodoWrite' && Array.isArray(b.input?.todos) && !agentId) s.todos = b.input.todos.map(t => ({ text: t.content, status: t.status }));
        if (target && !target.desc) target.desc = '';
      } else if (b.type === 'text' && b.text?.trim()) push('text', b.text);
    }
  } else if (d.type === 'user' && d.message) {
    const c = d.message.content;
    if (typeof c === 'string') { if (!agentId && d.origin?.kind === 'human') { s.turn++; push('prompt', c); } else if (agentId && !target.desc) target.desc = short(c, 100); }
    else if (Array.isArray(c)) for (const b of c) {
      if (b.type === 'tool_result') {
        s.pending.delete(b.tool_use_id);
        if (b.is_error) { s.errors++; push('error', typeof b.content === 'string' ? b.content : JSON.stringify(b.content), { cat: 'error' }); }
      } else if (b.type === 'text' && !agentId && d.origin?.kind === 'human') { s.turn++; push('prompt', b.text); }
    }
  } else if (d.type === 'system' && d.subtype === 'turn_duration') push('turn', 'concluído', { ms: d.durationMs });
}

function readNew(file, t) {
  let st; try { st = fs.statSync(file); } catch { return; }
  if (st.size < t.offset) { t.offset = 0; t.buf = ''; }
  if (st.size === t.offset) return;
  const fd = fs.openSync(file, 'r'); const chunk = Buffer.alloc(1 << 20); let pos = t.offset;
  try {
    while (pos < st.size) {
      const n = fs.readSync(fd, chunk, 0, Math.min(chunk.length, st.size - pos), pos); if (!n) break;
      pos += n; t.buf += chunk.toString('utf8', 0, n);
      let i; while ((i = t.buf.indexOf('\n')) >= 0) {
        const line = t.buf.slice(0, i); t.buf = t.buf.slice(i + 1);
        if (!line) continue;
        try { ingest(getSession(t.sid), JSON.parse(line), t.agentId); } catch {}
      }
    }
  } finally { fs.closeSync(fd); }
  t.offset = pos; dirty = true;
}

function scan() {
  const now = Date.now(), root = path.join(CLAUDE, 'projects');
  let projs = []; try { projs = fs.readdirSync(root); } catch {}
  for (const p of projs) {
    const pd = path.join(root, p); let ents; try { ents = fs.readdirSync(pd, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.isFile() && e.name.endsWith('.jsonl')) track(path.join(pd, e.name), e.name.slice(0, -6), null, now);
      else if (e.isDirectory()) {
        const sd = path.join(pd, e.name, 'subagents'); let subs; try { subs = fs.readdirSync(sd); } catch { continue; }
        for (const f of subs) {
          if (f.endsWith('.jsonl')) track(path.join(sd, f), e.name, f.replace(/^agent-|\.jsonl$/g, ''), now);
          else if (f.endsWith('.meta.json')) {
            const id = f.replace(/^agent-|\.meta\.json$/g, ''), s = sessions.get(e.name), a = s?.agents.get(id);
            if (a && !a.type) try { const m = JSON.parse(fs.readFileSync(path.join(sd, f), 'utf8')); a.type = m.agentType || ''; if (m.description) a.desc = short(m.description, 100); } catch {}
          }
        }
      }
    }
  }
  for (const [file, t] of tails) readNew(file, t);
  // live process info
  const live = new Map(); let pf = []; try { pf = fs.readdirSync(path.join(CLAUDE, 'sessions')); } catch {}
  for (const f of pf) try {
    const j = JSON.parse(fs.readFileSync(path.join(CLAUDE, 'sessions', f), 'utf8'));
    let alive = true; try { process.kill(j.pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
    if (alive) live.set(j.sessionId, j);
  } catch {}
  for (const s of sessions.values()) { const j = live.get(s.id); const np = j ? { pid: j.pid, status: j.status, kind: j.kind, name: j.name || '' } : null;
    if (JSON.stringify(np) !== JSON.stringify(s.proc)) { s.proc = np; dirty = true; } if (np?.name && !s.title) s.title = np.name; }
}
function track(file, sid, agentId, now) {
  if (tails.has(file)) return;
  let st; try { st = fs.statSync(file); } catch { return; }
  if (now - st.mtimeMs > MAX_AGE_MS) return;
  tails.set(file, { offset: 0, sid, agentId, buf: '' }); getSession(sid);
}

function snapshot() {
  const now = Date.now(), today = dayKey(now), out = [], daily = {};
  for (const s of sessions.values()) {
    if (!s.lastTs && !s.proc) continue;
    for (const [k, v] of Object.entries(s.daily)) { const o = daily[k] || (daily[k] = { cost: 0, tokens: 0 }); o.cost += v.cost; o.tokens += v.tokens; }
    const pend = [...s.pending.values()].sort((a, b) => b.ts - a.ts)[0];
    const subs = [...s.agents.values()].map(a => ({ ...a, running: now - a.lastTs < ACTIVE_SUB_MS })).sort((a, b) => b.lastTs - a.lastTs);
    let status = 'ended';
    if (s.proc) status = s.proc.status === 'busy' ? 'busy' : 'idle';
    // heurística: ferramenta pendente há >8s (exceto Agent/Task) = provavelmente esperando permissão do usuário
    if (status === 'busy' && pend && now - pend.ts > 8000 && !['Agent', 'Task', 'Bash'].includes(pend.name)) status = 'waiting';
    else if (now - s.lastTs < 60e3) status = 'idle';
    out.push({ id: s.id, title: s.title || s.lastPrompt || '(sem título)', project: s.project, cwd: s.cwd, branch: s.branch, model: s.model,
      status, kind: s.proc?.kind || '', pid: s.proc?.pid || null, tokens: s.tokens, cost: s.cost, tools: s.tools, errors: s.errors,
      lastTs: s.lastTs, startTs: s.startTs, current: (status === 'busy' || status === 'waiting') && pend ? pend : null,
      activity: (() => { const m0 = Math.floor(now / 60000); return Array.from({ length: 20 }, (_, i) => s.act[m0 - 19 + i] || 0); })(), todos: s.todos.length, agentCount: subs.length, agentsRunning: subs.filter(a => a.running).length,
      todayCost: s.daily[today]?.cost || 0, todayTokens: s.daily[today]?.tokens || 0 });
  }
  out.sort((a, b) => (rank(a) - rank(b)) || b.lastTs - a.lastTs);
  return { now, sessions: out.slice(0, 60), daily };
}
const rank = s => ({ waiting: 0, busy: 1, idle: 2 }[s.status] ?? 3);

function detail(id) {
  const s = sessions.get(id); if (!s) return null;
  const now = Date.now();
  return { id, events: s.events.slice(-250), todos: s.todos,
    agents: [...s.agents.values()].map(a => ({ id: a.id, type: a.type, desc: a.desc, startTs: a.startTs, lastTs: a.lastTs, tools: a.tools, cost: a.cost,
      last: a.last, running: now - a.lastTs < ACTIVE_SUB_MS, events: a.events.slice(-25) })).sort((x, y) => y.lastTs - x.lastTs).slice(0, 30) };
}

const clients = new Set();
const pub = path.join(__dirname, 'public');
http.createServer((req, res) => {
  if (req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    clients.add(res); req.on('close', () => clients.delete(res));
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`); return;
  }
  const m = req.url.match(/^\/api\/session\/([\w-]+)$/);
  if (m) { const d = detail(m[1]); res.writeHead(d ? 200 : 404, { 'content-type': 'application/json' }); return res.end(JSON.stringify(d || {})); }
  const f = req.url === '/' ? 'index.html' : req.url.replace(/[^\w.\-]/g, '');
  fs.readFile(path.join(pub, f), (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const mime = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json' };
    res.writeHead(200, { 'content-type': mime[f.split('.').pop()] || 'text/plain' }); res.end(buf);
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Claude Monitor → http://localhost:${PORT}`));

scan();
setInterval(() => { scan();
  // time-based changes (subagent running state, "now") also need refresh while clients are watching
  if (clients.size && (dirty || true)) { const data = `data: ${JSON.stringify(snapshot())}\n\n`; for (const c of clients) c.write(data); dirty = false; }
}, POLL_MS);
