// Carregador de provedores + validação do contrato. Veja docs/PROVIDERS.md.
// Uso como CLI:  node providers/index.js --check <id|arquivo> [--fixture <dir>]
const fs = require('fs'), path = require('path');

const STATUSES = ['busy', 'waiting', 'idle', 'ended'];
const CATS = ['read', 'edit', 'write', 'run', 'search', 'web', 'agent', 'skill', 'ask', 'other'];
const KINDS = ['prompt', 'tool', 'text', 'error', 'turn'];

const num = (v, d = 0) => (typeof v === 'number' && isFinite(v) ? v : d);
const str = (v, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const numOrNull = v => (typeof v === 'number' && isFinite(v) ? v : null);

// Modo tolerante: completa campos ausentes com defaults seguros. Devolve null se a sessão é inutilizável
// (sem id). `warn(msg)` recebe avisos (o chamador deve deduplicar).
function validateSession(s, warn = () => {}) {
  if (!s || typeof s !== 'object') { warn('sessão não é um objeto'); return null; }
  if (typeof s.id !== 'string' || !s.id) { warn('sessão sem "id" (string obrigatória)'); return null; }
  if (!/^[\w:.-]+$/.test(s.id)) { warn(`id "${s.id}" fora do formato [\\w:.-]+`); return null; }
  const t = s.tokens && typeof s.tokens === 'object' ? s.tokens : {};
  let status = s.status;
  if (!STATUSES.includes(status)) { warn(`status "${status}" inválido; usando "idle"`); status = 'idle'; }
  let current = null;
  if (s.current && typeof s.current === 'object') {
    current = { name: str(s.current.name), cat: CATS.includes(s.current.cat) ? s.current.cat : 'other', target: str(s.current.target), ts: num(s.current.ts) };
  }
  const activity = Array.from({ length: 20 }, (_, i) => num(Array.isArray(s.activity) ? s.activity[i] : 0));
  const daily = {};
  if (s.daily && typeof s.daily === 'object') for (const [k, v] of Object.entries(s.daily)) daily[k] = { cost: numOrNull(v?.cost), tokens: num(v?.tokens) };
  return {
    ...s,
    id: s.id,
    title: str(s.title, '(sem título)') || '(sem título)',
    project: str(s.project), cwd: str(s.cwd), branch: str(s.branch), model: str(s.model),
    status, kind: str(s.kind), pid: typeof s.pid === 'number' ? s.pid : null,
    tokens: { in: num(t.in), out: num(t.out), cr: num(t.cr), cw: num(t.cw) },
    cost: numOrNull(s.cost),                   // null = provedor não conhece custo
    tools: num(s.tools), errors: num(s.errors),
    lastTs: num(s.lastTs), startTs: num(s.startTs),
    current, activity,
    todos: Array.isArray(s.todos) ? s.todos.length : num(s.todos),
    agentCount: num(s.agentCount), agentsRunning: num(s.agentsRunning),
    todayCost: numOrNull(s.todayCost), todayTokens: num(s.todayTokens),
    daily,
  };
}

function validateDetail(d, warn = () => {}) {
  if (!d || typeof d !== 'object') return null;
  const events = (Array.isArray(d.events) ? d.events : []).filter(e => e && typeof e === 'object').map(e => {
    if (!KINDS.includes(e.kind)) warn(`evento com kind "${e.kind}" inválido; usando "text"`);
    return { ...e, ts: num(e.ts), kind: KINDS.includes(e.kind) ? e.kind : 'text', text: str(e.text), turn: num(e.turn),
      ...(e.kind === 'tool' ? { name: str(e.name), cat: CATS.includes(e.cat) ? e.cat : 'other', target: str(e.target) } : {}) };
  });
  const agents = (Array.isArray(d.agents) ? d.agents : []).filter(a => a && a.id != null).map(a => ({
    ...a, id: str(a.id), type: str(a.type), desc: str(a.desc), startTs: num(a.startTs), lastTs: num(a.lastTs), tools: num(a.tools),
    cost: numOrNull(a.cost), last: a.last || null, running: !!a.running, events: Array.isArray(a.events) ? a.events : [] }));
  const todos = (Array.isArray(d.todos) ? d.todos : []).map(t => ({ text: str(t?.text), status: str(t?.status, 'pending') }));
  return { events, todos, agents };
}

function loadFile(file) {
  const p = require(file);
  const m = p && p.default ? p.default : p;
  if (!m || typeof m.id !== 'string' || !/^[a-z0-9][\w.-]*$/i.test(m.id)) throw new Error('"id" ausente ou inválido (use [A-Za-z0-9_.-], sem ":")');
  for (const f of ['detect', 'poll', 'sessions', 'detail']) if (typeof m[f] !== 'function') throw new Error(`função "${f}" ausente`);
  return { ...m, label: m.label || m.id };
}

// Registro em tempo de execução: carrega, filtra (PROVIDERS), detecta, e isola erros.
function createRegistry({ dir = __dirname, only = process.env.PROVIDERS, log = console } = {}) {
  const seen = new Set();
  const once = (key, msg) => { if (seen.has(key)) return; seen.add(key); log.error(`[providers] ${msg}`); };
  const filter = only ? only.split(',').map(s => s.trim()).filter(Boolean) : null;
  const active = [];
  let files = []; try { files = fs.readdirSync(dir).filter(f => f.endsWith('.js') && f !== 'index.js' && !f.startsWith('_')).sort(); } catch {}
  for (const f of files) {
    let p;
    try { p = loadFile(path.join(dir, f)); } catch (e) { once(`load:${f}`, `${f}: falha ao carregar: ${e.message}`); continue; }
    if (filter && !filter.includes(p.id)) continue;
    if (active.some(a => a.id === p.id)) { once(`dup:${p.id}`, `${f}: id "${p.id}" duplicado; ignorado`); continue; }
    let ok = false;
    try { ok = !!p.detect({ now: Date.now() }); } catch (e) { once(`detect:${p.id}`, `${p.id}: detect() lançou erro: ${e.message}`); }
    if (!ok) continue;
    p.idPrefix = typeof p.idPrefix === 'string' ? p.idPrefix : p.id + ':';
    if (active.some(a => a.idPrefix === p.idPrefix)) { once(`pfx:${p.id}`, `${p.id}: idPrefix "${p.idPrefix}" já usado; ignorado`); continue; }
    active.push(p);
  }

  const call = (p, what, fn, fallback) => {
    try { return fn(); } catch (e) { once(`${what}:${p.id}`, `${p.id}: ${what}() lançou erro: ${e.message}`); return fallback; }
  };
  const ctx = () => ({ now: Date.now(), env: process.env });

  return {
    active,
    poll() { for (const p of active) call(p, 'poll', () => p.poll(ctx()), undefined); },
    // Sessões normalizadas de todos os provedores, com id global, provider e providerLabel.
    sessions(now = Date.now()) {
      const out = [];
      for (const p of active) {
        const list = call(p, 'sessions', () => p.sessions({ ...ctx(), now }), []);
        if (!Array.isArray(list)) { once(`ret:${p.id}`, `${p.id}: sessions() deve devolver array`); continue; }
        for (const raw of list) {
          const s = validateSession(raw, w => once(`inv:${p.id}:${w}`, `${p.id}: ${w}`));
          if (!s) continue;
          out.push({ ...s, id: p.idPrefix + s.id, provider: p.id, providerLabel: p.label });
        }
      }
      return out;
    },
    detail(id, now = Date.now()) {
      const cands = active.filter(p => p.idPrefix && id.startsWith(p.idPrefix));
      for (const p of active.filter(p => !p.idPrefix)) cands.push(p);
      for (const p of cands) {
        const local = id.slice(p.idPrefix.length);
        const d = call(p, 'detail', () => p.detail(local, { ...ctx(), now }), null);
        const v = validateDetail(d, w => once(`invd:${p.id}:${w}`, `${p.id}: ${w}`));
        if (v) return { id, provider: p.id, providerLabel: p.label, ...v };
      }
      return null;
    },
  };
}

// ---- CLI: node providers/index.js --check <id> [--fixture <dir>] ----
function check(argv) {
  const target = argv[argv.indexOf('--check') + 1];
  const fi = argv.indexOf('--fixture'), fixtureDir = fi >= 0 ? path.resolve(argv[fi + 1]) : undefined;
  if (!target) { console.error('uso: node providers/index.js --check <id|arquivo> [--fixture <dir>]'); return 2; }
  const cands = [target, target + '.js', path.join(__dirname, target), path.join(__dirname, target + '.js')];
  let p, errors = 0, warnings = 0;
  const fail = m => { errors++; console.log('  [ERRO] ' + m); }, warn = m => { warnings++; console.log('  [aviso] ' + m); };
  const files = fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && f !== 'index.js');
  const file = cands.find(c => fs.existsSync(c) && fs.statSync(c).isFile())
    || files.map(f => path.join(__dirname, f)).find(f => { try { return loadFile(f).id === target; } catch { return false; } });
  if (!file) { console.error(`provedor "${target}" não encontrado em providers/`); return 2; }
  try { p = loadFile(path.resolve(file)); } catch (e) { console.error('falha ao carregar: ' + e.message); return 1; }
  console.log(`provedor: ${p.id} (${p.label}) [${path.basename(file)}]`);
  const ctx = () => ({ now: Date.now(), env: process.env, fixtureDir });
  try { console.log('detect():', !!p.detect(ctx())); } catch (e) { fail('detect() lançou: ' + e.message); }
  let list = [];
  try { p.poll(ctx()); list = p.sessions(ctx()); } catch (e) { fail('poll()/sessions() lançou: ' + e.stack); }
  if (!Array.isArray(list)) { fail('sessions() deve devolver array'); list = []; }
  console.log(`sessões devolvidas: ${list.length}`);
  const ids = new Set();
  list.forEach((raw, i) => {
    if (ids.has(raw?.id)) fail(`id duplicado: ${raw.id}`); ids.add(raw?.id);
    const s = validateSession(raw, m => warn(`sessão #${i}: ${m}`));
    if (!s) return fail(`sessão #${i} inválida (descartada pelo servidor)`);
    for (const k of Object.keys(s)) if (raw[k] === undefined && ['title', 'status', 'tokens', 'lastTs', 'activity', 'cost'].includes(k)) warn(`sessão #${i}: campo "${k}" ausente (default aplicado)`);
  });
  if (list[0]) {
    const s = validateSession(list[0]);
    if (s) {
      console.log('\namostra normalizada (sessão 0):'); console.log(JSON.stringify({ ...s, activity: s.activity.join(',') }, null, 2));
      try {
        const d = validateDetail(p.detail(String(list[0].id), ctx()), m => warn('detalhe: ' + m));
        if (!d) warn('detail(id) devolveu null para a primeira sessão'); else console.log(`\ndetalhe: ${d.events.length} eventos, ${d.agents.length} agentes, ${d.todos.length} todos`);
      } catch (e) { fail('detail() lançou: ' + e.message); }
    }
  }
  console.log(`\n${errors ? 'FALHOU' : 'OK'}: ${errors} erro(s), ${warnings} aviso(s)`);
  return errors ? 1 : 0;
}

module.exports = { createRegistry, validateSession, validateDetail, STATUSES, CATS, KINDS };
if (require.main === module) {
  const a = process.argv.slice(2);
  if (a.includes('--check')) process.exitCode = check(a);
  else { const r = createRegistry(); console.log('provedores ativos:', r.active.map(p => p.id).join(', ') || '(nenhum)'); }
}
