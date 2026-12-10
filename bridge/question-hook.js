#!/usr/bin/env node
// Hook PreToolUse (matcher "AskUserQuestion"): leva a pergunta do agente ao painel do monitor e espera a resposta.
// Respondida no painel → allow + updatedInput { questions, answers } (a pergunta some do terminal).
// Sem resposta (painel fechado, monitor fora, prazo vencido, "Deixar no terminal") → sai em silêncio e a pergunta normal aparece.
// ATENÇÃO: PreToolUse é bloqueante — enquanto o hook espera, a pergunta ainda não aparece no terminal.
// Prazo: QUESTION_WAIT_MS (padrão 20000). O "timeout" do hook em settings.json (segundos) deve ser maior que isso.
const http = require('http');
const BASE = new URL(process.env.MONITOR_URL || 'http://127.0.0.1:7777');
const WAIT = Math.min(Math.max(+process.env.QUESTION_WAIT_MS || 20000, 1000), 300000);
let input = ''; process.stdin.setEncoding('utf8').on('data', c => input += c).on('end', () => {
  let d; try { d = JSON.parse(input); } catch { return; }
  if (d.tool_name !== 'AskUserQuestion' || !Array.isArray(d.tool_input?.questions)) return;
  const body = JSON.stringify({ kind: 'question', session_id: d.session_id, agent_id: d.agent_id, tool_name: d.tool_name, tool_input: d.tool_input, cwd: d.cwd, wait_ms: WAIT });
  const req = http.request({ host: BASE.hostname, port: BASE.port, path: '/api/approvals/request', method: 'POST', timeout: WAIT + 3000,
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => {
    let b = ''; res.on('data', c => b += c); res.on('end', () => {
      let r; try { r = JSON.parse(b).decision; } catch { return; }
      if (!r || r.behavior !== 'answer' || !r.answers) return;
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow',
        permissionDecisionReason: 'Respondido no painel do claude-monitor.', updatedInput: { ...d.tool_input, answers: r.answers } } }));
    });
  });
  req.on('error', () => {}); req.on('timeout', () => req.destroy());
  req.end(body);
});
