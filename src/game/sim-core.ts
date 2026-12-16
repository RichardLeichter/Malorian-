// Núcleo compartilhado da simulação diária.
//
// O mesmo código roda no Web Worker (caminho normal) e na thread
// principal (fallback se o navegador bloquear o Worker). Assim o
// fallback nunca vira uma segunda regra de jogo: é exatamente o mesmo
// tickDay, na mesma ordem, parando nos mesmos pontos de decisão.
//
// Além do tick, moram aqui os outros trabalhos pesados que saíram da
// thread da tela: rotas dos aldeões em lote (grade de navegação +
// A*/hierárquica, resultado empacotado em Float32Array transferível) e
// o raster de terreno dos chunks de desenho (pixels transferíveis).
// A thread principal continua dona do desenho e das consultas baratas
// (posso pisar aqui? estou na ponte?); o cálculo caro é daqui.

import { applyWorld, WORLD, worldRasterRegion } from "./data";
import { tickDay, type GameState } from "./engine";
import {
  buildNavGrid, findPath, navBuiltChunks, navSignature, type NavGrid,
} from "./pathfinding";

export interface AdvanceResult {
  state: GameState;
  /** Mensagens de cada dia aplicado, na ordem em que aconteceram. */
  messagesByDay: string[][];
  daysApplied: number;
  /** Tempo só do tickDay, sem contar a travessia entre threads. */
  tickMs: number;
}

// O mundo ativo é global ao módulo: no Worker ele nasce clássico, então
// antes do primeiro tick a seed/tamanho/posição do save precisam ser
// aplicados lá dentro — senão a economia leria rio e costa errados.
// Depois disso o cache de geração segura o mesmo mundo entre dias.
let appliedKey = "";

function ensureWorldForState(state: GameState): void {
  const key = [
    state.worldSeed, state.worldSize, state.startPos,
    Math.round(state.homeX ?? 0), Math.round(state.homeY ?? 0),
    (state.neighborIds ?? []).join(","), (state.regionIds ?? []).join(","),
  ].join("|");
  const worldMatches = WORLD.seedText === state.worldSeed
    && WORLD.sizeId === state.worldSize
    && Math.round(WORLD.start.x) === Math.round(state.homeX ?? WORLD.start.x)
    && Math.round(WORLD.start.y) === Math.round(state.homeY ?? WORLD.start.y);
  if (key === appliedKey && worldMatches) return;
  const savedHome = typeof state.homeX === "number" && typeof state.homeY === "number"
    ? { x: state.homeX, y: state.homeY } : undefined;
  const world = applyWorld(
    state.worldSeed, state.startPos, savedHome, state.worldSize,
    { neighborIds: state.neighborIds, regionIds: state.regionIds },
  );
  state.homeX = world.start.x;
  state.homeY = world.start.y;
  appliedKey = key;
}

/** Aquece o mundo da seed (geração) sem avançar o dia. */
export function prepareWorld(state: GameState): void {
  ensureWorldForState(state);
  // Já deixa a grade de navegação pronta (chunks do entorno da Casa
  // Central): a primeira leva de rotas não paga a montagem.
  navGridFor(state);
}

// ------------------------------------------------- rotas em lote
// Foto mínima do reino para navegar: só o que a grade lê. Viaja por
// structuredClone no postMessage; obras/campos/estradas/trilhas são os
// mesmos objetos do save, sem campo novo nem regra paralela.
export interface NavSnapshot {
  worldSeed: string;
  worldSize: GameState["worldSize"];
  startPos: GameState["startPos"];
  homeX: number;
  homeY: number;
  neighborIds: string[];
  regionIds: string[];
  tier: number;
  weather: string;
  season: number;
  buildings: { slotId: string; type: string; x: number; y: number }[];
  fields: { id: string; x: number; y: number; w: number; h: number }[];
  drawings: GameState["drawings"];
  trails: GameState["trails"];
}

export function navSnapshotOf(state: GameState): NavSnapshot {
  return {
    worldSeed: state.worldSeed,
    worldSize: state.worldSize,
    startPos: state.startPos,
    homeX: state.homeX,
    homeY: state.homeY,
    neighborIds: state.neighborIds ?? [],
    regionIds: state.regionIds ?? [],
    tier: state.tier ?? 0,
    weather: state.weather,
    season: state.season,
    buildings: state.buildings.map((b) => ({
      slotId: b.slotId, type: b.type, x: b.x, y: b.y,
    })),
    fields: state.fields.map((f) => ({
      id: f.id, x: f.x, y: f.y, w: f.w, h: f.h,
    })),
    drawings: state.drawings ?? [],
    trails: state.trails ?? [],
  };
}

let navCache: NavGrid | null = null;
function navGridFor(snapshot: NavSnapshot | GameState): NavGrid {
  ensureWorldForState(snapshot as GameState);
  const sig = navSignature(snapshot as GameState);
  if (!navCache || navCache.signature !== sig) {
    navCache = buildNavGrid(snapshot as GameState, navCache ?? undefined);
  }
  return navCache;
}

export interface RouteBatchResult {
  /** Pontos de todas as rotas, [x,y,x,y…], na ordem dos pedidos. */
  packed: Float32Array;
  /** offsets[i]..offsets[i+1] = trecho (em pontos) da rota i. */
  offsets: Uint32Array;
  signature: string;
  ms: number;
  builtChunks: number;
  totalChunks: number;
}

/**
 * Calcula um lote de rotas. `requests` é [fromX,fromY,toX,toY] por
 * pedido, num Float32Array que pode viajar transferível. O resultado
 * volta empacotado do mesmo jeito: nenhuma alocação de objeto por
 * ponto atravessa a fronteira entre threads.
 */
export function computeRoutes(
  snapshot: NavSnapshot, requests: Float32Array,
): RouteBatchResult {
  const t0 = performance.now();
  const grid = navGridFor(snapshot);
  const count = Math.floor(requests.length / 4);
  const offsets = new Uint32Array(count + 1);
  const chunks: Float32Array[] = [];
  let totalPoints = 0;
  for (let i = 0; i < count; i++) {
    const from = { x: requests[i * 4] ?? 0, y: requests[i * 4 + 1] ?? 0 };
    const to = { x: requests[i * 4 + 2] ?? 0, y: requests[i * 4 + 3] ?? 0 };
    const path = findPath(grid, from, to);
    const flat = new Float32Array(path.length * 2);
    for (let j = 0; j < path.length; j++) {
      flat[j * 2] = path[j]?.x ?? to.x;
      flat[j * 2 + 1] = path[j]?.y ?? to.y;
    }
    chunks.push(flat);
    totalPoints += path.length;
    offsets[i + 1] = totalPoints;
  }
  const packed = new Float32Array(totalPoints * 2);
  let at = 0;
  for (const flat of chunks) { packed.set(flat, at); at += flat.length; }
  return {
    packed,
    offsets,
    signature: grid.signature,
    ms: performance.now() - t0,
    builtChunks: navBuiltChunks(grid),
    totalChunks: grid.totalChunks,
  };
}

// ------------------------------------------- raster dos chunks
export interface RasterRequest {
  key: string;
  season: number;
  cellX: number;
  cellY: number;
  cellW: number;
  cellH: number;
  scale: number;
}
export interface RasterResult {
  key: string;
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Pixels de terreno dos chunks pedidos (cor do bioma + relevo +
 * estação, exatamente o worldRasterRegion de sempre). Cada resultado
 * viaja transferível; a thread principal só cola no canvas do chunk e
 * desenha a decoração por cima.
 */
export function computeRasters(
  snapshot: NavSnapshot, requests: RasterRequest[],
): { rasters: RasterResult[]; ms: number } {
  const t0 = performance.now();
  ensureWorldForState(snapshot as GameState);
  const rasters = requests.map((r) => {
    const out = worldRasterRegion(
      WORLD, r.season, r.cellX, r.cellY, r.cellW, r.cellH, r.scale,
    );
    return { key: r.key, width: out.width, height: out.height, data: out.data };
  });
  return { rasters, ms: performance.now() - t0 };
}

export function advanceDays(state: GameState, days: number): AdvanceResult {
  ensureWorldForState(state);
  const wanted = Math.max(0, Math.min(6, Math.floor(days)));
  const messagesByDay: string[][] = [];
  const t0 = performance.now();
  for (let i = 0; i < wanted; i++) {
    messagesByDay.push(tickDay(state));
    // Evento pendente e fim de jogo são pontos de decisão do jogador:
    // o lote para aqui, igual ao laço antigo fazia dia a dia.
    if (state.pendingEvent || state.gameOver) break;
  }
  return {
    state,
    messagesByDay,
    daysApplied: messagesByDay.length,
    tickMs: performance.now() - t0,
  };
}
