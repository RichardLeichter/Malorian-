// Mundo aberto no MAPA DO JOGO: a ponte entre o worldgen determinístico
// (chunks infinitos), a geopolítica (território por chunk) e o desenho
// do mapa principal (Canvas + Pixi compartilham estes planos).
//
// Convenções de coordenada (as mesmas do resto do jogo):
// - ponto do jogo (x, y): origem no continente inicial; a Casa Central
//   fica perto de (700, 470) e o retângulo inicial é
//   [-WORLD_OX, WORLD_W-WORLD_OX) × [-WORLD_OY, WORLD_H-WORLD_OY).
// - chunk (cx, cy): cx = floor((x + WORLD_OX) / 320). Chunk fora do
//   continente inicial tem cx/cy negativo ou além da grade inicial —
//   é aí que o terreno gerado (worldgen) manda, sem teto prático.
// - Nada aqui guarda estado: chunk/feature/assentamento são função pura
//   da seed; o save guarda só diferenças (claims, explorados, obras).

import {
  CAPITAL, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W,
  biomeInfoAt, generatedResourceNodesInChunk, isWaterAt,
  outsideInitialContinent, type ResourceNode,
} from "./data";
import { WORLD_CHUNK, chunkKey, type TileKind } from "./chunk-world";
import {
  generateChunk, parseChunkKey, seedHash,
  type Biome as GeneratedBiome, type GeneratedChunk,
} from "./worldgen";
import type { GeoState } from "./geopolitics";
import { wasmFogAlphaBatch, wasmNumericBatch } from "./wasm-core";

export { chunkKey, parseChunkKey };
export const OPEN_CHUNK = WORLD_CHUNK;

export interface ChunkCoord { cx: number; cy: number }
export interface ChunkRect { x0: number; y0: number; x1: number; y1: number }

export const chunkCoordAt = (x: number, y: number): ChunkCoord => ({
  cx: Math.floor((x + WORLD_OX) / OPEN_CHUNK),
  cy: Math.floor((y + WORLD_OY) / OPEN_CHUNK),
});
export const chunkRect = (cx: number, cy: number): ChunkRect => ({
  x0: cx * OPEN_CHUNK - WORLD_OX,
  y0: cy * OPEN_CHUNK - WORLD_OY,
  x1: (cx + 1) * OPEN_CHUNK - WORLD_OX,
  y1: (cy + 1) * OPEN_CHUNK - WORLD_OY,
});
export const chunkCenter = (cx: number, cy: number) => ({
  x: (cx + 0.5) * OPEN_CHUNK - WORLD_OX,
  y: (cy + 0.5) * OPEN_CHUNK - WORLD_OY,
});
export const initialChunkCols = () => Math.ceil(WORLD_W / OPEN_CHUNK);
export const initialChunkRows = () => Math.ceil(WORLD_H / OPEN_CHUNK);
// Chunk gerado = fora da grade do continente inicial (o terreno dele
// vem do worldgen, não da grade fixa da seed).
export const isGeneratedChunk = (cx: number, cy: number): boolean =>
  cx < 0 || cy < 0 || cx >= initialChunkCols() || cy >= initialChunkRows();
export const isGeneratedPoint = outsideInitialContinent;

// Tile do atlas aprovado (chunk-world) para cada bioma gerado: a mesma
// textura blocada do resto do mapa, sem paleta nova.
export const GENERATED_TILE: Record<GeneratedBiome, TileKind> = {
  planicie: "grama", floresta: "folhas", pantano: "pantano",
  deserto: "deserto", tundra: "neve", montanha: "pedra",
  costa: "areia", oceano: "agua",
};

// Hash determinístico local (seed + chunk + índice + canal), no mesmo
// espírito do worldgen: mesma entrada, mesma feature, qualquer ordem.
function featureHash(seed: string, cx: number, cy: number, i: number, salt: number): number {
  let h = (seedHash(seed) ^ Math.imul(salt + 1, 0x9e3779b1)) | 0;
  const mix = (v: number) => {
    h ^= v | 0;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
  };
  mix(cx); mix(cy); mix(i);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

export type GeneratedFeatureKind =
  | "arvore" | "pinheiro" | "rocha" | "pico" | "arbusto"
  | "junco" | "duna" | "casa-assentamento";
export interface GeneratedFeature {
  kind: GeneratedFeatureKind;
  x: number; y: number;
  r: number; // raio/tamanho visual (unidades do mundo)
  v: number; // variação determinística 0..1
}

export interface GeneratedChunkPlan {
  cx: number; cy: number; key: string;
  rect: ChunkRect;
  generated: boolean; // fora do continente inicial
  chunk: GeneratedChunk; // bioma/rio/recursos/assentamento do worldgen
  tile: TileKind;
  features: GeneratedFeature[]; // árvores/picos/casas do assentamento
  nodes: ResourceNode[]; // pontos mineráveis/coletáveis do chunk
}

// Plano completo e determinístico de um chunk para o mapa principal:
// terreno (bioma/rio/montanha), decoração viva e assentamento nascem
// da seed; quem desenha só pinta o plano (bake por chunk, com culling).
export function generatedChunkPlan(seed: string, cx: number, cy: number): GeneratedChunkPlan {
  const chunk = generateChunk(seed, cx, cy);
  const rect = chunkRect(cx, cy);
  const features: GeneratedFeature[] = [];
  const put = (
    kind: GeneratedFeatureKind, count: number, rMin: number, rMax: number, salt: number,
  ) => {
    for (let i = 0; i < count; i++) {
      const fx = featureHash(seed, cx, cy, i, salt);
      const fy = featureHash(seed, cx, cy, i, salt + 1);
      const x = rect.x0 + 18 + fx * (OPEN_CHUNK - 36);
      const y = rect.y0 + 18 + fy * (OPEN_CHUNK - 36);
      if (isWaterAt(x, y, 4)) continue; // nada nasce dentro do rio/mar
      const v = featureHash(seed, cx, cy, i, salt + 2);
      features.push({ kind, x, y, r: rMin + v * (rMax - rMin), v });
    }
  };
  // densidade pela riqueza do chunk (worldgen): floresta cheia de
  // árvore, montanha cheia de pico/rocha, deserto de duna — o bioma
  // que o jogador vê é o bioma que ele pode trabalhar.
  const res = chunk.resources;
  switch (chunk.biome) {
    case "floresta":
      put("arvore", Math.round(10 + res.madeira / 6), 13, 22, 11);
      put("arbusto", 6, 5, 11, 21);
      break;
    case "planicie":
      put("arvore", Math.round(2 + res.madeira / 18), 12, 20, 11);
      put("arbusto", 7, 5, 11, 21);
      break;
    case "pantano":
      put("arvore", 6, 12, 19, 11);
      put("junco", 12, 5, 9, 31);
      break;
    case "montanha":
      put("pico", Math.round(5 + res.pedra / 14), 26, 48, 41);
      put("rocha", 8, 5, 12, 51);
      put("pinheiro", 4, 12, 19, 61);
      break;
    case "tundra":
      put("pinheiro", 7, 12, 20, 61);
      put("rocha", 6, 5, 11, 51);
      break;
    case "deserto":
      put("duna", 7, 26, 62, 71);
      put("rocha", 4, 5, 10, 51);
      break;
    case "costa":
      put("junco", 6, 5, 9, 31);
      put("arbusto", 4, 5, 10, 21);
      break;
    case "oceano":
      break;
  }
  // Assentamento gerado: casas em anel ao redor do centro do chunk,
  // quantidade pelo tipo (reino > vila > acampamento). Posição é da
  // seed — o save só guarda que o chunk foi descoberto/reivindicado.
  if (chunk.settlement) {
    const center = chunkCenter(cx, cy);
    const houses = chunk.settlement.type === "reino" ? 12
      : chunk.settlement.type === "vila" ? 8 : 4;
    for (let i = 0; i < houses; i++) {
      const ang = featureHash(seed, cx, cy, i, 91) * Math.PI * 2;
      const rad = 34 + featureHash(seed, cx, cy, i, 92) * 74;
      const x = center.x + Math.cos(ang) * rad;
      const y = center.y + Math.sin(ang) * rad * 0.86;
      if (isWaterAt(x, y, 8)) continue;
      features.push({
        kind: "casa-assentamento", x, y,
        r: 15 + featureHash(seed, cx, cy, i, 93) * 7,
        v: featureHash(seed, cx, cy, i, 94),
      });
    }
  }
  features.sort((a, b) => a.y - b.y);
  return {
    cx, cy, key: chunkKey(cx, cy), rect,
    generated: isGeneratedChunk(cx, cy),
    chunk, tile: GENERATED_TILE[chunk.biome],
    features,
    nodes: generatedResourceNodesInChunk(cx, cy),
  };
}

// ------------------------------------------------------- território
export interface TerritoryPaint {
  key: string; cx: number; cy: number;
  x: number; y: number; w: number; h: number;
  owner: string; color: string; isPlayer: boolean;
  // lados onde o vizinho é de outro dono (ou de ninguém): é onde a
  // fronteira é desenhada forte; interior fica só com o véu de cor.
  border: { n: boolean; s: boolean; e: boolean; w: boolean };
}
// Retângulos de território para pintar no mapa principal (e no mapa
// grande), com culling pela vista: custo é da tela, não do território.
export function territoryPaint(
  geo: GeoState | undefined, playerId: string,
  view?: ChunkRect,
): TerritoryPaint[] {
  if (!geo) return [];
  const out: TerritoryPaint[] = [];
  for (const [key, claim] of Object.entries(geo.claims)) {
    const parsed = parseChunkKey(key);
    if (!parsed) continue;
    const rect = chunkRect(parsed.cx, parsed.cy);
    if (view && (rect.x1 < view.x0 || rect.x0 > view.x1
      || rect.y1 < view.y0 || rect.y0 > view.y1)) continue;
    const ownerAt = (dx: number, dy: number) =>
      geo.claims[chunkKey(parsed.cx + dx, parsed.cy + dy)]?.owner;
    out.push({
      key, cx: parsed.cx, cy: parsed.cy,
      x: rect.x0, y: rect.y0, w: OPEN_CHUNK, h: OPEN_CHUNK,
      owner: claim.owner,
      color: geo.kingdoms[claim.owner]?.color ?? "#4e9b3a",
      isPlayer: claim.owner === playerId,
      border: {
        n: ownerAt(0, -1) !== claim.owner,
        s: ownerAt(0, 1) !== claim.owner,
        e: ownerAt(1, 0) !== claim.owner,
        w: ownerAt(-1, 0) !== claim.owner,
      },
    });
  }
  out.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  return out;
}

// ------------------------------------------------------------- névoa
// Névoa densa estilo Silent Hill rodeando o conhecido: além do
// território explorado/estradas ela esconde o não gerado — e o que
// está além dela nem é gerado nem desenhado (culling de verdade, é
// desempenho e mistério ao mesmo tempo). O raio ao redor da capital
// cresce com a era da cidade; estrada conectada, chunk reivindicado/
// explorado, obra e aldeia furam a névoa no próprio entorno. Expandir
// é o que faz a névoa recuar.
export const FOG_RADIUS_BY_TIER = [540, 700, 880, 1100, 1360, 1660] as const;
export const FOG_ROAD_RADIUS = 300;
export const FOG_CHUNK_RADIUS = 310;
export const FOG_BUILDING_RADIUS = 270;
export const FOG_BAND = 340; // largura da transição (claro -> denso)

export function fogRadiusForTier(tier: number, territoryChunks = 0): number {
  const rust = wasmNumericBatch(7, [tier, territoryChunks], 1);
  if (rust) return rust[0]!;
  const base = FOG_RADIUS_BY_TIER[
    Math.max(0, Math.min(FOG_RADIUS_BY_TIER.length - 1, Math.floor(tier) || 0))
  ]!;
  // território grande empurra a névoa um pouco mais (teto honesto:
  // quem manda longe é estrada, não o tamanho do reino no papel)
  return base + Math.min(240, Math.sqrt(Math.max(0, territoryChunks)) * 22);
}

export interface FogSource { x: number; y: number; r: number }
export interface FogStateLike {
  tier?: number;
  geo?: GeoState;
  exploredChunks?: Record<string, unknown>;
  drawings?: { kind: string; points: [number, number][] }[];
  buildings?: { x: number; y: number }[];
  fields?: { x: number; y: number; w: number; h: number }[];
}
// Fontes de "conhecido" que furam a névoa. Estrada vira corredor
// (amostras ao longo do traço); chunk explorado/reivindicado vira
// disco no centro dele; obra/campo, disco no próprio lugar.
export function fogSources(s: FogStateLike, playerId = "coroa"): FogSource[] {
  const claims = s.geo?.claims ?? {};
  const territory = Object.values(claims)
    .filter((c) => c.owner === playerId).length;
  const out: FogSource[] = [{
    x: CAPITAL.x, y: CAPITAL.y,
    r: fogRadiusForTier(s.tier ?? 0, territory),
  }];
  const seenChunks = new Set<string>();
  const addChunk = (key: string) => {
    if (seenChunks.has(key)) return;
    const parsed = parseChunkKey(key);
    if (!parsed) return;
    seenChunks.add(key);
    const center = chunkCenter(parsed.cx, parsed.cy);
    out.push({ x: center.x, y: center.y, r: FOG_CHUNK_RADIUS });
  };
  for (const key of Object.keys(s.exploredChunks ?? {})) addChunk(key);
  for (const [key, claim] of Object.entries(claims)) {
    if (claim.owner === playerId) addChunk(key);
  }
  for (const d of s.drawings ?? []) {
    if (d.kind !== "estrada") continue;
    for (let i = 0; i + 1 < d.points.length; i++) {
      const [ax, ay] = d.points[i]!, [bx, by] = d.points[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 170));
      for (let k = 0; k <= steps; k++) {
        out.push({
          x: ax + ((bx - ax) * k) / steps,
          y: ay + ((by - ay) * k) / steps,
          r: FOG_ROAD_RADIUS,
        });
      }
    }
  }
  for (const b of s.buildings ?? []) {
    out.push({ x: b.x, y: b.y, r: FOG_BUILDING_RADIUS });
  }
  for (const f of s.fields ?? []) {
    out.push({
      x: f.x + f.w / 2, y: f.y + f.h / 2,
      r: Math.max(FOG_BUILDING_RADIUS, Math.max(f.w, f.h) / 2 + 120),
    });
  }
  return out;
}
const smooth01 = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};
// Alfa da névoa num ponto: 0 dentro do conhecido, 1 além da faixa de
// transição. É a função que o desenho (gradiente) e os testes leem.
export function fogAlphaAt(x: number, y: number, sources: FogSource[]): number {
  const rust = wasmFogAlphaBatch(
    [x, y], sources.flatMap((src) => [src.x, src.y, src.r]),
  );
  if (rust) return rust[0]!;
  let alpha = 1;
  for (const src of sources) {
    const d = Math.hypot(x - src.x, y - src.y);
    const a = smooth01((d - (src.r - FOG_BAND / 2)) / FOG_BAND);
    if (a < alpha) alpha = a;
    if (alpha <= 0) break;
  }
  return alpha;
}
// Chunk vale gerar/desenhar? Só se encosta no conhecido (centro dentro
// do raio + meia diagonal do chunk). Além da névoa: nem bake, nem
// geração de feature, nem entidade — a névoa cobre e pronto.
export function chunkRevealedByFog(
  cx: number, cy: number, sources: FogSource[],
): boolean {
  const center = chunkCenter(cx, cy);
  const reach = (OPEN_CHUNK / 2) * Math.SQRT2;
  return sources.some((src) =>
    Math.hypot(center.x - src.x, center.y - src.y) <= src.r + reach);
}
// Bioma de exibição de um ponto gerado (atalho legível para testes/UI).
export const generatedBiomeNameAt = (x: number, y: number): string =>
  biomeInfoAt(x, y).name;
