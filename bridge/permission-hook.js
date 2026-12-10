#!/usr/bin/env node
// Hook PermissionRequest: leva o pedido de permissão ao painel do monitor e espera a decisão (Aprovar/Negar).
// Sem decisão (painel fechado, monitor fora do ar, prazo vencido) sai em silêncio e o diálogo do terminal segue normal.
// Prazo: PERMISSION_WAIT_MS (padrão 30000). O "timeout" do hook em settings.json (segundos) deve ser maior que isso.
const http = require('http');
const BASE = new URL(process.env.MONITOR_URL || 'http://127.0.0.1:7777');
const WAIT = Math.min(Math.max(+process.env.PERMISSION_WAIT_MS || 30000, 1000), 300000);
let input = ''; process.stdin.setEncoding('utf8').on('data', c => input += c).on('end', () => {
  let d; try { d = JSON.parse(input); } catch { return; }
  const body = JSON.stringify({ session_id: d.session_id, agent_id: d.agent_id, tool_name: d.tool_name, tool_input: d.tool_input, cwd: d.cwd, wait_ms: WAIT });
  const req = http.request({ host: BASE.hostname, port: BASE.port, path: '/api/approvals/request', method: 'POST', timeout: WAIT + 3000,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => {
    let b = ''; res.on('data', c => b += c); res.on('end', () => {
      let r; try { r = JSON.parse(b).decision; } catch { return; }
      if (!r || (r.behavior !== 'allow' && r.behavior !== 'deny')) return;
      const decision = r.behavior === 'allow' ? { behavior: 'allow' } : { behavior: 'deny', message: r.message || 'Negado pelo painel do claude-monitor.' };
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
    });
  });
  req.on('error', () => {}); req.on('timeout', () => req.destroy());
  req.end(body);
});
