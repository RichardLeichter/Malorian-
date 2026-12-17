// Clima/bioma/rio da apresentação — port fiel das fórmulas do Rust
// (worldgen), para o mapa mostrar exatamente o que o núcleo gera.
export type WorldSeed = string | number;
export type Biome = "planicie"|"floresta"|"pantano"|"deserto"|"tundra"|"montanha"|"costa"|"oceano";
export interface Climate { elev:number; moisture:number; temp:number }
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

