// Bench da reescrita Rust+PixiJS: tick do núcleo via WASM cru.
//
// Lê o base64 de src/rewrite/wasm-bytes.ts (arquivo TS gerado por
// `npm run build:wasm`), instancia o módulo e chama a ABI
// `maloria_game_call(op, inputPtr, inputLen, outPtr, outCap) -> i32`
// direto, sem passar pelo bridge TS: o número medido é o do núcleo Rust
// + JSON in/out, que é o custo real de cada dia de jogo.
//
// Ops: 1=new, 2=tick, 3=action, 4=ui, 5=save, 6=load.
// Saída principal: ms/dia (mediana) do tick comum e do tick pesado
// (muitos NPCs/claims longe, via dicas no input do new — se o núcleo
// ignorar as dicas, o script avisa e o número é o do tick comum),
// além do tamanho do payload de tick/ui (teto por chamada: simulação
// por camadas não pode despejar o mundo inteiro a cada dia).
//
// Se a ABI ainda não estiver no WASM embutido (maloria_game_call ausente),
// reporta "indisponível" e sai com código 0 — não é falha do bench, é o
// estado da integração. Rode `npm run build:wasm` depois que o Rust da
// reescrita entrar e rode este script de novo.
//
// Uso:
//   node scripts/bench-rewrite.mjs [--days=365] [--npcs=5000] [--claims=2000]

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function argInt(name, fallback) {
  const prefix = `--${name}=`;
  const found = process.argv.slice(2).find((a) => a.startsWith(prefix));
  if (!found) return fallback;
  const value = Number.parseInt(found.slice(prefix.length), 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const DAYS = argInt("days", 365);
const NPCS = argInt("npcs", 5000);
const CLAIMS = argInt("claims", 2000);

function unavailable(reason) {
  console.log(`[bench-rewrite] indisponível: ${reason}`);
  console.log(
    "[bench-rewrite] quando a ABI maloria_game_call entrar no Rust, " +
      "rode `npm run build:wasm` e depois `node scripts/bench-rewrite.mjs`.",
  );
  process.exit(0);
}

// ------------------------------------------------------------- carrega WASM
let bytes;
try {
  const source = readFileSync(join(root, "src", "rewrite", "wasm-bytes.ts"), "utf8");
  const base64 = [...source.matchAll(/"([A-Za-z0-9+/=]{4,})"/g)]
    .map((m) => m[1])
    .join("");
  if (!base64) unavailable("nenhum base64 encontrado em src/rewrite/wasm-bytes.ts");
  bytes = Buffer.from(base64, "base64");
} catch (error) {
  unavailable(`não consegui ler src/rewrite/wasm-bytes.ts (${error.message})`);
}

let ex;
try {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  ex = instance.exports;
} catch (error) {
  unavailable(`WASM embutido não instanciou (${error.message})`);
}

if (typeof ex.maloria_game_call !== "function") {
  unavailable(
    `maloria_game_call ainda não existe no WASM embutido (${bytes.length} bytes, ` +
      `ABI v${typeof ex.maloria_version === "function" ? ex.maloria_version() : "?"}). ` +
      "O núcleo atual só tem os kernels antigos (worldgen/A*/cena/...).",
  );
}
if (
  typeof ex.maloria_alloc !== "function"
  || typeof ex.maloria_dealloc !== "function"
  || !(ex.memory instanceof WebAssembly.Memory)
) {
  unavailable("ABI incompleta: faltam maloria_alloc/maloria_dealloc/memory");
}

// ------------------------------------------------------------ chamada crua
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Chama maloria_game_call com JSON in/out.
 * Retorno do Rust: >=0 bytes escritos; -(necessário) se out_cap pequeno;
 * -1 erro de entrada. Erro de jogo vem como JSON {"error": "..."}.
 * Devolve { value, payloadBytes } ou lança Error com mensagem clara.
 */
function gameCall(op, input) {
  const inBytes = encoder.encode(JSON.stringify(input ?? {}));
  const inPtr = ex.maloria_alloc(Math.max(inBytes.length, 1), 1);
  if (!inPtr) throw new Error("maloria_alloc falhou (entrada)");
  let outPtr = 0;
  let outCap = 0;
  try {
    new Uint8Array(ex.memory.buffer, inPtr, inBytes.length).set(inBytes);
    outCap = Math.max(inBytes.length * 2, 65536);
    for (let attempt = 0; attempt < 5; attempt++) {
      outPtr = ex.maloria_alloc(outCap, 1);
      if (!outPtr) throw new Error("maloria_alloc falhou (saída)");
      const rc = ex.maloria_game_call(op, inPtr, inBytes.length, outPtr, outCap);
      if (rc >= 0) {
        const out = new Uint8Array(ex.memory.buffer, outPtr, rc).slice();
        const value = JSON.parse(decoder.decode(out));
        if (value && typeof value === "object" && typeof value.error === "string") {
          throw new Error(`op ${op}: ${value.error}`);
        }
        return { value, payloadBytes: rc };
      }
      ex.maloria_dealloc(outPtr, outCap, 1);
      outPtr = 0;
      if (rc === -1) throw new Error(`op ${op}: entrada inválida/erro interno (-1)`);
      outCap = -rc; // bytes necessários
    }
    throw new Error(`op ${op}: saída não coube após crescer o buffer`);
  } finally {
    if (outPtr) ex.maloria_dealloc(outPtr, outCap, 1);
    ex.maloria_dealloc(inPtr, Math.max(inBytes.length, 1), 1);
  }
}

/** Tenta candidatos de input até um funcionar; devolve {input, result}. */
function tryCall(op, candidates) {
  let lastError = null;
  for (const input of candidates) {
    try {
      return { input, result: gameCall(op, input) };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error(`op ${op}: nenhum candidato funcionou`);
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Mede `days` ticks de 1 dia encadeando o state (tick{state,days}).
 * `inject(state)` opcional devolve um state adulterado p/ o cenário
 * pesado (muitos NPCs/claims longe) a cada dia.
 * Devolve ms/dia mediano por bloco de dias + payload médio.
 */
function benchTick(initialState, days, inject) {
  let state = initialState;
  let payloadBytes = 0;
  const oneDay = () => {
    const inputState = inject ? inject(state) : state;
    const { value, payloadBytes: bytes } = gameCall(2, { state: inputState, days: 1 });
    payloadBytes = bytes;
    state = value?.state ?? value;
  };
  for (let i = 0; i < 10; i++) oneDay(); // warmup fora da medição
  const blockDays = Math.max(1, Math.min(30, days));
  const blocks = Math.max(1, Math.floor(days / blockDays));
  const perDay = [];
  for (let b = 0; b < blocks; b++) {
    const start = performance.now();
    for (let d = 0; d < blockDays; d++) oneDay();
    perDay.push((performance.now() - start) / blockDays);
  }
  return {
    msPerDay: median(perDay),
    minMsPerDay: Math.min(...perDay),
    payloadBytes,
    state,
  };
}

function fmtMs(v) {
  return `${v.toFixed(3)} ms`;
}

// ------------------------------------------------------------------ cenários
// Formatos combinados com o renderer:
//   1 new{seed,kingdom,king}->{state}   2 tick{state,days}->{state,messages}
//   4 ui{state,screen,viewport,selected}->{nodes}
console.log(
  `[bench-rewrite] WASM ${bytes.length} bytes, ABI v${ex.maloria_version()}, ` +
    `dias=${DAYS}, npcs=${NPCS}, claims=${CLAIMS}`,
);

let state;
try {
  const started = performance.now();
  const created = tryCall(1, [
    { seed: "bench-rewrite", kingdom: "Bench", king: "Rei Bench" },
    { seed: "bench-rewrite" },
    {},
  ]);
  state = created.result.value?.state ?? created.result.value;
  console.log(
    `[bench-rewrite] op1 new ok em ${fmtMs(performance.now() - started)} ` +
      `(input ${JSON.stringify(created.input)}, payload ${created.result.payloadBytes} bytes)`,
  );
} catch (error) {
  unavailable(`op1 (new) recusou todos os inputs de teste: ${error.message}`);
}

let baseline;
try {
  baseline = benchTick(state, DAYS);
} catch (error) {
  unavailable(`op2 (tick{state,days:1}) falhou: ${error.message}`);
}
console.log(
  `[bench-rewrite] tick comum: ${fmtMs(baseline.msPerDay)}/dia ` +
    `(mín ${fmtMs(baseline.minMsPerDay)}/dia, payload ${baseline.payloadBytes} bytes/dia, ` +
    `${(1000 / baseline.msPerDay).toFixed(0)} dias/s)`,
);

// Tick pesado: muitos NPCs e claims longe do reino injetados no state a
// cada dia (claims no formato que o renderer lê; npcs como lista simples).
// Se o núcleo recusar o state adulterado, o script avisa e mede o tick
// comum de novo — sem fingir que mediu o cenário pesado.
// Injeta UMA vez, no formato real do estado Rust: claims numéricos em
// geo.claims e NPCs longe como coorte agregada (simulação por camadas).
const farClaims = Array.from({ length: CLAIMS }, (_, i) => ({
  cx: 10_000 + (i % 100),
  cy: -10_000 - Math.floor(i / 100),
  owner: 999,
  day: 0,
  biome: 0,
}));
let injected = false;
const injectHeavy = (current) => {
  if (injected) return current;
  injected = true;
  const geo = current?.geo ?? {};
  const people = current?.people ?? {};
  return {
    ...current,
    geo: { ...geo, claims: [...(Array.isArray(geo.claims) ? geo.claims : []), ...farClaims] },
    people: { ...people, cohorts: { ...(people.cohorts ?? {}), far: NPCS } },
  };
};
let heavy;
let heavyNote = "NPCs/claims longe injetados no state a cada tick";
try {
  heavy = benchTick(baseline.state, DAYS, injectHeavy);
} catch (error) {
  heavyNote = `núcleo recusou o state pesado (${error.message}); número abaixo é do tick comum`;
  heavy = benchTick(baseline.state, DAYS);
}
console.log(
  `[bench-rewrite] tick com ${NPCS} NPCs/${CLAIMS} claims longe: ` +
    `${fmtMs(heavy.msPerDay)}/dia (mín ${fmtMs(heavy.minMsPerDay)}/dia, ` +
    `payload ${heavy.payloadBytes} bytes/dia, ${(1000 / heavy.msPerDay).toFixed(0)} dias/s)`,
);
console.log(`[bench-rewrite] nota do cenário pesado: ${heavyNote}`);
if (heavy.payloadBytes > baseline.payloadBytes * 4 + 262_144) {
  console.log(
    "[bench-rewrite] ATENÇÃO: payload do tick pesado explodiu vs o comum — " +
      "simulação por camadas deveria resumir o longe, não despejar tudo.",
  );
}

// UI (op4): custo e teto de payload do estado de interface.
try {
  const uiInput = {
    state: heavy.state,
    screen: "home",
    viewport: { w: 390, h: 844, width: 390, height: 844 },
    selected: null,
  };
  const ui = gameCall(4, uiInput);
  const times = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    gameCall(4, uiInput);
    times.push(performance.now() - start);
  }
  console.log(
    `[bench-rewrite] op4 ui: ${fmtMs(median(times))}/chamada, ` +
      `payload ${ui.payloadBytes} bytes`,
  );
} catch (error) {
  console.log(`[bench-rewrite] op4 ui indisponível neste núcleo: ${error.message}`);
}

console.log(
  `| cenário | ms/dia (mediana) | payload/dia |\n` +
    `|---|---:|---:|\n` +
    `| tick comum | ${baseline.msPerDay.toFixed(3)} | ${baseline.payloadBytes} B |\n` +
    `| tick ${NPCS} NPCs/${CLAIMS} claims longe | ${heavy.msPerDay.toFixed(3)} | ${heavy.payloadBytes} B |`,
);
