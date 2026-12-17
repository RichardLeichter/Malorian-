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
  árvores blocadas detalhadas, NPC quadrado, interface limpa e confortável
  (painéis escuros arredondados, acento dourado/verde, doca inferior), toque.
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
