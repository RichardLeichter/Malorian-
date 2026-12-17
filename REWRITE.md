# Maloria — reescrita Rust + PixiJS

Jogo único: a versão anterior foi removida do código (sem legacy).

## Arquitetura
- `rust/src/game.rs`: regras, estado, tick, ações, geopolítica, progressão,
  próximo passo e árvore de UI (layout/menus decididos em Rust).
- `rust/src/state.rs` + `catalog.rs`: codec binário MLST e IDs de catálogo.
- ABI `maloria_game_call(op, json) -> json`: 1=new 2=tick 3=action 4=ui
  5=save 6=load. Bridge serial em `src/rewrite/bridge.ts`.
- `src/rewrite/renderer.ts|ui.ts|textures.ts`: PixiJS — atlas único,
  chunks assados, ParticleContainer, névoa em degradê de camada única,
  árvores blocadas detalhadas, NPC quadrado, interface estilo
  Minecraft Dungeons (quase preto chanfrado, borda clara fina,
  laranja selecionado, verde confirmar, slots/hotbar), toque.
- Save novo limpo em localStorage (`maloria-rewrite-save`), base64 do codec.

## Melhorias aprovadas
1. Lote/atlas/instancing e tetos por zoom; backing com teto de pixels.
2. Simulação por camadas: perto detalhe, longe só números/coortes.
3. Interface para toque: alvos ≥48, X fixo, texto sem corte.
4. `state.nextStep` sempre com próximo passo claro.
5. Expandir recompensa: bioma novo paga bônus; assentamento vira vizinho.

## Bugs conhecidos (transição)
- Criação usa prompt() nativo para nome/seed.
- Bioma de apresentação pode divergir do worldgen fino dentro do chunk.
- NPC anda em órbita de âncoras, sem pathfinding; animal perto do curral.
- Cercado fechado é heurística de área; sem checagem de sobreposição.
- Balanceamento e fluidez no aparelho ainda não confirmados.

## Rodada 2026-12-17 (tempo, moradores, terrenos)
- Dia/noite: 1 dia = 600s reais em 1x (x4=150s, x12=50s, x30=20s);
  relógio HH:MM + fase na HUD; estação = 30 dias.
- Moradores: crescimento é contratar (`hire`, ouro+comida+moradia
  livre; especialista exige o prédio do ofício). 12 ofícios com
  função real, atribuição automática/manual, salários diários,
  nascimentos lentos. Menu Reino e moradores.
- Grade/ghost só durante a interação (arrastar/confirmar/tocar/
  mouse pairando); fora disso o mapa fica limpo.
- Terrenos: fundação de terra batida com pedras e caminho, campos
  com borda natural, margem de rio com areia/junco, clareira sem
  árvore invadindo obra/campo/estrada.

## Rodada 2026-12-17 (economia, interface de jogo, overlays)
- Economia completa no Rust: livro-caixa por dia/estação, preços
  variáveis (estoque/estação/clima/demanda), mercado interno
  comprar/vender, impostos e salários ajustáveis, manutenção,
  comércio com vizinhos com câmbio e saciedade, moedas/tesouro,
  empréstimo/dívida/austeridade/falência suave sem game over.
  Tela `economy` por Mais/Reino e pelo próximo passo.
- Interface: ícones desenhados por código (emoji do Rust vira ícone
  vetorial), chip+descrição nas linhas, HUD de recursos com ícones,
  estados hover/pressionado/ativo/desativado/perigo, texto sem
  quebrar palavra.
- Grade/ghost só em interação ativa de construção no mapa; sair
  para menu/configurações/mapa grande/home cancela ferramenta,
  traço e prévia. Mapa grande fecha por X, toque fora, Esc e
  voltar (history); menus fecham por X/fora/Esc/voltar.
- Atlas com arte própria das 46 construções (fundação, parede,
  telhado, porta/janelas, emblema da função, props; canteiro com
  andaime enquanto constrói).

## Rodada 2026-12-17 (interface Minecraft Dungeons)
- Idioma visual do Dungeons sem copiar assets: painéis quase
  pretos translúcidos com borda clara fina e cantos chanfrados,
  botões escuros com texto branco maiúsculo espaçado, laranja no
  selecionado/primário, verde para confirmar, vermelho para perigo.
- Slots quadrados de inventário com ícone grande, hotbar inferior
  de artefatos, objetivo como missão com faixa laranja, menus com
  abas superiores (Construir/Reino/Mundo/Cartas/Mais) além da
  hotbar, tela inicial com título grande e menu vertical, criação/
  configurações/boot/erro no mesmo sistema.
- Mecânicas intactas: só layout do menu (abas) no Rust e desenho
  no Pixi/HTML; alvos ≥48px e texto sem corte/quebra de palavra.

## Rodada 2026-12-17 (apresentação refeita do zero, sensação Dungeons)
- NPCs e construções/reinos mantêm as texturas atuais (atlas das
  46 construções transplantado verbatim; célula do NPC idêntica).
- Todo o restante refeito: interface "placa forjada" (menus, abas,
  slots, hotbar, HUD, missão, home/criação), terreno/água/árvores
  novos no atlas, mundo com luz por hora, sombras longas, vinheta,
  névoa orgânica, partículas de ambiente, água com brilho, câmera
  suave com leve inclinação e dolly cinematográfico, transições,
  feedback de clique/obra/contratação, sons sintetizados e baú de
  loot ao concluir objetivo/subir de era. Mecânicas e save intactos.
