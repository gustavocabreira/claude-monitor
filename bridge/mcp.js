#!/usr/bin/env node
// Servidor MCP (stdio, zero dependências) que expõe o bridge do claude-monitor às sessões do Claude Code.
// Tools: bridge_peers, bridge_send, bridge_inbox.  Requer o monitor rodando (MONITOR_URL, padrão http://127.0.0.1:7777).
const http = require('http');
const BASE = new URL(process.env.MONITOR_URL || 'http://127.0.0.1:7777');

function call(method, path, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: BASE.hostname, port: BASE.port, path, method, headers: data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {} }, res => {
      let b = ''; res.on('data', c => b += c); res.on('end', () => { try { resolve({ code: res.statusCode, body: JSON.parse(b) }); } catch { reject(new Error('resposta inválida do monitor')); } });
    });
    req.on('error', () => reject(new Error(`monitor inacessível em ${BASE.origin} — rode "npm start" no claude-monitor`)));
    if (data) req.write(data); req.end();
  });
}

const TOOLS = [
  { name: 'bridge_peers', description: 'Lista as outras sessões vivas do Claude Code (id, projeto, branch, status) com as quais você pode trocar mensagens.', inputSchema: { type: 'object', properties: {} } },
  { name: 'bridge_send', description: 'Envia uma mensagem a outra sessão (aparece no contexto dela no próximo prompt). Seu id vem no contexto como "[bridge] seu id: …"; passe-o em `from`.',
    inputSchema: { type: 'object', required: ['to', 'text'], properties: { to: { type: 'string', description: 'id (ou prefixo único ≥4 chars) da sessão destino' }, text: { type: 'string' }, from: { type: 'string', description: 'seu id de sessão' } } } },
  { name: 'bridge_inbox', description: 'Lê (e marca como lidas) as mensagens pendentes endereçadas a você.', inputSchema: { type: 'object', required: ['me'], properties: { me: { type: 'string', description: 'seu id de sessão' } } } },
];

async function runTool(name, a = {}) {
  if (name === 'bridge_peers') { const r = await call('GET', '/api/bridge/peers'); return r.body.map(p => `${p.id}  ${p.project}${p.branch ? ' · ' + p.branch : ''}  [${p.status}]  ${p.title}`).join('\n') || '(nenhuma outra sessão viva)'; }
  if (name === 'bridge_send') { const r = await call('POST', '/api/bridge/send', { from: a.from, to: a.to, text: a.text }); if (r.code !== 200) throw new Error(r.body.error); return `enviada (#${r.body.id})`; }
  if (name === 'bridge_inbox') { const r = await call('GET', '/api/bridge/inbox?to=' + encodeURIComponent(a.me)); return r.body.map(m => `de ${m.from}: ${m.text}`).join('\n---\n') || '(sem mensagens)'; }
  throw new Error('tool desconhecida: ' + name);
}

const send = o => process.stdout.write(JSON.stringify(o) + '\n');
let buf = '';
process.stdin.setEncoding('utf8').on('data', chunk => {
  buf += chunk; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line) continue;
    let m; try { m = JSON.parse(line); } catch { continue; }
    handle(m);
  }
});
async function handle(m) {
  const { id, method, params } = m;
  if (id === undefined) return;                                   // notificações não têm resposta
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'claude-monitor-bridge', version: '0.1.0' } } });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    try { send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: await runTool(params.name, params.arguments) }] } }); }
    catch (e) { send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: e.message }] } }); }
    return;
  }
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'método não suportado' } });
}
