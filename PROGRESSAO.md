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
| 3 Cidade → Capital (340 pop, 12 casas, muralha/biblioteca, 56%) | **Pesquisa/prestígio**: 2 pesquisas (tesouro de prestígio conta como uma) | Luxo e prestígio | Ciência, porto, aço, caça a esmeralda e caverna |
| 4 Capital → Reino (540 pop, 18 casas, 2 aldeias, 60%) | **Fronteira**: descobrir 1 caverna ou guardar 1 esmeralda/diamante | Prestígio e fronteira | Fundição, platina, diamante, aldeias e Ilha Longínqua no horizonte |
| 5 Reino | — | Legado | Manter o reino próspero e descobrir o resto do mapa |

Regras que protegem o jogador:

- **Requisito temático nunca rebaixa ninguém.** Ele só vale para subir.
  Save antigo sem `tier` gravado é avaliado pelos requisitos clássicos
  (pop/casas/obra/aprovação); tier gravado é preservado na migração.
- Subir de etapa continua sendo obra da Casa Central (custo + dias de
  construtor) e agora recompensa com esperança escalando, ouro
  (`tier × 25`), **+1 ponto de decreto** e carta/crônica listando os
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
| `joalheria` | Joalheria e lapidação | 2 Vila | 115 ouro, 40 madeira, 65 pedra, 8 ferro · 18 dias | Gemas vendem **+25%**; libera joia de esmeralda/diamante na fila; +4 vagas de ferreiro (lapidadores); +2 aprovação com gema no estoque |
| `estabulo` | Estábulo da coroa | 2 Vila | 60 ouro, 85 madeira, 20 pedra · 14 dias | +4 vagas de vaqueiro; captura **+30%**; cavalos rendem +30% de ouro (animal continua só em cercado) |
| `fundicao` | Fundição real | 4 Capital | 190 ouro, 60 madeira, 130 pedra, 25 ferro · 26 dias | Forja **+90%** de velocidade; +9 vagas de ferreiro; libera barra de platina; barra de aço consome 1 níquel e pode sair em dobro (40%); raio de abastecimento 240 |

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

## Balanceamento, regeneração e plantio (mega update, save v18)

Régua de medição: bot de jogador razoável em
`tests/balance-regen-planting.test.ts` (demarca campos perto da capital,
roda culturas por estação, constrói casa→celeiro→mercado→forja→galpão…,
guarda recurso para a Casa Central quando a etapa está quase fechada,
vende excedente a cada 10 dias, forja barras, funda 2 aldeias, pesquisa,
cumpre pedidos com folga, coleta 1 ponto/dia). Mundo médio, dificuldade
normal, começo aleatório, 3 seeds, 900 dias. Não é jogador ótimo: serve
para comparar antes/depois com a mesma régua. Estação = 30 dias, ano =
120 dias. Velocidades: 12x = 50 s/dia real, 4x = 2 min 30 s/dia,
1x = 10 min/dia (contemplativo).

### Tempo por era: antes → depois

| Etapa | Antes (medido) | Depois (medido) | Depois a 12x | Depois a 4x |
|---|---|---|---|---|
| Aldeia (tier 1) | dia 150–175 | **dia 50–63** | ~45 min | ~2 h 20 |
| Vila (tier 2) | dia 324–363 | **dia 123–139** | ~1 h 50 | ~5 h 30 |
| Cidade (tier 3) | nunca até o dia 900 | **dia 225–275** | ~3 h 30 | ~10 h 30 |
| Capital (tier 4) | inalcançável | **dia 433–506** | ~6 h 30 | ~20 h |
| Reino (tier 5) | inalcançável | **dia 640** (1 de 3 seeds; as outras em Capital com 359–438 pop no dia 900) | ~9–12 h | ~27–37 h |

Primeiro objetivo continua em minutos: demarcar e plantar são ações do
primeiro dia (sem recompensa em ouro — ouro cedo vem de pedido, coleta e
mercado, não de tutorial). Causas-raiz do grind antigo, corrigidas:

- **Imigração não escalava** (família de 3–5 a cada ~16 dias para
  sempre): agora chegam `3–5 + pop/50` (+2 em Cidade+), com espera
  `9,5 − tier×0,8 − (aprovação−50)/6` dias (clamp 4–13; inverno +3).
  Portões mantidos (moradia livre ≥4, comida >16 dias, água >16,
  aprovação ≥40). Nascimentos 0,0011 → 0,0016 × pop.
- **Casa Central cara demais para a renda**: ouro/madeira/pedra
  `[30/85/22, 70/130/80, 140/170/160, 260/220/280, 450/300/450]` →
  `[20/70/22, 60/110/60, 120/150/110, 260/200/180, 450/270/300]`;
  dias de construtor 40/64/90/130/180 → 30/48/72/104/144.
- **Requisitos tardios**: Capital 380 pop/14 casas/58% → 340/12/56%;
  Reino 600/20/62% → 540/18/60%. Fronteira aceita esmeralda guardada
  (antes caverna ou diamante — mas diamante exige caverna: softlock).
- **Ouro explodia** (~23–24,5 mil no dia 900): coleta repunha tudo na
  hora (farm infinito), pedidos frequentes e bem pagos, ouro direto de
  colheita, objetivos front-loaded (3.105 de ouro no total) e renda
  passiva alta. Depois: 2.551–3.784 no dia 900 com o mesmo bot vendendo
  tudo. Mudanças: objetivos iniciais/meio −40–50% (prestígio tardio
  preservado), recompensa de etapa `tier×40 → tier×25`, coleta rebrota
  aos poucos (ver regeneração), pedidos chance 0,22→0,09/dia e prêmio
  `1,15×valor → 1,05×`, ouro direto de colheita −30–45% e mercadoria de
  colheita ~−45%, comerciantes 0,26→0,19/dia (porto ×1,7→×1,45),
  caravana menor e mais rara, imposto por etapa
  `[0, 0,22, 0,5, 0,62, 0,72, 0,8] → [0, 0,18, 0,38, 0,48, 0,56, 0,62]`
  por aldeão/estação, e upkeep com salários:
  `obras×(0,05+tier×0,075) + pop×0,003×tier + escribas/sacerdotes`.
  Obras de Vila em diante custam ouro de verdade (templo 70→95,
  biblioteca 75→100, porto 85→115, fundição 140→190, aldeias das
  regiões +25–35 etc.); começo ficou mais barato (casa 55→45 madeira,
  celeiro 65→55, mercado 60→45 ouro, curral 35→20 ouro, demarcar campo
  ouro `área×3 → área×1,5`). Custo em barras de ferro das obras caiu
  (oficina 15→6, quartel 10→6, ferraria 25→15, fundição 40→25):
  barra é para ferramenta e etapa, não pedágio.
- **Comida fácil demais** (mínimo do 1º inverno 282–754 plantando):
  consumo 0,065 → **0,08/aldeão/dia** (`FOOD_PER_POP_DAY`, fonte única).
  Depois: mínimo do 1º inverno 337–570 no bot que planta bem — inverno
  morde quem não planta, sem espiral para quem joga razoavelmente
  (teste garante >40 e sem game over).
- **Estoque vazava além da meta** (+1/dia eterno de pedra/carvão/
  madeira) e 11 minérios + barras não tinham teto físico: agora tudo
  respeita `storageCap` no tick e a extração para na meta de reserva.
- Ameaça proporcional à defesa alcançável (força
  `14+tier×13+ano×7 → 10+tier×9+ano×5`, crise ×0,3→×0,22) e cavalaria
  voltou a contar na defesa (ponto-e-vírgula órfão no `defensePower`).
- Pesquisa: escriba 0,09→0,13/dia (×1,7 com biblioteca) — cerca de uma
  estação por tecnologia com 4 escribas.

### Regeneração: antes → depois

Antes, extração **não consumia** o estoque do ponto: o nó sumia por
sorteio, árvore da seed derrubada nunca voltava, coleta repunha tudo
instantaneamente e pesca não tinha estoque. Agora tudo sai de um
estoque real, no tick diário (sem custo por frame):

| Sistema | Antes | Depois |
|---|---|---|
| Veio/mata/rocha | `amount` decorativo; sumia por sorteio | `extractFromNodes` drena `nodeStock[id]` (marcado → zona → mais perto; nunca preservação nem veio bloqueado). Zerou → `depletedNodes[id] = dia + respawnDays`, volta **cheio**. Sem ponto ao alcance: garimpo de superfície a 35% (não trava, rende mal) |
| `respawnDays` | rocha 55, mata 70, carvão 80, comuns 90–95 | rocha 45, mata 60, carvão 60, cobre/estanho/chumbo/zinco 75, ferro 80; incomum 120–150, raro 190–210, diamante 260 (mantidos). Comum = 2–3 estações, raro = 6–7, diamante ~9: aprofundar é trocar/marcar veio, não esperar |
| Estado do veio | só esgotado/não | `nodeState(s, node)` → `{amount, maxAmount, pct, depleted, respawnInDays, label}`; `prospectNode` mostra "restam ~X de Y (Z%)" ou dias para regenerar |
| Árvore da seed | toco eterno (só sumia no teto de 700) | toco guarda o dia da queda (`felledTreeDays`) e volta a ser mata em **150–210 dias** (variação determinística pela posição) se o lugar continua livre; obra/campo/estrada no caminho adia ~30 dias |
| Muda | só via render no modo sustentável | brotação natural no tick perto de mata viva: primavera 0,50/0,34/0,08 por dia (preservar/sustentável/livre), outono 0,30/0,18/0,04, verão/inverno 0; só com floresta <96. Estágios `saplingStage`: muda <30d, jovem 30–89d, adulta ≥90d. Tetos/espaçamento/longe de obra-campo-estrada-água mantidos (`SAPLING_CAP 420`, chunk, `saplingSpotOk`) |
| Saúde da floresta | respondia a número abstrato | responde ao corte real: regrow por estação (primavera 0,32, inverno 0,08) menos corte do dia conforme o manejo |
| Coleta/arbusto | repunha tudo no dia; clique infinito | alvo efetivo = alvo × `bushStock`; tick repõe no máximo 2/dia (1 se `bushStock` baixo, 1 a cada 3 dias no piso); coletar custa 0,09 de `bushStock` e consome 2 do nó `arbusto`. Valores de ouro cortados (cogumelos 6→3, conchas 16→8, cristais 26→12 sem gema grátis) |
| Pesca | rendimento fixo infinito | `fishStock` 0..1: rendimento ×`0,45+0,55×fishStock`, consome 0,012/peixe-equipe; regen por estação (primavera 0,016 … inverno 0,005). Equilíbrio ≈4 pescadores sem porto |
| `rockStock`/`bushStock` | pedra caía escondida no longo prazo | `rockStock` regen 0,004→0,010/dia, dreno 0,0016→0,0012/mineiro; `bushStock` regen maior na primavera/verão/outono, piso 0,08 |
| Rendimento | lenhador 0,78, mineiro 0,62/dia | lenhador 0,92, mineiro 0,70 (pedra 55%, ferro 20%, carvão 15%, cobre 12% — soma >1 é veio acompanhante, de propósito) |

Determinismo: brotação, toco e veio usam `rand(s)`/hash da posição —
mesmo estado clonado gera as mesmas mudas/tocos/veios (teste cobre).

### Plantio: ciclo completo

`plantando` = preparar a terra e semear (sem stage novo, para não
quebrar render); `fieldPhase(f)` nomeia semeando → brotando (<33%) →
crescendo (<75%) → maturando → pronto → colhendo, além de pousio/vazio,
com `pct` de `growth/progress` que o render já usa.

- **Fadiga do solo** (`FieldState.fatigue` 0..1): monocultura (mesma
  cultura da anterior, exceto legumes/pastagem) +0,18 e praga +0,08 na
  semeadura, com aviso; rotação −0,08; colheita de cultura exigente soma
  `−soilDelta×0,8` (rodízio ×0,6), legumes/pastagem −0,25; pousio
  −0,012/dia, vazio −0,004/dia, estrume −0,15, melhorar a terra −0,10.
  Efeito: crescimento ×`(1−fadiga×0,25)`, colheita ×`(1−fadiga×0,35)`.
  `fatigueLabel`: descansado / pedindo rotação / cansado / exausto.
- **Pragas** (`FieldState.pest` 0..0,6): sobe com fadiga, verão/outono e
  umidade alta; cai com espantalho, colmeia, pousio e rotação. Dano só
  acima de 0,25 (saúde −(pest−0,25)×0,01/dia, piso de saúde 0,25
  mantido) e aviso uma vez ao cruzar 0,35, sempre com remédio no texto.
  Clima menos punitivo: verão seco sem irrigação taxa 0,45→0,60 e dano
  0,012→0,008/dia; calor 0,006→0,004; tempestade de areia 0,014→0,010.
- **Sementes de volta**: `seedCost×área×(1,15+0,45×saúde)`, galpão
  cobrindo ×1,15 — sempre líquido positivo se colheu (1,15–1,6×, até
  ~1,84× com galpão; antes 1,35–1,9× explodia o estoque e com saúde
  baixa podia ser líquido negativo). Trigo `growDays` 56→50.
- **Galpão/ferramentas/arado afetam de verdade** (já afetavam, agora
  também na previsão): galpão +25% plantar/colher, +8% crescimento/
  saúde perto e +15% sementes; foice via `toolSpeedMult`; arados ×1,4;
  bois até +35% na velocidade de plantio.
- **Previsão de colheita**: `harvestForecast(s, f, cropId?)` é pura
  (não muta) e usa os mesmos multiplicadores da colheita real (solo,
  saúde, terreno ×1,3, nível, estrada ×1,08, moinho, fadiga, qualidade
  esperada pela média). Retorna comida/ouro estimados, sementes de
  volta/custo/líquido, `daysToHarvest` com equipe e clima de hoje
  (`null` sem agricultores), fase, fadiga, praga e avisos legíveis
  (fadiga, praga, solo fraco, seco, monocultura, estação errada,
  sementes insuficientes). `fieldNeeds` também avisa fadiga ≥0,45 e
  praga ≥0,20 com remédio.

### Campos novos (UI/render podem exibir; todos opcionais)

- `GameState.nodeStock?: Record<string, number>` — quanto resta no
  ponto (ausente = cheio). Ler via `nodeState(s, node)`; não escrever.
- `GameState.felledTreeDays?: Record<string, number>` — dia da queda do
  toco `"x,y"` (o render já registra a queda em `felledTrees`).
- `GameState.fishStock?: number` — 0..1, para mostrar rio/lago cansado.
- `FieldState.fatigue?`, `FieldState.pest?`, `FieldState.lastCropId?` —
  fadiga/praga/última cultura; rótulos via `fatigueLabel`/`pestLabel`,
  fase via `fieldPhase(f)`, previsão via `harvestForecast(s, f, cropId?)`.
- `saplingStage(sap)`/`saplingStageLabel(sap)` — muda/jovem/adulta (o
  render já escala por `ageDays`; isto só nomeia).
- Save sobe para **v18**: migração preenche `nodeStock = {}` (veios
  começam cheios), carimba tocos antigos com o dia atual (nada volta de
  uma vez), `fishStock = 0,9` clampado, e saneia fadiga/praga/
  `lastCropId` dos campos — sem perder etapa, estoque ou obra.

### Limitações honestas

- O bot não usa sinks opcionais (melhorar casa/campo, diplomacia,
  festival, leis caras, pesquisa além de 3) nem expande com estradas/
  pátios como um jogador: ouro de fim de jogo de quem só vende excedente
  ainda acumula alguns milhares, e Capital/Reino variam muito por seed
  (eventos, água, espaço de campo). Reino medido em 640 dias numa seed e
  não alcançado em 900 nas outras duas — é a etapa de legado, mas quem
  focar moradia/comida/pesquisa chega antes do bot.
- Sem conferência visual nem medição de FPS nesta frente; tudo roda no
  tick diário e os tetos de entidade foram mantidos.

## Fase 2 — cidade viva (save v19)

Frente engine/dados. Contrato exportado de `src/game/engine.ts` (UI/render
consomem exatamente estes nomes): `weatherForecast`, `riverState`,
`people`/`personById`/`familyOf`, `ruinExpedition`, `soldierRanks`,
`scouts`, `thiefEvent`, `patrolStrength`, `recruitSoldiers`,
`dispatchScout`, `caveInterior`, `caveExpedition`, `caveState`,
`seasonSummary`, `dismissSeasonSummary`. Save sobe para **v19**;
migração v18→v19 deriva famílias do pop e patentes dos soldados
existentes, e nasce com batedores/ladrões/caverna/resumo vazios — nada
do reinado se perde. Estado v18 passado direto ao tick também é
saneado por `ensurePhase2` (defensivo, idempotente).

### Clima com previsão e nevasca

- **Frente determinística por hash**: o clima (e a duração de 3–6 dias)
  de uma frente é função pura de `hash(seed + dia absoluto em que a
  frente começa + estação/crise daquele dia)`. `weatherForecast(s, days=3)`
  deriva as próximas frentes com a **mesma função** que `rollWeather`
  usa quando a frente vira — olhar a previsão não consome `rng` nem muda
  o jogo, e o que ela mostra é o que acontece (crise futura projetada:
  +7 por virada de ano, igual ao `endSeason`). Retorna
  `{dayOffset, weather, label, icon}[]` (offset 0 = hoje).
- **Nevasca** (novo clima de inverno, ~16% das frentes): caravana anda
  a 42% da velocidade (geada 72%), imigração não chega, comércio ×0,65,
  crescimento de campo ×0,5 sem estufa, lenha do inverno ×1,55, poço
  descoberto congela igual à geada, humor cai. Neve derretida repõe um
  pouco de água/reserva.
- **Chuva** continua enchendo Cisterna e reserva de chuva (barris/
  cisterna de captação) e molhando o solo (+0,17 de moisture/dia,
  crescimento +14%). **Seca prolongada** foi reforçada e exposta:
  a partir de 10 dias sem chuva o crescimento definha até −25% e a
  colheita corta 8–15% com solo seco; `harvestForecast` e `rainOutlook`
  avisam com o remédio (chuva guardada, canais, irrigação).

### Rio vivo

`riverState(s)` → `{level 0..1,6, label, flood, flow}` por estação +
clima + seca + variação semanal da seed. Primavera com degelo e chuva
passa de 1,28 = **cheia**: campos baixos (delta ou a <110 do rio)
inundam com dano limitado (saúde −0,012/dia, piso 0,35 — obra nenhuma
cai) e o lodo deixa solo +fértil e úmido para depois; aviso no máximo
a cada 7 dias. Rio acima de 1,05 já umedece/fertiliza a margem.
**Moinho** escala com o fluxo (×1,08 rio baixo → ×1,28 cheia, na
colheita e na previsão) e **pesca** idem (×0,68–1,28). Rio cheio
também alimenta a Cisterna; rio baixo a deixa mais seca.

### Famílias nomeadas

`s.people: Person[]` — `{id, name, ageYears, familyId, familyName,
partnerId?, job, mood 0..100, memory?, homeId?, skillBonus?}`.
Amostra representativa com teto `PEOPLE_CAP = 240`: abaixo do teto é
1:1 com o pop (nascimento do tick vira bebê de um casal, chegada vira
família imigrante, morte/partida sai da amostra); acima, a amostra
gira proporcionalmente (`cap/pop`, carry fracionário) enquanto
nascimento/morte mexem no pop de verdade pelo tick agregado — sem
dupla contagem. `personById(s, id)` e `familyOf(s, personId)` leem a
amostra. No tick diário (nunca por frame):

- idade +1/120 por dia; **aposentadoria aos 62**; **morte de velhice**
  só depois dos 75 (risco 0,06–0,4%/dia, hospital reduz), nomeada na
  crônica e mexendo no pop;
- **casamentos** entre solteiros adultos (máx. 1/dia; praça da fonte,
  taverna e festa ajudam), com memória e crônica;
- **filho de ofício** faz 16 e herda o ofício de um pai com
  `skillBonus` 0,08 (0,12 com escola), que entra de verdade na
  velocidade de plantar/cortar/minerar (média da equipe, teto +10%);
- **humor** deriva para alvo de comida/água/esperança/praça/escola/
  festa/clima; **memória** registra nascimento, casamento, luto,
  aposentadoria, colheita farta e festa;
- **reclamação nomeada**: comida para <7 dias gera carta no sino de
  uma pessoa com nome e família pedindo comida (cooldown de 10 dias).
- Balanceamento: nascimento continua sendo o do tick agregado
  (0,0016×pop) e imigração a da fase 1 — casamento não cria gente do
  nada. Simulação longa de teste (480 dias, povoado suprido) não
  explode nem extingue e a amostra acompanha o pop.

### Ruínas com escolha e batedores

POI de tesouro (ruína, túmulo, mina, torre, círculo) descoberto não se
saqueia sozinho: entra em `poisDiscovered` aguardando expedição
(bosque/fonte/farol, natureza, continuam celebrando na chegada).
`ruinExpedition(s, poiId, "cautela"|"ousadia")` retorna **string de
erro ou null no sucesso**: cautela custa 25 ouro + 20 comida e rende
certo (×0,85); ousadia custa 10 + 10, rende ×1,6, mas 30% de
desabamento (perde 1 guarda ou esperança, recompensa cai). Tesouro,
minério, gemas, decreto e história/pesquisa conforme o tipo; marca
`poisClaimed` (uma vez só) e entra na crônica.

`dispatchScout(s)` custa 18 ouro + 12 comida (Aldeia+, até
2 + centros de treinamento fora): `s.scouts` guarda
`{id, name, x, y, targetKind, etaDays, …}` mirando o desconhecido mais
próximo (ruína/caverna/veio raro), revelando o caminho; ao voltar
(4–14 dias) entrega relatório na crônica/sino e revela o alvo —
caverna descoberta, ruína pronta para expedição ou veio marcado para
os mineiros.

### Soldados, patrulha, ladrões e construções novas

Prédios novos em `BUILDINGS` (quartel/torre/muralha/taverna/hospital/
templo **não** duplicados):

| id | Nome | Etapa | Efeito real |
|---|---|---:|---|
| `praca-fonte` | Praça da fonte | 1 Aldeia | +3 aprovação, +esperança/humor, casamentos mais frequentes, +2 vagas de comerciante, fonte repõe água |
| `centro-treinamento` | Centro de treinamento | 2 Vila | +18 capacidade de soldados, treino/promções rápidos, +patrulha/defesa, +1 batedor |
| `escola` | Escola do reino | 2 Vila | filho de ofício com skillBonus maior, pesquisa +10%, +2 aprovação, +3 vagas de escriba |
| `portao-muralha` | Portão da muralha | 3 Cidade | +8 capacidade, defesa ×1,18, +patrulha/tochas contra ladrão |

`s.soldierRanks = {recrutas, soldados, guardasReais}` soma sempre
`s.soldiers` (caminho antigo que mexe só em `soldiers` é reconciliado:
recruta entra por baixo, perda sai do recruta primeiro).
`recruitSoldiers(s, n)` (Vila+) consome gente ociosa, 10 ouro + 8
comida por recruta e **arma da forja** (arco em estoque é entregue;
sem arco, 1 barra de ferro vira lança; sem nenhum dos dois, não
recruta). Treino diário promove recruta→soldado (centro acelera) e
soldado→guarda real (teto soldados/4). `patrolStrength(s)` junta
patentes, torre/muralha/portão/centro/quartel e equipamento; defesa
também ganha com patentes, centro e portão. Centro de treinamento
conta como obra-chave para virar Cidade e entra nos desbloqueios da
Vila.

**Ladrões** raros à noite (só Vila+, quando já existe defesa possível;
tentativa ~0,55%/dia ajustada por riqueza, cooldown de 45–75 dias):
miram celeiro ou mercado; patrulha e tochas (torre/muralha/portão/
centro) derrubam a tentativa e sobem a captura (22%→92%). Capturado
vira `thiefEvent` + `pendingEvent` (`ladrao-capturado`) com escolhas
**prisão/multa/soltar** resolvidas por `resolveEventChoice` (eco em
esperança/amizade/ouro). Sucesso rouba pouco (≤6% da comida ou ≤5% do
ouro, com teto) e o aviso ensina a defesa. **Batedor vizinho**
ocasional (~0,16%/dia) vira decisão acolher/interrogar/expulsar com
eco em relação e mapa.

### Caverna por dentro

`caveInterior(s, caveId)` → nome, descoberta, profundidade alcançada,
último dia, total extraído, cooldown restante, veios reais da caverna
e risco por profundidade. `caveExpedition(s, caveId, depth 1|2|3)`
pede caverna descoberta e mineiros (2/4/6); profundidade 2–3 é coisa
de Cidade (diamante segue o `minTier`), profundidade 1 já rende gemas
menores. Rendimento escala com mineiros e picareta (nível + cobertura)
e vai para `oreStock` via `creditOre` (prestígio da primeira
esmeralda/diamante incluso). **Desabamento** cresce com a
profundidade (4%/10%/18%, picareta boa reduz): ferimento limitado
(−1 mineiro por ora, esperança cai menos com hospital) — escolha do
jogador, nunca wipe. Cooldown por caverna em
`s.caveState[caveId] = {depth, lastDay, extracted}` (6/10/14 dias).

### Resumo da estação

Ao virar a estação, `s.seasonSummary` guarda a que terminou:
`{season, seasonIndex, year, born, died, harvested (comida dos
campos), harvests, goldDelta, goldIn, goldOut, foodIn, foodOut, pop,
eraName, nextGoal, forecastLabel}` — contadores próprios
(`seasonCounters`: nascimentos/chegadas/mortes/partidas/colhido)
zeram a cada estação. `nextGoal` é o `shortGoal` da progressão e
`forecastLabel` junta a previsão de 3 dias com o estado do rio.
`dismissSeasonSummary(s)` limpa o card.

### Limitações honestas (fase 2)

- Amostra de pessoas acima de 240 é representativa, não censo: quem
  entra/sai da amostra gira proporcionalmente ao pop.
- Previsão do tempo é exata para as frentes (hash), mas a crise futura
  é projetada linearmente (+7/ano); evento que mude a crise por outro
  caminho pode deslocar um limiar de verão.
- Sem conferência visual nem FPS nesta frente; tudo roda no tick
  diário e os tetos de entidade foram mantidos.
