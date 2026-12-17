// Build reproduzível do núcleo Rust→WebAssembly do Maloria.
//
// O que faz:
//   1. compila rust/ (crate maloria-core, sem dependências, ABI extern "C")
//      para wasm32-unknown-unknown em release (opt-level 3, lto fat,
//      panic=abort, strip — ver rust/Cargo.toml);
//   2. embute o .wasm como base64 em src/rewrite/wasm-bytes.ts, em linhas
//      curtas. Por que base64 em TS e não o binário: o push para o GitHub
//      rejeita binário; texto base64 versiona como código, e o bridge
//      (src/rewrite/wasm.ts) decodifica e instancia em runtime, sem
//      fetch de asset separado (funciona em qualquer host estático);
//   3. imprime tamanhos (wasm cru e base64) para o custo ficar visível.
//
// Uso: npm run build:wasm   (ou: node scripts/build-wasm.mjs)
// Requer: rustup com target wasm32-unknown-unknown. Procura o cargo em
// $CARGO_HOME/bin, ~/workspace/.cargo/bin e no PATH, nessa ordem — o
// toolchain local do workspace não precisa estar no PATH global.
// Sem wasm-pack/wasm-bindgen: ABI crua sobre a memória linear.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rustDir = join(root, "rust");
const outFile = join(root, "src", "rewrite", "wasm-bytes.ts");

function findCargo() {
  const candidates = [
    process.env.CARGO_HOME && join(process.env.CARGO_HOME, "bin", "cargo"),
    join(homedir(), "workspace", ".cargo", "bin", "cargo"),
    join(homedir(), ".cargo", "bin", "cargo"),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return "cargo"; // PATH
}

const cargo = findCargo();
const env = { ...process.env };
// Toolchain local do workspace, se existir (RUSTUP_HOME/CARGO_HOME locais).
const localRustup = join(homedir(), "workspace", ".rustup");
const localCargo = join(homedir(), "workspace", ".cargo");
if (!env.RUSTUP_HOME && existsSync(localRustup)) env.RUSTUP_HOME = localRustup;
if (!env.CARGO_HOME && existsSync(localCargo)) env.CARGO_HOME = localCargo;

console.log(`[build-wasm] cargo: ${cargo}`);
execFileSync(
  cargo,
  ["build", "--release", "--target", "wasm32-unknown-unknown"],
  { cwd: rustDir, env, stdio: "inherit" },
);

const wasmPath = join(
  rustDir, "target", "wasm32-unknown-unknown", "release", "maloria_core.wasm",
);
const wasm = readFileSync(wasmPath);
const base64 = wasm.toString("base64");
const lines = [];
for (let i = 0; i < base64.length; i += 100) {
  lines.push(`  "${base64.slice(i, i + 100)}",`);
}

const content = `// GERADO por scripts/build-wasm.mjs — não editar à mão.
// Núcleo Rust (rust/) compilado para wasm32-unknown-unknown, embutido em
// base64 porque o push para o GitHub rejeita binário. Regerar com:
//   npm run build:wasm
// Quem decodifica/instancia é src/rewrite/wasm.ts (initWasmCore).

export const WASM_BYTE_LENGTH = ${wasm.length};

export const WASM_BASE64: string = [
${lines.join("\n")}
].join("");
`;
writeFileSync(outFile, content);
console.log(
  `[build-wasm] wasm: ${wasm.length} bytes; base64: ${base64.length} chars; ` +
  `escrito ${outFile}`,
);
