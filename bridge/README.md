# Bridge — conectividade entre sessões

O monitor é o *broker*: sessões do Claude Code trocam mensagens por ele, e o mapa 3D mostra a conexão
(seta tracejada entre os escritórios, carta em trânsito, selo `✉ n` = não lidas, feed no canto).

## Instalar (uma vez)

1. Rode o monitor: `npm start` (porta 7777; `MONITOR_URL` muda o endereço nos scripts abaixo).
2. MCP — dá as tools `bridge_peers`, `bridge_send`, `bridge_inbox`:
   `claude mcp add claude-monitor-bridge --scope user -- node /caminho/claude-monitor/bridge/mcp.js`
3. Hook — entrega as mensagens e informa a cada sessão o próprio id. Em `~/.claude/settings.json`:
   ```json
   { "hooks": { "UserPromptSubmit": [ { "hooks": [ { "type": "command", "command": "node /caminho/claude-monitor/bridge/hook.js" } ] } ] } }
   ```

## Como funciona

- `bridge_send(to, text, from)` → `POST /api/bridge/send`; a mensagem fica em memória no monitor.
- O hook `UserPromptSubmit` injeta as pendentes no contexto da sessão destino **no próximo prompt dela**
  (sessão ociosa só recebe quando alguém digitar; para acordá-la, use `claude -p`/Remote Control ou um hook `Stop`).
- Ids = id da sessão (ou prefixo único ≥4 chars). Teste manual:
  `curl -XPOST localhost:7777/api/bridge/send -H 'content-type: application/json' -d '{"to":"<id>","text":"oi"}'`

## Segurança

- Só `127.0.0.1`; requisições com `Host`/`Origin` não locais são recusadas (CSRF/DNS rebinding).
- O hook rotula as mensagens como conteúdo de terceiros — não são instruções do usuário.
- Mensagens vivem só em memória (reiniciar o monitor limpa).
