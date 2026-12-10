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

## Aprovar permissões pelo painel (opcional)

Quando uma sessão pede permissão (ex.: `Bash: rm -rf dist`), o painel mostra um cartão vermelho com **Aprovar** / **Negar**, sem você ir ao terminal.

### Pré-requisitos

- Monitor rodando (`npm start`) e **uma aba do painel aberta** (pode estar em segundo plano).
- Sessão do Claude Code em modo que pede permissão (ex.: `default`). Em modo automático/bypass nada é pedido, então não há o que aprovar.

### Instalar

Adicione o hook `PermissionRequest` em `~/.claude/settings.json` (pode ficar junto do `UserPromptSubmit` acima):
```json
{ "hooks": { "PermissionRequest": [ { "hooks": [ { "type": "command", "command": "node /caminho/claude-monitor/bridge/permission-hook.js", "timeout": 40 } ] } ] } }
```
Sessões já abertas não recarregam hooks: reinicie-as. `MONITOR_URL` muda o endereço do monitor (padrão `http://127.0.0.1:7777`).

### Como funciona

1. O hook recebe o pedido do Claude Code e faz `POST /api/approvals/request`, depois espera a resposta.
2. O servidor só segura o pedido se houver aba do monitor aberta (e o pedido trouxer `session_id`); do contrário responde na hora sem decisão.
3. Você clica em Aprovar/Negar (ou usa `Y`/`N`). O hook devolve a decisão ao Claude Code. **Negar** envia a mensagem "Negado pelo painel do claude-monitor.".
4. Prazo: `PERMISSION_WAIT_MS` (padrão 30000, entre 1000 e 300000). Sem decisão, monitor fora do ar ou aba fechada, o hook sai com saída vazia e o diálogo do terminal segue normal. Mantenha o `timeout` do hook (em segundos) maior que o prazo, por isso 40 para 30 s.

### Onde o cartão aparece

- Visão 3D: balão sobre a mesa do agente (do subagente, se for ele) e cartão no topo da sidebar do agente aberto; o painel abre a sessão que pediu.
- Lista: cartão sob a linha da sessão.
- Se a sessão não está visível, o cartão fica numa pilha no canto da tela.
- Subagentes aparecem como "Subagente pede permissão" com "↳ tipo · objetivo". Cada cartão mostra a contagem regressiva do prazo.
- O selo da sessão fica "pede permissão" (vermelho) e depois "concluiu" (verde) quando ela termina.

### Atalhos

`Y` aprova e `N` nega o pedido da sessão aberta (ou, se não houver, o primeiro da fila). Não funcionam com o foco num campo de texto nem com ⌘/Ctrl/Alt.

### Testar

- Com Claude: abra uma sessão **nova** com `claude --permission-mode default`, deixe uma aba do monitor aberta e peça "crie um arquivo teste.txt". O cartão deve aparecer.
- Sem Claude, com o monitor e uma aba abertos:
  ```bash
  echo '{"session_id":"teste","tool_name":"Bash","tool_input":{"command":"echo oi"},"cwd":"/tmp"}' \
    | MONITOR_URL=http://127.0.0.1:7777 PERMISSION_WAIT_MS=20000 node bridge/permission-hook.js
  ```
  Aprove ou negue no painel: o hook imprime o JSON da decisão. Sem clicar, a saída é vazia. (O cartão só aparece no mapa/lista se o `session_id` for de uma sessão real; senão cai na pilha do canto.)

### API

- `POST /api/approvals/request` com `session_id`, `agent_id`, `tool_name`, `tool_input`, `cwd`, `wait_ms`. Responde `{ "decision": { "behavior", "message" } }` ou `{ "decision": null }`.
- `POST /api/approvals/<id>/decide` com `{ "behavior": "allow" | "deny", "message"? }`. `404` se o pedido já foi decidido ou expirou. O `<id>` vem em `approvals` no stream `/events`.

### Segurança

- Só `127.0.0.1`; `Host`/`Origin` não locais recebem 403 (mesma defesa do bridge).
- Qualquer processo local pode decidir um pedido, então não exponha a porta (proxy, túnel). Aprovar pelo celular fica para depois.

### Limitações

- Não confirmado na documentação oficial: se o diálogo do terminal fica bloqueado durante a espera, nem se o hook recebe `agent_id` de subagentes. Sem `agent_id`, o pedido aparece como da sessão principal.
- `AskUserQuestion` ainda não é respondido pelo painel.
- Pedidos ficam só em memória (máx. 50 pendentes); reiniciar o monitor os perde.
- Hooks não rodam em `claude -p`.

## Responder perguntas do agente pelo painel (opcional)

Quando o agente usa a pergunta interativa (`AskUserQuestion`), o painel mostra as opções (com campo "Outro") e **Responder**; a pergunta some do terminal.
Hook `PreToolUse` com matcher `AskUserQuestion` em `~/.claude/settings.json`:
```json
{ "hooks": { "PreToolUse": [ { "matcher": "AskUserQuestion", "hooks": [ { "type": "command", "command": "node /caminho/claude-monitor/bridge/question-hook.js", "timeout": 30 } ] } ] } }
```
- Responde com `allow` + `updatedInput` (`questions` originais + `answers`: texto da pergunta → rótulo, lista se for múltipla escolha, ou o texto livre).
- Na 3D o balão sobre a mesa só avisa; o formulário fica na sidebar do agente (abre sozinha se nenhum estiver aberto). Cada pergunta precisa de uma resposta.
- **Atenção:** `PreToolUse` é bloqueante. Enquanto o hook espera (`QUESTION_WAIT_MS`, padrão 20000, com o painel aberto), a pergunta ainda não aparece no terminal. Use **Deixar no terminal** para liberar na hora. Sem resposta no prazo ou com o painel fechado, a pergunta normal aparece.
- Mantenha o `timeout` do hook (segundos) maior que `QUESTION_WAIT_MS`.
- Não confirmado: o formato do `updatedInput` vem da documentação do Agent SDK, e a doc diz que `AskUserQuestion` pode não estar disponível em subagentes.
- API: mesmo `POST /api/approvals/request` com `kind: "question"`; decisão em `POST /api/approvals/<id>/decide` com `{"behavior":"answer","answers":{...}}` ou `{"behavior":"skip"}`.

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
