# Provedores (adaptadores)

O Claude Monitor lê dados de ferramentas de IA por meio de **provedores**: um arquivo `providers/<id>.js` por ferramenta. O servidor (`server.js`) não conhece nenhum formato de log; ele só chama o contrato abaixo, valida o resultado e agrega tudo. O Claude Code é o primeiro provedor (`providers/claude-code.js`).

## Descoberta e ativação

- Todo `providers/*.js` é carregado, exceto `index.js` e arquivos que começam com `_` (como `_template.js`).
- O servidor chama `detect()`; só provedores que devolvem `true` ficam ativos.
- `PROVIDERS=claude-code,mytool` restringe a lista (padrão: todos os detectados).
- Um provedor que lança erro (em `detect`, `poll`, `sessions` ou `detail`) nunca derruba o servidor nem os outros: o erro é registrado **uma vez** no console e o provedor é ignorado naquela chamada.

## O contrato

```js
module.exports = {
  id: 'mytool',          // obrigatório; [A-Za-z0-9_.-], sem ":"; usado em PROVIDERS=
  label: 'My Tool',      // nome exibido (padrão: id)
  idPrefix: 'mytool:',   // opcional; padrão "<id>:". Só o Claude Code usa '' (sem prefixo)
  detect(ctx)  {},       // -> boolean. Rápido, sem efeitos colaterais
  poll(ctx)    {},       // chamado a cada ~1 s; atualize o estado interno (leia só o que mudou)
  sessions(ctx){},       // -> array de sessões normalizadas (resumo)
  detail(id, ctx){},     // -> detalhe da sessão (id local, sem prefixo) ou null
};
```

`ctx` = `{ now, env, fixtureDir? }` (`now` em ms; `fixtureDir` só existe em `--check --fixture`). As funções são síncronas. O provedor guarda seu próprio estado em memória (offsets de arquivos, cache etc.).

### IDs de sessão

O `id` devolvido pelo provedor é **local** e deve ser único dentro dele, casando com `[\w:.-]+`. O servidor expõe `idPrefix + id` (ex.: `mytool:abc123`), então não há colisão entre provedores. O Claude Code usa `idPrefix: ''`: seus ids (UUIDs) continuam **sem prefixo**, e a URL `/api/session/<id>` e o `location.hash` da UI seguem iguais. A rota aceita `[\w:.-]+`. O servidor encaminha `detail()` ao provedor cujo prefixo casa com o id; ids sem prefixo vão ao provedor de prefixo vazio.

## Modelo normalizado de sessão (`sessions()`)

Obrigatório: **`id`**. Todo o resto é opcional; o servidor completa com defaults seguros e emite um aviso único para `status` inválido. Sessão sem `id` válido é descartada com aviso.

| Campo | Tipo | Default | Observação |
|---|---|---|---|
| `id` | string | (obrigatório) | local ao provedor |
| `title` | string | `(sem título)` | |
| `project`, `cwd`, `branch`, `model` | string | `''` | `project` = nome curto do diretório |
| `status` | `busy` \| `waiting` \| `idle` \| `ended` | `idle` | `waiting` = precisa de você |
| `tokens` | `{in,out,cr,cw}` | zeros | entrada, saída, cache lido, cache escrito |
| `cost` | number \| **null** | `null` | `null` = custo desconhecido (a UI deve mostrar "—"); somas do servidor tratam como 0 |
| `todayCost` | number \| null | `null` | custo de hoje (dia local) |
| `todayTokens` | number | 0 | |
| `tools`, `errors` | number | 0 | chamadas de ferramenta / erros |
| `lastTs`, `startTs` | number (epoch ms) | 0 | |
| `current` | `{name,cat,target,ts}` \| null | `null` | ferramenta em andamento |
| `activity` | number[20] | zeros | chamadas por minuto nos últimos 20 min, mais antigo primeiro |
| `todos` | number | 0 | **contagem** no resumo (a lista vai em `detail`) |
| `agentCount`, `agentsRunning` | number | 0 | subagentes |
| `agentList` | array | `[]` | até 12 subagentes recentes `{id,type,desc,running,lastTs,last}` — vira uma mesa cada na visão 3D |
| `daily` | `{ "YYYY-MM-DD": {cost,tokens} }` | `{}` | usado pelo servidor para somar `daily` global; removido do resumo enviado à UI |
| `kind`, `pid` | string, number\|null | `''`, `null` | opcionais, informativos |

`cat` (categoria de ferramenta) ∈ `read | edit | write | run | search | web | agent | skill | ask | other`.

O servidor acrescenta a cada sessão `provider` (id) e `providerLabel`, e prefixa o `id`.

### Detalhe (`detail(id)`)

```js
{
  todos:  [{ text, status }],                    // status: pending | in_progress | completed
  events: [{ ts, kind, text, turn, ...extra }],  // mais antigo primeiro; máx. ~250
  agents: [{ id, type, desc, startTs, lastTs, tools, cost, last:{cat,target}, running, events:[...] }],
}
```

- `kind` ∈ `prompt | tool | text | error | turn`. Eventos `tool` levam também `name`, `cat`, `target` (alvo curto). `error` usa `cat: 'error'`. `turn` pode ter `ms` (duração). `turn` (número) agrupa eventos por turno do usuário: incremente a cada `prompt`.
- Agentes podem ficar vazios. `cost` de agente pode ser `null`.
- O servidor devolve `{ id, provider, providerLabel, todos, events, agents }`.

## Agregação (feita pelo servidor)

Ordenação global (`waiting`, `busy`, `idle`, `ended`; depois `lastTs` decrescente), soma de `daily` entre provedores e limite de 60 sessões. Preços e a heurística de `waiting` do Claude Code vivem em `providers/claude-code.js`.

## Escrevendo e testando um adaptador

1. Copie `providers/_template.js` para `providers/<id>.js` e troque `id`, `label` e a leitura de dados.
2. Rode a verificação:

   ```bash
   node providers/index.js --check <id>
   node providers/index.js --check <id> --fixture ./minha-amostra   # ctx.fixtureDir
   node providers/index.js --check _template                        # exemplo
   ```

   O comando carrega o provedor, chama `detect/poll/sessions/detail`, valida cada sessão (id duplicado, status inválido, campos ausentes), imprime uma sessão normalizada de amostra e termina com código 1 se houver erro.
3. `node providers/index.js` lista os provedores ativos. `PROVIDERS=<id> npm start` sobe o servidor só com o seu.

Dica para fixtures: faça seu `detect`/`poll` respeitarem `ctx.fixtureDir` (um diretório com um recorte real e anonimizado dos logs), assim o teste não depende de uma sessão ao vivo.

## Kiro CLI (ainda não implementado)

**Não existe adaptador do Kiro, e nada abaixo foi testado contra dados reais.** Quem for implementar precisa de uma amostra real dos arquivos de uma instalação do Kiro CLI.

O que se sabe de fontes públicas:

- A documentação diz que as sessões do chat ficam por diretório, em um banco local em `~/.kiro/`: <https://kiro.dev/docs/cli/chat/session-management/>.
- Uma fonte de terceiros (não confirmada pela Kiro) sugere o caminho `~/.kiro/sessions/cli/`, com override pela variável `KIRO_HOME`: <https://raw.githubusercontent.com/getagentseal/codeburn/main/docs/providers/kiro.md>.
- A comunidade reporta formatos SQLite (v1/v2) e JSONL (v3). Como SQLite exigiria uma dependência (ou `node:sqlite`, experimental em versões recentes do Node), avalie isso antes.

Passos prováveis: criar `providers/kiro.js` com `detect()` checando `KIRO_HOME || ~/.kiro`; mapear as sessões por diretório para `project`/`cwd`; devolver `cost: null` se o formato não trouxer custo; validar com `--check kiro --fixture <amostra>`.
