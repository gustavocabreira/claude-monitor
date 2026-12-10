// Pedidos de permissão pendentes. O hook PermissionRequest (bridge/permission-hook.js) abre um pedido e
// espera; o painel decide por POST /api/approvals/<id>/decide. Em memória, zero dependências.
// Pedido: { id, sid, agent, tool, input, ts, expires }. Decisão: 'allow' | 'deny' | null (sem decisão → diálogo do terminal).
const MAX_PENDING = 50, MAX_WAIT = 600e3;

function createApprovals(onChange = () => {}) {
  const pending = new Map(); let seq = 0;

  // Abre o pedido e devolve uma Promise com { behavior, message }; resolve com null no prazo ou se o hook desistir.
  function request({ sid, agent, tool, input, cwd }, waitMs, signal) {
    if (pending.size >= MAX_PENDING) return Promise.resolve(null);
    waitMs = Math.min(Math.max(+waitMs || 0, 1000), MAX_WAIT);
    return new Promise(resolve => {
      const id = String(++seq) + '-' + Math.random().toString(36).slice(2, 7), ts = Date.now();
      const done = r => { clearTimeout(timer); if (pending.delete(id)) onChange(); resolve(r); };
      const timer = setTimeout(() => done(null), waitMs);
      pending.set(id, { id, sid, agent: agent || null, tool: String(tool || '?'), input: input ?? null, cwd: cwd || null, ts, expires: ts + waitMs, done });
      onChange();
      signal?.addEventListener('abort', () => done(null), { once: true });
    });
  }

  function decide(id, behavior, message) {
    const p = pending.get(id); if (!p) return false;
    if (behavior !== 'allow' && behavior !== 'deny') return false;
    p.done({ behavior, message: message ? String(message).slice(0, 500) : undefined }); return true;
  }

  // visão pública para o painel (entrada resumida)
  function list() {
    return [...pending.values()].map(p => ({ id: p.id, sid: p.sid, agent: p.agent, tool: p.tool, cwd: p.cwd, ts: p.ts, expires: p.expires, summary: summarize(p.tool, p.input), detail: detail(p.input) }));
  }
  return { request, decide, list, size: () => pending.size };
}

const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function summarize(tool, i) {
  if (!i || typeof i !== 'object') return '';
  if (tool === 'Bash') return clip(i.command, 200);
  if (i.file_path) return clip(i.file_path, 200);
  if (i.path) return clip(i.path, 200);
  if (i.url) return clip(i.url, 200);
  if (i.pattern) return clip(i.pattern, 200);
  return clip(JSON.stringify(i), 200);
}
function detail(i) { try { return clip(JSON.stringify(i, null, 2), 1500); } catch { return ''; } }

module.exports = { createApprovals };
