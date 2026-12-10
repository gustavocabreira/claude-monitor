// Broker de mensagens entre sessões. Em memória (zero dependências); o monitor é o ponto central.
// Mensagem: { id, from, to, text, ts, readTs|null }. Endereços são ids de sessão (ou prefixo único com ≥4 chars).
const MAX_MSGS = 500, MAX_TEXT = 4000;

function createBroker() {
  const msgs = []; let seq = 0;

  // Endereço: "<sessão>" ou "<sessão>/<agente>" (subagente). A sessão aceita id exato ou prefixo único (≥4);
  // o agente aceita id exato/prefixo (≥3) da lista da sessão ou, se ainda não visível no monitor, um id literal seguro.
  function resolve(id, sessions) {
    id = String(id || '').trim(); if (!id) return null;
    const [sp, ap] = id.split('/'); if (id.split('/').length > 2) return null;
    let sid = null; const exact = sessions.find(s => s.id === sp);
    if (exact) sid = exact.id; else if (sp.length >= 4) { const m = sessions.filter(s => s.id.startsWith(sp)); if (m.length === 1) sid = m[0].id; }
    if (!sid) return null; if (ap === undefined) return sid;
    if (!/^[\w.-]{3,80}$/.test(ap)) return null;
    const list = sessions.find(s => s.id === sid).agentList || [], hit = list.find(a => a.id === ap) || list.filter(a => a.id.startsWith(ap))[0];
    return sid + '/' + (hit ? hit.id : ap);
  }

  function send({ from, to, text }, sessions) {
    text = String(text ?? '').trim();
    if (!text) return { error: 'texto vazio' };
    if (text.length > MAX_TEXT) return { error: `texto acima de ${MAX_TEXT} caracteres` };
    const dst = resolve(to, sessions); if (!dst) return { error: `destino "${to}" não encontrado (ou ambíguo); use bridge_peers` };
    const src = from ? resolve(from, sessions) : null;
    if (from && !src) return { error: `remetente "${from}" desconhecido` };
    if (src && src === dst) return { error: 'remetente e destino são o mesmo endereço' };
    const m = { id: ++seq, from: src || 'externo', to: dst, text, ts: Date.now(), readTs: null };
    msgs.push(m); if (msgs.length > MAX_MSGS) msgs.shift();
    return { message: m };
  }

  // mensagens não lidas para `to`; consume marca como lidas
  function inbox(to, sessions, consume = true) {
    const dst = resolve(to, sessions) || String(to || '');
    const out = msgs.filter(m => m.to === dst && !m.readTs);
    if (consume) { const now = Date.now(); for (const m of out) m.readTs = now; }
    return out;
  }

  // visão pública para o painel: sem corpo completo
  function recent(limit = 40) {
    return msgs.slice(-limit).map(m => ({ id: m.id, from: m.from, to: m.to, ts: m.ts, readTs: m.readTs, preview: m.text.replace(/\s+/g, ' ').slice(0, 160) }));
  }

  return { send, inbox, recent, resolve };
}

module.exports = { createBroker };
