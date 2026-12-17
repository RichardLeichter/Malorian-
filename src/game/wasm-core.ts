// Bridge TS ↔ núcleo Rust→WebAssembly (rust/, ABI crua extern "C").
//
// Contrato de fallback: NADA aqui lança. initWasmCore() resolve false se o
// WASM não decodificar/instanciar, e cada kernel tipado devolve null se o
// núcleo estiver indisponível, a entrada for inválida ou o módulo travar —
// quem chama mantém o caminho TS atual como fallback. A integração é
// opt-in: nenhum módulo existente importa isto ainda.
//
// Buffers: reutilizáveis e só crescem (views sobre a memória linear do
// WASM, recriadas apenas quando a memória cresce e invalida o ArrayBuffer
// antigo). Resultado em view é válido até a próxima chamada do mesmo
// kernel — copie se precisar guardar. Scene collect usa o double-buffer
// interno do Rust: o resultado anterior sobrevive a mais um collect.
//
// Coordenadas de chunk i64 viajam como dois i32 (lo, hi), sem BigInt no
// caminho quente: hi = floor(v / 2^32), lo = v - hi * 2^32 (bits).

import { WASM_BASE64, WASM_BYTE_LENGTH } from "./wasm-bytes";

export const WASM_ABI_VERSION = 2;

// ---- worldgen: layout da linha de saída (14 f64 por chunk) ----
export const WORLDGEN_STRIDE = 14;
export const WORLDGEN_FIELD = {
  biome: 0,
  elev: 1,
  moisture: 2,
  temp: 3,
  river: 4, // 0 | 1
  madeira: 5,
  pedra: 6,
  minerio: 7,
  comida: 8,
  settlementType: 9, // -1 nenhum, 0 reino, 1 vila, 2 acampamento
  population: 10,
  nameStart: 11, // índices nas listas abaixo, -1 sem assentamento
  nameMid: 12,
  nameEnd: 13,
} as const;

// Espelhos das tabelas de worldgen.ts (ordem importa: é o índice do ABI).
export const WASM_BIOME_NAMES = [
  "planicie", "floresta", "pantano", "deserto",
  "tundra", "montanha", "costa", "oceano",
] as const;
export const WASM_SETTLEMENT_TYPE_NAMES = ["reino", "vila", "acampamento"] as const;
export const SETTLEMENT_NAME_START = [
  "Al", "Bran", "Cor", "Dun", "El", "Fer", "Gal", "Har", "Il", "Kel",
  "Lor", "Mar", "Nor", "Ost", "Pel", "Rav", "Sel", "Tor", "Ver", "Wil",
  "Yar", "Zel", "Bel", "Cas", "Dor", "Est", "Fal", "Gra", "Hel", "Ita",
] as const;
export const SETTLEMENT_NAME_MID = [
  "a", "e", "i", "o", "an", "ar", "en", "er", "ia", "il", "on", "or", "ur", "al", "am",
] as const;
export const SETTLEMENT_NAME_END = [
  "burgo", "campo", "fonte", "porto", "serra", "vale", "ford", "gard",
  "helm", "mar", "mont", "ria", "stad", "terra", "vik", "lândia",
] as const;

// ---- scene collect: flags por entidade ----
export const SCENE_FLAG_FORCE = 1; // entra sempre (ignora view/keep/cap)
export const SCENE_FLAG_EXCLUDE = 2; // nunca entra

interface WasmExports {
  memory: WebAssembly.Memory;
  maloria_version(): number;
  maloria_alloc(size: number, align: number): number;
  maloria_dealloc(ptr: number, size: number, align: number): void;
  maloria_seed_hash(ptr: number, len: number): number;
  maloria_worldgen_batch(
    seedHash: number, coords: number, count: number, out: number,
    minDist: number, chance: number,
  ): number;
  maloria_astar(
    costs: number, w: number, h: number,
    sx: number, sy: number, gx: number, gy: number,
    cellSize: number, maxNodes: number,
    out: number, outCap: number, meta: number,
  ): number;
  maloria_scene_collect(
    xs: number, ys: number, kinds: number, flags: number, n: number,
    x0: number, y0: number, x1: number, y1: number, pad: number,
    caps: number, keep: number, numKinds: number, seed: number,
  ): number;
  maloria_scene_active_ptr(): number;
  maloria_scene_active_len(): number;
  maloria_scene_active_index(): number;
  maloria_scene_count_for_kind(kind: number): number;
  maloria_particles_update(
    x: number, y: number, vx: number, vy: number, life: number,
    maxLife: number, size: number, kind: number, color: number,
    count: number, capacity: number, dt: number, time: number,
    hasBounds: number, bx0: number, by0: number, bx1: number, by1: number,
  ): number;
  maloria_agents_step(
    x: number, y: number, tx: number, ty: number, speed: number,
    n: number, dt: number, arriveRadius: number, arrived: number,
  ): number;
  maloria_numeric_batch(op: number, input: number, inputLen: number, out: number, outCap: number): number;
  maloria_weather_river(seed: number, seedLen: number, startDay: bigint, season: bigint, crisis: number, day: number, seasonDays: number, weatherCode: number, dryDays: number, totalDays: bigint, out: number): number;
  maloria_fog_alpha_batch(points: number, pointCount: number, sources: number, sourceCount: number, out: number): number;
  maloria_frontier_tension(claims: number, claimCount: number, a: number, b: number): bigint;
  maloria_game_call?(op: number, input: number, inputLen: number, out: number, outCap: number): number;
  maloria_state_codec?(encode: number, input: number, inputLen: number, out: number, outCap: number): number;
}

type TypedArrayCtor =
  | Float64ArrayConstructor | Float32ArrayConstructor
  | Int32ArrayConstructor | Uint32ArrayConstructor | Uint8ArrayConstructor
  | Uint16ArrayConstructor;

// Um buffer reutilizável na memória do WASM: só cresce, view em cache
// (recriada se a memória crescer e trocar o ArrayBuffer).
class BufferSlot {
  ptr = 0;
  capacity = 0; // bytes
  private viewBuffer: ArrayBuffer | null = null;
  private viewPtr = -1;
  private viewLen = -1;
  private viewCtor: TypedArrayCtor | null = null;
  private cachedView: unknown = null;

  ensure(core: WasmCore, bytes: number, align: number): number {
    const needed = Math.max(bytes, align);
    if (needed <= this.capacity) return this.ptr;
    let capacity = Math.max(needed, this.capacity * 2, 256);
    capacity = Math.ceil(capacity / align) * align;
    const ptr = core.exports.maloria_alloc(capacity, align);
    if (ptr === 0) return 0;
    if (this.ptr !== 0) core.exports.maloria_dealloc(this.ptr, this.capacity, align);
    this.ptr = ptr;
    this.capacity = capacity;
    this.cachedView = null;
    return ptr;
  }

  view<T>(core: WasmCore, ctor: TypedArrayCtor, len: number): T {
    const buffer = core.exports.memory.buffer;
    if (
      this.cachedView !== null && this.viewBuffer === buffer
      && this.viewPtr === this.ptr && this.viewLen === len && this.viewCtor === ctor
    ) {
      return this.cachedView as T;
    }
    const view = new ctor(buffer, this.ptr, len);
    this.viewBuffer = buffer;
    this.viewPtr = this.ptr;
    this.viewLen = len;
    this.viewCtor = ctor;
    this.cachedView = view;
    return view as T;
  }
}

export interface WasmCoreHandle {
  readonly version: number;
  readonly byteLength: number;
}

class WasmCore implements WasmCoreHandle {
  readonly version: number;
  readonly byteLength: number;
  readonly exports: WasmExports;
  private slots = new Map<string, BufferSlot>();
  // View do double-buffer de scene (ponteiro vem do Rust a cada collect).
  sceneView: { buffer: ArrayBuffer; ptr: number; len: number; view: Int32Array } | null = null;
  countsBuffer = new Uint32Array(0);
  countsView: Uint32Array | null = null;

  constructor(exports: WasmExports, byteLength: number) {
    this.exports = exports;
    this.version = exports.maloria_version();
    this.byteLength = byteLength;
  }

  slot(name: string): BufferSlot {
    let slot = this.slots.get(name);
    if (!slot) {
      slot = new BufferSlot();
      this.slots.set(name, slot);
    }
    return slot;
  }
}

let core: WasmCore | null = null;
let initPromise: Promise<boolean> | null = null;

// ---- decode/instantiate puros (testáveis, sem tocar no estado global) ----

const BASE64_VALUES = (() => {
  const table = new Int16Array(128).fill(-1);
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  for (let i = 0; i < alphabet.length; i++) table[alphabet.charCodeAt(i)] = i;
  return table;
})();

/** Decodifica base64 estrito; null se inválido. Não lança. */
export function decodeWasmBase64(base64: string): Uint8Array | null {
  try {
    const clean = base64.replace(/\s+/g, "");
    if (clean.length === 0 || clean.length % 4 !== 0) return null;
    let padding = 0;
    if (clean.endsWith("==")) padding = 2;
    else if (clean.endsWith("=")) padding = 1;
    const out = new Uint8Array((clean.length / 4) * 3 - padding);
    let o = 0;
    for (let i = 0; i < clean.length; i += 4) {
      let acc = 0;
      for (let j = 0; j < 4; j++) {
        const code = clean.charCodeAt(i + j);
        if (code === 61) { // '='
          if (i + 4 !== clean.length || j < 4 - padding) return null;
          acc <<= 6;
          continue;
        }
        if (code >= 128 || BASE64_VALUES[code]! < 0) return null;
        acc = (acc << 6) | BASE64_VALUES[code]!;
      }
      if (o < out.length) out[o++] = (acc >> 16) & 0xff;
      if (o < out.length) out[o++] = (acc >> 8) & 0xff;
      if (o < out.length) out[o++] = acc & 0xff;
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * Instancia bytes de WASM e valida a ABI. Pura: não altera o núcleo
 * global. Devolve null (nunca lança) para bytes inválidos/ABI errada.
 */
export async function instantiateWasmCore(
  bytes: Uint8Array,
): Promise<WasmCoreHandle | null> {
  const instance = await instantiate(bytes);
  return instance;
}

async function instantiate(bytes: Uint8Array): Promise<WasmCore | null> {
  try {
    if (bytes.length === 0 || typeof WebAssembly === "undefined") return null;
    const copy = new Uint8Array(bytes); // ArrayBuffer próprio p/ instantiate
    const { instance } = await WebAssembly.instantiate(copy.buffer, {});
    const exports = instance.exports as unknown as WasmExports;
    const required: (keyof WasmExports)[] = [
      "memory", "maloria_version", "maloria_alloc", "maloria_dealloc",
      "maloria_seed_hash", "maloria_worldgen_batch", "maloria_astar",
      "maloria_scene_collect", "maloria_scene_active_ptr",
      "maloria_scene_active_len", "maloria_scene_active_index",
      "maloria_scene_count_for_kind", "maloria_particles_update",
      "maloria_agents_step", "maloria_numeric_batch",
      "maloria_weather_river", "maloria_fog_alpha_batch",
      "maloria_frontier_tension",
    ];
    for (const name of required) {
      if (name === "memory") {
        if (!(exports.memory instanceof WebAssembly.Memory)) return null;
      } else if (typeof exports[name] !== "function") {
        return null;
      }
    }
    const candidate = new WasmCore(exports, bytes.length);
    if (candidate.version !== WASM_ABI_VERSION) return null;
    return candidate;
  } catch {
    return null;
  }
}

/**
 * Inicializa o núcleo embutido (wasm-bytes.ts). Idempotente, nunca lança:
 * resolve true se pronto, false se indisponível (fallback TS).
 */
export function initWasmCore(): Promise<boolean> {
  if (core) return Promise.resolve(true);
  if (!initPromise) {
    initPromise = (async () => {
      const bytes = decodeWasmBase64(WASM_BASE64);
      if (!bytes || bytes.length !== WASM_BYTE_LENGTH) return false;
      core = await instantiate(bytes);
      return core !== null;
    })().catch(() => false);
  }
  return initPromise;
}

export function wasmReady(): boolean {
  return core !== null;
}

export interface WasmDiagnostics {
  ready: boolean;
  version: number | null;
  wasmBytes: number;
  base64Chars: number;
  memoryBytes: number | null;
}

export function wasmDiagnostics(): WasmDiagnostics {
  return {
    ready: core !== null,
    version: core?.version ?? null,
    wasmBytes: WASM_BYTE_LENGTH,
    base64Chars: WASM_BASE64.length,
    memoryBytes: core ? core.exports.memory.buffer.byteLength : null,
  };
}

/** Descarta o núcleo (testes/reinicialização). Próximo init reinstancia. */
export function resetWasmCore(): void {
  core = null;
  initPromise = null;
}

// Trap do módulo = núcleo quebrado: derruba para o fallback TS assumir.
function broken(): null {
  core = null;
  initPromise = null;
  return null;
}

// ---- kernels tipados (null = indisponível/inválido, use o fallback TS) ----

/** seedHash idêntico ao de worldgen.ts, calculado no Rust. */
export function wasmSeedHash(seed: string): number | null {
  if (!core) return null;
  try {
    const slot = core.slot("seed");
    if (slot.ensure(core, Math.max(seed.length, 1) * 2, 2) === 0) return null;
    const units = slot.view<Uint16Array>(core, Uint16Array, seed.length);
    for (let i = 0; i < seed.length; i++) units[i] = seed.charCodeAt(i);
    return core.exports.maloria_seed_hash(slot.ptr, seed.length) >>> 0;
  } catch {
    return broken();
  }
}

export interface WasmWorldgenOptions {
  minSettlementDist?: number; // padrão 8 (worldgen.ts)
  settlementChance?: number; // padrão 0.02
}

/**
 * Worldgen em lote. `coords` é plano [cx0, cy0, cx1, cy1, ...] (inteiros
 * seguros, qualquer sinal/tamanho dentro de i64). Devolve view f64 com
 * WORLDGEN_STRIDE por chunk (ver WORLDGEN_FIELD), válida até a próxima
 * chamada deste kernel.
 */
export function wasmWorldgenBatch(
  seedHash: number,
  coords: ArrayLike<number>,
  opts: WasmWorldgenOptions = {},
): Float64Array | null {
  if (!core) return null;
  const count = Math.floor(coords.length / 2);
  if (coords.length !== count * 2) return null;
  const minDist = opts.minSettlementDist ?? 8;
  const chance = opts.settlementChance ?? 0.02;
  if (!Number.isFinite(minDist) || minDist < 0) return null;
  if (!Number.isFinite(chance) || chance < 0 || chance > 1) return null;
  try {
    const coordsSlot = core.slot("wg-coords");
    const outSlot = core.slot("wg-out");
    if (coordsSlot.ensure(core, Math.max(count, 1) * 16, 4) === 0) return null;
    if (outSlot.ensure(core, Math.max(count, 1) * WORLDGEN_STRIDE * 8, 8) === 0) return null;
    const packed = coordsSlot.view<Int32Array>(core, Int32Array, count * 4);
    for (let i = 0; i < count; i++) {
      for (let axis = 0; axis < 2; axis++) {
        const v = coords[i * 2 + axis]!;
        if (!Number.isSafeInteger(v)) return null;
        const hi = Math.floor(v / 4294967296);
        if (hi > 2147483647 || hi < -2147483648) return null;
        const lo = v - hi * 4294967296;
        packed[i * 4 + axis * 2] = lo >= 2147483648 ? lo - 4294967296 : lo;
        packed[i * 4 + axis * 2 + 1] = hi;
      }
    }
    const rc = core.exports.maloria_worldgen_batch(
      seedHash >>> 0, coordsSlot.ptr, count, outSlot.ptr, minDist, chance,
    );
    if (rc !== count) return null;
    return outSlot.view<Float64Array>(core, Float64Array, count * WORLDGEN_STRIDE);
  } catch {
    return broken();
  }
}

/** Nome do assentamento a partir da linha do batch (null se não há). */
export function settlementNameFromRow(
  row: ArrayLike<number>,
  offset = 0,
): string | null {
  if ((row[offset + WORLDGEN_FIELD.settlementType] ?? -1) < 0) return null;
  const start = SETTLEMENT_NAME_START[row[offset + WORLDGEN_FIELD.nameStart]!] ?? "";
  const mid = SETTLEMENT_NAME_MID[row[offset + WORLDGEN_FIELD.nameMid]!] ?? "";
  const end = SETTLEMENT_NAME_END[row[offset + WORLDGEN_FIELD.nameEnd]!] ?? "";
  return start + mid + end;
}

export interface WasmPathResult {
  /** Índices de célula (y*w+x), sem a inicial, com a final. View reutilizável. */
  cells: Int32Array;
  reached: boolean;
  expanded: number;
  /** Última célula (destino ou melhor alcançável). */
  best: number;
}

/**
 * A* denso equivalente ao núcleo do findPathLocal (sem suavização):
 * custo 0 = bloqueado, diagonal sem cortar quina, teto de nós e melhor
 * alcançável quando não há rota. Destino bloqueado não é erro
 * (reached=false); início bloqueado/fora da grade devolve null.
 */
export function wasmFindPath(
  costs: Float32Array,
  w: number,
  h: number,
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  cellSize = 18,
  maxNodes = 2600,
): WasmPathResult | null {
  if (!core) return null;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w <= 0 || h <= 0) return null;
  if (costs.length < w * h) return null;
  try {
    const costsSlot = core.slot("astar-costs");
    const outSlot = core.slot("astar-out");
    const metaSlot = core.slot("astar-meta");
    if (costsSlot.ensure(core, w * h * 4, 4) === 0) return null;
    if (outSlot.ensure(core, w * h * 4, 4) === 0) return null;
    if (metaSlot.ensure(core, 12, 4) === 0) return null;
    costsSlot.view<Float32Array>(core, Float32Array, w * h).set(costs.subarray(0, w * h));
    const len = core.exports.maloria_astar(
      costsSlot.ptr, w, h, startX, startY, goalX, goalY,
      cellSize, maxNodes, outSlot.ptr, w * h, metaSlot.ptr,
    );
    if (len < 0) return null;
    const meta = metaSlot.view<Int32Array>(core, Int32Array, 3);
    return {
      cells: outSlot.view<Int32Array>(core, Int32Array, len),
      reached: meta[0] === 1,
      expanded: meta[1]!,
      best: meta[2]!,
    };
  } catch {
    return broken();
  }
}

export interface WasmSceneInput {
  x: Float32Array;
  y: Float32Array;
  kind: Uint8Array;
  flags: Uint8Array;
  count?: number; // padrão: menor comprimento dos arrays
  view: { x0: number; y0: number; x1: number; y1: number };
  pad?: number; // anel ao redor da viewport (unidades de mundo)
  caps: Uint32Array; // teto por kind
  keep: Float32Array; // fração mantida por kind (0..1, hash determinístico)
  seed?: number; // semente do sorteio de keep (padrão 0)
}

export interface WasmSceneResult {
  /** Índices coletados, ordenados por y (estável). Double-buffer do Rust:
   *  válido até o segundo collect seguinte. */
  indices: Int32Array;
  /** Contagem coletada por kind (view reutilizável). */
  counts: Uint32Array;
  total: number;
  activeIndex: number; // 0|1, alterna a cada collect
}

export function wasmSceneCollect(input: WasmSceneInput): WasmSceneResult | null {
  if (!core) return null;
  const n = input.count
    ?? Math.min(input.x.length, input.y.length, input.kind.length, input.flags.length);
  const numKinds = Math.min(input.caps.length, input.keep.length);
  if (n < 0 || input.x.length < n || input.y.length < n
    || input.kind.length < n || input.flags.length < n) return null;
  try {
    const xSlot = core.slot("scene-x");
    const ySlot = core.slot("scene-y");
    const kindSlot = core.slot("scene-kind");
    const flagsSlot = core.slot("scene-flags");
    const capsSlot = core.slot("scene-caps");
    const keepSlot = core.slot("scene-keep");
    if (xSlot.ensure(core, Math.max(n, 1) * 4, 4) === 0) return null;
    if (ySlot.ensure(core, Math.max(n, 1) * 4, 4) === 0) return null;
    if (kindSlot.ensure(core, Math.max(n, 1), 1) === 0) return null;
    if (flagsSlot.ensure(core, Math.max(n, 1), 1) === 0) return null;
    if (capsSlot.ensure(core, Math.max(numKinds, 1) * 4, 4) === 0) return null;
    if (keepSlot.ensure(core, Math.max(numKinds, 1) * 4, 4) === 0) return null;
    xSlot.view<Float32Array>(core, Float32Array, n).set(input.x.subarray(0, n));
    ySlot.view<Float32Array>(core, Float32Array, n).set(input.y.subarray(0, n));
    kindSlot.view<Uint8Array>(core, Uint8Array, n).set(input.kind.subarray(0, n));
    flagsSlot.view<Uint8Array>(core, Uint8Array, n).set(input.flags.subarray(0, n));
    capsSlot.view<Uint32Array>(core, Uint32Array, numKinds).set(input.caps.subarray(0, numKinds));
    keepSlot.view<Float32Array>(core, Float32Array, numKinds).set(input.keep.subarray(0, numKinds));
    const total = core.exports.maloria_scene_collect(
      xSlot.ptr, ySlot.ptr, kindSlot.ptr, flagsSlot.ptr, n,
      input.view.x0, input.view.y0, input.view.x1, input.view.y1,
      input.pad ?? 0, capsSlot.ptr, keepSlot.ptr, numKinds,
      (input.seed ?? 0) >>> 0,
    );
    if (total < 0) return null;
    const ptr = core.exports.maloria_scene_active_ptr();
    const len = core.exports.maloria_scene_active_len();
    const buffer = core.exports.memory.buffer;
    if (!core.sceneView || core.sceneView.buffer !== buffer
      || core.sceneView.ptr !== ptr || core.sceneView.len !== len) {
      core.sceneView = { buffer, ptr, len, view: new Int32Array(buffer, ptr, len) };
    }
    if (core.countsBuffer.length < numKinds) {
      core.countsBuffer = new Uint32Array(numKinds);
      core.countsView = null;
    }
    for (let k = 0; k < numKinds; k++) {
      core.countsBuffer[k] = core.exports.maloria_scene_count_for_kind(k);
    }
    if (!core.countsView || core.countsView.length !== numKinds) {
      core.countsView = core.countsBuffer.subarray(0, numKinds);
    }
    return {
      indices: core.sceneView.view,
      counts: core.countsView,
      total,
      activeIndex: core.exports.maloria_scene_active_index(),
    };
  } catch {
    return broken();
  }
}

/** Estrutura compatível com o ParticlePool do engine-core.ts. */
export interface WasmParticlePool {
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  life: Float32Array;
  maxLife: Float32Array;
  size: Float32Array;
  kind: Uint8Array;
  color: Uint32Array;
}

/**
 * ParticlePool.update no Rust (gravidade spark/burst, sway, bounds,
 * swap-remove). Atualiza os arrays do pool in-place; devolve novo count e
 * quantas morreram. Copia SoA p/ dentro/fora (512 partículas = ~16KB).
 */
export function wasmParticlesUpdate(
  pool: WasmParticlePool,
  count: number,
  dt: number,
  time: number,
  bounds?: { x0: number; y0: number; x1: number; y1: number },
): { count: number; died: number } | null {
  if (!core) return null;
  const capacity = pool.x.length;
  if (count < 0 || count > capacity) return null;
  try {
    const fields = [
      ["part-x", pool.x], ["part-y", pool.y], ["part-vx", pool.vx],
      ["part-vy", pool.vy], ["part-life", pool.life],
      ["part-maxlife", pool.maxLife], ["part-size", pool.size],
    ] as const;
    const ptrs: number[] = [];
    for (const [name, array] of fields) {
      const slot = core.slot(name);
      if (slot.ensure(core, Math.max(capacity, 1) * 4, 4) === 0) return null;
      slot.view<Float32Array>(core, Float32Array, count).set(array.subarray(0, count));
      ptrs.push(slot.ptr);
    }
    const kindSlot = core.slot("part-kind");
    const colorSlot = core.slot("part-color");
    if (kindSlot.ensure(core, Math.max(capacity, 1), 1) === 0) return null;
    if (colorSlot.ensure(core, Math.max(capacity, 1) * 4, 4) === 0) return null;
    kindSlot.view<Uint8Array>(core, Uint8Array, count).set(pool.kind.subarray(0, count));
    colorSlot.view<Uint32Array>(core, Uint32Array, count).set(pool.color.subarray(0, count));

    const next = core.exports.maloria_particles_update(
      ptrs[0]!, ptrs[1]!, ptrs[2]!, ptrs[3]!, ptrs[4]!, ptrs[5]!, ptrs[6]!,
      kindSlot.ptr, colorSlot.ptr, count, capacity, dt, time,
      bounds ? 1 : 0,
      bounds?.x0 ?? 0, bounds?.y0 ?? 0, bounds?.x1 ?? 0, bounds?.y1 ?? 0,
    );
    if (next < 0 || next > count) return null;
    for (const [name, array] of fields) {
      array.set(core.slot(name).view<Float32Array>(core, Float32Array, next));
    }
    pool.kind.set(kindSlot.view<Uint8Array>(core, Uint8Array, next));
    pool.color.set(colorSlot.view<Uint32Array>(core, Uint32Array, next));
    return { count: next, died: count - next };
  } catch {
    return broken();
  }
}

/**
 * Movimento de agentes em lote rumo ao waypoint: atualiza x/y in-place,
 * marca arrived[i] (1 = encaixou no alvo neste tick) e devolve quantos
 * chegaram. null = indisponível/inválido (fallback TS).
 */
export function wasmAgentsStep(
  x: Float32Array,
  y: Float32Array,
  tx: Float32Array,
  ty: Float32Array,
  speed: Float32Array,
  count: number,
  dt: number,
  arriveRadius: number,
  arrived: Uint8Array,
): number | null {
  if (!core) return null;
  if (count < 0 || x.length < count || y.length < count || tx.length < count
    || ty.length < count || speed.length < count || arrived.length < count) return null;
  try {
    const inputs = [
      ["agent-x", x], ["agent-y", y], ["agent-tx", tx],
      ["agent-ty", ty], ["agent-speed", speed],
    ] as const;
    const ptrs: number[] = [];
    for (const [name, array] of inputs) {
      const slot = core.slot(name);
      if (slot.ensure(core, Math.max(count, 1) * 4, 4) === 0) return null;
      slot.view<Float32Array>(core, Float32Array, count).set(array.subarray(0, count));
      ptrs.push(slot.ptr);
    }
    const arrivedSlot = core.slot("agent-arrived");
    if (arrivedSlot.ensure(core, Math.max(count, 1), 1) === 0) return null;
    const arrivedCount = core.exports.maloria_agents_step(
      ptrs[0]!, ptrs[1]!, ptrs[2]!, ptrs[3]!, ptrs[4]!,
      count, dt, arriveRadius, arrivedSlot.ptr,
    );
    if (arrivedCount < 0) return null;
    x.set(core.slot("agent-x").view<Float32Array>(core, Float32Array, count));
    y.set(core.slot("agent-y").view<Float32Array>(core, Float32Array, count));
    arrived.set(arrivedSlot.view<Uint8Array>(core, Uint8Array, count));
    return arrivedCount;
  } catch {
    return broken();
  }
}


/** Batch numérico ABI v2. Retorna cópia pequena ou null para fallback TS. */
export function wasmNumericBatch(op: number, input: ArrayLike<number>, outLen: number): Float64Array | null {
  if (!core || outLen <= 0) return null;
  try {
    const inSlot = core.slot(`numeric-${op}-in`);
    const outSlot = core.slot(`numeric-${op}-out`);
    if (inSlot.ensure(core, Math.max(input.length, 1) * 8, 8) === 0) return null;
    if (outSlot.ensure(core, outLen * 8, 8) === 0) return null;
    inSlot.view<Float64Array>(core, Float64Array, input.length).set(input as ArrayLike<number>);
    const rc = core.exports.maloria_numeric_batch(op, inSlot.ptr, input.length, outSlot.ptr, outLen);
    if (rc !== outLen) return null;
    return Float64Array.from(outSlot.view<Float64Array>(core, Float64Array, outLen));
  } catch {
    return broken();
  }
}

export function wasmWeatherRiver(
  seed: string, startDay: number, season: number, crisis: number,
  day: number, seasonDays: number, weatherCode: number, dryDays: number,
  totalDays: number,
): Float64Array | null {
  if (!core) return null;
  try {
    const seedSlot = core.slot("weather-seed");
    const outSlot = core.slot("weather-out");
    if (seedSlot.ensure(core, Math.max(seed.length, 1) * 2, 2) === 0) return null;
    if (outSlot.ensure(core, 48, 8) === 0) return null;
    const units = seedSlot.view<Uint16Array>(core, Uint16Array, seed.length);
    for (let i = 0; i < seed.length; i++) units[i] = seed.charCodeAt(i);
    const rc = core.exports.maloria_weather_river(
      seedSlot.ptr, seed.length, BigInt(Math.trunc(startDay)), BigInt(Math.trunc(season)),
      crisis, day, seasonDays, weatherCode, dryDays, BigInt(Math.trunc(totalDays)), outSlot.ptr,
    );
    if (rc !== 6) return null;
    return Float64Array.from(outSlot.view<Float64Array>(core, Float64Array, 6));
  } catch {
    return broken();
  }
}

export function wasmFogAlphaBatch(
  points: ArrayLike<number>, sources: ArrayLike<number>,
): Float64Array | null {
  if (!core || points.length % 2 !== 0 || sources.length % 3 !== 0) return null;
  try {
    const pointCount = points.length / 2;
    const sourceCount = sources.length / 3;
    const pSlot = core.slot("fog-points");
    const sSlot = core.slot("fog-sources");
    const oSlot = core.slot("fog-out");
    if (pSlot.ensure(core, Math.max(points.length, 1) * 8, 8) === 0) return null;
    if (sSlot.ensure(core, Math.max(sources.length, 1) * 8, 8) === 0) return null;
    if (oSlot.ensure(core, Math.max(pointCount, 1) * 8, 8) === 0) return null;
    pSlot.view<Float64Array>(core, Float64Array, points.length).set(points as ArrayLike<number>);
    sSlot.view<Float64Array>(core, Float64Array, sources.length).set(sources as ArrayLike<number>);
    const rc = core.exports.maloria_fog_alpha_batch(
      pSlot.ptr, pointCount, sSlot.ptr, sourceCount, oSlot.ptr,
    );
    if (rc !== pointCount) return null;
    return Float64Array.from(oSlot.view<Float64Array>(core, Float64Array, pointCount));
  } catch {
    return broken();
  }
}

export function wasmFrontierTension(
  claims: ArrayLike<number>, a: number, b: number,
): number | null {
  if (!core || claims.length % 3 !== 0) return null;
  try {
    const slot = core.slot("geo-claims");
    if (slot.ensure(core, Math.max(claims.length, 1) * 8, 8) === 0) return null;
    slot.view<Float64Array>(core, Float64Array, claims.length).set(claims as ArrayLike<number>);
    const rc = core.exports.maloria_frontier_tension(slot.ptr, claims.length / 3, a >>> 0, b >>> 0);
    return rc < 0n ? null : Number(rc);
  } catch {
    return broken();
  }
}


// ---- reescrita Rust+PixiJS: chamada de jogo JSON in/out ----
// op: 1=new 2=tick 3=action 4=ui 5=save 6=load. Null = indisponível.
export async function wasmGameCall(op: number, input: unknown): Promise<any | null> {
  if (!core) await initWasmCore();
  if (!core || typeof core.exports.maloria_game_call !== "function") return null;
  try {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const inBytes = enc.encode(JSON.stringify(input ?? {}));
    const inSlot = core.slot("game-in");
    const outSlot = core.slot("game-out");
    if (inSlot.ensure(core, Math.max(inBytes.length, 1), 1) === 0) return null;
    inSlot.view<Uint8Array>(core, Uint8Array, inBytes.length).set(inBytes);
    let cap = Math.max(inBytes.length * 2, 65536);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (outSlot.ensure(core, cap, 1) === 0) return null;
      const rc = core.exports.maloria_game_call(op, inSlot.ptr, inBytes.length, outSlot.ptr, cap);
      if (rc >= 0) {
        const bytes = outSlot.view<Uint8Array>(core, Uint8Array, rc).slice();
        return JSON.parse(dec.decode(bytes));
      }
      if (rc === -1) return null;
      cap = -rc;
    }
    return null;
  } catch {
    return broken();
  }
}
