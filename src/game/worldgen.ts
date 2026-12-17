// Mundo procedural quase infinito por chunk (puro, determinístico, testável).
//
// Regras centrais:
// - Sem estado global e sem teto prático de coordenadas: chunk é função pura
//   de (seed, cx, cy) — mesma seed + mesmo chunk = mesmo resultado, em
//   qualquer ordem de geração, com coordenadas negativas ou enormes.
// - Elevação/umidade/temperatura/rio vêm de ruído de valor global contínuo
//   (fbm sobre coordenadas de mundo), nunca de sorteio por chunk: não há
//   emenda na borda entre chunks vizinhos, e o rio é uma linha de crista
//   (ridge) desse mesmo ruído, contínua ao atravessar chunks.
// - Custo é só do que foi pedido: generateChunk gera 1 chunk; anel/vizinhança
//   geram só os chunks do raio pedido, sob demanda. Quem quiser reuso usa
//   ChunkCache (LRU com teto de entradas e bytes, via ByteLru).
//
// Coordenadas: cx/cy são coordenadas de chunk (inteiros, qualquer sinal);
// x/y de biomeAt/climateAt/noise2/riverAt são coordenadas de mundo, no mesmo
// espaço de chunkOf (chunk-world): o centro do chunk (cx, cy) fica em
// ((cx + 0.5) * CHUNK_SIZE, (cy + 0.5) * CHUNK_SIZE).

import { ByteLru, WORLD_CHUNK, chunkKey } from "./chunk-world";
import {
  WORLDGEN_FIELD, WORLDGEN_STRIDE, settlementNameFromRow,
  wasmReady, wasmWorldgenBatch,
} from "./wasm-core";

export { chunkKey };
export const CHUNK_SIZE = WORLD_CHUNK;

// Seed textual é a forma principal; número é aceito como hash já calculado
// (retorno de seedHash), para não re-hashear a string a cada amostra.
export type WorldSeed = string | number;

export type Biome =
  | "planicie" | "floresta" | "pantano" | "deserto"
  | "tundra" | "montanha" | "costa" | "oceano";
export const BIOMES: readonly Biome[] = [
  "planicie", "floresta", "pantano", "deserto",
  "tundra", "montanha", "costa", "oceano",
];

export interface ChunkResources {
  madeira: number;
  pedra: number;
  minerio: number;
  comida: number;
}

// Recurso próprio de cada bioma (base 0..100; o chunk aplica variação
// determinística de ±30% e bônus de rio sobre esta tabela).
export const BIOME_RESOURCE_BASE: Record<Biome, ChunkResources> = {
  planicie: { madeira: 25, pedra: 15, minerio: 5, comida: 70 },
  floresta: { madeira: 85, pedra: 10, minerio: 5, comida: 45 },
  pantano: { madeira: 40, pedra: 5, minerio: 3, comida: 55 },
  deserto: { madeira: 2, pedra: 35, minerio: 40, comida: 5 },
  tundra: { madeira: 20, pedra: 40, minerio: 25, comida: 15 },
  montanha: { madeira: 10, pedra: 90, minerio: 75, comida: 5 },
  costa: { madeira: 20, pedra: 15, minerio: 5, comida: 65 },
  oceano: { madeira: 0, pedra: 0, minerio: 0, comida: 35 },
};

export type SettlementType = "reino" | "vila" | "acampamento";
export interface Settlement {
  type: SettlementType;
  name: string;
  population: number;
}

export interface Climate {
  elev: number;     // 0..1 (SEA_LEVEL = nível do mar)
  moisture: number; // 0..1 (seco -> encharcado)
  temp: number;     // 0..1 (gelado -> quente)
}

export interface GeneratedChunk {
  cx: number;
  cy: number;
  key: string;
  biome: Biome;
  elev: number;
  moisture: number;
  temp: number;
  river: boolean;
  resources: ChunkResources;
  settlement: Settlement | null;
}

export interface GenerateOptions {
  // Distância mínima (em chunks, euclidiana a partir do chunk 0,0) para
  // nascer assentamento — protege a área inicial do jogador.
  minSettlementDist?: number;
  // Chance base por chunk elegível (0..1). Padrão raro: ~2% dos chunks
  // de terra firme viram assentamento.
  settlementChance?: number;
}
export const DEFAULT_MIN_SETTLEMENT_DIST = 8;
export const DEFAULT_SETTLEMENT_CHANCE = 0.02;

export const SEA_LEVEL = 0.39;
export const MOUNTAIN_LEVEL = 0.74;

// ---- Hash determinístico (seed textual + coordenadas enormes) ----

function mix32(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

// Mistura um inteiro seguro qualquer (negativo ou > 2^32) em 2 partes de
// 32 bits, para coordenadas enormes não colidirem com as pequenas.
function mixInt(h: number, v: number): number {
  const hi = Math.floor(v / 4294967296);
  const lo = v - hi * 4294967296;
  h ^= lo | 0;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h ^= hi | 0;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h;
}

// Hash da seed textual -> uint32 estável entre execuções/plataformas.
export function seedHash(seed: WorldSeed): number {
  if (typeof seed === "number") return seed >>> 0;
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return mix32(h ^ seed.length);
}

// Sorteio determinístico em [0, 1) por (seed, x, y, canal). x/y inteiros
// seguros quaisquer; canal separa usos (assentamento, nome, recurso...).
function hash01(hash: number, x: number, y: number, salt: number): number {
  let h = (hash ^ Math.imul(salt + 1, 0x9e3779b1)) | 0;
  h = mixInt(h, x);
  h = mixInt(h, y);
  return mix32(h) / 4294967296;
}

// ---- Ruído de valor global contínuo (fbm) ----

const SALT_ELEV = 11;
const SALT_MOISTURE = 23;
const SALT_TEMP = 37;
const SALT_RIVER = 53;
const SALT_SETTLEMENT = 71;
const SALT_SETTLEMENT_TYPE = 73;
const SALT_NAME = 83;
const SALT_POPULATION = 89;
const SALT_RESOURCE = 97;

// Frequências por unidade de mundo: feições de vários chunks de largura.
const FREQ_ELEV = 1 / 1900;
const FREQ_MOISTURE = 1 / 1500;
const FREQ_TEMP = 1 / 2200;
const FREQ_RIVER = 1 / 3600;
const FREQ_NOISE2 = 1 / 1600;

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

// Ruído de valor em coordenadas de rede (lattice): interpola suavemente os
// hashes dos 4 cantos inteiros — contínuo em todo o plano, sem emenda.
function valueNoise(hash: number, x: number, y: number, salt: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = smooth(fx);
  const v = smooth(fy);
  const a = hash01(hash, ix, iy, salt);
  const b = hash01(hash, ix + 1, iy, salt);
  const c = hash01(hash, ix, iy + 1, salt);
  const d = hash01(hash, ix + 1, iy + 1, salt);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(
  hash: number, x: number, y: number, salt: number,
  baseFreq: number, octaves: number,
): number {
  let sum = 0;
  let amp = 1;
  let total = 0;
  let freq = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(hash, x * freq, y * freq, salt + o * 101);
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / total;
}

// fbm concentra valores perto de 0,5; o contraste abre a distribuição para
// oceano/montanha/deserto/tundra aparecerem com frequência útil.
const shape = (v: number, contrast: number) =>
  clamp01(0.5 + (v - 0.5) * contrast);

function assertFinite(x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y))
    throw new RangeError(`coordenadas de mundo devem ser finitas: ${x},${y}`);
}

function assertChunkCoord(cx: number, cy: number): void {
  if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy))
    throw new RangeError(`coordenadas de chunk devem ser inteiros seguros: ${cx},${cy}`);
}

// Ruído contínuo em [0, 1] sobre coordenadas de mundo (1 oitava; canal
// opcional separa campos independentes com a mesma seed).
export function noise2(seed: WorldSeed, x: number, y: number, salt = 0): number {
  assertFinite(x, y);
  return valueNoise(seedHash(seed), x * FREQ_NOISE2, y * FREQ_NOISE2, salt);
}

// Clima global contínuo num ponto do mundo. Sem efeito de latitude: longe
// da origem os biomas continuam variando, em qualquer direção, para sempre.
export function climateAt(seed: WorldSeed, x: number, y: number): Climate {
  assertFinite(x, y);
  const hash = seedHash(seed);
  return {
    elev: shape(fbm(hash, x, y, SALT_ELEV, FREQ_ELEV, 4), 1.45),
    moisture: shape(fbm(hash, x, y, SALT_MOISTURE, FREQ_MOISTURE, 3), 1.5),
    temp: shape(fbm(hash, x, y, SALT_TEMP, FREQ_TEMP, 3), 1.5),
  };
}

export function biomeFromClimate({ elev, moisture, temp }: Climate): Biome {
  if (elev < SEA_LEVEL) return "oceano";
  if (elev < SEA_LEVEL + 0.03) return "costa";
  if (elev >= MOUNTAIN_LEVEL) return "montanha";
  if (temp < 0.32) return "tundra";
  if (moisture >= 0.66 && elev < 0.54) return "pantano";
  if (temp >= 0.64 && moisture < 0.4) return "deserto";
  if (moisture >= 0.57) return "floresta";
  return "planicie";
}

export function biomeAt(seed: WorldSeed, x: number, y: number): Biome {
  return biomeFromClimate(climateAt(seed, x, y));
}

// Rio = crista do ruído: onde o fbm cruza 0,5 forma uma linha contínua
// (1 - |2v - 1| perto de 1). A linha atravessa chunks sem emenda porque o
// campo é global; o chunk só pergunta se a linha passa por ele.
const RIVER_RIDGE = 0.993;
export function riverAt(seed: WorldSeed, x: number, y: number): boolean {
  assertFinite(x, y);
  const v = fbm(seedHash(seed), x, y, SALT_RIVER, FREQ_RIVER, 3);
  return 1 - Math.abs(2 * v - 1) > RIVER_RIDGE;
}

// ---- Assentamentos determinísticos e raros ----

const NAME_START = [
  "Al", "Bran", "Cor", "Dun", "El", "Fer", "Gal", "Har", "Il", "Kel",
  "Lor", "Mar", "Nor", "Ost", "Pel", "Rav", "Sel", "Tor", "Ver", "Wil",
  "Yar", "Zel", "Bel", "Cas", "Dor", "Est", "Fal", "Gra", "Hel", "Ita",
];
const NAME_MID = ["a", "e", "i", "o", "an", "ar", "en", "er", "ia", "il", "on", "or", "ur", "al", "am"];
const NAME_END = [
  "burgo", "campo", "fonte", "porto", "serra", "vale", "ford", "gard",
  "helm", "mar", "mont", "ria", "stad", "terra", "vik", "lândia",
];

function settlementName(hash: number, cx: number, cy: number): string {
  const pick = (list: readonly string[], salt: number) =>
    list[Math.floor(hash01(hash, cx, cy, salt) * list.length)] ?? list[0]!;
  return pick(NAME_START, SALT_NAME) + pick(NAME_MID, SALT_NAME + 1) + pick(NAME_END, SALT_NAME + 2);
}

function rollSettlement(
  hash: number, cx: number, cy: number, biome: Biome, opts: GenerateOptions,
): Settlement | null {
  const minDist = opts.minSettlementDist ?? DEFAULT_MIN_SETTLEMENT_DIST;
  const chance = opts.settlementChance ?? DEFAULT_SETTLEMENT_CHANCE;
  if (!Number.isFinite(minDist) || minDist < 0)
    throw new RangeError(`minSettlementDist inválido: ${minDist}`);
  if (!Number.isFinite(chance) || chance < 0 || chance > 1)
    throw new RangeError(`settlementChance inválido: ${chance}`);
  if (biome === "oceano" || biome === "montanha") return null;
  if (Math.hypot(cx, cy) < minDist) return null;
  if (hash01(hash, cx, cy, SALT_SETTLEMENT) >= chance) return null;

  // Reino/vila só em terra boa; pantano/deserto/tundra só sustentam
  // acampamento. Reino é o mais raro dos três.
  const richLand = biome === "planicie" || biome === "floresta" || biome === "costa";
  const typeRoll = hash01(hash, cx, cy, SALT_SETTLEMENT_TYPE);
  const type: SettlementType =
    richLand && typeRoll < 0.15 ? "reino"
    : richLand && typeRoll < 0.5 ? "vila"
    : "acampamento";
  const popRoll = hash01(hash, cx, cy, SALT_POPULATION);
  const population =
    type === "reino" ? Math.round(800 + popRoll * 2200)
    : type === "vila" ? Math.round(120 + popRoll * 480)
    : Math.round(12 + popRoll * 48);
  return { type, name: settlementName(hash, cx, cy), population };
}

// ---- Geração de chunk ----

function chunkResources(
  hash: number, cx: number, cy: number, biome: Biome, river: boolean,
): ChunkResources {
  const base = BIOME_RESOURCE_BASE[biome];
  const jitter = (value: number, index: number) =>
    Math.min(100, Math.round(value * (0.7 + 0.6 * hash01(hash, cx, cy, SALT_RESOURCE + index))));
  const resources: ChunkResources = {
    madeira: jitter(base.madeira, 0),
    pedra: jitter(base.pedra, 1),
    minerio: jitter(base.minerio, 2),
    comida: jitter(base.comida, 3),
  };
  if (river) { // rio irriga: comida e madeira sobem no chunk atravessado
    resources.comida = Math.min(100, resources.comida + 15);
    resources.madeira = Math.min(100, resources.madeira + 10);
  }
  return resources;
}

// Núcleo Rust/WASM quando pronto (mesma matemática, port fiel testado
// contra este TS); sem WASM, o TS abaixo é o fallback idêntico.
function chunkFromWasmRow(
  cx: number, cy: number, row: Float64Array, offset: number,
): GeneratedChunk {
  const f = WORLDGEN_FIELD;
  const typeIdx = row[offset + f.settlementType]!;
  return {
    cx, cy, key: chunkKey(cx, cy),
    biome: BIOMES[row[offset + f.biome]!] ?? "planicie",
    elev: row[offset + f.elev]!,
    moisture: row[offset + f.moisture]!,
    temp: row[offset + f.temp]!,
    river: row[offset + f.river]! > 0,
    resources: {
      madeira: row[offset + f.madeira]!,
      pedra: row[offset + f.pedra]!,
      minerio: row[offset + f.minerio]!,
      comida: row[offset + f.comida]!,
    },
    settlement: typeIdx < 0 ? null : {
      type: (["reino", "vila", "acampamento"] as const)[typeIdx] ?? "acampamento",
      name: settlementNameFromRow(row, offset) ?? "Sem nome",
      population: row[offset + f.population]!,
    },
  };
}

function generateChunksWasm(
  seed: WorldSeed, coords: { cx: number; cy: number }[], opts: GenerateOptions,
): GeneratedChunk[] | null {
  if (!wasmReady() || coords.length === 0) return null;
  // valida opções igual ao TS (RangeError), antes de ir ao WASM
  const minDist = opts.minSettlementDist ?? DEFAULT_MIN_SETTLEMENT_DIST;
  const chance = opts.settlementChance ?? DEFAULT_SETTLEMENT_CHANCE;
  if (!Number.isFinite(minDist) || minDist < 0)
    throw new RangeError(`minSettlementDist inválido: ${minDist}`);
  if (!Number.isFinite(chance) || chance < 0 || chance > 1)
    throw new RangeError(`settlementChance inválido: ${chance}`);
  const flat = new Float64Array(coords.length * 2);
  coords.forEach((c, i) => { flat[i * 2] = c.cx; flat[i * 2 + 1] = c.cy; });
  const rows = wasmWorldgenBatch(seedHash(seed), flat, opts);
  if (!rows) return null;
  return coords.map((c, i) => chunkFromWasmRow(c.cx, c.cy, rows, i * WORLDGEN_STRIDE));
}

export function generateChunk(
  seed: WorldSeed, cx: number, cy: number, opts: GenerateOptions = {},
): GeneratedChunk {
  assertChunkCoord(cx, cy);
  const viaWasm = generateChunksWasm(seed, [{ cx, cy }], opts);
  if (viaWasm) return viaWasm[0]!;
  return generateChunkTs(seed, cx, cy, opts);
}

function generateChunkTs(
  seed: WorldSeed, cx: number, cy: number, opts: GenerateOptions = {},
): GeneratedChunk {
  assertChunkCoord(cx, cy);
  const hash = seedHash(seed);
  const centerX = (cx + 0.5) * CHUNK_SIZE;
  const centerY = (cy + 0.5) * CHUNK_SIZE;
  const climate = climateAt(hash, centerX, centerY);
  const biome = biomeFromClimate(climate);

  // Rio: amostra 5x5 dentro do chunk para a linha não "pular" o chunk ao
  // passar perto da borda. Oceano/montanha não têm rio (foz/pico).
  let river = false;
  if (biome !== "oceano" && biome !== "montanha") {
    const step = CHUNK_SIZE / 5;
    outer: for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (riverAt(hash, centerX + dx * step, centerY + dy * step)) {
          river = true;
          break outer;
        }
      }
    }
  }

  return {
    cx,
    cy,
    key: chunkKey(cx, cy),
    biome,
    elev: climate.elev,
    moisture: climate.moisture,
    temp: climate.temp,
    river,
    resources: chunkResources(hash, cx, cy, biome, river),
    settlement: rollSettlement(hash, cx, cy, biome, opts),
  };
}

// Inverso de chunkKey ("cx,cy" -> {cx, cy}); null se a chave é inválida.
export function parseChunkKey(key: string): { cx: number; cy: number } | null {
  const match = /^(-?\d+),(-?\d+)$/.exec(key);
  if (!match) return null;
  const cx = Number(match[1]);
  const cy = Number(match[2]);
  if (!Number.isSafeInteger(cx) || !Number.isSafeInteger(cy)) return null;
  return { cx, cy };
}

// ---- Anel / vizinhança sob demanda ----

function assertRadius(radius: number): void {
  if (!Number.isSafeInteger(radius) || radius < 0)
    throw new RangeError(`raio deve ser inteiro >= 0: ${radius}`);
}

// Coordenadas do anel quadrado (distância de Chebyshev == radius), em ordem
// determinística linha a linha. radius 0 = só o chunk central.
function* ringCoords(cx: number, cy: number, radius: number) {
  if (radius === 0) {
    yield { cx, cy };
    return;
  }
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++)
      if (Math.max(Math.abs(dx), Math.abs(dy)) === radius)
        yield { cx: cx + dx, cy: cy + dy };
}

function* aroundCoords(cx: number, cy: number, radius: number) {
  for (let dy = -radius; dy <= radius; dy++)
    for (let dx = -radius; dx <= radius; dx++)
      yield { cx: cx + dx, cy: cy + dy };
}

// Gera só o anel ao redor do chunk central (8 * radius chunks) — nada além
// do pedido é gerado. Para carregar em volta do jogador conforme ele anda:
// peça o anel novo a cada chunk atravessado.
export function generateChunkRing(
  seed: WorldSeed, cx: number, cy: number, radius: number,
  opts: GenerateOptions = {},
): GeneratedChunk[] {
  assertChunkCoord(cx, cy);
  assertRadius(radius);
  const coords = [...ringCoords(cx, cy, radius)];
  return generateChunksWasm(seed, coords, opts)
    ?? coords.map((c) => generateChunkTs(seed, c.cx, c.cy, opts));
}

// Gera a vizinhança quadrada cheia ((2*radius+1)^2 chunks) ao redor do
// chunk central, sob demanda.
export function generateChunksAround(
  seed: WorldSeed, cx: number, cy: number, radius: number,
  opts: GenerateOptions = {},
): GeneratedChunk[] {
  assertChunkCoord(cx, cy);
  assertRadius(radius);
  const coords = [...aroundCoords(cx, cy, radius)];
  return generateChunksWasm(seed, coords, opts)
    ?? coords.map((c) => generateChunkTs(seed, c.cx, c.cy, opts));
}

// ---- Cache LRU de chunks gerados (teto de entradas e bytes) ----

export interface ChunkCacheOptions extends GenerateOptions {
  maxEntries?: number; // padrão 512
  maxBytes?: number;   // padrão maxEntries * estimativa por chunk
}

const CHUNK_EST_BYTES = 256;

// Cache por seed+opções fixas (opções diferentes = outro cache, sem chave
// poluída). Explorar para sempre não cresce a memória: passou do teto, o
// chunk menos usado recentemente sai e é regerado igual se voltar.
export class ChunkCache {
  private lru: ByteLru<GeneratedChunk>;
  private opts: GenerateOptions;

  constructor(private seed: WorldSeed, opts: ChunkCacheOptions = {}) {
    const maxEntries = opts.maxEntries ?? 512;
    const maxBytes = opts.maxBytes ?? maxEntries * CHUNK_EST_BYTES;
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1)
      throw new RangeError(`maxEntries inválido: ${maxEntries}`);
    if (!Number.isFinite(maxBytes) || maxBytes < CHUNK_EST_BYTES)
      throw new RangeError(`maxBytes inválido: ${maxBytes}`);
    this.lru = new ByteLru<GeneratedChunk>(maxEntries, maxBytes);
    this.opts = {
      minSettlementDist: opts.minSettlementDist,
      settlementChance: opts.settlementChance,
    };
  }

  get(cx: number, cy: number): GeneratedChunk {
    assertChunkCoord(cx, cy);
    const key = chunkKey(cx, cy);
    const hit = this.lru.get(key);
    if (hit) return hit;
    const chunk = generateChunk(this.seed, cx, cy, this.opts);
    this.lru.set(key, chunk, CHUNK_EST_BYTES);
    return chunk;
  }

  ring(cx: number, cy: number, radius: number): GeneratedChunk[] {
    assertChunkCoord(cx, cy);
    assertRadius(radius);
    return [...ringCoords(cx, cy, radius)].map((c) => this.get(c.cx, c.cy));
  }

  around(cx: number, cy: number, radius: number): GeneratedChunk[] {
    assertChunkCoord(cx, cy);
    assertRadius(radius);
    return [...aroundCoords(cx, cy, radius)].map((c) => this.get(c.cx, c.cy));
  }

  get size(): number { return this.lru.size; }
  get bytes(): number { return this.lru.bytes; }
  clear(): void { this.lru.clear(); }
}
