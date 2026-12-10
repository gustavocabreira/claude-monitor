// Pedidos de permissão pendentes. O hook PermissionRequest (bridge/permission-hook.js) abre um pedido e
// espera; o painel decide por POST /api/approvals/<id>/decide. Em memória, zero dependências.
// Pedido: { id, sid, agent, tool, input, kind, ts, expires }. kind: 'permission' (allow/deny) ou 'question' (AskUserQuestion: answers).
// Decisão: { behavior:'allow'|'deny' } | { behavior:'answer', answers } | null (sem decisão → o terminal segue normal).
const MAX_PENDING = 50, MAX_WAIT = 600e3;

function createApprovals(onChange = () => {}) {
  const pending = new Map(); let seq = 0;

  // Abre o pedido e devolve uma Promise com { behavior, message }; resolve com null no prazo ou se o hook desistir.
  function request({ sid, agent, tool, input, cwd, kind }, waitMs, signal) {
    if (pending.size >= MAX_PENDING) return Promise.resolve(null);
    waitMs = Math.min(Math.max(+waitMs || 0, 1000), MAX_WAIT);
    return new Promise(resolve => {
      const id = String(++seq) + '-' + Math.random().toString(36).slice(2, 7), ts = Date.now();
      const done = r => { clearTimeout(timer); if (pending.delete(id)) onChange(); resolve(r); };
      const timer = setTimeout(() => done(null), waitMs);
      pending.set(id, { id, sid, agent: agent || null, tool: String(tool || '?'), input: input ?? null, cwd: cwd || null, kind: kind === 'question' ? 'question' : 'permission', ts, expires: ts + waitMs, done });
      onChange();
      signal?.addEventListener('abort', () => done(null), { once: true });
    });
  }

  // permissão: behavior 'allow'|'deny'. pergunta: 'answer' (com answers) ou 'skip' (deixa para o terminal).
  function decide(id, behavior, message, answers) {
    const p = pending.get(id); if (!p) return false;
    if (behavior === 'skip') { p.done(null); return true; }
    if (p.kind === 'question') {
      if (behavior !== 'answer') return false;
      const clean = cleanAnswers(p.input, answers); if (!clean) return false;
      p.done({ behavior: 'answer', answers: clean }); return true;
    }
    if (behavior !== 'allow' && behavior !== 'deny') return false;
    p.done({ behavior, message: message ? String(message).slice(0, 500) : undefined }); return true;
  }

  // visão pública para o painel (entrada resumida)
  function list() {
    return [...pending.values()].map(p => ({ id: p.id, sid: p.sid, agent: p.agent, tool: p.tool, cwd: p.cwd, ts: p.ts, expires: p.expires, kind: p.kind, questions: p.kind === 'question' ? questionsOf(p.input) : undefined, summary: p.kind === 'question' ? clip(questionsOf(p.input)[0]?.question, 200) : summarize(p.tool, p.input), detail: p.kind === 'question' ? '' : detail(p.input) }));
  }
  return { request, decide, list, size: () => pending.size };
}

// perguntas do AskUserQuestion, saneadas (o painel só precisa do texto, rótulos e se é múltipla escolha)
function questionsOf(i) {
  const qs = Array.isArray(i?.questions) ? i.questions.slice(0, 4) : [];
  return qs.map(q => ({ question: clip(q?.question, 400), header: clip(q?.header, 40), multiSelect: !!q?.multiSelect,
    options: (Array.isArray(q?.options) ? q.options.slice(0, 6) : []).map(o => ({ label: clip(o?.label, 120), description: clip(o?.description, 240) })) }));
}
// só aceita respostas para perguntas que existem; valores texto (rótulo ou texto livre) ou lista de textos
function cleanAnswers(input, answers) {
  if (!answers || typeof answers !== 'object') return null;
  const valid = new Set((Array.isArray(input?.questions) ? input.questions : []).map(q => q?.question)), out = {};
  for (const [k, v] of Object.entries(answers)) {
    if (!valid.has(k)) continue;
    if (typeof v === 'string' && v.trim()) out[k] = v.trim().slice(0, 500);
    else if (Array.isArray(v)) { const l = v.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 500)).slice(0, 10); if (l.length) out[k] = l; }
  }
  return Object.keys(out).length ? out : null;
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
