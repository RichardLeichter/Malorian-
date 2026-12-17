// Clima/bioma/rio da apresentação — fórmulas idênticas às do Rust
// (rust/src/worldgen.rs), para o mapa mostrar exatamente o que o núcleo
// gera. Mesma ordem de operações dos dois lados: só +, -, *, /, floor,
// abs e sqrt (IEEE), sem transcendentais, para bater bit a bit.
//
// Garantias da geração (qualquer seed):
// - Capital na origem sobre platô continental fértil: raio
//   CAPITAL_PLATEAU_RADIUS sempre terra firme planicie/floresta (sem
//   oceano/costa/montanha/tundra/deserto/pantano), com transição suave
//   (smoothstep) até CAPITAL_TRANSITION_RADIUS, onde o clima procedural
//   cru volta a mandar e os biomas variam para sempre.
// - Água perto, não na vila: rio garantido a leste, centro em
//   HOME_RIVER_X ± HOME_RIVER_MEANDER (margem oeste sempre >= 304, longe
//   das casas/campos iniciais, que ficam a x <= 204), contínuo em todo y.
// - Rio natural (crista de ruído) nunca dentro do platô: só o rio leste
//   passa perto da capital; na transição o limiar da crista afina até o
//   normal, então rios naturais nascem fora do entorno jogável.
export type WorldSeed = string | number;
export type Biome = "planicie"|"floresta"|"pantano"|"deserto"|"tundra"|"montanha"|"costa"|"oceano";
export interface Climate { elev:number; moisture:number; temp:number }
export const SEA_LEVEL = 0.39;
export const MOUNTAIN_LEVEL = 0.74;
export const CHUNK_SIZE = 320;
// Platô da capital: núcleo garantido + anel de transição (unidades).
export const CAPITAL_PLATEAU_RADIUS = 1100;
export const CAPITAL_TRANSITION_RADIUS = 2600;
// Rio garantido a leste da capital: centro base, meandro máximo e
// meia-largura. Centro em [325, 435]; margem oeste em [304, 414].
export const HOME_RIVER_X = 380;
export const HOME_RIVER_MEANDER = 55;
export const HOME_RIVER_HALF_WIDTH = 21;
// Assentamento de chunk exige esta fração de amostras de terra firme
// (grade 5x5) dentro do chunk, além de centro sem oceano/montanha/rio.
export const SETTLEMENT_MIN_LAND_FRACTION = 0.6;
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
const SALT_HOME_RIVER = 59;

// Frequências por unidade de mundo: feições de vários chunks de largura.
const FREQ_ELEV = 1 / 1900;
const FREQ_MOISTURE = 1 / 1500;
const FREQ_TEMP = 1 / 2200;
const FREQ_RIVER = 1 / 3600;
const FREQ_HOME_RIVER = 1 / 900;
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

// Peso do platô da capital: 1 dentro do núcleo, 0 fora da transição,
// smoothstep no anel entre os dois raios. Comparações em dist² evitam
// sqrt no caminho quente (núcleo e mundo distante).
function plateauWeight(x: number, y: number): number {
  const d2 = x * x + y * y;
  if (d2 <= CAPITAL_PLATEAU_RADIUS * CAPITAL_PLATEAU_RADIUS) return 1;
  if (d2 >= CAPITAL_TRANSITION_RADIUS * CAPITAL_TRANSITION_RADIUS) return 0;
  const t = (Math.sqrt(d2) - CAPITAL_PLATEAU_RADIUS)
    / (CAPITAL_TRANSITION_RADIUS - CAPITAL_PLATEAU_RADIUS);
  return 1 - smooth(t);
}

// Mistura o clima cru em direção ao alvo fértil do platô. O alvo mantém
// uma fração da variação crua (não é chapado), mas com amplitude pequena
// o bastante para o núcleo ser sempre planicie/floresta:
// elev em [0.46, 0.58], moisture em [0.51, 0.61], temp em [0.44, 0.60].
function applyPlateau(raw: Climate, w: number): Climate {
  if (w === 0) return raw;
  const elev = raw.elev + (0.52 + (raw.elev - 0.5) * 0.12 - raw.elev) * w;
  const moisture = raw.moisture
    + (0.56 + (raw.moisture - 0.5) * 0.1 - raw.moisture) * w;
  const temp = raw.temp + (0.52 + (raw.temp - 0.5) * 0.16 - raw.temp) * w;
  return { elev, moisture, temp };
}

// Clima global contínuo num ponto do mundo. Sem efeito de latitude: longe
// da origem os biomas continuam variando, em qualquer direção, para sempre.
// Perto da origem o platô (acima) garante terra firme fértil.
export function climateAt(seed: WorldSeed, x: number, y: number): Climate {
  assertFinite(x, y);
  const hash = seedHash(seed);
  const raw: Climate = {
    elev: shape(fbm(hash, x, y, SALT_ELEV, FREQ_ELEV, 4), 1.45),
    moisture: shape(fbm(hash, x, y, SALT_MOISTURE, FREQ_MOISTURE, 3), 1.5),
    temp: shape(fbm(hash, x, y, SALT_TEMP, FREQ_TEMP, 3), 1.5),
  };
  return applyPlateau(raw, plateauWeight(x, y));
}

// Só a elevação (com platô), para amostras de terra firme sem pagar o
// clima inteiro. Mesma conta do campo elev de climateAt.
function elevAt(hash: number, x: number, y: number): number {
  const raw = shape(fbm(hash, x, y, SALT_ELEV, FREQ_ELEV, 4), 1.45);
  const w = plateauWeight(x, y);
  if (w === 0) return raw;
  return raw + (0.52 + (raw - 0.5) * 0.12 - raw) * w;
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

// Centro do rio garantido a leste na altura y: meandro contínuo de fbm
// (canal próprio), sempre em HOME_RIVER_X ± HOME_RIVER_MEANDER.
export function homeRiverCenterX(seed: WorldSeed, y: number): number {
  assertFinite(0, y);
  const v = fbm(seedHash(seed), y, 12345, SALT_HOME_RIVER, FREQ_HOME_RIVER, 3);
  return HOME_RIVER_X + (v - 0.5) * 2 * HOME_RIVER_MEANDER;
}

function homeRiverAtHash(hash: number, x: number, y: number): boolean {
  // Faixa possível do canal: fora dela nem calcula o meandro.
  if (x < HOME_RIVER_X - HOME_RIVER_MEANDER - HOME_RIVER_HALF_WIDTH
    || x > HOME_RIVER_X + HOME_RIVER_MEANDER + HOME_RIVER_HALF_WIDTH)
    return false;
  const v = fbm(hash, y, 12345, SALT_HOME_RIVER, FREQ_HOME_RIVER, 3);
  const center = HOME_RIVER_X + (v - 0.5) * 2 * HOME_RIVER_MEANDER;
  return Math.abs(x - center) <= HOME_RIVER_HALF_WIDTH;
}

export function homeRiverAt(seed: WorldSeed, x: number, y: number): boolean {
  assertFinite(x, y);
  return homeRiverAtHash(seedHash(seed), x, y);
}

// Rio = rio leste garantido OU crista do ruído natural: onde o fbm cruza
// 0,5 forma uma linha contínua (1 - |2v - 1| perto de 1). A linha
// atravessa chunks sem emenda porque o campo é global; o chunk só
// pergunta se a linha passa por ele. Dentro do platô da capital só o rio
// leste existe — o natural nunca atravessa centro/casas/campos/entorno;
// na transição o limiar sobe com o peso do platô (crista afina e some
// antes do núcleo) e fora dela vale o limiar normal.
const RIVER_RIDGE = 0.993;
function riverAtHash(hash: number, x: number, y: number): boolean {
  if (homeRiverAtHash(hash, x, y)) return true;
  const w = plateauWeight(x, y);
  if (w === 1) return false;
  const v = fbm(hash, x, y, SALT_RIVER, FREQ_RIVER, 3);
  return 1 - Math.abs(2 * v - 1) > RIVER_RIDGE + w * (1 - RIVER_RIDGE);
}

export function riverAt(seed: WorldSeed, x: number, y: number): boolean {
  assertFinite(x, y);
  return riverAtHash(seedHash(seed), x, y);
}

// Água de regra: oceano ou rio sobre terra (rio não corre em montanha;
// no oceano ele já é mar). Costa não é água nem terra firme.
export function isWaterAt(seed: WorldSeed, x: number, y: number): boolean {
  assertFinite(x, y);
  const hash = seedHash(seed);
  const elev = elevAt(hash, x, y);
  if (elev < SEA_LEVEL) return true;
  if (elev >= MOUNTAIN_LEVEL) return false;
  return riverAtHash(hash, x, y);
}

// Terra firme aproveitável: acima da costa, abaixo da montanha, sem rio.
export function isLandAt(seed: WorldSeed, x: number, y: number): boolean {
  assertFinite(x, y);
  const hash = seedHash(seed);
  const elev = elevAt(hash, x, y);
  if (elev < SEA_LEVEL + 0.03 || elev >= MOUNTAIN_LEVEL) return false;
  return !riverAtHash(hash, x, y);
}

// Qualidade do sítio para assentamento em [0, 1]: 0 em água/costa/
// montanha/rio; perto de 1 no clima fértil do platô (elev ~0,52,
// moisture ~0,56, temp ~0,52). Mesma fórmula no Rust.
export function settlementSiteScoreAt(
  seed: WorldSeed, x: number, y: number,
): number {
  assertFinite(x, y);
  const hash = seedHash(seed);
  const climate = climateAt(hash, x, y);
  if (climate.elev < SEA_LEVEL + 0.03 || climate.elev >= MOUNTAIN_LEVEL)
    return 0;
  if (riverAtHash(hash, x, y)) return 0;
  const elevScore = 1 - clamp01(Math.abs(climate.elev - 0.52) / 0.22);
  const moistureScore = 1 - clamp01(Math.abs(climate.moisture - 0.56) / 0.44);
  const tempScore = 1 - clamp01(Math.abs(climate.temp - 0.52) / 0.48);
  return clamp01(0.45 * elevScore + 0.35 * moistureScore + 0.2 * tempScore);
}

// Amostras de um chunk: grade 5x5 (passo 64) centrada no chunk — a mesma
// grade que o Rust usa para rio/assentamento em generate_chunk.
function chunkSamples(cx: number, cy: number): [number, number][] {
  const centerX = (cx + 0.5) * CHUNK_SIZE;
  const centerY = (cy + 0.5) * CHUNK_SIZE;
  const step = CHUNK_SIZE / 5;
  const points: [number, number][] = [];
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++)
      points.push([centerX + dx * step, centerY + dy * step]);
  return points;
}

// Fração das amostras do chunk que são terra firme (isLandAt), em [0, 1].
export function chunkLandFraction(
  seed: WorldSeed, cx: number, cy: number,
): number {
  assertFinite(cx, cy);
  const hash = seedHash(seed);
  let land = 0;
  for (const [x, y] of chunkSamples(cx, cy)) {
    const elev = elevAt(hash, x, y);
    if (elev >= SEA_LEVEL + 0.03 && elev < MOUNTAIN_LEVEL
      && !riverAtHash(hash, x, y))
      land++;
  }
  return land / 25;
}

// Score médio do sítio do chunk (média das 25 amostras), em [0, 1].
export function chunkSettlementSiteScore(
  seed: WorldSeed, cx: number, cy: number,
): number {
  assertFinite(cx, cy);
  const hash = seedHash(seed);
  let sum = 0;
  for (const [x, y] of chunkSamples(cx, cy))
    sum += settlementSiteScoreAt(hash, x, y);
  return sum / 25;
}
