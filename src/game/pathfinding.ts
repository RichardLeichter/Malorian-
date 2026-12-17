// Caminho inteligente dos NPCs: grade de navegação + A*.
//
// O mundo é amostrado numa grade de células de 18 unidades. Cada célula sabe
// se é caminhável e quanto custa atravessar:
//   • estrada/praça/ponte do jogador: barato (o povo prefere andar por ali)
//   • trilha desgastada pelo uso: meio-termo, mais rápida que o mato
//   • lama de chuva e neve de inverno: fora de estrada fica lento
//   • campo: caro (ninguém corta pelo meio da plantação se der a volta)
//   • água (rio, lago, mar): proibido — salvo onde uma estrada vira ponte
//   • casa/obra e Casa Central: proibido (contorna, não atravessa parede)
//   • cerca: proibido, exceto onde uma estrada cruza (o portão)
//
// A grade vive em chunks de 18×18 células (324 unidades, alinhados aos
// chunks de desenho): mudar uma obra/estrada/campo recalcula só os chunks
// que aquela mudança toca, não o mundo inteiro. O A* roda com teto de nós,
// memória reaproveitada e cache por (origem, destino), então dezenas de
// NPCs pedindo caminho no mesmo segundo não travam o quadro.

import { CAPITAL, WORLD, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W, isWaterAt } from "./data";
// Grade ESPARSA por chunk: célula/chunk têm coordenada global que pode
// ser negativa ou enorme (chunk gerado fora do continente inicial).
// Chunk de navegação só existe quando uma rota/NPC pergunta por ele —
// explorar o infinito não aloca grade do infinito.
import { SpatialHash } from "./engine-core";
import { wasmFindPath, wasmReady } from "./wasm-core";
import type { GameState } from "./engine";

export interface PathPoint { x: number; y: number }

const CELL = 18;
// Dimensões conforme o tamanho do mundo ativo (Pequeno/Médio/Grande).
const cols = () => Math.ceil(WORLD_W / CELL);
const rows = () => Math.ceil(WORLD_H / CELL);
const BLOCKED = 0;

type Segment = [number, number, number, number];

interface NavChunkLocals {
  buildings: GameState["buildings"];
  fields: GameState["fields"];
  roadSegs: Segment[];
  fenceSegs: Segment[];
  pracas: { points: [number, number][] }[];
  trails: { x: number; y: number; wear: number }[];
}

interface SegmentIndex {
  segments: Segment[];
  buckets: Map<string, number[]>;
  seen: Int32Array;
  querySeq: number;
}

export interface NavGrid {
  // custo por chunk calculado (18×18 células; 0 = bloqueado)
  costChunks: Map<string, Float32Array>;
  signature: string;
  roadSignature: string;
  roadLines: [number, number][][]; // estradas do jogador (a ponte é onde cruzam água)
  chunkSignatures: Map<string, string>;
  chunkLocals: Map<string, NavChunkLocals>;
  roadIndex: SegmentIndex;
  fenceIndex: SegmentIndex;
  ground: number;
  centralR: number;
  rebuiltChunks: number; // quantos chunks a última atualização recalculou
  totalChunks: number; // chunks do continente inicial + locais fora dele
  // Preguiçoso como chunk de verdade: chunk longe nunca foi calculado
  // até um NPC/rota perguntar por ele. Abrir um mundo Grande não
  // calcula a navegação do continente inteiro — nem a do infinito.
  built: Set<string>;
  state: GameState;
}

export const NAV_CHUNK_CELLS = 18;
export const navChunkCols = () => Math.ceil(cols() / NAV_CHUNK_CELLS);
export const navChunkRows = () => Math.ceil(rows() / NAV_CHUNK_CELLS);
// Compatibilidade (Médio); código novo usa navChunkCols()/navChunkRows().
export const NAV_CHUNK_COLS = 9;
export const NAV_CHUNK_ROWS = 6;

const navChunkKey = (chunkX: number, chunkY: number) => `${chunkX},${chunkY}`;
// Célula global sem prender na borda: fora do continente, cx/cy seguem
// crescendo (ou negativos) e o chunk gerado responde pelo terreno.
export const worldToCell = (x: number, y: number) => ({
  cx: Math.floor((x + WORLD_OX) / CELL),
  cy: Math.floor((y + WORLD_OY) / CELL),
});
const cellCenter = (cx: number, cy: number): PathPoint => ({
  x: cx * CELL - WORLD_OX + CELL / 2,
  y: cy * CELL - WORLD_OY + CELL / 2,
});

function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

// Lama e neve: quanto o chão fora de estrada pesa hoje. Estrada, praça e
// ponte escapam; trilha desgastada sofre metade.
export function groundFactor(weather: string, season: number): number {
  let factor = 1;
  if (weather === "chuva") factor *= 1.55; // lama
  if (season === 3) factor *= 1.35; // neve acumulada
  if (weather === "geada") factor *= 1.12;
  return factor;
}
// Assinaturas por hash numérico (dois canais de 32 bits): a versão
// antiga montava textos gigantes com todas as obras/campos/trilhas a
// cada quadro só para descobrir se algo mudou — era custo puro de
// alocação. O hash lê os mesmos campos sem criar string nenhuma.
function mixHash(h: number, value: number): number {
  h ^= Math.round(value) | 0;
  h = Math.imul(h, 16777619);
  h ^= h >>> 13;
  return h | 0;
}
function hashText(h: number, text: string): number {
  for (let i = 0; i < text.length; i++) h = mixHash(h, text.charCodeAt(i));
  return h;
}
function worldHash(): [number, number] {
  let a = 2166136261 | 0, b = 42424242 | 0;
  a = hashText(a, WORLD.seedText); b = hashText(b, WORLD.sizeId);
  a = mixHash(a, WORLD.start.x); b = mixHash(b, WORLD.start.y);
  return [a, b];
}
function drawingHash(
  pair: [number, number],
  d: { id: string; kind: string; points: [number, number][] },
): void {
  pair[0] = hashText(pair[0], d.id);
  pair[1] = hashText(pair[1], d.kind);
  for (const [x, y] of d.points) {
    pair[0] = mixHash(pair[0], x * 2);
    pair[1] = mixHash(pair[1], y * 2);
  }
}
export function navSignature(s: GameState): string {
  const pair = worldHash();
  pair[0] = mixHash(pair[0], s.tier ?? 0);
  pair[1] = hashText(pair[1], s.weather);
  pair[0] = mixHash(pair[0], s.season);
  for (const x of s.buildings) {
    pair[0] = hashText(pair[0], x.slotId);
    pair[1] = hashText(pair[1], x.type);
    pair[0] = mixHash(pair[0], x.x); pair[1] = mixHash(pair[1], x.y);
  }
  for (const f of s.fields) {
    pair[0] = hashText(pair[0], f.id);
    pair[0] = mixHash(pair[0], f.x); pair[1] = mixHash(pair[1], f.y);
    pair[0] = mixHash(pair[0], f.w); pair[1] = mixHash(pair[1], f.h);
  }
  for (const d of s.drawings ?? []) drawingHash(pair, d);
  for (const t of s.trails ?? []) {
    pair[0] = mixHash(pair[0], t.x);
    pair[1] = mixHash(pair[1], t.y);
  }
  pair[0] = mixHash(pair[0], (s.trails ?? []).length);
  return `${pair[0] >>> 0}:${pair[1] >>> 0}`;
}
// Só as estradas: o grafo de rotas longas não precisa reconstruir
// porque o tempo virou chuva ou uma trilha desgastou.
export function roadSignature(s: GameState): string {
  const pair = worldHash();
  for (const d of s.drawings ?? []) {
    if (d.kind === "estrada") drawingHash(pair, d);
  }
  return `${pair[0] >>> 0}:${pair[1] >>> 0}`;
}

interface ChunkBounds { x0: number; y0: number; x1: number; y1: number }
const chunkBounds = (chunkX: number, chunkY: number): ChunkBounds => ({
  x0: chunkX * NAV_CHUNK_CELLS * CELL - WORLD_OX,
  y0: chunkY * NAV_CHUNK_CELLS * CELL - WORLD_OY,
  x1: (chunkX + 1) * NAV_CHUNK_CELLS * CELL - WORLD_OX,
  y1: (chunkY + 1) * NAV_CHUNK_CELLS * CELL - WORLD_OY,
});
const rectHits = (b: ChunkBounds, x0: number, y0: number, x1: number, y1: number, pad = 0) =>
  x1 >= b.x0 - pad && x0 <= b.x1 + pad && y1 >= b.y0 - pad && y0 <= b.y1 + pad;

interface NavLocals {
  roads: { points: [number, number][] }[];
  fences: { points: [number, number][] }[];
  pracas: { points: [number, number][] }[];
  trails: { x: number; y: number; wear: number }[];
  ground: number;
  centralR: number;
}
function navLocals(s: GameState): NavLocals {
  const roads: NavLocals["roads"] = [];
  const fences: NavLocals["fences"] = [];
  const pracas: NavLocals["pracas"] = [];
  for (const d of s.drawings ?? []) {
    if (d.kind === "estrada") roads.push(d);
    else if (d.kind === "cerca") fences.push(d);
    else if (d.kind === "praca") pracas.push(d);
  }
  return {
    roads, fences, pracas,
    trails: s.trails ?? [],
    ground: groundFactor(s.weather, s.season),
    centralR: [47, 54, 62, 72, 82, 92][s.tier ?? 0] ?? 62,
  };
}

// Baldes por chunk montados uma vez por grade: antes, cada chunk
// varria todas as obras/campos/estradas/trilhas do reino para achar
// os seus (chunks × entidades — dezenas de ms num reino carregado).
// Agora cada item entra só nos chunks que a caixa dele toca.
const CHUNK_WORLD = NAV_CHUNK_CELLS * CELL; // 324 unidades
function chunkRange(
  x0: number, y0: number, x1: number, y1: number,
): [number, number, number, number] {
  return [
    Math.floor((x0 + WORLD_OX) / CHUNK_WORLD),
    Math.floor((y0 + WORLD_OY) / CHUNK_WORLD),
    Math.floor((x1 + WORLD_OX) / CHUNK_WORLD),
    Math.floor((y1 + WORLD_OY) / CHUNK_WORLD),
  ];
}
const emptyNavLocals = (): NavChunkLocals => ({
  buildings: [], fields: [], roadSegs: [], fenceSegs: [], pracas: [], trails: [],
});
function buildChunkLocals(
  s: GameState, locals: NavLocals,
): Map<string, NavChunkLocals> {
  const buckets = new Map<string, NavChunkLocals>();
  const bucketAt = (cx: number, cy: number): NavChunkLocals => {
    const key = navChunkKey(cx, cy);
    let bucket = buckets.get(key);
    if (!bucket) { bucket = emptyNavLocals(); buckets.set(key, bucket); }
    return bucket;
  };
  const add = <T,>(
    item: T, x0: number, y0: number, x1: number, y1: number,
    pick: (bucket: NavChunkLocals) => T[],
  ) => {
    const [cx0, cy0, cx1, cy1] = chunkRange(x0, y0, x1, y1);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) pick(bucketAt(cx, cy)).push(item);
    }
  };
  for (const b of s.buildings) {
    add(b, b.x - 34, b.y - 28, b.x + 34, b.y + 28, (bucket) => bucket.buildings);
  }
  for (const f of s.fields) {
    add(f, f.x - 2, f.y - 2, f.x + f.w + 2, f.y + f.h + 2, (bucket) => bucket.fields);
  }
  const addSegments = (
    lines: { points: [number, number][] }[], pad: number,
    pick: (bucket: NavChunkLocals) => Segment[],
  ) => {
    for (const line of lines) {
      for (let i = 0; i + 1 < line.points.length; i++) {
        const a = line.points[i]!, c = line.points[i + 1]!;
        const seg: Segment = [a[0], a[1], c[0], c[1]];
        // segmento longo (estrada até chunk gerado) entra amostrado:
        // caixa do segmento inteiro encheria o mapa de baldes à toa.
        const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const steps = Math.max(1, Math.ceil(length / 160));
        const reach = pad + length / steps / 2 + 2;
        for (let k = 0; k <= steps; k++) {
          const x = a[0] + ((c[0] - a[0]) * k) / steps;
          const y = a[1] + ((c[1] - a[1]) * k) / steps;
          add(seg, x - reach, y - reach, x + reach, y + reach, pick);
        }
      }
    }
  };
  addSegments(locals.roads, 14, (bucket) => bucket.roadSegs);
  addSegments(locals.fences, 10, (bucket) => bucket.fenceSegs);
  for (const p of locals.pracas) {
    const a = p.points[0], c = p.points[p.points.length - 1];
    if (!a || !c) continue;
    add(p,
      Math.min(a[0], c[0]) - 2, Math.min(a[1], c[1]) - 2,
      Math.max(a[0], c[0]) + 2, Math.max(a[1], c[1]) + 2,
      (bucket) => bucket.pracas);
  }
  for (const t of locals.trails) {
    add(t, t.x - 24, t.y - 24, t.x + 24, t.y + 24, (bucket) => bucket.trails);
  }
  return buckets;
}
function chunkSignature(
  s: GameState, locals: NavLocals, bucket: NavChunkLocals,
  chunkX: number, chunkY: number,
): string {
  const pair = worldHash();
  pair[0] = mixHash(pair[0], Math.round(locals.ground * 100));
  const b = chunkBounds(chunkX, chunkY);
  if (rectHits(b, CAPITAL.x - 112, CAPITAL.y - 104, CAPITAL.x + 112, CAPITAL.y + 104)) {
    pair[1] = mixHash(pair[1], s.tier ?? 0);
  }
  for (const x of bucket.buildings) {
    pair[0] = hashText(pair[0], x.slotId);
    pair[1] = hashText(pair[1], x.type);
    pair[0] = mixHash(pair[0], x.x); pair[1] = mixHash(pair[1], x.y);
  }
  for (const f of bucket.fields) {
    pair[0] = hashText(pair[0], f.id);
    pair[0] = mixHash(pair[0], f.x); pair[1] = mixHash(pair[1], f.y);
    pair[0] = mixHash(pair[0], f.w); pair[1] = mixHash(pair[1], f.h);
  }
  for (const seg of bucket.roadSegs) {
    pair[0] = mixHash(pair[0], seg[0] * 2); pair[1] = mixHash(pair[1], seg[1] * 2);
    pair[0] = mixHash(pair[0], seg[2] * 2); pair[1] = mixHash(pair[1], seg[3] * 2);
  }
  for (const seg of bucket.fenceSegs) {
    pair[1] = mixHash(pair[1], seg[0] * 3); pair[0] = mixHash(pair[0], seg[1] * 3);
    pair[1] = mixHash(pair[1], seg[2] * 3); pair[0] = mixHash(pair[0], seg[3] * 3);
  }
  for (const p of bucket.pracas) drawingHash(pair, { id: "praca", kind: "praca", points: p.points });
  for (const t of bucket.trails) {
    pair[0] = mixHash(pair[0], t.x);
    pair[1] = mixHash(pair[1], t.y);
  }
  return `${pair[0] >>> 0}:${pair[1] >>> 0}`;
}

// Índice espacial dos segmentos de estrada: perguntar "estou sobre a
// ponte?" varria todos os segmentos de todas as estradas, várias vezes
// por aldeão por quadro. Agora cada segmento mora nos baldes de 64
// unidades que ele atravessa e a pergunta lê um balde só.
const ROAD_BUCKET = 64;
function buildSegmentIndex(roadLines: [number, number][][]): SegmentIndex {
  const segments: Segment[] = [];
  const buckets = new Map<string, number[]>();
  const key = (bx: number, by: number) => `${bx},${by}`;
  for (const line of roadLines) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!, c = line[i + 1]!;
      const id = segments.length;
      segments.push([a[0], a[1], c[0], c[1]]);
      const length = Math.hypot(c[0] - a[0], c[1] - a[1]);
      const steps = Math.max(1, Math.ceil(length / 32));
      let lastKey = "";
      for (let k = 0; k <= steps; k++) {
        const x = a[0] + ((c[0] - a[0]) * k) / steps;
        const y = a[1] + ((c[1] - a[1]) * k) / steps;
        const bx = Math.floor((x + WORLD_OX) / ROAD_BUCKET);
        const by = Math.floor((y + WORLD_OY) / ROAD_BUCKET);
        // vizinhança 3×3: quem pergunta a até ~12 unidades acha o segmento
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const kk = key(bx + dx, by + dy);
            if (kk === lastKey) continue;
            let bucket = buckets.get(kk);
            if (!bucket) { bucket = []; buckets.set(kk, bucket); }
            if (bucket[bucket.length - 1] !== id) bucket.push(id);
          }
        }
        lastKey = key(bx, by);
      }
    }
  }
  return { segments, buckets, seen: new Int32Array(segments.length), querySeq: 0 };
}
function buildNavChunk(grid: NavGrid, chunkX: number, chunkY: number): void {
  const bucket = grid.chunkLocals.get(navChunkKey(chunkX, chunkY)) ?? emptyNavLocals();
  const localBuildings = bucket.buildings;
  const localFields = bucket.fields;
  const localPracas = bucket.pracas;
  const localTrails = bucket.trails;
  const cx0 = chunkX * NAV_CHUNK_CELLS, cy0 = chunkY * NAV_CHUNK_CELLS;
  const cost = new Float32Array(NAV_CHUNK_CELLS * NAV_CHUNK_CELLS);
  for (let ly = 0; ly < NAV_CHUNK_CELLS; ly++) {
    for (let lx = 0; lx < NAV_CHUNK_CELLS; lx++) {
      const cx = cx0 + lx, cy = cy0 + ly;
      const { x, y } = cellCenter(cx, cy);
      const idx = ly * NAV_CHUNK_CELLS + lx;
      const onRoad = nearSegmentIndex(grid.roadIndex, x, y, 11);
      // água do continente inicial ou do chunk gerado: mesma pergunta
      if (isWaterAt(x, y, 1) && !onRoad) { cost[idx] = BLOCKED; continue; }
      const dcx = (x - CAPITAL.x) / grid.centralR, dcy = (y - CAPITAL.y) / (grid.centralR * 0.9);
      if (dcx * dcx + dcy * dcy < 1) { cost[idx] = BLOCKED; continue; }
      let blocked = false;
      for (const building of localBuildings) {
        const hw = building.type === "poco" ? 16 : 26;
        const hh = building.type === "poco" ? 14 : 21;
        if (Math.abs(x - building.x) < hw && Math.abs(y - building.y) < hh) { blocked = true; break; }
      }
      if (blocked) { cost[idx] = BLOCKED; continue; }
      if (!onRoad && nearSegmentIndex(grid.fenceIndex, x, y, 7)) {
        cost[idx] = BLOCKED; continue;
      }
      if (onRoad) { cost[idx] = 0.32; continue; }
      let onPraca = false;
      for (const praca of localPracas) {
        const a = praca.points[0]!, c = praca.points[praca.points.length - 1]!;
        if (x >= Math.min(a[0], c[0]) && x <= Math.max(a[0], c[0]) &&
            y >= Math.min(a[1], c[1]) && y <= Math.max(a[1], c[1])) { onPraca = true; break; }
      }
      if (onPraca) { cost[idx] = 0.45; continue; }
      let inField = false;
      for (const f of localFields) {
        if (x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h) { inField = true; break; }
      }
      if (inField) { cost[idx] = 2.6 * grid.ground; continue; }
      // trilha desgastada: caminho de terra batida, rápido e meio seco
      let trailWear = 0;
      for (const tr of localTrails) {
        if (Math.abs(x - tr.x) < 22 && Math.abs(y - tr.y) < 22) {
          trailWear = Math.max(trailWear, tr.wear);
        }
      }
      cost[idx] = trailWear > 0.12
        ? (0.78 - trailWear * 0.24) * (1 + (grid.ground - 1) * 0.45)
        : grid.ground;
    }
  }
  const key = navChunkKey(chunkX, chunkY);
  grid.costChunks.set(key, cost);
  grid.built.add(key);
  // teto de memória: chunk calculado longe demais sai e é regerado
  // igual se uma rota voltar para lá (explorar não vaza memória)
  if (grid.costChunks.size > 512) {
    for (const old of grid.costChunks.keys()) {
      if (grid.costChunks.size <= 448) break;
      if (old === key) continue;
      grid.costChunks.delete(old);
      grid.built.delete(old);
    }
  }
  grid.rebuiltChunks += 1;
}
// Garante o chunk da célula (constrói na hora, 18×18 células) e devolve
// o custo. É a porta preguiçosa: rota/NPC longe constrói só o caminho,
// inclusive em chunk gerado fora do continente inicial.
export function navCostAt(grid: NavGrid, cx: number, cy: number): number {
  const chunkX = Math.floor(cx / NAV_CHUNK_CELLS);
  const chunkY = Math.floor(cy / NAV_CHUNK_CELLS);
  const key = navChunkKey(chunkX, chunkY);
  if (!grid.built.has(key)) buildNavChunk(grid, chunkX, chunkY);
  const cost = grid.costChunks.get(key);
  if (!cost) return 0;
  const lx = cx - chunkX * NAV_CHUNK_CELLS;
  const ly = cy - chunkY * NAV_CHUNK_CELLS;
  return cost[ly * NAV_CHUNK_CELLS + lx] ?? 0;
}
export function navCostAtPoint(grid: NavGrid, x: number, y: number): number {
  const { cx, cy } = worldToCell(x, y);
  return navCostAt(grid, cx, cy);
}
export function navBuiltChunks(grid: NavGrid): number {
  return grid.built.size;
}

export function buildNavGrid(s: GameState, previous?: NavGrid): NavGrid {
  const locals = navLocals(s);
  const NAV_COLS = navChunkCols(), NAV_ROWS = navChunkRows();
  const chunkLocals = buildChunkLocals(s, locals);
  // total honesto p/ diagnóstico: grade do continente inicial + chunks
  // com conteúdo fora dela (estrada/obra/campo em chunk gerado)
  let outsideLocals = 0;
  for (const key of chunkLocals.keys()) {
    const [kx, ky] = key.split(",").map(Number);
    if (kx === undefined || ky === undefined
      || kx < 0 || ky < 0 || kx >= NAV_COLS || ky >= NAV_ROWS) outsideLocals += 1;
  }
  const roadLines = locals.roads.map((d) => d.points);
  // outro mundo (seed/tamanho) ou outro chão (lama/neve): custo
  // calculado antes não vale mais, nem o de chunk sem conteúdo
  const reuse = previous
    && previous.state.worldSeed === s.worldSeed
    && previous.state.worldSize === s.worldSize
    && previous.ground === locals.ground
    ? previous : undefined;
  const grid: NavGrid = {
    costChunks: reuse ? reuse.costChunks : new Map(),
    signature: navSignature(s),
    roadSignature: roadSignature(s),
    roadLines,
    chunkSignatures: new Map(),
    chunkLocals,
    roadIndex: buildSegmentIndex(roadLines),
    fenceIndex: buildSegmentIndex(locals.fences.map((d) => d.points)),
    ground: locals.ground,
    centralR: locals.centralR,
    rebuiltChunks: 0,
    totalChunks: NAV_COLS * NAV_ROWS + outsideLocals,
    built: reuse ? reuse.built : new Set(),
    state: s,
  };
  // Assinatura só dos chunks com conteúdo + entorno da Casa Central:
  // chunk calculado que mudou (ou perdeu o conteúdo) é invalidado e
  // recalcula sob demanda; o resto do infinito nem é olhado.
  const homeChunk = worldToCell(CAPITAL.x, CAPITAL.y);
  const homeCx = Math.floor(homeChunk.cx / NAV_CHUNK_CELLS);
  const homeCy = Math.floor(homeChunk.cy / NAV_CHUNK_CELLS);
  const signed = new Set<string>();
  const signChunk = (chunkX: number, chunkY: number) => {
    const key = navChunkKey(chunkX, chunkY);
    if (signed.has(key)) return;
    signed.add(key);
    const bucket = chunkLocals.get(key) ?? emptyNavLocals();
    const signature = chunkSignature(s, locals, bucket, chunkX, chunkY);
    grid.chunkSignatures.set(key, signature);
    if (reuse && grid.built.has(key)
      && reuse.chunkSignatures.get(key) !== signature) {
      grid.built.delete(key);
      grid.costChunks.delete(key);
    }
  };
  for (const key of chunkLocals.keys()) {
    const [kx, ky] = key.split(",").map(Number);
    if (kx !== undefined && ky !== undefined) signChunk(kx, ky);
  }
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) signChunk(homeCx + dx, homeCy + dy);
  if (reuse) {
    // chunk calculado sem conteúdo agora: se o chão/clima mudou, a
    // assinatura global já trocou a grade; aqui só cai o que perdeu
    // obra/estrada/campo (conteúdo removido não pode continuar bloqueando)
    for (const key of [...grid.built]) {
      if (!signed.has(key) && reuse.chunkLocals.has(key)) {
        grid.built.delete(key);
        grid.costChunks.delete(key);
      }
    }
  }
  // só o entorno da Casa Central nasce pronto; chunk mudado longe
  // espera um NPC/rota pedir (antes todos os construídos que
  // mudavam eram refeitos no mesmo quadro — o engasgo clássico)
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (!grid.built.has(navChunkKey(homeCx + dx, homeCy + dy))) {
        buildNavChunk(grid, homeCx + dx, homeCy + dy);
      }
    }
  }
  return grid;
}

export function isWalkable(grid: NavGrid, x: number, y: number): boolean {
  const { cx, cy } = worldToCell(x, y);
  return navCostAt(grid, cx, cy) > 0;
}

// Perto de uma estrada do jogador? Sobre a água, isso significa: em cima
// da ponte (tabuleiro de ~16 de largura, então 10 do eixo ainda é deck).
function nearSegmentIndex(index: SegmentIndex, x: number, y: number, reach: number): boolean {
  if (index.segments.length === 0) return false;
  const bx = Math.floor((x + WORLD_OX) / ROAD_BUCKET);
  const by = Math.floor((y + WORLD_OY) / ROAD_BUCKET);
  const bucket = index.buckets.get(`${bx},${by}`);
  if (!bucket) return false;
  index.querySeq += 1;
  if (index.querySeq >= 2_000_000_000) {
    index.seen.fill(0);
    index.querySeq = 1;
  }
  for (const id of bucket) {
    if (index.seen[id] === index.querySeq) continue;
    index.seen[id] = index.querySeq;
    const seg = index.segments[id]!;
    if (x < Math.min(seg[0], seg[2]) - reach || x > Math.max(seg[0], seg[2]) + reach) continue;
    if (y < Math.min(seg[1], seg[3]) - reach || y > Math.max(seg[1], seg[3]) + reach) continue;
    if (distToSeg(x, y, seg[0], seg[1], seg[2], seg[3]) <= reach) return true;
  }
  return false;
}

export function nearRoad(grid: NavGrid, x: number, y: number, reach = 10): boolean {
  return nearSegmentIndex(grid.roadIndex, x, y, reach);
}

// Em cima da ponte: água embaixo, tábua em cima — único jeito legítimo de
// um NPC estar sobre o rio sem barco.
export function isOnBridge(grid: NavGrid, x: number, y: number): boolean {
  return isWaterAt(x, y) && nearRoad(grid, x, y, 10);
}

// Pode ficar de pé aqui? Célula caminhável E o ponto exato fora d'água
// (ou sobre a ponte). A célula sozinha enganava: o centro dela pode ser
// terra enquanto o ponto onde o NPC pisa já é rio.
export function canStand(grid: NavGrid, x: number, y: number): boolean {
  return isWalkable(grid, x, y) && (!isWaterAt(x, y) || nearRoad(grid, x, y, 10));
}

// Célula caminhável mais perto (anel crescente): destino dentro de casa,
// no meio do rio ou encostado numa cerca vira a margem/porta mais próxima.
function nearestWalkable(grid: NavGrid, cx: number, cy: number): { cx: number; cy: number } | null {
  if (navCostAt(grid, cx, cy) > 0) return { cx, cy };
  for (let r = 1; r <= 9; r++) {
    let best: { cx: number; cy: number } | null = null;
    let bestD = Infinity;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = cx + dx, ny = cy + dy;
        if (navCostAt(grid, nx, ny) <= 0) continue;
        const d = dx * dx + dy * dy;
        if (d < bestD) { bestD = d; best = { cx: nx, cy: ny }; }
      }
    }
    if (best) return best;
  }
  return null;
}

// Linha de visão na grade: amostra o segmento; se tudo é caminhável e não
// muito mais caro que o caminho da grade, o NPC anda reto (sem zigue-zague).
function clearLine(grid: NavGrid, a: PathPoint, b: PathPoint): boolean {
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  // meia célula por amostra: fino o bastante para não cortar margem,
  // sem pagar o dobro de consultas da amostragem antiga
  const steps = Math.max(1, Math.ceil(dist / 9));
  for (let i = 0; i <= steps; i++) {
    const x = a.x + ((b.x - a.x) * i) / steps;
    const y = a.y + ((b.y - a.y) * i) / steps;
    const { cx, cy } = worldToCell(x, y);
    if (navCostAt(grid, cx, cy) <= 0) return false;
    // água exata no caminho só passa sobre o tabuleiro da ponte: sem isto
    // o atalho cortava a curva do rio e o NPC andava sobre a água ao lado
    // da ponte, em célula que o centro marcava como caminhável
    if (isWaterAt(x, y) && !nearRoad(grid, x, y, 10)) return false;
  }
  return true;
}

const MAX_NODES = 2600;
// A* esparso: célula global (negativa/enorme) empacotada num número
// exato — cx/cy em ±524288 células (±9,4 milhões de unidades, ~29 mil
// chunks para cada lado: teto prático honesto, muito além do jogável).
// Mapas por rota têm teto de nós (MAX_NODES), então o custo não cresce
// com a distância explorada; rota longa de verdade vai pelo grafo de
// estradas (hierárquica, abaixo).
const CELL_PACK = 1048576;
const CELL_OFFSET = 524288;
const packCell = (cx: number, cy: number) =>
  (cx + CELL_OFFSET) * CELL_PACK + (cy + CELL_OFFSET);
const unpackCx = (key: number) => Math.floor(key / CELL_PACK) - CELL_OFFSET;
const unpackCy = (key: number) => (key % CELL_PACK) - CELL_OFFSET;
let astarHeapF = new Float64Array(32768);
let astarHeapI = new Float64Array(32768);

function smoothPath(grid: NavGrid, from: PathPoint, raw: PathPoint[], finalPoint: PathPoint): PathPoint[] {
  const smooth: PathPoint[] = [];
  let anchor: PathPoint = from;
  let i = 0;
  while (i < raw.length) {
    let lo = i, hi = raw.length - 1, j = i;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (clearLine(grid, anchor, raw[mid]!)) { j = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    const next = raw[j]!;
    smooth.push(next);
    anchor = next;
    i = j + 1;
  }
  return smooth.length > 0 ? smooth : [finalPoint];
}

const WASM_WINDOW_MARGIN = 28; // células de desvio ao redor da rota
const WASM_WINDOW_MAX = 256;   // lado máximo da janela densa
function findPathWasmWindow(
  grid: NavGrid, from: PathPoint,
  start: { cx: number; cy: number }, goal: { cx: number; cy: number },
  goalExactOk: boolean, finalPoint: PathPoint,
): PathPoint[] | null {
  if (!wasmReady()) return null;
  const x0 = Math.min(start.cx, goal.cx) - WASM_WINDOW_MARGIN;
  const y0 = Math.min(start.cy, goal.cy) - WASM_WINDOW_MARGIN;
  const x1 = Math.max(start.cx, goal.cx) + WASM_WINDOW_MARGIN;
  const y1 = Math.max(start.cy, goal.cy) + WASM_WINDOW_MARGIN;
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  if (w > WASM_WINDOW_MAX || h > WASM_WINDOW_MAX || w * h > 65536) return null;
  const costs = new Float32Array(w * h);
  for (let ly = 0; ly < h; ly++)
    for (let lx = 0; lx < w; lx++)
      costs[ly * w + lx] = navCostAt(grid, x0 + lx, y0 + ly);
  const r = wasmFindPath(
    costs, w, h, start.cx - x0, start.cy - y0,
    goal.cx - x0, goal.cy - y0, CELL, MAX_NODES,
  );
  if (!r) return null;
  if (!r.reached) {
    // melhor alcançável encostado na borda: a rota de verdade pode
    // contornar por fora da janela — quem decide é o A* esparso TS
    const bx = r.best % w, by = Math.floor(r.best / w);
    if (bx <= 0 || by <= 0 || bx >= w - 1 || by >= h - 1) return null;
    if (r.cells.length === 0) return [{ ...from }];
  }
  const raw: PathPoint[] = [];
  for (let i = 0; i < r.cells.length; i++) {
    const idx = r.cells[i]!;
    raw.push(cellCenter(x0 + (idx % w), y0 + Math.floor(idx / w)));
  }
  if (r.reached) raw.push(finalPoint);
  void goalExactOk;
  return smoothPath(grid, from, raw, finalPoint);
}

// A* local com heap binário simples. Devolve pontos do mundo já
// suavizados (atalho por linha de visão), sem o ponto de partida.
function findPathLocal(grid: NavGrid, from: PathPoint, to: PathPoint): PathPoint[] {
  const startRaw = worldToCell(from.x, from.y);
  const goalRaw = worldToCell(to.x, to.y);
  const start = nearestWalkable(grid, startRaw.cx, startRaw.cy);
  const goal = nearestWalkable(grid, goalRaw.cx, goalRaw.cy);
  if (!start || !goal) return [{ ...from }];
  const goalWalkable = navCostAt(grid, goalRaw.cx, goalRaw.cy) > 0;
  // destino exato dentro d'água (mesmo em célula de margem) vira o centro
  // da célula de terra mais perto: ninguém termina o caminho no rio
  const goalExactOk = goalWalkable && (!isWaterAt(to.x, to.y) || nearRoad(grid, to.x, to.y, 10));
  const finalPoint = goalExactOk ? to : cellCenter(goal.cx, goal.cy);
  if (start.cx === goal.cx && start.cy === goal.cy) return [finalPoint];
  // perto e com vista livre: nem chama o A*
  if (goalExactOk && Math.hypot(to.x - from.x, to.y - from.y) < 150 && clearLine(grid, from, to)) return [to];

  // Núcleo Rust/WASM: materializa a janela de custos ao redor da rota
  // (margem p/ desvio) e roda o A* denso lá; suavização e regras de
  // margem/ponte continuam aqui. Janela grande demais, rota encostando
  // na borda da janela sem chegar, ou WASM indisponível = A* esparso TS
  // abaixo, idêntico ao de sempre.
  const viaWasm = findPathWasmWindow(grid, from, start, goal, goalExactOk, finalPoint);
  if (viaWasm) return viaWasm;

  const gScore = new Map<number, number>();
  const cameFrom = new Map<number, number>();
  const closed = new Set<number>();
  const startIdx = packCell(start.cx, start.cy);
  const goalIdx = packCell(goal.cx, goal.cy);
  gScore.set(startIdx, 0);
  const heuristic = (cx: number, cy: number) => {
    // octile * custo mínimo (estrada) — admissível, não superestima
    const dx = Math.abs(cx - goal.cx), dy = Math.abs(cy - goal.cy);
    return (Math.max(dx, dy) + 0.4142 * Math.min(dx, dy)) * CELL * 0.32;
  };
  // heap binário em arrays tipados reutilizáveis: sem alocação por rota
  let heapSize = 0;
  const push = (f: number, idx: number) => {
    if (heapSize >= astarHeapF.length) {
      const nextF = new Float64Array(astarHeapF.length * 2);
      const nextI = new Float64Array(astarHeapI.length * 2);
      nextF.set(astarHeapF); nextI.set(astarHeapI);
      astarHeapF = nextF; astarHeapI = nextI;
    }
    let i = heapSize++;
    astarHeapF[i] = f;
    astarHeapI[i] = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (astarHeapF[parent]! <= astarHeapF[i]!) break;
      const tmpF = astarHeapF[parent]!;
      astarHeapF[parent] = astarHeapF[i]!;
      astarHeapF[i] = tmpF;
      const tmpI = astarHeapI[parent]!;
      astarHeapI[parent] = astarHeapI[i]!;
      astarHeapI[i] = tmpI;
      i = parent;
    }
  };
  const pop = (): number => {
    if (heapSize === 0) return -1;
    const top = astarHeapI[0]!;
    heapSize -= 1;
    if (heapSize > 0) {
      astarHeapF[0] = astarHeapF[heapSize]!;
      astarHeapI[0] = astarHeapI[heapSize]!;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let smallest = i;
        if (l < heapSize && astarHeapF[l]! < astarHeapF[smallest]!) smallest = l;
        if (r < heapSize && astarHeapF[r]! < astarHeapF[smallest]!) smallest = r;
        if (smallest === i) break;
        const tmpF = astarHeapF[smallest]!;
        astarHeapF[smallest] = astarHeapF[i]!;
        astarHeapF[i] = tmpF;
        const tmpI = astarHeapI[smallest]!;
        astarHeapI[smallest] = astarHeapI[i]!;
        astarHeapI[i] = tmpI;
        i = smallest;
      }
    }
    return top;
  };
  push(heuristic(start.cx, start.cy), startIdx);

  let expanded = 0;
  let found = false;
  // célula alcançável mais perto do destino: é até onde se anda quando não
  // há rota (outro lado do rio sem ponte, cercado fechado) — nunca atravessa
  let bestIdx = startIdx;
  let bestH = heuristic(start.cx, start.cy);
  while (heapSize > 0 && expanded < MAX_NODES) {
    const cur = pop();
    if (cur < 0 || closed.has(cur)) continue;
    closed.add(cur);
    expanded += 1;
    const cx = unpackCx(cur), cy = unpackCy(cur);
    const hCur = heuristic(cx, cy);
    if (hCur < bestH) { bestH = hCur; bestIdx = cur; }
    if (cur === goalIdx) { found = true; break; }
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx, ny = cy + dy;
        const nIdx = packCell(nx, ny);
        if (closed.has(nIdx)) continue;
        const cellCost = navCostAt(grid, nx, ny);
        if (cellCost <= 0) continue;
        // diagonal não corta quina de obstáculo
        if (dx !== 0 && dy !== 0) {
          if (navCostAt(grid, cx + dx, cy) <= 0) continue;
          if (navCostAt(grid, cx, cy + dy) <= 0) continue;
        }
        const step = CELL * (dx !== 0 && dy !== 0 ? 1.4142 : 1) * cellCost;
        const tentative = (gScore.get(cur) ?? Infinity) + step;
        if (tentative < (gScore.get(nIdx) ?? Infinity)) {
          gScore.set(nIdx, tentative);
          cameFrom.set(nIdx, cur);
          push(tentative + heuristic(nx, ny), nIdx);
        }
      }
    }
  }
  const reachedGoal = found || gScore.has(goalIdx);
  // sem caminho (ilha cercada, outro lado do rio sem ponte): anda só até a
  // célula alcançável mais perto do destino e para ali — rio, cerca e casa
  // continuam intransponíveis; quando o mapa mudar, a rota recalcula
  const targetIdx = reachedGoal ? goalIdx : bestIdx;
  if (targetIdx === startIdx) return [{ ...from }];
  // reconstrói
  const cells: number[] = [];
  let cur = targetIdx;
  while (cur !== startIdx) {
    cells.push(cur);
    const prev = cameFrom.get(cur);
    if (prev === undefined) break;
    cur = prev;
  }
  cells.reverse();
  const raw: PathPoint[] = cells.map((idx) => cellCenter(unpackCx(idx), unpackCy(idx)));
  if (reachedGoal) raw.push(finalPoint);
  // suaviza: de cada ponto, pula para o mais distante visível
  const smooth: PathPoint[] = [];
  let anchor: PathPoint = from;
  let i = 0;
  while (i < raw.length) {
    // busca binária pelo ponto visível mais distante: a versão antiga
    // testava do fim para trás, um clearLine longo por ponto recusado
    let lo = i, hi = raw.length - 1, j = i;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (clearLine(grid, anchor, raw[mid]!)) {
        j = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const next = raw[j]!;
    smooth.push(next);
    anchor = next;
    i = j + 1;
  }
  return smooth.length > 0 ? smooth : [finalPoint];
}


// ------------------------------------------------------------ rota hierárquica
// Viagem longa não roda A* célula a célula pelo continente: sobe para o
// grafo de estradas/pontes do jogador (nós amostrados ao longo das
// polilinhas, cruzamentos fundidos por proximidade), Dijkstra entre os
// portais mais perto da origem/destino, e A* local só nas duas pontas.
// Sem estrada útil, cai no A* local de sempre. A regra de ouro continua:
// água só sobre o tabuleiro da ponte — os trechos de estrada seguem a
// polilinha desenhada, e as pontas passam pelo mesmo canStand do A*.
interface RoadNode { x: number; y: number; id: number }
interface RoadGraph {
  signature: string;
  nodes: RoadNode[];
  adj: { to: number; cost: number }[][];
  hash: SpatialHash<RoadNode>;
}
let roadGraphCache: RoadGraph | null = null;
function buildRoadGraph(grid: NavGrid): RoadGraph {
  if (roadGraphCache?.signature === grid.roadSignature) return roadGraphCache;
  const nodes: RoadNode[] = [];
  const adj: { to: number; cost: number }[][] = [];
  const hash = new SpatialHash<RoadNode>(90);
  const nodeAt = (x: number, y: number): RoadNode => {
    const near = hash.nearest(x, y, 42);
    if (near) return near;
    const node: RoadNode = { x, y, id: nodes.length };
    nodes.push(node);
    adj.push([]);
    hash.insert(node);
    return node;
  };
  const link = (a: RoadNode, b: RoadNode) => {
    if (a.id === b.id) return;
    const cost = Math.hypot(b.x - a.x, b.y - a.y) * 0.32; // estrada é barata
    adj[a.id]!.push({ to: b.id, cost });
    adj[b.id]!.push({ to: a.id, cost });
  };
  for (const line of grid.roadLines) {
    let prev: RoadNode | null = null;
    let carry = 0;
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!, b = line[i + 1]!;
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(seg / 110));
      for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / steps;
        const y = a[1] + ((b[1] - a[1]) * k) / steps;
        const node = nodeAt(x, y);
        if (prev && node.id !== prev.id) link(prev, node);
        prev = node;
        carry += seg / steps;
      }
    }
    void carry;
  }
  roadGraphCache = { signature: grid.roadSignature, nodes, adj, hash };
  return roadGraphCache;
}
function roadRoute(
  grid: NavGrid, from: PathPoint, to: PathPoint,
): PathPoint[] | null {
  const graph = buildRoadGraph(grid);
  if (graph.nodes.length < 2) return null;
  const startNode = graph.hash.nearest(from.x, from.y, 560);
  const goalNode = graph.hash.nearest(to.x, to.y, 560);
  if (!startNode || !goalNode || startNode.id === goalNode.id) return null;
  // Dijkstra com heap binário: a varredura linear antiga era O(nós²)
  // num reino com rede de estradas grande.
  const dist = new Float64Array(graph.nodes.length).fill(Infinity);
  const prev = new Int32Array(graph.nodes.length).fill(-1);
  const done = new Uint8Array(graph.nodes.length);
  dist[startNode.id] = Math.hypot(startNode.x - from.x, startNode.y - from.y);
  const heapD: number[] = [dist[startNode.id]!];
  const heapN: number[] = [startNode.id];
  const heapPush = (d: number, node: number) => {
    heapD.push(d); heapN.push(node);
    let i = heapD.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapD[parent]! <= heapD[i]!) break;
      [heapD[parent], heapD[i]] = [heapD[i]!, heapD[parent]!];
      [heapN[parent], heapN[i]] = [heapN[i]!, heapN[parent]!];
      i = parent;
    }
  };
  while (heapN.length > 0) {
    const cur = heapN[0]!;
    const lastD = heapD.pop()!, lastN = heapN.pop()!;
    if (heapN.length > 0) {
      heapD[0] = lastD; heapN[0] = lastN;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let smallest = i;
        if (l < heapN.length && heapD[l]! < heapD[smallest]!) smallest = l;
        if (r < heapN.length && heapD[r]! < heapD[smallest]!) smallest = r;
        if (smallest === i) break;
        [heapD[smallest], heapD[i]] = [heapD[i]!, heapD[smallest]!];
        [heapN[smallest], heapN[i]] = [heapN[i]!, heapN[smallest]!];
        i = smallest;
      }
    }
    if (done[cur]) continue;
    done[cur] = 1;
    if (cur === goalNode.id) break;
    for (const edge of graph.adj[cur]!) {
      const nd = dist[cur]! + edge.cost;
      if (nd < dist[edge.to]!) {
        dist[edge.to] = nd;
        prev[edge.to] = cur;
        heapPush(nd, edge.to);
      }
    }
  }
  if (!Number.isFinite(dist[goalNode.id])) return null;
  const chain: RoadNode[] = [];
  let cur = goalNode.id;
  while (cur >= 0) {
    chain.push(graph.nodes[cur]!);
    if (cur === startNode.id) break;
    cur = prev[cur]!;
  }
  chain.reverse();
  if (chain[0]?.id !== startNode.id) return null;
  // pontas locais com A* de verdade (margem, cerca e ponte respeitadas)
  const head = findPathLocal(grid, from, { x: startNode.x, y: startNode.y });
  const tail = findPathLocal(grid, { x: goalNode.x, y: goalNode.y }, to);
  const middle = chain.slice(1, -1).map((n) => ({ x: n.x, y: n.y }));
  const route = [...head, ...middle, { x: goalNode.x, y: goalNode.y }, ...tail];
  // sanidade: nenhum ponto da rota pode estar na água fora de ponte
  for (const pt of route) {
    if (isWaterAt(pt.x, pt.y) && !nearRoad(grid, pt.x, pt.y, 12)) return null;
  }
  return route;
}

// Rota completa: perto = A* local; longe com estrada = hierárquica.
export function findPath(grid: NavGrid, from: PathPoint, to: PathPoint): PathPoint[] {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  if (dist > 850 && grid.roadLines.length > 0) {
    const viaRoad = roadRoute(grid, from, to);
    if (viaRoad && viaRoad.length > 0) return viaRoad;
  }
  return findPathLocal(grid, from, to);
}

// Cache de caminhos por grade: mesma origem/destino (arredondados a 2
// células) reaproveita a rota — a fila da manhã inteira usa a mesma estrada.
export class PathCache {
  private map = new Map<string, PathPoint[]>();
  private signature = "";
  private keyFor(grid: NavGrid, from: PathPoint, to: PathPoint): string {
    if (grid.signature !== this.signature) {
      this.signature = grid.signature;
      this.map.clear();
    }
    // chave numérica por célula da grade: arredondar a 36 juntava
    // origens dos dois lados de um rio estreito na mesma rota cacheada
    const a = worldToCell(from.x, from.y), b = worldToCell(to.x, to.y);
    return `${a.cx},${a.cy}->${b.cx},${b.cy}`;
  }
  // Só consulta, sem calcular: quem chama decide se pede a rota ao
  // Worker (caminho normal dos aldeões) ou calcula aqui (fallback).
  peek(grid: NavGrid, from: PathPoint, to: PathPoint): PathPoint[] | null {
    const hit = this.map.get(this.keyFor(grid, from, to));
    return hit ? hit.map((p) => ({ ...p })) : null;
  }
  store(grid: NavGrid, from: PathPoint, to: PathPoint, path: PathPoint[]): void {
    const key = this.keyFor(grid, from, to);
    if (this.map.size >= 240 && !this.map.has(key)) {
      // despeja a rota mais antiga, não o cache inteiro de uma vez
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, path.map((p) => ({ ...p })));
  }
  route(grid: NavGrid, from: PathPoint, to: PathPoint): PathPoint[] {
    const hit = this.peek(grid, from, to);
    if (hit) return hit;
    const path = findPath(grid, from, to);
    this.store(grid, from, to, path);
    return path.map((p) => ({ ...p }));
  }
}
