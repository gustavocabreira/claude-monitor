// MODELO DE ADAPTADOR (não é carregado: arquivos que começam com "_" são ignorados).
// Para criar o seu: copie para providers/<id>.js, ajuste id/label e implemente a leitura dos dados.
// Teste:  node providers/index.js --check <id>            (ou: --check _template para este exemplo)
//         node providers/index.js --check <id> --fixture ./minha-amostra
// Documentação completa do contrato: docs/PROVIDERS.md
const fs = require('fs'), path = require('path'), os = require('os');

// Diretório de dados da ferramenta (troque pelo da sua). Permita override por variável de ambiente.
const HOME = process.env.MYTOOL_HOME || path.join(os.homedir(), '.mytool');

// Estado interno do provedor: o servidor chama poll() a cada ~1s; mantenha aqui o que precisar (offsets, cache).
const state = new Map(); // idLocal -> sessão normalizada + detalhes

function sample(now) {
  // Dados fictícios para demonstrar o formato. Em um adaptador real, leia dos arquivos da ferramenta.
  return [{
    id: 'abc123',                      // OBRIGATÓRIO. Único dentro do provedor; [\w:.-]+. O servidor prefixa "<id-do-provedor>:".
    title: 'Exemplo de sessão',
    project: 'meu-projeto', cwd: '/home/eu/meu-projeto', branch: 'main', model: 'modelo-x',
    status: 'busy',                    // busy | waiting | idle | ended
    tokens: { in: 1200, out: 340, cr: 0, cw: 0 },
    cost: null,                        // null = não sei o custo (a UI mostrará "—")
    tools: 3, errors: 0,
    lastTs: now, startTs: now - 60e3,  // epoch em ms
    current: { name: 'shell', cat: 'run', target: 'npm test', ts: now - 2000 }, // ferramenta em andamento ou null
    activity: Array(20).fill(0),       // chamadas de ferramenta por minuto, últimos 20 min (mais antigo primeiro)
    todos: 0, agentCount: 0, agentsRunning: 0, agentList: [],   // no resumo, todos é um NÚMERO (a lista vai em detail())
    todayCost: null, todayTokens: 1540,
    daily: { [new Date(now).toISOString().slice(0, 10)]: { cost: null, tokens: 1540 } }, // dia local YYYY-MM-DD
  }];
}

module.exports = {
  id: 'mytool',            // único, [A-Za-z0-9_.-], sem ":"; é o nome usado em PROVIDERS=mytool
  label: 'My Tool',        // nome exibido
  // idPrefix: 'mytool:',  // opcional (padrão "<id>:"); só o Claude Code usa '' (sem prefixo)

  // Rápido e sem efeitos colaterais: devolve true se a ferramenta tem dados nesta máquina.
  detect(ctx) { return !!ctx.fixtureDir || fs.existsSync(HOME); },

  // Chamado a cada ~1s. Leia só o que mudou (offset em arquivos de log, mtime, etc.). Pode lançar: o servidor isola.
  poll(ctx) {
    state.clear();
    for (const s of sample(ctx.now)) state.set(s.id, s);
  },

  // Lista de sessões normalizadas (resumo). Campos ausentes recebem defaults, mas preencha o que souber.
  sessions(ctx) { return [...state.values()]; },

  // Detalhe de uma sessão (id LOCAL, sem prefixo) ou null. Usado pelo painel lateral.
  detail(id, ctx) {
    if (!state.has(id)) return null;
    return {
      todos: [{ text: 'Passo 1', status: 'completed' }],          // status: pending | in_progress | completed
      events: [                                                    // mais antigo primeiro; kind: prompt|tool|text|error|turn
        { ts: ctx.now - 5000, kind: 'prompt', text: 'rode os testes', turn: 1 },
        { ts: ctx.now - 2000, kind: 'tool', text: 'npm test', name: 'shell', cat: 'run', target: 'npm test', turn: 1 },
      ],
      agents: [],                                                  // subagentes: {id,type,desc,startTs,lastTs,tools,cost,last:{cat,target},running,events[]}
    };
  },
};
