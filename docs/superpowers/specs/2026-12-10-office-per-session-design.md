# Escritório por sessão, mesa por subagente (visão 3D)

## Intenção
Hoje o 3D mostra uma sala por projeto, uma estação por sessão e robôs pequenos para subagentes. O usuário quer a metáfora invertida: **cada sessão do Claude é um escritório** com nome que faça sentido, e **cada mesa é um subagente trabalhando**.

## Metas
- Escritório por sessão, nome derivado do trabalho (projeto · branch), com sufixo curto do id em caso de nome repetido.
- Mesa do gerente (sessão principal), maior e destacada, com status ocupado/esperando/ocioso.
- Uma mesa por subagente, com etiqueta: tipo, descrição e ferramenta atual.
- Escritórios lado a lado no mapa isométrico, com zoom e arrastar como hoje.

## Não metas / anti-metas
- Não reescrever o renderizador nem mudar o servidor/provedores além do necessário.
- Não degradar clique, hover, seleção e performance atuais.

## Abordagens
1. **Evoluir `public/office.js` (escolhida).** Reaproveita o Canvas 2D isométrico. Menor mudança, preserva interações já aprovadas.
2. Reescrever com layout novo (salas de reunião, corredores). Mais liberdade visual, muito mais trabalho. Plano B se a 1 não ficar boa.

## Decisões do usuário
- Nome derivado do trabalho; mapa estilo cidade isométrica; mesa do gerente destacada.
- Ciclo de vida da mesa: ocupada e animada enquanto o subagente roda; ao terminar o personagem levanta, mas mesa e etiqueta ficam como "concluído"; limite de mesas por escritório (padrão 8), e um subagente novo sem mesa livre ocupa a concluída mais antiga; se houver mais de 8 rodando ao mesmo tempo, mostrar "+N".

## Escolhas minhas (a conferir)
- Clicar numa mesa abre no painel lateral os eventos daquele subagente (o servidor já guarda `events` por agente); clicar no gerente abre a sessão como hoje.
- Limite de 8 como constante fácil de mudar.
- Subagente "rodando" usa a regra existente do provedor (escrita nos últimos 30 s).

## Deixado ao implementador
Dimensões e proporções dos escritórios, grade de mesas, paleta, animações de sentar/levantar.
