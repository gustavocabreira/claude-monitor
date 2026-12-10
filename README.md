# Claude monitor

Dashboard local, em tempo real, para acompanhar suas sessões do [Claude Code](https://claude.com/claude-code): quem está trabalhando, quem está esperando você, o que cada agente está fazendo, subagentes, tokens e custo estimado.

Sem dependências, sem build, sem hooks. É um servidor Node de um arquivo que lê os logs que o Claude Code já grava em `~/.claude`.

## O que você vê

- **Fila de sessões** agrupada por estado: *Precisa de você*, *Trabalhando*, *Ociosas*, *Encerradas*, com a ação atual de cada uma ("Editando server.js", "Rodando npm test"), subagentes, tokens, custo e um mini-gráfico de ritmo dos últimos 20 minutos.
- **Painel de detalhe** por sessão: linha do tempo por turno (o que foi pedido, o que foi feito, quanto durou) e cartões de subagentes com objetivo, estado e custo.
- **Resumo do dia**: agentes aguardando você, trabalhando, tokens e custo de hoje, com histórico de 7 dias.
- **Visão 3D (escritório isométrico)**: cada projeto é uma sala e cada sessão é uma mesa com monitor, o agente sentado e os subagentes como robôs. O agente acena e aparece um "!" quando precisa de você. Alterne com **Lista / 3D** ou a tecla `v`; clique numa mesa para abrir o detalhe. É Canvas 2D, sem dependências.
- **Aprovar ou negar permissões pelo painel** (opcional, exige o hook do [bridge](bridge/README.md)): quando um agente pede permissão, aparece um cartão vermelho preso a ele, com a ferramenta, o comando e **Aprovar** / **Negar**. Na visão 3D é um balão sobre a mesa; também fica no topo da sidebar do agente aberto e sob a linha da sessão na lista. Subagentes vêm identificados com "↳ tipo · objetivo". O selo da sessão mostra "pede permissão" (vermelho) e, ao terminar, "concluiu" (verde). Sem resposta no prazo, o diálogo do terminal segue normal.
- **Responder perguntas do agente pelo painel** (opcional, hook `question-hook.js` do [bridge](bridge/README.md)): as opções da pergunta aparecem na sidebar do agente, com campo "Outro"; o balão na mesa 3D só avisa.
- **Modo privado**: o botão com olho (ou a tecla `h`) oculta custos e tokens na tela inteira, inclusive na 3D, para compartilhar a tela. A escolha fica salva.
- **Alertas** sonoros e notificações do navegador quando um agente passa a precisar de você ou termina.
- **Teclado**: `⌘K` ou `/` buscar, `j`/`k` navegar, `1`/`2`/`3` filtros, `a` alertas, `v` lista/3D, `Y` aprova e `N` nega a permissão pendente, `h` ocultar valores, `esc` fechar.
- Tema claro e escuro, conforme o sistema.

## Requisitos

- Node.js 18 ou mais novo
- Claude Code instalado e usado ao menos uma vez (o monitor lê `~/.claude`)
- Linux, macOS ou Windows (WSL funciona; abra o navegador do Windows em `http://localhost:7777`)

## Instalação e uso

### Rápido, sem clonar

```bash
npx github:gustavocabreira/claude-monitor
```

### Clonando o repositório

```bash
git clone https://github.com/gustavocabreira/claude-monitor.git
cd claude-monitor
npm start
```

Depois abra **http://localhost:7777**.

### Configuração

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `7777` | Porta do servidor |
| `CLAUDE_DIR` | `~/.claude` | Pasta de dados do Claude Code |

```bash
PORT=8080 CLAUDE_DIR=/outro/caminho/.claude npm start
```

### Alertas

Clique em **Alertas** na barra lateral. O navegador pede permissão para notificações e toca um bipe de teste. A aba do dashboard precisa continuar aberta (pode estar em segundo plano).

## Como funciona

1. A cada segundo o servidor lê os trechos novos de `~/.claude/projects/**/*.jsonl` (conversas e subagentes) e `~/.claude/sessions/*.json` (processos vivos e status).
2. Ele agrega por sessão: tokens, custo, ferramentas chamadas, turnos, subagentes.
3. O navegador recebe um resumo por Server-Sent Events (`/events`) e busca o detalhe da sessão aberta em `/api/session/<id>`.

## Provedores

O servidor lê as ferramentas de IA por meio de adaptadores em `providers/`. O Claude Code é o primeiro (`providers/claude-code.js`); outras ferramentas entram escrevendo um único arquivo, a partir de `providers/_template.js`. Use `PROVIDERS=a,b` para restringir quais ficam ativos. Contrato, modelo de sessão e como testar: [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Privacidade e segurança

- O servidor escuta apenas em `127.0.0.1`. Nada sai da sua máquina e nada é enviado a terceiros.
- Ele **só lê** os arquivos do Claude Code; não escreve nem executa nada. (Com o hook opcional de permissões, o painel pode aprovar ou negar pedidos das suas sessões; veja `bridge/README.md`.)
- Os logs contêm seus prompts e comandos. Não exponha a porta na rede (por exemplo com proxy reverso ou túnel) sem autenticação.

## Limitações

- **Custo é estimativa.** Os preços por modelo estão no bloco `PRICES` do `server.js` e são aproximados. Ajuste conforme sua tarifa ou plano.
- **"Precisa de você" é uma heurística**: uma ferramenta (que não seja Agent, Task ou Bash) pendente há mais de 8 segundos. Pode errar para mais ou para menos. Com os hooks do [bridge](bridge/README.md) e o painel aberto, pedidos de permissão e perguntas pendentes são exatos e mostram o motivo ("Aguardando aprovação · Bash", "Pergunta do agente") na lista, na mesa 3D, no detalhe e na notificação.
- O formato dos logs do Claude Code não é uma API pública e pode mudar entre versões. Se algo quebrar após uma atualização, abra uma issue.
- Por padrão o monitor é somente leitura. Com os hooks do [bridge](bridge/README.md) ele também troca mensagens entre sessões e aprova/nega permissões pelo painel.

## Desenvolvimento

Não há build. Edite `server.js` (API e agregação), `providers/` (coleta por ferramenta) ou `public/index.html` (interface, HTML + CSS + JS em um arquivo) e recarregue.

## English

Local real-time dashboard for your Claude Code sessions: status per session (working / waiting for you / idle), live activity, subagents, token usage and estimated cost. Zero dependencies — a single Node.js file that tails the logs Claude Code already writes to `~/.claude`.

```bash
npx github:gustavocabreira/claude-monitor   # then open http://localhost:7777
```

Binds to `127.0.0.1` only and is read-only. Costs are estimates (see `PRICES` in `server.js`). Configure with `PORT` and `CLAUDE_DIR`.

## Licença

[MIT](LICENSE)
