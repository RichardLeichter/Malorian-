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
