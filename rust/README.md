# maloria-core — núcleo Rust→WebAssembly

Kernels quentes do Maloria em Rust, compilados para
`wasm32-unknown-unknown` com ABI crua `extern "C"` sobre a memória linear.
Sem dependências externas, sem wasm-pack/wasm-bindgen.

## Kernels

| Kernel | Origem TS | ABI |
|---|---|---|
| worldgen batch | `src/game/worldgen.ts` (`generateChunk`) | `maloria_worldgen_batch` |
| A* denso | núcleo do `findPathLocal` (`pathfinding.ts`), sem suavização | `maloria_astar` |
| scene collect | culling viewport+anel (`pointInView`) + caps/keep/ordem por y | `maloria_scene_collect` + double-buffer |
| partículas SoA | `ParticlePool.update` (`engine-core.ts`) | `maloria_particles_update` |
| agentes | integração de movimento rumo a waypoint, em lote | `maloria_agents_step` |

Detalhes de cada assinatura estão nos comentários de `src/lib.rs`; o lado TS
é `src/game/wasm-core.ts` (bridge com fallback: kernel indisponível ou
entrada inválida devolve `null`, nunca lança).

## Convenções da ABI

- Ponteiros são offsets na memória linear; buffers são alocados pelo TS com
  `maloria_alloc`/`maloria_dealloc` e reutilizados (só crescem).
- Retorno `i32` negativo = entrada inválida.
- Coordenadas de chunk `i64` viajam como dois `i32` (lo, hi), sem BigInt.
- Worldgen sai em linhas de 14 `f64` por chunk (layout em `wasm-core.ts`,
  `WORLDGEN_FIELD`); assentamento devolve tipo/população/índices de nome,
  o nome é montado no TS.
- Scene collect escreve no buffer inativo de um double-buffer interno e só
  então troca o índice ativo: o resultado anterior vale até o segundo
  collect seguinte.

## Build e testes

```sh
npm run build:wasm   # compila release e gera src/game/wasm-bytes.ts (base64)
npm run bench:wasm   # WASM vs JS equivalente inline
cd rust && cargo test
```

O `.wasm` não é versionado (push rejeita binário): o artefato commitado é
`src/game/wasm-bytes.ts` com o base64 em linhas. `rust/target/` é
regenerável e está no `.gitignore`. Toolchain: rustup com target
`wasm32-unknown-unknown` (o script acha o cargo em `~/workspace/.cargo/bin`
ou no PATH).
