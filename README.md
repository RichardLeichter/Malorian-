# Maloria

Jogo de estratégia de governar um reino em estações, reescrito do zero em
**Rust/WebAssembly + PixiJS**: mundo procedural quase infinito por chunks,
névoa em degradê, estrada expandindo o território, biomas, geopolítica com
fronteiras, comércio e moedas, cidade viva e progressão por eras.

Sem resquício da versão anterior: o núcleo (regras, estado, tick, ações,
geopolítica, árvore de UI) vive em `rust/`; o PixiJS só apresenta
(`src/rewrite/`). Save novo limpo no navegador (localStorage).

## Como rodar

Pré-requisito: Node.js 20+.

```bash
npm install       # dependências públicas
npm run dev       # desenvolvimento (Vite)
npm run build     # typecheck + build de produção em dist/
npm test          # testes (Vitest)
npm run smoke     # boot test do bundle (após o build)
npm run build:wasm # recompila o núcleo Rust para src/rewrite/wasm-bytes.ts
```

Detalhes da arquitetura em `REWRITE.md`.
