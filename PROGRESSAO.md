# Maloria — cadeia de progressão, minérios e cavernas

Documento de design/balanceamento da frente engine/dados. A fonte de
verdade no código é `src/game/data.ts` (`ORE_DEFS`, `caves()`,
`resourceNodes()`, `BUILDINGS`, `OBJECTIVES`) e `src/game/engine.ts`
(`progressionState`, `nextTierReqs`, `oreGateNote`, `sellOre`,
`discoverCaves`). A interface lê `progressionState(s)` para mostrar
etapa, requisitos com `current/target`, desbloqueios, gargalo e objetivo
curto — sem recalcular regra.

## A cadeia (anti-monotonia)

Cada etapa pede população, casas, uma obra-chave, aprovação do povo **e
um requisito temático** ligado ao sistema que a etapa ensina. O gargalo
muda a cada etapa, então o jogador sempre tem um próximo problema claro:

| Etapa | Para subir pede (além de pop/casas/obra/aprovação) | Gargalo | Ritmo pretendido |
|---|---|---|---|
| 0 Acampamento → Aldeia (45 pop, 2 casas, celeiro, 45%) | **Minério**: 4 de cobre ou carvão no estoque | Comida e madeira | Primeiros dias: campo, casas, celeiro e mineiros nos veios comuns perto de casa |
| 1 Aldeia → Vila (110 pop, 5 casas, mercado, 50%) | **Comércio**: 150 ouro vendido em mercadorias/minérios | Pedra e metal | Mercado + forja + galpão; vender excedente e minério comum |
| 2 Vila → Cidade (220 pop, 9 casas, templo/quartel, 55%) | **Metal**: 6 barras fundidas | Metal e comércio | Bronze, prata, joalheria, leis e primeira aldeia nas regiões |
| 3 Cidade → Capital (380 pop, 14 casas, muralha/biblioteca, 58%) | **Pesquisa/prestígio**: 2 pesquisas (tesouro de prestígio conta como uma) | Luxo e prestígio | Ciência, porto, aço, caça a esmeralda e caverna |
| 4 Capital → Reino (600 pop, 20 casas, 2 aldeias, 62%) | **Fronteira**: descobrir 1 caverna ou guardar 1 diamante | Prestígio e fronteira | Fundição, platina, diamante, aldeias e Ilha Longínqua no horizonte |
| 5 Reino | — | Legado | Manter o reino próspero e descobrir o resto do mapa |

Regras que protegem o jogador:

- **Requisito temático nunca rebaixa ninguém.** Ele só vale para subir.
  Save antigo sem `tier` gravado é avaliado pelos requisitos clássicos
  (pop/casas/obra/aprovação); tier gravado é preservado na migração.
- Subir de etapa continua sendo obra da Casa Central (custo + dias de
  construtor) e agora recompensa com esperança escalando, ouro
  (`tier × 40`), **+1 ponto de decreto** e carta/crônica listando os
  desbloqueios da etapa.
- `shortGoal` aponta o requisito quase fechado (≥60%) ou o primeiro
  objetivo não cumprido: sempre há uma frase de "o que fazer agora".

### Desbloqueios por etapa (resumo; lista completa via `unlockNamesForTier`)

- **Aldeia (1)**: mercado, armazém, oficina, **forja**, padaria,
  pedreira, serraria, **galpão da fazenda**, profissões ferreiro e
  comerciante, minérios níquel/prata/ouro/ametista/topázio, venda de
  minérios, decretos.
- **Vila (2)**: leis, templo, quartel, moinho, canais, taverna, torre,
  **joalheria**, **estábulo**, profissões sacerdote, minérios
  platina/rubi/esmeralda, diplomacia e fundar aldeias.
- **Cidade (3)**: biblioteca/ciência, porto e rotas além-mar, muralha,
  hospital, ferraria real (aço), profissão escriba, **extração de
  diamante em caverna descoberta**.
- **Capital (4)**: aqueduto, estufas, farol, **fundição real** (platina
  e aço temperado com níquel).
- **Reino (5)**: tudo liberado, fronteiras largas, Ilha Longínqua.

## Os 15 minérios

Cor real de cada um (o veio no mapa usa `color`; `accent` é o brilho/
oxidação). Preço é ouro por unidade vendendo o minério bruto no mercado
(joalheria valoriza gema em +25%). `minTier` é a etapa mínima para
extrair: o veio até aparece no mapa antes, mas `oreGateNote` explica e
os mineiros não trabalham nele.

| Minério | Cor | Accent | Raridade | Onde nasce | Preço | minTier | Uso |
|---|---|---|---|---|---:|---:|---|
| Carvão mineral | `#23201d` | `#4a4238` | comum | Colinas, montanha, taiga | 3 | 0 | Combustível da forja |
| Cobre | `#b87333` | `#43b3a2` (oxidado) | comum | Colinas, sopé, beira de mata | 4 | 0 | Barra de cobre e bronze |
| Estanho | `#c8ccd0` | `#8f979e` | comum | Colinas, areia de rio/praia | 4 | 0 | Liga do bronze (cobre+estanho) |
| Ferro | `#8a4b2a` | `#c97b4a` | comum | Montanha e colinas | 4 | 0 | Barra de ferro e aço |
| Chumbo | `#5a6068` | `#9aa2ab` | comum | Colinas, tundra, pântano | 3 | 0 | Pesos/telha/cano; venda para obras |
| Zinco | `#9fb4b8` | `#d7e4e6` | comum | Colinas e tundra | 4 | 0 | Galvanização/latão; venda |
| Níquel | `#a8b39a` | `#e3e8d8` | incomum | Montanha e picos | 9 | 1 | Aço temperado na fundição |
| Prata | `#e8ecf0` | `#aeb9c4` | incomum | Montanha alta e picos | 16 | 1 | Barra de prata, joia de esmeralda |
| Ouro | `#f2c230` | `#fff0a8` | incomum | Montanha alta, picos, deserto | 24 | 1 | Barra de ouro, tesouro e diplomacia |
| Platina | `#dfe6ea` | `#ffffff` | raro | Só picos gelados | 48 | 2 | Barra de platina (fundição), joia de diamante |
| Ametista | `#8e44ad` | `#c39bd3` | incomum | Montanha, floresta antiga | 20 | 1 | Gema para joalheria/venda |
| Topázio | `#e8a020` | `#ffd97a` | incomum | Colina rochosa, montanha, deserto | 22 | 1 | Gema para joalheria/venda |
| Rubi | `#c8102e` | `#ff7a8a` | raro | Montanha alta e picos | 55 | 2 | Gema da coroa, prestígio |
| Esmeralda | `#0fa968` | `#7fe8bb` | raro | **Só montanha e picos gelados** | 70 | 2 | Joia de esmeralda e renome |
| Diamante | `#eaf6ff` | `#9fd8ff` | lendário | **Só dentro de caverna descoberta** | 120 | 3 | Joia de diamante, lenda viva |

Distribuição procedural (determinística por seed, mesmo sistema de
células/hash dos outros recursos):

- A tabela por bioma mantém a soma de probabilidades perto da antiga:
  mais variedade de veio, sem explodir o total (teto
  `RESOURCE_NODE_CAP = 1100`, com reserva para veios de caverna).
- **Perto da Casa Central (<330) só minério comum** — veio nobre/gema
  sorteado ali vira rocha. E há garantia de pelo menos **2 veios comuns**
  ao alcance do acampamento (cobre/carvão/ferro), mesmo em bioma pobre.
- Esmeralda só entra na tabela de montanha/picos; se a seed tem montanha
  mas nenhum veio sorteado, 2 veios são garantidos longe de casa.
- Diamante **não está em nenhuma tabela de superfície**: só nasce como
  veio de caverna (`caveId` preenchido).
- Extração no tick: ferro/cobre/carvão seguem a meta de reserva; os
  outros 12 vêm como "veio acompanhante" dos pontos reais extraíveis ao
  alcance (ponderado por raridade, zona de mineração e veio marcado pelo
  jogador — marcado rende em dobro e vem primeiro). Veio esgotado
  regenera no prazo do ponto; veio bloqueado por etapa/caverna não é
  trabalhado nem esgotado.
- Primeira esmeralda e primeiro diamante inteiros dão prestígio
  (esperança +4/+8, crônica e aviso), uma vez só (`s.orePrestige`).

### Estoque e legado

`s.oreStock: Record<OreId, number>` é a leitura unificada dos 15.
Ferro/cobre/ouro **espelham** `s.ores` e carvão espelha `goods.carvao`
(a forja e o armazém antigos continuam lendo os legados; creditar,
vender e consumir mexem nos dois lados). Os outros 11 vivem só no
`oreStock`. `goods.gemas` é mercadoria legada: continua no armazém,
vendável como antes, e não é convertida em gema nova.

`sellOre(s, oreId, qty)` vende pelo preço da tabela e exige mercado
pronto (ou porto): sem balcão, minério é pedra bonita. A venda conta
para o objetivo de mercadorias e para `stats.oresSoldGold`.

## Cavernas

`caves(world)` gera **3–8 entradas** conforme a área do mundo
(Pequeno ≈3, Médio ≈6–7, Grande 8), em montanha/picos/colina rochosa,
longe da Casa Central (piso duro de 400 unidades; alvo ≥520) e
espaçadas entre si, com nomes determinísticos ("Gruta do Eco",
"Caverna do Sussurro"…). Mesma seed = mesmas cavernas.

- **Sem marcador prévio**: a entrada só é descoberta quando a exploração
  (`s.explored`) cobre o lugar ou obra/estrada/campo/caravana chega
  perto (`discoverCaves` no tick). Descobrir celebra na crônica, dá +3
  esperança, abre o entorno no mapa e grava o id em `s.cavesFound`.
- Cada caverna guarda **1–3 veios de diamante** junto da entrada e, às
  vezes, um veio raro extra (esmeralda se montanha/picos, senão rubi).
  Veio de caverna só extrai depois da descoberta — e diamante ainda
  pede Cidade (`minTier 3`).

## Construções novas e cadeia do ferreiro

Todas são `BuildingDef` normais em `BUILDINGS`, com `tier` e `minTier`
(espelho para a UI mostrar bloqueadas com requisito). As que já existiam
(forja, ferraria, serraria, torre de vigia `torre`, moinho, mercado…)
não foram duplicadas.

| id | Nome | Etapa | Custo | Efeito real |
|---|---|---:|---|---|
| `fazenda-galpao` | Galpão da fazenda | 1 Aldeia | 18 ouro, 70 madeira, 14 pedra · 11 dias | Campos a ≤300 plantam/colhem **+25%** e crescem +8% com saúde; +4 vagas de agricultor; +180 de estoque (sementes/ferramentas); raio de abastecimento 260; perto de curral gera estrume; no outono guarda sementes |
| `joalheria` | Joalheria e lapidação | 2 Vila | 85 ouro, 40 madeira, 65 pedra, 12 ferro · 18 dias | Gemas vendem **+25%**; libera joia de esmeralda/diamante na fila; +4 vagas de ferreiro (lapidadores); +2 aprovação com gema no estoque |
| `estabulo` | Estábulo da coroa | 2 Vila | 45 ouro, 85 madeira, 20 pedra · 14 dias | +4 vagas de vaqueiro; captura **+30%**; cavalos rendem +30% de ouro (animal continua só em cercado) |
| `fundicao` | Fundição real | 4 Capital | 140 ouro, 60 madeira, 130 pedra, 40 ferro · 26 dias | Forja **+90%** de velocidade; +9 vagas de ferreiro; libera barra de platina; barra de aço consome 1 níquel e pode sair em dobro (40%); raio de abastecimento 240 |

Cadeia do ferreiro: **oficina** (ferramenta de pedra/conserto) →
**forja** (Aldeia: barras de ferro/cobre/**bronze cobre+estanho**/ouro/
prata, ferramentas de ferro) → **ferraria real** (Cidade: aço, +60%) →
**fundição** (Capital: platina, aço com níquel, +90%), com a
**joalheria** (Vila) ao lado para as gemas: joia de esmeralda
(esmeralda + barra de prata → 90 ouro e renome) e joia de diamante
(diamante + barra de platina → 260 ouro e lenda). Receitas novas na fila
da forja: `barra-bronze`, `barra-prata`, `barra-platina`,
`joia-esmeralda`, `joia-diamante` (custos novos em `ForgeCost`:
`minerioEstanho`, `minerioNiquel`, `minerioPrata`, `minerioPlatina`,
`esmeralda`, `diamante`, `barraBronze`, `barraPrata`, `barraPlatina`,
`barraOuro`; receita declara `needsFundicao`/`needsJoalheria`).

## Objetivos novos

`primeiro-cobre`, `primeira-barra`, `bronze`, `galpao-fazenda`,
`descobrir-caverna`, `esmeralda` e `diamante` entraram em `OBJECTIVES`
com checagem e progresso no engine, no mesmo padrão dos demais.

## Nomes

`suggestKingdomName(seed?)` e `suggestKingName(seed?)` sorteiam de listas
variadas (30 reinos, 28 governantes), determinísticos com seed. O
fallback de reino/governante vazio no `newGame` usa a sugestão da seed do
mundo — nenhum nome antigo é padrão.

## Migração de save antigo

Save antigo sobe sem perder o reinado:

- `oreStock` nasce zerado e semeado do legado (`s.ores` ferro/cobre/ouro
  e `goods.carvao`); `goods.gemas` fica intacto.
- `cavesFound = []` e `orePrestige = []`: as cavernas nascem da seed do
  save (sem seed, o clássico de sempre); se a exploração já cobria uma
  entrada, ela é descoberta no primeiro tick, com celebração.
- `tier` gravado é preservado; sem tier, entra pela régua clássica.
- Barras novas (`bronze/prata/platina`) nascem zeradas; construções
  novas simplesmente não existem no save antigo.
- Nome de reino/governante vazio ganha sugestão da seed (nome existente
  do jogador nunca é trocado).
