# Migração Rust do Maloria — estado e restante

Este documento separa o que já executa em Rust/WebAssembly do que ainda é
TypeScript. Ele não chama código Rust não ligado de migração concluída.

## Já em Rust e ligado ao jogo

- Geração determinística de chunks do mundo aberto.
- Núcleo A* denso usado pela navegação quando a janela local basta.
- Coleta/ordenação/caps da cena com double-buffer.
- Atualização SoA de partículas e passo de agentes em lote.
- Fallback TypeScript idêntico para os kernels acima quando WASM não inicia.

## Portado nesta rodada

- Regras numéricas centrais: RNG, capacidades, abrigo, aprovação,
  requisitos de progressão, custo da Casa Central, clima e rio
  (`rust/src/rules.rs`, ABI v2 ligada em `engine.ts`).
- Geopolítica pura completa (`rust/src/geopolitics.rs`): território,
  fronteira/tensão, expansão, moedas/câmbio/cunhagem, rotas/pedágio e
  cidades-filhas. Tensão e moeda/câmbio já executam via WASM nos
  chamadores; mutações de estado ainda passam pela representação TS.
- Núcleo de engine/chunks (`rust/src/engine_core.rs`): tiles, tiers,
  zoom, governador, utilidade, snap, LOD/culling, hash, política de
  zoom-out, atlas de tiles e orçamento de bake. Política de zoom-out já
  executa via WASM; demais decisões aguardam ligação chamador a chamador.
- UI/mundo aberto (`rust/src/ui_world.rs`): popover, feedback, chunks,
  território e névoa. Popover, raio e alfa da névoa já executam via WASM;
  React/DOM continua apresentando menus e botões.

## Ainda fora do Rust

A migração literal de 100% não pode ser declarada enquanto existirem:

- `src/game/engine.ts`: estado completo do reino, ações do jogador, tick
  diário, economia, eventos/cartas, famílias, diplomacia, construção,
  plantio, forja, cercados/rebanho, cavernas, objetivos e textos de retorno.
- `src/game/data.ts`: catálogos e geração do continente inicial, biomas,
  regiões, recursos, culturas, construções, leis, tecnologias, vizinhos,
  POIs, minérios, cavernas e nós de recurso.
- `src/game/render.ts` e `src/game/parchment.ts`: desenho Canvas 2D de
  terreno, construções, NPCs, animais, clima, noite, névoa e efeitos.
- `src/game/pixi-renderer.ts`: apresentação WebGL/Pixi, texturas, chunks
  assados, partículas e labels.
- `src/App.tsx`, `src/theme.css`, `src/ui-menus.ts`: React, HUD, menus,
  gavetas, botões de vidro fosco, entrada por toque/teclado e acessibilidade.
- `src/api.ts`: IndexedDB, importação/exportação e backups.
- `src/game/sound.ts`: WebAudio.
- `src/game/sim-client.ts`, `sim-worker.ts`, `sim-core.ts`: protocolo do
  Worker e orquestração da simulação/navegação/raster.
- `src/game/wasm-core.ts`: bootstrap e ABI do WASM. Mesmo numa migração
  completa, o navegador exige um carregador JS/TS mínimo para instanciar o
  módulo; a meta é esse arquivo não conter regra de jogo.

## Ordem segura para o restante

1. Serializar `GameState` v20 numa representação Rust estável, com IDs
   numéricos para catálogos e testes de ida-e-volta sem perda.
2. Portar catálogos de `data.ts` gerando tabelas Rust a partir da fonte
   atual, travando ordem/IDs por teste.
3. Portar ações e tick de `engine.ts` por sistema, comparando estado final
   e mensagens para mesma seed e mesma sequência de ações.
4. Fazer o Worker chamar somente Rust para simulação, rotas e raster;
   TypeScript fica com transporte de mensagens.
5. Substituir a coleta/desenho por comandos de cena gerados em Rust e um
   apresentador WebGL mínimo; só remover Pixi depois de paridade visual e
   de desempenho em celular, tablet e tela grande.
6. Portar menus/HUD para DOM gerado por Rust ou canvas acessível, mantendo
   foco, toque, fechamento, safe-area e vidro fosco.
7. Portar IndexedDB/WebAudio pela borda do navegador, sem regra de jogo no
   bootstrap.
8. Remover fallbacks TS somente após equivalência e teste no aparelho;
   antes disso, fallback é proteção contra tela preta, não desempenho.

## Critério de conclusão

100% significa: nenhuma regra, catálogo, decisão de renderização ou estado
de interface em TypeScript; restando apenas bootstrap de carregamento e
chamadas inevitáveis às APIs do navegador. Save v20 precisa abrir, jogar,
salvar e reabrir com o mesmo estado.
