// Cena top-down animada em canvas: capital ao redor da Grande
// Cisterna, campos que crescem estágio a estágio e NPCs que executam
// as ordens do jogador (plantar, colher, construir, patrulhar...).
//
// Direção de arte: ESTILO VISUAL ORIGINAL do Maloria (volta ao
// original de maloria-original/.../client/src/game/render.ts) —
// mundo de blocos estilo Minecraft visto de cima: terreno em
// células quadradas com tom próprio, NPCs, árvores, bichos e obras
// de modelos quadrados (cabeça, tronco e copa em cubos, telhado em
// degraus), paleta naturalista (verde de campo, terra e areia
// quentes, água azul), sombras que giram com o sol ao longo do dia
// e tochas acesas à noite. Nada de vetorial redondo, pergaminho,
// pixel novo ou imagem gerada: tudo que nasceu depois (44 obras,
// Casa Central por era, profissões/idades/patentes, animais e
// filhotes, 15 minérios, cavernas/ruínas, pontes, cercas/muros com
// portões, carroças/caravanas/barco, campos por fase, clima/noite/
// tochas, rio que muda) é desenhado nessa mesma gramática de bloco.
// Melhorias mantidas: Pixi por bake deste mesmo desenho, governador
// adaptativo, cache com teto, culling/LOD, cercado manda no rebanho,
// grade alinhada, WORLD_SCALE, zoom tablet/PC e animações contínuas
// sem salto (a matemática de fase vem de parchment.ts; a paleta e
// as formas NÃO — moram aqui, nas tabelas ORIGINAIS abaixo).

import { CAPITAL, CONTINENTS, CORE_H, CORE_W, LAKE as LAKE_DEF, NEIGHBORS, REGIONS, RIVERS, WORLD, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W, activeNeighbors, activeRegions, biomeInfoAt, buildingById, climateAt, cropById, isWaterAt, pathRuns, threatById, RESOURCE_NODE_LABELS, caves, oreDef, type OreId, type ResourceNode } from "./data";
import { FELLED_TREE_CAP, SAPLING_MATURE_DAYS, connectedRoadIds, coverageSources, distToRoads, enclosuresOf, exploredAt, extractionDemand, fertilityAt, herdTotal, herdWaitingTotal, houseFamily, houseShelterCap, isDiscovered, isSupplied, islandAccess, nodeDepleted, plantSapling, riverState as engineRiverState, shelterInfo, supplySources, treeKey, wellFlow, wellFrozen, worldResourceNodes, PLAYER_KINGDOM, ZONE_LABELS, type GameState, type ZoneKind } from "./engine";
import { PathCache, buildNavGrid, canStand, isOnBridge, isWalkable, navBuiltChunks, navCostAtPoint, navSignature, nearRoad, type NavGrid, type PathPoint } from "./pathfinding";
import { navSnapshotOf } from "./sim-core";
import { FrameBakeBudget, chunkLodForScale, keepByHash, tileHash, zoomOutPolicy } from "./chunk-world";
import { SCENE_FLAG_FORCE, initWasmCore, wasmReady, wasmSceneCollect } from "./wasm-core";
import {
  chunkRevealedByFog, fogAlphaAt, fogSources, generatedChunkPlan,
  isGeneratedChunk, territoryPaint,
  type FogSource, type GeneratedFeature,
} from "./open-world";
export { zoomOutPolicy, DirtyChunks, ByteLru, TILE_KINDS, tilePixel, atlasUv, FrameBakeBudget, chunkLodForScale } from "./chunk-world";
import { requestRoutes } from "./sim-client";
import {
BUILD_GRID_STEP, ChunkStreamer, LOD_NAMES, ParticlePool,
ReservationBook, SpatialHash, cameraZoomLimits, clampZoom, gridLinesInRange,
hash01, lodForScale, packRgb, pointInPolygon, pointInView, rectInView,
simTierFor, snapToBuildGrid, SIM_STEP, utilityScore, unpackRgbCss,
visualHerdCount, type LodTier, type ParticleKind, type QualityMode,
type StreamerStats, type ViewRect, type ZoomLimits,
} from "./engine-core";
// De parchment.ts só a matemática que não é estilo: fase contínua
// de animação/correnteza/clima, hash determinístico e resolução de
// bake (performance/nitidez). Paleta, formas e helpers de desenho
// são os originais, definidos neste arquivo.
import {
  chunkBakeScale, currentMark, currentMarkCount, cycleEnvelope,
  hexRgb, paperHash, poseBucketPhase, smoothStep01,
  spriteResolutionForZoom, weatherPhase,
} from "./parchment";
export {
  BAKE_SCALE, BUILDING_SPRITE_AUDIT, NPC_SPRITE_AUDIT,
  ANIMAL_SPRITE_AUDIT, ORE_SPRITE_AUDIT, NATURE_SPRITE_AUDIT,
  chunkBakeScale, spriteResolutionForZoom,
} from "./parchment";
export type { QualityMode };

export type Role = "agricultor" | "lenhador" | "mineiro" | "construtor" | "ferreiro" | "escriba" | "sacerdote" | "comerciante" | "soldado" | "morador" | "crianca" | "vaqueiro" | "pescador";
export type MapLayer = "nenhuma" | "fertilidade" | "cobertura" | "felicidade" | "floresta" | "logistica" | "recursos";
export interface AgentInfo {
  id: string; role: Role; mode: Agent["mode"]; carry: boolean;
  name: string; doing: string; needs: string; x: number; y: number;
}
interface Agent {
  id: string;
  role: Role; x: number; y: number; tx: number; ty: number;
  mode: "walk" | "work" | "idle"; timer: number; phase: number;
  color: string; skin: string; hair: string; carry: boolean;
  carryKind: "tabua" | "pedra" | "cesta" | "tora" | "balde" | null;
  home: { x: number; y: number }; speed: number; returning: boolean;
  // abrigo da noite: casa própria, Casa Central, taverna ou celeiro.
  // inside = entrou pela porta e sumiu do mapa (dormindo lá dentro).
  homeKind: "casa" | "central" | "taverna" | "celeiro";
  homeId: string | null;
  inside: boolean;
  enterOnArrive: boolean;
  sleepDoor: { x: number; y: number } | null;
  wakeHour: number; wakeDelay: number;
  dir: 1 | -1; seed: number;
  path: PathPoint[]; pathIdx: number; workAfterWalk: boolean;
  // rota pedida ao Worker e ainda não entregue: espera parado (nunca
  // anda em linha reta por cima do rio enquanto a rota não chega)
  routeSeq: number; routePending: boolean;
  stuckT: number; lastX: number; lastY: number; repathT: number;
  taskLabel: string; workSiteId: string | null;
  energy: number; // 0..1 cansaço: trabalho gasta, descanso/taverna devolve
  skill: number; // 0.8..1.25 habilidade no ofício (urgência chama os bons)
  reserveKey: string | null; // alvo reservado (árvore, vaga, obra…)
  stuckStage: number; // recuperação de preso em estágios, sem teleporte
  simDebt: number; // tempo acumulado quando longe da câmera (chunk frio)
  emote: string; emoteT: number; // balãozinho de humor (♥ ♪ ! z…)
  // aparência própria: cada pessoa tem altura, corpo, cabelo e roupa seus
  pants: string; heightK: number; buildK: number;
  hairStyle: number; beard: boolean; dress: boolean; apron: boolean;
  // floresta viva: árvore que este lenhador está derrubando (cai de
  // verdade ao terminar) ou plantando, com lascas e muda no fim
  treeJob: { x: number; y: number; r: number; pine: boolean; v: number; planted: boolean } | null;
  trailMark: string; // última célula de trilha desgastada por este aldeão
  // fase 2: patente do soldado (só se soldierRanks existir no estado)
  // e geração visual (criança/velho vindos de people, quando houver)
  rank: SoldierRank | null;
  ageKind: "crianca" | "adulto" | "velho";
}

const INK = "rgba(74,52,32,0.55)";
const INK_SOFT = "rgba(74,52,32,0.28)";
// Um sol só para o mapa inteiro (o Sol Moribundo, a nordeste): toda sombra
// cai para sudoeste, na mesma direção e com o mesmo achatamento — árvore,
// casa, pessoa e ponte concordam sobre onde está a luz.
// A sombra nasce do sol de verdade: de manhã aponta para oeste e é
// longa, ao meio-dia encolhe, à tarde aponta para leste; à noite, a
// lua deixa uma sombra fraca. Quem atualiza é o quadro (dayProgress).

const ROLE_COLORS: Record<Role, string[]> = {
  agricultor: ["#7a9a3f", "#8aa64a", "#6b8c35", "#9a8c3f"],
  lenhador: ["#8a5a34", "#7d4f2c", "#96683c"],
  mineiro: ["#6a6a78", "#5d5d6e", "#75758a"],
  construtor: ["#c06a3a", "#a85b3a", "#b87448"],
  ferreiro: ["#4a3a34", "#5d4038", "#3e3430"],
  escriba: ["#4a5d9a", "#5468a8", "#3f5078"],
  sacerdote: ["#f0e4c4", "#e8dcc0", "#e2d2ac"],
  comerciante: ["#9d4a72", "#b06a3a", "#3f8a8a", "#7a4a9d"],
  soldado: ["#a83232", "#982c2c", "#8a3434"],
  morador: ["#b08a5a", "#8a7aa8", "#5f9680", "#c08a6a", "#7a94b8"],
  crianca: ["#e0b84a", "#6ab0d8", "#e08aa0", "#8ac86a"],
  vaqueiro: ["#a86a3a", "#8a5a34", "#b87a48", "#7d4f2c"],
  pescador: ["#3f7a8a", "#4a8a9a", "#35707e", "#5d94a4"],
};
const SKINS = ["#f0c9a0", "#e8b88a", "#c98a5a", "#9a6540", "#7a4a2c"];
const HAIRS = ["#3a2a1c", "#5d4028", "#8a6a3a", "#c9a86a", "#2c2c2c", "#9a9a9a"];

function mulberry(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function mixColor(c1: string, c2: string, t: number): string {
  // aceita hex e o próprio rgb() de saída (misturar mistura não vira NaN)
  const p = (c: string) => c.startsWith("rgb")
    ? (c.match(/\d+/g) ?? []).slice(0, 3).map(Number)
    : [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const [r1, g1, b1] = p(c1); const [r2, g2, b2] = p(c2);
  return `rgb(${Math.round(lerp(r1 ?? 0, r2 ?? 0, t))},${Math.round(lerp(g1 ?? 0, g2 ?? 0, t))},${Math.round(lerp(b1 ?? 0, b2 ?? 0, t))})`;
}


// ------------------------------------ paleta e formas ORIGINAIS
// Valores copiados do render/data originais (biomas, rio, parede,
// pedra, madeira, telha). Quem desenha usa estas tabelas — nunca a
// paleta vetorial/pergaminho de parchment.ts, mesmo que data.ts
// ainda espelhe cores daquela fase (telhado/cultura/bioma têm
// tabela local aqui e vencem no desenho do mapa).
export const ORIGINAL_PALETTE = {
  paper: "#f2ead8",
  paperLight: "#fff6dc",
  paperDark: "#e8dcc0",
  ink: "#4a3826",
  inkSoft: "rgba(74,52,32,0.55)",
  inkFaint: "rgba(74,52,32,0.28)",
  inkLine: "rgba(74,52,32,0.55)",
  wallCream: "#f2e4c0",
  wallShade: "#e6d2a8",
  stone: "#9a8f7c",
  stoneLight: "#b8a888",
  stoneDark: "#7d7260",
  timber: "#7d5a36",
  timberDark: "#54391f",
  terracotta: "#a85b3a",
  terracottaDark: "#8a4a3a",
  terracottaLight: "#c06a3a",
  straw: "#e0c06a",
  slate: "#4a5d8a",
  slateDark: "#3f5078",
  copperRoof: "#3d7a8a",
  moss: "#6fa843",
  mossDark: "#4f7f3e",
  mossLight: "#9cc45e",
  turquoise: "#4da3b8",
  turquoiseLight: "#79c2cf",
  turquoiseDeep: "#2f7f9c",
  foam: "rgba(255,255,255,0.55)",
  road: "#dec493",
  roadEdge: "#a8885a",
  soil: "#8a5f36",
  gold: "#e8b84a",
} as const;
const ORIG = ORIGINAL_PALETTE;
// Contorno/linha do original: tinta marrom translúcida fina, nunca
// o contorno uniforme grosso da fase vetorial.
export const ORIGINAL_LINE = {
  outline: "rgba(43,30,18,0.4)",
  outlineWidth: 1,
  outlineMin: 0.8,
  outlineMax: 1.2,
  grass: "#9cc45e",
  grassDark: "#6fa843",
  pine: "#26543a",
  mountain: "#a89c88",
  mountainShade: "#9a8f7c",
  snow: "#f2f0e4",
} as const;
// Biomas na cor original de data.ts (o terreno nasce daqui).
export const TERRAIN_PAINT: Record<string, string> = {
  oceano: "#2e7086", praia: "#eed9a4", rio: "#4a96ad", lago: "#5aa4b4",
  delta: "#8fca62", pradaria: "#9cc45e", floresta: "#5d9440",
  "floresta-antiga": "#43763a", taiga: "#4a7a5e", selva: "#3f8a44",
  savana: "#d8c078", deserto: "#eccf92", pantano: "#7d9a6a",
  colinas: "#84b84e", montanha: "#a89c88", "picos-gelados": "#eef0e6",
  tundra: "#b4bda0",
};
// Água original: rasa turquesa, meio, canal profundo, areia da margem.
export const WATER_PAINT = {
  deep: "#1e5c7a", mid: "#549eb2", shallow: "#74b8bc",
  foam: "rgba(255,255,255,0.55)", sand: "#eed9a4", wetSand: "#d8c49c",
  ink: "rgba(74,52,32,0.28)",
} as const;
// Telhado original de cada obra (36 do catálogo original; as 8
// novas na mesma família de cor: galpão terracota de celeiro,
// joalheria roxa de tecelagem, estábulo madeira de lenhadora,
// fundição ferro escuro, treinamento quartel, fonte água de poço,
// escola azul de biblioteca, portão pedra de torre).
const ORIGINAL_ROOF: Record<string, string> = {
  casa: "#a85b3a", poco: "#4a7a8a", "barril-chuva": "#7a9ab8",
  "cisterna-chuva": "#3d7a8a", patio: "#96754a", lenhadora: "#6e4f30",
  pedreira: "#8a8274", serraria: "#96754a", taverna: "#8a4a3a",
  celeiro: "#8a6a35", armazem: "#7a6248", mercado: "#b7791f",
  quartel: "#6e4a3a", templo: "#c9a227", oficina: "#5d5d66",
  canais: "#2e6f7e", aqueduto: "#3d7a8a", muralha: "#7a7268",
  estufa: "#7fae9c", hospital: "#d8cfc0", moinho: "#96754a",
  biblioteca: "#4a5d8a", porto: "#3a6a7a", curral: "#8a6a45",
  queijaria: "#d8b84a", torre: "#6e6258", forja: "#5a4632",
  ferraria: "#4a4a52", padaria: "#c98a4a", cervejaria: "#a8742c",
  tecelagem: "#7a4a72", farol: "#b83a32", espantalho: "#e0c06a",
  composteira: "#7a9a4a", colmeia: "#e8b84a", "caixa-entregas": "#b06a3a",
  "fazenda-galpao": "#8a4a3a", joalheria: "#7a4a72", estabulo: "#6e4f30",
  fundicao: "#4a4a52", "centro-treinamento": "#6e4a3a",
  "praca-fonte": "#4a7a8a", escola: "#4a5d8a", "portao-muralha": "#6e6258",
  "posto-fronteira": "#8a6844", "casa-moeda": "#b08d4a",
};
export const originalRoofOf = (type: string, fallback = "#a85b3a"): string =>
  ORIGINAL_ROOF[type] ?? fallback;
// Cultura jovem/madura nas cores originais de data.ts.
export const ORIGINAL_CROP: Record<string, { young: string; ripe: string }> = {
  trigo: { young: "#7fae4c", ripe: "#d9a441" },
  cevada: { young: "#8fbf5a", ripe: "#c9b458" },
  milho: { young: "#5d9c46", ripe: "#e0b73c" },
  legumes: { young: "#4e8f3e", ripe: "#7a9a3a" },
  vinhedo: { young: "#5c7a3d", ripe: "#7d4a63" },
  ervas: { young: "#6fae7a", ripe: "#a8c686" },
  pastagem: { young: "#86b45e", ripe: "#b5b06a" },
  arroz: { young: "#7ec86a", ripe: "#e8d98a" },
  batata: { young: "#6a9a4e", ripe: "#a8885a" },
  mandioca: { young: "#5d8f52", ripe: "#8a7a4a" },
  sorgo: { young: "#8aa854", ripe: "#c97a3a" },
  algodao: { young: "#6f9a52", ripe: "#f2ead8" },
  cana: { young: "#6fae4e", ripe: "#b8c86a" },
  cafe: { young: "#3f7a42", ripe: "#a83a32" },
  olival: { young: "#7a9a72", ripe: "#5d6e3a" },
  girassol: { young: "#6a9a46", ripe: "#e8b84a" },
  tamaras: { young: "#5d9a5e", ripe: "#d98a3a" },
};

// Cor como ela é (sem saturar): o original mistura com branco para
// o topo do bloco e com marrom escuro para o lado na sombra.
export const flatColor = (color: string): string => color;
export const flatShade = (color: string, k = 0.24): string =>
  color.startsWith("#") || color.startsWith("rgb")
    ? mixColor(color, "#1e1408", clamp(k, 0, 0.7)) : color;
export const flatTint = (color: string, k = 0.28): string =>
  color.startsWith("#") || color.startsWith("rgb")
    ? mixColor(color, "#ffffff", clamp(k, 0, 0.7)) : color;

type Ctx2 = CanvasRenderingContext2D;
// Bloco solto (mesma gramática do Renderer.box): topo claro, frente,
// lado direito na sombra, contorno fino marrom.
export function boxRect(ctx: Ctx2, x: number, y: number, w: number, h: number,
  color: string, depth = 3) {
  if (w <= 0 || h <= 0) return;
  ctx.fillStyle = mixColor(color, "#ffffff", 0.22);
  ctx.fillRect(x, y - depth, w, depth);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = mixColor(color, "#1e1408", 0.26);
  const side = Math.max(2, w * 0.2);
  ctx.fillRect(x + w - side, y, side, h);
  ctx.strokeStyle = "rgba(43,30,18,0.4)";
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y - depth + 0.5, w - 1, h + depth - 1);
}
// Polígono de retas (sem curva de blob): forma de bloco/poligonal.
export function blobPath(ctx: Ctx2, pts: [number, number][]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.closePath();
}
// Forma cheia original: frente + lado direito na sombra recortado
// na silhueta + contorno fino. Serve tronco/vestido/manto/capa e
// qualquer item novo sem virar gota redonda vetorial.
export function washBlob(ctx: Ctx2, pts: [number, number][], color: string,
  _seed = 0, ink = 1.5) {
  if (pts.length < 2) return;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const y0 = Math.min(...ys), y1 = Math.max(...ys);
  ctx.fillStyle = color;
  blobPath(ctx, pts);
  ctx.fill();
  ctx.save();
  blobPath(ctx, pts);
  ctx.clip();
  ctx.fillStyle = "rgba(30,20,8,0.20)"; // lado na sombra do bloco
  ctx.fillRect(x1 - Math.max(2, (x1 - x0) * 0.22), y0, (x1 - x0) * 0.22, y1 - y0);
  ctx.fillStyle = "rgba(255,246,220,0.16)"; // luz do topo
  ctx.fillRect(x0, y0, x1 - x0, Math.max(1.4, (y1 - y0) * 0.14));
  ctx.restore();
  if (ink > 0) {
    blobPath(ctx, pts);
    ctx.strokeStyle = "rgba(43,30,18,0.4)";
    ctx.lineWidth = 1;
    ctx.lineJoin = "miter";
    ctx.stroke();
  }
}
// Elipse do original (olho, focinho, carga, mancha): cheia, sombra
// à direita, contorno fino — sem saturar a cor.
export function washEllipse(ctx: Ctx2, x: number, y: number, rx: number,
  ry: number, color: string, rot = 0, _seed = 0, ink = 1.4) {
  const path = () => {
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot, 0, Math.PI * 2);
  };
  ctx.fillStyle = color;
  path();
  ctx.fill();
  if (rx >= 3.5) {
    ctx.save();
    path();
    ctx.clip();
    ctx.fillStyle = "rgba(30,20,8,0.16)";
    ctx.fillRect(x + rx * 0.45, y - ry, rx * 0.6, ry * 2);
    ctx.restore();
  }
  if (ink > 0) {
    path();
    ctx.strokeStyle = "rgba(43,30,18,0.4)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}
// Membro/cabo como traço de ponta quadrada (perna/braço de bloco),
// sem halo de contorno grosso.
export function capsule(ctx: Ctx2, x1: number, y1: number, x2: number,
  y2: number, width: number, color: string, ink = true) {
  ctx.lineCap = "square";
  if (ink) {
    ctx.strokeStyle = "rgba(43,30,18,0.32)";
    ctx.lineWidth = width + 1.4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}
// Contorno fino original.
export function inkOutline(ctx: Ctx2, width = 1.2, _alpha = 0.45) {
  ctx.strokeStyle = "rgba(43,30,18,0.45)";
  ctx.lineWidth = Math.max(0.8, Math.min(1.2, width));
  ctx.lineJoin = "miter";
  ctx.lineCap = "square";
  ctx.stroke();
}
// Parede de bloco: reboco quadrado, lado na sombra, enxaimel de
// madeira (ou fiadas de pedra) e contorno fino — sem canto redondo.
export function creamWall(ctx: Ctx2, x: number, y: number, w: number,
  h: number, fill: string = ORIG.wallCream, timber = true) {
  const wall = fill === "#fff3d6" ? ORIG.wallCream : fill;
  boxRect(ctx, x, y, w, h, wall, 3);
  if (timber) {
    ctx.strokeStyle = "rgba(110,74,44,0.55)";
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x + 3, y + 3); ctx.lineTo(x + 3, y + h - 3);
    ctx.moveTo(x + w - 3, y + 3); ctx.lineTo(x + w - 3, y + h - 3);
    ctx.moveTo(x + 3, y + h * 0.52); ctx.lineTo(x + w - 3, y + h * 0.52);
    const posts = Math.max(1, Math.round(w / 34));
    for (let i = 1; i < posts; i++) {
      const px = x + (w / posts) * i;
      ctx.moveTo(px, y + 3); ctx.lineTo(px, y + h - 3);
    }
    ctx.stroke();
  } else {
    ctx.strokeStyle = "rgba(110,90,64,0.45)";
    ctx.lineWidth = 1.2;
    const rows = Math.max(2, Math.min(4, Math.round(h / 11)));
    ctx.beginPath();
    for (let i = 1; i < rows; i++) {
      const yy = y + (h / rows) * i;
      ctx.moveTo(x + 2, yy); ctx.lineTo(x + w - 2, yy);
      for (let fx = (i % 2) * 10 + 12; fx < w - 5; fx += 20) {
        ctx.moveTo(x + fx, yy - h / rows + 1);
        ctx.lineTo(x + fx, yy - 1);
      }
    }
    ctx.stroke();
  }
}
// Telhado em três degraus de bloco (casa/obra do original), com
// telhas quadradinhas no degrau de baixo. Palha ganha fios retos;
// pedra/ardósia/cobre mudam só o tom das juntas quadradas.
export function roofSlope(ctx: Ctx2, cx: number, ridgeY: number,
  eaveY: number, ridgeHalf: number, eaveHalf: number, color: string,
  style: string) {
  const rise = Math.max(6, eaveY - ridgeY);
  const stepH = rise / 3;
  const halfAt = (f: number) => eaveHalf + (ridgeHalf - eaveHalf) * f;
  boxRect(ctx, cx - eaveHalf, eaveY - stepH, eaveHalf * 2, stepH + 2,
    mixColor(color, "#4a2c18", 0.2), 4);
  const midHalf = halfAt(0.42);
  boxRect(ctx, cx - midHalf, eaveY - stepH * 2, midHalf * 2, stepH + 2,
    color, 4);
  const topHalf = Math.max(ridgeHalf, halfAt(0.78));
  boxRect(ctx, cx - topHalf, ridgeY + stepH * 0.18, topHalf * 2,
    stepH + 2, mixColor(color, "#ffffff", 0.1), 4);
  if (style === "palha") {
    ctx.fillStyle = "rgba(122,90,40,0.4)";
    for (let fx = -eaveHalf + 4; fx < eaveHalf - 3; fx += 7) {
      ctx.fillRect(cx + fx, eaveY - stepH + 2, 2.2, stepH - 2);
    }
  } else {
    ctx.fillStyle = "rgba(80,44,24,0.32)";
    const tiles = Math.max(3, Math.min(9, Math.round(eaveHalf / 9)));
    for (let i = 0; i < tiles; i++) {
      ctx.fillRect(cx - eaveHalf + 4 + i * ((eaveHalf * 2 - 8) / tiles),
        eaveY - stepH + 3, 5.4, 4);
    }
  }
}
// Rocha em degraus de bloco (cinza-marrom do original), cascalho
// quadradinho determinístico — sem face vetorial nem musgo chapado.
export function inkRock(ctx: Ctx2, x: number, y: number, w: number,
  h: number, base: string = ORIG.stone, seed = 0) {
  const rock = ["#9a8f7c", "#8a8274", "#7d7260", "#b8a888"].includes(base)
    ? "#a89c88" : base;
  const layers = 3;
  for (let i = 0; i < layers; i++) {
    const f = i / layers;
    const lw = w * (1 - f * 0.52);
    const ly = y - (h / layers) * (i + 1);
    boxRect(ctx, x - lw / 2, ly, lw, h / layers + 1.5,
      i % 2 ? mixColor(rock, "#5d5244", 0.18) : rock, 3.4);
  }
  ctx.fillStyle = "rgba(90,80,64,0.35)";
  for (let k = 0; k < 4; k++) {
    const gx = x - w / 2 + paperHash(seed, k * 3.1, 41) * Math.max(4, w - 9);
    const gy = y - paperHash(k, seed, 43) * Math.max(3, h - 7) - 4;
    ctx.fillRect(gx, gy, 4.6, 3.4);
  }
}
// Copa em cubos empilhados (árvore/arbusto/pomar do original):
// cubo escuro embaixo, médio, cubo de luz no topo.
export function roundCanopy(ctx: Ctx2, x: number, y: number, r: number,
  base: string, light: string, dark: string, _seed = 0) {
  boxRect(ctx, x - r * 1.02, y - r * 0.14, r * 2.04, r * 1.06, dark, 5);
  boxRect(ctx, x - r * 0.86, y - r * 0.6, r * 1.72, r * 0.92, base, 5);
  boxRect(ctx, x - r * 0.56, y - r * 1.02, r * 1.12, r * 0.66, light, 5);
}
// Mancha de solo translúcida (original), sem saturar.
export function watercolorWash(ctx: Ctx2, x: number, y: number, rx: number,
  ry: number, color: string, _seed = 0, alpha = 0.5) {
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}
// Balão de humor quadrado do original, com rabicho triangular.
export function paperBubble(ctx: Ctx2, x: number, y: number, w: number,
  h: number, tailX: number, tailY: number, _seed = 0) {
  ctx.fillStyle = "rgba(255,250,238,0.94)";
  ctx.fillRect(x - w / 2, y - h / 2, w, h);
  blobPath(ctx, [[x - w * 0.24, y + h / 2], [tailX, tailY],
    [x + w * 0.08, y + h / 2]]);
  ctx.fill();
  ctx.strokeStyle = "rgba(120,90,58,0.55)";
  ctx.lineWidth = 1.1;
  ctx.strokeRect(x - w / 2, y - h / 2, w, h);
}

// ------------------------------------------- fase 2: leitura defensiva
// A frente do engine (v19) adiciona weatherForecast/riverState/people/
// soldierRanks/scouts e prédios novos. O render lê tudo de forma
// defensiva: campo ausente, com outro formato ou ainda não tipado cai
// numa derivação local documentada — nunca quebra typecheck nem quadro,
// e quando o campo existe ele manda. Tipos locais mínimos, sem importar
// nada que ainda não exista no engine.
export type SoldierRank = "recruta" | "soldado" | "guarda-real";
export type WeatherVisual =
  | "chuva" | "neve" | "nevasca" | "neblina" | "areia" | "vento"
  | "calor" | "geada" | "nenhum";
export const NEW_BUILDING_IDS = [
  "centro-treinamento", "praca-fonte", "escola", "portao-muralha",
] as const;
export const isNewBuildingType = (type: string): boolean =>
  (NEW_BUILDING_IDS as readonly string[]).includes(type);
// Animação leve assada por balde de tempo (Pixi): centro/fonte têm 4
// quadros de textura por variante, escola/portão 2 (bandeira) — teto
// conhecido, nunca o relógio cru na chave. Canvas desenha contínuo.
export function buildingAnimBucket(type: string, time: number): number {
  if (type === "centro-treinamento" || type === "praca-fonte") {
    return Math.floor(time * 4) % 4;
  }
  if (type === "escola" || type === "portao-muralha") {
    return Math.floor(time * 2) % 2;
  }
  return 0;
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown> : null;
const numOf = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
// Estado da fase 2 como registro solto (campos podem não existir ainda).
export const phase2Of = (s: GameState): Record<string, unknown> =>
  s as unknown as Record<string, unknown>;

export function weatherVisualOf(weather: unknown, season = 0): WeatherVisual {
  const w = String(weather ?? "").toLowerCase();
  if (w === "chuva" || w === "temporal" || w === "tempestade") return "chuva";
  if (w === "nevasca" || w === "blizzard" || w === "tempestade-neve") return "nevasca";
  if (w === "neve" || w === "nevando") return "neve";
  if (w === "geada") return season === 3 ? "neve" : "geada";
  if (w === "neblina" || w === "nevoa" || w === "névoa") return "neblina";
  if (w === "tempestade-areia" || w === "areia") return "areia";
  if (w === "vento") return "vento";
  if (w === "calor" || w === "onda-calor") return "calor";
  return "nenhum";
}
// Primeira previsão do weatherForecast (string, {weather|kind|id} ou
// lista disso); serve de reserva quando o clima atual vem vazio.
export function forecastWeatherOf(raw: unknown): string | null {
  const one = (v: unknown): string | null => {
    if (typeof v === "string" && v) return v;
    const r = asRecord(v);
    if (!r) return null;
    for (const k of ["weather", "kind", "id", "clima"]) {
      if (typeof r[k] === "string" && r[k]) return r[k] as string;
    }
    return null;
  };
  if (Array.isArray(raw)) {
    for (const item of raw) { const hit = one(item); if (hit) return hit; }
    return null;
  }
  return one(raw);
}

export interface RiverVisual {
  level: number; // 0..1 altura do rio
  widthK: number; // multiplicador da largura da água
  speedK: number; // correnteza/espuma
  foam: number; // 0..1 espuma nas margens/curvas
  flood: number; // 0..1 margem de cheia (primavera/chuva)
  frozen: boolean; // gelo fino no inverno rigoroso
  bucket: number; // nível quantizado p/ chave de chunk (reassa só ao mudar)
  fromState: boolean; // veio do riverState do engine (senão derivado)
}
// Nível do rio: prefere s.riverState (número 0..1 ou {level|flow|
// height|nivel|vazao, flood|cheia, frozen|gelado}); sem ele, deriva de
// estação+clima+seca — primavera cheia, verão baixo, chuva sobe, seca
// e calor descem, geada de inverno congela a superfície.
export function riverVisualOf(input: {
  season?: unknown; weather?: unknown; dryDays?: unknown;
  heatwaveDays?: unknown; riverState?: unknown;
}): RiverVisual {
  const season = numOf(input.season) ?? 0;
  const weather = String(input.weather ?? "");
  let level: number | null = null;
  let flood: number | null = null;
  let frozen = false;
  let fromState = false;
  const raw = input.riverState;
  // nível do engine vai a 1,6 (cheia >= 1,28): normaliza p/ 0..1;
  // percentual (>2) também é aceito por defesa
  const normLevel = (v: number) => v > 2 ? v / 100 : v > 1 ? v / 1.6 : v;
  const rawNum = numOf(raw);
  if (rawNum !== null) {
    level = normLevel(rawNum);
    fromState = true;
  } else {
    const r = asRecord(raw);
    if (r) {
      for (const k of ["level", "height", "nivel", "altura", "flow", "vazao"]) {
        const v = numOf(r[k]);
        if (v !== null) { level = normLevel(v); break; }
      }
      for (const k of ["flood", "cheia", "floodLevel"]) {
        const v = numOf(r[k]);
        if (v !== null) { flood = v > 1.5 ? v / 100 : v; break; }
        if (r[k] === true) { flood = 1; break; }
      }
      frozen = r.frozen === true || r.gelado === true || r.ice === true;
      fromState = level !== null || flood !== null || frozen;
    }
  }
  if (level === null) {
    level = [0.78, 0.45, 0.58, 0.4][season] ?? 0.55;
    if (weather === "chuva") level += 0.22;
    else if (weather === "neblina") level += 0.06;
    else if (weather === "calor") level -= 0.1;
    if ((numOf(input.heatwaveDays) ?? 0) > 0) level -= 0.08;
    level -= Math.min(0.25, Math.max(0, numOf(input.dryDays) ?? 0) * 0.012);
    if (season === 3 && weather === "geada") frozen = true;
  }
  level = clamp(level, 0.12, 1);
  if (flood === null) {
    flood = clamp((level - 0.7) / 0.3, 0, 1) * (season === 0 ? 1 : 0.65);
  }
  flood = clamp(flood, 0, 1);
  return {
    level,
    widthK: 0.78 + level * 0.5,
    speedK: frozen ? 0.15 : 0.55 + level * 0.95,
    foam: frozen ? 0 : clamp((level - 0.42) * 1.5, 0, 1),
    flood,
    frozen,
    bucket: Math.round(level * 4) + (frozen ? 8 : 0),
    fromState,
  };
}
// Secura do solo 0..1: dias sem chuva + umidade média dos campos.
export function drynessOf(dryDays: unknown, moisture: unknown): number {
  const dry = clamp(((numOf(dryDays) ?? 0) - 4) / 14, 0, 1);
  const m = numOf(moisture);
  const byMoisture = m === null ? 0 : clamp((0.34 - m) / 0.3, 0, 1);
  return clamp(Math.max(dry, byMoisture * 0.9), 0, 1);
}
// Patente visual do soldado pelo seed estável: soldierRanks pode ser
// contagem por patente ({recruta, soldado, guardaReal...}) ou lista de
// {rank|patente, count}. Ausente/inválido = null (visual de sempre).
export function soldierRankOf(seed: number, raw: unknown): SoldierRank | null {
  const counts: Record<SoldierRank, number> = {
    recruta: 0, soldado: 0, "guarda-real": 0,
  };
  const add = (key: string, n: number) => {
    const k = key.toLowerCase();
    if (k.startsWith("recrut") || k === "recruit") counts.recruta += n;
    else if (k.includes("real") || k.includes("elite") || k.includes("guarda")) {
      counts["guarda-real"] += n;
    } else if (k.startsWith("soldad") || k === "soldier") counts.soldado += n;
  };
  const rec = asRecord(raw);
  if (rec) {
    for (const [k, v] of Object.entries(rec)) {
      const n = numOf(v);
      if (n !== null && n > 0) add(k, n);
    }
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") add(item, 1);
      else {
        const r = asRecord(item);
        if (!r) continue;
        const name = r.rank ?? r.patente ?? r.id ?? r.kind;
        if (typeof name === "string") {
          add(name, Math.max(0, numOf(r.count ?? r.n ?? r.total) ?? 1));
        }
      }
    }
  }
  const total = counts.recruta + counts.soldado + counts["guarda-real"];
  if (total <= 0) return null;
  const t = clamp(seed, 0, 0.999) * total;
  if (t < counts["guarda-real"]) return "guarda-real";
  if (t < counts["guarda-real"] + counts.recruta) return "recruta";
  return "soldado";
}
// Gerações do povo (people): fração de crianças/velhos para a rotina
// visual. Aceita {age|idade} ou faixa textual {ageGroup|faixa|stage}.
export function peopleAgeShares(raw: unknown): {
  total: number; children: number; elderly: number;
  childShare: number; elderShare: number;
} | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  let children = 0, elderly = 0, seen = 0;
  for (const item of raw) {
    const r = asRecord(item);
    if (!r) continue;
    const age = numOf(r.ageYears ?? r.age ?? r.idade);
    if (age !== null) {
      seen += 1;
      if (age < 13) children += 1;
      else if (age >= 60) elderly += 1;
      continue;
    }
    const band = String(r.ageGroup ?? r.faixa ?? r.stage ?? r.fase ?? "")
      .toLowerCase();
    if (!band) continue;
    seen += 1;
    if (/crian|child|jovem|kid/.test(band)) children += 1;
    else if (/velh|idos|elder|old|ancia/.test(band)) elderly += 1;
  }
  if (seen === 0) return null;
  return {
    total: seen, children, elderly,
    childShare: children / seen, elderShare: elderly / seen,
  };
}
// Dia de feira: campo explícito do engine manda; festival de feira
// conta; sem sinal, feira semanal visual (1 a cada 7 dias do reino).
export function isFairDayOf(input: Record<string, unknown>): boolean {
  for (const k of ["fairDay", "marketDay", "feiraHoje", "isFairDay", "feira"]) {
    if (typeof input[k] === "boolean") return input[k] as boolean;
  }
  const festival = asRecord(input.festival);
  if (festival && String(festival.kind ?? "") === "feira") return true;
  if ((numOf(input.festivalDays) ?? 0) > 0) return true;
  const total = numOf(input.totalDays);
  return total !== null && ((total % 7) + 7) % 7 === 6;
}
// Quantos batedores o estado indica (lista, número ou {count}); teto 6.
export function scoutCountOf(raw: unknown): number {
  if (Array.isArray(raw)) return clamp(raw.length, 0, 6);
  const n = numOf(raw);
  if (n !== null) return clamp(Math.round(n), 0, 6);
  const r = asRecord(raw);
  if (r) {
    const c = numOf(r.count ?? r.total ?? r.n);
    if (c !== null) return clamp(Math.round(c), 0, 6);
    if (Array.isArray(r.list)) return clamp(r.list.length, 0, 6);
    if (r.active === true || r.out === true) return 2;
  }
  if (raw === true) return 2;
  return 0;
}
// Sinal de ladrão/intruso no estado (campo explícito de qualquer
// frente): devolve posição se houver. Sem sinal, nenhum ladrão nasce.
export function thiefSignalOf(
  input: Record<string, unknown>,
): { x: number | null; y: number | null; target: string | null } | null {
  // thiefEvent é o campo do engine v19 ({kind, target: celeiro|
  // mercado|fronteira, caught}); os outros nomes são defesa
  for (const k of ["thiefEvent", "thief", "thieves", "ladrao", "ladroes", "nightThief", "intruder", "intruso"]) {
    const v = input[k];
    if (v === undefined || v === null || v === false || v === 0) continue;
    if (Array.isArray(v)) {
      if (v.length === 0) continue;
      const r = asRecord(v[0]);
      return {
        x: r ? numOf(r.x) : null, y: r ? numOf(r.y) : null,
        target: r && typeof r.target === "string" ? r.target : null,
      };
    }
    const r = asRecord(v);
    if (r) {
      if (r.active === false) continue;
      return {
        x: numOf(r.x), y: numOf(r.y),
        target: typeof r.target === "string" ? r.target : null,
      };
    }
    if (v === true || (typeof v === "number" && v > 0)) {
      return { x: null, y: null, target: null };
    }
  }
  return null;
}
// Teto de luzes quentes por viewport conforme o LOD (halo aditivo).
export const lightCapForLod = (lod: number): number =>
  lod === 0 ? 40 : lod === 1 ? 64 : 96;
// Teto de partículas de clima vivas no pool (LOD longe reduz a zero:
// chuva/neve viram véu; médio metade). Qualidade multiplica.
export function weatherParticleCap(
  kind: WeatherVisual, lod: number, qualityMul = 1,
): number {
  const base = kind === "nevasca" ? 260 : kind === "chuva" ? 240
    : kind === "neve" ? 180 : kind === "areia" ? 130 : 0;
  const lodK = lod === 0 ? 0 : lod === 1 ? 0.5 : 1;
  return Math.round(base * lodK * clamp(qualityMul, 0.25, 1.25));
}

// ------------------------------------------------ governador adaptativo
// Fluidez primeiro, nitidez aceitável (equilíbrio, não DPR máximo).
// O governador antigo media o intervalo do rAF mas (a) só descia com
// EMA > 24ms sustentado por segundos, (b) nunca subia num aparelho de
// 60Hz (subir exigia EMA < 13,5ms, impossível com vsync de 16,7ms) e
// (c) o Pixi ignorava quase tudo (piso de backing 2,0 mesmo no fundo).
// Este mede EMA + pior quadro recente + trabalho de CPU do desenho,
// desce em ~0,4s de quadro ruim sustentado e sobe só com ~6s de
// folga comprovada (banda morta 17,4–19,5ms = histerese). Subir de
// volta ao degrau que acabou de falhar é o que piscava em tela
// grande (cada troca realoca o backing Canvas/WebGL): o governador
// lembra o teto que falhou e trava a recuperação acima dele por
// 30s (dobrando a cada sonda que falha, até 120s), e o tempo de
// folga NÃO acumula durante o cooldown — antes acumulava, o
// cooldown não segurava nada e o ciclo desce/sobe repetia a cada
// ~4-5s perto da fronteira. Recuperação lenta é o preço explícito
// da estabilidade; descer continua rápido.
// Degraus quantizados: resolução interna/backing, detalhe, partículas,
// orçamento de bake de chunk, anel de pré-carga, teto de cache, bake
// de entidade/chunk (bakeK), LOD (lodScaleK), passadas da correnteza
// e fps das cenas episódicas. Trocar de degrau NÃO reassava o que já
// está em cache (reuso no Pixi/chunks): só o que nascer depois nasce
// mais barato — descer nunca causa o engasgo que quer curar.
export interface AdaptiveQuality {
  level: number; // 0 emergência .. 6 máximo
  name: string;
  backingCap: number; // teto de resolução interna (Canvas e Pixi)
  // fração do orçamento de pixels do backing: em tela grande o teto
  // por DPR nem entra (o orçamento manda), então sem isto descer de
  // degrau não barateava o backing de um 4K/1440p — só o de celular
  backingBudgetMul: number;
  detail: 0 | 1 | 2;
  particleMul: number;
  chunkBudgetMs: number;
  ringPad: number;
  cacheCap: number;
  bakeK: number; // 0,55..1 multiplica bake de entidade/chunk/cena
  lodScaleK: number; // <1 faz o LOD cair mais cedo (zoom igual)
  waterPasses: number; // faixas da correnteza desenhadas (1..3)
  sceneFps: number; // rebake das cenas episódicas
  bakeBudgetMs: number; // teto de bake de entidade novo por quadro
  fxStride: number; // 1 = efeitos todo quadro, 2 = quadro sim/não
  // teto GLOBAL de bake do quadro (terreno+overlay+entidade+cena
  // debitam do mesmo orçamento; antes os tetos empilhavam)
  frameBakeBudgetMs: number;
  uploadCap: number; // uploads de textura/quadro (chunk+entidade+cena)
}
const ADAPTIVE_LEVELS: (Omit<AdaptiveQuality, "level" | "backingCap">
  & { capCoarse: number; capFine: number })[] = [
  { name: "emergência", backingBudgetMul: 0.5, capCoarse: 1.0, capFine: 1.0, detail: 0, particleMul: 0.18, chunkBudgetMs: 2.5, ringPad: 0, cacheCap: 24, bakeK: 0.55, lodScaleK: 0.78, waterPasses: 1, sceneFps: 3, bakeBudgetMs: 3, fxStride: 2, frameBakeBudgetMs: 3, uploadCap: 3 },
  { name: "baixo", backingBudgetMul: 0.6, capCoarse: 1.15, capFine: 1.25, detail: 0, particleMul: 0.3, chunkBudgetMs: 3, ringPad: 0, cacheCap: 28, bakeK: 0.65, lodScaleK: 0.85, waterPasses: 1, sceneFps: 4, bakeBudgetMs: 3.5, fxStride: 2, frameBakeBudgetMs: 3.5, uploadCap: 3 },
  { name: "econômico", backingBudgetMul: 0.72, capCoarse: 1.3, capFine: 1.5, detail: 1, particleMul: 0.45, chunkBudgetMs: 3.5, ringPad: 80, cacheCap: 32, bakeK: 0.75, lodScaleK: 0.92, waterPasses: 2, sceneFps: 4, bakeBudgetMs: 4, fxStride: 2, frameBakeBudgetMs: 4, uploadCap: 4 },
  { name: "equilibrado-", backingBudgetMul: 0.82, capCoarse: 1.5, capFine: 1.75, detail: 1, particleMul: 0.6, chunkBudgetMs: 4, ringPad: 120, cacheCap: 36, bakeK: 0.85, lodScaleK: 1, waterPasses: 2, sceneFps: 5, bakeBudgetMs: 5, fxStride: 1, frameBakeBudgetMs: 4.5, uploadCap: 4 },
  { name: "equilibrado", backingBudgetMul: 0.92, capCoarse: 1.75, capFine: 2.0, detail: 2, particleMul: 0.8, chunkBudgetMs: 5, ringPad: 160, cacheCap: 40, bakeK: 0.92, lodScaleK: 1, waterPasses: 3, sceneFps: 6, bakeBudgetMs: 6, fxStride: 1, frameBakeBudgetMs: 5.5, uploadCap: 5 },
  { name: "alto", backingBudgetMul: 1, capCoarse: 2.0, capFine: 2.25, detail: 2, particleMul: 1, chunkBudgetMs: 6, ringPad: 240, cacheCap: 44, bakeK: 1, lodScaleK: 1, waterPasses: 3, sceneFps: 6, bakeBudgetMs: 7, fxStride: 1, frameBakeBudgetMs: 6.5, uploadCap: 6 },
  { name: "máximo", backingBudgetMul: 1, capCoarse: 2.25, capFine: 2.5, detail: 2, particleMul: 1, chunkBudgetMs: 8, ringPad: 320, cacheCap: 48, bakeK: 1, lodScaleK: 1, waterPasses: 3, sceneFps: 6, bakeBudgetMs: 8, fxStride: 1, frameBakeBudgetMs: 8, uploadCap: 8 },
];
export const ADAPTIVE_START_LEVEL = 5; // alto: backing 2,0 no celular
export class AdaptiveQualityGovernor {
  mode: QualityMode = "auto";
  private level = ADAPTIVE_START_LEVEL;
  private emaMs = 16.7;
  private worstMs = 16.7;
  private workEmaMs = 6;
  private badTime = 0;
  private goodTime = 0;
  private cooldown = 0;
  private seen = 0;
  private elapsedSec = 0;
  // teto de recuperação: depois de descer, não volta acima do degrau
  // alcançado até a trava expirar (o degrau de cima acabou de falhar;
  // sondar de novo em segundos era o piscar). Sonda que falha dobra
  // a trava (30 -> 60 -> 120s); descida continuada só renova a base.
  private recoveryCeiling = ADAPTIVE_LEVELS.length - 1;
  private recoveryLockUntil = 0;
  private recoveryLockSec = 30;
  private probedUp = false;
  private minFrameMs = 16.7; // menor intervalo visto (estimativa de vsync)
  private stateCache: { level: number; coarse: boolean; state: AdaptiveQuality } | null = null;
  setMode(mode: QualityMode): void {
    this.mode = mode;
    this.badTime = 0;
    this.goodTime = 0;
    this.cooldown = 0;
    // escolha explícita do jogador apaga a memória de falha
    this.recoveryCeiling = ADAPTIVE_LEVELS.length - 1;
    this.recoveryLockUntil = 0;
    this.recoveryLockSec = 30;
    this.probedUp = false;
    // manual fixa o degrau (alta = máximo explícito do jogador);
    // automático mantém o degrau atual e volta a adaptar daí
    if (mode === "baixa") this.level = 1;
    else if (mode === "media") this.level = 3;
    else if (mode === "alta") this.level = 6;
  }
  get levelIndex(): number { return this.level; }
  get frameEmaMs(): number { return this.emaMs; }
  get worstFrameMs(): number { return this.worstMs; }
  get workEma(): number { return this.workEmaMs; }
  get fpsAvg(): number { return this.emaMs > 0 ? 1000 / this.emaMs : 0; }
  // Hz do painel estimado pelo menor intervalo de rAF (120 no POCO,
  // 60 no comum): só diagnóstico — a decisão usa trabalho de CPU,
  // que é o que o degrau controla em qualquer painel.
  get refreshHz(): number {
    return Math.round(1000 / Math.max(4, this.minFrameMs));
  }
  state(coarsePointer: boolean): AdaptiveQuality {
    // cache: adaptiveQuality() era chamado dezenas de vezes/quadro e
    // alocava um objeto novo em cada uma; o degrau muda raramente.
    const hit = this.stateCache;
    if (hit && hit.level === this.level && hit.coarse === coarsePointer) {
      return hit.state;
    }
    const l = ADAPTIVE_LEVELS[this.level]!;
    const state: AdaptiveQuality = {
      level: this.level, name: l.name,
      backingCap: coarsePointer ? l.capCoarse : l.capFine,
      backingBudgetMul: l.backingBudgetMul,
      detail: l.detail, particleMul: l.particleMul,
      chunkBudgetMs: l.chunkBudgetMs, ringPad: l.ringPad,
      cacheCap: l.cacheCap, bakeK: l.bakeK, lodScaleK: l.lodScaleK,
      waterPasses: l.waterPasses, sceneFps: l.sceneFps,
      bakeBudgetMs: l.bakeBudgetMs, fxStride: l.fxStride,
      frameBakeBudgetMs: l.frameBakeBudgetMs, uploadCap: l.uploadCap,
    };
    this.stateCache = { level: this.level, coarse: coarsePointer, state };
    return state;
  }
  // Alimenta com o intervalo real do rAF e o trabalho de CPU do
  // desenho do quadro anterior; devolve true se trocou de degrau.
  update(frameMs: number, workMs?: number): boolean {
    if (!(frameMs > 0) || frameMs > 250) return false; // aba oculta
    const dt = frameMs / 1000;
    this.seen += 1;
    if (frameMs < this.minFrameMs) this.minFrameMs = frameMs;
    else this.minFrameMs += (frameMs - this.minFrameMs) * 0.001;
    // alpha fixo por quadro: alpha por dt fazia um hitch de 90ms
    // pesar 1/3 da EMA e derrubar o degrau sozinho
    const alpha = 0.08;
    // teto de 50ms na EMA: um hitch isolado não derruba o degrau
    // (ele aparece no pior quadro, não na média)
    this.emaMs += (Math.min(frameMs, 50) - this.emaMs) * alpha;
    // pior quadro recente: pico decai em ~3s (honesto, sem travar no
    // pior hitch da sessão nem esconder engasgo repetido)
    this.worstMs = Math.max(Math.min(frameMs, 100),
      this.worstMs * Math.exp(-dt / 3));
    if (workMs !== undefined && workMs >= 0) {
      this.workEmaMs += (Math.min(workMs, 60) - this.workEmaMs) * alpha;
    }
    this.elapsedSec += dt;
    if (this.mode !== "auto" || this.seen < 8) return false;
    this.cooldown -= dt;
    // trabalho sustentado alto desce mesmo com EMA "boa": a 120Hz um
    // quadro de 16,7ms (vsync perdido) com 10-12ms de trabalho caía
    // numa zona morta (nem bad nem good) e o degrau nunca descia.
    const bad = this.emaMs > 19.5
      || (this.emaMs > 18 && this.workEmaMs > 13.5)
      || this.workEmaMs > 11.5;
    const good = this.emaMs < 17.4 && this.worstMs < 27
      && this.workEmaMs < 9.5;
    // durante o cooldown nada acumula: antes goodTime/badTime
    // enchiam por baixo dele e a troca seguinte saía no instante em
    // que ele expirava (cooldown decorativo, ciclo de ~4-5s)
    if (this.cooldown > 0) {
      this.badTime = 0;
      this.goodTime = 0;
      return false;
    }
    this.badTime = bad ? this.badTime + dt : Math.max(0, this.badTime - dt * 2);
    this.goodTime = good ? this.goodTime + dt : 0;
    if (this.badTime > 0.3 && this.level > 0) {
      // quadro muito ruim (EMA > 30ms ≈ <33fps): desce dois degraus
      this.level = Math.max(0, this.level - (this.emaMs > 30 ? 2 : 1));
      this.badTime = 0;
      this.goodTime = 0;
      this.cooldown = 1.6;
      // trava a volta: o degrau que falhou só é sondado de novo
      // depois da trava; se a sonda falhar, a trava dobra
      if (this.probedUp) {
        this.recoveryLockSec = Math.min(120, this.recoveryLockSec * 2);
        this.probedUp = false;
      }
      this.recoveryCeiling = this.level;
      this.recoveryLockUntil = this.elapsedSec + this.recoveryLockSec;
      return true;
    }
    const ceiling = this.elapsedSec < this.recoveryLockUntil
      ? this.recoveryCeiling
      : ADAPTIVE_LEVELS.length - 1;
    if (this.goodTime > 6 && this.level < ceiling) {
      this.level += 1;
      this.goodTime = 0;
      this.cooldown = 8;
      // subiu para o degrau que já falhou: é sonda, não certeza
      this.probedUp = this.level > this.recoveryCeiling;
      if (!this.probedUp) this.recoveryLockSec = 30;
      return true;
    }
    return false;
  }
}

// ------------------------------------------- backing estável (anti-piscar)
// Uma política só para Canvas e Pixi. Antes o Pixi tinha orçamento
// de 4,2 Mpx e o Canvas nenhum: 2560x1440 DPR 2 virava canvas de
// 5120x2880 (14,7 Mpx) realocado a cada troca de degrau, e a
// resolução desejada era contínua (sqrt do orçamento, centésimos),
// então arrastar a janela ou oscilar de degrau mudava o backing em
// sequência — cada mudança limpa/realoca o buffer (frame em branco
// ou engasgo de composição, o "piscando e travando" em tela grande).
// Agora: orçamento único, resolução quantizada para baixo em
// degraus de 0,05 e um estabilizador com histerese forte — descer
// exige desejo sustentado, subir exige sustentação longa + trava
// depois de qualquer descida. Troca de backing vira evento raro.
export const BACKING_PIXEL_BUDGET = 4_200_000;
export const BACKING_RESOLUTION_MIN = 0.5;
export const BACKING_RESOLUTION_MAX = 2.5;
// Quantiza para BAIXO em 0,05: nunca estoura o orçamento por
// arredondamento e desejos vizinhos (janela arrastando, DPR 1,25/
// 1,5) caem no mesmo degrau em vez de gerar resize em série.
export function quantizeBackingResolution(res: number): number {
  if (!Number.isFinite(res) || res <= 0) return 1;
  const q = Math.floor((res + 1e-9) * 20) / 20;
  return Math.max(BACKING_RESOLUTION_MIN,
    Math.min(BACKING_RESOLUTION_MAX, Math.round(q * 100) / 100));
}
// Resolução desejada do backing: menor entre DPR real, teto do
// degrau e orçamento de pixels (x fração do degrau). Em 1920x1080
// DPR 1 é 1,0 nativo; o orçamento só corta supersampling/tela
// enorme, nunca o pixel nativo de um 1440p.
export function backingResolutionFor(
  dpr: number, backingCap: number, viewW: number, viewH: number,
  backingBudgetMul = 1,
): number {
  const target = Math.max(1, Math.min(
    Number.isFinite(dpr) && dpr > 0 ? dpr : 1, BACKING_RESOLUTION_MAX));
  let res = Math.min(target,
    backingCap > 0 ? backingCap : BACKING_RESOLUTION_MAX);
  const area = Math.max(0, viewW) * Math.max(0, viewH);
  if (area > 0) {
    const budget = BACKING_PIXEL_BUDGET
      * Math.max(0.25, Math.min(1, backingBudgetMul));
    res = Math.min(res, Math.sqrt(budget / area));
  }
  return quantizeBackingResolution(res);
}
// Estabilizador puro (relógio injetado, testável sem DOM/WebGL):
// decide a resolução APLICADA a partir da desejada. `force` é para
// escolha explícita (qualidade manual) e nascimento — nunca para
// oscilação do governador ou arrasto de janela.
export class BackingResolutionStabilizer {
  private current = 0; // 0 = ainda não nasceu
  private pendingDir = 0; // -1 descer, +1 subir, 0 nada pendente
  private pendingSince = 0;
  private lastChangeAt = -Infinity;
  private upLockUntil = 0;
  get resolution(): number { return this.current; }
  update(desired: number, nowMs: number, force = false): number {
    const want = quantizeBackingResolution(desired);
    if (force || this.current === 0) {
      if (want !== this.current) {
        this.current = want;
        this.lastChangeAt = nowMs;
      }
      this.pendingDir = 0;
      return this.current;
    }
    if (want === this.current) {
      this.pendingDir = 0;
      return this.current;
    }
    const dir = want < this.current ? -1 : 1;
    if (dir !== this.pendingDir) {
      this.pendingDir = dir;
      this.pendingSince = nowMs;
    }
    const sustained = nowMs - this.pendingSince;
    if (dir < 0) {
      // queda grande (janela cresceu muito/manual via governador):
      // 300ms bastam; queda de um degrau: 1s de desejo contínuo —
      // o governador já sustentou o quadro ruim antes de pedir
      const need = want <= this.current * 0.78 ? 300 : 1000;
      if (sustained >= need) {
        this.current = want;
        this.lastChangeAt = nowMs;
        this.pendingDir = 0;
        // quem desceu não sobe de volta por 30s, aconteça o que
        // acontecer com o desejo nesse meio-tempo
        this.upLockUntil = nowMs + 30_000;
      }
    } else if (
      sustained >= 5_000
      && nowMs >= this.upLockUntil
      && nowMs - this.lastChangeAt >= 12_000
    ) {
      this.current = want;
      this.lastChangeAt = nowMs;
      this.pendingDir = 0;
    }
    return this.current;
  }
}

export type RoutinePhase =
  | "madrugada" | "amanhecer" | "manha" | "almoco" | "tarde"
  | "entardecer" | "taverna" | "noite";
export function routinePhaseOf(hour: number): RoutinePhase {
  const h = ((hour % 24) + 24) % 24;
  if (h < 5.5) return "madrugada";
  if (h < 7.5) return "amanhecer";
  if (h < 12) return "manha";
  if (h < 13.2) return "almoco";
  if (h < 17.8) return "tarde";
  if (h < 19.4) return "entardecer";
  if (h < 21.5) return "taverna";
  return "noite";
}

// ------------------------------------------------------- animais (visual)
// Um desenhista só (drawAnimal) para Canvas e para o bake do Pixi:
// rebanho do cercado (6 espécies de ANIMALS) + cervos e cachorros
// ambientes. A variação por indivíduo é determinística a partir do
// seed que o posicionamento já calcula, mas QUANTIZADA em 4 variantes
// de pelagem por espécie — a chave de bake carrega a variante, nunca o
// seed, então o cache de texturas tem teto conhecido:
// 6 espécies × 4 variantes × pastar(2) × pose(2) = 96 texturas de
// rebanho (+1 marcador por espécie no LOD longe, + cervo/cachorro).
// Filhote não tem dado de idade no estado: ~18% dos indivíduos nascem
// menores pelo mesmo seed, e o tamanho entra pela escala do sprite
// (Pixi) / do desenho (Canvas), sem textura nova.
export type AnimalKind =
  | "vacas" | "ovelhas" | "cabras" | "porcos" | "galinhas" | "cavalos"
  | "cervos" | "cachorros";
export const ANIMAL_KINDS: AnimalKind[] = [
  "vacas", "ovelhas", "cabras", "porcos", "galinhas", "cavalos",
  "cervos", "cachorros",
];
export const HERD_KINDS: AnimalKind[] = ANIMAL_KINDS.slice(0, 6);
export const ANIMAL_VARIANT_COUNT = 4;
export const ANIMAL_POSE_BUCKETS = 2;
// Linha do chão de cada espécie (y dos cascos/patas, origem no corpo):
// quem escala o sprite do filhote compensa com isto para o pé não flutuar.
export const ANIMAL_FEET_Y: Record<AnimalKind, number> = {
  vacas: 12, ovelhas: 11, cabras: 12, porcos: 9.5, galinhas: 8.5,
  cavalos: 13, cervos: 13.5, cachorros: 9,
};
// ------------------------------------------------- PADRÃO DE ESCALA
// Tabela ÚNICA de escala do mundo (unidades de mundo, vista lateral):
// o humano adulto é a referência 1.0 — ~20 de altura (desenho interno
// de ~43,5 × 0,46 em drawAgent) e ~7 de largura de tronco. TODA
// criatura nova entra aqui antes de ser desenhada: `scale` multiplica
// o desenho interno da espécie em drawAnimal (Canvas e bake do Pixi
// são o mesmo desenho, então os dois renderizadores herdam a escala);
// altura/dorso/comprimento são o tamanho FINAL no mundo, para conferir
// contra o humano sem abrir o desenho. Regras: bicho pequeno (galinha,
// pato, cachorro, porco, ovelha, cabra) fica abaixo do humano em
// altura E dorso; vaca/cavalo/cervo têm corpo maior e dorso a ~0,75 do
// humano, cabeça no máximo um pouco acima (cavalo/cervo com galhada);
// filhote = 0,68 do adulto da espécie. Teste em
// tests/world-scale.test.ts trava estas relações.
export const WORLD_SCALE = {
  humano: { height: 20, width: 7, crianca: 0.66, velho: 0.94, soldado: 1.05 },
  animais: {
    galinhas: { scale: 0.34, height: 7.8, back: 5.9, length: 9.5 },
    cachorros: { scale: 0.5, height: 12, back: 8.4, length: 19 },
    porcos: { scale: 0.52, height: 10.5, back: 9.9, length: 21 },
    ovelhas: { scale: 0.58, height: 12.6, back: 12.6, length: 21.5 },
    cabras: { scale: 0.55, height: 16, back: 12.2, length: 22.5 },
    cervos: { scale: 0.58, height: 17.7, back: 14.2, length: 23.8 },
    vacas: { scale: 0.64, height: 19.2, back: 15.1, length: 30.7 },
    cavalos: { scale: 0.62, height: 22.1, back: 15.5, length: 32.2 },
  } as Record<AnimalKind, { scale: number; height: number; back: number; length: number }>,
  // fora do rebanho, mesma régua: pato do lago, lobo da ameaça e a
  // carroça (caixa+capota ~27 de comprimento, cavalo de tração na
  // escala da espécie com opts.scale ~0,92–0,95, nunca número solto)
  pato: { scale: 0.48, height: 6.4, length: 11.5 },
  lobo: { scale: 0.55, height: 13.8, length: 23.6 },
  carroca: { length: 27, height: 24 },
} as const;
export function animalWorldSize(kind: string, youngScale = 1) {
  const t = WORLD_SCALE.animais[animalKindOf(kind)];
  return {
    scale: t.scale * youngScale,
    height: t.height * youngScale,
    back: t.back * youngScale,
    length: t.length * youngScale,
  };
}
// Raio da sombra de chão: metade do comprimento final (acompanha a
// tabela em Canvas, Pixi e LOD, sem número solto por chamador).
export function animalShadowRx(kind: string, youngScale = 1): number {
  return animalWorldSize(kind, youngScale).length * 0.46;
}
export interface AnimalPalette {
  body: string;   // pelagem principal
  belly: string;  // barriga/focinho claro
  patch: string;  // manchas, sela, lã sombreada
  dark: string;   // crina, cara, pernas do fundo, rabo
  accent: string; // crista, coleira, chifre, bico
  muzzle: string; // focinho/bico
}
// 4 pelagens por espécie, cores naturais originais
// (vaca malhada de focinho rosa, ovelha branca de cara escura,
// porco rosa, galinha de crista vermelha).
const ANIMAL_PALETTES: Record<AnimalKind, AnimalPalette[]> = {
  vacas: [
    { body: "#f2ead8", belly: "#f2ead8", patch: "#8a5a34", dark: "#6e4630", accent: "#f2d492", muzzle: "#e8b8c0" },
    { body: "#a87a52", belly: "#c49a6e", patch: "#f2ead8", dark: "#7d4f2c", accent: "#e8dcc0", muzzle: "#d89aa4" },
    { body: "#f6f1e4", belly: "#e8e0cc", patch: "#3a3430", dark: "#2c2622", accent: "#d8cfc0", muzzle: "#e0a8b4" },
    { body: "#d8b384", belly: "#ecd2a8", patch: "#96683c", dark: "#7a5230", accent: "#f0e4c4", muzzle: "#e8b8a8" },
  ],
  ovelhas: [
    { body: "#f2ead8", belly: "#f6efdc", patch: "#e8dcc0", dark: "#4a3826", accent: "#8a7358", muzzle: "#5d4630" },
    { body: "#efe0c4", belly: "#e4d2ac", patch: "#d8c096", dark: "#4a3826", accent: "#7a6248", muzzle: "#5d4630" },
    { body: "#d8d2c4", belly: "#c8c0ac", patch: "#b4aa94", dark: "#3e3430", accent: "#6a5a4a", muzzle: "#4c4038" },
    { body: "#c9a87e", belly: "#b8946a", patch: "#a87e52", dark: "#4c3420", accent: "#8a6a44", muzzle: "#5d4028" },
  ],
  cabras: [
    { body: "#e8e0cc", belly: "#f4eedd", patch: "#a87a52", dark: "#6e5233", accent: "#d8c9a8", muzzle: "#c9b498" },
    { body: "#9a8a76", belly: "#c4b49a", patch: "#5d4a38", dark: "#463626", accent: "#cbb894", muzzle: "#7a6750" },
    { body: "#4c423a", belly: "#e8e0cc", patch: "#f2ead8", dark: "#33291f", accent: "#d8c9a8", muzzle: "#8a7a66" },
    { body: "#c98a5a", belly: "#e8c49a", patch: "#7d4f2c", dark: "#5d3a20", accent: "#e8dcc0", muzzle: "#a8764e" },
  ],
  porcos: [
    { body: "#e8a8b0", belly: "#f2d2d8", patch: "#e88a98", dark: "#c96a7a", accent: "#e88a98", muzzle: "#e88a98" },
    { body: "#e8a0a8", belly: "#f2c4c8", patch: "#8a6a5a", dark: "#b06070", accent: "#c96a7a", muzzle: "#e88a98" },
    { body: "#d88a7a", belly: "#eab09a", patch: "#7a4a34", dark: "#a85b4a", accent: "#c96a5a", muzzle: "#e89a8a" },
    { body: "#5d4a42", belly: "#8a7264", patch: "#eeb4bc", dark: "#3e302a", accent: "#c96a7a", muzzle: "#d89aa4" },
  ],
  galinhas: [
    { body: "#f2ead8", belly: "#f6efdc", patch: "#e8dcc0", dark: "#c9ae7a", accent: "#b83a32", muzzle: "#e0a83a" },
    { body: "#d67a3a", belly: "#f0b884", patch: "#a85a26", dark: "#7d421c", accent: "#b83a32", muzzle: "#e0a83a" },
    { body: "#4a4038", belly: "#6a5c4e", patch: "#2c2622", dark: "#241e1a", accent: "#c03a30", muzzle: "#d89a34" },
    { body: "#e8dcc0", belly: "#f6efdc", patch: "#8a6540", dark: "#6e4e2e", accent: "#b83a32", muzzle: "#e0a83a" },
  ],
  cavalos: [
    { body: "#8a5a34", belly: "#a8764e", patch: "#6e4630", dark: "#3e2a18", accent: "#f2ead8", muzzle: "#5d4030" },
    { body: "#4a3a30", belly: "#5d4a3c", patch: "#33261e", dark: "#241a12", accent: "#e8e0cc", muzzle: "#3a2c24" },
    { body: "#b06a34", belly: "#c98a52", patch: "#8a4e24", dark: "#6e3a1c", accent: "#f6e8c4", muzzle: "#7d4a2c" },
    { body: "#c9c2b2", belly: "#e2dccb", patch: "#a39a86", dark: "#6a6252", accent: "#f8f4e8", muzzle: "#8a8072" },
  ],
  cervos: [
    { body: "#a87a52", belly: "#ecd8b8", patch: "#8a5f3a", dark: "#6e4a2c", accent: "#e8dcc0", muzzle: "#4c3420" },
    { body: "#96683c", belly: "#e4cba2", patch: "#7a4e28", dark: "#5d3a1e", accent: "#e0d0ae", muzzle: "#402a16" },
    { body: "#b89060", belly: "#f2e2c2", patch: "#96683c", dark: "#7a5230", accent: "#e8dcc0", muzzle: "#54381e" },
    { body: "#8a6242", belly: "#dcc09a", patch: "#6e4a2c", dark: "#54381e", accent: "#d8c9a8", muzzle: "#3e2a16" },
  ],
  cachorros: [
    { body: "#c98a4a", belly: "#ecd2a8", patch: "#a86a30", dark: "#7d4e20", accent: "#a83232", muzzle: "#8a5a2c" },
    { body: "#f0e6d2", belly: "#f8f2e2", patch: "#3a3430", dark: "#2c2622", accent: "#3f6a8a", muzzle: "#c9b498" },
    { body: "#7d5230", belly: "#c49a6e", patch: "#5d3a20", dark: "#46301a", accent: "#7a9a3f", muzzle: "#54381e" },
    { body: "#9a948a", belly: "#d8d2c4", patch: "#6a645a", dark: "#4c463e", accent: "#b06a3a", muzzle: "#6e675c" },
  ],
};
export function animalKindOf(kind: string): AnimalKind {
  return (ANIMAL_KINDS as string[]).includes(kind) ? kind as AnimalKind : "vacas";
}
export function animalVariant(seed: number): number {
  return Math.min(ANIMAL_VARIANT_COUNT - 1,
    Math.floor(hash01(seed * 7.13 + 11.7) * ANIMAL_VARIANT_COUNT));
}
export function animalPalette(kind: string, variant: number): AnimalPalette {
  const list = ANIMAL_PALETTES[animalKindOf(kind)];
  return list[((variant % ANIMAL_VARIANT_COUNT) + ANIMAL_VARIANT_COUNT)
    % ANIMAL_VARIANT_COUNT]!;
}
export function animalYoung(seed: number): boolean {
  return hash01(seed * 3.71 + 47.3) < 0.18;
}
export function animalYoungScale(seed: number): number {
  return animalYoung(seed) ? 0.68 : 1;
}
// Pose leve reaproveitando o passeio que já existe: pernas em diagonal,
// rabo balançando, orelha que sacode de vez em quando, cabeça que baixa
// para pastar (grazeK 0..1 suave no Canvas) e bica (galinha).
export interface AnimalPose {
  bob: number;   // 0..1 sobe-desce do corpo
  leg: number;   // -1..1 passada
  tail: number;  // -1..1 balanço do rabo
  ear: number;   // 0..1 sacudida de orelha/crista
  head: number;  // -1..1 aceno da cabeça
  grazeK: number; // 0 alerta, 1 cabeça no chão
}
function animalLegFreq(kind: string): number {
  return kind === "cachorros" ? 5.2 : kind === "galinhas" ? 3.6 : 2.2;
}
export function animalPose(
  time: number, seed: number, grazeK = 0, kind = "",
): AnimalPose {
  const phase = time * animalLegFreq(kind) + seed * 7;
  const earPulse = Math.max(0, Math.sin(time * 1.3 + seed * 9));
  return {
    bob: Math.abs(Math.sin(phase)),
    leg: Math.sin(phase),
    tail: Math.sin(time * (kind === "cachorros" ? 7 : 3.1) + seed * 6),
    ear: earPulse * earPulse * earPulse * earPulse,
    head: Math.sin(time * 0.9 + seed * 4),
    grazeK: clamp(grazeK, 0, 1),
  };
}
// No bake do Pixi a pose é quantizada em 2 quadros (passada A/B): o
// sprite troca entre duas texturas já em cache, sem rebake por quadro.
export function animalPoseBucket(time: number, seed: number, kind = ""): 0 | 1 {
  return Math.sin(time * animalLegFreq(kind) + seed * 7) >= 0 ? 1 : 0;
}
export function animalBakedPose(bucket: 0 | 1, graze: boolean): AnimalPose {
  return bucket === 1
    ? { bob: 0.68, leg: 0.82, tail: -0.62, ear: 0.85, head: 0.3, grazeK: graze ? 1 : 0 }
    : { bob: 0.28, leg: -0.82, tail: 0.62, ear: 0.15, head: -0.3, grazeK: graze ? 1 : 0 };
}
export function animalBakeKey(
  kind: string, seed: number, graze: boolean, time: number,
): string {
  return `animal|${animalKindOf(kind)}|v${animalVariant(seed)}`
    + `|g${graze ? 1 : 0}|p${animalPoseBucket(time, seed, kind)}`;
}
// LOD longe: marcador canônico da espécie (sem variante nem pose):
// uma textura por espécie, igual para todo indivíduo.
export function animalMarkerKey(kind: string): string {
  return `animal|marker|${animalKindOf(kind)}`;
}
// Teto de texturas de animal que o cache pode acumular (todas as
// combinações possíveis), para o teste travar qualquer explosão.
// Pose especial do aldeão que muda o desenho (dança da festa,
// treino com espada de madeira): entra na chave de bake como token,
// senão a textura assada dançando/treinando vazaria para o idle.
// NPC simples e quadrado (Minecraft/Terraria): cabeça+tronco+pernas em
// blocos, 2 frames de passo, cor por profissão. Frame alterna por fase.
export const squareNpcFrame = (phase: number, walking: boolean): 0 | 1 =>
  walking && Math.sin(phase) > 0 ? 1 : 0;
export function agentPoseToken(taskLabel: string): string {
  if (taskLabel.includes("dançando")) return "danca";
  if (taskLabel.includes("treinando")) return "treino";
  return "-";
}
// Clima que muda o desenho da criatura (guarda-chuva na chuva,
// neve no chapéu/ombros): token na chave para a textura de sol não
// ser reusada na chuva nem vice-versa (piscada estranha). Animal
// não tem desenho de clima: a chave dele fica estável sob chuva/
// neve, e quem conta o clima é o véu/partícula por cima.
export function agentWeatherToken(
  role: string, weather: WeatherVisual, lod: number,
): string {
  if (lod !== 2) return "-"; // médio/longe não desenham o acessório
  if (weather === "chuva"
    && (role === "morador" || role === "crianca"
      || role === "escriba" || role === "comerciante")) return "chuva";
  if (weather === "neve" || weather === "nevasca") return "neve";
  return "-";
}
export function animalTextureCeiling(): number {
  const perKind = ANIMAL_VARIANT_COUNT * 2 * ANIMAL_POSE_BUCKETS;
  return ANIMAL_KINDS.length * perKind + ANIMAL_KINDS.length;
}

// ------------------------------------------------- minérios e cavernas
// Visual dos 15 minérios (contrato data.ts: ORE_DEFS/oreDef/caves).
// A cor e o accent vêm SEMPRE da definição do minério; aqui mora só a
// gramática do desenho: família (carvão fosco / metal em veios / gema
// em cristais), símbolo curto e leitura de raridade. Kind novo ou
// legado (veio-gemas de save antigo) cai no desenho genérico de veio,
// nunca quebra.
type OreFamily = "carvao" | "metal" | "gema";
const ORE_VISUAL: Record<OreId, { glyph: string; family: OreFamily }> = {
  carvao: { glyph: "●", family: "carvao" },
  cobre: { glyph: "Cu", family: "metal" },
  estanho: { glyph: "Sn", family: "metal" },
  ferro: { glyph: "Fe", family: "metal" },
  chumbo: { glyph: "Pb", family: "metal" },
  zinco: { glyph: "Zn", family: "metal" },
  niquel: { glyph: "Ni", family: "metal" },
  prata: { glyph: "Ag", family: "metal" },
  ouro: { glyph: "Au", family: "metal" },
  platina: { glyph: "Pt", family: "metal" },
  ametista: { glyph: "✦", family: "gema" },
  topazio: { glyph: "✦", family: "gema" },
  rubi: { glyph: "✦", family: "gema" },
  esmeralda: { glyph: "✦", family: "gema" },
  diamante: { glyph: "✦", family: "gema" },
};
type CaveSite = ReturnType<typeof caves>[number];
function oreIdOf(node: ResourceNode): OreId | null {
  const raw = node.ore ?? (node.kind.startsWith("veio-") ? node.kind.slice(5) : null);
  return raw && raw in ORE_VISUAL ? (raw as OreId) : null;
}
// Raridade legível sem virar farol: 0 comum (discreto), 1 incomum,
// 2 raro (brilho sutil), 3 lendário (brilho + faísca). Aceita o campo
// rarity como texto pt/en ou número, para não acoplar ao formato exato.
function oreRarityTier(id: OreId): number {
  const r: unknown = oreDef(id)?.rarity;
  if (typeof r === "number") return clamp(Math.round(r), 0, 3);
  const t = String(r ?? "").toLowerCase();
  if (/lend|mitic|mythic|legend/.test(t)) return 3;
  if (/raro|rare/.test(t)) return 2;
  if (/incomum|uncommon/.test(t)) return 1;
  if (/comum|common/.test(t)) return 0;
  // sem raridade legível: gemas e metais nobres brilham um pouco
  return id === "diamante" ? 3
    : ORE_VISUAL[id]?.family === "gema" || id === "ouro" || id === "platina" || id === "prata" ? 2 : 0;
}
function safeHex(color: string | undefined, fallback: string): string {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}
// Texto legível sobre a cor do minério (diamante/prata pedem tinta escura)
function inkOn(hex: string): string {
  const c = safeHex(hex, "#8a8274");
  const lum = 0.2126 * parseInt(c.slice(1, 3), 16)
    + 0.7152 * parseInt(c.slice(3, 5), 16)
    + 0.0722 * parseInt(c.slice(5, 7), 16);
  return lum > 150 ? "#4a3826" : "#fff6dc";
}
// Nó de caverna (diamante e afins) só existe no desenho depois que a
// caverna é descoberta: antes, nem sombra, anel, marcador ou seleção.
function nodeHiddenByCave(s: GameState, node: ResourceNode, found?: Set<string>): boolean {
  if (!node.caveId) return false;
  return found ? !found.has(node.caveId) : !(s.cavesFound ?? []).includes(node.caveId);
}

// ------------------------------------------------------------ geografia
const capX = () => CAPITAL.x; // centro da capital / Grande Cisterna (a seed decide)
const capY = () => CAPITAL.y;
const LAKE = LAKE_DEF;
export const FISHING_SPOTS: { id: string; name: string; x: number; y: number }[] = [];
function riverPointAt(river: [number, number][], frac: number): { x: number; y: number } {
  const pt = river[Math.min(river.length - 1, Math.max(0, Math.floor(river.length * frac)))] ?? [700, 470];
  return { x: pt[0], y: pt[1] };
}
export function refreshFishingSpots() {
  const east = riverPointAt(RIVERS[0] ?? [], 0.72);
  const west = riverPointAt(RIVERS[1] ?? RIVERS[0] ?? [], 0.58);
  const mouthRiver = RIVERS[1] ?? RIVERS[0] ?? [];
  const mouth = mouthRiver[mouthRiver.length - 1] ?? [700, WORLD.seaY];
  FISHING_SPOTS.length = 0;
  FISHING_SPOTS.push(
    { id: "rio-leste", name: "rio do leste", x: east.x, y: east.y },
    { id: "rio-oeste", name: "rio do oeste", x: west.x, y: west.y },
    { id: "lago", name: "Lago Espelho", x: LAKE.x + LAKE.rx * 0.4, y: LAKE.y + LAKE.ry * 0.3 },
    { id: "mar", name: "Mar do Sul", x: WORLD.seaPoint.x, y: WORLD.seaPoint.y },
    { id: "delta", name: "foz do rio", x: mouth[0] + 30, y: mouth[1] - 10 },
  );
}
// Nada de cidade pronta: sem estradas, cercados, praça ou casas desenhadas.
// O mapa é natureza (rios, lago, mata, montanha, mar) + a Casa Central.
// Todo o resto — estradas, cercas, campos, casas — o jogador faz.
const inCapital = (x: number, y: number, pad = 0) =>
  ((x - capX()) / (96 + pad)) ** 2 + ((y - capY()) / (88 + pad)) ** 2 < 1;
const isFree = (x: number, y: number, pad = 6) =>
  !inCapital(x, y, pad) && !isWaterAt(x, y, 14);

// Decoração do mundo da seed: árvores nascem onde a mata da seed está,
// dunas no deserto dela, pedras no sopé dela. Mesma seed, mesma mata —
// e nenhuma árvore invade campo, capital, rio ou estrada do jogador.
interface Tree { x: number; y: number; r: number; v: number; pine: boolean; inForest: boolean; bakeKey?: string; bakeKeySeason?: number }
let TREES: Tree[] = [];
let TUFTS: { x: number; y: number; v: number }[] = [];
let FLOWERS: { x: number; y: number; v: number }[] = [];
let REEDS: { x: number; y: number; v: number }[] = [];
let DUNES: { x: number; y: number; w: number; v: number }[] = [];
let CRACKS: { x: number; y: number; a: number; l: number }[] = [];
let ROCKS: { x: number; y: number; r: number; v: number }[] = [];
let PATCHES: { x: number; y: number; rx: number; ry: number; v: number; rot: number }[] = [];
let BUSHES: { x: number; y: number; r: number; v: number }[] = [];
let PEAKS: [number, number, number][] = WORLD.peaks;
let FOAM: { x: number; y: number; v: number }[] = []; // espuma onde a praia encontra o mar

// ------------------------------------------------------------ chunks
// O mundo é dividido em pedaços de 320×320 para assar o terreno:
// decoração, fertilidade e navegação só existem/carregam ao redor da
// câmera; o resto espera fora da memória de desenho. Um item entra em
// todos os chunks que a caixa dele toca, para nada cortar na emenda.
export const CHUNK_SIZE = 320;
// Grade de chunks conforme o tamanho do mundo (Pequeno 7×5, Médio 9×6,
// Grande 13×9): só os chunks ao redor da câmera existem na memória.
export const chunkCols = () => Math.ceil(WORLD_W / CHUNK_SIZE);
export const chunkRows = () => Math.ceil(WORLD_H / CHUNK_SIZE);
export const CHUNK_COLS = 9; // compatibilidade (Médio)
export const CHUNK_ROWS = 6;
export interface ChunkBounds { x0: number; y0: number; x1: number; y1: number }
// Bounds sem prender no continente inicial: chunk gerado fora dele
// (cx/cy negativo ou além da grade) tem o mesmo tamanho de sempre.
export const chunkBounds = (chunkX: number, chunkY: number): ChunkBounds => ({
  x0: chunkX * CHUNK_SIZE - WORLD_OX,
  y0: chunkY * CHUNK_SIZE - WORLD_OY,
  x1: (chunkX + 1) * CHUNK_SIZE - WORLD_OX,
  y1: (chunkY + 1) * CHUNK_SIZE - WORLD_OY,
});
const boundsHit = (b: ChunkBounds, x0: number, y0: number, x1: number, y1: number, pad = 0) =>
  x1 >= b.x0 - pad && x0 <= b.x1 + pad && y1 >= b.y0 - pad && y0 <= b.y1 + pad;

interface DecorBucket {
  trees: Tree[];
  tufts: typeof TUFTS;
  flowers: typeof FLOWERS;
  reeds: typeof REEDS;
  dunes: typeof DUNES;
  cracks: typeof CRACKS;
  rocks: typeof ROCKS;
  patches: typeof PATCHES;
  bushes: typeof BUSHES;
  peaks: typeof PEAKS;
  foam: typeof FOAM;
}
const emptyBucket = (): DecorBucket => ({
  trees: [], tufts: [], flowers: [], reeds: [], dunes: [], cracks: [],
  rocks: [], patches: [], bushes: [], peaks: [], foam: [],
});
let DECOR_CHUNKS: DecorBucket[] = [];
function indexDecorChunks() {
  const COLS = chunkCols(), ROWS = chunkRows();
  DECOR_CHUNKS = Array.from({ length: COLS * ROWS }, emptyBucket);
  const add = <T,>(items: T[], pick: (bucket: DecorBucket) => T[], box: (item: T) => [number, number, number, number]) => {
    for (const item of items) {
      const [x0, y0, x1, y1] = box(item);
      const cx0 = Math.max(0, Math.min(COLS - 1, Math.floor((x0 + WORLD_OX) / CHUNK_SIZE)));
      const cx1 = Math.max(0, Math.min(COLS - 1, Math.floor((x1 + WORLD_OX) / CHUNK_SIZE)));
      const cy0 = Math.max(0, Math.min(ROWS - 1, Math.floor((y0 + WORLD_OY) / CHUNK_SIZE)));
      const cy1 = Math.max(0, Math.min(ROWS - 1, Math.floor((y1 + WORLD_OY) / CHUNK_SIZE)));
      for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) pick(DECOR_CHUNKS[cy * COLS + cx]!).push(item);
      }
    }
  };
  add(TREES, (b) => b.trees, (t) => [t.x - t.r * 1.25, t.y - t.r * 2.25, t.x + t.r * 1.25, t.y + t.r]);
  add(TUFTS, (b) => b.tufts, (t) => [t.x - 6, t.y - 12, t.x + 6, t.y + 3]);
  add(FLOWERS, (b) => b.flowers, (t) => [t.x - 4, t.y - 4, t.x + 4, t.y + 4]);
  add(REEDS, (b) => b.reeds, (t) => [t.x - 8, t.y - 26, t.x + 10, t.y + 4]);
  add(DUNES, (b) => b.dunes, (t) => [t.x - t.w, t.y - t.w, t.x + t.w, t.y + 8]);
  add(CRACKS, (b) => b.cracks, (t) => [t.x - t.l, t.y - t.l, t.x + t.l, t.y + t.l]);
  add(ROCKS, (b) => b.rocks, (t) => [t.x - t.r * 1.3, t.y - t.r, t.x + t.r * 1.3, t.y + t.r]);
  add(PATCHES, (b) => b.patches, (t) => [t.x - t.rx * 1.2, t.y - t.ry * 1.2, t.x + t.rx * 1.2, t.y + t.ry * 1.2]);
  add(BUSHES, (b) => b.bushes, (t) => [t.x - t.r * 1.3, t.y - t.r * 1.5, t.x + t.r * 1.3, t.y + t.r]);
  add(PEAKS, (b) => b.peaks, ([x, y, r]) => [x - r * 1.15, y - r, x + r * 1.15, y + r * 0.7]);
  add(FOAM, (b) => b.foam, (t) => [t.x - 20, t.y - 20, t.x + 20, t.y + 20]);
}

export function buildDecor(seedNum: number) {
  const rng = mulberry(seedNum ^ 0x9e3779b9);
  // densidade por área constante: mundo Grande tem mais mata no total,
  // mas cada chunk carrega o mesmo tanto que no Médio
  const areaK = (WORLD_W * WORLD_H) / (2700 * 1890);
  const scaled = (n: number) => Math.max(8, Math.round(n * areaK));
  // A decoração lê o bioma da grade: árvore onde a seed plantou mata,
  // duna onde ela fez deserto, junco onde a água encosta na terra.
  const TREE_DENSITY: Record<string, number> = {
    "floresta-antiga": 0.95, selva: 0.92, floresta: 0.82, taiga: 0.78,
    pantano: 0.3, delta: 0.16, pradaria: 0.07, colinas: 0.14, savana: 0.05, tundra: 0.04,
  };
  TREES = [];
  const cells = new Set<string>();
  let tries = 0;
  while (TREES.length < scaled(1450) && tries < scaled(19000)) {
    tries += 1;
    const x = -WORLD_OX + 18 + rng() * (WORLD_W - 36);
    const y = -WORLD_OY + 18 + rng() * (WORLD_H - 36);
    if (!isFree(x, y, 2)) continue;
    const biome = biomeInfoAt(x, y);
    const keep = TREE_DENSITY[biome.id] ?? 0;
    if (keep <= 0 || rng() > keep) continue;
    const cell = `${Math.floor(x / 27)},${Math.floor(y / 27)}`;
    if (cells.has(cell)) continue;
    cells.add(cell);
    const pine = biome.id === "taiga" ? rng() < 0.85
      : biome.id === "colinas" || biome.id === "montanha" ? rng() < 0.55
      : rng() < 0.16;
    TREES.push({
      x, y, r: 13 + rng() * 9.5, v: rng(), pine,
      inForest: biome.terrain === "floresta",
    });
  }
  TREES.sort((a, b) => a.y - b.y);
  const scatter = (n: number, ok: (x: number, y: number) => boolean) => {
    const out: { x: number; y: number; v: number }[] = [];
    let guard = 0;
    while (out.length < n && guard < n * 16) {
      guard += 1;
      const x = -WORLD_OX + rng() * WORLD_W;
      const y = -WORLD_OY + rng() * WORLD_H;
      if (ok(x, y)) out.push({ x, y, v: rng() });
    }
    return out;
  };
  const grassy = (x: number, y: number) => {
    const b = biomeInfoAt(x, y).id;
    return b === "pradaria" || b === "delta" || b === "colinas" || b === "floresta" || b === "savana";
  };
  TUFTS = scatter(scaled(1450), (x, y) => isFree(x, y, -2) && grassy(x, y));
  FLOWERS = scatter(scaled(500), (x, y) => {
    const b = biomeInfoAt(x, y).id;
    return isFree(x, y, 2) && (b === "pradaria" || b === "delta" || b === "floresta");
  });
  BUSHES = scatter(scaled(610), (x, y) => isFree(x, y, 4) && grassy(x, y))
    .map((b) => ({ ...b, r: 5 + b.v * 6.5 }));
  PATCHES = scatter(scaled(940), (x, y) => !inCapital(x, y, 2) && !isWaterAt(x, y, 16))
    .map((pt) => ({ ...pt, rx: 16 + pt.v * 46, ry: 9 + pt.v * 24, rot: pt.v * Math.PI }));
  // juncos: margem de lago, pântano e rio (distância à água da grade)
  REEDS = scatter(scaled(180), (x, y) => {
    if (inCapital(x, y, 4) || isWaterAt(x, y)) return false;
    const b = biomeInfoAt(x, y).id;
    return b === "pantano" || climateAt(x, y).distWater <= 26;
  });
  DUNES = scatter(scaled(56), (x, y) => biomeInfoAt(x, y).id === "deserto")
    .map((d) => ({ ...d, w: 26 + d.v * 48 }));
  CRACKS = scatter(scaled(58), (x, y) => {
    const b = biomeInfoAt(x, y).id;
    return b === "deserto" || b === "savana";
  }).map((c) => ({ ...c, a: c.v * Math.PI, l: 12 + c.v * 28 }));
  ROCKS = scatter(scaled(88), (x, y) => {
    const b = biomeInfoAt(x, y).id;
    return (b === "montanha" || b === "colinas" || b === "picos-gelados") && !isWaterAt(x, y);
  }).map((r) => ({ ...r, r: 3.5 + r.v * 7 }));
  // espuma da costa: pontos de praia encostados no mar
  FOAM = scatter(scaled(125), (x, y) => biomeInfoAt(x, y).id === "praia" && climateAt(x, y).distWater <= 22);
  PEAKS = WORLD.peaks;
  indexDecorChunks();
  refreshFishingSpots();
}
buildDecor(WORLD.seedNum);

interface House { x: number; y: number; w: number; v: number; roof: string }

// Paleta naturalista original: verde de campo e mata de verdade,
// terra e areia quentes, água azul — o mundo é vivo por estação.
const SEASON_PALETTES = [
  // vale aconchegante: verde vivo, terra quente, cor de desenho animado
  { base: "#9cc45e", meadow: "#84b84e", meadow2: "#6fa843", dry: "#d8c078", forest: "#4f7f3e", desert: "#eccf92",
    tree: "#35702c", tree2: "#4c9436", pine: "#26543a", soil: "#8a5f36", plaza: "#c2a878", overlay: "rgba(150,220,120,0.05)" },
  { base: "#a8c25e", meadow: "#8fb84e", meadow2: "#7aa843", dry: "#e6c87e", forest: "#56823e", desert: "#f2d89c",
    tree: "#3c7a2c", tree2: "#589c36", pine: "#2c5c3a", soil: "#94683a", plaza: "#c6ac7e", overlay: "rgba(255,190,70,0.08)" },
  { base: "#c2a55e", meadow: "#b08f4a", meadow2: "#9c7c3e", dry: "#e8c87e", forest: "#7f7038", desert: "#f0d296",
    tree: "#c05e1e", tree2: "#d47e26", pine: "#44663e", soil: "#86603c", plaza: "#c0a276", overlay: "rgba(220,130,50,0.07)" },
  { base: "#b4bda0", meadow: "#9cab84", meadow2: "#879873", dry: "#dcc8a2", forest: "#6b7f60", desert: "#e8d6ae",
    tree: "#637d5a", tree2: "#7c9470", pine: "#35584c", soil: "#7d6c50", plaza: "#b2a488", overlay: "rgba(170,200,230,0.12)" },
];
type Palette = (typeof SEASON_PALETTES)[number];

export interface Camera { zoom: number; panX: number; panY: number }

// ---- Ponte para o renderizador PixiJS (pixi-renderer.ts) ----
// O Canvas e o Pixi compartilham câmera, agentes, chunks e regras de
// desenho; o que muda é só como a cena vira pixel. Estes tipos são o
// contrato entre os dois: chunks de terreno/overlay já assados em
// canvas (viram textura), entidades assáveis em sprite com cache por
// variante, rótulos e cenas episódicas.
export interface ChunkSprite {
  id: string;
  canvas: HTMLCanvasElement;
  x: number; y: number; w: number; h: number;
}
export interface EntSprite {
  kind: string;
  x: number; y: number; sortY: number;
  w: number; h: number;
  anchorFx: number; anchorFy: number;
  key: string;
  draw: () => void;
  prepare?: () => () => void;
  rotation?: number;
  alpha?: number;
  flipX?: boolean;
  sway?: number;
  shadowRx?: number; shadowRy?: number; shadowAlpha?: number;
}
export interface LabelItem {
  x: number; y: number; text: string;
  size: number; color: string; font: string; weight: number;
  bg?: string; border?: string; padX?: number; padY?: number;
}
export interface SceneSprite {
  key: string;
  draw: () => void;
}
// Zoom da câmera principal é zoom de CONSTRUÇÃO com limite duro medido
// em largura de mundo visível: afastar mostra no máximo ~980 unidades
// (760 no celular) e aproximar para em ~360 (300 no celular), igual no
// Pequeno e no Grande. Nunca o continente inteiro na câmera — ver o
// mundo é trabalho do mapa grande em tiles (minimapa/JourneyMap). Era o
// afastamento total que travava: todos os chunks e entidades de uma vez.

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private agents: Agent[] = [];
  private agentHash = new SpatialHash<Agent>(64);
  private particles = new ParticlePool(512); // SoA, sem alocação por quadro
  private floaters: { x: number; y: number; text: string; color: string; life: number }[] = [];
  // árvores caindo agora (animação transitória, teto rígido): a derrubada
  // de verdade mora no estado (felledTrees/saplings), isto é só o tombo
  private fallingTrees: { x: number; y: number; r: number; pine: boolean; v: number; dir: number; t: number }[] = [];
  private adaptive = new AdaptiveQualityGovernor();
  // backing Canvas estabilizado/coalescido (ver BackingResolutionStabilizer):
  // geometria da câmera muda na hora, realocação do canvas não
  private backing = new BackingResolutionStabilizer();
  private appliedViewW = 0;
  private appliedViewH = 0;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private resizeTimerKey = "";
  private perfLowClass = false;
  // orçamento global de bake/upload do quadro (scheduler único):
  // terreno, overlay, entidade (Pixi) e cena debitam daqui.
  private frameBudget = new FrameBakeBudget();
  private budgetArmed = false;
  private qualityCache: { level: number; value: { scale: number; detail: 0 | 1 | 2; dprCap: number; chunkBudgetMs: number; ringPad: number; particleMul: number; cacheCap: number } } | null = null;
  private viewCache: { scale: number; offX: number; offY: number; viewW: number; viewH: number; view: { x: number; y: number; w: number; h: number } } | null = null;
  private bucketsCache: { key: string; buckets: DecorBucket[] } | null = null;
  private felledCache: { src: string[] | undefined; len: number; set: Set<string> } | null = null;
  private cavesFoundCache: { src: string[] | undefined; len: number; set: Set<string> } | null = null;
  private wantedCache = new Map<string, { cx: number; cy: number; id: string; dist: number }[]>();
  private exploredHashCache: { src: string; hash: number } | null = null;
  private lastWorkMs = 6;
  private pixiStats = {
    backingW: 0, backingH: 0, texturesCached: 0,
    textureBytes: 0, spritesPooled: 0,
  };
  private chunkLodPrev = 1;
  private chunkBucketPrev = 0;
  private spawnAcc = 0;
  private reservations = new ReservationBook();
  private homeSyncKey = 0;
  private idleHandle: number | null = null;
  private coarsePointer = typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(pointer: coarse)").matches;
  private time = 0;
  private loggedSections = new Set<string>();
  scale = 1; offX = 0; offY = 0;
  viewW = 0; viewH = 0;
  camera: Camera = { zoom: 1, panX: 0, panY: 0 };
  private zoomGoal: number | null = null; // zoom suave: alvo + âncora na tela
  private zoomAnchor = { x: 0, y: 0 };
  private cameraInit = false;
  dayProgress = 0.3; // 0..1 = 0h..24h do dia do reino
  buildGrid = false; // grade de construção (linhas-guia + encaixe)
  private darkness = 0; // 0 = meio-dia, 1 = madrugada fechada
  private sunDx = -0.42;
  private sunDy = 0.34;
  private shadowK = 1;
  hideLabels = false; // modo foto
  layer: MapLayer = "nenhuma"; // camada de informação sobre o mapa
  private nav: NavGrid | null = null;
  private pathCache = new PathCache();
  // Rotas dos aldeões: pedidos do quadro juntam num lote só para o
  // Worker (Float32Array transferível); cache quente responde na hora.
  private routeQueue: {
    agent: Agent; seq: number;
    from: PathPoint; to: PathPoint; state: GameState;
  }[] = [];
  private routeFlushScheduled = false;
  private agentSeq = 0;
  private fertilityChunks = new ChunkStreamer<HTMLCanvasElement>(36);
  private fertilityKey = "";
  preview: { kind: "estrada" | "cerca" | "campo" | "praca" | "desmatar" | "reflorestar" | "zona-floresta" | "zona-mineracao" | "zona-coleta" | "zona-preservacao"; points: [number, number][] } | null = null;
  private equipTiers: Record<string, number> = {}; // nível da ferramenta/armadura na mão do povo
  ghost: { type: string; x: number; y: number; valid: boolean } | null = null; // prévia da obra sob o cursor/dedo
  private staticChunks = new ChunkStreamer<HTMLCanvasElement>(64);
  private staticChunkKey = "";
  private sampleCache = new Map<string, { x: number; y: number; nx: number; ny: number; t: number }[]>();
  private backdropCache: { key: string; canvas: HTMLCanvasElement } | null = null;
  // névoa do mundo aberto: fontes cacheadas + camada assada única
  // (gradiente) compartilhada Canvas/Pixi, refeita só quando a câmera
  // anda de verdade ou o conhecido cresce (era/estrada/território)
  private fogCache: { key: string; sources: FogSource[] } | null = null;
  private fogCanvasCache: {
    key: string; canvas: HTMLCanvasElement;
    x: number; y: number; w: number; h: number;
  } | null = null;
  // Arquitetura em camadas com tempo por seção (diagnóstico): terreno
  // em chunks, objetos, povo, efeitos e luz medidos separadamente.
  private sectionMs: Record<string, number> = {};
  private activeAgents: Agent[] = [];
  private pendingFells: { job: NonNullable<Agent["treeJob"]>; agentX: number }[] = [];
  private equipKey = "";
  simTickPending = false; // tick diário no Worker: mutações esperam
  // Quem está desenhando de verdade (medidor honesto): o App troca
  // este rótulo conforme o modo Canvas/Pixi ativo.
  rendererLabel = "Canvas 2D em camadas (chunks + culling)";
  // Miniatura alternativa (modo Pixi extrai do WebGL); null = canvas 2D.
  thumbProvider: (() => string | null) | null = null;
  // Foto em tamanho cheio alternativa (Pixi extrai do WebGL e registra
  // aqui ao nascer); null = canvas 2D atual. capturePhotoPng() é o
  // método único do modo foto nos dois renderizadores.
  photoProvider: (() => HTMLCanvasElement | null) | null = null;
  // Fase 2: leitura visual do estado, recalculada 1x por quadro em
  // updateFrame (rio/clima/feira/ladrão) e compartilhada Canvas+Pixi.
  private riverVis: RiverVisual = riverVisualOf({});
  private weatherVis: WeatherVisual = "nenhum";
  // transição suave do clima: véu cruza em ~1,4s entre climas (sem
  // piscar ao trocar chuva/neve/neblina nem ao mudar de LOD) e o
  // solo molhado/seco acompanha com a mesma suavidade
  private veilFrom: WeatherVisual = "nenhum";
  private veilTo: WeatherVisual = "nenhum";
  private veilT = 1;
  private veilLodK = 1;
  private groundWetK = 0;
  private groundDryK = 0;
  private groundClock = 0;
  private fairToday = false;
  private thiefPos: { x: number; y: number } | null = null;
  private bridgeCache: { key: string; pts: { x: number; y: number }[] } | null = null;
  private phase2Sig = "";
  // LOD de entidade com histerese (limiares em engine-core): longe =
  // marcador sem sombra/rótulo/partícula; médio = sprite simples sem
  // sombra; perto = detalhe completo. Atualizado uma vez por quadro.
  private entityLod: LodTier = 1;
  // cavernas da seed (determinísticas): cache local por mundo para não
  // chamar caves() em loop quente; descoberta nova ganha floater uma vez
  private caveCache: { key: string; list: CaveSite[] } | null = null;
  private knownCaves: Set<string> | null = null;
  private pendingCaveFx = new Set<string>();
  // Contadores do último quadro (medidor honesto, sem alocar por quadro):
  // desenhadas x candidatas depois do culling, nos dois renderizadores.
  // buffers SoA reutilizáveis p/ o sort da cena no núcleo Rust
  private sceneSortX = new Float32Array(1024);
  private sceneSortY = new Float32Array(1024);
  private sceneSortKind = new Uint8Array(1024);
  private sceneSortFlags = new Uint8Array(1024);
  private sceneSortCaps = new Uint32Array([0]);
  private sceneSortKeep = new Float32Array([1]);
  private drawStats = {
    entitiesDrawn: 0, entitiesTotal: 0,
    agentsDrawn: 0, agentsTotal: 0,
    animalsDrawn: 0, animalsTotal: 0, herdWaiting: 0,
    particlesDrawn: 0, particlesTotal: 0,
    labelsDrawn: 0, spritesActive: 0, drawCallsApprox: 0,
  };

  constructor(private canvas: HTMLCanvasElement) {
    // núcleo Rust/WASM assíncrono: até ficar pronto (e se falhar),
    // os kernels TS idênticos cobrem — nunca tela preta por WASM
    void initWasmCore();
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas 2d indisponível");
    this.ctx = ctx;
  }

  // Novo mundo (seed nova ou save carregado): decoração da seed, caches
  // limpos, povo renascendo ao redor da Casa Central e câmera nela.
  setWorld() {
    buildDecor(WORLD.seedNum);
    this.staticChunks.clear();
    this.staticChunkKey = "";
    this.fertilityChunks.clear();
    this.fertilityKey = "";
    this.nav = null;
    this.pathCache = new PathCache();
    this.routeQueue = [];
    this.agents = [];
    this.reservations = new ReservationBook();
    this.particles.clear();
    this.floaters = [];
    this.caveCache = null;
    this.knownCaves = null;
    this.pendingCaveFx.clear();
    this.preview = null;
    this.ghost = null;
    this.cameraInit = false;
    this.sampleCache.clear();
    this.backdropCache = null;
    this.fogCache = null;
    this.fogCanvasCache = null;
    this.pendingFells = [];
    this.bridgeCache = null;
    this.thiefPos = null;
    this.homeSyncKey = 0;
    this.equipKey = "";
    this.resize();
    this.centerOn(capX(), capY(), this.homeZoom());
  }

  // Qualidade/distância de renderização (Automática/Baixa/Média/Alta),
  // preferência salva no aparelho. Automática deixa o governador de
  // quadro descer/subir degraus conforme o aparelho aguenta.
  setQuality(mode: QualityMode) {
    this.adaptive.setMode(mode);
    this.staticChunks.setCapacity(this.quality().cacheCap);
    this.syncPerfClass();
    // escolha explícita do jogador: aplica já, sem histerese
    this.resize(true);
  }
  // Degrau baixo desliga o backdrop-filter da UI (theme.css
  // .maloria-perf-low): blur de vidro sobre um canvas que muda todo
  // quadro é composição de tela grande a cada frame. Histerese:
  // entra no nível <=1, só sai no >=3 (não pisca a UI na fronteira).
  private syncPerfClass() {
    const level = this.adaptive.levelIndex;
    const low = level <= 1 ? true : level >= 3 ? false : this.perfLowClass;
    if (low === this.perfLowClass) return;
    this.perfLowClass = low;
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("maloria-perf-low", low);
    }
  }
  qualityMode(): QualityMode { return this.adaptive.mode; }
  // Degrau adaptativo vigente (o Pixi lê backing/bake/efeitos daqui).
  adaptiveQuality(): AdaptiveQuality {
    return this.adaptive.state(this.coarsePointer);
  }
  // Trabalho de CPU do desenho (Canvas ou Pixi) do último quadro:
  // é a folga real que autoriza o governador a subir de degrau num
  // aparelho de 60Hz, onde o intervalo do rAF nunca cai de 16,7ms.
  noteFrameWork(ms: number) {
    if (ms >= 0 && ms < 250) this.lastWorkMs = ms;
  }
  // Medidor de desempenho (Configurações, desligado por padrão):
  // leitura agregada, sem alocar por quadro.
  perfInfo() {
    const st = this.staticChunks.stats();
    let bottleneck = "—";
    let bottleneckMs = 0;
    for (const [name, ms] of Object.entries(this.sectionMs)) {
      if (ms > bottleneckMs) { bottleneckMs = ms; bottleneck = name; }
    }
    return {
      renderer: this.rendererLabel,
      bottleneck,
      bottleneckMs,
      sectionMs: { ...this.sectionMs },
      navBuiltChunks: this.nav ? navBuiltChunks(this.nav) : 0,
      navTotalChunks: this.nav?.totalChunks ?? 0,
      routesPending: this.agents.reduce((n, a) => n + (a.routePending ? 1 : 0), 0),
      rastersCached: 0, // terreno pinta no bake (sem raster do Worker)
      agents: this.agents.length,
      particles: this.particles.count,
      chunksCached: st.size,
      chunksCapacity: st.capacity,
      chunksQueued: st.queued,
      chunkBuilds: st.builds,
      internalW: this.canvas.width,
      internalH: this.canvas.height,
      quality: this.qualityMode(),
      // medidor honesto do governador: fps médio (EMA do intervalo
      // real do rAF), pior quadro recente e degrau vigente
      fpsAvg: Math.round(this.adaptive.fpsAvg * 10) / 10,
      frameEmaMs: Math.round(this.adaptive.frameEmaMs * 10) / 10,
      worstFrameMs: Math.round(this.adaptive.worstFrameMs * 10) / 10,
      workEmaMs: Math.round(this.adaptive.workEma * 10) / 10,
      qualityLevel: this.adaptive.levelIndex,
      qualityName: this.adaptiveQuality().name,
      backingCap: this.adaptiveQuality().backingCap,
      backingW: this.pixiStats.backingW || this.canvas.width,
      backingH: this.pixiStats.backingH || this.canvas.height,
      texturesCached: this.pixiStats.texturesCached,
      textureBytes: this.pixiStats.textureBytes,
      spritesPooled: this.pixiStats.spritesPooled,
      zoom: Math.round(this.camera.zoom * 100),
      // culling/LOD do último quadro: desenhadas x candidatas
      lod: LOD_NAMES[this.entityLod],
      lodTier: this.entityLod,
      entitiesDrawn: this.drawStats.entitiesDrawn,
      entitiesTotal: this.drawStats.entitiesTotal,
      agentsDrawn: this.drawStats.agentsDrawn,
      agentsTotal: this.drawStats.agentsTotal,
      animalsDrawn: this.drawStats.animalsDrawn,
      animalsTotal: this.drawStats.animalsTotal,
      herdWaiting: this.drawStats.herdWaiting,
      particlesDrawn: this.drawStats.particlesDrawn,
      particlesTotal: this.drawStats.particlesTotal,
      labelsDrawn: this.drawStats.labelsDrawn,
      spritesActive: this.drawStats.spritesActive,
      // aproximação honesta (sprites ativos + camadas Graphics/Text):
      // o Pixi não expõe draw calls sem hack frágil no renderer interno
      drawCallsApprox: this.drawStats.drawCallsApprox,
    };
  }
  // Largura interna sem montar o objeto inteiro do perfInfo (caminho
  // quente do Pixi, que só precisa da resolução adaptativa).
  internalWidth(): number { return this.canvas.width; }
  // LOD de entidade vigente (com histerese, atualizado em updateFrame).
  lodNow(): LodTier { return this.entityLod; }
  // Resolução de assado das entidades (Pixi) por faixa de zoom: perto
  // há menos entidades na tela (culling), então assar maior custa
  // pouco e o sprite não borra no teto novo (tablet 240 / PC 200
  // unidades visíveis; scale ~4,3-5,3 no tablet, 6,4 num PC de 1280).
  // Faixas por scale: <=1.5 -> 2x (como sempre), <=3 -> 3x, <=5 -> 4x,
  // acima -> 6x, com teto de ~896px no maior lado da textura (obra
  // grande não vira textura gigante; o teto LRU do Pixi é o mesmo e
  // as variantes de zoom menor envelhecem para fora do cache).
  bakeScaleFor(w: number, h: number): number {
    return spriteResolutionForZoom(
      this.scale, w, h, this.adaptiveQuality().bakeK);
  }
  // Faixa extra de resolução dos chunks assados (terreno/overlay) no
  // zoom próximo: 0 = SS histórico do LOD, 1/2 = SS maior. Entra no id
  // do chunk para não servir chunk borrado assado de longe.
  private chunkScaleBucket(): number {
    // histerese ±12% nos limiares: pinçar na fronteira não fica
    // reassando chunk entre dois buckets (era rebake por oscilação)
    const cuts = [1.5, 2.5, 3.8];
    let bucket = this.chunkBucketPrev;
    while (bucket < 3 && this.scale > cuts[bucket]! * 1.12) bucket += 1;
    while (bucket > 0 && this.scale <= cuts[bucket - 1]! * 0.88) bucket -= 1;
    this.chunkBucketPrev = bucket;
    return bucket;
  }
  private chunkSS(lod: number, bucket: number): number {
    // contrato BAKE_SCALE (parchment.ts): perto 2.2 -> 3.85 no zoom
    // máximo; nunca mais chunk de 1.15 esticado em tela retina
    return chunkBakeScale(lod, bucket, this.adaptiveQuality().bakeK);
  }
  // Compensação de traço no zoom bem próximo: seleção/ghost mantêm a
  // espessura de tela em vez de virar faixa grossa (só acima de 2.2,
  // para não mudar o visual nos zooms de sempre).
  private nearStrokeK(): number {
    return Math.min(1, 2.2 / Math.max(0.2, this.scale));
  }
  // O Pixi reporta sprites/draw calls aproximados do quadro dele aqui,
  // para o medidor mostrar os mesmos contadores nos dois modos.
  notePixiStats(
    spritesActive: number, drawCallsApprox: number,
    extra?: Partial<typeof this.pixiStats>,
  ) {
    this.drawStats.spritesActive = spritesActive;
    this.drawStats.drawCallsApprox = drawCallsApprox;
    if (extra) Object.assign(this.pixiStats, extra);
  }
  noteParticlesDrawn(drawn: number, total: number) {
    this.drawStats.particlesDrawn = drawn;
    this.drawStats.particlesTotal = total;
  }
  // Viewport em coordenadas do mundo (origem Casa Central = 0,0 local)
  // como ViewRect para o culling puro de engine-core.
  private viewRect(pad = 0): ViewRect {
    const view = this.viewportWorld();
    return {
      x0: view.x - WORLD_OX - pad, y0: view.y - WORLD_OY - pad,
      x1: view.x - WORLD_OX + view.w + pad,
      y1: view.y - WORLD_OY + view.h + pad,
    };
  }
  private quality() {
    const q = this.adaptiveQuality();
    const hit = this.qualityCache;
    if (hit && hit.level === q.level) return hit.value;
    const value = {
      scale: 1, detail: q.detail, dprCap: q.backingCap,
      chunkBudgetMs: q.chunkBudgetMs, ringPad: q.ringPad,
      particleMul: q.particleMul, cacheCap: q.cacheCap,
    };
    this.qualityCache = { level: q.level, value };
    return value;
  }
  // Abre o orçamento global do quadro (updateFrame chama; o Pixi
  // consome o mesmo objeto via bakeBudget()).
  beginFrameBakeBudget(): void {
    const q = this.adaptiveQuality();
    this.frameBudget.begin(q.frameBakeBudgetMs, q.uploadCap);
    this.budgetArmed = true;
  }
  bakeBudget(): FrameBakeBudget {
    // Pixi chamado sem updateFrame antes (teste/atalho): abre um
    // orçamento novo em vez de herdar o esgotado do quadro passado.
    if (!this.budgetArmed) this.beginFrameBakeBudget();
    return this.frameBudget;
  }
  disarmBakeBudget(): void { this.budgetArmed = false; }

  // Um timer só, coalescido: geometria é debounce (cada evento do
  // arrasto empurra o prazo; aplica 140ms depois de assentar) e
  // resolução é dedupe (pedido repetido não empurra a sustentação).
  private scheduleResize(delayMs: number, force: boolean, key: string) {
    if (key !== "view" && this.resizeTimer !== null
      && this.resizeTimerKey === key) return;
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    this.resizeTimerKey = key;
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      this.resizeTimerKey = "";
      this.resize(force);
    }, delayMs);
  }
  // Idempotente e coalescido: repetir com o mesmo tamanho/degrau
  // não toca em canvas.width (atribuir limpa e realoca o buffer —
  // era o piscar). Mudança de geometria (arrastar janela, girar,
  // barra do navegador) atualiza câmera/CSS na hora e só realoca o
  // backing quando o tamanho assenta por 140ms; até lá o navegador
  // estica o buffer antigo, sem frame em branco. Mudança só de
  // resolução (governador) passa pelo estabilizador e agenda a
  // reaplicação quando a sustentação vencer.
  resize(force = false) {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth, h = parent.clientHeight;
    if (w <= 0 || h <= 0) return;
    const firstInit = !this.cameraInit;
    this.viewW = w; this.viewH = h;
    if (firstInit) {
      this.cameraInit = true;
      this.camera.zoom = this.homeZoom();
    }
    const q = this.adaptiveQuality();
    const desired = backingResolutionFor(
      window.devicePixelRatio || 1, q.backingCap, w, h,
      q.backingBudgetMul);
    const viewChanged = this.appliedViewW > 0
      && (Math.abs(w - this.appliedViewW) > 1
        || Math.abs(h - this.appliedViewH) > 1);
    if (!force && !firstInit && viewChanged) {
      this.scheduleResize(140, true, "view");
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
      // desenho em coordenadas CSS mapeado no buffer antigo inteiro
      const k = this.canvas.width / w;
      this.ctx.setTransform(k, 0, 0, k, 0, 0);
      this.layout();
      return;
    }
    const res = this.backing.update(
      desired, performance.now(), force || firstInit);
    if (res !== desired) {
      // desejo ainda não sustentado/travado: reavalia quando vencer
      // (descer ~1s, subir ~5s; a trava de subida pode pedir mais
      // uma rodada — um timer barato, nunca realocação em série)
      this.scheduleResize(desired < res ? 1100 : 5100, false,
        `res:${desired}`);
    } else if (this.resizeTimer !== null
      && this.resizeTimerKey.startsWith("res:")) {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = null;
      this.resizeTimerKey = "";
    }
    const cw = Math.max(1, Math.round(w * res));
    const ch = Math.max(1, Math.round(h * res));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    this.appliedViewW = w;
    this.appliedViewH = h;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    const k = cw / w;
    this.ctx.setTransform(k, 0, 0, k, 0, 0);
    this.layout();
    if (firstInit && h > w) this.centerOn(capX(), capY());
  }
  // Recalcula escala/pan sem ler layout nem tocar no canvas: é o caminho
  // quente de arrasto, pinça e inércia (vários por quadro, custo ~zero).
  private layout() {
    const w = this.viewW, h = this.viewH;
    if (w <= 0 || h <= 0) return;
    this.camera.zoom = clampZoom(this.camera.zoom, this.zoomLimits());
    this.scale = this.baseScale() * this.camera.zoom;
    // câmera livre: pode sair do continente inicial e andar pelo mundo
    // gerado (a névoa esconde o não conhecido, não uma parede). Teto
    // só de sanidade numérica, muito além de qualquer exploração real.
    const maxPan = 8_000_000 * this.scale;
    this.camera.panX = clamp(this.camera.panX, -maxPan, maxPan);
    this.camera.panY = clamp(this.camera.panY, -maxPan, maxPan);
    this.offX = (w - WORLD_W * this.scale) / 2 + this.camera.panX;
    this.offY = (h - WORLD_H * this.scale) / 2 + this.camera.panY;
  }

  // ------------------------------------------------------------ câmera
  private baseScale(): number {
    if (this.viewW <= 0 || this.viewH <= 0) return 0.2;
    return Math.min(this.viewW / WORLD_W, this.viewH / WORLD_H);
  }
  zoomLimits(): ZoomLimits {
    return cameraZoomLimits(
      Math.max(1, this.viewW), Math.max(1, this.viewH), WORLD_W, WORLD_H,
      this.coarsePointer,
    );
  }
  minZoom(): number { return this.zoomLimits().minZoom; }
  maxZoom(): number { return this.zoomLimits().maxZoom; }
  isNearMaxZoom(): boolean { return this.camera.zoom > this.maxZoom() * 0.82; }
  // % de zoom legível: 100% = abertura na Casa Central, igual em
  // qualquer tamanho de mundo/tela.
  zoomPercent(): number {
    return Math.round((this.camera.zoom / Math.max(0.0001, this.homeZoom())) * 100);
  }
  // zoom de abertura: perto da Casa Central, vila e entorno na tela
  homeZoom(): number {
    if (this.viewW <= 0) return 3;
    const targetWidth = this.viewH > this.viewW ? 620 : 920;
    return clampZoom((this.viewW / targetWidth) / this.baseScale(), this.zoomLimits());
  }
  // Zoom ancorado num ponto da tela (cursor do mouse ou meio da pinça):
  // o lugar do mundo sob o dedo/cursor continua sob ele. Bater no
  // limite é suave: o alvo simplesmente para no teto/piso.
  zoomAt(sx: number, sy: number, factor: number) {
    const base = this.zoomGoal ?? this.camera.zoom;
    this.zoomGoal = clampZoom(base * factor, this.zoomLimits());
    this.zoomAnchor = { x: sx, y: sy };
  }
  private tickCamera(dt: number) {
    if (this.zoomGoal === null) return;
    const diff = this.zoomGoal - this.camera.zoom;
    if (Math.abs(diff) < 0.0012) {
      this.camera.zoom = this.zoomGoal;
      this.zoomGoal = null;
      this.layout();
      return;
    }
    const { x: sx, y: sy } = this.zoomAnchor;
    const before = this.worldFromScreen(sx, sy);
    this.camera.zoom += diff * (1 - Math.exp(-Math.max(dt, 0.008) * 11));
    this.layout();
    const after = this.worldFromScreen(sx, sy);
    this.camera.panX += (after.x - before.x) * this.scale;
    this.camera.panY += (after.y - before.y) * this.scale;
    this.layout();
  }
  panBy(dx: number, dy: number) {
    this.camera.panX += dx;
    this.camera.panY += dy;
    this.layout();
  }
  centerOn(wx: number, wy: number, zoom?: number) {
    this.zoomGoal = null;
    if (zoom !== undefined) this.camera.zoom = clampZoom(zoom, this.zoomLimits());
    this.layout();
    this.camera.panX += this.viewW / 2 - (this.offX + (wx + WORLD_OX) * this.scale);
    this.camera.panY += this.viewH / 2 - (this.offY + (wy + WORLD_OY) * this.scale);
    this.layout();
  }
  // afastamento máximo de construção (o continente inteiro mora no
  // mapa grande do minimapa, não na câmera)
  fitWorld() {
    this.zoomGoal = null;
    this.camera.zoom = this.minZoom();
    this.layout();
  }
  // retângulo do mundo visível (para o minimapa)
  viewportWorld(): { x: number; y: number; w: number; h: number } {
    // cache por câmera: era um objeto novo por chamada (~15/quadro
    // entre coleta, chunks, rótulos, tochas e Pixi). Quem lê não muta.
    const c = this.viewCache;
    if (c && c.scale === this.scale && c.offX === this.offX
      && c.offY === this.offY && c.viewW === this.viewW
      && c.viewH === this.viewH) return c.view;
    const tl = this.worldFromScreen(0, 0);
    const view = {
      x: tl.x + WORLD_OX, y: tl.y + WORLD_OY,
      w: this.viewW / this.scale, h: this.viewH / this.scale,
    };
    this.viewCache = {
      scale: this.scale, offX: this.offX, offY: this.offY,
      viewW: this.viewW, viewH: this.viewH, view,
    };
    return view;
  }
  // rótulos mantêm tamanho legível em qualquer zoom
  labelScale(): number {
    return clamp(0.78 / Math.max(0.2, this.scale), 0.34, 1.35);
  }
  // Miniatura do mundo para a lista de saves: a foto
  // atual da câmera, pequena e leve, guardada junto do save.
  snapshotThumb(): string | null {
    if (this.thumbProvider) {
      try {
        const url = this.thumbProvider();
        if (url) return url;
      } catch { /* cai para a foto do canvas abaixo */ }
    }
    try {
      if (typeof document === "undefined" || this.canvas.width < 8) return null;
      const c = document.createElement("canvas");
      c.width = 384; c.height = 216;
      const cctx = c.getContext("2d");
      if (!cctx) return null;
      const srcRatio = this.canvas.width / this.canvas.height;
      const dstRatio = 384 / 216;
      let sw = this.canvas.width, sh = this.canvas.height, sx = 0, sy = 0;
      if (srcRatio > dstRatio) { sw = sh * dstRatio; sx = (this.canvas.width - sw) / 2; }
      else { sh = sw / dstRatio; sy = (this.canvas.height - sh) / 2; }
      cctx.drawImage(this.canvas, sx, sy, sw, sh, 0, 0, 384, 216);
      const url = c.toDataURL("image/jpeg", 0.55);
      // teto do servidor: se passar, tenta menor em vez de perder a foto
      if (url.length <= 110_000) return url;
      const small = document.createElement("canvas");
      small.width = 256; small.height = 144;
      const sctx = small.getContext("2d");
      if (!sctx) return null;
      sctx.drawImage(c, 0, 0, 256, 144);
      const smallUrl = small.toDataURL("image/jpeg", 0.5);
      return smallUrl.length <= 110_000 ? smallUrl : null;
    } catch {
      return null;
    }
  }

  // Solo molhado/seco perto da vila: poças com brilho na chuva,
  // rachaduras na seca. Posições determinísticas (hash do índice),
  // culling por viewport e teto por LOD — mesma lista nos dois modos.
  groundWeatherSpots(s: GameState): {
    x: number; y: number; rx: number; ry: number;
    kind: "poca" | "rachadura"; seed: number;
  }[] {
    if (this.entityLod === 0) return [];
    const cap = this.entityLod === 1 ? 24 : 48;
    const moisture = s.fields.length > 0
      ? s.fields.reduce((a, f) => a + (f.moisture ?? 0.55), 0) / s.fields.length
      : null;
    const dry = drynessOf(s.dryDays, moisture);
    const wet = this.weatherVis === "chuva" ? 1
      : this.weatherVis === "neblina" ? 0.45
      : moisture !== null && moisture > 0.78 ? 0.5 : 0;
    if (dry < 0.18 && wet <= 0) return [];
    const view = this.viewRect(70);
    const out: ReturnType<Renderer["groundWeatherSpots"]> = [];
    const push = (x: number, y: number, seed: number) => {
      if (out.length >= cap) return;
      if (!pointInView(x, y, view, 30) || isWaterAt(x, y)) return;
      const h1 = hash01(seed * 12.9898);
      const h2 = hash01(seed * 78.233);
      if (wet > 0 && h1 < wet) {
        out.push({
          x, y, rx: 9 + h2 * 15, ry: 3.6 + h2 * 4.6,
          kind: "poca", seed,
        });
      } else if (dry >= 0.18 && h1 < dry) {
        out.push({
          x, y, rx: 10 + h2 * 14, ry: 5 + h2 * 5,
          kind: "rachadura", seed,
        });
      }
    };
    // anel pisado ao redor da Casa Central + frente das casas/obras
    for (let i = 0; i < 72 && out.length < cap; i++) {
      const ang = hash01(i * 3.7) * Math.PI * 2;
      const rad = 66 + hash01(i * 9.1) * 190;
      push(capX() + Math.cos(ang) * rad, capY() + 14 + Math.sin(ang) * rad * 0.86, i + 1);
    }
    let bi = 0;
    for (const b of s.buildings) {
      bi += 1;
      if (b.built < 1 || out.length >= cap) continue;
      push(b.x + (hash01(bi * 5.3) - 0.5) * 56, b.y + 34 + hash01(bi * 7.9) * 22, 500 + bi);
    }
    return out;
  }
  private drawGroundWeather(s: GameState) {
    const ctx = this.ctx;
    // molhado/seco entram e saem aos poucos (poça não nasce pronta
    // nem rachadura some de repente quando o clima vira)
    const gdt = Math.max(0, Math.min(0.1, this.time - this.groundClock));
    this.groundClock = this.time;
    const moisture = s.fields.length > 0
      ? s.fields.reduce((a, f) => a + (f.moisture ?? 0.55), 0) / s.fields.length
      : null;
    const wetTarget = this.weatherVis === "chuva" ? 1
      : this.weatherVis === "neblina" ? 0.45
      : moisture !== null && moisture > 0.78 ? 0.5 : 0;
    const dryTarget = drynessOf(s.dryDays, moisture);
    const ease = 1 - Math.exp(-gdt * 1.6);
    this.groundWetK += (wetTarget - this.groundWetK) * ease;
    this.groundDryK += (dryTarget - this.groundDryK) * ease;
    for (const spot of this.groundWeatherSpots(s)) {
      const strength = spot.kind === "poca" ? this.groundWetK : this.groundDryK;
      if (strength < 0.03) continue;
      ctx.save();
      ctx.globalAlpha = Math.min(1, strength * 1.15);
      if (spot.kind === "poca") {
        ctx.fillStyle = "rgba(99,179,184,0.45)";
        this.ell(spot.x, spot.y, spot.rx, spot.ry);
        ctx.fill();
        // brilho do céu na poça + anel de gota na chuva
        ctx.fillStyle = "rgba(220,245,240,0.55)";
        this.ell(spot.x - spot.rx * 0.28, spot.y - spot.ry * 0.3, spot.rx * 0.42, spot.ry * 0.4);
        ctx.fill();
        if (this.weatherVis === "chuva") {
          const ringK = (this.time * 0.55 + spot.seed * 0.37) % 1;
          const rr = ringK * spot.rx * 0.8 + 2;
          ctx.strokeStyle = `rgba(244,251,246,${(0.6 * cycleEnvelope(ringK)).toFixed(3)})`;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.ellipse(spot.x, spot.y, rr, rr * 0.38, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        // rachadura ramificada na terra seca
        const r = mulberry(spot.seed * 7919);
        ctx.strokeStyle = "rgba(96,68,40,0.72)";
        ctx.lineWidth = 1.7;
        ctx.lineCap = "round";
        for (let branch = 0; branch < 3; branch++) {
          let x = spot.x, y = spot.y;
          let ang = r() * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(x, y);
          for (let seg = 0; seg < 4; seg++) {
            ang += (r() - 0.5) * 1.1;
            x += Math.cos(ang) * spot.rx * 0.34;
            y += Math.sin(ang) * spot.ry * 0.5;
            ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        ctx.fillStyle = "rgba(214,182,128,0.35)";
        this.ell(spot.x, spot.y, spot.rx * 0.8, spot.ry * 0.7);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // ---- fase 2: acessores compartilhados Canvas/Pixi ----
  riverVisual(): RiverVisual { return this.riverVis; }
  weatherVisual(): WeatherVisual { return this.weatherVis; }
  isFairToday(): boolean { return this.fairToday; }
  thiefPosition(): { x: number; y: number } | null { return this.thiefPos; }
  // Rio visual a partir do riverState(s) do engine (v19, nível 0..1,6
  // + flood/flow); se ele falhar/ausente, deriva localmente.
  private riverVisualFor(s: GameState): RiverVisual {
    try {
      const rs = engineRiverState(s);
      if (rs && typeof rs.level === "number") {
        return riverVisualOf({
          season: s.season, weather: s.weather,
          riverState: {
            level: rs.level,
            ...(rs.flood ? { flood: 1 } : {}),
            frozen: s.season === 3
              && (s.weather === "geada" || s.weather === "nevasca"),
          },
        });
      }
    } catch { /* cai para a derivação local abaixo */ }
    return riverVisualOf({
      season: s.season, weather: s.weather, dryDays: s.dryDays,
      heatwaveDays: s.heatwaveDays, riverState: phase2Of(s).riverState,
    });
  }
  // Recalcula a leitura visual da fase 2 a partir do estado (defensiva:
  // riverState/weatherForecast/people/scouts podem não existir ainda).
  private refreshPhase2(s: GameState) {
    const p2 = phase2Of(s);
    this.riverVis = this.riverVisualFor(s);
    // patente/geração dos agentes já vivos acompanha o estado quando
    // soldierRanks/people aparecem ou mudam (assinatura barata, sem
    // reparsear por quadro)
    {
      let sig = "";
      try {
        sig = `${JSON.stringify(p2.soldierRanks ?? null)}|${Array.isArray(p2.people) ? p2.people.length : 0}|${s.totalDays}`;
      } catch { sig = "x"; }
      if (sig !== this.phase2Sig) {
        this.phase2Sig = sig;
        const shares = peopleAgeShares(p2.people);
        const elderShare = shares ? shares.elderShare : 0.14;
        for (const a of this.agents) {
          if (a.role === "soldado") a.rank = soldierRankOf(a.seed, p2.soldierRanks);
          if (a.role === "morador") {
            a.ageKind = a.seed < elderShare ? "velho" : "adulto";
            if (a.ageKind === "velho") a.hair = "#c9c9c2";
          }
        }
      }
    }
    const weatherName = s.weather || forecastWeatherOf(p2.weatherForecast) || "";
    this.weatherVis = weatherVisualOf(weatherName, s.season);
    this.fairToday = isFairDayOf(p2);
    // ladrão só com sinal explícito no estado, e só à noite: ronda
    // celeiro/mercado (posição do estado manda, se vier).
    const signal = thiefSignalOf(p2);
    if (!signal || !this.isNight()) {
      this.thiefPos = null;
    } else if (signal.x !== null && signal.y !== null) {
      this.thiefPos = { x: signal.x, y: signal.y };
    } else {
      // alvo do thiefEvent manda: celeiro, mercado ou fronteira
      const wanted = signal.target === "mercado" ? "mercado"
        : signal.target === "fronteira" ? "portao-muralha" : "celeiro";
      const target = s.buildings.find((b) => b.type === wanted && b.built >= 1)
        ?? s.buildings.find((b) => b.type === "celeiro" && b.built >= 1)
        ?? s.buildings.find((b) => b.type === "mercado" && b.built >= 1)
        ?? { x: capX(), y: capY() + 90 };
      const ang = this.time * 0.11;
      this.thiefPos = {
        x: target.x + Math.cos(ang) * 54,
        y: target.y + 30 + Math.sin(ang * 1.7) * 16,
      };
    }
  }
  // Cruzamentos de ponte (estrada sobre água) para a cheia do Pixi não
  // cobrir o tabuleiro: cache pela assinatura barata dos desenhos.
  bridgeCrossings(s: GameState): { x: number; y: number }[] {
    const drawings = s.drawings ?? [];
    let totalPts = 0;
    for (const d of drawings) totalPts += d.points.length;
    const key = `${drawings.length}|${totalPts}|${s.totalDays}`;
    if (this.bridgeCache?.key === key) return this.bridgeCache.pts;
    const pts: { x: number; y: number }[] = [];
    for (const d of drawings) {
      if (d.kind !== "estrada") continue;
      for (const [x, y] of d.points) {
        if (isWaterAt(x, y)) pts.push({ x, y });
        if (pts.length >= 240) break;
      }
      if (pts.length >= 240) break;
    }
    this.bridgeCache = { key, pts };
    return pts;
  }

  // Modo foto: PNG do quadro atual nos dois renderizadores. Reaproveita
  // a captura existente (Pixi: extract do WebGL via photoProvider;
  // Canvas: o próprio canvas) — quem chama só baixa/compartilha o Blob.
  capturePhotoCanvas(): HTMLCanvasElement | null {
    if (this.photoProvider) {
      try {
        const c = this.photoProvider();
        if (c && c.width >= 8 && c.height >= 8) return c;
      } catch { /* cai para o canvas 2D abaixo */ }
    }
    return this.canvas.width >= 8 && this.canvas.height >= 8
      ? this.canvas : null;
  }
  capturePhotoPng(): Promise<Blob | null> {
    const source = this.capturePhotoCanvas();
    if (!source || typeof source.toBlob !== "function") {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      try {
        source.toBlob((blob) => resolve(blob), "image/png");
      } catch {
        resolve(null);
      }
    });
  }

  private logSection(name: string, err: unknown) {
    if (!this.loggedSections.has(name)) {
      this.loggedSections.add(name);
      console.error(`render section ${name} failed`, err);
    }
  }

  worldFromScreen(sx: number, sy: number): { x: number; y: number } {
    return { x: (sx - this.offX) / this.scale - WORLD_OX, y: (sy - this.offY) / this.scale - WORLD_OY };
  }

  // ------------------------------------------------------------ helpers
  private rr(x: number, y: number, w: number, h: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  }
  private circ(x: number, y: number, r: number) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0, r), 0, Math.PI * 2);
  }
  private ell(x: number, y: number, rx: number, ry: number, rot = 0) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, Math.PI * 2);
  }
  private poly(pts: [number, number][]) {
    const ctx = this.ctx;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
  }
  private shadow(x: number, y: number, rx: number, ry: number, alpha = 0.22) {
    // sombra projetada conforme a hora: direção e comprimento mudam com
    // o sol (longa de manhã/tarde, curta ao meio-dia, fraca sob a lua);
    // duas manchas marrons empilhadas, como no original
    const ctx = this.ctx;
    const a = alpha * this.shadowK;
    if (a < 0.012) return;
    const len = 0.55 + Math.abs(this.sunDx) * 0.85;
    const ox = this.sunDx * rx * len, oy = this.sunDy * ry * 1.15;
    const rot = Math.atan2(oy, ox || 0.001) * 0.32;
    ctx.fillStyle = `rgba(52,40,30,${(a * 0.45).toFixed(3)})`;
    this.ell(x + ox, y + oy, rx * (1.05 + Math.abs(this.sunDx) * 0.4), ry * 1.2, rot);
    ctx.fill();
    ctx.fillStyle = `rgba(46,34,24,${a.toFixed(3)})`;
    this.ell(x + ox * 0.68, y + oy * 0.68, rx, ry, rot);
    ctx.fill();
  }
  // Sombra da criatura: a mesma sombra do sol (no bake do Pixi
  // shadowK=0 e a sombra vira sprite próprio — aqui é Canvas).
  private creatureShadow(x: number, y: number, rx: number, ry: number, alpha = 0.3) {
    this.shadow(x, y, rx, ry, alpha);
  }
  // Bloco estilo Minecraft: face da frente, topo mais claro e lado na
  // sombra — é o tijolo visual de NPC, árvore, bicho e obra quadrados.
  private box(x: number, y: number, w: number, h: number, color: string, depth = 3) {
    boxRect(this.ctx, x, y, w, h, color, depth);
  }
  // Fumaça em quadradinhos que nascem e morrem com envelope
  // senoidal (ciclo contínuo, sem teleporte), subindo e derivando.
  private inkSmoke(x: number, y: number, seed: number, puffs = 3, scale = 1) {
    const ctx = this.ctx;
    for (let i = 0; i < puffs; i++) {
      const ph = (this.time * 0.13 + seed + i / puffs) % 1;
      const env = cycleEnvelope(ph);
      if (env < 0.03) continue;
      const sz = (4 + ph * 8) * scale;
      const px = x + ph * 15 * scale - sz / 2;
      const py = y - ph * 28 * scale - sz / 2;
      ctx.fillStyle = `rgba(246,242,234,${(0.5 * env).toFixed(3)})`;
      ctx.fillRect(px, py, sz, sz);
    }
  }
  hour(): number { return this.dayProgress * 24; }
  isNight(): boolean {
    const h = this.hour();
    return h >= 19.4 || h < 5.6;
  }
  private smoothPath(path: [number, number][], width: number, color: string, dash?: number[]) {
    const ctx = this.ctx;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    const first = path[0]!;
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i + 1 < path.length; i++) {
      const p = path[i]!, n = path[i + 1]!;
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
    }
    const last = path[path.length - 1]!;
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Rio de verdade, não uma faixa azul: largura que respira (estreito na
  // nascente, largo na foz), margem de areia úmida, mata ciliar, pedras,
  // espuma nas curvas e canal profundo deslocado para a margem externa.
  private samplePath(path: [number, number][], step: number): { x: number; y: number; nx: number; ny: number; t: number }[] {
    const cacheKey = `${step}|${path.length}|${path[0]?.[0]},${path[0]?.[1]}|${path[path.length - 1]?.[0]},${path[path.length - 1]?.[1]}`;
    const hit = this.sampleCache.get(cacheKey);
    if (hit) return hit;
    const pts: { x: number; y: number; nx: number; ny: number; t: number }[] = [];
    let total = 0;
    for (let i = 0; i + 1 < path.length; i++) total += Math.hypot(path[i + 1]![0] - path[i]![0], path[i + 1]![1] - path[i]![1]);
    let walked = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i]!, b = path[i + 1]!;
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const tx = (b[0] - a[0]) / seg, ty = (b[1] - a[1]) / seg;
      const steps = Math.max(1, Math.floor(seg / step));
      for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
        const f = k / steps;
        pts.push({
          x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f,
          nx: -ty, ny: tx, t: total ? (walked + seg * f) / total : 0,
        });
      }
      walked += seg;
    }
    if (this.sampleCache.size > 24) this.sampleCache.clear();
    this.sampleCache.set(cacheKey, pts);
    return pts;
  }
  // kind: "margem" (areia/mata — some na foz), "agua" (alarga e mistura
  // a cor com o mar/lago) ou "canal" (profundo, centra na foz).
  private taperedStroke(
    path: [number, number][], baseWidth: number, color: string, offset = 0,
    bounds?: ChunkBounds, kind: "margem" | "agua" | "canal" = "agua", mouth = false,
  ) {
    const ctx = this.ctx;
    const pts = this.samplePath(path, 14);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      if (bounds && !boundsHit(bounds,
        Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y), 64)) continue;
      // nascente fina, foz larga, com respiro orgânico no meio do caminho
      const breathe = 0.72 + a.t * 0.55 + Math.sin(a.t * 21 + a.x * 0.01) * 0.07;
      // foz: nos últimos 12% do caminho a margem desvanece e a água
      // abre em delta — nada de faixa de areia cortando o encontro
      const mouthRaw = mouth ? clamp((a.t - 0.88) / 0.12, 0, 1) : 0;
      const mouthK = mouthRaw * mouthRaw * (3 - 2 * mouthRaw);
      let width = baseWidth * breathe;
      let alpha = 1;
      let stroke = color;
      let off = offset;
      if (kind === "margem") {
        width *= 1 - mouthK * 0.86;
        alpha = 1 - mouthK * 0.92;
      } else if (kind === "agua") {
        width *= 1 + mouthK * 0.85;
        if (mouthK > 0 && color.startsWith("#")) stroke = mixColor(color, "#357d99", mouthK * 0.75);
      } else {
        width *= 1 + mouthK * 0.35;
        off = offset * (1 - mouthK);
        alpha = 1 - mouthK * 0.45;
        if (mouthK > 0 && color.startsWith("#")) stroke = mixColor(color, "#2e6d88", mouthK * 0.7);
      }
      if (alpha <= 0.02 || width < 0.6) continue;
      ctx.strokeStyle = stroke;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(1.6, width);
      ctx.beginPath();
      ctx.moveTo(a.x + a.nx * off, a.y + a.ny * off);
      ctx.lineTo(b.x + b.nx * off, b.y + b.ny * off);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  private drawRiver(
    path: [number, number][], k = 1, bounds?: ChunkBounds,
    river?: RiverVisual,
  ) {
    const ctx = this.ctx;
    // a foz deságua em mar, lago ou outro rio? Então há delta: margem
    // some, água alarga e a cor mistura até virar a do corpo receptor
    const endPt = path[path.length - 1] ?? [0, 0];
    const endBiome = biomeInfoAt(endPt[0], endPt[1]).id;
    const mouth = endBiome === "oceano" || endBiome === "lago" || endBiome === "rio";
    // rio que muda (fase 2): nível quantizado entra na chave do chunk,
    // então largura/cor só reassam quando a faixa muda — primavera
    // cheia alarga e inunda a margem, verão/seca estreita e clareia,
    // inverno rigoroso põe gelo fino. Ponte desenha depois, por cima.
    const rv = river ?? riverVisualOf({});
    const wk = rv.widthK;
    if (rv.flood > 0.04) {
      // margem de cheia: água rasa translúcida sobre a grama
      this.taperedStroke(path, (42 + rv.flood * 20) * k,
        `rgba(121,194,207,${(0.2 + rv.flood * 0.2).toFixed(3)})`,
        0, bounds, "margem", mouth);
    }
    // Rio original em camadas: mata ciliar, areia úmida, areia clara,
    // água rasa, água do meio, canal profundo e brilho — largura e
    // cor seguem o nível do rio (cheia alarga, seca estreita e
    // clareia, gelo fino no inverno rigoroso).
    const frozenMix = rv.frozen ? 0.55 : 0;
    const shallow = mixColor("#79c2cf", "#d8e6e4", frozenMix);
    const mid = mixColor("#4da3b8", "#d8e6e4", frozenMix);
    const deep = mixColor("#2f7f9c", "#a8ccd6", frozenMix);
    this.taperedStroke(path, 46 * k, "rgba(92,140,74,0.20)", 0, bounds, "margem", mouth);
    this.taperedStroke(path, 38 * k, "rgba(92,140,74,0.34)", 0, bounds, "margem", mouth);
    this.taperedStroke(path, 31 * k, "rgba(196,168,110,0.6)", 0, bounds, "margem", mouth);
    this.taperedStroke(path, 27 * k, "#ecd9a4", 0, bounds, "margem", mouth);
    this.taperedStroke(path, 21 * wk * k, shallow, 0, bounds, "agua", mouth);
    this.taperedStroke(path, 15 * wk * k, mid, 0, bounds, "agua", mouth);
    this.taperedStroke(path, 8 * wk * k, deep, 2.2 * k, bounds, "canal", mouth);
    this.taperedStroke(path, 3.4 * wk * k, "rgba(190,235,240,0.5)", -4.6 * k, bounds, "canal", mouth);
    if (mouth && (!bounds || boundsHit(bounds, endPt[0] - 110, endPt[1] - 110, endPt[0] + 110, endPt[1] + 110))) {
      // pluma do estuário + barras laterais do delta: a água do rio se
      // espalha e mistura na do mar, com areia só nas laterais
      const before = path[Math.max(0, path.length - 3)] ?? endPt;
      const ang = Math.atan2(endPt[1] - before[1], endPt[0] - before[0]);
      const plumeX = endPt[0] - Math.cos(ang) * 16 * k;
      const plumeY = endPt[1] - Math.sin(ang) * 16 * k;
      ctx.save();
      ctx.translate(plumeX, plumeY);
      ctx.rotate(ang);
      const grad = ctx.createRadialGradient(0, 0, 4, 0, 0, 86 * k);
      grad.addColorStop(0, "rgba(121,194,207,0.42)");
      grad.addColorStop(0.55, "rgba(96,168,188,0.22)");
      grad.addColorStop(1, "rgba(80,150,175,0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(10 * k, 0, 86 * k, 40 * k, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const side of [-1, 1]) {
        ctx.fillStyle = "rgba(236,217,164,0.75)";
        ctx.beginPath();
        ctx.ellipse(-6 * k, side * 30 * k, 30 * k, 8.5 * k, side * 0.32, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "rgba(150,180,105,0.5)";
        ctx.beginPath();
        ctx.ellipse(-14 * k, side * 34 * k, 20 * k, 6 * k, side * 0.32, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
    // pedras, espuma e juncos ao longo das margens (determinístico)
    const pts = this.samplePath(path, 26);
    const r = mulberry(Math.floor(path[0]![0] * 7 + path[0]![1] * 13));
    for (const pt of pts) {
      if (mouth && pt.t > 0.94) continue; // foz é água aberta, sem pedra/junco
      const side = r() < 0.5 ? -1 : 1;
      const nearChunk = !bounds || boundsHit(bounds, pt.x - 24, pt.y - 30, pt.x + 24, pt.y + 16);
      const bank = (13.5 + pt.t * 5) * wk * k;
      const bx = pt.x + pt.nx * bank * side, by = pt.y + pt.ny * bank * side;
      if (r() < 0.42 && nearChunk) {
        ctx.fillStyle = r() < 0.5 ? "#a8a08e" : "#948b78";
        this.ell(bx, by, 2.6 + r() * 3.4, 1.9 + r() * 2.2, r() * 3);
        ctx.fill();
        ctx.fillStyle = "rgba(255,250,238,0.4)";
        this.ell(bx - 1, by - 1, 1.6, 1, 0);
        ctx.fill();
      }
      if (r() < 0.22 + rv.foam * 0.55 && nearChunk) {
        // espuma onde a água beija a margem (mais na cheia/correnteza)
        ctx.fillStyle = `rgba(255,255,255,${(0.4 + rv.foam * 0.35).toFixed(3)})`;
        this.ell(pt.x + pt.nx * (bank - 3.4) * side, pt.y + pt.ny * (bank - 3.4) * side, 3.4 + r() * 3, 1.5, Math.atan2(pt.ny, pt.nx));
        ctx.fill();
      }
      if (r() < 0.34 && nearChunk) {
        ctx.strokeStyle = "rgba(70,130,66,0.85)";
        ctx.lineWidth = 1.9;
        ctx.lineCap = "round";
        const hh = 9 + r() * 8;
        ctx.beginPath();
        ctx.moveTo(bx, by); ctx.quadraticCurveTo(bx - 2, by - hh * 0.6, bx - 3.6, by - hh);
        ctx.moveTo(bx + 3, by); ctx.quadraticCurveTo(bx + 4.4, by - hh * 0.6, bx + 6, by - hh * 1.08);
        ctx.stroke();
        if (r() < 0.4) {
          ctx.fillStyle = "#8a6a45";
          this.ell(bx - 3.6, by - hh - 2, 1.9, 4.2);
          ctx.fill();
        }
      }
    }
  }

  // ------------------------------------------------------------ NPCs
  private desiredAgents(s: GameState): { role: Role; count: number }[] {
    const cap = (n: number, max: number) => Math.min(max, Math.max(0, Math.round(n)));
    // gerações de verdade (people) mandam na proporção de crianças na
    // rua; sem people, a conta antiga por população continua valendo
    const shares = peopleAgeShares(phase2Of(s).people);
    const childCount = shares
      ? cap(shares.childShare * 30, 10)
      : cap(s.pop / 26, 8);
    return [
      { role: "agricultor", count: cap(s.jobs.agricultores, 22) },
      { role: "lenhador", count: cap(s.jobs.lenhadores, 10) },
      { role: "mineiro", count: cap(s.jobs.mineiros, 9) },
      { role: "construtor", count: cap(s.jobs.construtores, 9) },
      { role: "ferreiro", count: cap(s.jobs.ferreiros ?? 0, 8) },
      { role: "escriba", count: cap(s.jobs.escribas, 6) },
      { role: "sacerdote", count: cap(s.jobs.sacerdotes, 6) },
      { role: "comerciante", count: cap(s.jobs.comerciantes, 9) },
      { role: "soldado", count: cap(s.soldiers, 16) },
      { role: "vaqueiro", count: cap(s.jobs.vaqueiros, 10) },
      { role: "pescador", count: cap(s.jobs.pescadores, 9) },
      { role: "morador", count: cap(s.pop / 11, 18) },
      { role: "crianca", count: childCount },
    ];
  }

  private spawnAgent(s: GameState, role: Role): Agent {
    const houses = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
    const home = houses[Math.floor(Math.random() * houses.length)] ?? { x: capX(), y: capY() + 86 };
    const colors = ROLE_COLORS[role];
    // nasce em terra firme: o anel ao redor da Casa Central pode cair no
    // rio/lago/mar quando a capital nasce perto da água — tenta ângulos
    // até achar chão seco, senão a margem seca mais perto da praça
    const grid = this.navGrid(s);
    let sx = capX(), sy = capY() + 120;
    for (let i = 0; i < 28; i++) {
      const startAng = Math.random() * Math.PI * 2;
      const startRad = 84 + Math.random() * 104;
      const px = capX() + Math.cos(startAng) * startRad;
      const py = capY() + Math.sin(startAng) * startRad * 0.92;
      if (!isWaterAt(px, py) && isWalkable(grid, px, py)) { sx = px; sy = py; break; }
      if (i === 27) { const dry = this.drySpot(s, px, py, 320); sx = dry.x; sy = dry.y; }
    }
    this.agentSeq += 1;
    const seed = Math.random();
    const p2 = phase2Of(s);
    const shares = peopleAgeShares(p2.people);
    // velho visual só entre moradores, na fração que people indicar
    // (sem people, uma fração pequena e estável da rua é de velhos)
    const elderShare = shares ? shares.elderShare : 0.14;
    const ageKind: Agent["ageKind"] = role === "crianca" ? "crianca"
      : role === "morador" && seed < elderShare ? "velho" : "adulto";
    const rank = role === "soldado"
      ? soldierRankOf(seed, p2.soldierRanks) : null;
    return {
      id: `npc-${this.agentSeq}`,
      role,
      // nasce já espalhado pela capital, a caminho de algum lugar
      x: sx, y: sy,
      tx: home.x + (Math.random() - 0.5) * 30, ty: home.y + 18, mode: "walk", timer: 0,
      phase: Math.random() * Math.PI * 2,
      color: colors[Math.floor(Math.random() * colors.length)] ?? "#888",
      skin: SKINS[Math.floor(Math.random() * SKINS.length)] ?? "#e8b88a",
      hair: ageKind === "velho" ? "#c9c9c2"
        : HAIRS[Math.floor(Math.random() * HAIRS.length)] ?? "#3a2a1c",
      carry: false, carryKind: null, home: { x: home.x, y: home.y },
      homeKind: "central", homeId: null, inside: false, enterOnArrive: false,
      sleepDoor: null, wakeHour: 5.5 + Math.random() * 1.2, wakeDelay: 0,
      speed: role === "crianca" ? 46
        : ageKind === "velho" ? 24 + Math.random() * 5
        : 33 + Math.random() * 9,
      returning: false, dir: Math.random() < 0.5 ? 1 : -1, seed,
      path: [], pathIdx: 0, workAfterWalk: false, routeSeq: 0, routePending: false,
      stuckT: 0, lastX: sx, lastY: sy, repathT: Math.random() * 0.5,
      taskLabel: "a caminho de casa", workSiteId: null, emote: "", emoteT: 0, simDebt: 0,
      energy: 0.65 + Math.random() * 0.35, skill: 0.8 + Math.random() * 0.45,
      reserveKey: null, stuckStage: 0,
      pants: ["#5a4632", "#4c4238", "#6b543a", "#3f4a56", "#71563c"][Math.floor(Math.random() * 5)] ?? "#5a4632",
      heightK: 0.93 + Math.random() * 0.14,
      buildK: 0.9 + Math.random() * 0.24,
      hairStyle: Math.floor(Math.random() * 4),
      beard: role !== "crianca" && Math.random() < 0.34,
      dress: (role === "morador" || role === "comerciante" || role === "crianca" || role === "agricultor") && Math.random() < 0.42,
      apron: (role === "agricultor" || role === "comerciante" || role === "construtor" || role === "vaqueiro" || role === "ferreiro") && Math.random() < 0.55,
      treeJob: null, trailMark: "",
      rank, ageKind,
    };
  }

  // Grade de navegação preguiçosa: reconstrói só quando o mapa muda.
  // Ela fica nesta thread só para as consultas baratas de cada passo
  // (posso pisar aqui? estou sobre a ponte?); o cálculo caro — A*,
  // rota hierárquica e os chunks da grade que a rota atravessa —
  // acontece no Worker, que mantém a própria grade.
  private navGrid(s: GameState): NavGrid {
    const sig = navSignature(s);
    if (!this.nav || this.nav.signature !== sig) {
      // chunks de navegação: só o pedaço que a mudança toca recalcula
      this.nav = buildNavGrid(s, this.nav ?? undefined);
    }
    return this.nav;
  }

  // Pede a rota do aldeão: cache quente responde na hora; senão o
  // pedido entra no lote do quadro e vai para o Worker. Enquanto a
  // rota não volta, o aldeão espera parado — nunca anda em linha
  // reta por cima de rio, cerca ou parede.
  private requestAgentRoute(s: GameState, a: Agent, to: PathPoint) {
    const grid = this.navGrid(s);
    const from = { x: a.x, y: a.y };
    const hit = this.pathCache.peek(grid, from, to);
    a.routeSeq += 1;
    if (hit) {
      a.path = hit;
      a.pathIdx = 0;
      a.routePending = false;
      return;
    }
    a.path = [];
    a.pathIdx = 0;
    a.routePending = true;
    this.routeQueue.push({ agent: a, seq: a.routeSeq, from, to: { ...to }, state: s });
    if (!this.routeFlushScheduled) {
      this.routeFlushScheduled = true;
      queueMicrotask(() => {
        this.routeFlushScheduled = false;
        this.flushRouteQueue();
      });
    }
  }

  private flushRouteQueue() {
    const batch = this.routeQueue;
    this.routeQueue = [];
    if (batch.length === 0) return;
    const state = batch[batch.length - 1]?.state;
    if (!state) return;
    const requests = new Float32Array(batch.length * 4);
    batch.forEach((job, i) => {
      requests[i * 4] = job.from.x;
      requests[i * 4 + 1] = job.from.y;
      requests[i * 4 + 2] = job.to.x;
      requests[i * 4 + 3] = job.to.y;
    });
    void requestRoutes(navSnapshotOf(state), requests).then((result) => {
      batch.forEach((job, i) => {
        const a = job.agent;
        // destino trocou, aldeão saiu do mundo ou entrou no abrigo:
        // a rota velha não serve mais
        if (a.routeSeq !== job.seq || !this.agents.includes(a)) return;
        const start = result.offsets[i] ?? 0;
        const end = result.offsets[i + 1] ?? start;
        const path: PathPoint[] = [];
        for (let p = start; p < end; p++) {
          path.push({
            x: result.packed[p * 2] ?? job.to.x,
            y: result.packed[p * 2 + 1] ?? job.to.y,
          });
        }
        if (path.length === 0) path.push({ ...job.to });
        // guarda no cache só se o mapa ainda é o mesmo da rota
        if (this.nav && this.nav.signature === result.signature) {
          this.pathCache.store(this.nav, job.from, job.to, path);
        }
        a.path = path;
        a.pathIdx = 0;
        a.routePending = false;
        a.stuckT = 0;
        a.lastX = a.x; a.lastY = a.y;
      });
    });
  }

  // Ponto seco e caminhável mais perto do pedido, em anéis crescentes.
  // É a trava central contra NPC na água: destino sorteado dentro do rio,
  // do lago ou do mar (margem de pesca, anel de patrulha, fuga de
  // desastre, quintal encostado na margem) vira a margem seca ao lado.
  private drySpot(s: GameState, x: number, y: number, maxR = 280): { x: number; y: number } {
    const grid = this.navGrid(s);
    const ok = (px: number, py: number) => !isWaterAt(px, py) && canStand(grid, px, py);
    const search = (cx: number, cy: number, limit: number): { x: number; y: number } | null => {
      if (ok(cx, cy)) return { x: cx, y: cy };
      for (let r = 14; r <= limit; r += 14) {
        const steps = Math.max(10, Math.round((Math.PI * 2 * r) / 13));
        let best: { x: number; y: number } | null = null;
        let bestD = Infinity;
        for (let i = 0; i < steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          const px = cx + Math.cos(ang) * r, py = cy + Math.sin(ang) * r;
          if (!ok(px, py)) continue;
          const d = Math.hypot(px - x, py - y);
          if (d < bestD) { bestD = d; best = { x: px, y: py }; }
        }
        if (best) return best;
      }
      return null;
    };
    return search(x, y, maxR) ?? search(capX(), capY() + 118, 460) ?? { x: capX(), y: capY() + 118 };
  }


  // ------------------------------------------------ abrigo da noite
  // Ninguém dorme no relento: quem tem casa dorme dentro dela; quem não
  // tem, dorme DENTRO da Casa Central (capacidade por nível cobre o
  // acampamento inteiro). Excedente usa taverna/celeiro se existirem —
  // e, se nem assim couber, a Central aperta todo mundo dentro (o sino
  // avisa que falta moradia). Guardas em turno patrulham a noite toda.
  private syncHomes(s: GameState) {
    // Uma passada só, chave numérica: antes eram três filtros e um
    // texto com todas as casas montados a cada quadro.
    const houses: GameState["buildings"] = [];
    const taverns: GameState["buildings"] = [];
    const barns: GameState["buildings"] = [];
    let key = 2166136261 | 0;
    const mix = (v: number) => {
      key ^= Math.round(v) | 0;
      key = Math.imul(key, 16777619);
      key ^= key >>> 13;
    };
    for (const b of s.buildings) {
      if (b.built < 1) continue;
      if (b.type === "casa") {
        houses.push(b);
        mix(b.x); mix(b.y); mix(b.level ?? 1);
      } else if (b.type === "taverna") taverns.push(b);
      else if (b.type === "celeiro") barns.push(b);
    }
    mix(taverns.length); mix(barns.length); mix(s.tier ?? 0);
    mix(Math.round(s.pop / 4)); mix(this.agents.length);
    if (key === this.homeSyncKey) return;
    this.homeSyncKey = key;
    const civilians = this.agents.filter((a) => a.role !== "soldado")
      .sort((a, b) => a.seed - b.seed); // mistura os ofícios, estável por pessoa
    const scale = civilians.length / Math.max(1, s.pop);
    const housedSlots = Math.min(civilians.length,
      Math.round(houseShelterCap(s) * scale));
    // vagas das casas proporcionais ao nível de cada uma
    const houseSlots: typeof houses = [];
    if (houses.length > 0 && housedSlots > 0) {
      const caps = houses.map((b) => [0, 25, 42, 60][b.level ?? 1] ?? 25);
      const totalCap = caps.reduce((a, c) => a + c, 0) || 1;
      houses.forEach((b, i) => {
        const n = Math.max(1, Math.round(housedSlots * ((caps[i] ?? 25) / totalCap)));
        for (let k = 0; k < n; k++) houseSlots.push(b);
      });
    }
    const info = shelterInfo(s);
    let centralLeft = Math.round(info.centralCap * scale);
    let tavernLeft = Math.round(info.tavernCap * scale);
    let barnLeft = Math.round(info.barnCap * scale);
    civilians.forEach((a, i) => {
      if (i < housedSlots && houseSlots.length > 0) {
        const house = houseSlots[i % houseSlots.length]!;
        a.homeKind = "casa"; a.homeId = house.slotId;
        a.home = { x: house.x, y: house.y };
      } else if (centralLeft > 0) {
        centralLeft -= 1;
        a.homeKind = "central"; a.homeId = null;
        a.home = { x: capX(), y: capY() + 86 };
      } else if (tavernLeft > 0 && taverns.length > 0) {
        tavernLeft -= 1;
        const tavern = taverns[i % taverns.length]!;
        a.homeKind = "taverna"; a.homeId = tavern.slotId;
        a.home = { x: capX(), y: capY() + 86 };
      } else if (barnLeft > 0 && barns.length > 0) {
        barnLeft -= 1;
        const barn = barns[i % barns.length]!;
        a.homeKind = "celeiro"; a.homeId = barn.slotId;
        a.home = { x: capX(), y: capY() + 86 };
      } else {
        // sem vaga em lugar nenhum: a Central abriga apertado mesmo assim
        a.homeKind = "central"; a.homeId = null;
        a.home = { x: capX(), y: capY() + 86 };
      }
    });
    for (const a of this.agents) {
      if (a.role === "soldado") { a.homeKind = "central"; a.homeId = null; }
    }
  }

  // Porta do abrigo + como se chama dormir lá.
  private sleepTarget(s: GameState, a: Agent): { x: number; y: number; work: boolean; label: string; enter: boolean } {
    const jitter = (a.seed - 0.5) * 14;
    if (a.homeKind === "casa") {
      return { x: a.home.x + jitter, y: a.home.y + 30, work: false, label: "dormindo em casa", enter: true };
    }
    if (a.homeKind === "taverna" || a.homeKind === "celeiro") {
      const b = s.buildings.find((x) => x.slotId === a.homeId && x.built >= 1);
      if (b) {
        return {
          x: b.x + jitter, y: b.y + 32, work: false, enter: true,
          label: a.homeKind === "taverna"
            ? "dormindo na taverna (ainda sem casa própria)"
            : "dormindo no celeiro (ainda sem casa própria)",
        };
      }
    }
    return {
      x: capX() + jitter, y: capY() + 52, work: false, enter: true,
      label: "dormindo dentro da Casa Central (ainda sem casa própria)",
    };
  }

  // Quantos estão abrigados dormindo dentro da Casa Central agora.
  shelteredInCentral(): number {
    return this.agents.filter((a) => a.inside && a.homeKind === "central").length;
  }

  // Manda o agente para um destino pelo caminho inteligente (estrada e
  // ponte quando existem, contornando casa, cerca e rio). O destino é
  // sempre saneado para terra seca antes: ninguém é mandado para a água.
  private sendTo(s: GameState, a: Agent, x: number, y: number, work: boolean, label: string, enter = false) {
    const spot = this.drySpot(s, x, y);
    a.tx = spot.x; a.ty = spot.y;
    a.enterOnArrive = enter;
    a.workAfterWalk = work;
    a.taskLabel = label;
    a.mode = "walk";
    a.stuckT = 0;
    a.lastX = a.x; a.lastY = a.y;
    this.requestAgentRoute(s, a, spot);
  }

  private pickTarget(s: GameState, a: Agent): { x: number; y: number; work: boolean; label: string; enter?: boolean } {
    // tarefa nova solta a reserva anterior (árvore, vaga, obra): ninguém
    // segura alvo que já largou, e o próximo escolhe com o livro limpo
    this.reservations.release(a.id);
    a.reserveKey = null;
    a.stuckStage = 0;
    const reserve = (key: string, capacity: number): boolean => {
      const ok = this.reservations.reserve(key, a.id, capacity, this.time);
      if (ok) a.reserveKey = key;
      return ok;
    };
    const crewOf = (key: string): number => this.reservations.crew(key, a.id, this.time);
    const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
    const barn = s.buildings.find((b) => b.type === "celeiro" && b.built >= 1);
    const market = s.buildings.find((b) => b.type === "mercado" && b.built >= 1);
    const tavern = s.buildings.find((b) => b.type === "taverna" && b.built >= 1);
    const temple = s.buildings.find((b) => b.type === "templo" && b.built >= 1);
    const pracaFonte = s.buildings.find((b) => b.type === "praca-fonte" && b.built >= 1);
    const escola = s.buildings.find((b) => b.type === "escola" && b.built >= 1);
    // praça da fonte vira o ponto de encontro quando existe
    const plaza = pracaFonte
      ? { x: pracaFonte.x + rnd(-52, 52), y: pracaFonte.y + rnd(34, 62) }
      : { x: capX() + rnd(-58, 58), y: capY() + rnd(96, 138) };
    const homeSpot = { x: a.home.x + rnd(-24, 24), y: a.home.y + rnd(28, 44) };
    const say = (emote: string) => { a.emote = emote; a.emoteT = 3.2; };
    // ---- cérebro do povoado: horário, clima, festa, perigo e cansaço
    // mandam antes do ofício. É a rotina que faz o lugar parecer vivo.
    // relógio do reino: madrugada, amanhecer, manhã, almoço, tarde,
    // entardecer, noite de taverna e sono — cada fase muda a rua
    const hour = this.hour();
    const night = hour >= 21.5 || hour < 5.5; // sono (madrugada inclusa)
    const tavernNight = hour >= 19.4 && hour < 21.5;
    const lunch = hour >= 12 && hour < 13.2;
    const evening = hour >= 17.8 && hour < 19.4;
    if (s.disaster && Math.hypot(a.x - s.disaster.x, a.y - s.disaster.y) < 210) {
      if ((a.role === "construtor" || a.role === "morador") && s.disaster.kind === "incendio" && a.seed < 0.55) {
        a.carry = true; a.carryKind = "balde"; say("!");
        return { x: s.disaster.x + rnd(-52, 52), y: s.disaster.y + rnd(36, 58), work: true, label: "ajudando com baldes no incêndio" };
      }
      say("!");
      const away = Math.atan2(a.y - s.disaster.y, a.x - s.disaster.x);
      return {
        x: clamp(s.disaster.x + Math.cos(away) * rnd(190, 260), -WORLD_OX + 30, WORLD_W - WORLD_OX - 30),
        y: clamp(s.disaster.y + Math.sin(away) * rnd(150, 210), -WORLD_OY + 40, WORLD_H - WORLD_OY - 40),
        work: false, label: "se afastando do perigo com a família",
      };
    }
    if (s.threat && a.role === "soldado") {
      const def = threatById(s.threat.id);
      const ang = def ? Math.atan2(def.from.y - capY(), def.from.x - capX()) + rnd(-0.5, 0.5) : rnd(0, Math.PI * 2);
      say("!");
      return { x: capX() + Math.cos(ang) * rnd(178, 205), y: capY() + Math.sin(ang) * rnd(164, 190), work: true, label: "em posição: o inimigo vem daquela direção" };
    }
    if (s.threat && (a.role === "crianca" || a.role === "morador") && Math.random() < 0.7) {
      say("!");
      if (night || tavernNight) return this.sleepTarget(s, a);
      return { ...homeSpot, work: false, label: "em casa, esperando a ameaça passar" };
    }
    // ladrão rondando à noite: quem está perto foge para casa, a
    // guarda vai ao encontro (sinal vem do estado, via thiefPos)
    if (this.thiefPos && Math.hypot(a.x - this.thiefPos.x, a.y - this.thiefPos.y) < 190) {
      say("!");
      if (a.role === "soldado") {
        return {
          x: this.thiefPos.x + rnd(-16, 16), y: this.thiefPos.y + rnd(10, 24),
          work: true, label: "correndo atrás do ladrão encapuzado",
        };
      }
      a.carry = false; a.carryKind = null;
      return { ...homeSpot, work: false, label: "fugindo do ladrão para casa" };
    }
    // criança na escola de manhã (se houver escola), brincando depois
    if (a.role === "crianca" && escola && hour >= 7.5 && hour < 11.5 && a.seed < 0.85) {
      return {
        x: escola.x + rnd(-30, 30), y: escola.y + rnd(32, 48),
        work: true, label: "aprendendo as letras na escola",
      };
    }
    // velhos: banco da praça de manhã/tarde, casa cedo ao entardecer
    if (a.ageKind === "velho" && !night && !tavernNight) {
      if (evening) return { ...homeSpot, work: false, label: "voltando para casa antes de escurecer" };
      if (!lunch && Math.random() < 0.72) {
        say(Math.random() < 0.5 ? "♥" : "♪");
        return {
          ...plaza, work: false,
          label: pracaFonte ? "conversando no banco da praça da fonte" : "conversando no banco da praça",
        };
      }
    }
    // dia de feira: barracas no mercado chamam comerciante e povo
    if (this.fairToday && market && !night && !tavernNight
      && (a.role === "comerciante" || a.role === "morador" || a.role === "crianca")
      && Math.random() < 0.62) {
      say(Math.random() < 0.5 ? "♪" : "♥");
      return {
        x: market.x + rnd(-58, 58), y: market.y + rnd(40, 72),
        work: a.role === "comerciante",
        label: a.role === "comerciante" ? "vendendo na feira do mercado" : "passeando na feira do mercado",
      };
    }
    if (a.energy < 0.2 && a.role !== "soldado" && !night) {
      // corpo pede pausa: taverna se houver e for adulto, senão casa.
      // Soldado em turno aguenta até a troca da guarda (noite).
      say("z");
      a.carry = false; a.carryKind = null; a.returning = false;
      if (tavern && a.role !== "crianca" && Math.random() < 0.6) {
        return { x: tavern.x + rnd(-36, 36), y: tavern.y + rnd(34, 50), work: false, label: "descansando na taverna (cansaço)" };
      }
      return { ...homeSpot, work: false, label: "descansando em casa (cansaço)" };
    }
    if (s.festivalDays > 0 && !night && a.role !== "soldado" && Math.random() < 0.72) {
      say(Math.random() < 0.5 ? "♪" : "♥");
      return { ...plaza, work: false, label: "dançando na festa da praça" };
    }
    if ((night || tavernNight) && a.role !== "soldado" && a.role !== "sacerdote") {
      // início da noite: taverna cheia; madrugada: rua vazia, todos dormindo
      if (tavernNight && tavern && a.role !== "crianca" && a.seed > 0.42) {
        say("♪");
        return { x: tavern.x + rnd(-38, 38), y: tavern.y + rnd(34, 52), work: false, label: "na taverna, à luz das tochas" };
      }
      say("z");
      a.carry = false; a.carryKind = null;
      return this.sleepTarget(s, a);
    }
    if (night && a.role === "sacerdote" && a.seed > 0.5) {
      say("z");
      const spot = this.sleepTarget(s, a);
      return { ...spot, label: "dormindo antes da oração do amanhecer" };
    }
    if (lunch && a.role !== "soldado" && Math.random() < 0.78) {
      say(Math.random() < 0.45 ? "♥" : "♪");
      const spot = tavern && Math.random() < 0.45
        ? { x: tavern.x + rnd(-38, 38), y: tavern.y + rnd(34, 52) }
        : market && Math.random() < 0.6
          ? { x: market.x + rnd(-44, 44), y: market.y + rnd(36, 56) }
          : plaza;
      return { ...spot, work: false, label: "almoçando e conversando com os vizinhos" };
    }
    if (evening && a.role !== "soldado" && Math.random() < 0.66) {
      say(Math.random() < 0.5 ? "♥" : "♪");
      if (a.role === "crianca") return { ...this.sleepTarget(s, a), label: "voltando para dormir ao entardecer" };
      const spot = tavern && Math.random() < 0.5
        ? { x: tavern.x + rnd(-38, 38), y: tavern.y + rnd(34, 52) }
        : temple && a.seed > 0.78
          ? { x: temple.x + rnd(-34, 34), y: temple.y + rnd(32, 48) }
          : plaza;
      return { ...spot, work: false, label: "aproveitando o entardecer com o povo" };
    }
    if (s.weather === "chuva" && (a.role === "morador" || a.role === "crianca" || a.role === "escriba") && Math.random() < 0.62) {
      say("☂");
      const shelter = market ?? temple ?? tavern;
      const spot = shelter
        ? { x: shelter.x + rnd(-36, 36), y: shelter.y + rnd(34, 50) }
        : homeSpot;
      return { ...spot, work: false, label: "esperando a chuva passar sob um telhado" };
    }
    if ((s.weather === "calor" || s.heatwaveDays > 0) && a.role !== "soldado" && Math.random() < 0.3) {
      say("☀");
      const well = s.buildings.find((b) => b.type === "poco" && b.built >= 1);
      const spot = well
        ? { x: well.x + rnd(-20, 20), y: well.y + rnd(26, 40) }
        : { x: capX() + 86 + rnd(-18, 18), y: capY() + 62 + rnd(-6, 14) };
      a.carry = true; a.carryKind = "balde";
      return { ...spot, work: true, label: "buscando água fresca no calor" };
    }
    switch (a.role) {
      case "agricultor": {
        if (a.returning) {
          a.returning = false; a.carry = true; a.carryKind = "cesta";
          const b = barn ?? { x: capX() - 70, y: capY() + 60 };
          return { x: b.x + rnd(-30, 30), y: b.y + rnd(30, 44), work: false, label: "levando a colheita ao celeiro" };
        }
        // IA por utilidade: colheita pronta (ainda mais com celeiro
        // vazio) chama primeiro; distância, equipe já no campo,
        // habilidade e memória do último campo pesam. Reserva com
        // capacidade por área impede o bolo de gente num campo só.
        const foodLow = s.food < s.pop * 2.2;
        const pool = s.fields
          .filter((f) => f.stage === "plantando" || f.stage === "colhendo" || f.stage === "pronto" || f.stage === "crescendo")
          .map((f) => {
            const capacity = clamp(Math.round((f.w * f.h) / 9000), 2, 7);
            const urgency = f.stage === "pronto" || f.stage === "colhendo" ? (foodLow ? 1.25 : 0.95)
              : f.stage === "plantando" ? 0.72 : 0.34;
            return {
              f, capacity,
              score: utilityScore({
                urgency,
                distance: Math.hypot(f.x + f.w / 2 - a.x, f.y + f.h / 2 - a.y),
                crew: crewOf(`campo:${f.id}`), capacity, skill: a.skill,
                sameAsBefore: a.workSiteId === f.id, jitter: Math.random(),
              }),
            };
          })
          .sort((u, v) => v.score - u.score);
        let f: (typeof s.fields)[number] | undefined;
        for (const cand of pool) {
          if (reserve(`campo:${cand.f.id}`, cand.capacity)) { f = cand.f; break; }
        }
        f ??= pool[0]?.f;
        if (f) a.workSiteId = f.id;
        if (f) {
          a.returning = f.stage === "colhendo" || f.stage === "pronto";
          // cada agricultor pega uma fileira: trabalho espalhado, sem bolo
          const row = Math.floor(a.seed * 5 + Math.random() * 2) % 5;
          const stageLabel = f.stage === "plantando" ? `arando e semeando sulco por sulco em ${f.name}`
            : f.stage === "colhendo" || f.stage === "pronto" ? `colhendo em ${f.name}`
            : `cuidando da cultura em ${f.name}`;
          return {
            x: f.x + 16 + ((a.seed * 7 + Math.random() * 0.6) % 1) * (f.w - 32),
            y: f.y + 16 + row * ((f.h - 30) / 4),
            work: true, label: stageLabel,
          };
        }
        return { x: capX() + rnd(-120, 120), y: capY() + rnd(96, 150), work: false, label: "esperando campo para trabalhar" };
      }
      case "lenhador": {
        if (a.returning) {
          a.returning = false; a.carry = true; a.carryKind = "tora";
          const base = s.buildings.find((b) => (b.type === "lenhadora" || b.type === "armazem" || b.type === "serraria" || b.type === "patio") && b.built >= 1) ?? { x: capX() - 84, y: capY() + 40 };
          return { x: base.x + rnd(-26, 26), y: base.y + rnd(30, 44), work: false, label: "carregando tora para o estoque" };
        }
        const mode = s.forestMode ?? "sustentavel";
        const demand = extractionDemand(s);
        if (mode === "preservar" || (s.forest ?? 100) < 28 || !demand.madeira.active) {
          // preservar (ou mata esgotada): lenhador planta muda de verdade
          // e junta galhos caídos para a pilha de lenha
          a.returning = false; a.carry = false; a.carryKind = null;
          const grove = [...WORLD.forests].sort((g1, g2) =>
            Math.hypot(g1.x - a.x, g1.y - a.y) - Math.hypot(g2.x - a.x, g2.y - a.y))[0] ?? WORLD.forests[0]!;
          const gx = grove.x + rnd(-110, 110), gy = grove.y + rnd(-70, 70);
          if (isSupplied(s, gx, gy)) {
            const existing = TREES.filter((t) => Math.hypot(t.x - gx, t.y - gy) < 240
              && !(s.felledTrees ?? []).includes(treeKey(t.x, t.y)));
            const sap = plantSapling(s, gx, gy, Math.random() < 0.4, Math.random(), existing);
            if (sap) {
              return { x: sap.x + rnd(-8, 8), y: sap.y + rnd(6, 14), work: true, label: mode === "preservar" ? "plantando muda e juntando galhos (Preservar)" : !demand.madeira.active ? "meta de madeira atingida: plantando muda e juntando galhos, sem derrubar" : "plantando mudas: a mata precisa se recuperar" };
            }
          }
          return { x: capX() + rnd(-130, 130), y: capY() + rnd(90, 150), work: demand.lenha.active, label: demand.lenha.active ? "juntando galhos caídos para a lenha" : "meta atingida: aguardando demanda perto da Casa Central" };
        }
        a.returning = true;
        // árvore individual reservada e ABASTECIDA: perto da Casa
        // Central/depósito não precisa de estrada; longe, só com estrada
        // conectada. Dois lenhadores nunca derrubam a mesma árvore.
        const woodLow = s.wood < 90;
        const felled = new Set(s.felledTrees ?? []);
        const seedTrees = TREES
          .filter((tr) => tr.inForest
            && !felled.has(treeKey(tr.x, tr.y))
            && Math.hypot(tr.x - capX(), tr.y - capY()) < 1500
            && !(s.clearings ?? []).some((r) => tr.x > r.x - 4 && tr.x < r.x + r.w + 4 && tr.y > r.y - 4 && tr.y < r.y + r.h + 4))
          .map((tr) => ({ x: tr.x, y: tr.y, r: tr.r, pine: tr.pine, v: tr.v, planted: false }));
        const planted = (s.plantedTrees ?? [])
          .map((tr) => ({ x: tr.x, y: tr.y, r: tr.r, pine: tr.pine, v: tr.v, planted: true }));
        // rede calculada uma vez por escolha, não por árvore candidata
        const sources = supplySources(s);
        const connected = connectedRoadIds(s);
        const suppliedHere = (x: number, y: number) =>
          sources.some((src) => Math.hypot(x - src.x, y - src.y) <= src.r)
          || (connected.size > 0 && distToRoads(s, x, y, connected) <= 78);
        const inZone = (kind: ZoneKind, x: number, y: number) =>
          (s.zones ?? []).some((z) => z.kind === kind && x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h);
        const candidates = [...seedTrees, ...planted]
          .filter((tr) => suppliedHere(tr.x, tr.y) && !inZone("preservacao", tr.x, tr.y))
          .map((tr) => ({
            tr,
            score: utilityScore({
              urgency: (woodLow ? 0.92 : 0.55) + (inZone("floresta", tr.x, tr.y) ? 0.4 : 0),
              distance: Math.hypot(tr.x - a.x, tr.y - a.y),
              crew: crewOf(`arvore:${Math.round(tr.x)},${Math.round(tr.y)}`),
              capacity: 1, skill: a.skill, sameAsBefore: false, jitter: Math.random(),
            }),
          }))
          .sort((u, v) => v.score - u.score)
          .slice(0, 24);
        for (const cand of candidates) {
          const key = `arvore:${Math.round(cand.tr.x)},${Math.round(cand.tr.y)}`;
          if (reserve(key, 1)) {
            const t = cand.tr;
            a.treeJob = { ...t };
            return { x: t.x + rnd(-14, 14), y: t.y + t.r * 0.7 + rnd(0, 8), work: true, label: mode === "sustentavel" ? "machadando árvore (muda nasce ao lado)" : "derrubando árvore na mata" };
          }
        }
        // sem árvore abastecida: explica em vez de prender o aldeão
        a.returning = false;
        return { x: capX() + rnd(-120, 120), y: capY() + rnd(90, 150), work: true, label: "sem árvore no alcance: estrada conectada ou pátio abre mata nova" };
      }
      case "mineiro": {
        const quarry = s.buildings.find((b) => b.type === "pedreira" && b.built >= 1);
        if (a.returning) {
          a.returning = false; a.carry = true; a.carryKind = "pedra";
          const base = s.buildings.find((b) => b.type === "armazem" && b.built >= 1) ?? quarry ?? { x: capX() + 84, y: capY() + 40 };
          return { x: base.x + rnd(-26, 26), y: base.y + rnd(30, 44), work: false, label: "carregando pedra para o estoque" };
        }
        const demand = extractionDemand(s);
        if (!demand.pedra.active && !demand.minerioFerro.active && !demand.minerioCobre.active && !demand.carvao.active) {
          a.returning = false; a.carry = false; a.carryKind = null;
          const base = s.buildings.find((b) => (b.type === "pedreira" || b.type === "armazem") && b.built >= 1) ?? { x: capX() + 84, y: capY() + 40 };
          return { x: base.x + rnd(-40, 40), y: base.y + rnd(34, 52), work: false, label: "meta de pedra e minério atingida: aguardando demanda" };
        }
        a.returning = true;
        // pedreira ou pico válido mais útil, com vaga reservada: pedra
        // escassa chama os habilidosos, pico longe só com estrada/tempo
        const stoneLow = s.stone < 70 || s.iron < 14;
        const spots: { x: number; y: number; key: string; capacity: number; label: string }[] = [];
        for (const q of s.buildings.filter((b) => b.type === "pedreira" && b.built >= 1 && isSupplied(s, b.x, b.y))) {
          spots.push({ x: q.x, y: q.y + 38, key: `pedreira:${q.slotId}`, capacity: 4, label: "quebrando pedra na pedreira" });
        }
        WORLD.peaks.forEach((peak, i) => {
          if (Math.hypot(peak[0] - capX(), peak[1] - capY()) > 1700) return;
          // pico longe sem estrada conectada não é extração: é passeio
          if (!isSupplied(s, peak[0], peak[1] + peak[2] * 0.62 + 24)) return;
          spots.push({
            x: peak[0], y: peak[1] + peak[2] * 0.62 + 24,
            key: `pico:${i}`, capacity: 3, label: "extraindo pedra da montanha",
          });
        });
        // rochas e veios físicos da seed: picareta na pedra de verdade,
        // marcados e zona de mineração primeiro, preservação intocada
        const inZoneM = (kind: ZoneKind, x: number, y: number) =>
          (s.zones ?? []).some((z) => z.kind === kind && x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h);
        const nodeSpots = worldResourceNodes(s)
          .filter((n) => n.kind === "rocha" || n.kind.startsWith("veio-"))
          .filter((n) => !nodeHiddenByCave(s, n))
          .filter((n) => !nodeDepleted(s, n) && !inZoneM("preservacao", n.x, n.y)
            && (isSupplied(s, n.x, n.y)
              || (s.markedNodes ?? []).includes(n.id)
              || s.geo?.claims[`${Math.floor((n.x + WORLD_OX) / 320)},${Math.floor((n.y + WORLD_OY) / 320)}`]?.owner === PLAYER_KINGDOM))
          .sort((n1, n2) => Math.hypot(n1.x - a.x, n1.y - a.y) - Math.hypot(n2.x - a.x, n2.y - a.y))
          .slice(0, 14);
        for (const n of nodeSpots) {
          spots.push({
            x: n.x, y: n.y + 16, key: `no:${n.id}`, capacity: 2,
            label: n.kind === "rocha" ? "quebrando rocha com a picareta"
              : `extraindo ${(RESOURCE_NODE_LABELS[n.kind]?.name ?? oreDef(oreIdOf(n) ?? "ferro")?.name ?? "minério").toLowerCase()}`,
          });
        }
        const ranked = spots
          .map((spot) => ({
            spot,
            score: utilityScore({
              urgency: (stoneLow ? 0.92 : 0.55)
                + (inZoneM("mineracao", spot.x, spot.y) ? 0.4 : 0)
                + ((s.markedNodes ?? []).some((id) => spot.key === `no:${id}`) ? 0.6 : 0),
              distance: Math.hypot(spot.x - a.x, spot.y - a.y),
              crew: crewOf(spot.key), capacity: spot.capacity, skill: a.skill,
              sameAsBefore: a.workSiteId === spot.key, jitter: Math.random(),
            }),
          }))
          .sort((u, v) => v.score - u.score);
        for (const cand of ranked) {
          if (reserve(cand.spot.key, cand.spot.capacity)) {
            a.workSiteId = cand.spot.key;
            return { x: cand.spot.x + rnd(-44, 44), y: cand.spot.y + rnd(-8, 10), work: true, label: cand.spot.label };
          }
        }
        a.returning = false;
        return { x: capX() + rnd(-120, 120), y: capY() + rnd(90, 150), work: true, label: "sem pico no alcance: estrada conectada ou pátio abre a montanha" };
      }
      case "construtor": {
        const sites = s.buildings.filter((b) => b.built < 1 && !b.paused);
        // obra prioritária e quase pronta chamam primeiro; vaga
        // reservada (3, ou 4 na prioritária) espalha a equipe
        const ranked = sites
          .map((b) => {
            const capacity = b.priority ? 4 : 3;
            return {
              b, capacity,
              score: utilityScore({
                urgency: b.priority ? 1.3 : b.built > 0.8 ? 0.85 : 0.62,
                distance: Math.hypot(b.x - a.x, b.y - a.y),
                crew: crewOf(`obra:${b.slotId}`), capacity, skill: a.skill,
                sameAsBefore: a.workSiteId === b.slotId, jitter: Math.random(),
              }),
            };
          })
          .sort((u, v) => v.score - u.score);
        let site: (typeof sites)[number] | undefined;
        for (const cand of ranked) {
          if (reserve(`obra:${cand.b.slotId}`, cand.capacity)) { site = cand.b; break; }
        }
        site ??= ranked[0]?.b;
        if (site) {
          a.workSiteId = site.slotId;
          const siteName = buildingById(site.type)?.name ?? "obra";
          if (a.returning) {
            // volta do estoque carregando material para a obra
            a.returning = false; a.carry = true;
            // material pelo estoque: leva o que está mais escasso
            a.carryKind = s.stone < s.wood * 0.55 ? "pedra"
              : s.wood < s.stone * 0.8 ? "tabua"
              : Math.random() < 0.62 ? "tabua" : "pedra";
            return {
              x: site.x + rnd(-46, 46), y: site.y + rnd(34, 52), work: true,
              label: `levando ${a.carryKind === "tabua" ? "tábuas" : "pedra"} para a obra: ${siteName}`,
            };
          }
          if (Math.random() < 0.45) {
            // vai buscar material: armazém/serraria/celeiro ou a pilha da Central
            a.returning = true; a.carry = false; a.carryKind = null;
            const depot = s.buildings
              .filter((b) => (b.type === "armazem" || b.type === "serraria" || b.type === "celeiro") && b.built >= 1)
              .sort((d1, d2) => Math.hypot(d1.x - site.x, d1.y - site.y) - Math.hypot(d2.x - site.x, d2.y - site.y))[0]
              ?? { x: capX() - 96, y: capY() + 92 };
            return { x: depot.x + rnd(-24, 24), y: depot.y + rnd(32, 46), work: false, label: `buscando material no estoque para ${siteName}` };
          }
          a.carry = false; a.carryKind = null;
          return { x: site.x + rnd(-46, 46), y: site.y + rnd(34, 52), work: true, label: `levantando parede no andaime: ${siteName}` };
        }
        a.workSiteId = null; a.carry = false; a.carryKind = null;
        const forge = s.buildings.find((b) => (b.type === "ferraria" || b.type === "fundicao") && b.built >= 1);
        if (forge && Math.random() < 0.7) {
          return { x: forge.x + rnd(-30, 30), y: forge.y + rnd(34, 50), work: true, label: "forjando ferro na ferraria (martelo e faísca)" };
        }
        const ang = Math.random() * Math.PI * 2;
        return { x: capX() + Math.cos(ang) * rnd(120, 170), y: capY() + Math.sin(ang) * rnd(110, 155), work: Math.random() < 0.45, label: "sem obra no momento: aguardando ordens" };
      }
      case "ferreiro": {
        const forge = s.buildings.find((b) => b.type === "fundicao" && b.built >= 1)
          ?? s.buildings.find((b) => b.type === "ferraria" && b.built >= 1)
          ?? s.buildings.find((b) => b.type === "forja" && b.built >= 1)
          ?? s.buildings.find((b) => b.type === "oficina" && b.built >= 1);
        if (!forge) {
          return { x: capX() + rnd(-90, 90), y: capY() + rnd(90, 140), work: false, label: "sem forja: construa a Forja do ferreiro (Aldeia)" };
        }
        const queue = (s.forgeQueue ?? []).length;
        return {
          x: forge.x + rnd(-30, 30), y: forge.y + rnd(34, 50),
          work: queue > 0,
          label: queue > 0
            ? forge.type === "fundicao" ? "fundindo minério na fundição: cadinho e barra quente"
              : forge.type === "ferraria" ? "forjando na ferraria: martelo, faísca e barra quente"
              : "forjando na forja: martelo, faísca e barra quente"
            : "aguardando encomenda na forja",
        };
      }
      case "escriba": {
        const lib = s.buildings.find((b) => b.type === "biblioteca" && b.built >= 1);
        // escriba também dá aula: manhã na escola, resto na biblioteca
        if (escola && hour >= 7.5 && hour < 12 && a.seed < 0.6) {
          return {
            x: escola.x + rnd(-26, 26), y: escola.y + rnd(32, 46),
            work: true, label: "ensinando as crianças na escola",
          };
        }
        const c = lib ?? { x: capX() + 70, y: capY() + 60 };
        return { x: c.x + rnd(-34, 34), y: c.y + rnd(32, 48), work: true, label: lib ? "pesquisando na biblioteca" : "copiando pergaminhos na Casa Central" };
      }
      case "sacerdote": {
        const temple = s.buildings.find((b) => b.type === "templo" && b.built >= 1);
        if (temple) return { x: temple.x + rnd(-36, 36), y: temple.y + rnd(32, 48), work: true, label: "cuidando do Templo do Sol" };
        const ang = Math.random() * Math.PI * 2;
        return { x: capX() + Math.cos(ang) * rnd(104, 122), y: capY() + Math.sin(ang) * rnd(96, 112), work: true, label: "orando pela Cisterna" };
      }
      case "comerciante": {
        const m = market ?? { x: capX(), y: capY() + 96 };
        const port = s.buildings.find((b) => b.type === "porto" && b.built >= 1);
        // logística de verdade: busca no estoque, entrega no mercado ou
        // no porto (quando há remessa) e volta por outra carga
        if (a.returning) {
          a.returning = false; a.carry = true; a.carryKind = "cesta";
          const toPort = port && ((s.shipments?.length ?? 0) > 0 || Math.random() < 0.3);
          const dest = toPort ? { x: port.x, y: port.y + 40 } : { x: m.x, y: m.y + 42 };
          return { x: dest.x + rnd(-34, 34), y: dest.y + rnd(4, 18), work: true,
            label: toPort ? "levando mercadoria ao porto" : "levando mercadoria ao mercado" };
        }
        if (Math.random() < 0.62) {
          a.returning = true; a.carry = false; a.carryKind = null;
          const depot = s.buildings
            .filter((b) => (b.type === "armazem" || b.type === "celeiro") && b.built >= 1)
            .sort((d1, d2) => Math.hypot(d1.x - a.x, d1.y - a.y) - Math.hypot(d2.x - a.x, d2.y - a.y))[0]
            ?? { x: capX() - 70, y: capY() + 60 };
          return { x: depot.x + rnd(-26, 26), y: depot.y + rnd(30, 44), work: false, label: "buscando mercadoria no estoque" };
        }
        a.carry = Math.random() < 0.55; a.carryKind = a.carry ? "cesta" : null;
        return { x: m.x + rnd(-36, 36), y: m.y + 42 + rnd(6, 22), work: true, label: market ? "vendendo no mercado" : "trocando mercadoria na praça" };
      }
      case "soldado": {
        // de dia, parte da guarda treina no centro de treinamento
        const centro = s.buildings.find((b) => b.type === "centro-treinamento" && b.built >= 1);
        if (centro && !this.isNight() && a.seed < 0.55) {
          return {
            x: centro.x + rnd(-44, 44), y: centro.y + rnd(36, 58),
            work: true, label: "treinando com espada de madeira no pátio",
          };
        }
        // à noite a patrulha costura os pontos que importam: torre,
        // quartel, centro de treinamento, celeiro, mercado, portão —
        // cada guarda num trecho próprio do circuito (seed + relógio)
        if (this.isNight()) {
          const stops = s.buildings.filter((b) => b.built >= 1 && (
            b.type === "torre" || b.type === "torre-vigia" || b.type === "quartel"
            || b.type === "centro-treinamento" || b.type === "celeiro"
            || b.type === "mercado" || b.type === "portao-muralha"));
          if (stops.length > 0) {
            const idx = Math.floor(a.seed * stops.length + this.time / 47) % stops.length;
            const stop = stops[idx]!;
            return {
              x: stop.x + rnd(-30, 30), y: stop.y + rnd(32, 50), work: false,
              label: "patrulhando com tocha entre os prédios da guarda",
            };
          }
        }
        // setor próprio do anel: cada guarda varre o seu arco da
        // capital em vez de todos girarem para o mesmo lado
        const sector = a.seed * Math.PI * 2;
        const ang = sector + Math.sin(this.time * 0.045 + a.seed * 9) * 0.85 + rnd(-0.14, 0.14);
        const rad = rnd(196, 214);
        return { x: capX() + Math.cos(ang) * rad, y: capY() + Math.sin(ang) * rad * 0.92, work: false,
          label: this.isNight() ? "patrulhando com tocha ao redor da capital" : "patrulhando ao redor da capital" };
      }
      case "crianca": {
        // brincadeira gira entre casa, praça da fonte e praça central
        if (pracaFonte && Math.random() < 0.55) {
          return {
            x: pracaFonte.x + rnd(-56, 56), y: pracaFonte.y + rnd(36, 66),
            work: false, label: "brincando ao redor da fonte",
          };
        }
        const houses = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
        const home = houses[Math.floor(Math.random() * houses.length)] ?? { x: capX(), y: capY() + 86 };
        return { x: home.x + rnd(-46, 46), y: home.y + rnd(30, 52), work: false, label: "brincando perto de casa" };
      }
      case "vaqueiro": {
        const curral = s.buildings.find((b) => b.type === "curral" && b.built >= 1);
        const c = curral ?? { x: capX() - 150, y: capY() + 120 };
        return { x: c.x + rnd(-62, 62), y: c.y + rnd(30, 66), work: Math.random() < 0.72, label: curral ? "cuidando do rebanho no curral" : "pastoreando o rebanho" };
      }
      case "pescador": {
        // margem mais perto de onde ele está, com fila espaçada na beira
        const foodLow = s.food < s.pop * 2.2;
        const ranked = FISHING_SPOTS
          .map((sp) => ({
            sp,
            score: utilityScore({
              urgency: foodLow ? 0.95 : 0.55,
              distance: Math.hypot(sp.x - a.x, sp.y - a.y),
              crew: crewOf(`pesca:${sp.id}`), capacity: 3, skill: a.skill,
              sameAsBefore: a.workSiteId === `pesca:${sp.id}`, jitter: Math.random(),
            }),
          }))
          .sort((u, v) => v.score - u.score);
        let spot = ranked[0]?.sp ?? FISHING_SPOTS[0]!;
        for (const cand of ranked) {
          if (reserve(`pesca:${cand.sp.id}`, 3)) { spot = cand.sp; break; }
        }
        a.workSiteId = `pesca:${spot.id}`;
        a.carry = Math.random() < 0.4; a.carryKind = a.carry ? "cesta" : null;
        const bankY = spot.id === "mar" ? spot.y - 34 : spot.y - 16;
        return { x: spot.x + rnd(-26, 26), y: bankY + rnd(-6, 6), work: true, label: `pescando no ${spot.name}` };
      }
      default: {
        const r = Math.random();
        if (r < 0.38) { // buscar água: poço (fila curta de 3), barril de
          // chuva ou reservatório da Casa Central
          a.carry = true; a.carryKind = "balde";
          const well = s.buildings.find((b) => b.type === "poco" && b.built >= 1 && !wellFrozen(s, b));
          if (well && Math.random() < 0.6 && reserve(`poco:${well.slotId}`, 3)) {
            return { x: well.x + rnd(-16, 16), y: well.y + rnd(24, 36), work: true, label: "na fila do balde do poço" };
          }
          const barrel = s.buildings.find((b) => (b.type === "barril-chuva" || b.type === "cisterna-chuva") && b.built >= 1);
          if (barrel && (s.rainReserve ?? 0) > 1 && Math.random() < 0.5 && reserve(`chuva:${barrel.slotId}`, 2)) {
            return { x: barrel.x + rnd(-14, 14), y: barrel.y + rnd(24, 34), work: true, label: "tirando água da chuva guardada" };
          }
          return { x: capX() + 86 + rnd(-14, 14), y: capY() + 62 + rnd(-6, 12), work: true, label: "buscando água na Cisterna" };
        }
        const m = market ?? { x: capX(), y: capY() + 96 };
        if (r < 0.64) return { x: m.x + rnd(-44, 44), y: m.y + rnd(36, 56), work: false, label: market ? "comprando no mercado" : "conversando na praça" };
        return { x: a.home.x + rnd(-28, 28), y: a.home.y + rnd(30, 46), work: false, label: "cuidando da casa e da família" };
      }
    }
  }

  private updateAgents(s: GameState, dt0: number) {
    // troncos tombando: 1,15s de queda e somem (fica o toco)
    if (this.fallingTrees.length > 0) {
      for (const f of this.fallingTrees) f.t += dt0 / 1.15;
      this.fallingTrees = this.fallingTrees.filter((f) => f.t < 1);
    }
    // Árvore que terminou de cair durante um tick no Worker entra no
    // estado agora, já sobre o reino avançado.
    if (!this.simTickPending && this.pendingFells.length > 0) {
      const jobs = this.pendingFells;
      this.pendingFells = [];
      for (const pending of jobs) this.fellTreeJob(s, pending.job, pending.agentX);
    }
    const desired = this.desiredAgents(s);
    const counts = new Map<Role, number>();
    for (const a of this.agents) counts.set(a.role, (counts.get(a.role) ?? 0) + 1);
    for (const d of desired) {
      const current = counts.get(d.role) ?? 0;
      if (current < d.count) {
        for (let i = 0; i < Math.min(4, d.count - current); i++) {
          const a = this.spawnAgent(s, d.role);
          this.agents.push(a);
          this.homeSyncKey = 0; // gente nova entra na distribuição de abrigo
          this.syncHomes(s);
          const t = this.pickTarget(s, a);
          this.sendTo(s, a, t.x, t.y, t.work, t.label, t.enter);
          // nasceu/chegou de noite: já está dentro do abrigo, não no relento
          if (t.enter && (this.hour() >= 19.4 || this.hour() < 5.5)) {
            a.inside = true; a.mode = "idle";
            a.x = a.tx; a.y = a.ty;
            a.sleepDoor = { x: a.tx, y: a.ty };
            a.wakeDelay = a.seed * 5;
            a.path = []; a.pathIdx = 0;
          }
        }
      } else if (current > d.count) {
        let remove = current - d.count;
        this.agents = this.agents.filter((a) => {
          if (a.role === d.role && remove > 0) {
            remove -= 1;
            this.reservations.release(a.id);
            return false;
          }
          return true;
        });
      }
    }
    this.syncHomes(s);
    const grid = this.navGrid(s);
    // Simulação em camadas: perto da câmera (tela + um chunk) o povo
    // simula completo a cada quadro; no anel médio, em passos de ~0,09s;
    // longe, agregado em passos de ~0,35s — mesma rotina e mesma rota,
    // sem custo por quadro e sem teleporte. Ao aproximar a câmera,
    // volta ao ritmo cheio na hora.
    const view = this.viewBounds(0);
    this.agentHash.clear();
    for (const a of this.agents) if (!a.inside) this.agentHash.insert(a);
    const activeAgents = this.activeAgents;
    activeAgents.length = 0;
    for (const a of this.agents) {
      const tier = simTierFor(a.x, a.y, view, CHUNK_SIZE);
      let dt: number;
      if (tier === "perto") {
        dt = Math.min(0.05, dt0 + a.simDebt);
        a.simDebt = 0;
        if (!a.inside) activeAgents.push(a);
      } else {
        a.simDebt += dt0;
        const step = SIM_STEP[tier];
        if (a.simDebt < step) continue;
        dt = Math.min(a.simDebt, step + 0.06);
        a.simDebt = 0;
      }
      if (a.emoteT > 0) a.emoteT -= dt;
      if (a.inside) {
        a.energy = Math.min(1, a.energy + dt * 0.02);
        a.emote = "z"; a.emoteT = Math.max(a.emoteT, 0.4);
        const hour = this.hour();
        // sai ao amanhecer, um de cada vez (atraso próprio de cada um);
        // se o jogador pulou a noite, todos saem em poucos segundos
        if (hour >= a.wakeHour && hour < 17) {
          a.wakeDelay -= dt * (hour > 7.2 ? 1.6 : 0.55);
          if (a.wakeDelay <= 0) {
            a.inside = false;
            a.enterOnArrive = false;
            if (a.sleepDoor) { a.x = a.sleepDoor.x; a.y = a.sleepDoor.y; }
            a.sleepDoor = null;
            a.emote = ""; a.emoteT = 0;
            const t = this.pickTarget(s, a);
            this.sendTo(s, a, t.x, t.y, t.work, t.label, t.enter);
          }
        }
        continue;
      }
      // energia: andar/trabalhar gasta, descansar/dormir devolve
      if (a.mode === "walk") a.energy = Math.max(0.05, a.energy - dt * 0.0016);
      else if (a.mode === "work") a.energy = Math.max(0.05, a.energy - dt * 0.0022);
      else a.energy = Math.min(1, a.energy + dt * (a.taskLabel.includes("dormindo") ? 0.02 : 0.011));
      // resgate da margem: se o mapa mudou sob os pés (ponte demolida,
      // mundo novo, nascimento antigo) e o NPC ficou na água sem barco,
      // ele é posto na margem seca mais perto na hora — nunca fica lá
      if (isWaterAt(a.x, a.y) && !isOnBridge(grid, a.x, a.y)) {
        const spot = this.drySpot(s, a.x, a.y, 460);
        a.x = spot.x; a.y = spot.y;
        a.path = []; a.pathIdx = 0;
        a.lastX = a.x; a.lastY = a.y; a.stuckT = 0;
        if (a.mode === "walk") {
          this.requestAgentRoute(s, a, { x: a.tx, y: a.ty });
        }
      }
      if (a.mode === "walk" && a.routePending && a.path.length === 0) {
        // rota a caminho do Worker: espera parado, balançando de leve
        a.phase += dt * 2.2;
        continue;
      }
      if (a.mode === "walk") {
        // segue os pontos da rota inteligente; estrada/ponte acelera o passo
        if (a.path.length === 0) {
          this.requestAgentRoute(s, a, { x: a.tx, y: a.ty });
          if (a.path.length === 0) continue; // esperando o Worker
        }
        const wp = a.path[a.pathIdx] ?? { x: a.tx, y: a.ty };
        const dx = wp.x - a.x, dy = wp.y - a.y;
        const dist = Math.hypot(dx, dy);
        const finalDist = Math.hypot(a.tx - a.x, a.ty - a.y);
        if (Math.abs(dx) > 3) a.dir = dx > 0 ? 1 : -1;
        a.phase += dt * 10.5;
        if (dist < 6 || (a.pathIdx >= a.path.length - 1 && finalDist < 11)) {
          a.pathIdx += 1;
          if (a.pathIdx >= a.path.length || finalDist < 11) {
            a.mode = a.workAfterWalk ? "work" : "idle";
            a.timer = 2.4 + Math.random() * 3.6;
            a.path = []; a.pathIdx = 0;
            // chegou na porta do abrigo ao anoitecer: entra e some do
            // mapa (dorme lá dentro, não deita ao redor da casa)
            if (a.enterOnArrive && (this.hour() >= 17.8 || this.hour() < 5.5)) {
              a.inside = true;
              a.mode = "idle";
              a.x = a.tx; a.y = a.ty;
              a.sleepDoor = { x: a.tx, y: a.ty };
              a.wakeDelay = a.seed * 5;
              a.carry = false; a.carryKind = null;
              a.emote = "z"; a.emoteT = 3;
            } else if (a.enterOnArrive) {
              a.timer = 0.4; // amanheceu no caminho: já escolhe a tarefa do dia
            }
            if (a.mode === "work" && a.role !== "construtor") { a.carry = false; a.carryKind = null; }
            if (a.mode === "work" && a.role === "construtor") { a.carry = false; a.carryKind = null; }
          }
        } else {
          const cellCost = navCostAtPoint(grid, a.x, a.y) || 1;
          // estrada/praça acelera e carrega mais (carroça); trilha ajuda;
          // lama/neve fora de estrada pesa, ainda mais carregando tora
          const onRoadCell = cellCost <= 0.5;
          const onTrailCell = cellCost > 0.5 && cellCost < 0.85;
          let roadBoost = onRoadCell ? 1.45 : onTrailCell ? 1.18 : cellCost > 2 ? 0.62 : 1 / Math.sqrt(Math.max(1, cellCost));
          if (a.carry) roadBoost *= onRoadCell ? 1.12 : onTrailCell ? 0.98 : 0.86;
          // passo fora de estrada desgasta o chão: caminho muito usado
          // vira trilha (célula agregada, teto rígido, some sem uso)
          if (!this.simTickPending && !onRoadCell && cellCost >= 0.85 && cellCost < 2) {
            const tx36 = Math.round(a.x / 36) * 36, ty36 = Math.round(a.y / 36) * 36;
            const mark = `${tx36},${ty36}`;
            if (a.trailMark !== mark) {
              a.trailMark = mark;
              if (!Array.isArray(s.trails)) s.trails = [];
              const cell = s.trails.find((t) => t.x === tx36 && t.y === ty36);
              if (cell) cell.wear = Math.min(1, cell.wear + 0.05);
              else if (s.trails.length < 280) s.trails.push({ x: tx36, y: ty36, wear: 0.16 });
            }
          }
          // congestionamento: alguém logo à frente no mesmo sentido
          // segura o passo em vez de atravessar o vizinho
          let crowdBoost = 1;
          if (tier === "perto" && dist > 1) {
            const ux = dx / dist, uy = dy / dist;
            this.agentHash.forEachNear(a.x, a.y, 17, (b) => {
              if (b === a || crowdBoost < 1) return;
              const bx = b.x - a.x, by = b.y - a.y;
              const bd = Math.hypot(bx, by);
              if (bd > 2 && bd < 17 && (bx * ux + by * uy) / bd > 0.72) crowdBoost = 0.52;
            });
          }
          const weatherBoost = s.weather === "chuva" && a.role !== "soldado" ? 0.88
            : s.festivalDays > 0 && a.role === "crianca" ? 1.18 : 1;
          const ease = clamp(finalDist / 46, 0.4, 1);
          const step = Math.min(dist, a.speed * roadBoost * weatherBoost * crowdBoost * ease * dt);
          if (Math.random() < dt * 2.2 && cellCost > 0.5) this.spawnDust(a.x - a.dir * 4, a.y + 3);
          const nx = a.x + (dx / dist) * step;
          const ny = a.y + (dy / dist) * step;
          // nunca pisa onde não pode ficar de pé (parede, cerca, rio sem
          // ponte): desliza ao longo do obstáculo ou recalcula a rota.
          // Sem atalho de "perto do destino": era ele que deixava o NPC
          // entrar os últimos passos dentro d'água atrás de um alvo na
          // margem.
          if (canStand(grid, nx, ny)) {
            a.x = nx; a.y = ny;
          } else if (canStand(grid, nx, a.y)) {
            a.x = nx;
          } else if (canStand(grid, a.x, ny)) {
            a.y = ny;
          }
        }
        // preso de verdade (mapa mudou sob os pés): recalcula, e se nem
        // assim andar, desiste deste destino e escolhe outro
        a.repathT -= dt;
        if (a.repathT <= 0) {
          a.repathT = 1.1;
          const moved = Math.hypot(a.x - a.lastX, a.y - a.lastY);
          a.lastX = a.x; a.lastY = a.y;
          if (moved < 4 && finalDist > 24) {
            a.stuckT += 1.1;
            a.stuckStage += 1;
            if (a.stuckStage === 1) {
              // estágio 1: recalcula a rota do lugar onde está (Worker)
              this.requestAgentRoute(s, a, { x: a.tx, y: a.ty });
            } else if (a.stuckStage === 2) {
              // estágio 2: sai de lado para um ponto seco próximo e
              // tenta de novo dali — andando, nunca teleportando
              const side = a.seed < 0.5 ? 1 : -1;
              const ang = Math.atan2(a.ty - a.y, a.tx - a.x) + side * 1.9;
              const escape = this.drySpot(s, a.x + Math.cos(ang) * 72, a.y + Math.sin(ang) * 72, 160);
              this.requestAgentRoute(s, a, escape);
            } else {
              // estágio 3: desiste deste destino e escolhe outro
              const t = this.pickTarget(s, a);
              this.sendTo(s, a, t.x, t.y, t.work, t.label, t.enter);
            }
          } else {
            a.stuckT = 0;
            if (moved > 14) a.stuckStage = 0;
          }
        }
      } else {
        // ritmo do ofício: cada trabalho tem sua cadência
        const cadence = a.role === "lenhador" || a.role === "mineiro" ? 5.2
          : a.role === "agricultor" ? 4.6
          : a.role === "construtor" ? 7.4
          : a.role === "pescador" ? 3.2 : 5.6;
        a.phase += dt * (a.mode === "work" ? cadence : 2.2);
        a.timer -= dt;
        if (a.mode === "work") {
          const swing = Math.sin(a.phase);
          if (swing > 0.92 && Math.random() < dt * 9) {
            // impacto do golpe: poeira, lasca ou faísca conforme o ofício
            if (a.role === "construtor" || a.role === "mineiro") this.spawnSpark(a.x + a.dir * 9, a.y - 2);
            else if (a.role === "lenhador" && a.treeJob) {
              // lasca de madeira voa do tronco a cada machadada
              this.particles.spawn("spark", a.treeJob.x, a.treeJob.y - 4,
                (Math.random() - 0.5) * 52, -22 - Math.random() * 34,
                0.42, 1.7 + Math.random() * 1.6);
              this.spawnDust(a.treeJob.x, a.treeJob.y + 2);
            } else this.spawnDust(a.x + a.dir * 7, a.y + 2);
          }
          // agricultor ara andando: avança devagar pelo sulco enquanto trabalha
          if (a.role === "agricultor") {
            const nx = a.x + a.dir * dt * 7.5;
            if (canStand(grid, nx, a.y)) a.x = nx;
            else a.dir = a.dir === 1 ? -1 : 1;
          }
        }
        // conversa de vizinho: quem descansa perto de outro, puxa assunto
        if (a.mode === "idle" && a.emoteT <= 0 && Math.random() < dt * 0.3) {
          const friend = this.agentHash.nearest(a.x, a.y, 34,
            (x) => x !== a && x.mode === "idle" && !x.taskLabel.includes("dormindo")) ?? undefined;
          if (friend && !a.taskLabel.includes("dormindo")) {
            a.dir = friend.x >= a.x ? 1 : -1;
            friend.dir = a.x >= friend.x ? 1 : -1;
            a.emote = Math.random() < 0.5 ? "♥" : "♪"; a.emoteT = 2.8;
            friend.emote = Math.random() < 0.5 ? "♪" : "♥"; friend.emoteT = 2.8;
            a.timer = Math.max(a.timer, 2.6);
            friend.timer = Math.max(friend.timer, 2.6);
          }
        }
        if (a.timer <= 0) {
          // terminou de machadar: a árvore cai de verdade antes da
          // próxima tarefa (toco, lascas, muda no modo sustentável)
          if (a.mode === "work" && a.treeJob) {
            if (this.simTickPending) {
              this.pendingFells.push({ job: a.treeJob, agentX: a.x });
              a.treeJob = null;
            } else {
              this.fellTree(s, a);
            }
          }
          const t = this.pickTarget(s, a);
          this.sendTo(s, a, t.x, t.y, t.work, t.label, t.enter);
        }
      }
      // sem parede na borda do continente: NPC trabalha em chunk
      // gerado alcançado por estrada (pathfinding esparso cuida do resto)
      if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) { a.x = capX(); a.y = capY() + 60; }
    }
    // separação suave só entre quem está perto da câmera, via spatial
    // hash reutilizável (baldes reaproveitados, sem chave de texto nem
    // conjunto de pares por quadro; ninguém é empurrado para parede/rio)
    this.agentHash.rebuild(activeAgents);
    for (const a of activeAgents) {
      this.agentHash.forEachNear(a.x, a.y, 9, (b) => {
        if (b === a || b.id <= a.id) return; // cada par uma vez
        const dx = b.x - a.x, dy = b.y - a.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= 0.01 || d2 >= 81) return;
        const d = Math.sqrt(d2), push = ((9 - d) / d) * 0.3;
        const ax = a.x - dx * push, ay = a.y - dy * push * 0.7;
        const bx = b.x + dx * push, by = b.y + dy * push * 0.7;
        if (canStand(grid, ax, ay)) { a.x = ax; a.y = ay; }
        if (canStand(grid, bx, by)) { b.x = bx; b.y = by; }
      });
    }
  }

  // Clique numa pessoa: quem está perto do toque (raio generoso no celular).
  pickAgent(wx: number, wy: number, reach: number): AgentInfo | null {
    this.agentHash.clear();
    for (const a of this.agents) if (!a.inside) this.agentHash.insert(a);
    const best = this.agentHash.nearest(wx, wy + 8, reach);
    return best ? this.agentInfo(best) : null;
  }

  // Números do motor para diagnóstico: chunks em memória, fila, agentes
  // e partículas — o custo por quadro não cresce com o mundo explorado.
  engineStats(): {
    frameEmaMs: number; agents: number; particles: number;
    staticChunks: StreamerStats; fertilityChunks: StreamerStats;
    chunkGrid: string; worldSize: string; quality: string;
    navBuiltChunks: number; navTotalChunks: number;
    insideShelter: number; sleepingOutside: number; shelteredCentral: number;
  } {
    const q = this.quality();
    return {
      frameEmaMs: this.adaptive.frameEmaMs,
      agents: this.agents.length,
      particles: this.particles.count,
      staticChunks: this.staticChunks.stats(),
      fertilityChunks: this.fertilityChunks.stats(),
      chunkGrid: `${chunkCols()}x${chunkRows()}`,
      worldSize: WORLD.sizeId,
      quality: `${this.adaptive.mode}/degrau ${this.adaptive.levelIndex} (${this.adaptiveQuality().name})/detalhe ${q.detail}`,
      navBuiltChunks: this.nav ? navBuiltChunks(this.nav) : 0,
      navTotalChunks: this.nav?.totalChunks ?? 0,
      insideShelter: this.agents.filter((a) => a.inside).length,
      sleepingOutside: this.agents.filter((a) =>
        !a.inside && a.mode !== "walk" && a.taskLabel.includes("dormindo")).length,
      shelteredCentral: this.shelteredInCentral(),
    };
  }

  agentInfoById(id: string): AgentInfo | null {
    const a = this.agents.find((x) => x.id === id);
    return a ? this.agentInfo(a) : null;
  }

  // Feedback aconchegante: estrelinhas e texto flutuante onde o jogador tocou.
  burst(x: number, y: number, color = "#ffd97a") {
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2;
      this.particles.spawn("burst", x, y,
        Math.cos(ang) * (26 + Math.random() * 34), Math.sin(ang) * 26 - 34,
        0.75, 2 + Math.random() * 2.2, packRgb(color));
    }
  }
  floatText(x: number, y: number, text: string, color = "#fff3d6") {
    this.floaters.push({ x, y, text, color, life: 1.9 });
    if (this.floaters.length > 8) this.floaters.shift();
  }

  // Árvore tocada pelo jogador (mata da seed, plantada ou muda): a
  // interface mostra saúde/densidade/manejo sem poluir o HUD.
  treeAt(s: GameState, x: number, y: number): { x: number; y: number; kind: "adulta" | "plantada" | "muda"; ageDays?: number } | null {
    const felled = new Set(s.felledTrees ?? []);
    let best: { x: number; y: number; kind: "adulta" | "plantada" | "muda"; ageDays?: number } | null = null;
    let bestD = 34;
    for (const t of TREES) {
      if (felled.has(treeKey(t.x, t.y))) continue;
      const d = Math.hypot(t.x - x, t.y - y - 8);
      if (d < bestD) { bestD = d; best = { x: t.x, y: t.y, kind: "adulta" }; }
    }
    for (const t of s.plantedTrees ?? []) {
      const d = Math.hypot(t.x - x, t.y - y - 8);
      if (d < bestD) { bestD = d; best = { x: t.x, y: t.y, kind: "plantada" }; }
    }
    for (const t of s.saplings ?? []) {
      const d = Math.hypot(t.x - x, t.y - y);
      if (d < Math.max(20, bestD)) { bestD = d; best = { x: t.x, y: t.y, kind: "muda", ageDays: Math.floor(t.ageDays) }; }
    }
    return best;
  }

  // A árvore cai de verdade: some da mata, vira toco, lascas voam, o
  // tronco tomba para o lado seguro (longe de obra/campo) e, no manejo
  // sustentável, uma muda nasce ao lado com espaçamento garantido.
  private fellTree(s: GameState, a: Agent) {
    const job = a.treeJob;
    if (!job) return;
    a.treeJob = null;
    this.fellTreeJob(s, job, a.x);
  }
  private fellTreeJob(s: GameState, job: NonNullable<Agent["treeJob"]>, agentX: number) {
    if (!Array.isArray(s.felledTrees)) s.felledTrees = [];
    const key = treeKey(job.x, job.y);
    if (!job.planted && !s.felledTrees.includes(key)) {
      s.felledTrees.push(key);
      if (s.felledTrees.length > FELLED_TREE_CAP) s.felledTrees.splice(0, s.felledTrees.length - FELLED_TREE_CAP);
    }
    if (job.planted && Array.isArray(s.plantedTrees)) {
      s.plantedTrees = s.plantedTrees.filter((t) => treeKey(t.x, t.y) !== key);
    }
    s.stats.treesFelled = (s.stats.treesFelled ?? 0) + 1;
    s.forest = Math.max(4, Math.min(100, (s.forest ?? 80) - 0.05));
    s.firewood = Math.min(999, (s.firewood ?? 0) + 1.2); // galhos da copa viram lenha
    // direção segura: tomba para longe da obra/campo mais perto
    let dir = agentX < job.x ? 1 : -1;
    for (const b of s.buildings) {
      if (Math.hypot(b.x - job.x, b.y - job.y) < 90) dir = b.x < job.x ? 1 : -1;
    }
    if (this.fallingTrees.length < 10) {
      this.fallingTrees.push({ x: job.x, y: job.y, r: job.r, pine: job.pine, v: job.v, dir, t: 0 });
    }
    for (let i = 0; i < 10; i++) {
      this.particles.spawn(i % 3 === 0 ? "dust" : "spark", job.x, job.y - 6,
        dir * (14 + Math.random() * 46), -18 - Math.random() * 40,
        0.55 + Math.random() * 0.4, 1.8 + Math.random() * 2.2);
    }
    this.floatText(job.x, job.y - 34, "🌲 caiu!", "#d8f0b0");
    if ((s.forestMode ?? "sustentavel") === "sustentavel") {
      const existing = TREES.filter((t) => Math.hypot(t.x - job.x, t.y - job.y) < 240
        && !(s.felledTrees ?? []).includes(treeKey(t.x, t.y)));
      const sap = plantSapling(s, job.x, job.y, job.pine, job.v, existing);
      if (sap) this.floatText(sap.x, sap.y - 18, "🌱 muda plantada", "#b8e88a");
    }
  }

  private agentInfo(a: Agent): AgentInfo {
    const NAMES = ["Ana", "Bento", "Clara", "Duarte", "Elisa", "Fabio", "Graca", "Heitor", "Ines", "Joao", "Lia", "Miguel", "Nina", "Otavio", "Pilar", "Rui", "Sara", "Tomas", "Vera", "Andre", "Beatriz", "Caio", "Dora", "Marta"];
    const name = NAMES[Math.floor(a.seed * NAMES.length)] ?? "Ana";
    const ROLE_LABEL: Record<Role, string> = {
      agricultor: "Agricultor(a)", lenhador: "Lenhador(a)", mineiro: "Mineiro(a)",
      construtor: "Construtor(a)", ferreiro: "Ferreiro(a)", escriba: "Escriba", sacerdote: "Sacerdote/Sacerdotisa",
      comerciante: "Comerciante", soldado: "Soldado", morador: "Morador(a)",
      crianca: "Criança", vaqueiro: "Vaqueiro(a)", pescador: "Pescador(a)",
    };
    const doing = a.inside
      ? `${a.taskLabel.charAt(0).toUpperCase()}${a.taskLabel.slice(1)} — dentro, fora do relento. Sai ao amanhecer.`
      : a.mode === "walk"
      ? `A caminho: ${a.taskLabel}${a.carry ? " (carregando)" : ""}.`
      : a.mode === "work"
        ? `Trabalhando agora: ${a.taskLabel}.`
        : `Descansando um pouco: ${a.taskLabel}.`;
    const needs = a.homeKind !== "casa" && a.role !== "soldado"
      ? "Ainda sem casa própria: dorme dentro da Casa Central. Construa casas de família para cada um ter seu teto."
      : a.role === "construtor" && !a.workSiteId
      ? "Sem obra em andamento: designe uma construção no menu Construir para ele levantar."
      : a.role === "agricultor" && a.taskLabel.includes("esperando campo")
        ? "Sem campo para trabalhar: demarque um campo e mande plantar."
        : "Segue a rotina do ofício pelas estradas e pontes do reino.";
    return {
      id: a.id, role: a.role, mode: a.mode, carry: a.carry,
      name: `${name} · ${ROLE_LABEL[a.role]}`, doing, needs, x: a.x, y: a.y,
    };
  }

  private spawnSpark(x: number, y: number) {
    if (this.particles.count > Math.round(320 * this.quality().particleMul)) return;
    for (let i = 0; i < 4; i++) {
      this.particles.spawn("spark", x, y,
        (Math.random() - 0.5) * 66, -26 - Math.random() * 42,
        0.34, 1.5 + Math.random() * 1.4);
    }
  }

  private spawnDust(x: number, y: number) {
    if (this.particles.count > Math.round(280 * this.quality().particleMul)) return;
    this.particles.spawn("dust", x, y,
      (Math.random() - 0.5) * 14, -8 - Math.random() * 10,
      0.7, 2.4 + Math.random() * 2.6);
  }

  private noteSection(layer: string, ms: number) {
    const prev = this.sectionMs[layer] ?? 0;
    this.sectionMs[layer] = prev === 0 ? ms : prev * 0.92 + ms * 0.08;
  }

  // ------------------------------------------------------------ quadro
  // Atualização do quadro sem desenhar: governador, câmera, sol,
  // agentes e efeitos. O modo Canvas chama isto e depois desenha; o
  // modo Pixi chama isto e desenha na GPU (pixi-renderer.ts). A
  // simulação visual é exatamente a mesma nos dois modos.
  updateFrame(s: GameState, dt: number, dayProgress: number, realDt = dt): number {
    // Governador adaptativo: quadro estourando desce resolução interna
    // e depois detalhe (partículas, sombras, anel de chunks); sobrando
    // fôlego, recupera com histerese. Manual fixa o degrau escolhido.
    if (this.adaptive.update(realDt * 1000, this.lastWorkMs)) {
      this.staticChunks.setCapacity(this.quality().cacheCap);
      this.syncPerfClass();
      this.resize();
    }
    this.beginFrameBakeBudget();
    // dt nunca negativo (primeiro quadro/relógio do aparelho): tempo
    // andando para trás quebrava raios de animação (módulo negativo)
    dt = Math.max(0, dt);
    this.tickCamera(Math.min(dt, 0.05));
    // LOD de entidade uma vez por quadro, com histerese sobre o anterior
    // LOD com histerese (engine-core) e viés do governador: nos
    // degraus baixos o detalhe cai um pouco antes no mesmo zoom
    this.entityLod = lodForScale(
      this.scale * this.adaptiveQuality().lodScaleK, this.entityLod);
    this.time += dt;
    this.dayProgress = dayProgress;
    // sol e luz da hora: madrugada, amanhecer, manhã, tarde, entardecer, noite
    {
      const h = dayProgress * 24;
      const daylight = clamp((h - 5.2) / 2.1, 0, 1) * clamp((19.9 - h) / 2.1, 0, 1);
      const smoothDay = daylight * daylight * (3 - 2 * daylight);
      this.darkness = 1 - smoothDay;
      const sunT = clamp((h - 6) / 12.6, 0, 1); // 6h leste -> 18h36 oeste
      if (h >= 5.4 && h <= 19.6) {
        this.sunDx = -0.92 + sunT * 1.84;
        this.sunDy = 0.58 - Math.sin(sunT * Math.PI) * 0.34;
        this.shadowK = 0.25 + smoothDay * 0.85;
      } else {
        // lua: sombra fraca e fria, girando devagar pela madrugada
        const moonT = ((h + 24 - 19.6) % 24) / 9.8;
        this.sunDx = -0.7 + clamp(moonT, 0, 1) * 1.4;
        this.sunDy = 0.42;
        this.shadowK = 0.16;
      }
    }
    this.refreshPhase2(s);
    // Ferramenta na mão só muda quando equipamento muda: sem montar
    // objeto novo a cada quadro.
    {
      const eq = s.equipment;
      const key = eq
        ? `${eq.machado.count > 0 ? eq.machado.tier : 0}${eq.picareta.count > 0 ? eq.picareta.tier : 0}${eq.foice.count > 0 ? eq.foice.tier : 0}${eq.martelo.count > 0 ? eq.martelo.tier : 0}${eq.arco.count > 0 ? eq.arco.tier : 0}${eq.armadura.count > 0 ? eq.armadura.tier : 0}`
        : "";
      if (key !== this.equipKey) {
        this.equipKey = key;
        this.equipTiers = eq ? {
          machado: eq.machado.count > 0 ? eq.machado.tier : 0,
          picareta: eq.picareta.count > 0 ? eq.picareta.tier : 0,
          foice: eq.foice.count > 0 ? eq.foice.tier : 0,
          martelo: eq.martelo.count > 0 ? eq.martelo.tier : 0,
          arco: eq.arco.count > 0 ? eq.arco.tier : 0,
          armadura: eq.armadura.count > 0 ? eq.armadura.tier : 0,
        } : {};
      }
    }
    const agentsT0 = performance.now();
    this.updateAgents(s, Math.min(dt, 0.05));
    this.noteSection("povo (simulação)", performance.now() - agentsT0);
    this.updateEffects(s, dt);
    return dt;
  }

  // Efeitos sem desenho: nascimento/avanco das partículas (clima,
  // faíscas, poeira) e envelhecimento dos textos flutuantes. Antes
  // isto morava dentro de drawWeather/drawFloaters; separado para o
  // modo Pixi avançar os mesmos efeitos e só trocar o desenho.
  private updateEffects(s: GameState, dt: number) {
    this.floaters = this.floaters.filter((f) => f.life > 0);
    for (const f of this.floaters) {
      f.life -= dt;
      f.y -= dt * 17;
    }
    const spawn = (kind: ParticleKind, x: number, y: number, vx: number, vy: number, life: number, size: number) => {
      if (this.particles.count < Math.round(440 * this.quality().particleMul)) {
        this.particles.spawn(kind, x, y, vx, vy, life, size);
      }
    };
    // Clima da fase 2 nasce SÓ na viewport+anel (culling na origem, não
    // no mundo inteiro) e respeita o teto por LOD/qualidade do pool:
    // longe a chuva/neve vira véu (drawWeather), sem partícula.
    const view = this.viewRect(90);
    const spawnX = () => view.x0 + Math.random() * (view.x1 - view.x0);
    const kind = this.weatherVis;
    const cap = weatherParticleCap(kind, this.entityLod, this.quality().particleMul);
    const weatherRoom = () => this.particles.count < cap + 40;
    // nascimento por SEGUNDO (acumulador): antes era por quadro —
    // a 120Hz nascia o dobro e a 30fps metade, sempre até o teto
    const rate = (perSecond: number): number => {
      this.spawnAcc += perSecond * Math.min(dt, 0.05);
      const n = Math.floor(this.spawnAcc);
      this.spawnAcc -= n;
      return n;
    };
    if (kind === "chuva" && cap > 0) {
      const n = rate(this.entityLod === 1 ? 260 : 420);
      for (let i = 0; i < n && weatherRoom(); i++) {
        spawn("rain", spawnX(), view.y0 - 12, -78, 460, 1.6, 1.6);
      }
    } else if (kind === "nevasca" && cap > 0) {
      const n = rate(this.entityLod === 1 ? 200 : 320);
      for (let i = 0; i < n && weatherRoom(); i++) {
        spawn("snow", spawnX() + 120, view.y0 - 10 + Math.random() * 160,
          -150 - Math.random() * 70, 120 + Math.random() * 70, 3.2, 2.7);
      }
    } else if (kind === "neve" && cap > 0) {
      const n = rate(this.entityLod === 1 ? 90 : 160);
      for (let i = 0; i < n && weatherRoom(); i++) {
        spawn("snow", spawnX(), view.y0 - 8 + Math.random() * 120,
          10 + Math.random() * 14, 26 + Math.random() * 16, 6, 2.3);
      }
    } else if (kind === "areia" && cap > 0) {
      const n = rate(150);
      for (let i = 0; i < n && weatherRoom(); i++) {
        spawn("dust", view.x0 - 20, view.y0 + Math.random() * (view.y1 - view.y0),
          300 + Math.random() * 140, -12, 2.4, 3.4);
      }
    } else if (s.season === 2) {
      const n = rate(26);
      for (let i = 0; i < n; i++) spawn("leaf", spawnX(), view.y0 - 8, 22, 34, 11, 4);
    } else if (kind === "calor" || s.heatwaveDays > 0) {
      const n = rate(30);
      for (let i = 0; i < n; i++) {
        spawn("heat", WORLD.desert.x + (Math.random() - 0.5) * WORLD.desert.rx * 1.6, WORLD.desert.y + (Math.random() - 0.5) * 60, 9, -42, 4.5, 6);
      }
    } else if (s.season === 0) {
      const n = rate(16);
      for (let i = 0; i < n; i++) spawn("petal", spawnX(), view.y0 - 8, 17, 26, 12, 3.2);
    }
    this.particles.update(dt, this.time, {
      x0: -WORLD_OX - 30, y0: -WORLD_OY - 40,
      x1: CORE_W + WORLD_OX + 30, y1: CORE_H + WORLD_OY + 16,
    });
  }

  frame(s: GameState, dt: number, dayProgress: number, selected: string | null, realDt = dt) {
    const workT0 = performance.now();
    dt = this.updateFrame(s, dt, dayProgress, realDt);
    const ctx = this.ctx;
    if (this.viewW <= 0 || this.viewH <= 0) return;
    ctx.save();
    try {
      ctx.fillStyle = "#241a10";
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.translate(this.offX, this.offY);
      ctx.scale(this.scale, this.scale);
      ctx.translate(WORLD_OX, WORLD_OY);
      const pal = SEASON_PALETTES[s.season] ?? SEASON_PALETTES[0]!;
      const section = (name: string, fn: () => void) => {
        const layer = name === "static" ? "terreno/chunks"
          : name === "entities" || name === "kingdoms" || name === "villages" ? "construções/objetos"
          : name === "life" || name === "herd" || name === "caravans" ? "povo/animais (desenho)"
          : name === "weather" || name === "daynight" || name === "floaters" ? "efeitos/clima/luz"
          : name === "grid" || name === "layer" || name === "labels" ? "seleção/grade/rótulos"
          : "estradas/campos/água";
        const t0 = performance.now();
        try { fn(); } catch (err) { this.logSection(name, err); }
        this.noteSection(layer, performance.now() - t0);
      };
      section("static", () => this.drawStaticLayer(s, pal));
      section("land", () => this.drawLandRects(s, pal));
      section("territory", () => this.drawTerritory(s));
      if (this.layer !== "nenhuma") section("layer", () => this.drawLayer(s));
      if (this.buildGrid && !this.hideLabels) section("grid", () => this.drawBuildGrid());
      section("trails", () => this.drawTrails(s));
      section("drawings", () => this.drawDrawings(s, "estrada"));
      section("pracas", () => this.drawDrawings(s, "praca"));
      section("fields", () => this.drawFields(s, pal, selected));
      section("ground-weather", () => this.drawGroundWeather(s));
      section("zones", () => this.drawZones(s));
      section("fences", () => this.drawDrawings(s, "cerca"));
      section("herd", () => this.drawHerd(s));
      section("villages", () => this.drawVillages(s, selected));
      section("pois", () => this.drawPois(s));
      section("water", () => this.drawWaterMotion());
      if (this.scale >= 0.34) if (this.quality().detail >= 1) section("vale", () => this.drawValeLife(s));
      section("bridges", () => this.drawBridges(s));
      section("caravans", () => this.drawCaravans(s));
      if (s.disaster) section("disaster", () => this.drawDisaster(s));
      if (s.festivalDays > 0) section("festival", () => this.drawFestival(s));
      section("market-fair", () => this.drawMarketFair(s));
      // sombra de chão só no LOD perto (médio/longe: sem sombra)
      if (this.entityLod === 2 && this.quality().detail >= 1) section("ground-shadows", () => this.drawGroundShadows());
      section("entities", () => this.drawEntities(s, pal, selected));
      section("kingdoms", () => this.drawNeighborKingdoms(s));
      if (s.threat) section("threat", () => this.drawThreat(s));
      if (s.shipments && s.shipments.length > 0) section("shipments", () => this.drawShipments(s));
      section("life", () => this.drawLife(s));
      if (!this.hideLabels) section("labels", () => this.drawLabels(s));
      section("fog", () => this.drawFog(s));
      section("floaters", () => this.drawFloaters(dt));
      section("weather", () => this.drawWeather(s, dt));

      section("daynight", () => this.drawDayNight(s));
      ctx.fillStyle = pal.overlay;
      const vb = this.viewBounds(4);
      ctx.fillRect(vb.x0, vb.y0, vb.x1 - vb.x0, vb.y1 - vb.y0);
      // sem vinheta/moldura: cor até a
      // borda (e um fill translúcido de mundo inteiro a menos
      // por quadro)
      // Canvas: "sprites" = entidades+animais+partículas desenhados;
      // draw calls aproximados = isso + camadas fixas do quadro
      this.drawStats.spritesActive = this.drawStats.entitiesDrawn
        + this.drawStats.animalsDrawn + this.drawStats.particlesDrawn;
      this.drawStats.drawCallsApprox = this.drawStats.spritesActive + 24;
    } finally {
      ctx.restore();
      this.noteFrameWork(performance.now() - workT0);
    }
  }

  // Terreno em chunks: cada pedaço de 320×320 é um canvas próprio,
  // construído só quando entra na tela (ou no anel de pré-carga ao
  // redor dela) e descartado pelo cache LRU quando fica longe. Nada de
  // canvas do mundo inteiro: arrastar a câmera carrega o próximo pedaço,
  // e a memória fica limitada.
  private visibleChunkRange(pad = 0): { cx0: number; cy0: number; cx1: number; cy1: number } {
    const view = this.viewportWorld();
    const x0 = view.x - pad, y0 = view.y - pad;
    const x1 = view.x + view.w + pad, y1 = view.y + view.h + pad;
    return {
      cx0: Math.floor(x0 / CHUNK_SIZE),
      cy0: Math.floor(y0 / CHUNK_SIZE),
      cx1: Math.floor(x1 / CHUNK_SIZE),
      cy1: Math.floor(y1 / CHUNK_SIZE),
    };
  }
  private visibleBuckets(pad = 0): DecorBucket[] {
    // cache por faixa de chunks: coleta de árvores/picos/sombras
    // pedia a mesma lista 3x/quadro (array novo em cada uma).
    const r = this.visibleChunkRange(pad);
    const key = `${r.cx0},${r.cy0},${r.cx1},${r.cy1}`;
    const hit = this.bucketsCache;
    if (hit && hit.key === key) return hit.buckets;
    const out: DecorBucket[] = [];
    for (let cy = r.cy0; cy <= r.cy1; cy++) {
      for (let cx = r.cx0; cx <= r.cx1; cx++) {
        if (isGeneratedChunk(cx, cy)) continue;
        const bucket = DECOR_CHUNKS[cy * chunkCols() + cx];
        if (bucket) out.push(bucket);
      }
    }
    this.bucketsCache = { key, buckets: out };
    return out;
  }
  private viewBounds(pad = 0): ChunkBounds {
    const view = this.viewportWorld();
    return {
      x0: view.x - WORLD_OX - pad, y0: view.y - WORLD_OY - pad,
      x1: view.x - WORLD_OX + view.w + pad, y1: view.y - WORLD_OY + view.h + pad,
    };
  }
  // LOD pelo tamanho na tela: longe, chunk menor e sem miudeza;
  // perto, detalhe cheio. Trocar de nível reconstrói aos poucos.
  private lodTier(): number {
    // limiar longe = LOD de entidade (0,62, histerese em
    // chunkLodForScale): zoom-out do celular assa chunk 336px
    // (~1:1 com a tela), não 576px para 328px físicos.
    const lod = chunkLodForScale(this.scale, this.chunkLodPrev);
    this.chunkLodPrev = lod;
    return lod;
  }
  // PINTURA DO TERRENO/ÁGUA ORIGINAL em células quadradas: cada
  // célula de 10 un. tem seu tom (blockShade do raster original,
  // 0,93–1,06 + xadrez leve) sobre a cor original do bioma — o
  // terreno lê quadrado, não borrado nem posterizado. Sem esticar
  // raster de colunas do Worker (listras) e sem fio de tinta na
  // costa: a máscara de água interpolada só suaviza a beira
  // (areia, areia molhada, espuma, raso/meio/fundo do original).
  // Roda só no bake do chunk (streaming/cache/LOD intactos), em
  // resolução própria com teto; decoração e rio entram por cima na
  // resolução cheia do chunk.
  private paintTerrain(
    cctx: CanvasRenderingContext2D, bounds: ChunkBounds,
    season: number, lod: number, ss: number, pxKOverride?: number,
  ) {
    const w = bounds.x1 - bounds.x0, h = bounds.y1 - bounds.y0;
    const pxK = pxKOverride ?? Math.max(0.95, Math.min(1.7, ss * 0.78));
    const pw = Math.max(8, Math.round(w * pxK));
    const ph = Math.max(8, Math.round(h * pxK));
    const img = document.createElement("canvas");
    img.width = pw; img.height = ph;
    const ictx = img.getContext("2d");
    if (!ictx) return;
    const step = 10;
    const sx0 = Math.floor((bounds.x0 - step * 2) / step) * step + step / 2;
    const sy0 = Math.floor((bounds.y0 - step * 2) / step) * step + step / 2;
    const cols = Math.ceil((w + step * 4) / step) + 2;
    const rows = Math.ceil((h + step * 4) / step) + 2;
    const sr = new Float32Array(cols * rows);
    const sg = new Float32Array(cols * rows);
    const sb = new Float32Array(cols * rows);
    const sw = new Float32Array(cols * rows);
    const rgbCache = new Map<string, [number, number, number]>();
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const x = sx0 + i * step, y = sy0 + j * step;
        const biome = biomeInfoAt(x, y);
        let rgb = rgbCache.get(biome.id);
        if (!rgb) {
          rgb = hexRgb(TERRAIN_PAINT[biome.id] ?? biome.color);
          rgbCache.set(biome.id, rgb);
        }
        let [r, g, b] = rgb;
        const water = isWaterAt(x, y) ? 1 : 0;
        if (!water) {
          if (season === 1) { r *= 1.05; g *= 1.02; b *= 0.92; }
          else if (season === 2) { r *= 1.1; g *= 0.9; b *= 0.78; }
          else if (season === 3) {
            const k = biome.id === "montanha" || biome.id === "picos-gelados"
              ? 0.72 : biome.id === "deserto" || biome.id === "praia" ? 0.18 : 0.5;
            r += (242 - r) * k; g += (244 - g) * k; b += (238 - b) * k;
          }
        } else if (season === 3) {
          r += (216 - r) * 0.45; g += (232 - g) * 0.45; b += (230 - b) * 0.45;
        }
        const o = j * cols + i;
        sr[o] = r; sg[o] = g; sb[o] = b; sw[o] = water;
      }
    }
    const deep = hexRgb(WATER_PAINT.deep);
    const mid = hexRgb(WATER_PAINT.mid);
    const shallow = hexRgb(WATER_PAINT.shallow);
    const sand = hexRgb(WATER_PAINT.sand);
    const wet = hexRgb(WATER_PAINT.wetSand);
    const data = ictx.createImageData(pw, ph);
    const px = data.data;
    const smooth = (t: number) => t * t * (3 - 2 * t);
    // Kernel em typed arrays, saída idêntica pixel a pixel:
    // - tx/i0/célula/bloco só dependem da coluna (idem linha): tabelas
    //   por coluna/linha em vez de recalcular por pixel;
    // - o tom blocado (blockShade x pixShade) é constante no bloco de
    //   2,5un (~3,5px): grade de tons com NaN = ainda não calculado,
    //   tileHash roda 1x/bloco, não 1x/pixel (201k -> ~16k hashes);
    // - terra (mask<=0,3, a maioria) não paga o bilinear RGB que o
    //   código antigo calculava e descartava; só a máscara de água.
    const colTx = new Float32Array(pw);
    const colI0 = new Int32Array(pw);
    const colCi = new Int32Array(pw);
    const colBlock = new Int32Array(pw);
    const colCell = new Int32Array(pw);
    let blockMinX = Infinity, blockMaxX = -Infinity;
    for (let i = 0; i < pw; i++) {
      const wx = bounds.x0 + (i + 0.5) / pxK;
      const fx = (wx - sx0) / step;
      const i0 = Math.max(0, Math.min(cols - 2, Math.floor(fx)));
      colI0[i] = i0;
      colTx[i] = smooth(Math.max(0, Math.min(1, fx - i0)));
      colCi[i] = Math.max(0, Math.min(cols - 1, Math.round(fx)));
      colCell[i] = Math.floor((wx + WORLD_OX) / step);
      const bx = Math.floor(wx / 2.5);
      colBlock[i] = bx;
      if (bx < blockMinX) blockMinX = bx;
      if (bx > blockMaxX) blockMaxX = bx;
    }
    const blockCols = Math.max(1, blockMaxX - blockMinX + 1);
    // grade de tons só quando ela é menor que a imagem (chunk); no
    // backdrop (pxK ~0,12) bloco >> pixel e um Map esparso serve.
    const estBlockRows = Math.ceil(ph / (pxK * 2.5)) + 2;
    const shadeMap = blockCols * estBlockRows > pw * ph * 1.5
      ? new Map<number, number>() : null;
    let shadeGrid = new Float32Array(blockCols * 160).fill(NaN);
    let shadeRows = 160;
    let blockMinY = 0;
    let shadeInit = false;
    for (let j = 0; j < ph; j++) {
      const wy = bounds.y0 + (j + 0.5) / pxK;
      const fy = (wy - sy0) / step;
      const j0 = Math.max(0, Math.min(rows - 2, Math.floor(fy)));
      const ty = smooth(Math.max(0, Math.min(1, fy - j0)));
      const cj = Math.max(0, Math.min(rows - 1, Math.round(fy)));
      const cellY = Math.floor((wy + WORLD_OY) / step);
      const blockY = Math.floor(wy / 2.5);
      if (!shadeInit) { blockMinY = blockY; shadeInit = true; }
      const shadeRow = blockY - blockMinY;
      if (!shadeMap && shadeRow >= shadeRows) {
        const grown = new Float32Array(blockCols * shadeRows * 2).fill(NaN);
        grown.set(shadeGrid);
        shadeGrid = grown;
        shadeRows *= 2;
      }
      const rowBase = j0 * cols;
      const rowBase1 = rowBase + cols;
      const cellRowBase = cj * cols;
      const shadeBase = shadeRow * blockCols - blockMinX;
      for (let i = 0; i < pw; i++) {
        const i0 = colI0[i]!;
        const tx = colTx[i]!;
        const o00 = rowBase + i0, o10 = o00 + 1;
        const o01 = rowBase1 + i0, o11 = o01 + 1;
        const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty, w11 = tx * ty;
        const mask = sw[o00]! * w00 + sw[o10]! * w10
          + sw[o01]! * w01 + sw[o11]! * w11;
        let r: number, g: number, b: number;
        // terra em célula quadrada: cor da célula mais próxima com
        // o tom de bloco original; água em bandas suaves da costa.
        if (mask > 0.3) {
          r = sr[o00]! * w00 + sr[o10]! * w10 + sr[o01]! * w01 + sr[o11]! * w11;
          g = sg[o00]! * w00 + sg[o10]! * w10 + sg[o01]! * w01 + sg[o11]! * w11;
          b = sb[o00]! * w00 + sb[o10]! * w10 + sb[o01]! * w01 + sb[o11]! * w11;
          const c = mask < 0.42 ? sand
            : mask < 0.5 ? wet
            : mask < 0.56 ? [246, 242, 230] as const // espuma da margem
            : mask < 0.68 ? shallow
            : mask < 0.86 ? mid : deep;
          // mistura curta entre bandas vizinhas: costa sem degrau duro
          const mixK = clamp((mask - 0.3) / 0.08, 0, 1) * 0.35;
          r = c[0] * (1 - mixK) + r * mixK;
          g = c[1] * (1 - mixK) + g * mixK;
          b = c[2] * (1 - mixK) + b * mixK;
        } else {
          const shadeIdx = shadeMap
            ? (blockY - blockMinY) * blockCols + (colBlock[i]! - blockMinX)
            : shadeBase + colBlock[i]!;
          let pixShade = shadeMap
            ? shadeMap.get(shadeIdx) ?? NaN
            : shadeGrid[shadeIdx]!;
          if (Number.isNaN(pixShade)) {
            const cellX = colCell[i]!;
            const blockHash = ((Math.imul(cellX + 1, 374761393)
              + Math.imul(cellY + 1, 668265263)) >>> 9) % 100 / 100;
            const blockShade = 0.93 + blockHash * 0.13
              + ((cellX + cellY) % 2 === 0 ? 0.012 : -0.012);
            // textura blocada: pixel de 2,5un com 4 tons (tilePixel)
            const pxHash = tileHash(colBlock[i]!, blockY, 41);
            pixShade = blockShade * (0.9 + Math.floor(pxHash * 4) * 0.055);
            if (shadeMap) shadeMap.set(shadeIdx, pixShade);
            else shadeGrid[shadeIdx] = pixShade;
          }
          const co = cellRowBase + colCi[i]!;
          r = sr[co]! * pixShade;
          g = sg[co]! * pixShade;
          b = sb[co]! * pixShade;
        }
        const o = (j * pw + i) * 4;
        px[o] = Math.max(0, Math.min(255, r));
        px[o + 1] = Math.max(0, Math.min(255, g));
        px[o + 2] = Math.max(0, Math.min(255, b));
        px[o + 3] = 255;
      }
    }
    ictx.putImageData(data, 0, 0);
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = "high";
    cctx.drawImage(img, bounds.x0, bounds.y0, w, h);
    void lod;
  }

  private buildStaticChunk(s: GameState, pal: Palette, chunkX: number, chunkY: number, lod: number, ssBucket = 0): HTMLCanvasElement | null {
    const bounds = chunkBounds(chunkX, chunkY);
    const w = bounds.x1 - bounds.x0, h = bounds.y1 - bounds.y0;
    const SS = this.chunkSS(lod, ssBucket);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * SS));
    c.height = Math.max(1, Math.round(h * SS));
    const cctx = c.getContext("2d");
    if (!cctx) return null;
    const mainCtx = this.ctx;
    this.ctx = cctx;
    cctx.setTransform(SS, 0, 0, SS, -bounds.x0 * SS, -bounds.y0 * SS);
    cctx.beginPath();
    cctx.rect(bounds.x0, bounds.y0, w, h);
    cctx.clip();
    try {
      // terreno/água pintados na resolução do bake (sem raster
      // esticado do Worker, sem esperar entrega: nasce no quadro)
      this.paintTerrain(cctx, bounds, s.season, lod, SS);
      const bucket = isGeneratedChunk(chunkX, chunkY) ? emptyBucket()
        : DECOR_CHUNKS[chunkY * chunkCols() + chunkX] ?? emptyBucket();
      this.drawStaticDecor(s, pal, bucket, bounds, lod);
      if (boundsHit(bounds, capX() - 190, capY() - 180, capX() + 190, capY() + 190)) {
        this.drawPlaza(s, pal);
      }
      // terreno em células quadradas do original, sem textura por cima
    } finally {
      this.ctx = mainCtx;
    }
    return c;
  }
  // Fundo de baixa resolução do mundo inteiro (um drawImage só): cobre
  // os chunks que ainda estão carregando, então expandir/arrastar nunca
  // mostra buraco nem trava esperando o detalhe — ele refina por cima.
  // Fontes que furam a névoa (capital por era, estradas, território,
  // obras): cache por assinatura barata — recalcular por quadro varria
  // claims/estradas à toa.
  fogSourcesFor(s: GameState): FogSource[] {
    const key = [
      s.tier ?? 0,
      Object.keys(s.geo?.claims ?? {}).length,
      Object.keys(s.exploredChunks ?? {}).length,
      (s.drawings ?? []).length,
      (s.drawings ?? []).reduce((n, d) => n + d.points.length, 0),
      s.buildings.length, s.fields.length,
    ].join("|");
    if (!this.fogCache || this.fogCache.key !== key) {
      this.fogCache = { key, sources: fogSources(s, PLAYER_KINGDOM) };
    }
    return this.fogCache.sources;
  }
  // Chunk vale gerar/assar? Além da névoa, não: nem bake, nem feature,
  // nem entidade — a camada de névoa cobre e o custo some junto.
  private chunkRevealed(s: GameState, cx: number, cy: number): boolean {
    return chunkRevealedByFog(cx, cy, this.fogSourcesFor(s));
  }
  // Camada única de névoa densa (Silent Hill): canvas da vista com
  // gradiente vertical azul-noite e furos radiais suaves sobre o
  // conhecido. Sem partícula: 1 drawImage (Canvas) / 1 sprite (Pixi).
  fogLayer(s: GameState): {
    canvas: HTMLCanvasElement; x: number; y: number; w: number; h: number;
  } | null {
    if (typeof document === "undefined") return null;
    const view = this.viewBounds(190);
    const sources = this.fogSourcesFor(s);
    // vista inteira dentro do conhecido: nem assa a camada
    const corners: [number, number][] = [
      [view.x0, view.y0], [view.x1, view.y0],
      [view.x0, view.y1], [view.x1, view.y1],
      [(view.x0 + view.x1) / 2, (view.y0 + view.y1) / 2],
    ];
    if (corners.every(([x, y]) => fogAlphaAt(x, y, sources) <= 0.01)) return null;
    const q = 90; // quantiza a câmera: arrasto curto reusa a camada
    const qx = Math.floor(view.x0 / q) * q, qy = Math.floor(view.y0 / q) * q;
    const qw = Math.ceil((view.x1 - qx) / q) * q, qh = Math.ceil((view.y1 - qy) / q) * q;
    const key = `${this.fogCache?.key}|${qx},${qy},${qw},${qh}|${s.season}`;
    if (this.fogCanvasCache?.key === key) return this.fogCanvasCache;
    const pxK = 0.32; // névoa é suave: raster baixo basta e é barato
    const c = document.createElement("canvas");
    c.width = Math.max(8, Math.round(qw * pxK));
    c.height = Math.max(8, Math.round(qh * pxK));
    const cctx = c.getContext("2d");
    if (!cctx) return null;
    cctx.setTransform(pxK, 0, 0, pxK, -qx * pxK, -qy * pxK);
    const grad = cctx.createLinearGradient(0, qy, 0, qy + qh);
    grad.addColorStop(0, "rgba(148,164,178,0.97)");
    grad.addColorStop(0.55, "rgba(126,144,160,0.985)");
    grad.addColorStop(1, "rgba(104,122,140,0.99)");
    cctx.fillStyle = grad;
    cctx.fillRect(qx, qy, qw, qh);
    // bancos de névoa determinísticos (elipses largas, sem partícula)
    for (let i = 0; i < 26; i++) {
      const bx = qx + tileHash(Math.floor(qx / 320) + i, Math.floor(qy / 320), 71) * qw;
      const by = qy + tileHash(i, Math.floor(qy / 320) + 3, 73) * qh;
      const br = 130 + tileHash(i, 9, 79) * 240;
      const bank = cctx.createRadialGradient(bx, by, 0, bx, by, br);
      bank.addColorStop(0, "rgba(196,208,218,0.20)");
      bank.addColorStop(1, "rgba(196,208,218,0)");
      cctx.fillStyle = bank;
      cctx.beginPath();
      cctx.ellipse(bx, by, br, br * 0.42, 0, 0, Math.PI * 2);
      cctx.fill();
    }
    // fura o conhecido: destino fora com gradiente radial por fonte
    // que encosta na vista (o resto nem é tocado)
    cctx.globalCompositeOperation = "destination-out";
    for (const src of sources) {
      const outer = src.r + 170;
      if (src.x + outer < qx || src.x - outer > qx + qw
        || src.y + outer < qy || src.y - outer > qy + qh) continue;
      const hole = cctx.createRadialGradient(src.x, src.y, 0, src.x, src.y, outer);
      const clearAt = Math.max(0, (src.r - 170) / outer);
      hole.addColorStop(0, "rgba(0,0,0,1)");
      hole.addColorStop(clearAt, "rgba(0,0,0,1)");
      hole.addColorStop(1, "rgba(0,0,0,0)");
      cctx.fillStyle = hole;
      cctx.beginPath();
      cctx.arc(src.x, src.y, outer, 0, Math.PI * 2);
      cctx.fill();
    }
    cctx.globalCompositeOperation = "source-over";
    this.fogCanvasCache = { key, canvas: c, x: qx, y: qy, w: qw, h: qh };
    return this.fogCanvasCache;
  }
  private drawFog(s: GameState) {
    const layer = this.fogLayer(s);
    if (!layer) return;
    this.ctx.imageSmoothingEnabled = true;
    this.ctx.drawImage(layer.canvas, layer.x, layer.y, layer.w, layer.h);
  }
  // Assentamentos gerados já descobertos, para rótulo nos dois modos.
  generatedSettlementLabels(
    s: GameState, inView: (x: number, y: number) => boolean,
  ): { x: number; y: number; text: string }[] {
    const out: { x: number; y: number; text: string }[] = [];
    for (const [key, entry] of Object.entries(s.exploredChunks ?? {})) {
      if (!entry?.settlement) continue;
      const [cx, cy] = key.split(",").map(Number);
      if (cx === undefined || cy === undefined) continue;
      const x = (cx + 0.5) * CHUNK_SIZE - WORLD_OX;
      const y = (cy + 0.5) * CHUNK_SIZE - WORLD_OY;
      if (!inView(x, y)) continue;
      const name = entry.settlement.split(":").slice(1).join(":");
      if (name) out.push({ x, y: y - 74, text: name });
      if (out.length >= 12) break;
    }
    return out;
  }

  backdropCanvas(s: GameState): HTMLCanvasElement | null {
    if (typeof document === "undefined") return null;
    const key = `${WORLD.seedText}|${WORLD.sizeId}|${WORLD.start.x},${WORLD.start.y}|${s.season}`;
    if (!this.backdropCache || this.backdropCache.key !== key) {
      // fundo pintado pelas mesmas células dos chunks
      // (sem o raster de colunas que listrava a água): ~760px de
      // largura, nasce uma vez por seed/estação
      const c = document.createElement("canvas");
      const bw = 760, bh = Math.max(8, Math.round(bw * WORLD_H / WORLD_W));
      c.width = bw; c.height = bh;
      const cctx = c.getContext("2d");
      if (!cctx) return null;
      const bounds: ChunkBounds = {
        x0: -WORLD_OX, y0: -WORLD_OY,
        x1: WORLD_W - WORLD_OX, y1: WORLD_H - WORLD_OY,
      };
      cctx.setTransform(bw / WORLD_W, 0, 0, bh / WORLD_H,
        WORLD_OX * bw / WORLD_W, WORLD_OY * bh / WORLD_H);
      this.paintTerrain(cctx, bounds, s.season, 0, 1, bw / WORLD_W);
      this.backdropCache = { key, canvas: c };
    }
    return this.backdropCache.canvas;
  }
  private drawStaticLayer(s: GameState, pal: Palette) {
    const layer = this.terrainLayer(s, pal);
    if (!layer) return;
    if (layer.backdrop) {
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.drawImage(layer.backdrop, -WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
      // o fundo já é a cor final do terreno em células
    }
    for (const chunk of layer.chunks) {
      this.ctx.drawImage(chunk.canvas, chunk.x, chunk.y, chunk.w, chunk.h);
    }
  }

  // Chunks visíveis ordenados do centro para a borda (o que o olho
  // procura refina primeiro), cacheados por faixa+LOD: arrastar
  // dentro da mesma faixa não realoca nem reordena a lista/quadro.
  private wantedChunks(s: GameState, prefix: string, lod: number, ssBucket: number) {
    const r = this.visibleChunkRange(24);
    this.fogSourcesFor(s);
    const key = `${prefix}${r.cx0},${r.cy0},${r.cx1},${r.cy1}@${lod}.${ssBucket}|${this.fogCache?.key}`;
    const hit = this.wantedCache.get(key);
    if (hit) return hit;
    const view = this.viewportWorld();
    const centerX = view.x - WORLD_OX + view.w / 2;
    const centerY = view.y - WORLD_OY + view.h / 2;
    const wanted: { cx: number; cy: number; id: string; dist: number }[] = [];
    for (let cy = r.cy0; cy <= r.cy1; cy++) {
      for (let cx = r.cx0; cx <= r.cx1; cx++) {
        // além da névoa não gera nem assa: a camada de névoa cobre
        if (!this.chunkRevealed(s, cx, cy)) continue;
        const b = chunkBounds(cx, cy);
        wanted.push({
          cx, cy, id: `${prefix}${cx},${cy}@${lod}.${ssBucket}`,
          dist: Math.hypot((b.x0 + b.x1) / 2 - centerX,
            (b.y0 + b.y1) / 2 - centerY),
        });
      }
    }
    wanted.sort((a, b) => a.dist - b.dist);
    if (this.wantedCache.size > 8) this.wantedCache.clear();
    this.wantedCache.set(key, wanted);
    return wanted;
  }

  // Terreno visível como lista de chunks assados (+ fundo de baixa
  // resolução): o Canvas desenha com drawImage, o Pixi usa os mesmos
  // canvases como textura de sprite. Streaming/LOD/cache idênticos.
  terrainLayer(s: GameState, pal: Palette): {
    backdrop: HTMLCanvasElement | null; chunks: ChunkSprite[];
  } | null {
    const key = [
      WORLD.seedText, WORLD.sizeId, WORLD.startMode, WORLD.start.x, WORLD.start.y, s.season, s.tier ?? 0,
      s.buildings.some((b) => b.type === "muralha" && b.built >= 1) ? "muralha" : "",
      // rio que muda: só a faixa do nível reassam os chunks do terreno
      `rio${this.riverVisualFor(s).bucket}`,
    ].join("|");
    if (key !== this.staticChunkKey) {
      this.staticChunks.clear();
        this.staticChunkKey = key;
    }
    if (typeof document === "undefined") {
      const r = this.visibleChunkRange();
      for (let cy = r.cy0; cy <= r.cy1; cy++) {
        for (let cx = r.cx0; cx <= r.cx1; cx++) {
          const bucket = isGeneratedChunk(cx, cy) ? emptyBucket()
            : DECOR_CHUNKS[cy * chunkCols() + cx] ?? emptyBucket();
          this.drawStaticDecor(s, pal, bucket, chunkBounds(cx, cy), 2);
        }
      }
      this.drawPlaza(s, pal);
      return null;
    }
    const backdrop = this.backdropCanvas(s);
    const lod = this.lodTier();
    const ssBucket = this.chunkScaleBucket();
    const wanted = this.wantedChunks(s, "", lod, ssBucket);
    // Streamer de chunks: pede os que faltam (prioridade = distância ao
    // centro da tela) e constrói com orçamento de ~7ms por quadro —
    // pelo menos um, para sempre progredir. O resto nasce nos próximos
    // quadros sobre o fundo de baixa resolução ou o LOD anterior.
    let missing = 0;
    for (const w of wanted) {
      if (!this.staticChunks.has(w.id)) {
        missing += 1;
        const { cx, cy } = w;
        this.staticChunks.request(w.id, w.dist,
          () => this.buildStaticChunk(s, pal, cx, cy, lod, ssBucket));
      }
    }
    if (missing > 0) {
      // refinamento (chunk velho servindo) espera folga: só o chunk
      // sem NENHUMA versão assada fura a fila num aparelho engasgando
      const anyBare = wanted.some((w) => !this.staticChunks.peek(w.id)
        && !this.staticChunks.peek(`${w.cx},${w.cy}@${lod}.0`)
        && !this.staticChunks.peek(`${w.cx},${w.cy}@${lod === 0 ? 1 : lod - 1}.0`)
        && !this.staticChunks.peek(`${w.cx},${w.cy}@${lod === 2 ? 0 : 2}.0`));
      if (anyBare || this.adaptive.frameEmaMs < 20) {
        // orçamento global: terreno debita do mesmo teto que overlay,
        // entidade e cena vão usar depois neste quadro
        const budget = this.bakeBudget();
        const t0 = performance.now();
        const built = this.staticChunks.pump(Math.min(
          this.quality().chunkBudgetMs, budget.remainingMs()));
        if (built > 0) budget.charge(performance.now() - t0);
      }
    }
    const chunks: ChunkSprite[] = [];
    for (const w of wanted) {
      const b = chunkBounds(w.cx, w.cy);
      const canvas = this.staticChunks.get(w.id)
        // mesmo chunk em resolução/LOD anterior serve enquanto o novo
        // não nasce (zoom próximo refina por cima, sem buraco)
        ?? (ssBucket > 0 ? this.staticChunks.peek(`${w.cx},${w.cy}@${lod}.${ssBucket - 1}`) : null)
        ?? this.staticChunks.peek(`${w.cx},${w.cy}@${lod}.0`)
        ?? this.staticChunks.peek(`${w.cx},${w.cy}@${lod === 0 ? 1 : lod - 1}.0`)
        ?? this.staticChunks.peek(`${w.cx},${w.cy}@${lod === 2 ? 0 : 2}.0`);
      if (canvas) {
        chunks.push({
          id: w.id, canvas,
          x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0,
        });
      }
    }
    if (missing > 0) return { backdrop, chunks };
    // Pré-carga do anel ao redor (raio da qualidade), em tempo ocioso:
    // o arrasto encontra o próximo pedaço já pronto, sem engasgar, e o
    // que ficou longe sai do cache LRU sozinho.
    const ringPad = this.quality().ringPad;
    if (ringPad > 0 && this.adaptive.frameEmaMs < 18 && this.idleHandle === null) {
      const ring = this.visibleChunkRange(ringPad);
      const centerCx = (ring.cx0 + ring.cx1) / 2;
      const centerCy = (ring.cy0 + ring.cy1) / 2;
      const jobs: { id: string; dist: number; cx: number; cy: number }[] = [];
      for (let cy = ring.cy0; cy <= ring.cy1; cy++) {
        for (let cx = ring.cx0; cx <= ring.cx1; cx++) {
          const id = `${cx},${cy}@${lod}.${ssBucket}`;
          if (!this.staticChunks.has(id) && this.chunkRevealed(s, cx, cy)) {
            jobs.push({ id, cx, cy, dist: 100000 + Math.hypot(cx - centerCx, cy - centerCy) });
          }
        }
      }
      if (jobs.length > 0) {
        const season = pal;
        const run = () => {
          this.idleHandle = null;
          for (const job of jobs) {
            if (!this.staticChunks.has(job.id)) {
              this.staticChunks.request(job.id, job.dist,
                () => this.buildStaticChunk(s, season, job.cx, job.cy, lod, ssBucket));
            }
          }
          this.staticChunks.pump(3);
        };
        const ric = (window as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        }).requestIdleCallback;
        if (typeof ric === "function") this.idleHandle = ric(run, { timeout: 240 });
        else run();
      }
    }
    return { backdrop, chunks };
  }

  // Decoração fixa sobre o mapa pintado: manchas de solo, arbustos,
  // capim, flores, juncos, dunas, pedras, oásis, lago e os rios em
  // vetor (margem viva por cima da água da grade).
  private drawStaticDecor(s: GameState, pal: Palette, bucket: DecorBucket, bounds: ChunkBounds, lod = 2) {
    const ctx = this.ctx;
    // manchas de solo (miudeza: some no LOD longe)
    for (const pt of lod === 0 ? [] : bucket.patches) {
      const dry = biomeInfoAt(pt.x, pt.y).terrain === "deserto"
        || biomeInfoAt(pt.x, pt.y).id === "savana";
      ctx.fillStyle = dry
        ? (pt.v > 0.5 ? "rgba(214,178,110,0.20)" : "rgba(190,150,92,0.18)")
        : pt.v > 0.66 ? "rgba(255,246,200,0.13)"
        : pt.v > 0.33 ? "rgba(70,110,52,0.16)" : "rgba(120,96,58,0.13)";
      // mancha de solo em blocos: três quadrados desencontrados
      ctx.fillRect(pt.x - pt.rx * 0.62, pt.y - pt.ry * 0.55, pt.rx * 1.24, pt.ry * 1.1);
      ctx.fillRect(pt.x - pt.rx * 0.4, pt.y - pt.ry * 0.85, pt.rx * 0.8, pt.ry * 0.6);
      ctx.fillRect(pt.x - pt.rx * 0.3, pt.y + pt.ry * 0.3, pt.rx * 0.72, pt.ry * 0.55);
    }
    // terra batida ao redor da Casa Central: lugar pisado, vivo
    if (boundsHit(bounds, capX() - 190, capY() - 180, capX() + 190, capY() + 190)) {
      const worn = ctx.createRadialGradient(capX(), capY() + 18, 30, capX(), capY() + 18, 178);
      worn.addColorStop(0, "rgba(196,164,110,0.5)");
      worn.addColorStop(0.62, "rgba(196,164,110,0.26)");
      worn.addColorStop(1, "rgba(196,164,110,0)");
      ctx.fillStyle = worn;
      this.ell(capX(), capY() + 18, 182, 158);
      ctx.fill();
      const sr = mulberry(777);
      for (let i = 0; i < 26; i++) {
        const ang = sr() * Math.PI * 2, rad = 62 + sr() * 104;
        const sx = capX() + Math.cos(ang) * rad, sy = capY() + 16 + Math.sin(ang) * rad * 0.86;
        if (isWaterAt(sx, sy)) continue;
        ctx.fillStyle = sr() < 0.5 ? "rgba(168,152,124,0.75)" : "rgba(214,196,158,0.8)";
        this.ell(sx, sy, 3 + sr() * 4.6, 2 + sr() * 2.6, sr() * 3);
        ctx.fill();
      }
    }
    // DENSIDADE DE CHÃO (melhoria mantida): grade determinística do
    // mundo (não do chunk) de tufos de capim, flores e pedrinhas —
    // só no bake, some no LOD longe, nunca na água/capital pisada
    if (lod > 0) {
      const cell = lod === 2 ? 15 : 21;
      const gx0 = Math.floor(bounds.x0 / cell), gx1 = Math.floor(bounds.x1 / cell);
      const gy0 = Math.floor(bounds.y0 / cell), gy1 = Math.floor(bounds.y1 / cell);
      ctx.lineCap = "round";
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
        const v = paperHash(gx * cell, gy * cell, 101);
        if (v > 0.62) continue;
        const x = gx * cell + paperHash(gx, gy, 103) * cell;
        const y = gy * cell + paperHash(gy, gx, 107) * cell;
        if (isWaterAt(x, y) || inCapital(x, y, -18)) continue;
        const biome = biomeInfoAt(x, y).id;
        if (biome === "montanha" || biome === "picos-gelados") {
          if (v < 0.3) { // pedrinha quadrada
            ctx.fillStyle = v < 0.15 ? "#948b7c" : "#a39a8a";
            ctx.fillRect(x - 2.4, y - 1.8, 4.8 + v * 5, 3.6 + v * 3);
          }
          continue;
        }
        const dry = biome === "deserto" || biome === "savana" || biome === "praia";
        if (dry) {
          if (v < 0.34) {
            ctx.strokeStyle = "rgba(154,116,62,0.75)";
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(x, y); ctx.lineTo(x - 2.6, y - 5 - v * 8);
            ctx.moveTo(x + 2, y); ctx.lineTo(x + 3.4, y - 6 - v * 8);
            ctx.stroke();
          }
          continue;
        }
        // tufo de capim nas cores da estação
        const hh = 5 + v * 7;
        ctx.strokeStyle = s.season === 3 ? "rgba(120,140,110,0.8)"
          : v < 0.2 ? "rgba(79,127,62,0.9)" : "rgba(106,140,70,0.85)";
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(x, y); ctx.quadraticCurveTo(x - 2, y - hh * 0.6, x - 3.6, y - hh);
        ctx.moveTo(x + 1.6, y); ctx.quadraticCurveTo(x + 1.8, y - hh * 0.7, x + 1.2, y - hh * 1.12);
        ctx.moveTo(x + 3.2, y); ctx.quadraticCurveTo(x + 4.6, y - hh * 0.6, x + 6, y - hh * 0.9);
        ctx.stroke();
        if (s.season === 0 && v > 0.46) { // florzinha quadrada
          ctx.fillStyle = ["#e8a8bf", "#f2ead8", "#e8c85a", "#c9a8e8"][Math.floor(v * 23) % 4]!;
          ctx.fillRect(x - 0.4, y - hh - 3, 4, 4);
        } else if (v > 0.54) { // pedrinha no capim
          ctx.fillStyle = "#a39a8a";
          ctx.fillRect(x + 4, y - 1, 4.4, 3);
        }
      }
    }
    // arbustos de blocos: cubo principal, cubo menor e topo claro,
    // com frutinhas quadradas na estação
    for (const b of bucket.bushes) {
      const col = b.v > 0.5 ? pal.tree2 : pal.tree;
      this.box(b.x - b.r, b.y - b.r * 0.72, b.r * 2, b.r * 1.5, col, b.r * 0.34);
      this.box(b.x - b.r * 0.55, b.y - b.r * 1.28, b.r * 1.1, b.r * 0.8,
        mixColor(col, "#e8f2b0", 0.18), b.r * 0.3);
      if (b.v > 0.45) {
        ctx.fillStyle = s.season === 0 ? "#e8a8bf" : "#d94f3d";
        for (let i = 0; i < 5; i++) {
          const a = paperHash(b.x, i * 13.7, 43) * Math.PI * 2;
          ctx.fillRect(b.x + Math.cos(a) * b.r * 0.62 - 1.7,
            b.y - b.r * 0.5 + Math.sin(a) * b.r * 0.45 - 1.7, 3.4, 3.4);
        }
      }
    }
    // tufos de capim e flores
    ctx.lineCap = "round";
    for (const t of lod === 0 ? [] : bucket.tufts) {
      const dry = biomeInfoAt(t.x, t.y).id === "savana";
      ctx.strokeStyle = dry ? "rgba(168,138,74,0.5)" : "rgba(106,140,70,0.45)";
      ctx.lineWidth = 1.5;
      const h = 4.5 + t.v * 4;
      ctx.beginPath();
      ctx.moveTo(t.x, t.y); ctx.lineTo(t.x - 2.4, t.y - h);
      ctx.moveTo(t.x + 2, t.y); ctx.lineTo(t.x + 2.6, t.y - h * 1.15);
      ctx.stroke();
    }
    if (s.season === 0 && lod > 0) {
      const cols = ["#e8a8bf", "#f2ead8", "#e8c85a", "#c9a8e8"];
      for (const f of bucket.flowers) {
        ctx.fillStyle = cols[Math.floor(f.v * 4)] ?? "#e8a8bf";
        ctx.fillRect(f.x - 1.9, f.y - 1.9, 3.8, 3.8);
      }
    }
    // juncos das margens
    for (const r of lod === 0 ? [] : bucket.reeds) {
      ctx.strokeStyle = "rgba(84,128,74,0.8)";
      ctx.lineWidth = 2;
      const h = 11 + r.v * 9;
      ctx.beginPath();
      ctx.moveTo(r.x, r.y); ctx.quadraticCurveTo(r.x - 2, r.y - h * 0.6, r.x - 3.4, r.y - h);
      ctx.moveTo(r.x + 3, r.y); ctx.quadraticCurveTo(r.x + 4, r.y - h * 0.6, r.x + 5.4, r.y - h * 1.08);
      ctx.stroke();
      if (r.v > 0.6) {
        ctx.fillStyle = "#8a6a45";
        this.ell(r.x - 3.4, r.y - h - 2, 2, 4.4);
        ctx.fill();
      }
    }
    // dunas e rachaduras do deserto
    ctx.strokeStyle = "rgba(176,138,80,0.5)";
    ctx.lineWidth = 2;
    for (const d of lod === 0 ? [] : bucket.dunes) {
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.w, Math.PI * 1.08, Math.PI * 1.72);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(150,108,62,0.45)";
    ctx.lineWidth = 1.3;
    for (const c of lod === 0 ? [] : bucket.cracks) {
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(c.x + Math.cos(c.a) * c.l, c.y + Math.sin(c.a) * c.l);
      ctx.lineTo(c.x + Math.cos(c.a + 0.8) * c.l * 0.55, c.y + Math.sin(c.a + 0.8) * c.l * 0.55);
      ctx.stroke();
    }
    // pedras da encosta: pedra-bloco com topo claro
    for (const r of bucket.rocks) {
      this.box(r.x - r.r, r.y - r.r * 0.62, r.r * 2, r.r * 1.24,
        r.v > 0.5 ? "#a39a8a" : "#948b7c", r.r * 0.4);
    }
    // vitórias-régias do Lago Espelho
    for (const [lx, ly, lr] of [[-0.45, -0.28, 9], [0.28, 0.18, 11], [0.58, -0.36, 7.4], [-0.12, 0.42, 8], [-0.68, 0.24, 6.4]] as [number, number, number][]) {
      const px = LAKE.x + lx * LAKE.rx, py = LAKE.y + ly * LAKE.ry;
      if (!boundsHit(bounds, px - lr, py - lr, px + lr, py + lr) || !isWaterAt(px, py)) continue;
      ctx.fillStyle = "#4c9436";
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.arc(px, py, lr, 0.5, Math.PI * 2 - 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "rgba(255,248,214,0.35)";
      this.ell(px - lr * 0.3, py - lr * 0.34, lr * 0.42, lr * 0.24, -0.5);
      ctx.fill();
      ctx.fillStyle = "#e8a8bf";
      ctx.fillRect(px + lr * 0.3 - 1.8, py - lr * 0.2 - 1.8, 3.6, 3.6);
    }
    // oásis: palmeiras ao redor da água teimosa
    for (const [ox, oy, ph] of [[-42, -28, 44], [44, -26, 50], [-26, 30, 38], [36, 32, 42]] as [number, number, number][]) {
      const px = WORLD.oasis.x + ox, py = WORLD.oasis.y + oy;
      if (!boundsHit(bounds, px - 34, py - ph - 18, px + 42, py + 8) || isWaterAt(px, py)) continue;
      ctx.strokeStyle = "#8a6a45";
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + 5, py - ph * 0.6, px + 11, py - ph);
      ctx.stroke();
      ctx.strokeStyle = "#4e8f3e";
      ctx.lineWidth = 3;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + 0.4;
        ctx.beginPath();
        ctx.moveTo(px + 11, py - ph);
        ctx.quadraticCurveTo(
          px + 11 + Math.cos(ang) * 17, py - ph + Math.sin(ang) * 8 - 6,
          px + 11 + Math.cos(ang) * 26, py - ph + Math.sin(ang) * 13 + 4,
        );
        ctx.stroke();
      }
      ctx.fillStyle = "#d98a3a";
      this.circ(px + 8, py - ph + 5, 3.2); ctx.fill();
      this.circ(px + 14, py - ph + 6, 3.2); ctx.fill();
    }
    // sol moribundo no canto do mapa
    const sunX = 1332, sunY = 54;
    if (boundsHit(bounds, sunX - 90, sunY - 90, sunX + 90, sunY + 90)) {
    const heat = 0.5 + s.crisis / 170;
    const sg = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, 86);
    sg.addColorStop(0, `rgba(255,196,92,${heat.toFixed(3)})`);
    sg.addColorStop(0.4, `rgba(242,138,56,${(heat * 0.5).toFixed(3)})`);
    sg.addColorStop(1, "rgba(242,138,56,0)");
    ctx.fillStyle = sg;
    this.circ(sunX, sunY, 86);
    ctx.fill();
    ctx.fillStyle = "#eda83e";
    this.circ(sunX, sunY, 22);
    ctx.fill();
    ctx.strokeStyle = "rgba(170,96,36,0.55)";
    ctx.lineWidth = 2;
    this.circ(sunX, sunY, 22);
    ctx.stroke();
    }
    // rios em vetor: só os trechos que cruzam este chunk
    for (const river of RIVERS) {
      if (river.length >= 2) {
        this.drawRiver(river, 1, bounds, this.riverVisualFor(s));
      }
    }
    // cachoeirinha na nascente de cada rio principal
    for (const river of RIVERS.slice(0, 2)) {
      const src = river[0];
      if (!src) continue;
      const [wx, wy] = src;
      if (!boundsHit(bounds, wx - 30, wy - 24, wx + 30, wy + 30)) continue;
      ctx.fillStyle = "#8f8674";
      this.ell(wx - 13, wy + 2, 13, 8, 0.4); ctx.fill();
      this.ell(wx + 13, wy + 2, 12, 7.4, -0.4); ctx.fill();
      const fall = ctx.createLinearGradient(0, wy - 12, 0, wy + 16);
      fall.addColorStop(0, "rgba(220,245,248,0.95)");
      fall.addColorStop(1, "rgba(140,205,220,0.55)");
      ctx.fillStyle = fall;
      this.rr(wx - 6, wy - 12, 12, 27, 5);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      for (let i = 0; i < 6; i++) {
        this.ell(wx - 9 + i * 3.6, wy + 16 + (i % 2) * 2.4, 3.6, 1.7);
        ctx.fill();
      }
    }
  }

  private drawWaterMotion() {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 80, vx1 = view.x - WORLD_OX + view.w + 80;
    const vy0 = view.y - WORLD_OY - 80, vy1 = view.y - WORLD_OY + view.h + 80;
    const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    // correnteza em três faixas: centro rápido, margens lentas —
    // velocidade, espuma e largura seguem o nível do rio (fase 2);
    // cheia pinta a margem alagada ANTES das pontes (frame desenha
    // pontes depois), então o tabuleiro nunca fica sob a água
    const rv = this.riverVis;
    for (const river of RIVERS) {
      if (river.length < 2) continue;
      if (!river.some(([x, y]) => inView(x, y))) continue;
      if (rv.flood > 0.04 && !rv.frozen) {
        this.taperedStroke(river, (36 + rv.flood * 20),
          `rgba(121,194,207,${(0.16 + rv.flood * 0.18).toFixed(3)})`,
          0, this.viewBounds(90), "margem", false);
      }
      if (rv.frozen) {
        // gelo fino com brilho: correnteza quase para
        this.taperedStroke(river, 17, "rgba(232,244,244,0.5)",
          0, this.viewBounds(90), "agua", false);
      }
      // Correnteza contínua rio abaixo (adendo do Richard): marcas
      // de tinta cuja posição ao longo do rio é função contínua do
      // tempo — s = (i·espaçamento + tempo·velocidade) mod L, com
      // envelope de alpha zero nas pontas. Sem salto, sem costura
      // entre chunks (a fase é do rio inteiro, não do chunk), sem
      // linha piscando e sem rebake: camada leve sobre a água
      // assada. Cheia acelera/alarga, gelo quase para, LOD longe
      // simplifica (1 faixa, espaçamento maior).
      const lod = this.entityLod;
      const lanes = lod === 0 ? [0] : lod === 1 ? [-4.8, 4.2] : [-6.2, 0, 5.6];
      const spacing = lod === 0 ? 74 : lod === 1 ? 56 : 44;
      const speed = 27 * rv.speedK * (rv.frozen ? 0.07 : 1)
        * (0.75 + rv.foam * 0.55);
      const pts = this.samplePath(river, 14);
      let total = 0;
      for (let i = 0; i + 1 < river.length; i++) {
        total += Math.hypot(river[i + 1]![0] - river[i]![0],
          river[i + 1]![1] - river[i]![1]);
      }
      if (total > 40 && pts.length > 1) {
        const count = currentMarkCount(spacing, total);
        ctx.lineCap = "round";
        lanes.forEach((lane, laneIdx) => {
          // marcas em ordem crescente de s: ponteiro anda uma vez
          // pela polilinha amostrada (sem busca por marca)
          const marks = Array.from({ length: count }, (_, i) =>
            currentMark(i + laneIdx * 0.37, spacing, total, this.time, speed))
            .sort((a, b) => a.s - b.s);
          let pi = 0;
          for (const mark of marks) {
            const frac = mark.s / total;
            while (pi + 1 < pts.length && (pts[pi + 1]?.t ?? 1) < frac) pi++;
            const a = pts[pi]!, b = pts[Math.min(pi + 1, pts.length - 1)]!;
            const span = Math.max(1e-6, b.t - a.t);
            const f = Math.max(0, Math.min(1, (frac - a.t) / span));
            const x = a.x + (b.x - a.x) * f + a.nx * lane;
            const y = a.y + (b.y - a.y) * f + a.ny * lane;
            if (!inView(x, y)) continue;
            const alpha = mark.alpha * (rv.frozen ? 0.35 : 0.75 + rv.foam * 0.25);
            if (alpha < 0.02) continue;
            const tx = a.ny, ty = -a.nx; // tangente rio abaixo
            const len = (laneIdx === 1 || lanes.length === 1 ? 8.6 : 6.8)
              * (0.85 + rv.foam * 0.4);
            // traço de espuma clara rio abaixo, como as faixas
            // tracejadas do original — mas em fase contínua
            ctx.strokeStyle = `rgba(220,242,246,${(alpha * 0.85).toFixed(3)})`;
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.moveTo(x - tx * len * 0.7 - a.nx * 1.6, y - ty * len * 0.7 - a.ny * 1.6);
            ctx.quadraticCurveTo(x - a.nx * 0.4, y - a.ny * 0.4,
              x + tx * len * 0.7 - a.nx * 1.6, y + ty * len * 0.7 - a.ny * 1.6);
            ctx.stroke();
          }
        });
      }
      // gelo: veios claros parados sobre a água (a correnteza acima
      // já quase parou); cheia: espuma extra nas margens
      if (rv.frozen) {
        ctx.strokeStyle = "rgba(255,255,255,0.5)";
        ctx.lineWidth = 1.3;
        const icePts = this.samplePath(river, 52);
        ctx.beginPath();
        icePts.forEach((pt, i) => {
          const ox = ((i * 29) % 13) - 6;
          ctx.moveTo(pt.x + pt.nx * ox - 7, pt.y + pt.ny * ox - 2);
          ctx.lineTo(pt.x + pt.nx * ox + 3, pt.y + pt.ny * ox + 1);
          ctx.lineTo(pt.x + pt.nx * ox + 9, pt.y + pt.ny * ox - 3);
        });
        ctx.stroke();
      }
    }
    if (this.scale < 0.38) return; // longe: só a correnteza, sem miudeza
    // peixe pulando nos pontos de pesca
    for (const [jx, jy, ph] of FISHING_SPOTS.slice(0, 3).map((sp, i) => [sp.x, sp.y, i * 2.6] as [number, number, number])) {
      if (!inView(jx, jy)) continue;
      const cyc = (this.time * 0.14 + ph) % 1;
      if (cyc < 0.09) {
        const k = cyc / 0.09;
        const envF = cycleEnvelope(k);
        const fx = jx + (k - 0.5) * 26, fy = jy - Math.sin(k * Math.PI) * 17;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate((k - 0.5) * 1.7);
        ctx.scale(0.55 + envF * 0.45, 0.55 + envF * 0.45);
        ctx.globalAlpha = 0.25 + envF * 0.75;
        ctx.fillStyle = "#7fb8c8";
        this.ell(0, 0, 7.4, 3.4);
        ctx.fill();
        this.poly([[-7, 0], [-12, -4.4], [-12, 4.4]]);
        ctx.fill();
        ctx.fillStyle = "#2c4a56";
        this.circ(4.4, -0.8, 1.1);
        ctx.fill();
        ctx.restore();
        ctx.strokeStyle = `rgba(255,255,255,${(0.75 * envF).toFixed(3)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.ellipse(jx, jy + 2, 4 + k * 13, 2 + k * 4.4, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // ondinhas e patinhos do Lago Espelho
    if (inView(LAKE.x, LAKE.y)) {
      ctx.strokeStyle = "rgba(64,128,138,0.55)";
      ctx.lineWidth = 1.8;
      for (let i = 0; i < 5; i++) {
        const rr = ((this.time * 9 + i * 11) % 44) + 6;
        ctx.globalAlpha = Math.max(0, 0.65 - rr / 70);
        ctx.beginPath();
        ctx.ellipse(LAKE.x - 12, LAKE.y + 4, rr, rr * 0.55, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      const duckAng = this.time * 0.07;
      for (let i = 0; i < 4; i++) {
        const a = duckAng - i * 0.16;
        const dx = LAKE.x + Math.cos(a) * LAKE.rx * 0.5, dy = LAKE.y + 6 + Math.sin(a) * LAKE.ry * 0.42;
        const dir = Math.cos(a + Math.PI / 2) > 0 ? 1 : -1;
        const sc = WORLD_SCALE.pato.scale * (i === 0 ? 1 : 0.55);
        const dip = i === 0 ? Math.max(0, Math.sin(this.time * 0.7)) ** 6 : 0;
        ctx.save();
        ctx.translate(dx, dy + Math.sin(this.time * 2.6 + i * 2) * 0.9);
        ctx.scale(dir * sc, sc);
        // esteira em V respirando (envelope, sem linha piscando)
        for (let k = 0; k < 2; k++) {
          const ph = (this.time * 0.5 + i * 0.23 + k * 0.5) % 1;
          ctx.strokeStyle = `rgba(255,255,255,${(0.42 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(-8 - ph * 7, 3 + ph * 2.6);
          ctx.lineTo(-15 - ph * 9, 5.6 + ph * 3.4);
          ctx.moveTo(-8 - ph * 7, 4.2 + ph * 1.4);
          ctx.lineTo(-14.4 - ph * 9, 1.2 - ph * 1.6);
          ctx.stroke();
        }
        if (i === 0) {
          // pato-real: cabeça verde, colar branco, peito castanho
          washBlob(ctx, [[-7.4, -1.6], [-11.8, -5.6], [-6, -4.8]], "#6e6a62", 1, 1.1);
          washEllipse(ctx, 0, 0, 8.2, 5.1, "#b8b2a4", -0.06, 2, 1.3);
          washEllipse(ctx, 4.6, 0.6, 3.9, 3.9, "#7a4a34", 0, 3, 1);
          washEllipse(ctx, -1.6, -1.2, 5, 2.9, "#8f8a7e", -0.24, 4, 1.1);
          ctx.fillStyle = "#4d7d9a"; // espelho azul da asa
          this.ell(-3.4, -1.8, 2.6, 1.5, -0.24);
          ctx.fill();
          const hx3 = 6.8 + dip * 2.2, hy3 = -4.9 + dip * 4.6;
          capsule(ctx, 4.8, -2.2, hx3 - 1.2, hy3 + 2, 4.4, "#2e6b4f", false);
          washEllipse(ctx, hx3, hy3, 3.9, 3.7, "#2e6b4f", 0, 5, 1.3);
          ctx.strokeStyle = "#f6efdc";
          ctx.lineWidth = 1.7;
          ctx.beginPath();
          ctx.arc(hx3 - 2.2, hy3 + 2.6, 2.9, Math.PI * 0.5, Math.PI * 1.45);
          ctx.stroke();
          washEllipse(ctx, hx3 + 4.3, hy3 + 0.5, 3, 1.7, "#e0a83a", 0.08, 6, 1.1);
          ctx.fillStyle = "#2c2118";
          this.circ(hx3 + 1.1, hy3 - 1.1, 0.95);
          ctx.fill();
        } else {
          washBlob(ctx, [[-7.4, -1.6], [-11.4, -5.2], [-6.2, -4.6]], "#e8c85e", i, 1.1);
          washEllipse(ctx, 0, 0, 8, 5, "#f2d878", -0.06, i + 2, 1.2);
          washEllipse(ctx, -1.2, -0.8, 4.8, 2.9, "#e8c85e", -0.25, i + 4, 1);
          washEllipse(ctx, 6.4, -4.6, 3.8, 3.6, "#f2d878", 0, i + 6, 1.2);
          washEllipse(ctx, 10.3, -4.1, 2.7, 1.6, "#e8913a", 0.08, i, 1);
          ctx.fillStyle = "#3a2a1c";
          this.circ(7.2, -5.4, 0.9);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    // espuma respirando na costa da seed (argola de tinta clara)
    ctx.strokeStyle = "rgba(244,251,246,0.65)";
    ctx.lineWidth = 2;
    const seenFoam = new Set<object>();
    for (const bucket of this.visibleBuckets(40)) for (const f of bucket.foam) {
      if (seenFoam.has(f)) continue;
      seenFoam.add(f);
      if (!inView(f.x, f.y)) continue;
      const wob = Math.sin(this.time * 1.5 + f.v * 17) * 2.4;
      ctx.beginPath();
      ctx.arc(f.x, f.y + wob, 9 + f.v * 6, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }
  }

  // ------------------------------------------------------------ campos
  private drawFields(s: GameState, pal: Palette, selected: string | null) {
    const ctx = this.ctx;
    const view = this.viewBounds(70);
    for (const f of s.fields) {
      if (!boundsHit(view, f.x, f.y, f.x + f.w, f.y + f.h)) continue;
      const crop = cropById(f.cropId);
      const active = f.stage !== "vazio" && f.stage !== "pousio";
      // sombra e solo — com halo de terra mexida desvanecendo na grama,
      // para o campo nascer do terreno em vez de colar por cima dele
      this.shadow(f.x + f.w / 2, f.y + f.h + 3, f.w / 2, 7, 0.16);
      const halo = ctx.createRadialGradient(
        f.x + f.w / 2, f.y + f.h / 2, Math.min(f.w, f.h) * 0.32,
        f.x + f.w / 2, f.y + f.h / 2, Math.max(f.w, f.h) * 0.72,
      );
      halo.addColorStop(0, "rgba(150,116,72,0.34)");
      halo.addColorStop(0.78, "rgba(150,116,72,0.16)");
      halo.addColorStop(1, "rgba(150,116,72,0)");
      ctx.fillStyle = halo;
      this.ell(f.x + f.w / 2, f.y + f.h / 2, f.w * 0.72, f.h * 0.78);
      ctx.fill();
      const soil = f.stage === "vazio"
        ? mixColor("#c2a26e", pal.meadow2, 0.24)
        : f.stage === "pousio"
          ? mixColor("#bfae7c", pal.meadow, 0.5)
          : mixColor("#7d5a36", pal.soil, 0.35 + f.soil * 0.45);
      ctx.fillStyle = soil;
      this.rr(f.x, f.y, f.w, f.h, 9);
      ctx.fill();
      ctx.save();
      this.rr(f.x, f.y, f.w, f.h, 9);
      ctx.clip();
      if (active || f.stage === "pousio") {
        // sulcos a cada ~17 passos: campo maior tem mais fileiras, não fileiras maiores
        const rows = Math.max(3, Math.round(f.h / 17));
        for (let i = 0; i < rows; i++) {
          const y = f.y + 11 + i * ((f.h - 22) / Math.max(1, rows - 1));
          ctx.strokeStyle = "rgba(70,48,28,0.34)";
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(f.x + 4, y + 3);
          ctx.quadraticCurveTo(f.x + f.w / 2, y + 6, f.x + f.w - 4, y + 3);
          ctx.stroke();
          ctx.strokeStyle = "rgba(255,240,205,0.16)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(f.x + 4, y - 2);
          ctx.quadraticCurveTo(f.x + f.w / 2, y + 1, f.x + f.w - 4, y - 2);
          ctx.stroke();
        }
      }
      if (f.stage === "plantando") {
        ctx.fillStyle = "rgba(70,48,28,0.28)";
        ctx.fillRect(f.x, f.y, f.w * f.progress, f.h);
      }
      if (crop && active) this.drawCrop(f, crop.id, crop.colorYoung, crop.colorRipe);
      if (f.stage === "pousio" || f.stage === "vazio") {
        const seedR = mulberry(f.x * 7 + f.y * 13);
        const tuftCount = Math.min(80, Math.round((f.w * f.h) / 700));
        for (let i = 0; i < tuftCount; i++) {
          const x = f.x + 8 + seedR() * (f.w - 16), y = f.y + 8 + seedR() * (f.h - 16);
          ctx.strokeStyle = f.stage === "pousio" ? "rgba(96,140,66,0.75)" : "rgba(120,150,80,0.55)";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(x, y); ctx.lineTo(x - 2.6, y - 6);
          ctx.moveTo(x + 2.4, y); ctx.lineTo(x + 3.4, y - 7);
          ctx.stroke();
          if (f.stage === "pousio" && seedR() > 0.72) {
            ctx.fillStyle = "#e8a8bf";
            this.circ(x, y - 7, 2.1);
            ctx.fill();
          }
        }
      }
      if (f.health < 0.62 && active) {
        ctx.fillStyle = `rgba(160,110,50,${((0.62 - f.health) * 0.5).toFixed(3)})`;
        ctx.fillRect(f.x, f.y, f.w, f.h);
      }
      // solo do campo conta o clima: rachadura na seca (dryDays alto /
      // umidade baixa), poça com brilho na chuva. Determinístico por
      // campo, teto por área e some no LOD longe do overlay.
      {
        const dry = drynessOf(s.dryDays, f.moisture ?? null);
        const wetField = this.weatherVis === "chuva"
          || (f.moisture ?? 0) > 0.82;
        const lod = this.lodTier();
        if (lod > 0 && (dry >= 0.2 || wetField)) {
          const r = mulberry(Math.floor(f.x * 13 + f.y * 29));
          const n = Math.min(lod === 1 ? 7 : 14,
            Math.round((f.w * f.h) / 5200) + 3);
          for (let i = 0; i < n; i++) {
            const x = f.x + 12 + r() * Math.max(8, f.w - 24);
            const y = f.y + 10 + r() * Math.max(8, f.h - 20);
            if (wetField && r() < 0.75) {
              const rx = 8 + r() * 13;
              ctx.fillStyle = "rgba(99,179,184,0.42)";
              this.ell(x, y, rx, rx * 0.34);
              ctx.fill();
              ctx.fillStyle = "rgba(220,240,250,0.5)";
              this.ell(x - rx * 0.3, y - rx * 0.1, rx * 0.4, rx * 0.14);
              ctx.fill();
            } else if (dry >= 0.2 && r() < dry + 0.25) {
              ctx.strokeStyle = "rgba(74,50,30,0.75)";
              ctx.lineWidth = 1.8;
              ctx.lineCap = "round";
              let px = x, py = y, ang = r() * Math.PI * 2;
              ctx.beginPath();
              ctx.moveTo(px, py);
              for (let seg = 0; seg < 4; seg++) {
                ang += (r() - 0.5) * 1.2;
                px += Math.cos(ang) * (7 + r() * 8);
                py += Math.sin(ang) * (3.4 + r() * 4);
                ctx.lineTo(px, py);
              }
              ctx.stroke();
            }
          }
          if (dry >= 0.35) {
            ctx.fillStyle = `rgba(216,186,132,${(dry * 0.22).toFixed(3)})`;
            ctx.fillRect(f.x, f.y, f.w, f.h);
          }
        }
      }
      // canais de irrigação correndo entre as fileiras
      if (f.irrigated && f.stage === "crescendo") {
        ctx.strokeStyle = "rgba(90,170,195,0.8)";
        ctx.lineWidth = 2.6;
        ctx.setLineDash([8, 7]);
        ctx.lineDashOffset = -this.time * 34;
        const channels = Math.max(2, Math.round(f.h / 34));
        for (let i = 0; i < channels; i++) {
          const y = f.y + 18 + i * ((f.h - 30) / Math.max(1, channels - 1));
          ctx.beginPath();
          ctx.moveTo(f.x + 5, y);
          ctx.lineTo(f.x + f.w - 5, y);
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.restore();
      // cerca de madeira ao redor
      ctx.strokeStyle = "rgba(94,66,38,0.8)";
      ctx.lineWidth = 2.4;
      this.rr(f.x, f.y, f.w, f.h, 9);
      ctx.stroke();
      ctx.fillStyle = "#7d5a36";
      const postsX = Math.floor(f.w / 21), postsY = Math.floor(f.h / 21);
      for (let i = 0; i <= postsX; i++) {
        const x = f.x + (f.w / postsX) * i;
        this.circ(x, f.y, 2.7); ctx.fill();
        this.circ(x, f.y + f.h, 2.7); ctx.fill();
      }
      for (let i = 1; i < postsY; i++) {
        const y = f.y + (f.h / postsY) * i;
        this.circ(f.x, y, 2.7); ctx.fill();
        this.circ(f.x + f.w, y, 2.7); ctx.fill();
      }
      // franja de capim na borda: a grama invade a cerca aos poucos
      {
        const seedF = mulberry(Math.floor(f.x * 11 + f.y * 3));
        ctx.strokeStyle = "rgba(96,140,66,0.75)";
        ctx.lineWidth = 1.9;
        ctx.lineCap = "round";
        const fringe = Math.min(48, Math.round((f.w + f.h) / 14));
        for (let i = 0; i < fringe; i++) {
          const side = Math.floor(seedF() * 4);
          const u = seedF();
          const fx = side === 0 ? f.x + u * f.w : side === 1 ? f.x + u * f.w : side === 2 ? f.x - 3 + seedF() * 6 : f.x + f.w - 3 + seedF() * 6;
          const fy = side === 0 ? f.y - 3 + seedF() * 6 : side === 1 ? f.y + f.h - 3 + seedF() * 6 : f.y + u * f.h;
          const fh = 5 + seedF() * 5;
          ctx.beginPath();
          ctx.moveTo(fx, fy);
          ctx.lineTo(fx - 2.2, fy - fh);
          ctx.moveTo(fx + 2.4, fy);
          ctx.lineTo(fx + 3.4, fy - fh * 1.12);
          ctx.stroke();
        }
      }
      // placa do campo
      const label = crop && active ? `${f.name} · ${crop.name}` : f.name;
      const lk = this.labelScale();
      if (!this.hideLabels) {
      ctx.font = `600 ${(11.5 * lk).toFixed(1)}px Alegreya, Georgia, serif`;
      const tw = ctx.measureText(label).width + 16 * lk;
      const pillY = Math.min(f.y + f.h - 9 * lk, 846);
      ctx.fillStyle = "rgba(46,34,22,0.88)";
      this.rr(f.x + f.w / 2 - tw / 2, pillY, tw, 18 * lk, 9 * lk);
      ctx.fill();
      ctx.strokeStyle = "rgba(217,164,65,0.55)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#f2e4bc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, f.x + f.w / 2, pillY + 9.5 * lk);
      }
      // barra de progresso
      if (f.stage === "crescendo" || f.stage === "plantando" || f.stage === "colhendo") {
        const p = clamp(f.stage === "crescendo" ? f.growth : f.progress, 0, 1);
        ctx.fillStyle = "rgba(46,34,22,0.72)";
        this.rr(f.x + 10, f.y + 6, f.w - 20, 7, 3.5);
        ctx.fill();
        ctx.fillStyle = f.stage === "colhendo" ? "#d9a441" : f.stage === "plantando" ? "#c9a86a" : "#7ab84a";
        if (p > 0.02) {
          this.rr(f.x + 10, f.y + 6, (f.w - 20) * p, 7, 3.5);
          ctx.fill();
        }
      }
      if (f.stage === "pronto") {
        const bob = Math.sin(this.time * 3.4) * 3;
        const bx = f.x + f.w - 16, by = f.y + 16 + bob;
        this.shadow(bx, f.y + 28, 9, 3, 0.25);
        ctx.fillStyle = "#d9a441";
        this.circ(bx, by, 11);
        ctx.fill();
        ctx.strokeStyle = "#8a5f14";
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.fillStyle = "#fff6dc";
        ctx.font = "900 14px Alegreya, Georgia, serif";
        ctx.fillText("!", bx, by + 1);
      }
      if (f.level > 0) {
        // estrelas de melhoria do terreno
        for (let i = 0; i < f.level; i++) {
          const sx = f.x + 14 + i * 15, sy = f.y + f.h - 14;
          ctx.fillStyle = "#e8b84a";
          ctx.strokeStyle = "#8a5f14";
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          for (let k = 0; k < 10; k++) {
            const ang = -Math.PI / 2 + (k * Math.PI) / 5;
            const rad = k % 2 === 0 ? 6.4 : 2.8;
            const px = sx + Math.cos(ang) * rad, py = sy + Math.sin(ang) * rad;
            if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
      if (selected === f.id) {
        ctx.strokeStyle = "#e8b84a";
        ctx.lineWidth = 3.4;
        ctx.setLineDash([10, 7]);
        ctx.lineDashOffset = -this.time * 36;
        this.rr(f.x - 5, f.y - 5, f.w + 10, f.h + 10, 12);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  private drawCrop(
    f: GameState["fields"][number], cropId: string,
    youngRaw: string, ripeRaw: string,
  ) {
    // cores originais da cultura (tabela local vence data.ts)
    const origCrop = ORIGINAL_CROP[cropId];
    const young = origCrop?.young ?? youngRaw;
    const ripe = origCrop?.ripe ?? ripeRaw;
    const ctx = this.ctx;
    // densidade fixa por área: plantar maior mostra mais plantas, do mesmo tamanho
    const cols = clamp(Math.round(f.w / 17), 5, 26);
    const rows = clamp(Math.round(f.h / 19), 3, 16);
    const sway = Math.sin(this.time * 1.8 + f.x * 0.02) * 1.8;
    const g = f.stage === "pronto" || f.stage === "colhendo" ? 1 : f.growth;
    const col = mixColor(young, ripe, clamp((g - 0.6) / 0.4, 0, 1));
    const seedR = mulberry(f.x * 31 + f.y * 17);
    const jitter = Array.from({ length: cols * rows }, () => (seedR() - 0.5) * 7);

    if (cropId === "vinhedo" && f.stage !== "plantando") {
      // fileiras de postes com videiras
      for (let r = 0; r < rows; r++) {
        const y = f.y + 15 + r * ((f.h - 30) / (rows - 1));
        ctx.strokeStyle = "rgba(94,66,38,0.75)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(f.x + 10, y - 7 - g * 8);
        ctx.lineTo(f.x + f.w - 10, y - 7 - g * 8);
        ctx.stroke();
        for (let c = 0; c < cols; c++) {
          const x = f.x + 14 + c * ((f.w - 28) / (cols - 1));
          ctx.strokeStyle = "#6e5233";
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(x, y + 3);
          ctx.lineTo(x, y - 9 - g * 9);
          ctx.stroke();
          ctx.fillStyle = col;
          this.ell(x + sway * 0.5, y - 6 - g * 8, 6.5 + g * 4, 4.4 + g * 2.6, 0.3);
          ctx.fill();
          if (g > 0.78) {
            ctx.fillStyle = ripe;
            this.circ(x - 3, y - 2 - g * 6, 2.6); ctx.fill();
            this.circ(x + 2.4, y - g * 6, 2.6); ctx.fill();
            this.circ(x, y + 2.6 - g * 6, 2.4); ctx.fill();
          }
        }
      }
      return;
    }

    const shape = cropById(cropId)?.shape ?? "grao";
    if ((shape === "arvore" || shape === "flor" || shape === "cana") && f.stage !== "plantando") {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const frac = idx / (rows * cols);
          const x = f.x + 15 + c * ((f.w - 30) / (cols - 1)) + (jitter[idx] ?? 0);
          const y = f.y + 18 + r * ((f.h - 34) / (rows - 1));
          if (f.stage === "colhendo" && frac < f.progress) continue;
          if (shape === "arvore") {
            // tronco e copa em cubos, com frutas quadradinhas
            const trunkH = 5 + g * 9;
            ctx.fillStyle = "#6e4f30";
            ctx.fillRect(x - 1.8 + sway * 0.3, y + 4 - trunkH, 3.6, trunkH);
            const cr = 5 + g * 7.5;
            this.box(x - cr + sway * 0.5, y - trunkH - cr * 1.15, cr * 2, cr * 1.5, col, 3);
            this.box(x - cr * 0.62 + sway * 0.6, y - trunkH - cr * 1.62, cr * 1.24, cr * 0.9,
              mixColor(col, "#e8f2b0", 0.2), 3);
            if (g > 0.72) {
              ctx.fillStyle = ripe;
              for (const [ox, oy] of [[-0.6, -0.5], [0.55, -0.7], [0, -1.05], [-0.25, -0.25]] as [number, number][]) {
                ctx.fillRect(x + ox * cr + sway * 0.5 - 2.4, y - trunkH + oy * cr - 2.4, 4.8, 4.8);
              }
            }
          } else if (shape === "flor") {
            // haste alta com flor/cápsula grande (girassol, algodão)
            const hgt = 5 + g * 15;
            ctx.strokeStyle = mixColor(young, "#4a6a34", 0.3);
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(x, y + 4);
            ctx.quadraticCurveTo(x + sway * g * 0.5, y - hgt * 0.55, x + sway * g, y - hgt);
            ctx.stroke();
            ctx.fillStyle = young;
            this.ell(x - 4.6, y - hgt * 0.45, 4.6 * g + 1.2, 2.1, -0.55);
            ctx.fill();
            this.ell(x + 4.6, y - hgt * 0.62, 4.6 * g + 1.2, 2.1, 0.55);
            ctx.fill();
            if (g > 0.42) {
              const fr = 2.6 + g * 4.6;
              const hx = x + sway * g, hy = y - hgt - fr * 0.5;
              ctx.fillStyle = ripe;
              for (let k = 0; k < 8; k++) {
                const ang = (k / 8) * Math.PI * 2 + this.time * 0.12;
                ctx.fillRect(hx + Math.cos(ang) * fr * 0.78 - fr * 0.3,
                  hy + Math.sin(ang) * fr * 0.78 - fr * 0.3, fr * 0.6, fr * 0.6);
              }
              ctx.fillStyle = cropId === "algodao" ? "#e8dcc0" : "#7a5230";
              ctx.fillRect(hx - fr * 0.5, hy - fr * 0.5, fr, fr);
            }
          } else {
            // cana: talos altos segmentados com folhas longas
            const hgt = 7 + g * 19;
            for (const off of [-3.6, 0, 3.6]) {
              ctx.strokeStyle = col;
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.moveTo(x + off * 0.5, y + 4);
              ctx.quadraticCurveTo(x + off + sway * g * 0.5, y - hgt * 0.55, x + off * 1.3 + sway * g, y - hgt);
              ctx.stroke();
              ctx.strokeStyle = "rgba(90,120,60,0.55)";
              ctx.lineWidth = 1.4;
              for (let seg = 1; seg <= 3; seg++) {
                const sy = y + 4 - (hgt / 4) * seg;
                ctx.beginPath();
                ctx.moveTo(x + off - 2.4, sy);
                ctx.lineTo(x + off + 2.4, sy);
                ctx.stroke();
              }
              ctx.strokeStyle = mixColor(young, "#ffffff", 0.12);
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(x + off * 1.3 + sway * g, y - hgt);
              ctx.quadraticCurveTo(x + off * 1.3 + 7 + sway, y - hgt - 5, x + off * 1.3 + 11 + sway, y - hgt + 2);
              ctx.stroke();
            }
          }
        }
      }
      return;
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const frac = idx / (rows * cols);
        const x = f.x + 15 + c * ((f.w - 30) / (cols - 1)) + (jitter[idx] ?? 0);
        const y = f.y + 16 + r * ((f.h - 32) / (rows - 1));
        if (f.stage === "plantando") {
          if (frac > f.progress) continue;
          ctx.fillStyle = "#5d4028";
          this.ell(x, y, 4.4, 2.8);
          ctx.fill();
          ctx.strokeStyle = "#9ac86a";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x, y - 1); ctx.quadraticCurveTo(x - 3, y - 5, x - 4.6, y - 6.4);
          ctx.moveTo(x, y - 1); ctx.quadraticCurveTo(x + 3, y - 5, x + 4.6, y - 6.4);
          ctx.stroke();
          continue;
        }
        if (f.stage === "colhendo" && frac < f.progress) {
          ctx.strokeStyle = "rgba(205,175,105,0.9)";
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x - 2, y); ctx.lineTo(x - 3, y - 5);
          ctx.moveTo(x + 2, y); ctx.lineTo(x + 3.4, y - 5.6);
          ctx.stroke();
          continue;
        }
        const tall = cropId === "milho" ? 1.45 : cropId === "legumes" ? 0.62 : cropId === "ervas" ? 0.55 : cropId === "pastagem" ? 0.7 : 1;
        const hgt = (3.4 + g * 12.5) * tall;
        if (cropId === "legumes" || cropId === "ervas") {
          // moita em cubos
          ctx.fillStyle = col;
          this.ell(x, y - hgt * 0.45, 5 + g * 5.4, 3.6 + g * 4);
          ctx.fill();
          ctx.fillStyle = mixColor(young, "#ffffff", 0.18);
          this.ell(x - 2, y - hgt * 0.62, 3 + g * 3, 2 + g * 2);
          ctx.fill();
          if (g > 0.7) {
            ctx.fillStyle = cropId === "ervas" ? "#c9a8e8" : "#e08a3a";
            this.circ(x - 3.4, y - hgt * 0.5, 2.2); ctx.fill();
            this.circ(x + 3.2, y - hgt * 0.66, 2.2); ctx.fill();
          }
          continue;
        }
        // três hastes por planta
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.3;
        ctx.lineCap = "round";
        for (const off of [-3.4, 0, 3.4]) {
          ctx.beginPath();
          ctx.moveTo(x + off * 0.4, y);
          ctx.quadraticCurveTo(
            x + off + sway * g * 0.6, y - hgt * 0.6,
            x + off * 1.25 + sway * g, y - hgt,
          );
          ctx.stroke();
        }
        if (g > 0.3 && cropId !== "pastagem") {
          ctx.fillStyle = col;
          this.ell(x - 4.4 + sway * g * 0.5, y - hgt * 0.52, 4.4 * g + 1.4, 2, -0.55);
          ctx.fill();
          this.ell(x + 4.4 + sway * g * 0.5, y - hgt * 0.66, 4.4 * g + 1.4, 2, 0.55);
          ctx.fill();
        }
        if (g > 0.78 && (cropId === "trigo" || cropId === "cevada" || cropId === "milho")) {
          ctx.fillStyle = ripe;
          this.ell(x + sway, y - hgt - 3.4, 3, 5.4, sway * 0.06);
          ctx.fill();
          ctx.strokeStyle = mixColor(ripe, "#8a5f14", 0.35);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x + sway, y - hgt - 8);
          ctx.lineTo(x + sway - 2.6, y - hgt - 12);
          ctx.moveTo(x + sway, y - hgt - 8);
          ctx.lineTo(x + sway + 2.6, y - hgt - 12);
          ctx.stroke();
        }
      }
    }
    if (f.stage === "colhendo") {
      // fardos já colhidos esperando a carroça
      const bales = Math.floor(f.progress * 4);
      for (let i = 0; i < bales; i++) {
        const x = f.x + 24 + i * 30, y = f.y + f.h - 20;
        this.shadow(x, y + 6, 11, 3.4, 0.22);
        ctx.fillStyle = "#e0b84a";
        this.circ(x, y, 9);
        ctx.fill();
        ctx.strokeStyle = "rgba(150,108,36,0.7)";
        ctx.lineWidth = 1.8;
        this.circ(x, y, 5.6);
        ctx.stroke();
        this.circ(x, y, 2.4);
        ctx.stroke();
      }
    }
    if (cropId === "pastagem" && g > 0.3 && f.stage !== "plantando") {
      for (let i = 0; i < 4; i++) {
        const x = f.x + 28 + i * 28 + Math.sin(this.time * 0.22 + i * 2.1) * 10;
        const y = f.y + 28 + (i % 2) * 32 + Math.cos(this.time * 0.17 + i) * 6;
        const graze = Math.sin(this.time * 0.9 + i * 1.8) > 0.25;
        this.shadow(x, y + 7, 11, 3.6, 0.22);
        ctx.fillStyle = "#f4eedd";
        this.ell(x, y, 11, 7.6);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.fillStyle = "#ffffff";
        this.circ(x - 4, y - 3.4, 5); ctx.fill();
        this.circ(x + 3, y - 4.2, 5.4); ctx.fill();
        ctx.fillStyle = "#4a3a2c";
        this.ell(x + 11.5, y + (graze ? 4.6 : -1.6), 4.2, 3.4, graze ? 0.7 : 0);
        ctx.fill();
        ctx.strokeStyle = "#4a3a2c";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x - 6, y + 6); ctx.lineTo(x - 6, y + 10);
        ctx.moveTo(x + 6, y + 6); ctx.lineTo(x + 6, y + 10);
        ctx.stroke();
      }
    }
  }


  // ------------------------------------------ terra que o jogador mexeu
  // Clareiras desmatadas (tocos e terra batida) e bosques reflorestados
  // (mudas em fileira) — só existe onde o jogador arrastou a ferramenta.
  private drawLandRects(s: GameState, pal: Palette) {
    const ctx = this.ctx;
    const view = this.viewBounds(50);
    for (const r of s.clearings ?? []) {
      if (!boundsHit(view, r.x, r.y, r.x + r.w, r.y + r.h)) continue;
      ctx.fillStyle = "rgba(196,168,116,0.5)";
      this.rr(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      ctx.strokeStyle = "rgba(140,110,70,0.45)";
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 7]);
      this.rr(r.x, r.y, r.w, r.h, 12);
      ctx.stroke();
      ctx.setLineDash([]);
      const seedR = mulberry(Math.floor(r.x * 3 + r.y * 7));
      const stumps = Math.min(46, Math.round((r.w * r.h) / 2600));
      for (let i = 0; i < stumps; i++) {
        const x = r.x + 12 + seedR() * (r.w - 24), y = r.y + 12 + seedR() * (r.h - 24);
        ctx.fillStyle = "#a87e52";
        this.ell(x, y, 5.4, 3.6);
        ctx.fill();
        ctx.strokeStyle = "rgba(110,79,48,0.7)";
        ctx.lineWidth = 1.2;
        this.ell(x, y, 3.2, 2);
        ctx.stroke();
      }
    }
    for (const r of s.groves ?? []) {
      if (!boundsHit(view, r.x, r.y, r.x + r.w, r.y + r.h)) continue;
      ctx.fillStyle = "rgba(110,150,80,0.35)";
      this.rr(r.x, r.y, r.w, r.h, 12);
      ctx.fill();
      const seedR = mulberry(Math.floor(r.x * 5 + r.y * 11));
      const saplings = Math.min(60, Math.round((r.w * r.h) / 2000));
      for (let i = 0; i < saplings; i++) {
        const x = r.x + 12 + seedR() * (r.w - 24), y = r.y + 14 + seedR() * (r.h - 24);
        const sway = Math.sin(this.time * 1.3 + x * 0.08) * 1.2;
        ctx.strokeStyle = "#6e5233";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + sway * 0.4, y - 9);
        ctx.stroke();
        roundCanopy(ctx, x + sway, y - 11, 6.8, pal.tree2,
          mixColor(pal.tree2, "#f2e8b8", 0.3), pal.tree,
          Math.floor(x * 7 + y));
      }
    }
  }

  // ------------------------------------------------------------ rebanho
  // Animal doméstico SÓ dentro de cercado (enclosuresOf): curral, cerca
  // fechada ou pastagem que o motor reconhecer. Sem cercado, zero bicho
  // doméstico no mapa — o rebanho esperando (herdWaitingTotal) não é
  // desenhado solto. Cervos/cachorros ambientes são drawLife, outra coisa.
  // Convenção do contrato: Enclosure {x,y} = canto superior esquerdo do
  // retângulo (como FieldState), w/h = tamanho; points = polígono da
  // cerca desenhada, quando houver.
  private herdPlacements(s: GameState): {
    kind: AnimalKind; x: number; y: number; dir: number;
    graze: boolean; grazeK: number; seed: number;
  }[] {
    const out: {
      kind: AnimalKind; x: number; y: number; dir: number;
      graze: boolean; grazeK: number; seed: number;
    }[] = [];
    const enclosures = enclosuresOf(s);
    this.drawStats.herdWaiting = Math.floor(herdWaitingTotal(s));
    this.drawStats.animalsTotal = Math.floor(herdTotal(s));
    if (enclosures.length === 0 || this.drawStats.animalsTotal <= 0) {
      this.drawStats.animalsDrawn = 0;
      return out;
    }
    const kinds = HERD_KINDS;
    const night = this.isNight();
    const lod = this.entityLod;
    const view = this.viewRect(90);
    const totalCap = enclosures.reduce((a, e) => a + Math.max(0, e.cap), 0);
    // teto visual por cercado: mesmo cercado enorme não vira multidão
    const VISUAL_CAP_PER_ENCLOSURE = 26;
    // teto global da política de zoom-out: vários cercados visíveis
    // no zoom afastado não somam 26 sprites cada um sem limite.
    const animalCap = zoomOutPolicy(this.scale).animalCap;
    for (const enc of enclosures) {
      if (out.length >= animalCap) break;
      // culling do cercado inteiro antes de qualquer conta por bicho
      if (!rectInView(enc.x, enc.y, enc.w, enc.h, view)) continue;
      const share = totalCap > 0
        ? Math.max(0, enc.cap) / totalCap
        : 1 / enclosures.length;
      let drawnHere = 0;
      for (const kind of kinds) {
        if (night && kind === "galinhas") continue; // galinhas dormem no poleiro
        if (drawnHere >= VISUAL_CAP_PER_ENCLOSURE) break;
        const heads = (s.herds[kind] ?? 0) * share;
        const kindCap = kind === "galinhas" ? 9 : 7;
        const visual = Math.min(
          visualHerdCount(heads, kindCap),
          VISUAL_CAP_PER_ENCLOSURE - drawnHere,
          animalCap - out.length,
        );
        for (let i = 0; i < visual; i++) {
          // posição determinística dentro do retângulo: hash do cercado+
          // espécie+índice (mesmo lugar todo quadro, sem guardar estado);
          // passeio lento por cima, sempre clampado para dentro.
          const seedBase = hash01(
            enc.x * 3.7 + enc.y * 9.1 + kind.length * 131 + i * 17.3,
          ) * 1000 + i * 2.39 + kind.length * 1.7;
          const insetX = Math.min(16, enc.w * 0.18);
          const insetY = Math.min(13, enc.h * 0.18);
          const spanX = Math.max(1, enc.w - insetX * 2);
          const spanY = Math.max(1, enc.h - insetY * 2);
          const homeFx = hash01(seedBase * 1.31);
          const homeFy = hash01(seedBase * 2.17);
          // LOD longe: sem animação por entidade (posição fixa no lar);
          // à noite o rebanho se junta perto do centro e dorme.
          const wander = lod === 0 ? 0 : night ? 0.16 : 0.3;
          const fx = clamp(
            homeFx + Math.sin(this.time * 0.11 + seedBase * 3.1) * wander * 0.5
              + (night ? (0.5 - homeFx) * 0.55 : 0),
            0, 1,
          );
          const fy = clamp(
            homeFy + Math.cos(this.time * 0.09 + seedBase * 2.3) * wander * 0.5
              + (night ? (0.5 - homeFy) * 0.55 : 0),
            0, 1,
          );
          let x = enc.x + insetX + fx * spanX;
          let y = enc.y + insetY + fy * spanY;
          // cerca em polígono: candidato fora do polígono recua para o
          // centroide (nunca desenha fora da cerca)
          if (enc.points && enc.points.length >= 3
            && !pointInPolygon(x, y, enc.points)) {
            let cx = 0, cy = 0;
            for (const [px, py] of enc.points) { cx += px; cy += py; }
            cx /= enc.points.length; cy /= enc.points.length;
            let placed = false;
            for (const k of [0.55, 0.3, 0.12, 0]) {
              const px = cx + (x - cx) * k, py = cy + (y - cy) * k;
              if (pointInPolygon(px, py, enc.points) || k === 0) {
                x = px; y = py; placed = true; break;
              }
            }
            if (!placed) continue;
          }
          // cercado encostado na margem não vira pasto aquático: recua
          // para dentro do próprio retângulo ou some (nunca sai dele)
          if (isWaterAt(x, y)) {
            const cx = enc.x + enc.w / 2, cy = enc.y + enc.h / 2;
            let dry = false;
            for (const k of [0.6, 0.35, 0.15, 0]) {
              const px = cx + (x - cx) * k, py = cy + (y - cy) * k;
              if (!isWaterAt(px, py)) { x = px; y = py; dry = true; break; }
            }
            if (!dry) continue;
          }
          if (!pointInView(x, y, view)) continue; // culling por bicho
          const dir = lod === 0 || Math.cos(this.time * 0.11 + seedBase * 3.1) >= 0 ? 1 : -1;
          // cabeça baixa ocasional, suave no Canvas (grazeK) e binária
          // na chave de bake do Pixi (graze = metade do caminho)
          const grazeK = lod === 2 && !night
            ? clamp((Math.sin(this.time * 0.7 + seedBase * 5) + 0.1) / 0.5, 0, 1)
            : 0;
          out.push({ kind, x, y, dir, graze: grazeK > 0.5, grazeK, seed: seedBase });
          drawnHere += 1;
        }
      }
    }
    this.drawStats.animalsDrawn = out.length;
    return out;
  }

  private drawHerd(s: GameState) {
    const night = this.isNight();
    let zzzDone = false;
    for (const a of this.herdPlacements(s)) {
      this.drawAnimal(a.kind, a.x, a.y, a.dir, a.graze, a.seed, {
        pose: animalPose(this.time, a.seed, a.grazeK, a.kind),
        scale: animalYoungScale(a.seed),
      });
      if (night && this.entityLod === 2 && !zzzDone) {
        zzzDone = true;
        const ctx = this.ctx;
        const zbx = a.x + 10.5;
        const zby = a.y - 13.5 + Math.sin(this.time * 1.6) * 1.5;
        paperBubble(ctx, zbx, zby, 13.5, 12, a.x + 4, a.y - 6, 3);
        ctx.fillStyle = "#6e5233";
        ctx.font = "800 9.5px Nunito, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("z", zbx, zby + 0.4);
      }
    }
  }

  // Desenhista único dos animais (Canvas direto e bake do Pixi são o
  // mesmo desenho): silhueta de lado reconhecível por espécie, pelagem
  // em 4 variantes determinísticas, focinho/orelha/chifre/crista/rabo
  // próprios, pernas em diagonal e sombra do sol. No Pixi a pose vem
  // quantizada (animalBakedPose) e o filhote escala pelo sprite; no
  // Canvas a pose é suave e a escala vem em opts.
  private drawAnimal(
    kind: string, x: number, y: number, dir: number, graze: boolean,
    seed: number,
    opts?: { pose?: AnimalPose; scale?: number; shadow?: boolean; marker?: boolean },
  ) {
    const ctx = this.ctx;
    const k = animalKindOf(kind);
    const variant = animalVariant(seed);
    const pal = animalPalette(k, variant);
    const feet = ANIMAL_FEET_Y[k];
    if (opts?.marker ?? this.entityLod === 0) {
      // LOD longe: marcador canônico da espécie (paleta da variante 0,
      // sem seed/pose — uma textura por espécie no cache do Pixi),
      // mas já com o sinal que identifica: crista, chifre, crina, lã…
      const c = animalPalette(k, 0);
      // marcador na mesma régua: largura = comprimento final da tabela
      const w = WORLD_SCALE.animais[k].length / 1.5;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(dir, 1);
      boxRect(ctx, -w * 0.52, -w * 0.52, w * 1.04, w * 0.68, c.body, 2);
      boxRect(ctx, w * 0.28, -w * 0.68, w * 0.48, w * 0.48,
        k === "ovelhas" || k === "cabras" ? c.dark : c.body, 2);
      capsule(ctx, -w * 0.32, w * 0.1, -w * 0.34, w * 0.4, 2.4, c.dark, false);
      capsule(ctx, w * 0.28, w * 0.1, w * 0.3, w * 0.4, 2.4, c.dark, false);
      if (k === "galinhas") {
        ctx.fillStyle = c.accent;
        ctx.fillRect(w * 0.52 - 2.1, -w * 0.72 - 2.1, 4.2, 4.2);
        ctx.fillStyle = c.muzzle;
        this.poly([[w * 0.72, -w * 0.48], [w * 0.92, -w * 0.38], [w * 0.7, -w * 0.3]]);
        ctx.fill();
      } else if (k === "vacas" || k === "cabras" || k === "cervos") {
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 1.8;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(w * 0.42, -w * 0.62);
        ctx.quadraticCurveTo(w * 0.3, -w * 0.92, w * 0.46, -w * 1.0);
        ctx.stroke();
      } else if (k === "cavalos") {
        capsule(ctx, w * 0.38, -w * 0.74, w * 0.3, -w * 0.16, 3.6, c.dark, false);
        capsule(ctx, -w * 0.52, -w * 0.4, -w * 0.6, w * 0.24, 3.4, c.dark, false);
      } else if (k === "porcos") {
        ctx.fillStyle = c.muzzle;
        ctx.fillRect(w * 0.74 - 2.6, -w * 0.38 - 2.6, 5.2, 5.2);
      } else if (k === "ovelhas") {
        ctx.fillStyle = c.body;
        ctx.fillRect(-w * 0.6, -w * 0.78, w * 0.6, w * 0.6);
        ctx.fillRect(-w * 0.2, -w * 0.86, w * 0.64, w * 0.64);
      } else if (k === "cachorros") {
        ctx.strokeStyle = c.dark;
        ctx.lineWidth = 2.2;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(-w * 0.5, -w * 0.34);
        ctx.quadraticCurveTo(-w * 0.78, -w * 0.62, -w * 0.7, -w * 0.86);
        ctx.stroke();
        ctx.strokeStyle = c.accent;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(w * 0.42, -w * 0.34, w * 0.17, Math.PI * 0.3, Math.PI * 1.35);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }
    const pose = opts?.pose
      ?? animalPose(this.time, seed, graze ? 1 : 0, k);
    // opts.scale é RELATIVO à espécie (filhote 0,68, tração ~0,92):
    // a escala absoluta vem sempre da tabela WORLD_SCALE
    const rel = opts?.scale ?? 1;
    const sc = rel * WORLD_SCALE.animais[k].scale;
    const detail = this.entityLod === 2;
    ctx.save();
    // pé no chão mesmo escalado (filhote/carroça): compensa a origem
    ctx.translate(x, y + feet * (WORLD_SCALE.animais[k].scale - sc));
    ctx.scale(dir * sc, sc);
    if (opts?.shadow ?? detail) {
      // sombra dentro do desenho escalado: raio interno que, × sc,
      // vira animalShadowRx no mundo
      this.creatureShadow(0, feet + 1.6, animalShadowRx(k, rel) / sc, 3.6, 0.26);
    }
    const ink = "rgba(58,40,24,0.38)";
    // gramática original: toda "elipse/círculo" do bicho vira bloco
    // quadrado com topo claro e lado sombreado (boxRect)
    const ellF = (ex: number, ey: number, rx: number, ry: number,
      color: string, rot = 0, outline = false) => {
      if (rot) {
        ctx.save();
        ctx.translate(ex, ey);
        ctx.rotate(rot);
        boxRect(ctx, -rx, -ry, rx * 2, ry * 2, color, 2);
        ctx.restore();
      } else {
        boxRect(ctx, ex - rx, ey - ry, rx * 2, ry * 2, color, 2);
      }
      void outline;
    };
    const circF = (ex: number, ey: number, r: number, color: string) => {
      boxRect(ctx, ex - r, ey - r, r * 2, r * 2, color, 2);
    };
    const line = (x1: number, y1: number, x2: number, y2: number,
      w: number, color: string) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = w;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    };
    const eye = (ex: number, ey: number, r = 1.15) => {
      ctx.fillStyle = "#2c2118";
      ctx.fillRect(ex - r * 0.8, ey - r, r * 1.6, r * 2);
      ctx.fillStyle = "#fff8ea";
      ctx.fillRect(ex + r * 0.2, ey - r * 0.8, r * 0.6, r * 0.6);
    };

    if (k === "galinhas") {
      const bobY = -pose.bob * 0.7;
      const peckK = clamp(pose.grazeK * (0.55 + 0.45 * pose.leg), 0, 1);
      // pernas finas laranja com dedos
      for (const lx of [-2.6, 2.8]) {
        const step = pose.leg * (lx < 0 ? 1.4 : -1.4) * (1 - peckK * 0.7);
        line(lx, 2.6 + bobY, lx + step, feet - 0.6, 1.7, "#c98a3a");
        line(lx + step, feet - 0.6, lx + step + 2.6, feet - 0.2, 1.3, "#c98a3a");
        line(lx + step, feet - 0.6, lx + step - 1.8, feet - 0.2, 1.3, "#c98a3a");
      }
      // rabo em leque para cima
      for (const [fx, fy, rot] of [[-8.6, -8.6, -0.9], [-7.2, -10.4, -0.45], [-5.2, -11, -0.1]] as const) {
        ellF(fx, fy + bobY, 4.6, 2.1, pal.dark, rot, true);
        ctx.strokeStyle = "rgba(255,246,222,0.4)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(fx + 3.4, fy + bobY + 1.4);
        ctx.lineTo(fx - 3.6, fy + bobY - 1.8);
        ctx.stroke();
      }
      // corpo em bloco, peito para a frente
      ellF(0, -2.4 + bobY, 8.6, 6.4, pal.body, -0.22, true);
      ellF(3.4, -0.6 + bobY, 5.2, 4.4, pal.belly, -0.3);
      if (variant === 3) { // pintada: salpicos determinísticos
        for (let i = 0; i < 7; i++) {
          circF(-5 + (i * 37 % 11), -6 + (i * 23 % 7) + bobY, 1.05, pal.patch);
        }
      }
      // asa em camadas de pena
      ellF(-1.2, -3 + bobY, 5.6, 3.8, pal.patch, -0.35, true);
      ctx.strokeStyle = mixColor(pal.patch, "#3a2a1c", 0.35);
      ctx.lineWidth = 1;
      for (const off of [-1.6, 0.4, 2.2]) {
        ctx.beginPath();
        ctx.moveTo(-5.4, -3 + bobY + off);
        ctx.lineTo(3, -4.4 + bobY + off);
        ctx.stroke();
      }
      // pescoço + cabeça que bica o chão
      const hx = lerp(7.6, 12.4, peckK);
      const hy = lerp(-9.6, 1.8, peckK) + bobY + pose.head * 0.4 * (1 - peckK);
      line(4.6, -5.4 + bobY, hx - 1.6, hy + 2.2, 4.6, pal.body);
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(peckK * 0.85);
      circF(0, 0, 3.9, pal.body);
      // crista em três quadradinhos (sacode com a pose) e barbela
      const combK = 1 + pose.ear * 0.18;
      circF(-1.8, -3.9 * combK, 1.9, pal.accent);
      circF(0.2, -4.7 * combK, 2.2, pal.accent);
      circF(2.1, -3.8 * combK, 1.7, pal.accent);
      ellF(2.2, 3.6, 1.5, 2.3, pal.accent, 0.2);
      ctx.fillStyle = pal.muzzle;
      this.poly([[3.2, -1.2], [7.6, 0.4], [3.1, 1.9]]);
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.stroke();
      eye(1.5, -1.1, 1.05);
      ctx.restore();
      ctx.restore();
      return;
    }

    // ---- quadrúpedes: mesma gramática, proporções por espécie
    const CFG: Record<string, {
      bw: number; bh: number; cy: number; legW: number; neckW: number;
      head: [number, number];
    }> = {
      vacas: { bw: 17, bh: 8.6, cy: -3, legW: 3.7, neckW: 8.5, head: [19.5, -6.5] },
      ovelhas: { bw: 13, bh: 8.2, cy: -2.6, legW: 2.8, neckW: 6.5, head: [14.5, -5.5] },
      cabras: { bw: 12.5, bh: 6.8, cy: -3.4, legW: 2.6, neckW: 6, head: [15.5, -7.5] },
      porcos: { bw: 13.5, bh: 8, cy: -1.6, legW: 3.5, neckW: 8.5, head: [15, -3.2] },
      cavalos: { bw: 16, bh: 7.2, cy: -4.8, legW: 3, neckW: 7.6, head: [20.5, -13.5] },
      cervos: { bw: 14, bh: 6.6, cy: -4.4, legW: 2.4, neckW: 5.6, head: [17.5, -12.5] },
      cachorros: { bw: 10.5, bh: 5.4, cy: -2.4, legW: 2.7, neckW: 6.2, head: [13, -6.5] },
    };
    const cfg = CFG[k]!;
    const { bw, bh } = cfg;
    const cyB = cfg.cy - pose.bob * 0.8 * (1 - pose.grazeK * 0.65);
    const legColor = k === "ovelhas" || k === "cabras" || k === "cervos"
      ? pal.dark : mixColor(pal.body, pal.dark, 0.16);
    const drawLeg = (i: number) => {
      const lx = [-bw * 0.66, -bw * 0.4, bw * 0.4, bw * 0.64][i]!;
      const sign = i === 0 || i === 3 ? 1 : -1; // diagonal
      const far = i === 0 || i === 2;
      const amp = (k === "cachorros" ? 3 : k === "cavalos" || k === "cervos" ? 2.7 : 2.1)
        * (1 - pose.grazeK * 0.75);
      const footX = lx + pose.leg * sign * amp;
      const footY = feet - (far ? 0.9 : 0);
      const hipY = cyB + bh * 0.3;
      const kneeX = lx + pose.leg * sign * amp * 0.45 + (i < 2 ? -0.9 : 0.7);
      const kneeY = (hipY + footY) / 2;
      const col = far ? mixColor(legColor, "#241a12", 0.34) : legColor;
      line(lx, hipY, kneeX, kneeY, cfg.legW, col);
      const sock = k === "cavalos" && (variant === 1 || variant === 3) && !far;
      line(kneeX, kneeY, footX, footY - 0.8, cfg.legW * 0.8,
        sock ? pal.accent : col);
      if (k === "cachorros") {
        ellF(footX + 1.1, footY - 0.7, 2.1, 1.3, far ? pal.patch : pal.belly);
      } else {
        ellF(footX + 0.7, footY - 0.7, cfg.legW * 0.62, 1.5, "#4a3826");
      }
    };

    // rabo atrás do corpo, balançando com a pose
    const tailX = -bw + 0.8, tailY = cyB - bh * 0.42;
    if (k === "cavalos") {
      for (const off of [-1.6, 0, 1.6]) {
        ctx.strokeStyle = pal.dark;
        ctx.lineWidth = 3.1;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.quadraticCurveTo(
          tailX - 4.6 + pose.tail * 2.6, cyB + 2,
          tailX - 3.4 + off + pose.tail * 3.6, feet - 1.6,
        );
        ctx.stroke();
      }
    } else if (k === "porcos") {
      ctx.strokeStyle = pal.dark;
      ctx.lineWidth = 1.9;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.arc(tailX - 2.4, tailY + 0.6, 2.7,
        Math.PI * 0.4 + pose.tail * 0.5, Math.PI * 2.15 + pose.tail * 0.5);
      ctx.stroke();
    } else if (k === "cabras" || k === "cachorros") {
      const wag = pose.tail * (k === "cachorros" ? 3.4 : 2);
      ctx.strokeStyle = k === "cachorros" ? pal.patch : pal.body;
      ctx.lineWidth = k === "cachorros" ? 3 : 2.6;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.quadraticCurveTo(
        tailX - 4.4, tailY - 4.4 + wag * 0.4,
        tailX - 5.6 + wag, tailY - (k === "cachorros" ? 8 : 6.4),
      );
      ctx.stroke();
      if (k === "cachorros") {
        circF(tailX - 5.6 + wag, tailY - 8, 1.9, pal.belly);
      }
    } else if (k === "ovelhas") {
      circF(tailX - 1.4, tailY + 1.6, 3.4, pal.patch);
    } else if (k === "cervos") {
      ellF(tailX - 1.2, tailY + 2.6, 2.3, 4.2, pal.belly, 0.25, true);
    } else { // vaca: rabo fino com tufo
      ctx.strokeStyle = mixColor(pal.body, pal.dark, 0.4);
      ctx.lineWidth = 2.1;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.quadraticCurveTo(
        tailX - 3 + pose.tail * 2.4, cyB + 3,
        tailX - 2.2 + pose.tail * 3.4, feet - 3.4,
      );
      ctx.stroke();
      ellF(tailX - 2.2 + pose.tail * 3.4, feet - 2.2, 2, 3.1, pal.dark, pose.tail * 0.3);
    }

    drawLeg(0);
    drawLeg(2);

    // corpo com pelagem recortada na silhueta (manchas não vazam)
    if (k === "ovelhas") {
      // lã em cubos empilhados: fileiras de quadrados sombreados
      for (let row = 0; row < 3; row++) {
        const ry = cyB - bh * 0.52 + row * bh * 0.52;
        for (let i = 0; i < 6; i++) {
          const rx = -bw + 3.4 + i * (bw * 2 - 6.8) / 5 + (row % 2) * 1.8;
          const r = 4.9 + Math.sin(i * 2.7 + row * 4.1 + variant) * 0.7;
          circF(rx, ry, r, row === 2 ? pal.patch : pal.body);
        }
      }
    } else {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-bw, cyB - bh, bw * 2, bh * 2);
      ctx.clip();
      ctx.fillStyle = pal.body;
      ctx.fillRect(-bw - 2, cyB - bh - 2, bw * 2 + 4, bh * 2 + 4);
      // barriga clara
      ellF(bw * 0.06, cyB + bh * 0.52, bw * 0.84, bh * 0.58, pal.belly);
      // manchas por variante (posição fixa por variante, não por seed)
      const spots: [number, number, number, number][][] = [
        [[-0.45, -0.28, 0.42, 0.58], [0.32, 0.3, 0.36, 0.52]],
        [[0.05, -0.48, 0.52, 0.52], [-0.56, 0.34, 0.34, 0.48]],
        [[-0.2, 0.08, 0.56, 0.68], [0.56, -0.32, 0.3, 0.46]],
        [[0.46, 0.14, 0.4, 0.58], [-0.36, -0.42, 0.37, 0.44]],
      ];
      const patchAlpha = k === "vacas" || k === "cachorros" ? 0.96
        : k === "porcos" ? (variant === 0 ? 0.4 : 0.85)
        : k === "cabras" ? 0.8 : 0.32;
      ctx.globalAlpha = patchAlpha;
      for (const [sx, sy, sw, sh] of spots[variant]!) {
        ellF(sx * bw, cyB + sy * bh, sw * bw * 0.62, sh * bh * 0.72, pal.patch,
          sx * 0.7);
      }
      ctx.globalAlpha = 1;
      if (k === "cervos") {
        // garupa branca + pintas claras no dorso
        ellF(-bw * 0.88, cyB + bh * 0.1, bw * 0.3, bh * 0.72, pal.belly);
        for (let i = 0; i < 6; i++) {
          circF(-bw * 0.5 + (i * 29 % 17), cyB - bh * 0.42 + (i * 13 % 5),
            1.25, "#f6ecd4");
        }
      }
      // luz do dorso
      ctx.globalAlpha = 0.5;
      ellF(-bw * 0.08, cyB - bh * 0.62, bw * 0.78, bh * 0.4,
        mixColor(pal.body, "#ffffff", 0.24));
      ctx.globalAlpha = 1;
      // manchas da pelagem (variante manda, seed não
      // entra: a mesma textura serve para todo indivíduo igual)
      for (let i = 0; i < 4; i++) {
        const wx = -bw * 0.72 + paperHash(variant, i * 3.1, 61) * bw * 1.44;
        const wy = cyB - bh * 0.55 + paperHash(i * 4.7, variant, 67) * bh * 1.05;
        ctx.fillStyle = i % 2
          ? "rgba(255,246,222,0.14)" : "rgba(96,68,40,0.11)";
        ctx.fillRect(wx - bw * 0.3, wy - bh * 0.42, bw * 0.6, bh * 0.84);
      }
      // fios de pelo riscados no flanco
      ctx.strokeStyle = "rgba(74,52,33,0.20)";
      ctx.lineWidth = 1;
      ctx.lineCap = "butt";
      for (let i = 0; i < 6; i++) {
        const fx = -bw * 0.66 + i * bw * 0.24;
        const fy = cyB - bh * 0.34 + (i % 3) * bh * 0.3;
        ctx.beginPath();
        ctx.moveTo(fx, fy);
        ctx.lineTo(fx + 4.6, fy + 0.8);
        ctx.stroke();
      }
      ctx.restore();
      // topo claro e lado sombreado do bloco do corpo
      ctx.fillStyle = "rgba(255,248,225,0.22)";
      ctx.fillRect(-bw, cyB - bh, bw * 2, 2.6);
      ctx.fillStyle = "rgba(58,40,24,0.20)";
      ctx.fillRect(bw - 3, cyB - bh, 3, bh * 2);
      ctx.strokeStyle = "rgba(74,52,33,0.52)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-bw, cyB - bh, bw * 2, bh * 2);
      if (k === "porcos") { // cerdas no dorso
        ctx.strokeStyle = mixColor(pal.body, pal.dark, 0.45);
        ctx.lineWidth = 1.1;
        ctx.lineCap = "butt";
        for (let i = 0; i < 7; i++) {
          const bx = -bw * 0.62 + i * bw * 0.19;
          const by = cyB - bh + 0.6;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(bx - 1.1, by - 2.1);
          ctx.stroke();
        }
      }
      if (k === "cavalos") { // ombro e anca marcados em retângulo
        ctx.strokeStyle = mixColor(pal.body, pal.dark, 0.4);
        ctx.lineWidth = 1.2;
        ctx.strokeRect(bw * 0.24, cyB - bh * 0.7, bw * 0.56, bh * 1.56);
        ctx.strokeRect(-bw * 0.9, cyB - bh * 0.84, bw * 0.64, bh * 1.68);
      }
    }
    if (k === "vacas") { // úbere
      ellF(-bw * 0.42, cyB + bh * 0.86, 5.4, 3.6, "#e8b8c0", 0, true);
      circF(-bw * 0.42 - 2.4, cyB + bh * 0.86 + 3.4, 1.15, "#d89aa4");
      circF(-bw * 0.42 + 2.2, cyB + bh * 0.86 + 3.4, 1.15, "#d89aa4");
    }

    drawLeg(1);
    drawLeg(3);

    // pescoço até a cabeça (baixa para pastar, acena alerta)
    const grazeHead: [number, number] = [
      cfg.head[0] + 3.2, feet - (k === "cavalos" || k === "cervos" ? 6.4 : 4.6),
    ];
    const hx = lerp(cfg.head[0], grazeHead[0], pose.grazeK);
    const hy = lerp(cfg.head[1], grazeHead[1], pose.grazeK)
      + pose.head * 0.7 * (1 - pose.grazeK)
      + pose.grazeK * pose.head * 0.45;
    const shoulderX = bw * 0.52, shoulderY = cyB - bh * 0.28;
    line(shoulderX, shoulderY, hx - 3.4, hy + 2.4, cfg.neckW,
      k === "ovelhas" ? pal.body : mixColor(pal.body, pal.dark, 0.08));
    if (k === "cavalos") {
      // crina em blocos ao longo do pescoço, balançando
      for (let i = 0; i < 5; i++) {
        const t = i / 4;
        const mx = lerp(shoulderX - 1.8, hx - 5.6, t) + pose.tail * 0.8;
        const my = lerp(shoulderY - 3.6, hy - 3.4, t);
        washBlob(ctx, [
          [mx + 2.4, my - 2.8], [mx - 2.6, my - 1.6],
          [mx - 3.4 + pose.tail * 1.2, my + 4.6 - t * 1.2],
          [mx + 0.6, my + 3.4 - t],
        ], pal.dark, i, 1);
      }
    }
    if (k === "cachorros") { // coleira do cão da aldeia
      line(hx - 5.6, hy + 3.4, hx - 3.2, hy - 2.6, 3, pal.accent);
      circF(hx - 3.4, hy + 4.6, 1.5, "#d9a441");
    }

    // cabeça em grupo próprio: inclina ao pastar, orelha sacode
    ctx.save();
    ctx.translate(hx, hy);
    const tiltBase = k === "cavalos" ? 0.42 : k === "cervos" ? 0.3
      : k === "porcos" ? 0.08 : 0.16;
    ctx.rotate(tiltBase + pose.grazeK * 0.5);
    const earFlick = pose.ear * 0.55;
    if (k === "vacas") {
      // orelhas para os lados + chifres curvos para cima
      ellF(-4.6, -1.4 - earFlick * 2, 4.4, 2, pal.patch, -0.5 - earFlick, true);
      ellF(3.4, -3.6, 3.6, 1.8, pal.patch, 0.45, true);
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2.5;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(-3.4, -4.6);
      ctx.quadraticCurveTo(-6.4, -8.6, -3.8, -11.4);
      ctx.moveTo(3.8, -5);
      ctx.quadraticCurveTo(6.6, -8.8, 5.2, -11.6);
      ctx.stroke();
      ellF(0, 0, 7.2, 6.1, pal.body, 0, true);
      ellF(-0.6, -5.2, 3.6, 2.2, pal.patch); // topete
      ellF(4.6, 2.8, 4.7, 3.7, pal.muzzle, 0, true); // focinho largo
      circF(6.4, 2, 1.05, "#a86a76");
      circF(6.6, 4.4, 1.05, "#a86a76");
      line(3.4, 5.6, 6.8, 5.8, 1.1, "#a86a76");
      eye(1.6, -1.6, 1.25);
    } else if (k === "cavalos") {
      // orelhas espetadas + topete da crina
      ctx.fillStyle = pal.body;
      this.poly([[-4.4, -3.4], [-3.4, -8.6 - earFlick * 2], [-0.6, -4.2]]);
      ctx.fill();
      this.poly([[-0.8, -4.4], [0.8, -9.2], [3, -4.6]]);
      ctx.fill();
      ellF(0, 0, 8.4, 4.4, pal.body, 0, true); // cabeça longa
      ellF(6.6, 1.2, 3.6, 3.1, pal.muzzle, 0, true);
      circF(8.6, 0.6, 1, "#2c1e14");
      line(5.4, 3.6, 8.8, 3.2, 1.1, mixColor(pal.muzzle, "#241a12", 0.4));
      if (variant === 0 || variant === 2) { // estrela/testeira branca
        ellF(2.6, -1.8, 4.6, 1.7, pal.accent, 0.12);
      }
      ellF(-3.6, -4.2, 3.4, 2.4, pal.dark, -0.4); // topete
      eye(0.4, -1.7, 1.2);
    } else if (k === "porcos") {
      ellF(-2.8, -5.2, 3.6, 4.4, pal.patch, -0.5 - earFlick, true); // orelha caída
      ellF(0, 0, 6.8, 6.2, pal.body, 0, true);
      ellF(3.2, 2.6, 3.8, 2.9, pal.belly); // bochecha
      ellF(6.2, 0.9, 3.3, 4.3, pal.muzzle, 0, true); // disco do focinho
      ellF(6.9, -0.5, 1, 1.7, pal.dark);
      ellF(6.9, 2.3, 1, 1.7, pal.dark);
      eye(1.2, -2.2, 1.15);
    } else if (k === "ovelhas") {
      ellF(-4.8, -0.6 - earFlick * 2, 4, 1.9, pal.dark, -0.45 - earFlick, true);
      ellF(0, 0.4, 5.6, 4.8, pal.dark, 0, true); // cara escura
      ellF(4.2, 2.4, 2.9, 2.2, pal.muzzle, 0, true);
      circF(6, 1.8, 0.8, "#241a12");
      // touca de lã
      circF(-3.2, -4.2, 3.6, pal.body);
      circF(0.4, -5.2, 4, pal.body);
      circF(3.6, -4, 3.2, pal.body);
      eye(1.8, -1, 1.15);
    } else if (k === "cabras") {
      ellF(-4.4, 0.6 - earFlick * 2, 4.2, 1.9, pal.patch, 0.55 + earFlick, true);
      // chifres curvados para trás
      ctx.strokeStyle = pal.accent;
      ctx.lineWidth = 2.4;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(-1.6, -4.4);
      ctx.quadraticCurveTo(-6.8, -8.8, -10.4, -5.4);
      ctx.moveTo(2.2, -4.8);
      ctx.quadraticCurveTo(-2.2, -9.6, -6.4, -7.6);
      ctx.stroke();
      ellF(0, 0, 5.9, 4.6, pal.body, 0, true);
      ellF(4.4, 2.2, 3.1, 2.4, pal.muzzle, 0, true);
      circF(6.4, 1.6, 0.85, "#4c3826");
      // barba
      ctx.fillStyle = pal.dark;
      this.poly([[2.6, 4.2], [5.2, 4.6], [3.8, 9.6 + pose.head * 0.5]]);
      ctx.fill();
      eye(1.4, -1.4, 1.15);
    } else if (k === "cervos") {
      // orelhas grandes; galhada só nas variantes 0/1 (macho)
      ellF(-4.2, -3.4 - earFlick * 2, 4.6, 2.1, pal.patch, -0.75 - earFlick, true);
      ellF(2.8, -4.4, 3.8, 1.9, pal.patch, 0.5, true);
      if (variant < 2) {
        ctx.strokeStyle = pal.accent;
        ctx.lineWidth = 2;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(-1.8, -4.6);
        ctx.quadraticCurveTo(-5.4, -10.6, -9.6, -12.6);
        ctx.moveTo(-4.6, -8.8);
        ctx.lineTo(-6.4, -13.4);
        ctx.moveTo(-7, -11);
        ctx.lineTo(-10.6, -14.6);
        ctx.moveTo(1.6, -5);
        ctx.quadraticCurveTo(-0.8, -11.4, -4.4, -14.2);
        ctx.moveTo(-0.4, -9.6);
        ctx.lineTo(-1.4, -14.8);
        ctx.stroke();
      }
      ellF(0, 0, 6.1, 4, pal.body, 0, true);
      ellF(4.8, 1.8, 3.2, 2.4, pal.belly, 0, true);
      circF(7.2, 1.2, 1.15, pal.muzzle);
      eye(1.2, -1.3, 1.3);
    } else { // cachorros
      if (variant === 1 || variant === 3) { // orelha espetada
        ctx.fillStyle = pal.patch;
        this.poly([[-3.8, -3.2], [-3.2, -8.8 - earFlick * 2], [0.2, -4]]);
        ctx.fill();
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1;
        ctx.stroke();
      } else { // orelha caída
        ellF(-2.6, -2.4 - earFlick * 1.6, 3.1, 4.8, pal.patch,
          0.35 + earFlick, true);
      }
      ellF(0, 0, 5.9, 5, pal.body, 0, true);
      if (variant === 1) ellF(1.8, -1.6, 3.1, 3, pal.patch); // mancha no olho
      ellF(4.7, 2, 3.6, 2.7, pal.belly, 0, true); // focinho
      ellF(7.6, 0.9, 1.5, 1.25, "#2c2118"); // nariz
      const tongueK = smoothStep01((pose.ear - 0.45) / 0.4)
        * (1 - smoothStep01(pose.grazeK / 0.3));
      if (tongueK > 0.03) { // língua de fora, crescendo suave
        ellF(5.8, 3.6 + tongueK * 1.5, 1.5, 0.6 + tongueK * 1.9,
          "#e88a98", 0.25);
      }
      eye(1.7, -1.5, 1.2);
    }
    ctx.restore();
    ctx.restore();
  }

  // ------------------------------------------------------------ aldeias das regiões
// Frotas das rotas comerciais além-mar: navios de vela colorida saindo do
  // porto (exportação) ou voltando carregados (importação), com a rota
  // tracejada e o nome do continente de destino.
  private drawShipments(s: GameState) {
    const ctx = this.ctx;
    s.shipments.slice(0, 3).forEach((sh, i) => {
      const def = CONTINENTS.find((c) => c.id === sh.continentId);
      if (!def) return;
      const progress = Math.max(0.04, Math.min(0.96, 1 - sh.daysLeft / Math.max(1, sh.daysTotal)));
      const edgeX = -WORLD_OX + 60 + (def.x / 100) * (WORLD_W - 120);
      const edgeY = 946;
      const portB = s.buildings.find((b) => b.type === "porto" && b.built >= 1);
      const fromX = portB?.x ?? capX(), fromY = Math.max(WORLD.seaPoint.y, (portB?.y ?? WORLD.seaY - 12) + 60);
      const t = sh.kind === "export" ? progress : 1 - progress;
      let x = lerp(fromX, edgeX, t);
      let y = lerp(fromY, edgeY, t) + Math.sin(t * Math.PI) * 16 + i * 7;
      // navio não navega em terra: se a reta beijar península ou a ilha,
      // recua para a água aberta do Mar do Sul
      if (!isWaterAt(x, y)) {
        for (const k of [0.72, 0.48, 0.26, 0]) {
          const px = WORLD.seaPoint.x + (x - WORLD.seaPoint.x) * k;
          const py = WORLD.seaPoint.y + (y - WORLD.seaPoint.y) * k;
          if (isWaterAt(px, py)) { x = px; y = py; break; }
          if (k === 0) { x = WORLD.seaPoint.x; y = WORLD.seaPoint.y; }
        }
      }
      // rota tracejada
      ctx.save();
      ctx.strokeStyle = "rgba(255,233,184,0.55)";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([7, 6]);
      ctx.beginPath();
      ctx.moveTo(fromX, fromY);
      ctx.quadraticCurveTo((fromX + edgeX) / 2, Math.max(fromY, edgeY) + 26, edgeX, edgeY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
      // navio
      const dir = (sh.kind === "export" ? 1 : -1) * (edgeX >= fromX ? 1 : -1);
      const bob = Math.cos(this.time * 1.6 + i * 2) * 2.2;
      ctx.save();
      ctx.translate(x, y + bob);
      ctx.scale(dir, 1);
      ctx.fillStyle = "rgba(30,70,86,0.4)";
      this.ell(0, 11, 30, 6);
      ctx.fill();
      ctx.fillStyle = "#7a4a2c";
      this.poly([[-28, 0], [30, 0], [20, 12], [-19, 12]]);
      ctx.fill();
      ctx.strokeStyle = INK_SOFT;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = "#a8742c";
      this.rr(-24, -6, 48, 7, 2);
      ctx.fill();
      ctx.strokeStyle = "#4a3220";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-4, -4);
      ctx.lineTo(-4, -40);
      ctx.stroke();
      ctx.fillStyle = def.color;
      this.poly([[-2, -39], [20, -8], [-2, -8]]);
      ctx.fill();
      ctx.strokeStyle = "rgba(60,40,20,0.55)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = "#f6efdc";
      this.poly([[-6, -36], [-20, -10], [-6, -10]]);
      ctx.fill();
      ctx.stroke();
      // bandeirinha da coroa
      ctx.fillStyle = "#d9a441";
      this.poly([[-4, -40], [8, -37], [-4, -34]]);
      ctx.fill();
      ctx.restore();
      // placa com destino e dias
      const label = `${sh.kind === "export" ? "→" : "←"} ${def.name} · ${sh.daysLeft}d`;
      ctx.save();
      ctx.font = "700 12px Alegreya, Georgia, serif";
      const w = ctx.measureText(label).width + 14;
      ctx.fillStyle = "rgba(43,33,24,0.88)";
      this.rr(x - w / 2, y - 66 + bob, w, 19, 6);
      ctx.fill();
      ctx.strokeStyle = "rgba(217,164,65,0.7)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#ffe9b8";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, y - 56 + bob);
      ctx.restore();
    });
  }

  private drawVillages(s: GameState, selected: string | null) {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 90, vx1 = view.x - WORLD_OX + view.w + 90;
    const vy0 = view.y - WORLD_OY - 90, vy1 = view.y - WORLD_OY + view.h + 90;
    for (const region of activeRegions()) {
      const founded = s.villages.includes(region.id);
      const { x, y } = region;
      if (x < vx0 || x > vx1 || y < vy0 || y > vy1) continue;
      // região não descoberta não tem marco nem placa: é terra incógnita
      if (!founded && !isDiscovered(s, region.id)) continue;
      if (founded) {
        // cluster de casinhas ao redor de uma praça com bandeira
        const spots: [number, number, number][] = [
          [-23, -6, 0.68], [21, -9, 0.76], [-6, 15, 0.65], [26, 12, 0.61], [-29, 14, 0.57],
        ];
        for (const [ox, oy, sc] of spots) {
          ctx.save();
          ctx.translate(x + ox, y + oy);
          ctx.scale(sc, sc);
          ctx.translate(-x, -y);
          this.drawHouse({ x, y, w: 40, v: (Math.abs(ox) % 10) / 10 + 0.3, roof: region.id === "oasis" ? "#d8c49c" : ORIG.terracotta });
          ctx.restore();
        }
        // mastro com bandeira do reino
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(x, y + 6);
        ctx.lineTo(x, y - 26);
        ctx.stroke();
        const wave = Math.sin(this.time * 5 + x) * 3;
        ctx.fillStyle = "#d9a441";
        this.poly([[x, y - 26], [x + 15, y - 22 + wave], [x, y - 18]]);
        ctx.fill();
        ctx.fillStyle = "#8a5f14";
        this.circ(x + 4.8, y - 21.8 + wave * 0.4, 2);
        ctx.fill();
      } else {
        // terra livre esperando fundação: só o marco, nenhuma construção pronta
        ctx.strokeStyle = "rgba(130,100,62,0.55)";
        ctx.lineWidth = 2;
        ctx.setLineDash([7, 6]);
        this.circ(x, y, 23);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(90,64,38,0.8)";
        this.circ(x, y, 3.4);
        ctx.fill();
      }
      // placa da aldeia/região
      const label = founded ? region.villageName : region.name;
      ctx.font = "700 11.5px Alegreya, Georgia, serif";
      const tw = ctx.measureText(label).width + 16;
      const ly = y + 31;
      this.shadow(x, ly + 10, tw / 2, 3.6, 0.2);
      ctx.fillStyle = "rgba(46,34,22,0.9)";
      this.rr(x - tw / 2, ly - 9, tw, 18, 9);
      ctx.fill();
      ctx.strokeStyle = founded ? "rgba(217,164,65,0.8)" : "rgba(170,140,90,0.65)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#f2e4bc";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, x, ly + 0.5);
      if (selected === `region:${region.id}`) {
        ctx.strokeStyle = "#e8b84a";
        ctx.lineWidth = 3.4;
        ctx.setLineDash([10, 7]);
        ctx.lineDashOffset = -this.time * 36;
        this.circ(x, y, 36);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // ------------------------------------------------------------ ameaça marchando
  private drawThreat(s: GameState) {
    if (!s.threat) return;
    const def = threatById(s.threat.id);
    if (!def) return;
    const ctx = this.ctx;
    const progress = clamp(1 - s.threat.daysLeft / Math.max(1, s.threat.daysTotal), 0, 1);
    let x: number, y: number;
    if (def.id === "piratas") {
      // navio pirata só navega: do covil no mar rumo à costa da capital,
      // recuando para água aberta se a reta beijar uma península
      const target = { x: capX() + 90, y: WORLD.seaPoint.y };
      x = lerp(def.from.x, target.x, progress * 0.82);
      y = lerp(def.from.y, target.y, progress * 0.82);
      if (!isWaterAt(x, y)) {
        for (const k of [0.7, 0.45, 0.2, 0]) {
          const px = WORLD.seaPoint.x + (x - WORLD.seaPoint.x) * k;
          const py = WORLD.seaPoint.y + (y - WORLD.seaPoint.y) * k;
          if (isWaterAt(px, py)) { x = px; y = py; break; }
          if (k === 0) { x = WORLD.seaPoint.x; y = WORLD.seaPoint.y; }
        }
      }
    } else {
      // ameaça terrestre marcha por terra de verdade: mesma rota
      // inteligente do povo (contorna rio/lago, usa ponte se houver),
      // parando no anel de cerco ao redor da capital
      const dx = def.from.x - capX(), dy = def.from.y - capY();
      const dist = Math.max(1, Math.hypot(dx, dy));
      const ring = this.drySpot(s, capX() + (dx / dist) * 238, capY() + (dy / dist) * 238, 200);
      const grid = this.navGrid(s);
      const route = this.pathCache.route(grid, def.from, ring);
      const line: [number, number][] = [[def.from.x, def.from.y], ...route.map((pt) => [pt.x, pt.y] as [number, number])];
      const pos = this.pathPoint(line, progress * 0.92);
      x = pos.x; y = pos.y;
      if (isWaterAt(x, y) && !isOnBridge(grid, x, y)) {
        const dry = this.drySpot(s, x, y, 320);
        x = dry.x; y = dry.y;
      }
    }
    // membro do bando fora do centro nunca cai na água: recua para o chefe
    const dryMember = (px: number, py: number): [number, number] => {
      if (!isWaterAt(px, py)) return [px, py];
      for (const k of [0.65, 0.4, 0.18, 0]) {
        const qx = x + (px - x) * k, qy = y + (py - y) * k;
        if (!isWaterAt(qx, qy)) return [qx, qy];
      }
      return [x, y];
    };
    // rastro de poeira (só sobre terra)
    if (def.id !== "piratas") {
      for (let i = 1; i <= 4; i++) {
        const px = x - (capX() - def.from.x) * 0.012 * i;
        const py = y + 12 - (capY() - def.from.y) * 0.012 * i;
        if (isWaterAt(px, py)) continue;
        ctx.fillStyle = `rgba(196,168,116,${0.24 - i * 0.045})`;
        this.ell(px, py, 16 + i * 7, 6 + i * 2.4);
        ctx.fill();
      }
    }
    if (def.id === "piratas") {
      // navio pirata de velas negras
      const bob = Math.cos(this.time * 1.1) * 2.6;
      ctx.save();
      ctx.translate(x, y + bob);
      ctx.rotate(Math.sin(this.time * 0.9) * 0.04);
      ctx.fillStyle = "rgba(30,70,86,0.4)";
      this.ell(0, 14, 40, 7);
      ctx.fill();
      ctx.fillStyle = "#4a3826";
      this.poly([[-38, 0], [38, 0], [26, 15], [-26, 15]]);
      ctx.fill();
      ctx.strokeStyle = INK_SOFT;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      for (const mx of [-16, 12]) {
        ctx.strokeStyle = "#3a2c1e";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(mx, 0);
        ctx.lineTo(mx, -46);
        ctx.stroke();
        ctx.fillStyle = "#2c2c34";
        this.poly([[mx + 2, -44], [mx + 26, -12], [mx + 2, -12]]);
        ctx.fill();
        ctx.fillStyle = "#f2ead8";
        this.circ(mx + 10, -28, 4.4);
        ctx.fill();
      }
      ctx.restore();
    } else if (def.id === "lobos") {
      for (let i = 0; i < 7; i++) {
        const [lx, ly] = dryMember(
          x + (i % 4) * 30 - 42 + Math.sin(this.time * 2 + i * 1.7) * 4,
          y + Math.floor(i / 4) * 26 - 8 + Math.abs(Math.sin(this.time * 6 + i * 2)) * -3,
        );
        const dir = capX() >= def.from.x ? 1 : -1;
        const run = Math.sin(this.time * 8 + i * 2);
        ctx.save();
        ctx.translate(lx, ly);
        ctx.scale(dir * WORLD_SCALE.lobo.scale, WORLD_SCALE.lobo.scale);
        this.creatureShadow(0, 9, 13, 3.6, 0.26);
        // rabo peludo caído atrás, balançando no galope
        ctx.strokeStyle = "#5d5a54";
        ctx.lineWidth = 5.2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-13, -4.6);
        ctx.quadraticCurveTo(-20, -2.4 + run * 1.6, -21.4, 3.6 + run * 2);
        ctx.stroke();
        ctx.strokeStyle = "rgba(240,236,226,0.5)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-19.4, 0.4 + run * 1.8);
        ctx.lineTo(-21.2, 3.4 + run * 2);
        ctx.stroke();
        // pernas em diagonal, pata quadrada
        for (const [legX, sign, far] of [[-8, 1, 1], [-4, -1, 0], [5, -1, 1], [9, 1, 0]] as const) {
          const step = run * sign * 4.2;
          const col = far ? "#4c4a46" : "#625f59";
          capsule(ctx, legX, 0.6, legX + step * 0.5, 5, 3.4, col, false);
          capsule(ctx, legX + step * 0.5, 5, legX + step, 9, 2.9, col, false);
          washEllipse(ctx, legX + step + 0.9, 9.3, 2.3, 1.4, "#3e3c38", 0, legX, 0.9);
        }
        // corpo com barriga clara e cernelha eriçada
        ctx.save();
        this.ell(0, -2, 14.4, 7.4, run * 0.02);
        ctx.clip();
        ctx.fillStyle = "#76726a";
        ctx.fillRect(-16, -11, 32, 18);
        ctx.fillStyle = "#a49e92";
        this.ell(1, 2.6, 12.4, 4.6);
        ctx.fill();
        ctx.fillStyle = "rgba(62,60,56,0.55)";
        this.ell(-1, -7.6, 13, 3.6);
        ctx.fill();
        for (let k = 0; k < 5; k++) {
          ctx.fillStyle = k % 2 ? "rgba(255,248,232,0.13)" : "rgba(52,50,46,0.14)";
          this.ell(-10 + k * 5.4, -4.6 + (k % 3) * 2.6, 4.4, 2.6, 0.3);
          ctx.fill();
        }
        ctx.restore();
        ctx.strokeStyle = "rgba(52,46,38,0.55)";
        ctx.lineWidth = 1.5;
        this.ell(0, -2, 14.4, 7.4, run * 0.02);
        ctx.stroke();
        ctx.strokeStyle = "#55524c";
        ctx.lineWidth = 1.8;
        ctx.lineCap = "round";
        for (let k = 0; k < 6; k++) {
          const fx = -9 + k * 3.8;
          ctx.beginPath();
          ctx.moveTo(fx, -8.6 + Math.abs(k - 2.5) * 0.7);
          ctx.lineTo(fx - 1.6, -11.6 + Math.abs(k - 2.5) * 0.7);
          ctx.stroke();
        }
        // cabeça: orelhas espetadas, focinho comprido, olho âmbar
        const hx2 = 15.4, hy2 = -6.4 + run * 0.7;
        washBlob(ctx, [[hx2 - 4.6, hy2 - 3.4], [hx2 - 3.4, hy2 - 9.6], [hx2 - 0.4, hy2 - 4.6]],
          "#625f59", i, 1.2);
        washBlob(ctx, [[hx2 + 0.6, hy2 - 4.4], [hx2 + 2.8, hy2 - 10], [hx2 + 4.8, hy2 - 4.2]],
          "#6e6a62", i + 2, 1.2);
        washEllipse(ctx, hx2, hy2, 7.2, 5.2, "#7a766c", 0.22, i + 4, 1.5);
        washBlob(ctx, [
          [hx2 + 3.4, hy2 - 1.6], [hx2 + 10.6, hy2 + 1.2],
          [hx2 + 10.2, hy2 + 3.6], [hx2 + 3.8, hy2 + 4.2],
        ], "#8f8a7e", i + 6, 1.3);
        washEllipse(ctx, hx2 + 10.2, hy2 + 2.2, 1.7, 1.4, "#2c2622", 0, i, 0.9);
        ctx.fillStyle = "#e8b84a";
        this.circ(hx2 + 2.4, hy2 - 1.8, 1.35);
        ctx.fill();
        ctx.fillStyle = "#2c2118";
        this.circ(hx2 + 2.7, hy2 - 1.8, 0.62);
        ctx.fill();
        ctx.restore();
      }
    } else {
      // bando armado com tendas e estandarte negro
      for (const [ox0, oy0] of [[-34, 10], [30, 14]] as [number, number][]) {
        const [tx2, ty2] = dryMember(x + ox0, y + oy0);
        const ox = tx2 - x, oy = ty2 - y;
        this.shadow(x + ox, y + oy + 11, 17, 4.4, 0.22);
        ctx.fillStyle = "#6e6258";
        this.poly([[x + ox - 17, y + oy + 11], [x + ox, y + oy - 16], [x + ox + 17, y + oy + 11]]);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = "#3a322a";
        this.poly([[x + ox - 5, y + oy + 11], [x + ox, y + oy - 3], [x + ox + 5, y + oy + 11]]);
        ctx.fill();
      }
      for (let i = 0; i < 6; i++) {
        const [px, py] = dryMember(
          x + (i % 3) * 24 - 24 + Math.sin(this.time * 1.6 + i * 2.2) * 3,
          y + Math.floor(i / 3) * 22 - 16 + Math.abs(Math.sin(this.time * 6.4 + i * 1.9)) * -2.6,
        );
        const stepB = Math.sin(this.time * 6.4 + i * 1.9) * 2.6;
        this.creatureShadow(px, py + 9, 8.4, 3.2, 0.26);
        capsule(ctx, px - 2.4, py + 3, px - 2.4 + stepB, py + 9.4, 3.4, "#3e3430", false);
        capsule(ctx, px + 2.4, py + 3, px + 2.4 - stepB, py + 9.4, 3.4, "#463a34", false);
        washBlob(ctx, [
          [px - 5.8, py - 8.4], [px + 5.8, py - 8.4], [px + 6.8, py + 4.6],
          [px, py + 6.4], [px - 6.8, py + 4.6],
        ], "#55443c", i, 1.4);
        washEllipse(ctx, px, py - 13.2, 4.9, 5.2, "#c9a07a", 0, i + 2, 1.3);
        ctx.fillStyle = "#3a3a44";
        ctx.beginPath();
        ctx.ellipse(px - 0.4, py - 15.2, 5.6, 4.2, -0.1, Math.PI, Math.PI * 2);
        ctx.quadraticCurveTo(px + 3.4, py - 12.6, px - 5.8, py - 13.4);
        ctx.closePath();
        ctx.fill();
        inkOutline(ctx, 1.1, 0.45);
        capsule(ctx, px + 7.2, py + 6.4, px + 9.6, py - 15.6, 2.2, "#8a9098", false);
        washBlob(ctx, [[px + 9.6, py - 19.6], [px + 7.8, py - 14.8], [px + 11.4, py - 14.6]],
          "#c9ccd2", i + 4, 1);
      }
      // estandarte negro
      ctx.strokeStyle = "#3a2c1e";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x, y - 6);
      ctx.lineTo(x, y - 52);
      ctx.stroke();
      const wave = Math.sin(this.time * 5.4) * 3.4;
      ctx.fillStyle = "#2c2c34";
      this.poly([[x, y - 52], [x + 26, y - 46 + wave], [x, y - 38]]);
      ctx.fill();
      ctx.fillStyle = "#b03a2a";
      this.circ(x + 8, y - 45 + wave * 0.4, 3.4);
      ctx.fill();
    }
    // placa de aviso pulsante
    const pulse = 1 + Math.sin(this.time * 4.4) * 0.05;
    const label = `${def.name} · força ${s.threat.strength} · ${s.threat.daysLeft}d`;
    ctx.font = "700 12px Alegreya, Georgia, serif";
    const tw = (ctx.measureText(label).width + 20) * pulse;
    const ly = y - 66;
    ctx.fillStyle = "rgba(122,32,20,0.94)";
    this.rr(x - tw / 2, ly - 11, tw, 22, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,190,150,0.8)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = "#ffe9dc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, x, ly + 0.5);
  }

  // ------------------------------------------------------------ Casa Central
  // Só a clareira da Casa Central vem no mapa — e ela cresce conforme o
  // jogador amplia a casa. Nada de praça, ruas em anel ou bairros prontos:
  // rua é a que o jogador desenha, praça é a que ele calça.
  private drawPlaza(s: GameState, pal: Palette) {
    const ctx = this.ctx;
    const tier = s.tier ?? 0;
    const r = [52, 59, 67, 77, 87, 96][tier] ?? 67;
    ctx.fillStyle = pal.plaza;
    this.ell(capX(), capY() + 8, r, r * 0.9);
    ctx.fill();
    ctx.strokeStyle = "rgba(130,100,62,0.4)";
    ctx.lineWidth = 2;
    this.ell(capX(), capY() + 8, r, r * 0.9);
    ctx.stroke();
    // trilha batida da porta para o sul (o caminho de quem chega)
    ctx.strokeStyle = "rgba(150,118,74,0.5)";
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(capX(), capY() + r * 0.55);
    ctx.quadraticCurveTo(capX() + 6, capY() + r + 26, capX() - 4, capY() + r + 58);
    ctx.stroke();
    // jardim murado nos níveis altos
    if (tier >= 4) {
      ctx.strokeStyle = "rgba(96,140,66,0.75)";
      ctx.lineWidth = 5;
      this.ell(capX(), capY() + 8, r - 9, (r - 9) * 0.9);
      ctx.stroke();
      const cols = ["#e8a8bf", "#f2ead8", "#e8c85a"];
      for (let i = 0; i < 22; i++) {
        const ang = (i / 22) * Math.PI * 2;
        ctx.fillStyle = cols[i % 3] ?? "#e8a8bf";
        this.circ(capX() + Math.cos(ang) * (r - 9), capY() + 8 + Math.sin(ang) * (r - 9) * 0.9, 2.4);
        ctx.fill();
      }
    }
    // MURALHA da vila fortificada: pano de pedra original com
    // ameias, torres de pedra nos cantos
    // e PORTÕES desenhados ao sul (principal, caminho da praça) e ao
    // norte — folhas duplas entreabertas, torres com telhadinho e
    // estandarte. Só visual sobre a muralha existente: a simulação
    // e o pathfinding não mudam (NPC passa onde já passava).
    if (s.buildings.some((b) => b.type === "muralha" && b.built >= 1)) {
      const RX = 172, RY = 160;
      const gateAt = (ang: number, main: boolean) => {
        const gx = capX() + Math.cos(ang) * RX;
        const gy = capY() + Math.sin(ang) * RY;
        const tx = -Math.sin(ang), ty = Math.cos(ang) * (RY / RX);
        const tl = Math.hypot(tx, ty) || 1;
        const ux = tx / tl, uy = ty / tl;
        const half = main ? 21 : 14;
        this.shadow(gx, gy + 9, half + 12, 6, 0.28);
        // torres de pedra dos dois lados do vão
        for (const side of [-1, 1]) {
          const px2 = gx + ux * half * side, py2 = gy + uy * half * side;
          creamWall(ctx, px2 - 9, py2 - 30, 18, 38, "#e6dcc4", false);
          roofSlope(ctx, px2, py2 - 46, py2 - 28, 2, 13,
            "#a85b3a", "terracota");
          ctx.fillStyle = "#3a2c1c";
          ctx.fillRect(px2 - 2.4, py2 - 20, 4.8, 8);
        }
        // arco/travessa sobre o vão + estandarte verde
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 4.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(gx - ux * half, gy - uy * half - 24);
        ctx.quadraticCurveTo(gx, gy - 32, gx + ux * half, gy + uy * half - 24);
        ctx.stroke();
        ctx.fillStyle = "#35702c";
        this.poly([[gx - 6, gy - 31], [gx + 6, gy - 31],
          [gx + 6, gy - 17], [gx, gy - 21], [gx - 6, gy - 17]]);
        ctx.fill();
        ctx.strokeStyle = ORIG.inkLine;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = "#e8b84a";
        this.circ(gx, gy - 26, 2.6);
        ctx.fill();
        // folhas duplas de tábuas com X, entreabertas (vão livre)
        for (const side of [-1, 1]) {
          const hx = gx + ux * (half - 8) * side;
          const hy = gy + uy * (half - 8) * side;
          const open = 0.42; // folha recolhida junto à torre
          const ex = hx - ux * half * 0.62 * side * Math.cos(open)
            + uy * half * 0.3;
          const ey = hy - uy * half * 0.62 * side * Math.cos(open)
            - ux * half * 0.3;
          ctx.fillStyle = "#8a6238";
          this.poly([[hx, hy - 20], [ex, ey - 19], [ex, ey + 7], [hx, hy + 8]]);
          ctx.fill();
          ctx.strokeStyle = ORIG.inkLine;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.strokeStyle = "rgba(84,57,31,0.85)";
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(hx, hy - 18); ctx.lineTo(ex, ey + 5);
          ctx.moveTo(hx, hy + 6); ctx.lineTo(ex, ey - 17);
          ctx.stroke();
          ctx.fillStyle = "#3a2c1c";
          this.circ(hx - ux * 2 * side, hy - 6, 1.9);
          ctx.fill();
        }
        // caminho de pedras atravessando o portão
        ctx.fillStyle = "#c4ad82";
        for (let i = -2; i <= 2; i++) {
          this.ell(gx + Math.cos(ang) * i * 9, gy + Math.sin(ang) * i * 9 + 6,
            6.4, 3, ang);
          ctx.fill();
        }
      };
      // muralha de pedra original em anel, com vãos nos portões
      // sul/norte e ameias quadradinhas no topo do pano
      for (const [a0, a1] of [
        [Math.PI * 0.58, Math.PI * 1.42],
        [Math.PI * 1.58, Math.PI * 2.42],
      ] as const) {
        ctx.strokeStyle = "#8f8678";
        ctx.lineWidth = 11;
        ctx.beginPath();
        ctx.ellipse(capX(), capY(), RX - 2, RY - 2, 0, a0, a1);
        ctx.stroke();
        ctx.strokeStyle = "rgba(90,82,70,0.7)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(capX(), capY(), RX + 2.5, RY + 2.5, 0, a0, a1);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(capX(), capY(), RX - 6.5, RY - 6.5, 0, a0, a1);
        ctx.stroke();
      }
      ctx.fillStyle = "#9a9182";
      for (let i = 0; i < 72; i++) {
        const ang = (i / 72) * Math.PI * 2;
        const dS = Math.abs(Math.atan2(Math.sin(ang - Math.PI / 2),
          Math.cos(ang - Math.PI / 2)));
        const dN = Math.abs(Math.atan2(Math.sin(ang + Math.PI / 2),
          Math.cos(ang + Math.PI / 2)));
        if (dS < 0.17 || dN < 0.11) continue;
        const x = capX() + Math.cos(ang) * (RX - 2);
        const y = capY() + Math.sin(ang) * (RY - 2);
        ctx.fillRect(x - 3.4, y - 9, 6.8, 6.4); // ameia quadrada
      }
      // torres de pedra nos cantos/junções
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.39;
        const x = capX() + Math.cos(ang) * RX, y = capY() + Math.sin(ang) * RY;
        this.shadow(x, y + 9, 13, 4.4, 0.26);
        creamWall(ctx, x - 10, y - 34, 20, 42, "#e6dcc4", false);
        roofSlope(ctx, x, y - 52, y - 32, 2.4, 14.5, "#a85b3a", "terracota");
        ctx.fillStyle = "#3a2c1c";
        ctx.fillRect(x - 2.6, y - 24, 5.2, 9);
        const wave = Math.sin(this.time * 4.6 + i * 1.7) * 2;
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x, y - 50); ctx.lineTo(x, y - 62); ctx.stroke();
        ctx.fillStyle = "#35702c";
        this.poly([[x, y - 62], [x + 15, y - 58.6 + wave], [x, y - 54.4]]);
        ctx.fill();
      }
      gateAt(Math.PI / 2, true);
      gateAt(-Math.PI / 2, false);
    }
  }

  private drawFestival(s?: GameState) {
    const ctx = this.ctx;
    const kind = s?.festival?.kind;
    if (kind === "fogueira") {
      // fogueira alta no meio da praça, faíscas subindo
      for (let i = 0; i < 7; i++) {
        const ang = (i / 7) * Math.PI * 2;
        ctx.strokeStyle = "#5d3d1e";
        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(capX() + Math.cos(ang) * 26, capY() + 16 + Math.sin(ang) * 8);
        ctx.lineTo(capX(), capY() - 6);
        ctx.stroke();
      }
      for (let i = 0; i < 3; i++) {
        const flick = Math.sin(this.time * 9 + i * 2.1) * 4;
        ctx.fillStyle = ["rgba(224,106,44,0.85)", "rgba(240,160,60,0.9)", "rgba(255,217,122,0.95)"][i]!;
        this.ell(capX(), capY() - 14 - i * 12 + flick * 0.4, 17 - i * 4.5, 24 - i * 5);
        ctx.fill();
      }
      for (let i = 0; i < 10; i++) {
        const t = (this.time * 0.35 + i * 0.13) % 1;
        const env = cycleEnvelope(t);
        ctx.fillStyle = `rgba(255,190,90,${(0.9 * env).toFixed(3)})`;
        this.circ(capX() + Math.sin(i * 7 + this.time * 2) * 14 * t,
          capY() - 26 - t * 54, 0.7 + env * 1.2);
        ctx.fill();
      }
    }
    if (kind === "feira" || kind === "colheita" || kind === "solsticio") {
      // barracas / mesas da festa ao redor da praça
      const cols = kind === "colheita" ? ["#c98a2e", "#a85b3a", "#7a9a3f"] : ["#b83a32", "#3f8a8a", "#9d4a72", "#e8b84a"];
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2 + 0.4;
        const x = capX() + Math.cos(ang) * 118, y = capY() + Math.sin(ang) * 104;
        this.creatureShadow(x, y + 10, 20, 5, 0.22);
        washBlob(ctx, [
          [x - 17, y - 2.6], [x + 17, y - 2.6], [x + 16, y + 9.4],
          [x, y + 11], [x - 16, y + 9.4],
        ], "#8a6540", i, 1.4);
        const awnCol = cols[i % cols.length]!;
        washBlob(ctx, [
          [x - 21.4, y - 2.4], [x - 13.4, y - 19.4], [x + 13.4, y - 19.4],
          [x + 21.4, y - 2.4], [x + 14, y - 5.2], [x + 7, y - 2.8],
          [x, y - 5.4], [x - 7, y - 2.8], [x - 14, y - 5.2],
        ], awnCol, i + 2, 1.4);
        ctx.save();
        blobPath(ctx, [
          [x - 21.4, y - 2.4], [x - 13.4, y - 19.4], [x + 13.4, y - 19.4],
          [x + 21.4, y - 2.4], [x, y - 5.4],
        ]);
        ctx.clip();
        ctx.fillStyle = "rgba(250,242,220,0.55)";
        for (const fx of [-12.6, -4.2, 4.2, 12.6]) {
          ctx.beginPath();
          ctx.moveTo(x + fx - 2.2, y - 20);
          ctx.lineTo(x + fx + 2.2, y - 20);
          ctx.lineTo(x + fx + 3.6, y - 1);
          ctx.lineTo(x + fx - 3.6, y - 1);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        ctx.fillStyle = kind === "colheita" ? "#e8b84a" : "#f0e4c8";
        for (let k = 0; k < 4; k++) ctx.fillRect(x - 13.6 + k * 7.5, y + 0.9, 5.2, 5.2);
      }
    }
    {
      const cols = ["#b83a32", "#e8b84a", "#3f8a8a", "#9d4a72"];
      for (let ring = 0; ring < 2; ring++) {
        const rad = ring === 0 ? 72 : 104;
        const n = ring === 0 ? 20 : 30;
        ctx.strokeStyle = "rgba(94,66,38,0.55)";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.ellipse(capX(), capY(), rad, rad * 0.92, 0, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < n; i++) {
          const ang = (i / n) * Math.PI * 2;
          const x = capX() + Math.cos(ang) * rad;
          const y = capY() + Math.sin(ang) * rad * 0.92 + Math.sin(this.time * 4 + i * 1.3) * 2;
          ctx.fillStyle = cols[i % 4] ?? "#e8b84a";
          this.poly([[x - 6, y], [x + 6, y], [x, y + 12]]);
          ctx.fill();
        }
      }
    }
  }

  // Entidades ordenadas pela profundidade (y): quem está "atrás" desenha antes.
  // Entidades visíveis ordenadas por Y, com tudo que o Pixi precisa
  // para assar cada variante uma vez e reutilizar como sprite. O
  // Canvas usa a mesma lista chamando draw() direto.
  private cavesCached(): CaveSite[] {
    const key = `${WORLD.seedText}|${WORLD.sizeId}|${WORLD.start.x},${WORLD.start.y}`;
    if (this.caveCache?.key !== key) this.caveCache = { key, list: caves() };
    return this.caveCache.list;
  }

  // Chave de bake da árvore cacheada nela mesma (só muda a estação):
  // template string nova por árvore/quadro era alocação quente.
  private treeBakeKey(t: Tree, season: number): string {
    if (t.bakeKeySeason === season && t.bakeKey) return t.bakeKey;
    t.bakeKeySeason = season;
    t.bakeKey = `tree|${season}|${t.pine ? 1 : 0}|${t.v > 0.5 ? 1 : 0}`
      + `|${Math.round(t.r / 4)}|${Math.round(t.v * 4)}`;
    return t.bakeKey;
  }

  collectEntities(s: GameState, pal: Palette, selected: string | null): EntSprite[] {
    const ents: EntSprite[] = [];
    const lod = this.entityLod;
    const policy = zoomOutPolicy(this.scale, this.adaptiveQuality().detail);
    // contadores de culling: candidatas examinadas x desenhadas
    let considered = 0;
    let agentsDrawn = 0;
    const forestKeep = 0.3 + clamp((s.forest ?? 80) / 100, 0.12, 1) * 0.7;
    const inRect = (x: number, y: number, r: { x: number; y: number; w: number; h: number }, pad: number) =>
      x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;
    const view = this.viewportWorld();
    // culling justo: margem só para o sprite mais alto (pico/obra
    // ~110 acima do pé); o anel antigo inflava a área coletada ~58%
    const vx0 = view.x - WORLD_OX - 70, vx1 = view.x - WORLD_OX + view.w + 70;
    const vy0 = view.y - WORLD_OY - 112, vy1 = view.y - WORLD_OY + view.h + 56;
    const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    const treeEnt = (t: Tree, kind: string): EntSprite => ({
      kind, x: t.x, y: t.y, sortY: t.y + t.r * 0.7,
      w: t.r * 3, h: t.r * 3.2, anchorFx: 0.46, anchorFy: 0.68,
      key: this.treeBakeKey(t, s.season),
      // balanço e sombra só no LOD perto (longe/médio: sprite parado)
      sway: lod === 2
        ? Math.sin(this.time * 1.15 + t.x * 0.06 + t.y * 0.04) * 0.012 : 0,
      shadowRx: lod >= 1 ? t.r * 1.02 : 0,
      shadowRy: lod >= 1 ? t.r * 0.34 : 0, shadowAlpha: 0.26,
      prepare: () => {
        const prev = this.time;
        // balanço zerado no assado; o Pixi balança o sprite
        this.time = -(t.x * 0.06 + t.y * 0.04) / 1.15;
        return () => { this.time = prev; };
      },
      draw: () => this.drawTree(s, pal, t),
    });
    const seenTrees = new Set<Tree>();
    // Set de derrubadas cacheado: reconstruir do array todo quadro
    // alocava O(derrubadas) mesmo com a câmera parada.
    const felledSrc = s.felledTrees;
    if (!this.felledCache || this.felledCache.src !== felledSrc
      || this.felledCache.len !== (felledSrc?.length ?? 0)) {
      this.felledCache = {
        src: felledSrc, len: felledSrc?.length ?? 0,
        set: new Set(felledSrc ?? []),
      };
    }
    const felled = this.felledCache.set;
    // obstáculos só dos arredores da tela: testar cada árvore contra
    // TODOS os campos/obras do reino era o custo escondido do zoom longe
    const nearFields = s.fields.filter((f) => inRect(f.x + f.w / 2, f.y + f.h / 2,
      { x: vx0, y: vy0, w: vx1 - vx0, h: vy1 - vy0 }, Math.max(f.w, f.h)));
    const nearBuildings = s.buildings.filter((b) => inView(b.x, b.y));
    const nearClearings = (s.clearings ?? []).filter((r) =>
      rectInView(r.x, r.y, r.w, r.h, { x0: vx0, y0: vy0, x1: vx1, y1: vy1 }));
    for (const bucket of this.visibleBuckets(130)) for (const t of bucket.trees) {
      if (seenTrees.has(t)) continue;
      seenTrees.add(t);
      considered += 1;
      if (!inView(t.x, t.y)) continue;
      if (felled.has(treeKey(t.x, t.y))) {
        if (lod === 0) continue; // toco some no longe (miudeza)
        ents.push({
          kind: "stump", x: t.x, y: t.y, sortY: t.y + 6,
          w: 40, h: 34, anchorFx: 0.5, anchorFy: 0.72, key: "stump",
          shadowRx: lod >= 1 ? 11 : 0, shadowRy: lod >= 1 ? 4 : 0,
          shadowAlpha: 0.22,
          draw: () => this.drawStump(t.x, t.y),
        });
        continue;
      }
      if (t.inForest && t.v > forestKeep) continue;
      if (!keepByHash(t.x, t.y, policy.treeKeep)) continue; // zoom out: resto lê no chunk
      if (nearClearings.some((r) => inRect(t.x, t.y, r, 4))) continue;
      if (nearFields.some((f) => inRect(t.x, t.y, f, 6))) continue;
      if (nearBuildings.some((b) => Math.hypot(b.x - t.x, b.y - t.y) < 36)) continue;
      ents.push(treeEnt(t, "tree"));
    }
    for (const sap of s.saplings ?? []) {
      considered += 1;
      if (lod === 0 || !inView(sap.x, sap.y)) continue; // muda some no longe
      ents.push({
        kind: "sapling", x: sap.x, y: sap.y, sortY: sap.y + 4,
        w: 64, h: 76, anchorFx: 0.5, anchorFy: 0.86,
        key: `sapling|${s.season}|${sap.pine ? 1 : 0}|${sap.v > 0.5 ? 1 : 0}|${Math.round(clamp(sap.ageDays / SAPLING_MATURE_DAYS, 0, 1) * 6)}`,
        shadowRx: lod >= 1 ? 10 : 0, shadowRy: lod >= 1 ? 3.4 : 0,
        shadowAlpha: 0.2,
        draw: () => this.drawSapling(s, pal, sap),
      });
    }
    for (const t of s.plantedTrees ?? []) {
      considered += 1;
      if (!inView(t.x, t.y)) continue;
      const tree: Tree = { x: t.x, y: t.y, r: t.r, v: t.v, pine: t.pine, inForest: false };
      ents.push(treeEnt(tree, "planted-tree"));
    }
    for (const f of this.fallingTrees) {
      considered += 1;
      if (!inView(f.x, f.y)) continue;
      const ease = f.t * f.t * (0.55 + 0.45 * f.t);
      const tree: Tree = { x: f.x, y: f.y, r: f.r, v: f.v, pine: f.pine, inForest: true };
      const ent = treeEnt(tree, "falling-tree");
      ent.sortY = f.y + 8;
      ent.rotation = f.dir * ease * 1.42;
      ent.alpha = f.t > 0.82 ? clamp(1 - (f.t - 0.82) / 0.18, 0, 1) : 1;
      ent.sway = 0;
      // no Canvas o tombo gira a partir da base e o toco aparece junto
      ent.draw = () => this.drawFallingTree(s, pal, f);
      ents.push(ent);
    }
    const seenPeaks = new Set<object>();
    for (const bucket of this.visibleBuckets(130)) for (const peak of bucket.peaks) {
      if (seenPeaks.has(peak)) continue;
      seenPeaks.add(peak);
      const [x, y, r] = peak;
      considered += 1;
      if (!inView(x, y)) continue;
      ents.push({
        kind: "peak", x, y, sortY: y + r * 0.55,
        w: r * 2.5, h: r * 1.8, anchorFx: 0.5, anchorFy: 0.64,
        key: `peak|${s.season}|${Math.round(r / 8)}|${Math.abs(Math.round(x + y)) % 3}`,
        shadowRx: lod === 0 ? 0 : r * 0.95, shadowRy: lod === 0 ? 0 : r * 0.2,
        shadowAlpha: 0.2,
        draw: () => this.drawPeak(s, x, y, r),
      });
    }
    // mundo gerado fora do continente: features do plano determinístico
    // do chunk (árvore/pinheiro/pico/rocha/casa de assentamento), só em
    // chunk que a névoa já soltou — além dela nada é gerado nem coletado
    {
      const range = this.visibleChunkRange(90);
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        for (let cx = range.cx0; cx <= range.cx1; cx++) {
          if (!isGeneratedChunk(cx, cy) || !this.chunkRevealed(s, cx, cy)) continue;
          const plan = generatedChunkPlan(s.worldSeed, cx, cy);
          for (const f of plan.features) {
            considered += 1;
            if (!inView(f.x, f.y)) continue;
            if ((f.kind === "arvore" || f.kind === "pinheiro")
              && !keepByHash(f.x, f.y, policy.treeKeep)) continue;
            if (lod === 0 && (f.kind === "arbusto" || f.kind === "junco" || f.kind === "duna")) continue;
            if (nearBuildings.some((b) => Math.hypot(b.x - f.x, b.y - f.y) < 34)) continue;
            if (nearClearings.some((r) => inRect(f.x, f.y, r, 4))) continue;
            if (f.kind === "arvore" || f.kind === "pinheiro") {
              ents.push(treeEnt(
                { x: f.x, y: f.y, r: f.r, v: f.v, pine: f.kind === "pinheiro", inForest: true },
                `gen-tree:${f.kind}`));
            } else if (f.kind === "pico") {
              ents.push({
                kind: "gen-peak", x: f.x, y: f.y, sortY: f.y + f.r * 0.55,
                w: f.r * 2.5, h: f.r * 1.8, anchorFx: 0.5, anchorFy: 0.64,
                key: `peak|${s.season}|${Math.round(f.r / 8)}|${Math.floor(f.v * 3) % 3}`,
                shadowRx: lod === 0 ? 0 : f.r * 0.95, shadowRy: lod === 0 ? 0 : f.r * 0.2,
                shadowAlpha: 0.2,
                draw: () => this.drawPeak(s, f.x, f.y, f.r),
              });
            } else {
              ents.push({
                kind: `gen:${f.kind}`, x: f.x, y: f.y, sortY: f.y + f.r * 0.5,
                w: f.r * 3, h: f.r * 2.6, anchorFx: 0.5, anchorFy: 0.72,
                key: `gen|${f.kind}|${s.season}|${Math.floor(f.v * 4)}|${Math.round(f.r / 6)}`,
                shadowRx: lod >= 1 ? f.r * 0.9 : 0, shadowRy: lod >= 1 ? f.r * 0.3 : 0,
                shadowAlpha: 0.22,
                draw: () => this.drawGeneratedFeature(s, pal, f),
              });
            }
          }
        }
      }
    }
    // cavernas descobertas: Set cacheado por identidade do array
    const cavesSrc = s.cavesFound;
    if (!this.cavesFoundCache || this.cavesFoundCache.src !== cavesSrc
      || this.cavesFoundCache.len !== (cavesSrc?.length ?? 0)) {
      this.cavesFoundCache = {
        src: cavesSrc, len: cavesSrc?.length ?? 0,
        set: new Set(cavesSrc ?? []),
      };
    }
    const cavesFound = this.cavesFoundCache.set;
    for (const node of worldResourceNodes(s)) {
      considered += 1;
      if (nodeHiddenByCave(s, node, cavesFound)) continue; // diamante invisível até descobrir
      if (!inView(node.x, node.y)) continue;
      if (nearBuildings.some((b) => Math.hypot(b.x - node.x, b.y - node.y) < 30)) continue;
      if (nearFields.some((f) => inRect(node.x, node.y, f, 2))) continue;
      const depleted = nodeDepleted(s, node) ? 1 : 0;
      const marked = (s.markedNodes ?? []).includes(node.id) ? 1 : 0;
      if (lod === 0) {
        // longe: marcador colorido com símbolo (uma textura por kind,
        // sem sombra nem detalhe) — igual ao marcador de aldeão/animal
        ents.push({
          kind: `node-marker:${node.kind}`, x: node.x, y: node.y, sortY: node.y + 6,
          w: 44, h: 44, anchorFx: 0.5, anchorFy: 0.66,
          key: `node|marker|${node.kind}|${depleted}|${marked}`,
          draw: () => this.drawNodeMarker(s, node),
        });
        continue;
      }
      ents.push({
        kind: `node:${node.kind}`, x: node.x, y: node.y, sortY: node.y + 8,
        w: 110, h: 110, anchorFx: 0.5, anchorFy: 0.72,
        // sem estação na chave (o desenho do nó não muda com ela): os 15
        // veios novos não multiplicam texturas assadas à toa no Pixi
        key: `node|${node.kind}|${depleted}|${marked}|${Math.abs(Math.round(node.x * 3 + node.y)) % 3}`,
        shadowRx: lod >= 1 ? 20 : 0, shadowRy: lod >= 1 ? 6 : 0,
        shadowAlpha: 0.22,
        draw: () => this.drawResourceNode(s, node),
      });
    }
    // bocas de caverna: SÓ as descobertas entram na cena (antes disso,
    // nenhum sprite, sombra ou marcador entrega a posição)
    for (const cave of this.cavesCached()) {
      considered += 1;
      if (!cavesFound.has(cave.id)) continue;
      if (this.knownCaves && !this.knownCaves.has(cave.id)) this.pendingCaveFx.add(cave.id);
      if (!inView(cave.x, cave.y)) continue;
      if (this.pendingCaveFx.has(cave.id)) {
        this.pendingCaveFx.delete(cave.id);
        this.floatText(cave.x, cave.y - 52, `⛰ ${cave.name} descoberta!`, "#ffe9b8");
        this.burst(cave.x, cave.y - 18, "#d8c9a8");
      }
      const variant = Math.abs(Math.round(cave.x * 3 + cave.y)) % 3;
      if (lod === 0) {
        ents.push({
          kind: "cave-marker", x: cave.x, y: cave.y, sortY: cave.y + 8,
          w: 48, h: 48, anchorFx: 0.5, anchorFy: 0.7,
          key: `cave|marker|${variant}`,
          draw: () => this.drawCave(cave, true),
        });
        continue;
      }
      ents.push({
        kind: "cave", x: cave.x, y: cave.y, sortY: cave.y + 12,
        w: 170, h: 140, anchorFx: 0.5, anchorFy: 0.76,
        key: `cave|${cave.biome}|${variant}`,
        shadowRx: lod >= 1 ? 34 : 0, shadowRy: lod >= 1 ? 9 : 0,
        shadowAlpha: 0.26,
        draw: () => this.drawCave(cave, false),
      });
    }
    this.knownCaves = cavesFound;
    for (const b of s.buildings) {
      considered += 1;
      if (!inView(b.x, b.y)) continue;
      ents.push({
        kind: `building:${b.type}`, x: b.x, y: b.y, sortY: b.y + 26,
        w: 200, h: 200, anchorFx: 0.5, anchorFy: 0.7,
        key: [
          "building", b.type, b.level ?? 1, Math.round(b.built * 10),
          s.season, b.covered ? 1 : 0, b.paused ? 1 : 0, b.priority ? 1 : 0,
          Math.abs(Math.round(b.x + b.y)) % 3,
          // prédios novos animados: balde de tempo quantizado (teto
          // conhecido de texturas), noite p/ lamparina/janela acesa
          buildingAnimBucket(b.type, this.time),
          isNewBuildingType(b.type) && this.isNight() ? "noite" : "dia",
        ].join("|"),
        shadowRx: lod === 0 ? 0 : 34, shadowRy: lod === 0 ? 0 : 9,
        shadowAlpha: 0.26,
        draw: () => this.drawBuilding(s, b, false),
      });
    }
    if (inView(capX(), capY())) {
      ents.push({
        kind: "central", x: capX(), y: capY(), sortY: capY() + 52,
        w: 380, h: 340, anchorFx: 0.5, anchorFy: 0.72,
        key: `central|${s.tier ?? 0}|${s.season}|${s.centralUpgrade ? 1 : 0}`,
        shadowRx: lod === 0 ? 0 : 70, shadowRy: lod === 0 ? 0 : 16,
        shadowAlpha: 0.26,
        draw: () => this.drawCentral(s),
      });
    }
    if (s.buildings.some((b) => b.type === "porto" && b.built >= 1) || s.expedition || s.war) {
      const port = s.buildings.find((b) => b.type === "porto" && b.built >= 1);
      considered += 1;
      // o porto escapava do culling: sprite de 560px nascia em todo quadro
      if (rectInView((port?.x ?? WORLD.seaPoint.x) - 280, 900 - 210, 560, 340,
        { x0: vx0, y0: vy0, x1: vx1, y1: vy1 })) ents.push({
        kind: "port", x: port?.x ?? WORLD.seaPoint.x, y: 900, sortY: 940,
        w: 560, h: 340, anchorFx: 0.5, anchorFy: 0.62,
        key: `port|${s.season}|${s.expedition ? 1 : 0}|${s.war ? 1 : 0}|${Math.round((port?.x ?? 0) / 40)}`,
        draw: () => this.drawPort(s),
      });
    }
    // Aldeões por LOD: longe = marcador (chave só papel+cor: poucas
    // texturas, zero animação), médio = sprite simples sem sombra,
    // perto = detalhe completo. Fora da viewport+anel nem entra aqui —
    // desenho acompanha o simDebt de quem está longe da câmera.
    const equip = Object.values(this.equipTiers).join("");
    for (const a of this.agents) {
      considered += 1;
      if (a.inside) continue;
      if (!inView(a.x, a.y)) continue;
      if (agentsDrawn >= policy.agentCap) continue;
      agentsDrawn += 1;
      if (lod === 0) {
        ents.push({
          kind: `agent-marker:${a.role}`,
          x: a.x, y: a.y, sortY: a.y + 4,
          w: 36, h: 36, anchorFx: 0.5, anchorFy: 0.74,
          key: ["agent", "marker", a.role, a.color, a.skin, a.rank ?? "-"].join("|"),
          draw: () => this.drawAgent(a),
        });
        continue;
      }
      const phaseBucket = Math.round(((a.phase % (Math.PI * 2)) + Math.PI * 2) / (Math.PI / 4)) % 8;
      const mid = lod === 1;
      ents.push({
        kind: `agent:${a.role}:${a.mode}:${a.carry ? "carry" : "tool"}`,
        x: a.x, y: a.y, sortY: a.y + 4,
        w: mid ? 44 : 130, h: mid ? 44 : 120,
        anchorFx: mid ? 0.5 : 0.56, anchorFy: mid ? 0.74 : 0.8,
        key: [
          "agent", mid ? "mid" : "near", a.role, a.mode, a.dir,
          a.color, a.skin, a.hair, a.pants, a.hairStyle,
          a.beard ? 1 : 0, a.dress ? 1 : 0, a.apron ? 1 : 0,
          Math.round(a.heightK * 5), Math.round(a.buildK * 5),
          a.carry ? a.carryKind ?? "carry" : "-", phaseBucket,
          a.emoteT > 0 ? a.emote : "-", equip,
          a.rank ?? "-", a.ageKind,
          a.role === "soldado" && this.isNight() ? "tocha" : "-",
          a.taskLabel.includes("dormindo") && a.mode !== "walk" ? "sleep" : "-",
          mid ? "-" : agentPoseToken(a.taskLabel),
          agentWeatherToken(a.role, this.weatherVis, lod),
        ].join("|"),
        shadowRx: 10, shadowRy: 3.6, shadowAlpha: 0.3,
        prepare: () => {
          const prev = a.phase;
          a.phase = phaseBucket * (Math.PI / 4);
          return () => { a.phase = prev; };
        },
        draw: () => this.drawAgent(a),
      });
    }
    // batedores saindo/voltando e ladrão noturno (só com sinal do
    // estado): entidades assáveis com fase quantizada, teto pequeno
    // 4 baldes com fase no centro do balde: quadros vizinhos diferem
    // o mínimo e o seed NÃO entra na fase (senão batedores com a
    // mesma chave herdariam a pose assada de outro)
    const scoutPose = poseBucketPhase(this.time, 4, 4);
    const thiefPose = poseBucketPhase(this.time, 6.4, 4, 0.37);
    for (const scout of this.scoutPlacements(s)) {
      considered += 1;
      if (!inView(scout.x, scout.y)) continue;
      ents.push({
        kind: "scout", x: scout.x, y: scout.y, sortY: scout.y + 4,
        w: 72, h: 72, anchorFx: 0.5, anchorFy: 0.8,
        key: `scout|${lod}|${scout.dir}|${scoutPose.bucket}`,
        shadowRx: lod >= 1 ? 10 : 0, shadowRy: lod >= 1 ? 3.6 : 0,
        shadowAlpha: 0.3,
        draw: () => this.drawScoutFigure(
          scout.x, scout.y, scout.dir, scoutPose.phase,
        ),
      });
    }
    if (this.thiefPos && inView(this.thiefPos.x, this.thiefPos.y)) {
      considered += 1;
      const tp = this.thiefPos;
      const thiefDir: 1 | -1 = Math.cos(this.time * 0.11) >= 0 ? 1 : -1;
      ents.push({
        kind: "thief", x: tp.x, y: tp.y, sortY: tp.y + 4,
        w: 72, h: 72, anchorFx: 0.5, anchorFy: 0.8,
        key: `thief|${lod}|${thiefDir}|${thiefPose.bucket}`,
        shadowRx: lod >= 1 ? 10 : 0, shadowRy: lod >= 1 ? 3.6 : 0,
        shadowAlpha: 0.34,
        draw: () => this.drawScoutFigure(
          tp.x, tp.y, thiefDir, thiefPose.phase, true,
        ),
      });
    }
    this.drawStats.entitiesTotal = considered;
    this.drawStats.entitiesDrawn = ents.length;
    this.drawStats.agentsTotal = this.agents.length;
    this.drawStats.agentsDrawn = agentsDrawn;
    void selected;
    // ordenação por Y no núcleo Rust (scene collect com tudo forçado:
    // culling/caps já aconteceram acima; aqui é só o sort estável em
    // lote, double-buffer). Sem WASM, sort do JS idêntico.
    if (wasmReady() && ents.length > 24) {
      const n = ents.length;
      if (this.sceneSortY.length < n) {
        const cap = Math.max(n, this.sceneSortY.length * 2);
        this.sceneSortX = new Float32Array(cap);
        this.sceneSortY = new Float32Array(cap);
        this.sceneSortKind = new Uint8Array(cap);
        this.sceneSortFlags = new Uint8Array(cap);
      }
      for (let i = 0; i < n; i++) {
        this.sceneSortX[i] = ents[i]!.x;
        this.sceneSortY[i] = ents[i]!.sortY;
        this.sceneSortKind[i] = 0;
        this.sceneSortFlags[i] = SCENE_FLAG_FORCE;
      }
      this.sceneSortCaps[0] = n;
      const r = wasmSceneCollect({
        x: this.sceneSortX, y: this.sceneSortY,
        kind: this.sceneSortKind, flags: this.sceneSortFlags,
        count: n,
        view: { x0: -1e9, y0: -1e9, x1: 1e9, y1: 1e9 },
        caps: this.sceneSortCaps, keep: this.sceneSortKeep,
      });
      if (r && r.total === n) {
        const sorted = new Array<EntSprite>(n);
        for (let i = 0; i < n; i++) sorted[i] = ents[r.indices[i]!]!;
        return sorted;
      }
    }
    ents.sort((p, q) => p.sortY - q.sortY);
    return ents;
  }

  private drawEntities(s: GameState, pal: Palette, selected: string | null) {
    const ents = this.collectEntities(s, pal, selected);
    for (const e of ents) {
      this.ctx.save();
      try {
        // obra selecionada ganha o destaque no desenho direto
        if (e.kind.startsWith("building:") && selected) {
          const b = s.buildings.find(
            (x) => x.slotId === selected && x.x === e.x && x.y === e.y,
          );
          if (b) this.drawBuilding(s, b, true);
          else e.draw();
        } else {
          e.draw();
        }
      } catch (err) {
        this.logSection(`entity:${e.kind}`, err);
      } finally {
        this.ctx.restore();
      }
    }
    if (selected?.startsWith("npc:")) {
      const a = this.agents.find((x) => x.id === selected.slice(4) && !x.inside);
      if (a) {
        const ctx = this.ctx;
        ctx.strokeStyle = "#e8b84a";
        ctx.lineWidth = 2.6 * this.nearStrokeK();
        ctx.setLineDash([6, 5]);
        ctx.lineDashOffset = -this.time * 30;
        ctx.beginPath();
        ctx.ellipse(a.x, a.y + 3, 15 + Math.sin(this.time * 4) * 1.6, 7.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        // setinha sobre a cabeça
        ctx.fillStyle = "#e8b84a";
        const bob = Math.sin(this.time * 4) * 2.4;
        this.poly([[a.x - 5, a.y - 30 + bob], [a.x + 5, a.y - 30 + bob], [a.x, a.y - 21 + bob]]);
        ctx.fill();
      }
    }
    if (selected?.startsWith("node:")) {
      const node = worldResourceNodes(s).find((n) => n.id === selected.slice(5));
      if (node && !nodeHiddenByCave(s, node)) {
        const ctx = this.ctx;
        ctx.strokeStyle = "#e8b84a";
        ctx.lineWidth = 2.8 * this.nearStrokeK();
        ctx.setLineDash([7, 5]);
        ctx.lineDashOffset = -this.time * 30;
        ctx.beginPath();
        ctx.ellipse(node.x, node.y + 4, 24 + Math.sin(this.time * 4) * 1.8, 13, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (selected?.startsWith("cave:")) {
      const cave = this.cavesCached().find((c) => c.id === selected.slice(5));
      if (cave && (s.cavesFound ?? []).includes(cave.id)) {
        const ctx = this.ctx;
        ctx.strokeStyle = "#e8b84a";
        ctx.lineWidth = 3 * this.nearStrokeK();
        ctx.setLineDash([8, 6]);
        ctx.lineDashOffset = -this.time * 30;
        ctx.beginPath();
        ctx.ellipse(cave.x, cave.y + 6, 40 + Math.sin(this.time * 4) * 2, 20, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (selected === "central") {
      const ctx = this.ctx;
      const r = [52, 59, 67, 77, 87, 96][s.tier ?? 0] ?? 67;
      ctx.strokeStyle = "#e8b84a";
      ctx.lineWidth = 3.4;
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = -this.time * 36;
      ctx.beginPath();
      ctx.ellipse(capX(), capY() + 6, r + 8, (r + 8) * 0.9, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // prévia fantasma da obra escolhida no menu de construção
    if (this.ghost) {
      const ctx = this.ctx;
      const g = this.ghost;
      // ao construir, o raio de abastecimento aparece (sem ocupar a
      // tela o tempo todo): depósito mostra o raio que vai criar
      for (const src of supplySources(s)) {
        ctx.strokeStyle = "rgba(245,214,140,0.55)";
        ctx.lineWidth = 2.2;
        ctx.setLineDash([9, 8]);
        ctx.lineDashOffset = -this.time * 16;
        this.circ(src.x, src.y, src.r);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const depotR = g.type === "patio" ? 310 : g.type === "armazem" ? 280 : 0;
      if (depotR > 0) {
        ctx.fillStyle = g.valid ? "rgba(143,191,90,0.13)" : "rgba(224,106,74,0.13)";
        this.circ(g.x, g.y, depotR);
        ctx.fill();
        ctx.strokeStyle = g.valid ? "rgba(143,191,90,0.8)" : "rgba(224,106,74,0.8)";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([10, 7]);
        this.circ(g.x, g.y, depotR);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.save();
      ctx.globalAlpha = 0.72;
      this.drawBuilding(s, { slotId: "__ghost", type: g.type, x: g.x, y: g.y, built: 1, level: 1 }, false);
      ctx.restore();
      if (!g.valid) {
        ctx.strokeStyle = "rgba(224,90,60,0.95)";
        ctx.lineWidth = 4 * this.nearStrokeK();
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(g.x - 10, g.y - 10); ctx.lineTo(g.x + 10, g.y + 10);
        ctx.moveTo(g.x + 10, g.y - 10); ctx.lineTo(g.x - 10, g.y + 10);
        ctx.stroke();
      }
      ctx.strokeStyle = g.valid ? "#8fbf5a" : "#e06a4a";
      ctx.fillStyle = g.valid ? "rgba(143,191,90,0.16)" : "rgba(224,106,74,0.2)";
      ctx.lineWidth = 3 * this.nearStrokeK();
      ctx.setLineDash([9, 6]);
      ctx.lineDashOffset = -this.time * 30;
      this.rr(g.x - 32, g.y - 26, 64, 55, 8);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      // mira no cruzamento de snap: com a grade ligada, o ghost encaixa
      // exatamente aqui (válido verde / inválido vermelho)
      if (this.buildGrid) {
        const snapped = snapToBuildGrid(g.x, g.y, capX(), capY());
        ctx.strokeStyle = g.valid ? "#8fbf5a" : "#e06a4a";
        ctx.lineWidth = 2.2 * this.nearStrokeK();
        ctx.beginPath();
        ctx.moveTo(snapped.x - 11, snapped.y); ctx.lineTo(snapped.x + 11, snapped.y);
        ctx.moveTo(snapped.x, snapped.y - 11); ctx.lineTo(snapped.x, snapped.y + 11);
        ctx.stroke();
        ctx.fillStyle = "rgba(255,243,214,0.95)";
        this.circ(snapped.x, snapped.y, 3.4);
        ctx.fill();
      }
    }
  }

  private drawPeak(s: GameState, x: number, y: number, r: number) {
    // montanha de blocos: pirâmide em degraus quadrados, neve no topo
    const ctx = this.ctx;
    this.shadow(x, y + r * 0.52, r * 0.95, r * 0.2, 0.2);
    const layers = 6;
    const baseY = y + r * 0.55, topY = y - r * 0.92;
    for (let i = 0; i < layers; i++) {
      const t = i / layers;
      const w = r * 2 * (1 - t * 0.82);
      const ly = baseY - (baseY - topY) * ((i + 1) / layers);
      const lh = (baseY - topY) / layers + 1;
      const snow = s.season === 3 ? i >= layers - 2 : i >= layers - 1;
      const col = snow ? "#f2f0e4" : i % 2 ? "#9a8f7c" : "#a89c88";
      this.box(x - w / 2, ly, w, lh, col, 4);
      // cascalho quadradinho no degrau
      const sr = mulberry(Math.floor(x * 3 + y * 7 + i * 13));
      ctx.fillStyle = "rgba(90,80,64,0.35)";
      for (let k = 0; k < 3; k++) {
        ctx.fillRect(x - w / 2 + sr() * (w - 8), ly + 2 + sr() * Math.max(2, lh - 6), 4.6, 3.4);
      }
    }
  }

  private drawStump(x: number, y: number) {
    const ctx = this.ctx;
    this.shadow(x + 3, y + 5, 11, 4, 0.22);
    ctx.fillStyle = "#7a5a38";
    ctx.fillRect(x - 6, y - 3, 12, 8);
    ctx.fillStyle = "#c9a86a";
    ctx.fillRect(x - 6, y - 5, 12, 3.4);
    ctx.strokeStyle = "rgba(94,66,38,0.8)";
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 3.6, y - 4.4, 7.2, 2.2);
    // brotinho teimoso no toco velho
    ctx.fillStyle = "#7ab84a";
    ctx.fillRect(x + 3.4, y - 9, 3.4, 4.4);
  }

  private drawSapling(s: GameState, pal: Palette, sap: { x: number; y: number; ageDays: number; pine: boolean; v: number }) {
    // estágios: broto → muda → arvoreta, pelas estações até adulta
    const ctx = this.ctx;
    const k = clamp(sap.ageDays / SAPLING_MATURE_DAYS, 0.06, 1);
    const h = 7 + k * 26;
    this.shadow(sap.x + 2, sap.y + 3, 5 + k * 8, 2.4 + k * 2.4, 0.2);
    ctx.fillStyle = "#6e4f30";
    ctx.fillRect(sap.x - 1.6, sap.y - h * 0.42, 3.2, h * 0.46);
    const col = sap.pine ? pal.pine : (sap.v > 0.5 ? pal.tree : pal.tree2);
    const w = 8 + k * 22;
    this.box(sap.x - w / 2, sap.y - h, w, h * 0.62, mixColor(col, "#e8f2b0", 0.22), 3);
    if (k > 0.45) this.box(sap.x - w * 0.34, sap.y - h - h * 0.3, w * 0.68, h * 0.4, col, 3);
    if (s.season === 0 && k < 0.3) {
      ctx.fillStyle = "#f2d06b";
      ctx.fillRect(sap.x - 1.6, sap.y - h - 4.6, 3.2, 3.2); // florzinha da primavera
    }
  }

  private drawFallingTree(s: GameState, pal: Palette, f: { x: number; y: number; r: number; pine: boolean; v: number; dir: number; t: number }) {
    // tomba girando a partir da base, acelera no fim e some no chão
    const ctx = this.ctx;
    const ease = f.t * f.t * (0.55 + 0.45 * f.t);
    const angle = f.dir * ease * 1.42;
    ctx.save();
    ctx.globalAlpha = f.t > 0.82 ? clamp(1 - (f.t - 0.82) / 0.18, 0, 1) : 1;
    ctx.translate(f.x, f.y + f.r * 0.72);
    ctx.rotate(angle);
    ctx.translate(-f.x, -(f.y + f.r * 0.72));
    this.drawTree(s, pal, { x: f.x, y: f.y, r: f.r, v: f.v, pine: f.pine, inForest: true });
    ctx.restore();
    this.drawStump(f.x, f.y + f.r * 0.55);
  }

  private drawTree(s: GameState, pal: Palette, t: Tree) {
    // árvore de blocos estilo Minecraft: tronco quadrado e copa em cubos
    // empilhados (pinheiro em degraus), balançando de leve com o vento
    const ctx = this.ctx;
    // tronco balança a cada machadada de quem está derrubando esta árvore
    const beingChopped = this.agents.some((a) => a.mode === "work" && a.treeJob
      && Math.round(a.treeJob.x) === Math.round(t.x) && Math.round(a.treeJob.y) === Math.round(t.y));
    const sway = Math.sin(this.time * 1.15 + t.x * 0.06 + t.y * 0.04) * 1.3
      + (beingChopped ? Math.sin(this.time * 11) * 2.1 : 0);
    this.shadow(t.x + t.r * 0.18, t.y + t.r * 0.78, t.r * 1.02, t.r * 0.34, 0.26);
    // tronco quadrado com veio
    ctx.fillStyle = "#6e4f30";
    ctx.fillRect(t.x - 3, t.y - t.r * 0.1, 6, t.r * 0.92);
    ctx.fillStyle = "#54391f";
    ctx.fillRect(t.x + 1.2, t.y - t.r * 0.1, 1.8, t.r * 0.92);
    ctx.fillStyle = "rgba(255,240,205,0.3)";
    ctx.fillRect(t.x - 3, t.y - t.r * 0.1, 1.6, t.r * 0.92);
    if (t.pine) {
      const col = pal.pine;
      for (let i = 0; i < 4; i++) {
        const w = t.r * (2.15 - i * 0.46);
        const yy = t.y + t.r * 0.34 - i * t.r * 0.52;
        this.box(t.x - w / 2 + sway * i * 0.4, yy - t.r * 0.42, w, t.r * 0.46,
          i === 3 ? mixColor(col, "#ffffff", 0.14) : mixColor(col, "#16301f", i * 0.1), 4);
      }
      if (s.season === 3) {
        ctx.fillStyle = "rgba(248,250,252,0.75)";
        ctx.fillRect(t.x - t.r * 0.42 + sway * 1.2, t.y - t.r * 1.72, t.r * 0.84, 4.4);
      }
      return;
    }
    const base = t.v > 0.5 ? pal.tree : pal.tree2;
    const dark = mixColor(base, "#1e4020", 0.38);
    const light = mixColor(base, "#e8f2b0", 0.26);
    const cx = t.x + sway;
    // copa: cubo grande embaixo, cubo médio, cubo de luz no topo
    this.box(cx - t.r * 1.02, t.y - t.r * 1.06, t.r * 2.04, t.r * 1.3, dark, 5);
    this.box(cx - t.r * 0.86, t.y - t.r * 1.52, t.r * 1.72, t.r * 1.1, base, 5);
    this.box(cx - t.r * 0.56, t.y - t.r * 1.94, t.r * 1.12, t.r * 0.78, light, 5);
    // pontinhos de folha quadrados
    const seedR = mulberry(Math.floor(t.x * 13 + t.y * 7));
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = seedR() > 0.5 ? "rgba(240,248,200,0.4)" : "rgba(24,52,26,0.35)";
      const px = cx - t.r * 0.85 + seedR() * t.r * 1.7;
      const py = t.y - t.r * 1.8 + seedR() * t.r * 1.5;
      ctx.fillRect(px, py, 3.6, 3.6);
    }
    const fruit = s.season === 0 && t.v > 0.7 ? "#f0b8cc"
      : s.season === 1 && t.v > 0.62 ? "#d94f3d"
      : s.season === 2 && t.v > 0.55 ? "#d97a36" : null;
    if (fruit) {
      ctx.fillStyle = fruit;
      for (let i = 0; i < 7; i++) {
        const ang = i * 0.92 + t.v * 7;
        ctx.fillRect(cx + Math.cos(ang) * t.r * 0.8 - 2.4, t.y - t.r * 1.05 + Math.sin(ang) * t.r * 0.62 - 2.4, 4.8, 4.8);
      }
    }
    if (s.season === 3) {
      ctx.fillStyle = "rgba(248,250,252,0.65)";
      ctx.fillRect(cx - t.r * 0.56, t.y - t.r * 2.02, t.r * 1.12, 5);
    }
  }

  // Feature de chunk gerado: bloco quadrado como o resto do atlas —
  // rocha, arbusto, junco, duna e casa de assentamento (parede+telhado
  // em degraus, janela acesa à noite via drawHouse).
  private drawGeneratedFeature(s: GameState, pal: Palette, f: GeneratedFeature) {
    const ctx = this.ctx;
    if (f.kind === "casa-assentamento") {
      this.drawHouse({
        x: f.x, y: f.y, w: f.r * 2.1, v: f.v,
        roof: f.v > 0.66 ? "#8a4a34" : f.v > 0.33 ? "#6e5a44" : "#7a3f30",
      });
      return;
    }
    if (f.kind === "rocha") {
      this.box(f.x - f.r * 0.8, f.y - f.r * 0.7, f.r * 1.6, f.r * 1.1,
        f.v > 0.5 ? "#8d8578" : "#7c7466", 4);
      this.box(f.x - f.r * 0.45, f.y - f.r * 1.15, f.r * 0.9, f.r * 0.6, "#9a9284", 3);
      return;
    }
    if (f.kind === "duna") {
      ctx.fillStyle = "rgba(226,196,138,0.85)";
      ctx.beginPath();
      ctx.ellipse(f.x, f.y, f.r * 1.5, f.r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(190,154,92,0.7)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y - 2, f.r * 1.1, f.r * 0.3, 0, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();
      return;
    }
    if (f.kind === "junco") {
      ctx.strokeStyle = "#5a7a44";
      ctx.lineWidth = 2.4;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(f.x + i * 4, f.y + 4);
        ctx.quadraticCurveTo(f.x + i * 5, f.y - f.r * 0.7,
          f.x + i * 6.5, f.y - f.r * 1.25);
        ctx.stroke();
      }
      ctx.fillStyle = "#8a6a3c";
      ctx.fillRect(f.x - 2, f.y - f.r * 1.3, 4, 9);
      return;
    }
    // arbusto: cubos de folha como a copa, em miniatura
    const base = f.v > 0.5 ? pal.tree : pal.tree2;
    this.box(f.x - f.r * 0.85, f.y - f.r * 0.75, f.r * 1.7, f.r * 0.95,
      mixColor(base, "#1e4020", 0.3), 3);
    this.box(f.x - f.r * 0.55, f.y - f.r * 1.1, f.r * 1.1, f.r * 0.65, base, 3);
    if (s.season === 1 && f.v > 0.6) {
      ctx.fillStyle = "#c94f5e";
      ctx.fillRect(f.x - f.r * 0.4, f.y - f.r * 0.8, 4, 4);
      ctx.fillRect(f.x + f.r * 0.25, f.y - f.r * 0.55, 4, 4);
    }
  }

  private drawHouse(h: House) {
    // casinha de blocos: parede quadrada, telhado em degraus, porta e
    // janela quadradas (janela acesa à noite), chaminé com fumaça
    const ctx = this.ctx;
    const w = h.w, d = w * 0.78;
    this.shadow(h.x + 3, h.y + d * 0.52, w * 0.56, 6.5, 0.28);
    this.box(h.x - w / 2 + 2, h.y + d * 0.16, w - 4, d * 0.4, h.v > 0.5 ? "#f0e2c2" : "#e6d2a8", 3);
    // telhado em três degraus de bloco
    const top = h.y - d * 0.66;
    this.box(h.x - w / 2 - 4, top + d * 0.52, w + 8, d * 0.3, mixColor(h.roof, "#5d3420", 0.16), 4);
    this.box(h.x - w * 0.42, top + d * 0.28, w * 0.84, d * 0.3, h.roof, 4);
    this.box(h.x - w * 0.3, top + d * 0.04, w * 0.6, d * 0.3, mixColor(h.roof, "#ffffff", 0.1), 4);
    // telhas quadradinhas
    ctx.fillStyle = "rgba(90,48,28,0.3)";
    for (let i = 0; i < 5; i++) ctx.fillRect(h.x - w / 2 + 4 + i * (w / 5), top + d * 0.6, 5, 4);
    // porta e janela quadradas
    ctx.fillStyle = "#6e4a2c";
    ctx.fillRect(h.x - 4.6, h.y + d * 0.28, 9.2, d * 0.28);
    ctx.fillStyle = "#e8b84a";
    ctx.fillRect(h.x + 2.4, h.y + d * 0.4, 2.2, 2.2);
    const nightGlow = this.isNight() ? 1 : 0.55;
    ctx.fillStyle = `rgba(255,214,120,${nightGlow})`;
    ctx.fillRect(h.x + w * 0.24, h.y + d * 0.3, 8.4, 8.4);
    ctx.strokeStyle = "rgba(110,74,44,0.8)";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(h.x + w * 0.24, h.y + d * 0.3, 8.4, 8.4);
    ctx.beginPath();
    ctx.moveTo(h.x + w * 0.24 + 4.2, h.y + d * 0.3); ctx.lineTo(h.x + w * 0.24 + 4.2, h.y + d * 0.3 + 8.4);
    ctx.stroke();
    // quintal em quadradinhos: canteiro, pedras do caminho e lenha
    ctx.fillStyle = "#4f7f3e";
    ctx.fillRect(h.x - w * 0.44, h.y + d * 0.58, 20, 7);
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = ["#e08aa0", "#e8b84a", "#f2ead8"][i % 3]!;
      ctx.fillRect(h.x - w * 0.42 + i * 3.4, h.y + d * 0.54 - (i % 2) * 2.4, 3, 3);
    }
    ctx.fillStyle = "#c4ad82";
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(h.x - 5 + (i % 2 ? 3 : -3), h.y + d * 0.6 + i * 5, 10 - i * 1.4, 3.6);
    }
    if (h.v <= 0.42) {
      for (let i = 0; i < 3; i++) {
        this.box(h.x + w / 2 + 1 + (i % 2) * 7, h.y + d * 0.42 - Math.floor(i / 2) * 7,
          6.4, 6.4, "#7a5230", 2);
        ctx.fillStyle = "#c9a86a";
        ctx.fillRect(h.x + w / 2 + 2.6 + (i % 2) * 7, h.y + d * 0.42 - Math.floor(i / 2) * 7 + 1.6, 3.2, 3.2);
      }
    }
    if (h.v > 0.42) {
      ctx.fillStyle = "#9a8a76";
      ctx.fillRect(h.x + w * 0.26, top + d * 0.1, 7.4, 12);
      ctx.fillStyle = "#7d7260";
      ctx.fillRect(h.x + w * 0.26 + 4.6, top + d * 0.1, 2.8, 12);
      this.inkSmoke(h.x + w * 0.26 + 3.5, top + d * 0.06, h.v, 3, 1);
    }
  }

  private drawBuilding(s: GameState, b: GameState["buildings"][number], isSelected: boolean) {
    const ctx = this.ctx;
    // obras menores em relação ao mundo maior: a paisagem manda, a casa
    // ocupa um pedaço menor dela (o toque continua generoso na interface)
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.scale(0.94, 0.94);
    ctx.translate(-b.x, -b.y);
    const def = buildingById(b.type);
    const roof = originalRoofOf(b.type, def?.roof ?? "#a85b3a");
    const forgeChain = b.type === "forja" || b.type === "ferraria" || b.type === "fundicao";
    const levelScale = b.type === "casa" ? [0, 0.88, 1.04, 1.22][b.level ?? 1] ?? 1
      : forgeChain ? [0, 1, 1.07, 1.14][b.level ?? 1] ?? 1 : 1;
    const w = Math.round((b.type === "poco" || b.type === "espantalho" || b.type === "colmeia" ? 40
      : b.type === "composteira" || b.type === "caixa-entregas" ? 48
      : b.type === "casa" ? 58
      : b.type === "fazenda-galpao" ? 86
      : b.type === "estabulo" ? 80
      : b.type === "fundicao" ? 76
      : b.type === "centro-treinamento" ? 94
      : b.type === "praca-fonte" ? 88
      : b.type === "portao-muralha" ? 88
      : b.type === "escola" ? 74
      : b.type === "torre-vigia" ? 58 : 66) * levelScale);
    const h = Math.round((b.type === "poco" || b.type === "espantalho" || b.type === "colmeia" ? 36
      : b.type === "composteira" || b.type === "caixa-entregas" ? 40
      : b.type === "casa" ? 46
      : b.type === "fazenda-galpao" ? 56
      : b.type === "centro-treinamento" ? 58
      : b.type === "praca-fonte" ? 56
      : b.type === "portao-muralha" ? 66
      : b.type === "escola" ? 54
      : b.type === "fundicao" || b.type === "estabulo" ? 54 : 50) * levelScale);
    this.shadow(b.x, b.y + h / 2 + 4, w / 2 + 3, 8.4, 0.24);
    if (b.built < 1) {
      // OBRA VIVA, em etapas que se leem de longe:
      //  0–18% fundação de pedra e terra mexida
      // 18–45% esqueleto de madeira (postes e vigas)
      // 45–72% paredes subindo fiada a fiada, com vão de porta/janela
      // 72–100% telhado fechando água por água, andaime ainda de pé
      const p = clamp(b.built, 0, 1);
      const baseY = b.y + h / 2;
      const wallTop = b.y - h / 2 + 12;
      // terra mexida ao redor do canteiro, com borda suave
      const dirt = ctx.createRadialGradient(b.x, b.y + 6, 8, b.x, b.y + 6, w * 0.95);
      dirt.addColorStop(0, "rgba(166,128,82,0.55)");
      dirt.addColorStop(0.72, "rgba(166,128,82,0.28)");
      dirt.addColorStop(1, "rgba(166,128,82,0)");
      ctx.fillStyle = dirt;
      this.ell(b.x, b.y + 8, w * 0.95, h * 0.78);
      ctx.fill();
      // fundação de pedra
      ctx.fillStyle = "#b8a888";
      this.rr(b.x - w / 2 - 2, baseY - 9, w + 4, 11, 3);
      ctx.fill();
      ctx.strokeStyle = "rgba(96,84,64,0.6)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = "rgba(120,108,88,0.8)";
      for (let i = 0; i < 6; i++) {
        this.ell(b.x - w / 2 + 7 + i * ((w - 14) / 5), baseY - 3.6, 5.4, 3.2);
        ctx.fill();
      }
      if (p < 0.2) {
        // estacas e corda marcando o lote
        ctx.strokeStyle = "rgba(240,230,205,0.9)";
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        this.rr(b.x - w / 2, b.y - h / 2, w, h, 4);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#7d5a36";
        for (const [px, py] of [[-w / 2, -h / 2], [w / 2, -h / 2], [-w / 2, h / 2], [w / 2, h / 2]] as [number, number][]) {
          this.rr(b.x + px - 2, b.y + py - 8, 4, 10, 1.6);
          ctx.fill();
        }
      }
      // esqueleto de madeira (some conforme a parede cobre)
      const frameK = clamp((p - 0.14) / 0.3, 0, 1);
      if (frameK > 0) {
        const postTop = baseY - (baseY - wallTop) * frameK;
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 4;
        ctx.lineCap = "round";
        for (const px of [-w / 2 + 3, -w / 6, w / 6, w / 2 - 3]) {
          ctx.beginPath();
          ctx.moveTo(b.x + px, baseY - 4);
          ctx.lineTo(b.x + px, postTop);
          ctx.stroke();
        }
        if (frameK > 0.55) {
          ctx.lineWidth = 3.4;
          ctx.beginPath();
          ctx.moveTo(b.x - w / 2 - 2, postTop + 2);
          ctx.lineTo(b.x + w / 2 + 2, postTop + 2);
          ctx.stroke();
          // caibros do telhado esperando telha
          ctx.lineWidth = 2.6;
          for (let i = -2; i <= 2; i++) {
            ctx.beginPath();
            ctx.moveTo(b.x + i * (w / 5), wallTop + 2);
            ctx.lineTo(b.x + i * (w / 9), wallTop - 15);
            ctx.stroke();
          }
        }
      }
      // paredes fiada a fiada
      const wallK = clamp((p - 0.42) / 0.32, 0, 1);
      if (wallK > 0) {
        const wh = (baseY - 6 - wallTop) * wallK;
        ctx.fillStyle = ORIG.wallCream;
        this.rr(b.x - w / 2, baseY - 6 - wh, w, wh, 4);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        // fiadas: linhas de tijolo/adobe subindo
        ctx.strokeStyle = "rgba(150,118,78,0.4)";
        ctx.lineWidth = 1.3;
        const rows = Math.floor(wh / 7);
        for (let i = 1; i <= rows; i++) {
          const yy = baseY - 6 - i * 7;
          ctx.beginPath();
          ctx.moveTo(b.x - w / 2 + 2, yy);
          ctx.lineTo(b.x + w / 2 - 2, yy);
          ctx.stroke();
        }
        // vão da porta e da janela, ainda sem folha
        if (wallK > 0.45) {
          ctx.fillStyle = "#5d4630";
          this.rr(b.x - 6, baseY - 24, 12, 18, 5);
          ctx.fill();
        }
        if (wallK > 0.75) {
          ctx.fillStyle = "#8a7452";
          this.rr(b.x - w / 2 + 8, b.y + 2, 9, 9, 2);
          ctx.fill();
          this.rr(b.x + w / 2 - 17, b.y + 2, 9, 9, 2);
          ctx.fill();
        }
        // topo irregular da parede em construção
        ctx.fillStyle = "#e2d0a4";
        const seedR = mulberry(Math.floor(b.x * 3 + b.y * 5));
        for (let i = 0; i < 7; i++) {
          const bx = b.x - w / 2 + 5 + i * ((w - 10) / 6);
          this.rr(bx - 4.4, baseY - 6 - wh - 2.6 - seedR() * 2.6, 8.8, 5, 1.6);
          ctx.fill();
        }
      }
      // telhado fechando: água de trás primeiro, frente depois
      const roofK = clamp((p - 0.7) / 0.3, 0, 1);
      if (roofK > 0) {
        const ridgeY = wallTop - 16;
        const eaveY = wallTop + 5;
        const backK = clamp(roofK * 1.7, 0, 1);
        ctx.fillStyle = mixColor(roof, "#5d3420", 0.3);
        this.poly([
          [b.x - (w / 2 + 5) * backK, eaveY - 7 * backK],
          [b.x - 12 * backK, ridgeY],
          [b.x + 12 * backK, ridgeY],
          [b.x + (w / 2 + 5) * backK, eaveY - 7 * backK],
        ]);
        ctx.fill();
        const frontK = clamp((roofK - 0.35) / 0.65, 0, 1);
        if (frontK > 0) {
          ctx.fillStyle = roof;
          const fy = ridgeY + (eaveY - ridgeY) * frontK;
          const fw = 12 + (w / 2 + 5 - 12) * frontK;
          this.poly([
            [b.x - fw, fy], [b.x - 12, ridgeY], [b.x + 12, ridgeY], [b.x + fw, fy],
          ]);
          ctx.fill();
          ctx.strokeStyle = "rgba(80,52,30,0.5)";
          ctx.lineWidth = 1.6;
          ctx.stroke();
          // fileiras de telha já assentadas
          ctx.strokeStyle = "rgba(90,48,28,0.35)";
          ctx.lineWidth = 1.3;
          const tileRows = Math.floor(frontK * 4);
          for (let i = 1; i <= tileRows; i++) {
            const yy = ridgeY + (eaveY - ridgeY) * (i / 4.4);
            const inset = 12 + (w / 2 - 7) * (i / 4.4);
            ctx.beginPath();
            ctx.moveTo(b.x - inset, yy);
            ctx.lineTo(b.x + inset, yy);
            ctx.stroke();
          }
        }
      }
      // andaime de madeira com prancha e escada (some no fim da obra)
      if (p > 0.16 && p < 0.985) {
        ctx.strokeStyle = "#8a6a45";
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        const top = wallTop - 12;
        for (const px of [-w / 2 - 7, w / 2 + 7]) {
          ctx.beginPath();
          ctx.moveTo(b.x + px, baseY + 3);
          ctx.lineTo(b.x + px, top);
          ctx.stroke();
        }
        // pranchas em dois níveis
        ctx.fillStyle = "#a87e52";
        this.rr(b.x - w / 2 - 10, b.y + 1, w + 20, 4.6, 2);
        ctx.fill();
        if (p > 0.45) {
          this.rr(b.x - w / 2 - 10, top + 8, w + 20, 4.6, 2);
          ctx.fill();
        }
        // travessas diagonais
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(b.x - w / 2 - 7, baseY);
        ctx.lineTo(b.x - w / 2 + 16, b.y + 3);
        ctx.moveTo(b.x + w / 2 + 7, baseY);
        ctx.lineTo(b.x + w / 2 - 16, b.y + 3);
        ctx.stroke();
        // escada encostada
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 2.6;
        const lx = b.x + w / 2 + 13;
        ctx.beginPath();
        ctx.moveTo(lx, baseY + 4);
        ctx.lineTo(lx - 7, top + 10);
        ctx.moveTo(lx + 7, baseY + 4);
        ctx.lineTo(lx, top + 10);
        ctx.stroke();
        ctx.lineWidth = 2;
        for (let i = 1; i <= 4; i++) {
          const t2 = i / 5;
          ctx.beginPath();
          ctx.moveTo(lx - 7 * t2, baseY + 4 - (baseY - top - 6) * t2);
          ctx.lineTo(lx + 7 - 7 * t2, baseY + 4 - (baseY - top - 6) * t2);
          ctx.stroke();
        }
        // roldana com balde subindo e descendo
        const pulleyX = b.x - w / 2 - 7;
        const bucketY = top + 14 + (Math.sin(this.time * 0.9 + b.x * 0.05) * 0.5 + 0.5) * (baseY - top - 26);
        ctx.strokeStyle = "rgba(93,70,48,0.85)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(pulleyX, top);
        ctx.lineTo(pulleyX, bucketY);
        ctx.stroke();
        ctx.fillStyle = "#7d8a94";
        this.poly([[pulleyX - 4.6, bucketY], [pulleyX + 4.6, bucketY], [pulleyX + 3.4, bucketY + 7], [pulleyX - 3.4, bucketY + 7]]);
        ctx.fill();
      }
      // pilha de material ao lado: tábuas e pedras esperando uso
      const pileX = b.x - w / 2 - 24, pileY = baseY + 2;
      ctx.fillStyle = "#b08a5a";
      for (let i = 0; i < 3; i++) {
        ctx.save();
        ctx.translate(pileX, pileY - i * 4.4);
        ctx.rotate(-0.05 + i * 0.04);
        this.rr(-15, -2.2, 30, 4.4, 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = "#9a9184";
      for (const [ox, oy, r] of [[18, 0, 6.4], [27, -2, 5.2], [22, -7, 5.6]] as [number, number, number][]) {
        this.ell(b.x + w / 2 + ox - 12, pileY + oy, r, r * 0.72);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      // barra de obra com etapa escrita
      ctx.fillStyle = "rgba(46,34,22,0.78)";
      this.rr(b.x - 30, baseY + 9, 60, 8, 4);
      ctx.fill();
      ctx.fillStyle = "#e8b84a";
      this.rr(b.x - 30, baseY + 9, 60 * clamp(p, 0.04, 1), 8, 4);
      ctx.fill();
      if (!this.hideLabels) {
        const stage = p < 0.2 ? "fundação" : p < 0.45 ? "esqueleto" : p < 0.72 ? "paredes" : "telhado";
        const k = this.labelScale() / 0.94;
        ctx.font = `700 ${(11 * k).toFixed(1)}px Alegreya, Georgia, serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 4 * k;
        ctx.strokeStyle = "rgba(36,26,16,0.85)";
        const label = `${def?.name ?? "Obra"} · ${stage} ${Math.round(p * 100)}%`;
        ctx.strokeText(label, b.x, baseY + 26 * k);
        ctx.fillStyle = "#ffe9b8";
        ctx.fillText(label, b.x, baseY + 26 * k);
      }
    } else if (b.type === "espantalho" || b.type === "colmeia" || b.type === "composteira" || b.type === "caixa-entregas"
      || b.type === "poco" || b.type === "barril-chuva" || b.type === "cisterna-chuva" || b.type === "patio"
      || b.type === "praca-fonte" || b.type === "portao-muralha") {
      // obras miúdas do vale têm corpo próprio, sem cara de casinha
      this.drawBuildingDetail(s, b, w, h);
    } else {
      // Casco original de blocos (vale para todo o catálogo, incl.
      // galpão/joalheria/estábulo/fundição/treinamento/escola; o
      // detalhe de cada tipo desenha por cima): parede quadrada,
      // fundação de pedra, enxaimel, telhado em degraus, porta e
      // janelas quadradas acesas à noite.
      const stoneWall = b.type === "torre" || b.type === "muralha"
        || b.type === "quartel" || b.type === "templo"
        || b.type === "biblioteca" || b.type === "hospital"
        || b.type === "fundicao" || b.type === "joalheria";
      if (stoneWall) {
        creamWall(ctx, b.x - w / 2, b.y - h / 2 + 12, w, h - 12,
          "#f0e2c2", false);
      } else {
        this.box(b.x - w / 2, b.y - h / 2 + 12, w, h - 12, "#f2e4c0", 4);
      }
      ctx.fillStyle = "#9a8f7c";
      this.rr(b.x - w / 2 - 1.5, b.y + h / 2 - 7, w + 3, 7.5, 2.4);
      ctx.fill();
      if (!stoneWall) {
        ctx.strokeStyle = "rgba(110,74,44,0.55)";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(b.x - w / 2 + 3, b.y - h / 2 + 15); ctx.lineTo(b.x - w / 2 + 3, b.y + h / 2 - 6);
        ctx.moveTo(b.x + w / 2 - 3, b.y - h / 2 + 15); ctx.lineTo(b.x + w / 2 - 3, b.y + h / 2 - 6);
        ctx.moveTo(b.x - w / 2 + 3, b.y + 1); ctx.lineTo(b.x + w / 2 - 3, b.y + 1);
        ctx.stroke();
      }
      // telhado em degraus de bloco, como construção do Minecraft
      const roofTop = b.y - h / 2 - 16;
      this.box(b.x - w / 2 - 5, roofTop + 20, w + 10, 10, mixColor(roof, "#4a2c18", 0.2), 4);
      this.box(b.x - w * 0.42, roofTop + 11, w * 0.84, 10, roof, 4);
      this.box(b.x - w * 0.3, roofTop + 2, w * 0.6, 10, mixColor(roof, "#ffffff", 0.1), 4);
      ctx.fillStyle = "rgba(80,44,24,0.32)";
      for (let i = 0; i < 6; i++) {
        ctx.fillRect(b.x - w / 2 + 3 + i * (w / 6), roofTop + 24, 6, 4.4);
      }
      // porta e janelas quadradas (acesas à noite)
      ctx.fillStyle = "#6e4a2c";
      ctx.fillRect(b.x - 6, b.y + h / 2 - 18, 12, 18);
      ctx.fillStyle = "#e8b84a";
      ctx.fillRect(b.x + 3.4, b.y + h / 2 - 10, 2.6, 2.6);
      ctx.fillStyle = this.isNight() ? "#ffd98a" : "#b8ccd2";
      ctx.fillRect(b.x - w / 2 + 8, b.y + 2, 9.4, 9.4);
      ctx.fillRect(b.x + w / 2 - 17.4, b.y + 2, 9.4, 9.4);
      ctx.strokeStyle = "rgba(110,74,44,0.7)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(b.x - w / 2 + 8, b.y + 2, 9.4, 9.4);
      ctx.strokeRect(b.x + w / 2 - 17.4, b.y + 2, 9.4, 9.4);
      this.drawBuildingDetail(s, b, w, h);
      // quintal em quadradinhos: caminho de pedras, canteiro
      // florido, barril e lenha — varia por posição (seed), igual
      // no Canvas e no bake, sem textura nova por indivíduo
      {
        const v = paperHash(Math.round(b.x), Math.round(b.y), 127);
        ctx.fillStyle = "#c4ad82";
        for (let i = 0; i < 3; i++) {
          ctx.fillRect(b.x - 6 + (v - 0.5) * 6 + (i % 2 ? 2 : -2),
            b.y + h / 2 + 3 + i * 5.4, 12 - i * 1.6, 3.8);
        }
        for (const side of [-1, 1]) {
          const fx = b.x + side * (w / 2 - 7);
          ctx.fillStyle = "#4f7f3e";
          ctx.fillRect(fx - 9, b.y + h / 2 - 4, 18, 6);
          const cols = ["#e8a8bf", "#e8c85a", "#f2ead8", "#d94f3d"];
          for (let i = 0; i < 5; i++) {
            ctx.fillStyle = cols[Math.floor(paperHash(b.x + side, i * 7, 131) * 4)]!;
            ctx.fillRect(fx - 7.4 + i * 3.1,
              b.y + h / 2 - 6 - paperHash(i, b.y, 137) * 2.6, 3, 3);
          }
        }
        if (v > 0.38) { // barril de tábuas com aros
          const bx = b.x + w / 2 + 7, by = b.y + h / 2 - 6;
          this.box(bx - 5, by - 7, 10, 13, "#8a6540", 2);
          ctx.strokeStyle = "#4a3826";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(bx - 5, by - 3); ctx.lineTo(bx + 5, by - 3);
          ctx.moveTo(bx - 5, by + 3); ctx.lineTo(bx + 5, by + 3);
          ctx.stroke();
        } else { // pilha de lenha em blocos
          const bx = b.x - w / 2 - 12, by = b.y + h / 2 - 8;
          for (let i = 0; i < 4; i++) {
            this.box(bx + (i % 2) * 7, by - Math.floor(i / 2) * 7,
              6.4, 6.4, "#7a5230", 2);
            ctx.fillStyle = "#c9a86a";
            ctx.fillRect(bx + 1.6 + (i % 2) * 7,
              by + 1.6 - Math.floor(i / 2) * 7, 3.2, 3.2);
          }
        }
      }
    }
    if (isSelected) {
      ctx.strokeStyle = "#e8b84a";
      ctx.lineWidth = 4.6;
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = -this.time * 36;
      this.rr(b.x - w / 2 - 9, b.y - h / 2 - 20, w + 18, h + 32, 10);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  private drawBuildingDetail(s: GameState, b: GameState["buildings"][number], w: number, h: number) {
    const ctx = this.ctx;
    const top = b.y - h / 2 - 12;
    switch (b.type) {
      case "templo": {
        // igreja da vila fortificada: torre de pedra, pináculo
        // azul-ardósia alto, sino, vitral em arco e cruz dourada
        creamWall(ctx, b.x - 11, top - 26, 22, 40, ORIG.wallCream, false);
        ctx.fillStyle = "#3a2c1c";
        ctx.beginPath();
        ctx.moveTo(b.x - 5.4, top + 2);
        ctx.lineTo(b.x - 5.4, top - 12);
        ctx.quadraticCurveTo(b.x, top - 19, b.x + 5.4, top - 12);
        ctx.lineTo(b.x + 5.4, top + 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#d9a441";
        this.circ(b.x, top - 9, 3.2);
        ctx.fill();
        roofSlope(ctx, b.x, top - 58, top - 24, 2.2, 15.5, ORIG.slate, "ardosia");
        ctx.strokeStyle = "#c9973f";
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(b.x, top - 58); ctx.lineTo(b.x, top - 68);
        ctx.moveTo(b.x - 4, top - 64); ctx.lineTo(b.x + 4, top - 64);
        ctx.stroke();
        // vitrais laterais em arco
        for (const side of [-1, 1]) {
          const vx = b.x + side * (w / 2 - 13);
          ctx.fillStyle = this.isNight() ? "#ffd98a" : "#7d94ae";
          ctx.beginPath();
          ctx.moveTo(vx - 4.4, b.y + 14);
          ctx.lineTo(vx - 4.4, b.y + 1);
          ctx.quadraticCurveTo(vx, b.y - 4.6, vx + 4.4, b.y + 1);
          ctx.lineTo(vx + 4.4, b.y + 14);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = ORIG.inkLine;
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }
        break;
      }
      case "mercado": {
        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = i % 2 ? "#f2e4c0" : "#b83a32";
          ctx.fillRect(b.x - w / 2 + 3 + i * 10.4, b.y + h / 2 - 26, 10.4, 11);
        }
        ctx.strokeStyle = "rgba(120,60,40,0.5)";
        ctx.lineWidth = 1.4;
        ctx.strokeRect(b.x - w / 2 + 3, b.y + h / 2 - 26, 62.4, 11);
        // caixas de mercadoria
        ctx.fillStyle = "#a87e52";
        this.rr(b.x - w / 2 - 12, b.y + h / 2 - 13, 13, 13, 2);
        ctx.fill();
        ctx.fillStyle = "#c06a3a";
        this.circ(b.x - w / 2 - 8, b.y + h / 2 - 15, 3.4); ctx.fill();
        this.circ(b.x - w / 2 - 2, b.y + h / 2 - 15, 3.4); ctx.fill();
        break;
      }
      case "quartel":
      case "muralha": {
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(b.x, top);
        ctx.lineTo(b.x, top - 26);
        ctx.stroke();
        const wave = Math.sin(this.time * 5 + b.x) * 3;
        ctx.fillStyle = "#b83a32";
        this.poly([[b.x, top - 26], [b.x + 19, top - 21 + wave], [b.x, top - 15]]);
        ctx.fill();
        break;
      }
      case "celeiro": {
        // silo ao lado
        ctx.fillStyle = "#cbb98e";
        this.rr(b.x + w / 2 - 4, b.y - 22, 19, 44, 6);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = "#8a6a35";
        ctx.beginPath();
        ctx.arc(b.x + w / 2 + 5.5, b.y - 22, 9.5, Math.PI, Math.PI * 2);
        ctx.fill();
        break;
      }
      case "moinho": {
        // moinho: RODA D'ÁGUA lateral girando sobre o
        // canal, com respingo de espuma e sacos de farinha
        const wx = b.x + w / 2 + 4, wy = b.y + 8;
        ctx.fillStyle = WATER_PAINT.mid;
        this.ell(wx, wy + 15, 19, 6.4);
        ctx.fill();
        ctx.strokeStyle = "rgba(24,74,84,0.6)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.save();
        ctx.translate(wx, wy);
        ctx.rotate(this.time * 0.9);
        ctx.strokeStyle = "#6e4a2c";
        ctx.lineWidth = 3.4;
        ctx.beginPath(); ctx.arc(0, 0, 14.5, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 2.4;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * 14.5, Math.sin(a) * 14.5);
          ctx.stroke();
          ctx.fillStyle = "#8a6238";
          ctx.save();
          ctx.translate(Math.cos(a) * 14.5, Math.sin(a) * 14.5);
          ctx.rotate(a);
          ctx.fillRect(-2, -4.6, 4, 9.2);
          ctx.restore();
        }
        ctx.restore();
        ctx.fillStyle = "#54391f";
        this.circ(wx, wy, 4.2);
        ctx.fill();
        ctx.fillStyle = "rgba(244,251,246,0.9)";
        for (let i = 0; i < 4; i++) {
          const ph = (this.time * 1.4 + i / 4) % 1;
          this.circ(wx - 10 + ph * 20, wy + 15.5 - Math.sin(ph * Math.PI) * 3.4,
            1.6 + ph * 1.6);
          ctx.fill();
        }
        for (let i = 0; i < 2; i++) {
          ctx.fillStyle = "#e8dcc0";
          this.ell(b.x - w / 2 - 5, b.y + h / 2 - 4 - i * 7, 6.4, 4.6);
          ctx.fill();
          ctx.strokeStyle = "rgba(122,92,56,0.7)";
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        break;
      }
      case "hospital": {
        ctx.fillStyle = "#b83a32";
        this.rr(b.x - 3.2, b.y - 12, 6.4, 19, 2);
        ctx.fill();
        this.rr(b.x - 9.5, b.y - 5.8, 19, 6.4, 2);
        ctx.fill();
        break;
      }
      case "estufa": {
        ctx.fillStyle = "rgba(190,228,216,0.55)";
        this.rr(b.x - w / 2 + 5, b.y - 16, w - 10, 34, 12);
        ctx.fill();
        ctx.strokeStyle = "rgba(120,170,160,0.9)";
        ctx.lineWidth = 2.2;
        for (let i = -1; i <= 1; i++) {
          ctx.beginPath();
          ctx.arc(b.x + i * 18, b.y + 18, 15, Math.PI, Math.PI * 2);
          ctx.stroke();
        }
        ctx.fillStyle = "#6a994e";
        for (let i = 0; i < 5; i++) {
          this.circ(b.x - 22 + i * 11, b.y + 8, 4.6);
          ctx.fill();
        }
        break;
      }
      case "canais":
      case "aqueduto": {
        ctx.strokeStyle = "#4a96af";
        ctx.lineWidth = 5;
        ctx.setLineDash([9, 7]);
        ctx.lineDashOffset = -this.time * 36;
        ctx.beginPath();
        ctx.moveTo(b.x - w / 2 - 8, b.y + h / 2 + 2);
        ctx.lineTo(b.x + w / 2 + 8, b.y + h / 2 + 2);
        ctx.stroke();
        ctx.setLineDash([]);
        if (b.type === "aqueduto") {
          ctx.strokeStyle = "#9a8f7d";
          ctx.lineWidth = 4;
          for (const ox of [-22, 0, 22]) {
            ctx.beginPath();
            ctx.arc(b.x + ox, b.y - 20, 9, Math.PI, Math.PI * 2);
            ctx.stroke();
          }
        }
        break;
      }
      case "biblioteca": {
        ctx.fillStyle = "#4a5d9a";
        this.rr(b.x - 11, b.y - 14, 22, 16, 3);
        ctx.fill();
        ctx.fillStyle = "#f2ead8";
        ctx.fillRect(b.x - 1.4, b.y - 14, 2.8, 16);
        ctx.strokeStyle = "rgba(120,110,90,0.8)";
        ctx.lineWidth = 1.2;
        for (const oy of [-9, -4]) {
          ctx.beginPath();
          ctx.moveTo(b.x - 8, b.y + oy);
          ctx.lineTo(b.x - 3.4, b.y + oy);
          ctx.moveTo(b.x + 3.4, b.y + oy);
          ctx.lineTo(b.x + 8, b.y + oy);
          ctx.stroke();
        }
        break;
      }
      case "oficina": {
        ctx.fillStyle = "#8a7a68";
        this.rr(b.x + w * 0.22, top + 4, 9, 18, 2);
        ctx.fill();
        for (let i = 0; i < 3; i++) {
          const ph = (this.time * 0.22 + i / 3) % 1;
          ctx.fillStyle = `rgba(220,214,204,${(0.55 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.fillRect(b.x + w * 0.22 + 4.5 + ph * 10 - (3.4 + ph * 6), top - ph * 30 - (3.4 + ph * 6), (3.4 + ph * 6) * 2, (3.4 + ph * 6) * 2);
        }
        break;
      }
      case "casa": {
        const lvl = b.level ?? 1;
        if (lvl >= 2) {
          // quintal cercado com horta (nível 2+) e caminho de pedra (nível 3)
          ctx.strokeStyle = "rgba(122,90,54,0.9)";
          ctx.lineWidth = 2.4;
          this.rr(b.x - w / 2 - 13, b.y + h / 2 - 4, w + 26, 22, 6);
          ctx.stroke();
          ctx.fillStyle = "#7fa653";
          this.rr(b.x - w / 2 - 9, b.y + h / 2, 20, 13, 3);
          ctx.fill();
          ctx.fillStyle = "#c97a3a";
          for (let i = 0; i < 4; i++) { this.circ(b.x - w / 2 - 4 + i * 5.4, b.y + h / 2 + 6.4, 1.9); ctx.fill(); }
          if (lvl >= 3) {
            ctx.fillStyle = "#c9b48c";
            this.rr(b.x - 5, b.y + h / 2 - 2, 10, 20, 3);
            ctx.fill();
            ctx.fillStyle = "#9a8f7c";
            this.rr(b.x - w / 2, b.y + h / 2 - 12, w, 12, 3);
            ctx.fill();
          }
        }
        ctx.fillStyle = "#9c8a6e";
        this.rr(b.x + w * 0.24, top + 2, 9.4, 18, 2);
        ctx.fill();
        ctx.strokeStyle = ORIG.inkLine;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.strokeStyle = "rgba(84,68,48,0.7)";
        ctx.beginPath();
        ctx.moveTo(b.x + w * 0.24, top + 8); ctx.lineTo(b.x + w * 0.24 + 9.4, top + 8);
        ctx.moveTo(b.x + w * 0.24, top + 14); ctx.lineTo(b.x + w * 0.24 + 9.4, top + 14);
        ctx.stroke();
        ctx.fillStyle = "#6d5c46";
        this.rr(b.x + w * 0.24 - 1.4, top - 1, 12.2, 3.6, 1.6);
        ctx.fill();
        for (let i = 0; i < 3; i++) {
          const ph = (this.time * 0.18 + i / 2 + b.x * 0.01) % 1;
          ctx.fillStyle = `rgba(246,242,234,${(0.5 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.fillRect(b.x + w * 0.24 + 4 + ph * 11 - (3 + ph * 5.6), top + 2 - ph * 24 - (3 + ph * 5.6), (3 + ph * 5.6) * 2, (3 + ph * 5.6) * 2);
        }
        break;
      }
      case "porto": {
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(b.x, top);
        ctx.lineTo(b.x, top - 24);
        ctx.stroke();
        const wave = Math.sin(this.time * 5 + b.x) * 3;
        ctx.fillStyle = "#5f8a8c";
        this.poly([[b.x, top - 24], [b.x + 18, top - 19 + wave], [b.x, top - 13]]);
        ctx.fill();
        break;
      }
      case "curral": {
        // cercadinho com feno ao lado do prédio
        ctx.strokeStyle = "rgba(110,79,48,0.9)";
        ctx.lineWidth = 2.6;
        this.rr(b.x - w / 2 - 14, b.y + 6, 30, 20, 5);
        ctx.stroke();
        ctx.fillStyle = "#e0c06a";
        this.ell(b.x - w / 2 + 1, b.y + 18, 9, 5);
        ctx.fill();
        ctx.fillStyle = "#f2ead8";
        this.ell(b.x + w / 2 + 6, b.y + 16, 8.4, 5.6);
        ctx.fill();
        ctx.fillStyle = "#8a5a34";
        this.ell(b.x + w / 2 + 3, b.y + 13.4, 3.6, 2.8, 0.4);
        ctx.fill();
        break;
      }
      case "queijaria": {
        // roda de queijo na fachada
        ctx.fillStyle = "#e8b84a";
        this.circ(b.x + 16, b.y - 6, 8.4);
        ctx.fill();
        ctx.strokeStyle = "#c98f2e";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "#e0a83a";
        this.circ(b.x + 13.4, b.y - 8.4, 2); ctx.fill();
        this.circ(b.x + 18.6, b.y - 3.4, 1.7); ctx.fill();
        break;
      }
      case "torre":
      case "torre-vigia": {
        // torre alta de pedra com sino e bandeira
        ctx.fillStyle = "#9a9182";
        this.rr(b.x - 13, top - 44, 26, 52, 4);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = "#6e6258";
        this.poly([[b.x - 17, top - 44], [b.x, top - 62], [b.x + 17, top - 44]]);
        ctx.fill();
        ctx.fillStyle = "#3a322a";
        this.rr(b.x - 5.4, top - 36, 10.8, 14, 5);
        ctx.fill();
        ctx.fillStyle = "#e8b84a";
        this.circ(b.x, top - 28, 3.6);
        ctx.fill();
        const wave = Math.sin(this.time * 5 + b.x) * 2.6;
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(b.x, top - 62);
        ctx.lineTo(b.x, top - 78);
        ctx.stroke();
        ctx.fillStyle = "#b83a32";
        this.poly([[b.x, top - 78], [b.x + 16, top - 73 + wave], [b.x, top - 67]]);
        ctx.fill();
        break;
      }
      case "forja": {
        // forno aceso com boca laranja, bigorna e barras empilhadas
        ctx.fillStyle = "#6e6258";
        this.rr(b.x + w / 2 - 4, b.y - 8, 20, 24, 3);
        ctx.fill();
        const flick = 0.82 + Math.sin(this.time * 9 + b.x) * 0.18;
        ctx.fillStyle = `rgba(255,140,50,${(0.75 * flick).toFixed(3)})`;
        this.rr(b.x + w / 2 + 1, b.y - 2, 10, 12, 4);
        ctx.fill();
        ctx.fillStyle = `rgba(255,220,140,${(0.9 * flick).toFixed(3)})`;
        this.rr(b.x + w / 2 + 3.4, b.y + 1, 5.4, 7, 2.4);
        ctx.fill();
        ctx.fillStyle = "#4a4a52";
        this.rr(b.x - w / 2 - 16, b.y + 10, 16, 6, 2);
        ctx.fill();
        this.rr(b.x - w / 2 - 11, b.y + 16, 6.4, 6.4, 1.6);
        ctx.fill();
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i === 1 ? "#d8dce4" : "#b8bcc2";
          ctx.fillRect(b.x - 8 + i * 3, b.y + 13 - i * 3.4, 15, 3);
        }
        ctx.fillStyle = "#8a7a68";
        this.rr(b.x + w * 0.22, top + 2, 9, 20, 2);
        ctx.fill();
        for (let i = 0; i < 3; i++) {
          const ph = (this.time * 0.3 + i / 3) % 1;
          ctx.fillStyle = `rgba(200,192,182,${(0.55 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.fillRect(b.x + w * 0.22 + 4.5 + ph * 11 - (3.4 + ph * 6.4), top - 2 - ph * 30 - (3.4 + ph * 6.4), (3.4 + ph * 6.4) * 2, (3.4 + ph * 6.4) * 2);
        }
        break;
      }
      case "ferraria": {
        // ferraria completa: forno grande de boca acesa, fole, bigorna,
        // faíscas e barras — um degrau acima da forja simples
        const flickF = 0.82 + Math.sin(this.time * 9 + b.x) * 0.18;
        ctx.fillStyle = "#5d5248";
        this.rr(b.x + w / 2 - 6, b.y - 14, 24, 30, 3);
        ctx.fill();
        ctx.fillStyle = `rgba(255,140,50,${(0.8 * flickF).toFixed(3)})`;
        this.rr(b.x + w / 2, b.y - 6, 12, 15, 5);
        ctx.fill();
        ctx.fillStyle = `rgba(255,224,150,${(0.92 * flickF).toFixed(3)})`;
        this.rr(b.x + w / 2 + 3, b.y - 2, 6, 9, 3);
        ctx.fill();
        // fole de couro ao lado do forno
        ctx.fillStyle = "#a8744e";
        this.poly([[b.x + w / 2 - 16, b.y + 2], [b.x + w / 2 - 4, b.y - 4], [b.x + w / 2 - 4, b.y + 8]]);
        ctx.fill();
        ctx.strokeStyle = "#6e4a2c";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(b.x + w / 2 - 16, b.y + 2);
        ctx.lineTo(b.x + w / 2 - 22, b.y - 2);
        ctx.stroke();
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = i === 1 ? "#e8ecf2" : "#b8bcc2";
          ctx.fillRect(b.x - 20 + i * 3, b.y + 15 - i * 3.4, 16, 3);
        }
        // bigorna e faíscas
        ctx.fillStyle = "#4a4a52";
        this.rr(b.x + 12, b.y + 10, 17, 6.4, 2);
        ctx.fill();
        this.rr(b.x + 17, b.y + 16, 7, 7, 1.6);
        ctx.fill();
        for (let i = 0; i < 4; i++) {
          const ph = (this.time * 1.7 + i / 4) % 1;
          ctx.fillStyle = `rgba(255,190,90,${(0.9 * cycleEnvelope(ph)).toFixed(3)})`;
          this.circ(b.x + 20 + Math.sin(i * 7) * 7 * ph, b.y + 8 - ph * 15, 1.7);
          ctx.fill();
        }
        ctx.fillStyle = "#8a7a68";
        this.rr(b.x + w * 0.22, top + 2, 9, 20, 2);
        ctx.fill();
        for (let i = 0; i < 3; i++) {
          const ph = (this.time * 0.26 + i / 3) % 1;
          ctx.fillStyle = `rgba(210,204,196,${(0.55 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.fillRect(b.x + w * 0.22 + 4.5 + ph * 11 - (3.4 + ph * 6.4), top - 2 - ph * 30 - (3.4 + ph * 6.4), (3.4 + ph * 6.4) * 2, (3.4 + ph * 6.4) * 2);
        }
        break;
      }
      case "padaria": {
        // pão dourado na placa e cheiro bom no ar
        ctx.fillStyle = "#d9a45a";
        this.ell(b.x + 15, b.y - 7, 9.4, 6.4, -0.24);
        ctx.fill();
        ctx.strokeStyle = "#a8742c";
        ctx.lineWidth = 1.8;
        for (const ox of [-4.4, 0, 4.4]) {
          ctx.beginPath();
          ctx.moveTo(b.x + 15 + ox - 2, b.y - 11.4);
          ctx.lineTo(b.x + 15 + ox + 1.4, b.y - 6.4);
          ctx.stroke();
        }
        for (let i = 0; i < 2; i++) {
          const ph = (this.time * 0.2 + i / 2 + b.x * 0.01) % 1;
          ctx.fillStyle = `rgba(250,244,230,${(0.5 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.fillRect(b.x - 14 + ph * 10 - (3 + ph * 5.4), top + 4 - ph * 24 - (3 + ph * 5.4), (3 + ph * 5.4) * 2, (3 + ph * 5.4) * 2);
        }
        break;
      }
      case "cervejaria": {
        // barris empilhados
        for (const [ox, oy] of [[-w / 2 - 9, 12], [-w / 2 - 9, -3], [w / 2 + 9, 12]] as [number, number][]) {
          ctx.fillStyle = "#a87e52";
          this.ell(b.x + ox, b.y + oy, 8.4, 10);
          ctx.fill();
          ctx.strokeStyle = "rgba(94,66,38,0.7)";
          ctx.lineWidth = 1.8;
          this.ell(b.x + ox, b.y + oy, 8.4, 10);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(b.x + ox - 8.4, b.y + oy - 3.4);
          ctx.lineTo(b.x + ox + 8.4, b.y + oy - 3.4);
          ctx.moveTo(b.x + ox - 8.4, b.y + oy + 3.4);
          ctx.lineTo(b.x + ox + 8.4, b.y + oy + 3.4);
          ctx.stroke();
        }
        break;
      }
      case "tecelagem": {
        // tecidos coloridos secando na fachada
        const cols = ["#b83a32", "#5f8a8c", "#e8b84a", "#7a4a72"];
        for (let i = 0; i < 4; i++) {
          const sway = Math.sin(this.time * 2.4 + i * 1.6 + b.x) * 2.2;
          ctx.fillStyle = cols[i] ?? "#b83a32";
          this.poly([
            [b.x - 24 + i * 13, b.y - 12],
            [b.x - 13 + i * 13, b.y - 12],
            [b.x - 14 + i * 13 + sway, b.y + 6],
            [b.x - 23 + i * 13 + sway, b.y + 6],
          ]);
          ctx.fill();
        }
        break;
      }
      case "farol": {
        // torre listrada com feixe de luz girando
        ctx.fillStyle = "#f2ead8";
        this.rr(b.x - 11, top - 52, 22, 60, 4);
        ctx.fill();
        ctx.fillStyle = "#b83a32";
        ctx.fillRect(b.x - 11, top - 40, 22, 10);
        ctx.fillRect(b.x - 11, top - 20, 22, 10);
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.6;
        this.rr(b.x - 11, top - 52, 22, 60, 4);
        ctx.stroke();
        ctx.fillStyle = "#3a322a";
        this.rr(b.x - 8, top - 62, 16, 11, 3);
        ctx.fill();
        const beamAng = this.time * 0.55 + b.x;
        const beam = ctx.createRadialGradient(b.x, top - 56, 2, b.x, top - 56, 120);
        beam.addColorStop(0, "rgba(255,236,170,0.5)");
        beam.addColorStop(1, "rgba(255,236,170,0)");
        ctx.fillStyle = beam;
        ctx.beginPath();
        ctx.moveTo(b.x, top - 56);
        ctx.arc(b.x, top - 56, 120, beamAng - 0.16, beamAng + 0.16);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#ffe9a8";
        this.circ(b.x, top - 56, 4.6);
        ctx.fill();
        break;
      }
      case "poco": {
        // anel de pedra, postes, corda e balde subindo/descendo de verdade;
        // congelado ganha tampa de gelo, coberto ganha telhadinho
        const frozen = wellFrozen(s, b);
        const flow = wellFlow(s, b);
        this.shadow(b.x + 3, b.y + 16, 22, 6, 0.26);
        ctx.fillStyle = frozen ? "#cfe6f2" : flow > 0.55 ? "#4a96af" : "#7a8a86";
        this.ell(b.x, b.y + 8, 14, 7.6);
        ctx.fill();
        if (frozen) {
          ctx.strokeStyle = "rgba(255,255,255,0.9)";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(b.x - 10, b.y + 6); ctx.lineTo(b.x - 2, b.y + 9); ctx.lineTo(b.x + 7, b.y + 5);
          ctx.moveTo(b.x - 4, b.y + 11); ctx.lineTo(b.x + 4, b.y + 8);
          ctx.stroke();
        }
        ctx.strokeStyle = "#857a66";
        ctx.lineWidth = 5;
        this.ell(b.x, b.y + 8, 16.4, 9.2);
        ctx.stroke();
        ctx.fillStyle = "#9a8f7c";
        for (let i = 0; i < 7; i++) {
          const ang = (i / 7) * Math.PI * 2;
          ctx.fillRect(b.x + Math.cos(ang) * 15 - 3, b.y + 8 + Math.sin(ang) * 8.4 - 2.4, 6, 4.8);
        }
        ctx.strokeStyle = "#6e5233";
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(b.x - 16, b.y + 10); ctx.lineTo(b.x - 16, b.y - 24);
        ctx.moveTo(b.x + 16, b.y + 10); ctx.lineTo(b.x + 16, b.y - 24);
        ctx.moveTo(b.x - 18, b.y - 24); ctx.lineTo(b.x + 18, b.y - 24);
        ctx.stroke();
        // manivela girando + corda + balde no ciclo de tirar água
        const cycle = frozen ? 0 : (Math.sin(this.time * 1.35 + b.x * 0.7) + 1) / 2;
        const bucketY = b.y - 16 + cycle * 17;
        ctx.strokeStyle = "rgba(240,228,200,0.9)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(b.x, b.y - 24); ctx.lineTo(b.x, bucketY);
        ctx.stroke();
        ctx.fillStyle = "#8a6a45";
        this.rr(b.x - 5.4, bucketY, 10.8, 9.6, 2);
        ctx.fill();
        ctx.fillStyle = frozen ? "#d8e6e4" : ORIG.turquoise;
        ctx.fillRect(b.x - 4.4, bucketY + 1.2, 8.8, 2.6);
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(b.x + 16, b.y - 24);
        ctx.lineTo(b.x + 16 + Math.cos(this.time * 2.7 + b.x) * 6, b.y - 24 + Math.sin(this.time * 2.7 + b.x) * 6);
        ctx.stroke();
        if (b.covered) {
          roofSlope(ctx, b.x, b.y - 47, b.y - 29, 13, 26, "#b08a4e", "palha");
        }
        if (frozen && !this.hideLabels) {
          ctx.font = "900 13px Alegreya, Georgia, serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "#dff2ff";
          ctx.fillText("❄", b.x + 24, b.y - 18 + Math.sin(this.time * 3) * 1.6);
        }
        break;
      }
      case "barril-chuva": {
        // três barris sob uma calha, nível de água visível na lateral
        this.shadow(b.x + 3, b.y + 16, 26, 6, 0.26);
        ctx.strokeStyle = "#6e5233";
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(b.x - 26, b.y - 26); ctx.lineTo(b.x + 26, b.y - 26);
        ctx.moveTo(b.x - 22, b.y - 26); ctx.lineTo(b.x - 22, b.y + 12);
        ctx.moveTo(b.x + 22, b.y - 26); ctx.lineTo(b.x + 22, b.y + 12);
        ctx.stroke();
        roofSlope(ctx, b.x, b.y - 38, b.y - 26, 17, 30, "#7d9a9e", "cobre");
        const level = clamp((s.rainReserve ?? 0) / Math.max(1, 12 + 14), 0.06, 1);
        for (let i = 0; i < 3; i++) {
          const bx = b.x - 19 + i * 19;
          ctx.fillStyle = "#8a6a45";
          this.rr(bx - 8, b.y - 8, 16, 23, 3);
          ctx.fill();
          ctx.strokeStyle = "#54391f";
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(bx - 8, b.y - 1); ctx.lineTo(bx + 8, b.y - 1);
          ctx.moveTo(bx - 8, b.y + 9); ctx.lineTo(bx + 8, b.y + 9);
          ctx.stroke();
          ctx.fillStyle = "rgba(99,179,184,0.85)";
          ctx.fillRect(bx - 6.4, b.y + 13 - level * 18, 12.8, level * 18 - 1);
          if (s.weather === "chuva") {
            ctx.strokeStyle = "rgba(150,210,240,0.9)";
            ctx.lineWidth = 1.6;
            const drip = (this.time * 46 + i * 13) % 18;
            ctx.beginPath();
            ctx.moveTo(bx, b.y - 25 + drip); ctx.lineTo(bx, b.y - 21 + drip);
            ctx.stroke();
          }
        }
        break;
      }
      case "cisterna-chuva": {
        // tanque de pedra com tampa, calha e nível da reserva
        this.shadow(b.x + 3, b.y + 18, 30, 7, 0.28);
        creamWall(ctx, b.x - 27, b.y - 16, 54, 32, "#d8d2c0", false);
        ctx.fillStyle = "#6e7a7e";
        for (let i = 0; i < 4; i++) ctx.fillRect(b.x - 27, b.y - 16 + i * 8.4, 54, 2);
        const level = clamp((s.rainReserve ?? 0) / 82, 0.05, 1);
        ctx.fillStyle = "rgba(79,143,154,0.8)";
        ctx.fillRect(b.x - 23, b.y + 13 - level * 24, 46, level * 24);
        roofSlope(ctx, b.x, b.y - 28, b.y - 16, 18, 31, "#5f8a8c", "cobre");
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(b.x + 24, b.y - 26); ctx.lineTo(b.x + 24, b.y + 8);
        ctx.stroke();
        ctx.fillStyle = "#8a6a45";
        this.rr(b.x + 18, b.y + 8, 12, 10, 2);
        ctx.fill();
        if (s.weather === "chuva") {
          ctx.strokeStyle = "rgba(150,210,240,0.95)";
          ctx.lineWidth = 2;
          const drip = (this.time * 52) % 22;
          ctx.beginPath();
          ctx.moveTo(b.x - 18, b.y - 25 + drip * 0.4); ctx.lineTo(b.x - 18, b.y - 18 + drip * 0.4);
          ctx.stroke();
        }
        break;
      }
      case "patio": {
        // pátio de armazenamento: chão batido, pilhas, carrinho e carroça
        ctx.fillStyle = "rgba(154,116,72,0.5)";
        ctx.beginPath();
        ctx.ellipse(b.x, b.y + 8, 38, 21, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(110,79,48,0.7)";
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
        // pilha de toras
        for (let i = 0; i < 6; i++) {
          const lx = b.x - 24 + (i % 3) * 11, ly = b.y + 2 - Math.floor(i / 3) * 9;
          ctx.fillStyle = "#a87e52";
          this.circ(lx, ly, 5.4);
          ctx.fill();
          ctx.strokeStyle = "rgba(110,79,48,0.85)";
          ctx.lineWidth = 1.3;
          this.circ(lx, ly, 2.9);
          ctx.stroke();
        }
        // caixas e sacos
        ctx.fillStyle = "#b08a58";
        this.rr(b.x + 8, b.y - 8, 15, 14, 2);
        ctx.fill();
        this.rr(b.x + 20, b.y + 2, 13, 12, 2);
        ctx.fill();
        ctx.fillStyle = "#c9b183";
        this.ell(b.x + 2, b.y + 12, 8, 6);
        ctx.fill();
        // carroça com rodas grandes esperando a estrada
        ctx.fillStyle = "#7a5a38";
        this.rr(b.x - 8, b.y - 24, 30, 12, 2);
        ctx.fill();
        ctx.fillStyle = "#96754a";
        ctx.fillRect(b.x - 8, b.y - 24, 30, 3.4);
        for (const wx of [b.x - 2, b.x + 17]) {
          ctx.strokeStyle = "#54391f";
          ctx.lineWidth = 2.6;
          this.circ(wx, b.y - 9, 6.4);
          ctx.stroke();
          ctx.fillStyle = "#54391f";
          this.circ(wx, b.y - 9, 1.8);
          ctx.fill();
        }
        ctx.strokeStyle = "#6e5233";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(b.x + 22, b.y - 18); ctx.lineTo(b.x + 36, b.y - 12);
        ctx.stroke();
        break;
      }
      case "lenhadora": {
        // pilha de troncos ao lado
        for (let i = 0; i < 5; i++) {
          const lx = b.x + w / 2 + 8, ly = b.y + 14 - Math.floor(i / 3) * 9;
          ctx.fillStyle = "#a87e52";
          this.circ(lx + (i % 3) * 10 - 10, ly, 5.2);
          ctx.fill();
          ctx.strokeStyle = "rgba(110,79,48,0.8)";
          ctx.lineWidth = 1.4;
          this.circ(lx + (i % 3) * 10 - 10, ly, 2.8);
          ctx.stroke();
        }
        break;
      }
      case "pedreira": {
        // blocos de pedra cortados
        ctx.fillStyle = "#a39a8a";
        this.rr(b.x + w / 2 + 2, b.y + 2, 17, 13, 2);
        ctx.fill();
        ctx.fillStyle = "#948b7c";
        this.rr(b.x + w / 2 + 8, b.y - 9, 15, 12, 2);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.3;
        ctx.strokeRect(b.x + w / 2 + 2, b.y + 2, 17, 13);
        break;
      }
      case "serraria": {
        // serra circular girando e tábuas empilhadas
        const ang = this.time * 6 + b.x;
        ctx.fillStyle = "#c8ccd2";
        this.circ(b.x + w / 2 + 6, b.y + 4, 10);
        ctx.fill();
        ctx.strokeStyle = "#7a7f88";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(b.x + w / 2 + 6 - Math.cos(ang) * 9, b.y + 4 - Math.sin(ang) * 9);
        ctx.lineTo(b.x + w / 2 + 6 + Math.cos(ang) * 9, b.y + 4 + Math.sin(ang) * 9);
        ctx.stroke();
        ctx.fillStyle = "#d8b98a";
        for (let i = 0; i < 3; i++) this.rr(b.x - w / 2 - 16, b.y + 12 - i * 5, 22, 4.4, 1.6), ctx.fill();
        // pilha de troncos esperando a serra
        for (const [ox, oy] of [[-w / 2 - 12, 20], [-w / 2 + 2, 20], [-w / 2 - 5, 12]] as [number, number][]) {
          ctx.fillStyle = "#8a6540";
          this.circ(b.x + ox, b.y + oy, 6.4);
          ctx.fill();
          ctx.fillStyle = "#d8b98a";
          this.circ(b.x + ox, b.y + oy, 4.2);
          ctx.fill();
          ctx.strokeStyle = "#a87e52";
          ctx.lineWidth = 1.2;
          this.circ(b.x + ox, b.y + oy, 2.2);
          ctx.stroke();
        }
        break;
      }
      case "taverna": {
        // placa pendurada e barris na porta
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(b.x + w / 2 - 4, b.y - 14);
        ctx.lineTo(b.x + w / 2 + 12, b.y - 14);
        ctx.stroke();
        const sway = Math.sin(this.time * 2.2 + b.x) * 2;
        ctx.fillStyle = "#7a4a2c";
        this.rr(b.x + w / 2 + 3 + sway, b.y - 12, 15, 17, 2.4);
        ctx.fill();
        ctx.fillStyle = "#e8b84a";
        this.circ(b.x + w / 2 + 10.5 + sway, b.y - 4, 4.2);
        ctx.fill();
        ctx.fillStyle = "#8a6a45";
        this.circ(b.x - w / 2 - 6, b.y + 16, 7.4);
        ctx.fill();
        this.circ(b.x - w / 2 + 6, b.y + 19, 6.4);
        ctx.fill();
        break;
      }
      case "espantalho": {
        const sway = Math.sin(this.time * 1.8 + b.x) * 2.2;
        ctx.strokeStyle = "#7d5a36"; ctx.lineWidth = 4.4; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(b.x, b.y + 20); ctx.lineTo(b.x + sway * 0.4, b.y - 22); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(b.x - 21, b.y - 12 + sway); ctx.lineTo(b.x + 21, b.y - 15 - sway); ctx.stroke();
        // camisa xadrez e palha escapando
        ctx.fillStyle = "#b85c48";
        this.poly([[b.x - 11, b.y - 16], [b.x + 11, b.y - 16], [b.x + 8, b.y + 6], [b.x - 8, b.y + 6]]);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,240,205,0.55)"; ctx.lineWidth = 1.6;
        for (const ox of [-6, 0, 6]) { ctx.beginPath(); ctx.moveTo(b.x + ox, b.y - 15); ctx.lineTo(b.x + ox * 0.8, b.y + 5); ctx.stroke(); }
        ctx.strokeStyle = "#e0c06a"; ctx.lineWidth = 2;
        for (const [ox, oy] of [[-21, -11], [21, -16], [-5, 7], [5, 7]] as [number, number][]) {
          ctx.beginPath(); ctx.moveTo(b.x + ox, b.y + oy); ctx.lineTo(b.x + ox * 1.24, b.y + oy + 5); ctx.stroke();
        }
        // cabeça de abóbora sorrindo e chapéu
        ctx.fillStyle = "#e8913a";
        this.circ(b.x + sway * 0.4, b.y - 25, 8.6); ctx.fill();
        ctx.fillStyle = "#5d4028";
        this.circ(b.x + sway * 0.4 - 3, b.y - 27, 1.3); ctx.fill();
        this.circ(b.x + sway * 0.4 + 3, b.y - 27, 1.3); ctx.fill();
        ctx.strokeStyle = "#5d4028"; ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.arc(b.x + sway * 0.4, b.y - 23.4, 3.8, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        ctx.fillStyle = "#e0c06a";
        this.ell(b.x + sway * 0.4, b.y - 32.6, 13.4, 3.4); ctx.fill();
        this.rr(b.x + sway * 0.4 - 6.4, b.y - 40, 12.8, 8.4, 3); ctx.fill();
        // corvo assustado fugindo em círculo
        const ca = this.time * 0.9 + b.x;
        const cxp = b.x + Math.cos(ca) * 34, cyp = b.y - 38 + Math.sin(ca * 2.3) * 5;
        ctx.strokeStyle = "#33302e"; ctx.lineWidth = 2.2;
        const flap = Math.sin(this.time * 13 + b.x) * 3.6;
        ctx.beginPath();
        ctx.moveTo(cxp - 7, cyp + flap);
        ctx.quadraticCurveTo(cxp, cyp - 3.4, cxp + 7, cyp + flap);
        ctx.stroke();
        break;
      }
      case "colmeia": {
        for (const [ox, oy, sc] of [[-13, 8, 0.82], [13, 8, 0.82], [0, -2, 1]] as [number, number, number][]) {
          ctx.save(); ctx.translate(b.x + ox, b.y + oy); ctx.scale(sc, sc);
          for (let i = 0; i < 3; i++) {
            ctx.fillStyle = ["#e8b84a", "#f0c453", "#e8a83a"][i]!;
            this.rr(-13 + i * 1.6, 8 - i * 10.4, 26 - i * 3.2, 10.6, 3.4);
            ctx.fill();
            ctx.strokeStyle = "rgba(150,96,30,0.6)"; ctx.lineWidth = 1.4; ctx.stroke();
          }
          ctx.fillStyle = "#8a5f2c";
          this.poly([[-15, -22], [0, -31], [15, -22]]);
          ctx.fill();
          ctx.fillStyle = "#5d4028";
          this.rr(-4.4, 12.4, 8.8, 4.6, 2.2); ctx.fill();
          ctx.restore();
        }
        // abelhas orbitando com rastro pontilhado
        for (let i = 0; i < 6; i++) {
          const a = this.time * (1.6 + i * 0.14) + i * 1.13 + b.x;
          const bx = b.x + Math.cos(a) * (24 + i * 2.4), by = b.y - 16 + Math.sin(a * 1.7) * 11;
          ctx.fillStyle = "#e8b84a";
          this.ell(bx, by, 3.4, 2.6, Math.cos(a) * 0.5); ctx.fill();
          ctx.strokeStyle = "#5d4028"; ctx.lineWidth = 1.3;
          ctx.beginPath(); ctx.moveTo(bx - 0.8, by - 2.4); ctx.lineTo(bx - 0.8, by + 2.4); ctx.stroke();
          ctx.fillStyle = "rgba(255,255,255,0.75)";
          const flap = Math.abs(Math.sin(this.time * 26 + i * 3)) * 3;
          this.ell(bx - 1, by - 3.4 - flap * 0.4, 3.2, 1.6, -0.5); ctx.fill();
        }
        break;
      }
      case "composteira": {
        // caixote de ripas com monte de folhas e um brotinho orgulhoso
        ctx.fillStyle = "#a87e52";
        this.rr(b.x - 21, b.y - 6, 42, 26, 3); ctx.fill();
        ctx.strokeStyle = "rgba(94,66,38,0.75)"; ctx.lineWidth = 2;
        for (const oy of [0, 8.6, 17.2]) { ctx.beginPath(); ctx.moveTo(b.x - 21, b.y - 6 + oy); ctx.lineTo(b.x + 21, b.y - 6 + oy); ctx.stroke(); }
        for (const ox of [-21, -7, 7, 21]) { ctx.beginPath(); ctx.moveTo(b.x + ox, b.y - 6); ctx.lineTo(b.x + ox, b.y + 20); ctx.stroke(); }
        ctx.fillStyle = "#6e5233";
        this.ell(b.x, b.y - 8, 19, 7.4); ctx.fill();
        for (const [ox, oy, col] of [[-11, -11, "#c9822e"], [-2, -14, "#7fae4a"], [8, -11, "#b86a24"], [3, -8, "#8aa854"]] as [number, number, string][]) {
          ctx.fillStyle = col;
          this.ell(b.x + ox, b.y + oy, 5.6, 3.4, ox * 0.06); ctx.fill();
        }
        ctx.strokeStyle = "#4c9436"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(b.x + 1, b.y - 13); ctx.quadraticCurveTo(b.x + 1, b.y - 20, b.x + 2, b.y - 25); ctx.stroke();
        ctx.fillStyle = "#6fbf4a";
        this.ell(b.x - 3.4, b.y - 26, 5, 2.8, -0.55); ctx.fill();
        this.ell(b.x + 6.4, b.y - 27, 5, 2.8, 0.55); ctx.fill();
        // minhoca feliz
        ctx.strokeStyle = "#d98a9a"; ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(b.x - 15, b.y + 23);
        ctx.quadraticCurveTo(b.x - 10, b.y + 18.4, b.x - 5, b.y + 23);
        ctx.stroke();
        break;
      }
      case "caixa-entregas": {
        // quadro de pedidos com telhadinho, cartas pregadas e caixote
        ctx.strokeStyle = "#7d5a36"; ctx.lineWidth = 4.4; ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(b.x - 16, b.y + 20); ctx.lineTo(b.x - 16, b.y - 14); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(b.x + 16, b.y + 20); ctx.lineTo(b.x + 16, b.y - 14); ctx.stroke();
        ctx.fillStyle = "#8a6540";
        this.rr(b.x - 22, b.y - 16, 44, 30, 3); ctx.fill();
        ctx.strokeStyle = "rgba(70,48,28,0.7)"; ctx.lineWidth = 1.8; ctx.stroke();
        ctx.fillStyle = "#b85c48";
        this.poly([[b.x - 26, b.y - 15], [b.x, b.y - 27], [b.x + 26, b.y - 15]]);
        ctx.fill();
        const papers: [number, number, number][] = [[-13, -9, -0.08], [1, -11, 0.06], [12, -4, -0.05], [-7, 2, 0.09], [7, 4, -0.1]];
        for (const [ox, oy, rot] of papers) {
          ctx.save(); ctx.translate(b.x + ox, b.y + oy); ctx.rotate(rot + Math.sin(this.time * 2.4 + ox) * 0.03);
          ctx.fillStyle = "#fff6e0";
          this.rr(-6, -7.4, 12, 14.8, 1.6); ctx.fill();
          ctx.strokeStyle = "rgba(150,120,80,0.6)"; ctx.lineWidth = 1; ctx.stroke();
          ctx.strokeStyle = "rgba(110,82,52,0.75)";
          for (const ly of [-3.4, 0, 3.4]) { ctx.beginPath(); ctx.moveTo(-3.8, ly); ctx.lineTo(3.8, ly); ctx.stroke(); }
          ctx.fillStyle = "#d94f6a";
          this.circ(0, -6.2, 1.7); ctx.fill();
          ctx.restore();
        }
        ctx.fillStyle = "#a87e52";
        this.rr(b.x + 14, b.y + 12, 17, 13, 2); ctx.fill();
        ctx.strokeStyle = "rgba(94,66,38,0.7)"; ctx.lineWidth = 1.6;
        ctx.strokeRect(b.x + 14, b.y + 12, 17, 13);
        ctx.beginPath(); ctx.moveTo(b.x + 14, b.y + 18.4); ctx.lineTo(b.x + 31, b.y + 18.4); ctx.stroke();
        break;
      }
      case "fundicao": {
        // fundição: chaminé alta de tijolo, cadinho incandescente com
        // canal de metal líquido, lingotes empilhados e fumaça densa —
        // o topo da cadeia do ferreiro, brilho maior que forja/ferraria
        const lvl = b.level ?? 1;
        const flick = 0.8 + Math.sin(this.time * 10 + b.x) * 0.2;
        // chaminé alta (cresce com o nível)
        const chimH = 34 + lvl * 7;
        ctx.fillStyle = "#7a5a48";
        this.rr(b.x + w * 0.26, top + 16 - chimH, 13, chimH, 2);
        ctx.fill();
        ctx.fillStyle = "#5d4434";
        for (let i = 0; i < 4; i++) ctx.fillRect(b.x + w * 0.26, top + 16 - chimH + 6 + i * (chimH / 4), 13, 2.2);
        ctx.fillStyle = "#4a3826";
        this.rr(b.x + w * 0.26 - 2, top + 12 - chimH, 17, 6, 2);
        ctx.fill();
        for (let i = 0; i < 5; i++) {
          const ph = (this.time * 0.34 + i / 5) % 1;
          ctx.fillStyle = `rgba(120,112,104,${(0.6 * cycleEnvelope(ph)).toFixed(3)})`;
          ctx.fillRect(b.x + w * 0.26 + 6.5 + ph * 16 - (4 + ph * 8), top + 8 - chimH - ph * 38 - (4 + ph * 8), (4 + ph * 8) * 2, (4 + ph * 8) * 2);
        }
        // forno de fundir com boca larga e halo quente
        ctx.fillStyle = `rgba(255,150,60,${(0.22 * flick).toFixed(3)})`;
        this.ell(b.x + w / 2 + 2, b.y + 2, 24 + lvl * 3, 17 + lvl * 2);
        ctx.fill();
        ctx.fillStyle = "#54463a";
        this.rr(b.x + w / 2 - 8, b.y - 16, 28, 34, 4);
        ctx.fill();
        ctx.fillStyle = `rgba(255,150,50,${(0.88 * flick).toFixed(3)})`;
        this.rr(b.x + w / 2 - 2, b.y - 8, 16, 18, 6);
        ctx.fill();
        ctx.fillStyle = `rgba(255,232,170,${(0.95 * flick).toFixed(3)})`;
        this.rr(b.x + w / 2 + 2, b.y - 3, 8, 11, 4);
        ctx.fill();
        // canal de metal líquido escorrendo para o molde
        ctx.strokeStyle = `rgba(255,180,80,${(0.9 * flick).toFixed(3)})`;
        ctx.lineWidth = 3.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(b.x + w / 2 + 6, b.y + 12);
        ctx.lineTo(b.x + w / 2 - 12, b.y + 18);
        ctx.stroke();
        ctx.fillStyle = "#6e6258";
        this.rr(b.x + w / 2 - 24, b.y + 14, 15, 7, 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255,200,110,${(0.85 * flick).toFixed(3)})`;
        ctx.fillRect(b.x + w / 2 - 22, b.y + 15.4, 11, 2.6);
        // pilha de lingotes e bigorna
        for (let i = 0; i < 4; i++) {
          ctx.fillStyle = i % 2 ? "#e8ecf2" : "#c4c9d2";
          ctx.fillRect(b.x - w / 2 - 14 + (i % 2) * 4, b.y + 16 - Math.floor(i / 2) * 4.4, 17, 3.6);
        }
        ctx.fillStyle = "#3f3f48";
        this.rr(b.x - 14, b.y + 11, 18, 6.4, 2);
        ctx.fill();
        this.rr(b.x - 9, b.y + 17, 7.4, 7, 1.6);
        ctx.fill();
        for (let i = 0; i < 5; i++) {
          const ph = (this.time * 1.9 + i / 5) % 1;
          ctx.fillStyle = `rgba(255,196,96,${(0.9 * cycleEnvelope(ph)).toFixed(3)})`;
          this.circ(b.x - 5 + Math.sin(i * 7.3) * 9 * ph, b.y + 9 - ph * 17, 1.8);
          ctx.fill();
        }
        break;
      }
      case "fazenda-galpao": {
        // galpão da fazenda: telhado grande de duas águas sobre o corpo,
        // portão largo com X, fardos de feno e silo ao lado
        const roofCol = buildingById(b.type)?.roof ?? "#9a4a34";
        ctx.fillStyle = mixColor(roofCol, "#4a2c18", 0.24);
        this.poly([[b.x - w / 2 - 9, top + 16], [b.x - w * 0.3, top - 8], [b.x + w * 0.3, top - 8], [b.x + w / 2 + 9, top + 16]]);
        ctx.fill();
        ctx.fillStyle = roofCol;
        this.poly([[b.x - w / 2 - 9, top + 16], [b.x - w * 0.3, top - 8], [b.x + w * 0.3, top - 8], [b.x + w * 0.34, top + 16]]);
        ctx.fill();
        ctx.strokeStyle = "rgba(80,44,24,0.4)";
        ctx.lineWidth = 1.6;
        for (let i = 1; i <= 3; i++) {
          const yy = top - 8 + i * 6;
          ctx.beginPath();
          ctx.moveTo(b.x - w * 0.3 - i * (w * 0.055), yy);
          ctx.lineTo(b.x + w * 0.3 + i * (w * 0.02), yy);
          ctx.stroke();
        }
        // portão largo com travessa em X
        ctx.fillStyle = "#8a6540";
        this.rr(b.x - 17, b.y + h / 2 - 32, 34, 32, 3);
        ctx.fill();
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 3;
        ctx.strokeRect(b.x - 17, b.y + h / 2 - 32, 34, 32);
        ctx.beginPath();
        ctx.moveTo(b.x - 17, b.y + h / 2 - 32); ctx.lineTo(b.x + 17, b.y + h / 2);
        ctx.moveTo(b.x + 17, b.y + h / 2 - 32); ctx.lineTo(b.x - 17, b.y + h / 2);
        ctx.moveTo(b.x, b.y + h / 2 - 32); ctx.lineTo(b.x, b.y + h / 2);
        ctx.stroke();
        // janelinha do sótão sob a cumeeira
        ctx.fillStyle = this.isNight() ? "#ffd98a" : "#b8ccd2";
        ctx.fillRect(b.x - 5, top + 18, 10, 10);
        ctx.strokeStyle = "rgba(110,74,44,0.7)";
        ctx.lineWidth = 1.4;
        ctx.strokeRect(b.x - 5, top + 18, 10, 10);
        // silo de grãos ao lado
        ctx.fillStyle = "#c9bda6";
        this.rr(b.x + w / 2 + 2, b.y - 30, 20, 56, 7);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.strokeStyle = "rgba(130,114,88,0.55)";
        for (let i = 1; i <= 3; i++) {
          ctx.beginPath();
          ctx.moveTo(b.x + w / 2 + 3, b.y - 30 + i * 14);
          ctx.lineTo(b.x + w / 2 + 21, b.y - 30 + i * 14);
          ctx.stroke();
        }
        ctx.fillStyle = "#8a6a35";
        ctx.beginPath();
        ctx.arc(b.x + w / 2 + 12, b.y - 30, 10.4, Math.PI, Math.PI * 2);
        ctx.fill();
        // fardos de feno na frente
        for (const [ox, oy, r] of [[-w / 2 - 8, 16, 9], [-w / 2 + 8, 20, 7.4]] as [number, number, number][]) {
          ctx.fillStyle = "#e0c06a";
          this.circ(b.x + ox, b.y + oy, r);
          ctx.fill();
          ctx.strokeStyle = "#b8933f";
          ctx.lineWidth = 1.8;
          this.circ(b.x + ox, b.y + oy, r * 0.62);
          ctx.stroke();
          this.circ(b.x + ox, b.y + oy, r * 0.3);
          ctx.stroke();
        }
        break;
      }
      case "joalheria": {
        // joalheria/lapidação: placa com gema facetada, toldo fino e
        // vitrine brilhando com pedras coloridas
        ctx.fillStyle = "#7a4a72";
        for (let i = 0; i < 6; i++) {
          ctx.fillStyle = i % 2 ? "#f2e4c0" : "#7a4a72";
          ctx.fillRect(b.x - w / 2 + 3 + i * 10.4, b.y + h / 2 - 27, 10.4, 9);
        }
        // vitrine
        ctx.fillStyle = this.isNight() ? "#ffe2a0" : "#cfe4e8";
        this.rr(b.x - 22, b.y + 4, 44, 15, 3);
        ctx.fill();
        ctx.strokeStyle = "#6e4a2c";
        ctx.lineWidth = 2;
        ctx.stroke();
        const gemCols = ["#7a4a9d", "#e8a83a", "#b83a32", "#5f9680", "#eef2f6"];
        gemCols.forEach((col, i) => {
          const gx = b.x - 16 + i * 8, gy = b.y + 11.5;
          ctx.fillStyle = col;
          this.poly([[gx, gy - 4.6], [gx + 3.6, gy + 2.6], [gx - 3.6, gy + 2.6]]);
          ctx.fill();
          ctx.fillStyle = "rgba(255,255,255,0.85)";
          ctx.fillRect(gx - 1, gy - 3.4, 1.8, 1.8);
        });
        // placa pendurada com gema grande
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(b.x + w / 2 - 4, top + 14);
        ctx.lineTo(b.x + w / 2 + 12, top + 14);
        ctx.moveTo(b.x + w / 2 + 8, top + 14);
        ctx.lineTo(b.x + w / 2 + 8, top + 20);
        ctx.stroke();
        const sway = Math.sin(this.time * 1.8 + b.x) * 1.6;
        ctx.fillStyle = "#7a4a9d";
        this.poly([[b.x + w / 2 + 8 + sway, top + 20], [b.x + w / 2 + 16 + sway, top + 28],
          [b.x + w / 2 + 8 + sway, top + 40], [b.x + w / 2 + sway, top + 28]]);
        ctx.fill();
        ctx.fillStyle = "#c9a8e8";
        this.poly([[b.x + w / 2 + 8 + sway, top + 20], [b.x + w / 2 + 8 + sway, top + 40],
          [b.x + w / 2 + sway, top + 28]]);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,0.9)";
        ctx.fillRect(b.x + w / 2 + 5.4 + sway, top + 24, 2.4, 2.4);
        break;
      }
      case "estabulo": {
        // estábulo: baias abertas em arco, feno, ferradura na fachada,
        // cocho e cercadinho na frente
        for (let i = 0; i < 3; i++) {
          const sx = b.x - w / 2 + 8 + i * ((w - 16) / 3);
          const sw = (w - 16) / 3 - 5;
          ctx.fillStyle = "#4a3826";
          ctx.beginPath();
          ctx.moveTo(sx, b.y + h / 2 - 2);
          ctx.lineTo(sx, b.y - 8);
          ctx.quadraticCurveTo(sx + sw / 2, b.y - 19, sx + sw, b.y - 8);
          ctx.lineTo(sx + sw, b.y + h / 2 - 2);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = "#7d5a36";
          ctx.lineWidth = 2.4;
          ctx.stroke();
          // meia-porta da baia + feno aparecendo
          ctx.fillStyle = "#8a6540";
          ctx.fillRect(sx + 1.4, b.y + h / 2 - 13, sw - 2.8, 11);
          ctx.fillStyle = "#e0c06a";
          this.ell(sx + sw / 2, b.y + h / 2 - 13.4, sw * 0.36, 3.4);
          ctx.fill();
        }
        // ferradura da sorte sobre a baia do meio
        ctx.strokeStyle = "#4a4a52";
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        ctx.arc(b.x, top + 22, 7, Math.PI * 0.85, Math.PI * 2.15);
        ctx.stroke();
        ctx.fillStyle = "#d8dce4";
        for (const a of [0.2, 0.9, 1.6, 2.3]) {
          this.circ(b.x + Math.cos(Math.PI + a) * 7, top + 22 + Math.sin(Math.PI + a) * 7, 1.3);
          ctx.fill();
        }
        // cocho com água e cercadinho
        ctx.fillStyle = "#7d5a36";
        this.rr(b.x + w / 2 + 4, b.y + 14, 22, 8, 2.4);
        ctx.fill();
        ctx.fillStyle = "#5fb6d8";
        ctx.fillRect(b.x + w / 2 + 6, b.y + 15.4, 18, 2.6);
        ctx.strokeStyle = "rgba(110,79,48,0.9)";
        ctx.lineWidth = 2.6;
        this.rr(b.x - w / 2 - 16, b.y + 8, 30, 19, 5);
        ctx.stroke();
        ctx.fillStyle = "#e0c06a";
        this.ell(b.x - w / 2 - 1, b.y + 20, 8.4, 4.8);
        ctx.fill();
        break;
      }
      case "centro-treinamento": {
        // pátio de terra batida na frente, cercado baixo e bandeiras
        ctx.fillStyle = "rgba(186,152,104,0.85)";
        this.ell(b.x, b.y + h / 2 + 16, w * 0.62, 24);
        ctx.fill();
        ctx.strokeStyle = "rgba(120,92,58,0.65)";
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = "rgba(150,116,72,0.5)";
        this.ell(b.x, b.y + h / 2 + 16, w * 0.4, 14);
        ctx.fill();
        for (const side of [-1, 1]) {
          const fx = b.x + side * (w / 2 + 8);
          ctx.strokeStyle = "#5d4630";
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(fx, b.y + h / 2 + 22); ctx.lineTo(fx, top - 14); ctx.stroke();
          const wave = Math.sin(this.time * 5 + side * 2) * 3;
          ctx.fillStyle = side < 0 ? "#a83232" : "#d9a441";
          this.poly([[fx, top - 14], [fx + side * 20, top - 9 + wave], [fx, top - 3]]);
          ctx.fill();
        }
        // bonecos de treino: poste, braços de cruz e cabeça de palha
        for (let i = 0; i < 3; i++) {
          const dx = b.x - 34 + i * 34, dy = b.y + h / 2 + 20 + (i % 2) * 7;
          ctx.strokeStyle = "#7d5a36";
          ctx.lineWidth = 3.4;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(dx, dy); ctx.lineTo(dx, dy - 24);
          ctx.moveTo(dx - 10, dy - 17); ctx.lineTo(dx + 10, dy - 17);
          ctx.stroke();
          ctx.fillStyle = "#c9a86a";
          this.rr(dx - 6, dy - 20, 12, 13, 3);
          ctx.fill();
          ctx.fillStyle = "#e0c06a";
          this.circ(dx, dy - 27, 5.4);
          ctx.fill();
          ctx.strokeStyle = INK_SOFT;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }
        // soldados treinando: golpe de espada de madeira com
        // avanço/recuo contínuo (mesma régua do humano, WORLD_SCALE)
        for (let i = 0; i < 2; i++) {
          const swing = Math.sin(this.time * 3.4 + i * 2.4);
          const lunge = Math.max(0, swing) * 3.2;
          const dx = b.x - 17 + i * 38 + lunge, dy = b.y + h / 2 + 30;
          const bobT = Math.abs(Math.sin(this.time * 3.4 + i * 2.4)) * 0.9;
          this.creatureShadow(dx, dy + 3, 7, 2.6, 0.26);
          capsule(ctx, dx - 2.2, dy - 2.6, dx - 3.4 - lunge * 0.5, dy + 3.2, 3, "#6b543a", false);
          capsule(ctx, dx + 2.2, dy - 2.6, dx + 3.8 + lunge * 0.4, dy + 3.2, 3, "#7a6248", false);
          washBlob(ctx, [
            [dx - 4.4, dy - 10.8 - bobT], [dx + 4.4, dy - 10.8 - bobT],
            [dx + 4.9, dy - 2.4], [dx, dy - 1.4], [dx - 4.9, dy - 2.4],
          ], "#a83232", i + 3, 1.3);
          // escudo de treino no outro braço
          washEllipse(ctx, dx - 6.4, dy - 6.6 - bobT, 3.1, 4.6, "#8a6540", 0.06, i, 1.3);
          washEllipse(ctx, dx - 6.4, dy - 6.6 - bobT, 1.4, 1.4, "#d9a441", 0, i + 2, 1);
          washEllipse(ctx, dx + 0.4, dy - 14.6 - bobT, 3.7, 3.9, "#e8b88a", 0, i + 4, 1.2);
          ctx.fillStyle = "#b8bcc2";
          ctx.beginPath();
          ctx.ellipse(dx + 0.4, dy - 16.4 - bobT, 4.1, 3.4, 0, Math.PI, Math.PI * 2);
          ctx.quadraticCurveTo(dx + 0.4, dy - 14.6 - bobT, dx - 3.7, dy - 16.4 - bobT);
          ctx.closePath();
          ctx.fill();
          inkOutline(ctx, 1.1, 0.45);
          const armAng = swing * 0.95 - 0.5;
          const handTx = dx + 4 + Math.cos(armAng) * 5.4;
          const handTy = dy - 8.6 - bobT + Math.sin(armAng) * 5.4;
          capsule(ctx, dx + 3.8, dy - 9.6 - bobT, handTx, handTy, 3.2, "#94423c");
          capsule(ctx, handTx, handTy,
            handTx + Math.cos(armAng) * 9.6, handTy + Math.sin(armAng) * 9.6,
            2.7, "#b08a5a", false);
        }
        // placa com espadas cruzadas sobre a porta
        ctx.strokeStyle = "#d8dce4";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(b.x - 8, top + 8); ctx.lineTo(b.x + 8, top + 22);
        ctx.moveTo(b.x + 8, top + 8); ctx.lineTo(b.x - 8, top + 22);
        ctx.stroke();
        break;
      }
      case "praca-fonte": {
        // calçamento, bancos e lamparinas ao redor da fonte
        ctx.fillStyle = "#c9b48c";
        this.ell(b.x, b.y + 14, w * 0.66, 34);
        ctx.fill();
        ctx.strokeStyle = "rgba(130,100,62,0.55)";
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.strokeStyle = "rgba(150,124,84,0.5)";
        ctx.lineWidth = 1.6;
        this.ell(b.x, b.y + 14, w * 0.5, 25);
        ctx.stroke();
        // bacia de pedra com água animada
        this.shadow(b.x, b.y + 26, 34, 7, 0.26);
        ctx.fillStyle = "#9a9182";
        this.ell(b.x, b.y + 12, 36, 15);
        ctx.fill();
        ctx.fillStyle = "#b8ae9a";
        this.ell(b.x, b.y + 8, 36, 15);
        ctx.fill();
        const frozenF = this.riverVis.frozen;
        ctx.fillStyle = frozenF ? "#d8e6e4" : ORIG.turquoise;
        this.ell(b.x, b.y + 8, 30, 11.6);
        ctx.fill();
        ctx.fillStyle = "rgba(220,245,240,0.65)";
        this.ell(b.x - 10, b.y + 4.6, 13, 4);
        ctx.fill();
        if (!frozenF) {
          // ondinhas e jatos caindo da taça de cima
          ctx.strokeStyle = "rgba(244,251,246,0.8)";
          ctx.lineWidth = 1.7;
          for (let i = 0; i < 3; i++) {
            const ringK = (this.time * 0.42 + i / 3) % 1;
            const rr2 = ringK * 24 + 5;
            ctx.globalAlpha = 0.75 * cycleEnvelope(ringK);
            ctx.beginPath();
            ctx.ellipse(b.x, b.y + 9, rr2, rr2 * 0.38, 0, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
          ctx.strokeStyle = "rgba(159,208,210,0.9)";
          ctx.lineWidth = 2.2;
          ctx.lineCap = "round";
          for (const side of [-1, 1]) {
            const wob = Math.sin(this.time * 6 + side) * 1.6;
            ctx.beginPath();
            ctx.moveTo(b.x + side * 8, b.y - 16);
            ctx.quadraticCurveTo(b.x + side * 17, b.y - 8 + wob, b.x + side * 19, b.y + 6);
            ctx.stroke();
          }
          // gotinhas no topo do jato
          for (let i = 0; i < 5; i++) {
            const ph = (this.time * 0.9 + i / 5) % 1;
            ctx.fillStyle = `rgba(220,245,240,${(0.9 * cycleEnvelope(ph)).toFixed(3)})`;
            this.circ(b.x + Math.sin(i * 7) * 4, b.y - 24 - Math.sin(ph * Math.PI) * 9, 1.7);
            ctx.fill();
          }
        }
        // pilar central + taça superior
        ctx.fillStyle = "#8f8678";
        ctx.fillRect(b.x - 3.4, b.y - 16, 6.8, 24);
        ctx.fillStyle = "#b8ae9a";
        this.ell(b.x, b.y - 17, 13, 5);
        ctx.fill();
        ctx.fillStyle = frozenF ? "#d8e6e4" : ORIG.turquoiseLight;
        this.ell(b.x, b.y - 18.4, 10.4, 3.8);
        ctx.fill();
        ctx.fillStyle = "#d9a441";
        this.circ(b.x, b.y - 26, 3.6);
        ctx.fill();
        // bancos e lamparinas nos quatro cantos
        for (const [ox, oy] of [[-46, 22], [46, 22], [-40, -2], [40, -2]] as [number, number][]) {
          ctx.fillStyle = "#8a6a45";
          this.rr(b.x + ox - 11, b.y + oy, 22, 4.6, 2);
          ctx.fill();
          this.rr(b.x + ox - 11, b.y + oy - 6, 22, 3.4, 1.6);
          ctx.fill();
          ctx.fillStyle = "#6e5233";
          ctx.fillRect(b.x + ox - 9, b.y + oy + 4.6, 3.4, 5);
          ctx.fillRect(b.x + ox + 5.6, b.y + oy + 4.6, 3.4, 5);
        }
        for (const side of [-1, 1]) {
          const lx = b.x + side * (w / 2 + 2), ly = b.y + 26;
          ctx.strokeStyle = "#4a3826";
          ctx.lineWidth = 2.6;
          ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx, ly - 24); ctx.stroke();
          const lit = this.isNight();
          ctx.fillStyle = lit ? "#ffd98a" : "#e8dcc0";
          this.rr(lx - 4.4, ly - 32, 8.8, 9.4, 2.4);
          ctx.fill();
          ctx.strokeStyle = "rgba(74,56,38,0.8)";
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = "#6e4a2c";
          this.poly([[lx - 6, ly - 32], [lx + 6, ly - 32], [lx, ly - 38]]);
          ctx.fill();
        }
        // flores no calçamento
        const flowerCols = ["#e8a8bf", "#e8c85a", "#f2ead8"];
        for (let i = 0; i < 10; i++) {
          const ang = (i / 10) * Math.PI * 2 + 0.3;
          ctx.fillStyle = flowerCols[i % 3]!;
          this.circ(b.x + Math.cos(ang) * w * 0.56, b.y + 14 + Math.sin(ang) * 28, 2.3);
          ctx.fill();
        }
        break;
      }
      case "escola": {
        // bandeira, sino e placa de livro sobre a porta
        const fx = b.x + w / 2 - 4;
        ctx.strokeStyle = "#5d4630";
        ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.moveTo(fx, top + 16); ctx.lineTo(fx, top - 20); ctx.stroke();
        const wave = Math.sin(this.time * 4.6) * 2.6;
        ctx.fillStyle = "#3f7a8a";
        this.poly([[fx, top - 20], [fx + 19, top - 15 + wave], [fx, top - 9]]);
        ctx.fill();
        ctx.fillStyle = "#f6e8c4";
        this.circ(fx + 6, top - 14.6 + wave * 0.4, 2.2);
        ctx.fill();
        // sino da escola
        ctx.fillStyle = "#8a6a45";
        ctx.fillRect(b.x - w / 2 + 2, top + 2, 13, 3.4);
        ctx.fillStyle = "#d9a441";
        this.poly([[b.x - w / 2 + 5, top + 5.4], [b.x - w / 2 + 12, top + 5.4],
          [b.x - w / 2 + 13.4, top + 13], [b.x - w / 2 + 3.6, top + 13]]);
        ctx.fill();
        // livro aberto pintado na placa
        ctx.fillStyle = "#f6eeda";
        this.rr(b.x - 13, top + 6, 26, 15, 2.4);
        ctx.fill();
        ctx.strokeStyle = "rgba(110,74,44,0.8)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath(); ctx.moveTo(b.x, top + 7); ctx.lineTo(b.x, top + 20); ctx.stroke();
        ctx.strokeStyle = "rgba(90,70,50,0.65)";
        ctx.lineWidth = 1.3;
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(b.x - 10, top + 10 + i * 3.6); ctx.lineTo(b.x - 2.6, top + 10 + i * 3.6);
          ctx.moveTo(b.x + 2.6, top + 10 + i * 3.6); ctx.lineTo(b.x + 10, top + 10 + i * 3.6);
          ctx.stroke();
        }
        // quadro negro encostado na parede, com giz
        ctx.fillStyle = "#3a4a42";
        this.rr(b.x - w / 2 - 15, b.y + 2, 24, 19, 2.4);
        ctx.fill();
        ctx.strokeStyle = "#8a6a45";
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.strokeStyle = "rgba(246,242,230,0.85)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(b.x - w / 2 - 11, b.y + 8); ctx.lineTo(b.x - w / 2 + 3, b.y + 8);
        ctx.moveTo(b.x - w / 2 - 11, b.y + 13); ctx.lineTo(b.x - w / 2 - 1, b.y + 13);
        ctx.stroke();
        ctx.fillStyle = "#f6f2e6";
        ctx.font = "700 8.5px Alegreya, Georgia, serif";
        ctx.textAlign = "center";
        ctx.fillText("A B C", b.x - w / 2 - 3, b.y + 19.4);
        // banquinhos e mochilas na frente
        for (let i = 0; i < 3; i++) {
          const dx = b.x - 24 + i * 24, dy = b.y + h / 2 + 12;
          ctx.fillStyle = "#a87e52";
          this.rr(dx - 8, dy, 16, 4, 1.8);
          ctx.fill();
          ctx.fillStyle = ["#b83a32", "#5f8a8c", "#e8b84a"][i]!;
          this.rr(dx + 5, dy - 6, 7, 8, 2.4);
          ctx.fill();
        }
        break;
      }
      case "portao-muralha": {
        // estrada passando pelo arco
        ctx.fillStyle = "rgba(196,164,110,0.8)";
        this.rr(b.x - 15, b.y - h / 2 - 6, 30, h + 30, 6);
        ctx.fill();
        // duas torres de pedra com ameias
        for (const side of [-1, 1]) {
          const tx = b.x + side * 30;
          creamWall(ctx, tx - 15, b.y - h / 2 + 8, 30, h - 4, "#ddd2ba", false);
          ctx.fillStyle = "#8f8678";
          for (let i = 0; i < 3; i++) {
            ctx.fillRect(tx - 15 + i * 11, b.y - h / 2 - 2, 7.4, 10);
          }
          ctx.fillStyle = this.isNight() ? "#ffd98a" : "#5d6a72";
          ctx.fillRect(tx - 3.4, b.y - 12, 6.8, 10);
          ctx.strokeStyle = "rgba(74,64,52,0.7)";
          ctx.lineWidth = 1.3;
          ctx.strokeRect(tx - 3.4, b.y - 12, 6.8, 10);
          // fiadas de pedra
          ctx.strokeStyle = "rgba(110,100,84,0.55)";
          ctx.lineWidth = 1.4;
          for (let i = 1; i < 4; i++) {
            ctx.beginPath();
            ctx.moveTo(tx - 14, b.y - h / 2 + 8 + i * 14);
            ctx.lineTo(tx + 14, b.y - h / 2 + 8 + i * 14);
            ctx.stroke();
          }
          // estandarte pendurado
          const wave = Math.sin(this.time * 4 + side * 2) * 2;
          ctx.fillStyle = side < 0 ? "#a83232" : "#d9a441";
          this.poly([[tx - 6, b.y - h / 2 + 16], [tx + 6, b.y - h / 2 + 16],
            [tx + wave, b.y - h / 2 + 34]]);
          ctx.fill();
          // tocha na base da torre
          const torchX = tx - side * 17, torchY = b.y + h / 2 - 12;
          ctx.strokeStyle = "#4a3826";
          ctx.lineWidth = 2.6;
          ctx.beginPath(); ctx.moveTo(torchX, torchY + 12); ctx.lineTo(torchX, torchY); ctx.stroke();
          const flick = 0.88 + Math.sin(this.time * 11 + side * 3) * 0.12;
          ctx.fillStyle = "#e8913a";
          ctx.fillRect(torchX - 3, torchY - 8 * flick, 6, 8.6 * flick);
          ctx.fillStyle = "#ffe9a8";
          ctx.fillRect(torchX - 1.5, torchY - 5.4 * flick, 3, 5 * flick);
        }
        // arco ligando as torres, com brasão no meio
        ctx.fillStyle = "#9a9182";
        this.rr(b.x - 32, b.y - h / 2 + 2, 64, 17, 5);
        ctx.fill();
        ctx.strokeStyle = INK_SOFT;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "#8f8678";
        for (let i = 0; i < 5; i++) {
          ctx.fillRect(b.x - 30 + i * 13.4, b.y - h / 2 - 6, 8, 9);
        }
        ctx.fillStyle = "#d9a441";
        this.circ(b.x, b.y - h / 2 + 10.4, 6.4);
        ctx.fill();
        ctx.strokeStyle = "#8a5f14";
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.fillStyle = "#8a5f14";
        this.circ(b.x, b.y - h / 2 + 10.4, 2.4);
        ctx.fill();
        // vão do portão: sombra, grade de ferro erguida e portas abertas
        ctx.fillStyle = "#3a322a";
        this.rr(b.x - 15, b.y - h / 2 + 19, 30, h - 15, 8);
        ctx.fill();
        ctx.strokeStyle = "#6e6258";
        ctx.lineWidth = 2.6;
        for (let i = 0; i < 5; i++) {
          const gx = b.x - 12 + i * 6;
          ctx.beginPath();
          ctx.moveTo(gx, b.y - h / 2 + 20);
          ctx.lineTo(gx, b.y - h / 2 + 34);
          ctx.stroke();
          ctx.fillStyle = "#6e6258";
          this.poly([[gx - 2, b.y - h / 2 + 34], [gx + 2, b.y - h / 2 + 34], [gx, b.y - h / 2 + 39]]);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.moveTo(b.x - 14, b.y - h / 2 + 27);
        ctx.lineTo(b.x + 14, b.y - h / 2 + 27);
        ctx.stroke();
        for (const side of [-1, 1]) {
          ctx.fillStyle = "#7d5a36";
          this.rr(b.x + side * 15 - (side < 0 ? 9 : 0), b.y - 2, 9, h / 2 + 4, 2.4);
          ctx.fill();
          ctx.strokeStyle = "rgba(74,56,38,0.7)";
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.fillStyle = "#4a4a52";
          ctx.fillRect(b.x + side * 15 - (side < 0 ? 9 : 0), b.y + 6, 9, 3);
        }
        break;
      }
      default: {
        // obra conhecida sem detalhe próprio: só o corpo genérico.
        // Id desconhecido (novo, ainda sem desenho): placa e caixote
        // sobre o corpo genérico — nunca quebra nem some do mapa
        if (buildingById(b.type)) break;
        ctx.fillStyle = "#a87e52";
        this.rr(b.x + 10, b.y - 10, 22, 14, 2.4);
        ctx.fill();
        ctx.strokeStyle = "rgba(94,66,38,0.8)";
        ctx.lineWidth = 1.8;
        ctx.strokeRect(b.x + 10, b.y - 10, 22, 14);
        ctx.fillStyle = "#f2e4c0";
        ctx.fillRect(b.x + 14, b.y - 6.4, 14, 2.6);
        ctx.fillRect(b.x + 14, b.y - 1.4, 10, 2.6);
        ctx.fillStyle = "#b08a5a";
        this.rr(b.x - w / 2 - 13, b.y + 12, 15, 13, 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(94,66,38,0.7)";
        ctx.strokeRect(b.x - w / 2 - 13, b.y + 12, 15, 13);
        break;
      }
    }
    void s;
  }

  // A Casa Central original de blocos: primeira casa do povoado
  // e prefeitura dele — base de pedra, parede enxaimel, telhado
  // de telha em camadas com cumeeira (cúpula dourada no fim),
  // chaminé com fumaça em espiral, janelas que acendem à noite,
  // porta com alpendre, lamparinas e estandarte da coroa. Cada era
  // ganha detalhe: cabana de troncos -> casa enxaimel -> prefeitura
  // com sino -> alas e relógio -> torres gêmeas -> cúpula dourada.
  // Mesmo footprint e mesma porta: saves e caminho não mudam.
  private drawCentral(s: GameState) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(capX(), capY() + 10);
    ctx.scale(1.04, 1.04);
    ctx.translate(-capX(), -(capY() + 10));
    const tier = s.tier ?? 0;
    const night = this.isNight();
    const cx = capX();
    const w = [92, 108, 128, 152, 178, 206][tier] ?? 128;
    const wallH = [40, 48, 60, 66, 72, 78][tier] ?? 60;
    const baseY = capY() + 34;
    const topY = baseY - wallH;
    const sheltered = this.shelteredInCentral();

    // ---- reservatório ao lado (a antiga Cisterna, parte da Central)
    const rx = cx + 86 + tier * 7, ry = capY() + 30;
    const rr2 = 17 + tier * 2.6;
    this.shadow(rx, ry + rr2 * 0.7, rr2 + 5, 6, 0.24);
    ctx.fillStyle = "#8f8271";
    this.circ(rx, ry, rr2 + 6);
    ctx.fill();
    ctx.strokeStyle = INK_SOFT;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // blocos de pedra do aro
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + 0.31;
      ctx.fillStyle = i % 2 ? "#a89a82" : "#978a74";
      this.ell(rx + Math.cos(ang) * (rr2 + 2), ry + Math.sin(ang) * (rr2 + 2), 4.6, 3.2, ang);
      ctx.fill();
    }
    const waterPct = clamp(s.water / 160, 0.12, 1);
    const wg = ctx.createRadialGradient(rx - 4, ry - 4, 2, rx, ry, rr2);
    wg.addColorStop(0, "#6fb4c4");
    wg.addColorStop(1, "#357d94");
    ctx.fillStyle = wg;
    this.circ(rx, ry, rr2 * (0.45 + waterPct * 0.55));
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.65)";
    ctx.lineWidth = 1.8;
    const rippleK = (this.time * 0.32) % 1;
    const ripple = rippleK * Math.max(10, rr2 * 0.8);
    ctx.globalAlpha = 0.65 * cycleEnvelope(rippleK);
    this.circ(rx, ry, ripple);
    ctx.stroke();
    ctx.globalAlpha = 1;

    this.shadow(cx, baseY + 7, w * 0.6, 11, 0.3);

    // ---- ajudantes de bloco
    const beam = "#4e3418";
    const gold = "#d9a441";
    const rect = (x: number, y: number, rw: number, rh: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, rw, rh);
    };
    // janela quadrada com moldura, cruzeta e luz quente à noite
    const windowBlock = (x: number, y: number, ww = 10, hh = 12, lit = true) => {
      if (night && lit) {
        const g = ctx.createRadialGradient(x, y, 2, x, y, 26);
        g.addColorStop(0, `rgba(255,205,110,${sheltered > 0 ? 0.5 : 0.36})`);
        g.addColorStop(1, "rgba(255,205,110,0)");
        ctx.fillStyle = g;
        this.circ(x, y, 26);
        ctx.fill();
      }
      rect(x - ww / 2 - 2, y - hh / 2 - 2, ww + 4, hh + 4, beam);
      rect(x - ww / 2, y - hh / 2, ww, hh, night && lit ? "#ffd98a" : "#a8c8d4");
      if (night && lit) rect(x - ww / 2, y - hh / 2, ww, 3, "#fff0bc");
      rect(x - 0.9, y - hh / 2, 1.8, hh, beam);
      rect(x - ww / 2, y - 0.9, ww, 1.8, beam);
      // peitoril com floreira a partir da casa da aldeia
      rect(x - ww / 2 - 2.5, y + hh / 2 + 2, ww + 5, 2.6, "#6e4a26");
      if (tier >= 1) {
        for (let i = -1; i <= 1; i++) {
          ctx.fillStyle = ["#c85a6a", "#e8b84a", "#8fbf5a"][i + 1] ?? "#c85a6a";
          this.circ(x + i * (ww / 3), y + hh / 2 + 1.6, 1.9);
          ctx.fill();
        }
      }
    };
    // telhado de telha em camadas: fiadas desencontradas + cumeeira
    const blockRoof = (rcx: number, rw: number, eaveY: number, rise: number, base: string, dark: string, light: string) => {
      const rows = 6;
      for (let r = 0; r < rows; r++) {
        const f0 = r / rows, f1 = (r + 1) / rows;
        const y0 = eaveY - rise * f0, y1 = eaveY - rise * f1;
        const half0 = rw / 2 * (1 - f0 * 0.62), half1 = rw / 2 * (1 - f1 * 0.62);
        ctx.fillStyle = r % 2 ? dark : base;
        this.poly([
          [rcx - half0, y0], [rcx + half0, y0],
          [rcx + half1, y1], [rcx - half1, y1],
        ]);
        ctx.fill();
        // juntas dos blocos da fiada
        ctx.strokeStyle = "rgba(74,44,26,0.42)";
        ctx.lineWidth = 1.1;
        const tiles = Math.max(3, Math.round(rw / 13));
        for (let i = 1; i < tiles; i++) {
          const tx = rcx - half0 + (half0 * 2 * i) / tiles + (r % 2 ? 4 : 0);
          if (tx > rcx + half0 - 3) continue;
          ctx.beginPath();
          ctx.moveTo(tx, y0);
          ctx.lineTo(rcx + (tx - rcx) * (half1 / Math.max(1, half0)), y1);
          ctx.stroke();
        }
        rect(rcx - half0, y0 - 1.6, half0 * 2, 1.8, light);
      }
      // cumeeira de madeira com pontas douradas
      const ridgeHalf = rw / 2 * 0.38;
      rect(rcx - ridgeHalf - 3, eaveY - rise - 3.4, ridgeHalf * 2 + 6, 4.6, beam);
      rect(rcx - ridgeHalf - 3, eaveY - rise - 3.4, ridgeHalf * 2 + 6, 1.6, "#7a5230");
      ctx.fillStyle = gold;
      this.circ(rcx - ridgeHalf - 4, eaveY - rise - 1.2, 2.4); ctx.fill();
      this.circ(rcx + ridgeHalf + 4, eaveY - rise - 1.2, 2.4); ctx.fill();
      // beiral com sombra e contorno de tinta das águas
      rect(rcx - rw / 2, eaveY - 1, rw, 3.4, "rgba(74,44,26,0.5)");
      ctx.strokeStyle = ORIG.inkLine;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(rcx - rw / 2, eaveY);
      ctx.lineTo(rcx - ridgeHalf, eaveY - rise);
      ctx.lineTo(rcx + ridgeHalf, eaveY - rise);
      ctx.lineTo(rcx + rw / 2, eaveY);
      ctx.stroke();
    };
    // parede enxaimel: reboco quente + vigas escuras à vista
    const timberWall = (x: number, y: number, ww: number, hh: number, plaster: string) => {
      rect(x, y, ww, hh, plaster);
      rect(x, y, ww, 3, "rgba(255,248,225,0.35)");
      rect(x, y + hh - 4, ww, 4, "rgba(90,62,34,0.35)");
      ctx.fillStyle = beam;
      ctx.fillRect(x, y, ww, 3.4);
      ctx.fillRect(x, y + hh - 3.4, ww, 3.4);
      const posts = Math.max(2, Math.round(ww / 26));
      for (let i = 0; i <= posts; i++) {
        ctx.fillRect(x + (ww * i) / posts - 1.7, y, 3.4, hh);
      }
      if (hh > 40) ctx.fillRect(x, y + hh * 0.52, ww, 3);
      // diagonais nos cantos
      ctx.strokeStyle = beam;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + 2, y + hh - 4); ctx.lineTo(x + 13, y + hh - 16);
      ctx.moveTo(x + ww - 2, y + hh - 4); ctx.lineTo(x + ww - 13, y + hh - 16);
      ctx.stroke();
    };
    // base de pedra em degraus com juntas
    const stoneBase = (x: number, ww: number, hh: number) => {
      rect(x - 3, baseY - hh, ww + 6, hh, "#8a8274");
      rect(x - 3, baseY - hh, ww + 6, 2.6, "#b8ab94");
      ctx.strokeStyle = "rgba(70,60,46,0.55)";
      ctx.lineWidth = 1.2;
      const stones = Math.max(4, Math.round(ww / 15));
      for (let i = 1; i < stones; i++) {
        const sx = x - 3 + ((ww + 6) * i) / stones;
        ctx.beginPath(); ctx.moveTo(sx, baseY - hh + 2); ctx.lineTo(sx, baseY); ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(x - 3, baseY - hh / 2); ctx.lineTo(x + ww + 3, baseY - hh / 2); ctx.stroke();
      rect(x - 6, baseY - 3, ww + 12, 3.4, "#7d7060");
    };
    // chaminé de pedra com fumaça subindo (mais viva à noite: gente dentro)
    const chimney = (x: number, yTop: number) => {
      rect(x - 5, yTop, 10, 20, "#8f8271");
      rect(x - 6.5, yTop - 3, 13, 4, "#6e6152");
      rect(x - 3.4, yTop - 5.4, 6.8, 3, "#3a2c1c");
      ctx.strokeStyle = "rgba(70,60,46,0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(x - 5, yTop + 7); ctx.lineTo(x + 5, yTop + 7); ctx.stroke();
      const puffs = night ? 6 : 4;
      for (let i = 0; i < puffs; i++) {
        const k = (this.time * 0.14 + i / puffs) % 1;
        const px = x + Math.sin(k * 5 + i) * 3 + k * 9;
        const py = yTop - 8 - k * 34;
        ctx.fillStyle = `rgba(246,240,228,${(0.5 * cycleEnvelope(k)).toFixed(3)})`;
        this.circ(px, py, 2.6 + k * 5.2);
        ctx.fill();
      }
    };
    // bandeira da coroa no mastro
    const flag = (x: number, y: number, len: number) => {
      ctx.strokeStyle = beam;
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - len); ctx.stroke();
      ctx.fillStyle = gold;
      this.circ(x, y - len - 2, 2.4); ctx.fill();
      const wave = Math.sin(this.time * 4.6 + x * 0.05) * 2.4;
      ctx.fillStyle = "#35702c";
      this.poly([[x, y - len], [x + 24, y - len + 5.4 + wave], [x, y - len + 12.4]]);
      ctx.fill();
      ctx.fillStyle = "#e8b84a";
      this.circ(x + 7, y - len + 5.4 + wave * 0.4, 3.4); ctx.fill();
      ctx.strokeStyle = "#e8b84a";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(x + 7, y - len + 8 + wave * 0.4);
      ctx.lineTo(x + 7, y - len + 11.4 + wave * 0.4);
      ctx.stroke();
    };
    // estandarte pendurado com coroa dourada em blocos
    const banner = (x: number, y: number, bh: number) => {
      const wave = Math.sin(this.time * 3.2 + x * 0.08) * 1.6;
      rect(x - 7, y - 2, 14, 2.6, beam);
      ctx.fillStyle = "#35702c";
      this.poly([
        [x - 6, y], [x + 6, y],
        [x + 6 + wave, y + bh], [x + wave, y + bh - 5], [x - 6 + wave, y + bh],
      ]);
      ctx.fill();
      ctx.fillStyle = "#e8b84a";
      const cy2 = y + bh * 0.34;
      ctx.fillRect(x - 4 + wave * 0.4, cy2, 8, 3);
      ctx.fillRect(x - 4 + wave * 0.4, cy2 - 3.4, 2, 3.4);
      ctx.fillRect(x - 1 + wave * 0.4, cy2 - 4.4, 2, 4.4);
      ctx.fillRect(x + 2 + wave * 0.4, cy2 - 3.4, 2, 3.4);
    };

    const mainW = tier >= 3 ? w - 52 : w;
    const mainX = cx - mainW / 2;

    if (tier === 0) {
      // ---- cabana da coroa: troncos empilhados com pontas à vista
      stoneBase(mainX, mainW, 7);
      const logTop = topY + 4;
      const logs = 5;
      for (let i = 0; i < logs; i++) {
        const ly = logTop + ((baseY - 6 - logTop) * i) / logs;
        const lh = (baseY - 6 - logTop) / logs;
        rect(mainX, ly, mainW, lh - 1.4, i % 2 ? "#8a6238" : "#96683c");
        rect(mainX, ly, mainW, 2, "rgba(255,240,200,0.28)");
        // pontas dos troncos nos cantos
        for (const ex of [mainX - 1, mainX + mainW + 1]) {
          ctx.fillStyle = "#c9a86a";
          this.circ(ex, ly + lh / 2 - 0.7, 3.1);
          ctx.fill();
          ctx.strokeStyle = "#7a5230";
          ctx.lineWidth = 1.1;
          this.circ(ex, ly + lh / 2 - 0.7, 1.6);
          ctx.stroke();
        }
      }
      chimney(cx + mainW / 2 - 13, topY - 16);
      blockRoof(cx, mainW + 18, topY + 8, 30, "#a87e3e", "#8f6a30", "#c9a354");
      flag(cx - mainW / 2 + 8, topY - 14, 26);
      windowBlock(cx - mainW / 4 - 4, topY + wallH * 0.52, 9, 10);
      windowBlock(cx + mainW / 4 + 4, topY + wallH * 0.52, 9, 10);
      // pilha de lenha e barril ao lado da porta
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = "#7a5230";
        this.circ(cx - mainW / 2 - 12 + (i % 2) * 7, baseY - 4 - Math.floor(i / 2) * 7, 4.4);
        ctx.fill();
        ctx.fillStyle = "#c9a86a";
        this.circ(cx - mainW / 2 - 12 + (i % 2) * 7, baseY - 4 - Math.floor(i / 2) * 7, 2.2);
        ctx.fill();
      }
      rect(cx + mainW / 2 + 7, baseY - 13, 11, 13, "#8a6238");
      rect(cx + mainW / 2 + 7, baseY - 13, 11, 2.4, "#a87e52");
      rect(cx + mainW / 2 + 7, baseY - 6, 11, 1.8, beam);
      // fogueira da frente, com pedras em volta
      const fx = cx - mainW / 2 - 22, fy = baseY + 9;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        ctx.fillStyle = "#8f8271";
        this.circ(fx + Math.cos(ang) * 10, fy + Math.sin(ang) * 4, 2.8);
        ctx.fill();
      }
      const flick = 1 + Math.sin(this.time * 9) * 0.16;
      ctx.fillStyle = "#c97a3a";
      this.ell(fx, fy - 4, 6 * flick, 9 * flick);
      ctx.fill();
      ctx.fillStyle = "#e8b84a";
      this.ell(fx, fy - 2, 3.4 * flick, 5.2 * flick);
      ctx.fill();
      if (night) {
        const g = ctx.createRadialGradient(fx, fy - 4, 3, fx, fy - 4, 42);
        g.addColorStop(0, "rgba(255,170,80,0.4)");
        g.addColorStop(1, "rgba(255,170,80,0)");
        ctx.fillStyle = g;
        this.circ(fx, fy - 4, 42);
        ctx.fill();
      }
    } else {
      // ---- alas laterais (cidade em diante)
      if (tier >= 3) {
        for (const side of [-1, 1]) {
          const wingW = 54, wingH = wallH - 13;
          const wingX = cx + side * (w / 2 - wingW / 2) - wingW / 2;
          stoneBase(wingX + 2, wingW - 4, 9);
          timberWall(wingX, baseY - wingH, wingW, wingH - 8, tier >= 4 ? "#e8dcc0" : "#e2d0a4");
          blockRoof(wingX + wingW / 2, wingW + 12, baseY - wingH + 5, 19,
            tier >= 4 ? "#7a4a3a" : "#96603c", tier >= 4 ? "#63392c" : "#7d4f2c", "rgba(255,238,205,0.4)");
          windowBlock(wingX + wingW / 2, baseY - wingH * 0.52, 9, 11);
          if (tier >= 4) windowBlock(wingX + wingW / 2, baseY - wingH * 0.2, 8, 9);
        }
      }
      // ---- corpo principal enxaimel sobre base de pedra
      const baseH = tier >= 2 ? 13 : 8;
      stoneBase(mainX, mainW, baseH);
      timberWall(mainX, topY, mainW, wallH - baseH + 2,
        tier >= 4 ? "#f2e4c0" : tier >= 2 ? "#ecd9ae" : "#e8d2a8");
      chimney(cx + mainW / 2 - 14, topY - 15);
      const roofBase = tier >= 4 ? "#8a3a32" : tier >= 2 ? "#a8502f" : "#b85c38";
      const roofDark = tier >= 4 ? "#6e2e28" : tier >= 2 ? "#8a4023" : "#9a4a2c";
      blockRoof(cx, mainW + 16, topY + 7, 25 + tier * 2.4, roofBase, roofDark, "rgba(255,238,205,0.42)");

      // ---- torre central: sino (vila), relógio (cidade+), cúpula (reino)
      if (tier >= 2) {
        const tw = 30 + tier * 2, th = 34 + tier * 7;
        const ty = topY - 13 - tier * 2;
        timberWall(cx - tw / 2, ty - th, tw, th + 12, tier >= 4 ? "#e8dcc0" : "#eee0bc");
        if (tier >= 5) {
          // cúpula dourada em degraus de bloco + pináculo
          const domeW = tw + 16;
          for (let i = 0; i < 5; i++) {
            const f = i / 5;
            const dw = domeW * (1 - f * 0.72);
            rect(cx - dw / 2, ty - th - 4 - i * 6.4, dw, 6.8, i % 2 ? "#c9973f" : "#e0b354");
            rect(cx - dw / 2, ty - th - 4 - i * 6.4, dw, 1.8, "#f6dc96");
          }
          rect(cx - 2, ty - th - 44, 4, 10, beam);
          ctx.fillStyle = gold;
          this.circ(cx, ty - th - 46, 3.6); ctx.fill();
          flag(cx, ty - th - 44, 22);
        } else {
          blockRoof(cx, tw + 14, ty - th + 5, 24, "#7a4a34", "#63392c", "rgba(255,238,205,0.4)");
          flag(cx, ty - th - 17, 24);
        }
        if (tier >= 3) {
          // relógio da torre, marcando a hora do reino
          ctx.fillStyle = beam;
          this.circ(cx, ty - th + 17, 10.6); ctx.fill();
          ctx.fillStyle = "#f8f0d8";
          this.circ(cx, ty - th + 17, 9); ctx.fill();
          for (let i = 0; i < 4; i++) {
            const ang = (i / 4) * Math.PI * 2;
            rect(cx + Math.cos(ang) * 7 - 0.8, ty - th + 17 + Math.sin(ang) * 7 - 0.8, 1.6, 1.6, beam);
          }
          const hourAng = (this.hour() / 12) * Math.PI * 2 - Math.PI / 2;
          const minAng = ((this.hour() % 1) * Math.PI * 2) - Math.PI / 2;
          ctx.strokeStyle = "#4a3826";
          ctx.lineWidth = 2.2;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(cx, ty - th + 17);
          ctx.lineTo(cx + Math.cos(hourAng) * 5, ty - th + 17 + Math.sin(hourAng) * 5);
          ctx.moveTo(cx, ty - th + 17);
          ctx.lineTo(cx + Math.cos(minAng) * 7.4, ty - th + 17 + Math.sin(minAng) * 7.4);
          ctx.stroke();
          ctx.fillStyle = gold;
          this.circ(cx, ty - th + 17, 1.8); ctx.fill();
        } else {
          // sino à vista no vão da torre
          rect(cx - 8, ty - th + 6, 16, 20, "#3a2c1c");
          ctx.fillStyle = night ? "#ffd98a" : "#e8c476";
          this.poly([[cx - 5.4, ty - th + 20], [cx - 3, ty - th + 10], [cx + 3, ty - th + 10], [cx + 5.4, ty - th + 20]]);
          ctx.fill();
          rect(cx - 6.4, ty - th + 20, 12.8, 2.6, "#b7791f");
          ctx.fillStyle = "#8a5f14";
          this.circ(cx, ty - th + 24.6, 2); ctx.fill();
        }
      } else {
        flag(cx, topY - 20, 30);
      }

      // ---- torres gêmeas (capital/reino)
      if (tier >= 4) {
        for (const side of [-1, 1]) {
          const tx = cx + side * (w / 2 - 9), th = wallH + 32;
          timberWall(tx - 13, baseY - th, 26, th - 8, "#e8dcc0");
          stoneBase(tx - 13, 26, 10);
          blockRoof(tx, 36, baseY - th + 5, 23, "#6e4a3a", "#57392c", "rgba(255,238,205,0.4)");
          windowBlock(tx, baseY - th + 24, 8, 11);
          windowBlock(tx, baseY - th * 0.42, 8, 10);
          flag(tx, baseY - th - 16, 20);
        }
      }

      // ---- janelas da fachada + estandartes
      const cols = [2, 3, 4, 4, 5, 6][tier] ?? 4;
      for (let i = 0; i < cols; i++) {
        const x = cx + (i - (cols - 1) / 2) * (mainW / (cols + 0.35));
        if (Math.abs(x - cx) < 16) continue; // porta no meio
        windowBlock(x, topY + wallH * 0.4);
        if (tier >= 3) windowBlock(x, topY + wallH * 0.74, 8.6, 10);
      }
      if (tier >= 2) {
        banner(cx - 23, topY + 13, 27);
        banner(cx + 23, topY + 13, 27);
      }
    }

    // ---- alpendre, porta de tábuas com ferragens, degraus e lamparinas
    const porchW = tier >= 3 ? 52 : 42;
    // caminho de pedras até a porta
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i % 2 ? "#9a8f7c" : "#8a8274";
      this.ell(cx + (i % 2 ? 3 : -3), baseY + 9 + i * 8, 11 - i, 3.6);
      ctx.fill();
    }
    // degraus de pedra
    rect(cx - 17, baseY - 2, 34, 4.4, "#8f8271");
    rect(cx - 13.5, baseY - 6, 27, 4.4, "#9a8f7c");
    // porta
    rect(cx - 10.5, baseY - 27, 21, 27, beam);
    for (let i = 0; i < 3; i++) {
      rect(cx - 8.6 + i * 6.1, baseY - 25.4, 5.2, 25.4, i === 1 ? "#7a4a26" : "#6e421f");
    }
    rect(cx - 8.6, baseY - 21, 17.2, 2.4, "#3a2c1c");
    rect(cx - 8.6, baseY - 8, 17.2, 2.4, "#3a2c1c");
    // janelinha da porta acesa quando há gente dentro
    rect(cx - 3.4, baseY - 24.6, 6.8, 5.4, night ? "#ffd98a" : "#a8c8d4");
    rect(cx - 0.8, baseY - 24.6, 1.6, 5.4, beam);
    ctx.fillStyle = gold;
    this.circ(cx + 6.2, baseY - 13.5, 2.1); ctx.fill();
    // telhadinho do alpendre sobre postes
    for (const side of [-1, 1]) {
      rect(cx + side * (porchW / 2 - 3) - 2, baseY - 27, 4, 27, beam);
      rect(cx + side * (porchW / 2 - 3) - 3, baseY - 4, 6, 4, "#8f8271");
    }
    blockRoof(cx, porchW + 8, baseY - 25, 11,
      tier >= 4 ? "#8a3a32" : "#a85b3a", tier >= 4 ? "#6e2e28" : "#8a4726", "rgba(255,238,205,0.42)");
    // placa de madeira ao lado da porta
    const signX = cx + porchW / 2 + 9;
    rect(signX - 1.4, baseY - 17, 2.8, 17, beam);
    rect(signX - 8, baseY - 27, 16, 11, "#7a5230");
    rect(signX - 8, baseY - 27, 16, 2, "#96683c");
    ctx.fillStyle = "#e8b84a";
    ctx.fillRect(signX - 4, baseY - 21.6, 8, 2.6);
    ctx.fillRect(signX - 4, baseY - 24.4, 1.8, 2.8);
    ctx.fillRect(signX - 0.9, baseY - 25.2, 1.8, 3.6);
    ctx.fillRect(signX + 2.2, baseY - 24.4, 1.8, 2.8);
    // lamparinas dos dois lados da porta
    for (const side of [-1, 1]) {
      const lx = cx + side * (porchW / 2 - 3), ly = baseY - 30;
      rect(lx - 3.2, ly - 4, 6.4, 7.4, "#3a2c1c");
      rect(lx - 2, ly - 2.8, 4, 5, night ? "#ffd98a" : "#c9b48c");
      if (night) {
        const g = ctx.createRadialGradient(lx, ly, 2, lx, ly, 30);
        g.addColorStop(0, "rgba(255,205,110,0.48)");
        g.addColorStop(1, "rgba(255,205,110,0)");
        ctx.fillStyle = g;
        this.circ(lx, ly, 30);
        ctx.fill();
      }
    }
    // estandarte alto da coroa com árvore dourada
    {
      const bx = cx + mainW / 2 + 26, by = baseY + 4;
      ctx.strokeStyle = beam;
      ctx.lineWidth = 3.4;
      ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - 92); ctx.stroke();
      ctx.fillStyle = gold;
      this.circ(bx, by - 95, 3.4); ctx.fill();
      const wave = Math.sin(this.time * 3.4) * 2.6;
      ctx.fillStyle = "#a83232";
      this.poly([[bx, by - 92], [bx + 25, by - 88 + wave],
        [bx + 25, by - 58 + wave * 0.6], [bx + 12.5, by - 66],
        [bx, by - 58]]);
      ctx.fill();
      ctx.strokeStyle = ORIG.inkLine;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = gold;
      ctx.fillRect(bx + 6.5, by - 86 + wave * 0.5, 12, 10);
      ctx.strokeStyle = gold;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(bx + 12.5, by - 74 + wave * 0.5);
      ctx.lineTo(bx + 12.5, by - 66 + wave * 0.5);
      ctx.stroke();
    }
    // quintal: canteiros floridos, caminho de pedras,
    // lenha e barril na frente — a Casa Central mora num lugar
    for (const side of [-1, 1]) {
      const fx = cx + side * (mainW / 2 - 12);
      ctx.fillStyle = "#4f7f3e";
      this.ell(fx, baseY + 5, 17, 6.4);
      ctx.fill();
      ctx.strokeStyle = "rgba(40,66,32,0.7)";
      ctx.lineWidth = 1.3;
      ctx.stroke();
      const cols = ["#e8a8bf", "#e8c85a", "#f2ead8", "#c85a6a", "#d98a3a"];
      for (let i = 0; i < 9; i++) {
        ctx.fillStyle = cols[i % cols.length]!;
        ctx.fillRect(fx - 15 + i * 3.3, baseY + 0.6 - (i % 3) * 2.2, 4.2, 4.2);
      }
    }
    ctx.fillStyle = "#c4ad82";
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(cx - 9 + (i % 2 ? 3 : -3), baseY + 4 + i * 6.4,
        18 - i * 2, 4.4);
    }
    // aviso pulsante: dá para ampliar
    if (s.centralReadyNotified) {
      const bob = Math.sin(this.time * 3.6) * 3;
      const y = topY - 82 - tier * 6 + bob;
      ctx.fillStyle = "rgba(183,121,31,0.95)";
      this.circ(cx, y, 13);
      ctx.fill();
      ctx.strokeStyle = "#ffe9b8";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#fff6dc";
      ctx.font = "900 16px Alegreya, Georgia, serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("↑", cx, y + 0.5);
    }
    ctx.restore();
  }

  private drawPort(s: GameState) {
    const ctx = this.ctx;
    const port = s.buildings.find((b) => b.type === "porto" && b.built >= 1);
    if (port) {
    // píer saindo do porto que o jogador construiu, rumo ao mar
    const px = port.x - 38, py = Math.max(port.y + 18, 838);
    ctx.fillStyle = "#a87e52";
    this.rr(px, py, 76, 48, 4);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.strokeStyle = "rgba(94,66,38,0.6)";
    ctx.lineWidth = 1.8;
    for (let i = 1; i < 7; i++) {
      ctx.beginPath();
      ctx.moveTo(px + i * 10.8, py);
      ctx.lineTo(px + i * 10.8, py + 48);
      ctx.stroke();
    }
    for (const [x, y] of [[px + 6, py + 6], [px + 70, py + 6], [px + 6, py + 42], [px + 70, py + 42]] as [number, number][]) {
      ctx.fillStyle = "#7d5a36";
      this.circ(x, y, 4);
      ctx.fill();
    }
    // caixas e barris
    ctx.fillStyle = "#b08a5a";
    this.rr(px + 12, py + 8, 15, 15, 2);
    ctx.fill();
    this.rr(px + 30, py + 12, 13, 13, 2);
    ctx.fill();
    ctx.fillStyle = "#8a6a45";
    this.circ(px + 58, py + 16, 8);
    ctx.fill();
    ctx.strokeStyle = "rgba(80,56,32,0.6)";
    ctx.lineWidth = 1.6;
    this.circ(px + 58, py + 16, 8);
    ctx.stroke();
    // barcos balançando
    for (let i = 0; i < 3; i++) {
      let bx = port.x - 78 + i * 80 + Math.sin(this.time * 0.45 + i * 2.1) * 6;
      let by = Math.max(WORLD.seaPoint.y, py + 66) + (i % 2) * 24 + Math.cos(this.time * 0.85 + i) * 2.6;
      if (!isWaterAt(bx, by)) {
        for (const k of [0.7, 0.45, 0.2, 0]) {
          const px = WORLD.seaPoint.x + (bx - WORLD.seaPoint.x) * k;
          const py2 = WORLD.seaPoint.y + (by - WORLD.seaPoint.y) * k;
          if (isWaterAt(px, py2)) { bx = px; by = py2; break; }
          if (k === 0) { bx = WORLD.seaPoint.x; by = WORLD.seaPoint.y; }
        }
      }
      const tilt = Math.sin(this.time * 0.85 + i) * 0.05;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(tilt);
      ctx.fillStyle = "rgba(30,70,86,0.35)";
      this.ell(0, 9, 24, 5);
      ctx.fill();
      ctx.fillStyle = "#8a5f3a";
      this.poly([[-23, 0], [23, 0], [15, 10], [-15, 10]]);
      ctx.fill();
      ctx.strokeStyle = INK_SOFT;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.strokeStyle = "#5d4630";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -30);
      ctx.stroke();
      ctx.fillStyle = i === 1 ? "#b83a32" : "#f6efdc";
      this.poly([[1.6, -29], [17, -5], [1.6, -5]]);
      ctx.fill();
      ctx.strokeStyle = "rgba(120,100,70,0.5)";
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.restore();
    }
    }
    // caravana / exército em marcha — por terra, pela rota inteligente:
    // nada de coluna atravessando rio/lago em linha reta sem ponte
    if (s.expedition || s.war) {
      const t = (this.time * 0.028) % 1;
      const warTarget = s.war ? NEIGHBORS.find((n) => n.id === s.war!.neighborId) : undefined;
      const dest = warTarget
        ? this.drySpot(s, warTarget.x, warTarget.y + 60, 240)
        : this.drySpot(s, capX() + 560, capY() + 210, 320);
      const start = this.drySpot(s, capX(), capY() + 124, 240);
      const grid = this.navGrid(s);
      const route = this.pathCache.route(grid, start, dest);
      const line: [number, number][] = [[start.x, start.y], ...route.map((pt) => [pt.x, pt.y] as [number, number])];
      const head = this.pathPoint(line, t);
      const x = head.x, y = head.y;
      for (let i = 0; i < 5; i++) {
        const behind = this.pathPoint(line, Math.max(0, t - i * 0.016));
        let px = behind.x, py = behind.y + (i % 2) * 9 + Math.abs(Math.sin(this.time * 7 + i)) * -2.4;
        if (isWaterAt(px, py) && !isOnBridge(grid, px, py)) { px = behind.x; py = behind.y; }
        this.shadow(px, py + 8, 8, 3, 0.24);
        ctx.fillStyle = "#a83232";
        this.rr(px - 5.4, py - 8, 10.8, 13, 4);
        ctx.fill();
        ctx.fillStyle = "#e8b88a";
        this.circ(px, py - 13, 4.8);
        ctx.fill();
        ctx.fillStyle = "#9aa0a8";
        ctx.beginPath();
        ctx.arc(px, py - 14, 5.2, Math.PI, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = "#5d4630";
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x + 8, y - 4);
      ctx.lineTo(x + 8, y - 34);
      ctx.stroke();
      ctx.fillStyle = "#b83a32";
      const wave = Math.sin(this.time * 5) * 3;
      this.poly([[x + 8, y - 34], [x + 27, y - 29 + wave], [x + 8, y - 23]]);
      ctx.fill();
    }
  }

  // ------------------------------------------------------------ personagem
  // Boneco de blocos estilo Minecraft: cabeça, tronco, braços e pernas
  // quadrados, chapéu do ofício e ferramenta na mão. ~34 unidades.

  // Aldeão original de blocos: cabeça, tronco, braços e pernas
  // quadrados, ofício/idade/patente legíveis de longe e pose
  // contínua na fase — andar, trabalhar, dançar na festa, treinar,
  // fugir do tempo com guarda-chuva. Mesma régua de sempre
  // (WORLD_SCALE, desenho interno ×0,46) e mesmos baldes de fase
  // no bake: só o desenho mudou, nenhum teto novo.
  private drawAgent(a: Agent) {
    const ctx = this.ctx;
    const hatCol = a.role === "agricultor" || a.role === "vaqueiro"
      || a.role === "pescador" ? "#e0c06a"
      : a.role === "soldado" ? "#b8bcc2"
      : a.role === "mineiro" ? "#e0a83a" : a.skin;
    if (this.entityLod === 0) {
      // LOD longe: marcador em blocos (tronco + cabeça quadrados +
      // sinal do ofício), sem sombra nem animação — chave só
      // papel/cor/patente, poucas texturas no zoom afastado.
      const r = a.role === "crianca" ? 3.2 : 4.4;
      if (a.rank === "guarda-real") {
        boxRect(ctx, a.x - r * 1.05, a.y - r * 1.3, r * 0.7, r * 2.2, "#8a3434", 2);
      }
      boxRect(ctx, a.x - r * 0.85, a.y - r * 0.72, r * 1.7, r * 1.6,
        a.rank === "guarda-real" ? "#a83232" : a.color, 2);
      boxRect(ctx, a.x - r * 0.56, a.y - r * 1.92, r * 1.12, r * 1.2, a.skin, 2);
      ctx.fillStyle = hatCol;
      ctx.fillRect(a.x - r * 0.72, a.y - r * 2.02, r * 1.44, r * 0.34);
      if (a.rank === "guarda-real") {
        ctx.fillStyle = "#e8b84a";
        ctx.fillRect(a.x - r * 0.24, a.y - r * 2.42, r * 0.48, r * 0.44);
      }
      return;
    }
    if (this.entityLod === 1) {
      // LOD médio: bonequinho de blocos com chapéu do ofício, pernas
      // em passo e ferramenta/carga — sem sombra (só no perto).
      const walking = a.mode === "walk";
      const bob = walking ? Math.abs(Math.sin(a.phase)) * 0.8 : 0;
      const r = a.role === "crianca" ? 3.4 : 4.6;
      const step = walking ? Math.sin(a.phase) * r * 0.55 : r * 0.22;
      capsule(ctx, a.x - r * 0.34, a.y + r * 0.42 - bob,
        a.x - r * 0.34 + step, a.y + r * 1.05, 2.2, a.pants, false);
      capsule(ctx, a.x + r * 0.34, a.y + r * 0.42 - bob,
        a.x + r * 0.34 - step, a.y + r * 1.05, 2.2,
        mixColor(a.pants, "#2e2115", 0.25), false);
      boxRect(ctx, a.x - r * 0.86, a.y - r * 0.66 - bob, r * 1.72, r * 1.4,
        a.color, 2);
      // cinto + avental/colete: silhueta de ofício mesmo no médio
      ctx.fillStyle = "#4a3421";
      this.rr(a.x - r * 0.8, a.y + r * 0.18 - bob, r * 1.6, r * 0.2, r * 0.1); ctx.fill();
      if (a.apron) {
        ctx.fillStyle = a.role === "ferreiro" ? "#5d4630" : "#e8dcc0";
        this.rr(a.x - r * 0.42, a.y - r * 0.3 - bob, r * 0.84, r * 0.86, 2);
        ctx.fill();
      }
      if (a.role === "soldado") { // escudo quadrado
        boxRect(ctx, a.x - a.dir * r * 0.95 - r * 0.5, a.y - r * 0.72 - bob,
          r, r * 1.44, "#7d94ae", 2);
        ctx.fillStyle = "#c9ced6";
        ctx.fillRect(a.x - a.dir * r * 0.95 - r * 0.2, a.y - r * 0.2 - bob,
          r * 0.4, r * 0.4);
      }
      boxRect(ctx, a.x + a.dir * r * 0.12 - r * 0.58, a.y - r * 1.86 - bob,
        r * 1.16, r * 1.24, a.skin, 2);
      ctx.fillStyle = "#2c2118";
      ctx.fillRect(a.x + a.dir * r * 0.34 - 0.8, a.y - r * 1.36 - bob, 1.6, 1.8);
      ctx.fillStyle = hatCol;
      ctx.fillRect(a.x - r * 0.8, a.y - r * 2.0 - bob, r * 1.6, r * 0.42);
      {
        const ang = a.mode === "work" ? Math.sin(a.phase) * 0.9 : -0.5;
        const hx = a.x + a.dir * r * 0.7, hy = a.y - bob;
        const tx2 = hx + a.dir * Math.cos(ang) * 7.4;
        const ty2 = hy + Math.sin(ang) * 6 + 1.6;
        capsule(ctx, hx, hy, tx2, ty2, 1.8, "#6e5233", true);
        ctx.fillStyle = a.role === "agricultor" ? "#8a929c"
          : a.role === "soldado" ? "#d7dde6" : "#aeb6c0";
        if (a.role === "lenhador" || a.role === "mineiro"
          || a.role === "agricultor" || a.role === "soldado"
          || a.role === "ferreiro" || a.role === "construtor") {
          this.poly([[tx2, ty2 - 3.2], [tx2 + a.dir * 4.4, ty2 - 1],
            [tx2, ty2 + 2.2]]);
          ctx.fill();
          ctx.strokeStyle = "rgba(48,30,12,0.7)";
          ctx.lineWidth = 1;
          ctx.stroke();
        } else if (a.role === "pescador") {
          ctx.strokeStyle = "rgba(240,248,250,0.85)";
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(tx2, ty2);
          ctx.lineTo(tx2 + a.dir * 2, ty2 + 6.4);
          ctx.stroke();
        } else if (a.role === "escriba" || a.role === "sacerdote") {
          ctx.fillStyle = "#f4e7c6";
          this.rr(tx2 - 2.6, ty2 - 3.4, 5.6, 7, 1.4);
          ctx.fill();
          ctx.strokeStyle = "rgba(96,74,44,0.8)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
      if (a.carry) {
        boxRect(ctx, a.x + a.dir * r * 0.95 - r * 0.46, a.y - r * 0.4 - bob,
          r * 0.92, r,
          a.carryKind === "pedra" ? "#9a9184"
            : a.carryKind === "tabua" ? "#b08a5a" : "#c9a86a", 2);
      }
      return;
    }
    const walking = a.mode === "walk";
    const working = a.mode === "work";
    const dancing = agentPoseToken(a.taskLabel) === "danca" && !walking;
    const training = agentPoseToken(a.taskLabel) === "treino" && working;
    const scale = (a.role === "crianca" ? WORLD_SCALE.humano.crianca
      : a.role === "soldado" ? WORLD_SCALE.humano.soldado
      : a.ageKind === "velho" ? WORLD_SCALE.humano.velho : 1) * 0.46 * a.heightK;
    const bob = walking
      ? Math.abs(Math.sin(a.phase)) * 2.6
      : dancing
        ? Math.abs(Math.sin(a.phase * 2.3)) * 3.6
        : working
          ? Math.abs(Math.sin(a.phase)) * 1.6
          : Math.sin(a.phase) * 0.7;
    const swingSin = Math.sin(a.phase);
    const bend = (a.ageKind === "velho" ? 3.1 : 0) + (!working ? 0
      : training ? 1.8 + Math.max(0, swingSin) * 3.4
      : a.role === "agricultor" ? 5.6 + swingSin * 2.2
      : a.role === "lenhador" || a.role === "mineiro" ? (swingSin < 0 ? swingSin * 3.4 : swingSin * 5.4)
      : a.role === "construtor" || a.role === "ferreiro" ? 2.6 + Math.max(0, swingSin) * 2.4
      : a.role === "pescador" ? 1.6 + swingSin * 0.8
      : a.role === "vaqueiro" ? 1.2 + Math.max(0, swingSin) * 1.6
      : Math.max(0, swingSin) * 3.2);
    const robe = a.role === "sacerdote" || a.role === "escriba";
    const sleeping = a.taskLabel.includes("dormindo") && a.mode !== "walk";
    const seedK = a.hairStyle * 3 + (a.beard ? 1 : 0);

    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.scale(scale * a.buildK, scale);
    this.creatureShadow(0, 7, 9.4, 3.6, 0.32);
    ctx.scale(a.dir, 1); // daqui em diante o boneco olha para a direita
    if (dancing) ctx.rotate(Math.sin(a.phase * 2.3) * 0.07);
    // capa da guarda real, atrás do corpo, bainha ondulando no passo
    if (a.rank === "guarda-real") {
      const sway = Math.sin(a.phase) * (walking ? 2.8 : 0.9);
      const hem = Math.sin(a.phase * 2 + 1.2) * 1.6;
      washBlob(ctx, [
        [-4.6, -19.6 - bob], [-11.8 - sway, -8 - bob * 0.5],
        [-10.6 - sway * 0.7, 3.6 + hem], [-5.8 - sway * 0.4, 6.2 - hem],
        [-1.6, -3 - bob * 0.4], [-1.2, -15 - bob],
      ], "#8a3434", 7, 1.5);
      ctx.strokeStyle = "rgba(217,164,65,0.85)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-10.2 - sway * 0.7, 2.8 + hem);
      ctx.quadraticCurveTo(-7.6 - sway * 0.5, 5.6, -5.2 - sway * 0.4, 5.4 - hem);
      ctx.stroke();
    }

    // carga pesada anda sobre rodas: carrinho de mão no mato/trilha,
    // carroça maior na estrada — carga física, sem agente extra
    if (walking && a.carry && (a.carryKind === "tora" || a.carryKind === "cesta" || a.carryKind === "tabua")) {
      const onRoad = this.nav ? nearRoad(this.nav, a.x, a.y, 12) : false;
      const cartW = onRoad ? 30 : 21;
      const cartX = -12 - cartW;
      const bounce = Math.abs(Math.sin(a.phase * 1.7)) * (onRoad ? 0.7 : 1.7);
      capsule(ctx, -6, -8 - bob * 0.4, cartX + cartW - 2, -11 - bounce, 2.6, "#6e5233");
      washBlob(ctx, [
        [cartX, -19 - bounce], [cartX + cartW, -19 - bounce],
        [cartX + cartW - 1.6, -8.4 - bounce], [cartX + cartW / 2, -7.4 - bounce],
        [cartX + 1.6, -8.4 - bounce],
      ], "#8a6540", 5, 1.5);
      ctx.strokeStyle = "rgba(84,57,31,0.55)";
      ctx.lineWidth = 1.2;
      for (const fx of [0.3, 0.55, 0.8]) {
        ctx.beginPath();
        ctx.moveTo(cartX + cartW * fx, -18.6 - bounce);
        ctx.lineTo(cartX + cartW * fx - 0.8, -8.8 - bounce);
        ctx.stroke();
      }
      const loadN = onRoad ? 3 : 2;
      for (let i = 0; i < loadN; i++) {
        const lx = cartX + 6 + i * (cartW - 10) / Math.max(1, loadN - 1);
        if (a.carryKind === "tora") {
          boxRect(ctx, lx - 4.8, -25.8 - bounce, 9.6, 8.8, "#a87e52", 2);
          ctx.fillStyle = "#d9bd8a";
          ctx.fillRect(lx - 2.6, -24.2 - bounce, 5.2, 5.2);
        } else if (a.carryKind === "tabua") {
          ctx.save();
          ctx.translate(lx, -22 - bounce);
          ctx.rotate(-0.1 + i * 0.07);
          washBlob(ctx, [[-5.4, -2.6], [5.4, -2.6], [5.4, 2.4], [-5.4, 2.4]],
            i === 1 ? "#c09a68" : "#b08a5a", i, 1.2);
          ctx.restore();
        } else {
          washBlob(ctx, [
            [lx - 4.6, -18.8 - bounce], [lx - 2.6, -25.4 - bounce],
            [lx + 2.4, -26 - bounce], [lx + 4.8, -18.8 - bounce],
            [lx, -17.8 - bounce],
          ], "#c9a86a", i + 2, 1.3);
          ctx.strokeStyle = "rgba(122,90,54,0.7)";
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(lx - 3.4, -23.4 - bounce);
          ctx.quadraticCurveTo(lx, -21.8 - bounce, lx + 3.6, -23.2 - bounce);
          ctx.stroke();
        }
      }
      const wheelR = onRoad ? 6.4 : 4.8;
      const wheelXs = onRoad ? [cartX + 6, cartX + cartW - 6] : [cartX + cartW / 2];
      for (const wx of wheelXs) {
        const wy = -4 - bounce * 0.4;
        ctx.fillStyle = "#7a5a38";
        this.circ(wx, wy, wheelR);
        ctx.fill();
        inkOutline(ctx, 1.6, 0.6);
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 1.7;
        ctx.lineCap = "round";
        const spin = a.phase * 1.9;
        for (let k = 0; k < 3; k++) {
          const ang = spin + k * Math.PI / 3;
          ctx.beginPath();
          ctx.moveTo(wx - Math.cos(ang) * (wheelR - 1), wy - Math.sin(ang) * (wheelR - 1));
          ctx.lineTo(wx + Math.cos(ang) * (wheelR - 1), wy + Math.sin(ang) * (wheelR - 1));
          ctx.stroke();
        }
        ctx.fillStyle = "#c9a86a";
        this.circ(wx, wy, 1.9);
        ctx.fill();
      }
    }

    // pernas de bloco articuladas, vestido/manto em degraus
    const legSwing = walking ? Math.sin(a.phase) : dancing ? Math.sin(a.phase * 2.3) : 0;
    if (robe || a.dress || a.ageKind === "velho") {
      const col = robe ? mixColor(a.color, "#8a7a5a", 0.18)
        : a.ageKind === "velho" && !a.dress ? mixColor(a.color, "#6e6258", 0.3)
        : mixColor(a.color, "#ffffff", 0.06);
      const hemWave = Math.sin(a.phase * (walking ? 1 : 2.3)) * (walking || dancing ? 1.7 : 0.5);
      boxRect(ctx, -6.2, -12 - bob, 12.4, 9, col, 3);
      boxRect(ctx, -8.4, -3.4 - bob * 0.3, 16.8, 9.4 + hemWave * 0.4, col, 3);
      if (walking || dancing) {
        const step = legSwing * 4.6;
        ctx.fillStyle = "#4a3826";
        ctx.fillRect(step - 2.2, 6.2, 7.6, 3);
        ctx.fillStyle = "#3e2f20";
        ctx.fillRect(-step - 2.6, 6.8, 7.2, 3);
      }
    } else {
      for (const side of [-1, 1]) {
        const swing = walking ? legSwing * side
          : dancing ? legSwing * side * 0.8 : side * 0.14;
        const hipX = side * 3.1, hipY = -4.6 - bob * 0.4;
        const footX = hipX + swing * 6.4, footY = 7.6 - Math.max(0, swing * side) * 1.4;
        const kneeX = hipX + swing * 3.4 + 0.8, kneeY = (hipY + footY) / 2;
        const pants = side < 0 ? mixColor(a.pants, "#2e2115", 0.28) : a.pants;
        capsule(ctx, hipX, hipY, kneeX, kneeY, 5, pants);
        capsule(ctx, kneeX, kneeY, footX, footY - 1.2, 4.2, pants);
        // bota quadrada
        ctx.fillStyle = "#4a3826";
        ctx.fillRect(footX - 2, footY - 1.6, 7.6, 3.4);
      }
    }

    // tronco de bloco inclinado ao trabalhar (velho curvado)
    ctx.save();
    ctx.translate(bend * 0.55, 0);
    ctx.rotate(bend * 0.028 + (dancing ? Math.sin(a.phase * 2.3 + 0.6) * 0.06 : 0));
    const armSwing = walking ? Math.sin(a.phase) * 0.55
      : dancing ? Math.sin(a.phase * 2.3) * 0.95
      : working ? -0.3 : 0.14;
    // braço de trás em cápsula, manga do ofício + mão de pele
    {
      const shX = -6.2, shY = -17.4 - bob;
      const elX = shX + Math.sin(armSwing) * 7.4, elY = shY + Math.cos(armSwing) * 7.4;
      const haX = elX + Math.sin(armSwing * 0.7) * 5.6, haY = elY + Math.cos(armSwing * 0.7) * 5.6;
      capsule(ctx, shX, shY, elX, elY, 5, mixColor(a.color, "#4a3826", 0.3));
      capsule(ctx, elX, elY, haX, haY, 4.2, a.skin);
      boxRect(ctx, haX - 2.5, haY - 2.6, 5, 5.2, a.skin, 2);
    }
    // túnica em bloco quadrado
    const torsoPts: [number, number][] = [
      [-6.8, -19.6 - bob], [6.8, -19.6 - bob],
      [7.6, -2.4 - bob], [-7.6, -2.4 - bob],
    ];
    washBlob(ctx, torsoPts, a.color, seedK + 1, 1.6);
    // padrão do ofício recortado no tronco
    ctx.save();
    blobPath(ctx, torsoPts);
    ctx.clip();
    if (a.role === "lenhador") { // xadrez do lenhador
      ctx.strokeStyle = "rgba(74,44,32,0.4)";
      ctx.lineWidth = 2.2;
      for (const fx of [-4.4, 0, 4.4]) {
        ctx.beginPath(); ctx.moveTo(fx, -20 - bob); ctx.lineTo(fx, -2 - bob); ctx.stroke();
      }
      for (const fy of [-15.4, -10.6, -5.8]) {
        ctx.beginPath(); ctx.moveTo(-8, fy - bob); ctx.lineTo(8, fy - bob); ctx.stroke();
      }
    } else if (a.role === "agricultor" || a.role === "morador") {
      // camisa de linho sob o colete/vestido
      ctx.fillStyle = "rgba(246,238,218,0.75)";
      ctx.fillRect(-4.4, -19.4 - bob, 8.8, 6.4);
    } else if (a.role === "comerciante") { // colete aberto + faixa
      ctx.fillStyle = "rgba(246,238,218,0.8)";
      ctx.fillRect(-3.6, -19.4 - bob, 7.2, 10.4);
      ctx.strokeStyle = "rgba(217,164,65,0.8)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-7.6, -6.4 - bob);
      ctx.quadraticCurveTo(0, -4.6 - bob, 7.6, -6.4 - bob);
      ctx.stroke();
    } else if (a.role === "crianca") { // lenço vermelho
      ctx.fillStyle = "#b83a32";
      ctx.fillRect(-3.6, -19.6 - bob, 8.4, 3.6);
      this.poly([[1.6, -17 - bob], [4.6, -16.6 - bob], [2.8, -12.8 - bob]]);
      ctx.fill();
    }
    ctx.restore();
    if (a.apron || a.role === "ferreiro") {
      // avental de couro/linho com bolso, em bloco
      boxRect(ctx, -5.2, -15.8 - bob, 10.4, 12,
        a.role === "ferreiro" ? "#7a5a42" : "rgba(238,224,196,0.96)", 2);
      ctx.strokeStyle = "rgba(110,82,50,0.6)";
      ctx.lineWidth = 1.1;
      this.rr(-3.2, -9.6 - bob, 6.4, 4.4, 1.6);
      ctx.stroke();
    }
    if (a.role === "soldado") {
      const armorTier = this.equipTiers.armadura ?? 0;
      // patente manda: recruta couro, soldado malha, guarda dourada
      const armorCol = a.rank === "guarda-real" ? "#d9a441"
        : a.rank === "recruta" ? "#9a6a42"
        : armorTier >= 3 ? "#e8ecf2" : armorTier === 2 ? "#c2c6cc"
        : armorTier === 1 ? "#a87e52" : "#8a6242";
      const armorPts: [number, number][] = [
        [-6.8, -19.2 - bob], [6.8, -19.2 - bob],
        [6.8, -7.6 - bob], [-6.8, -7.6 - bob],
      ];
      washBlob(ctx, armorPts, armorCol, 8, 1.6);
      ctx.save();
      blobPath(ctx, armorPts);
      ctx.clip();
      if (a.rank === "recruta") { // tiras de couro cruzadas
        ctx.strokeStyle = "rgba(84,57,31,0.65)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-7, -18 - bob); ctx.lineTo(7, -9 - bob);
        ctx.moveTo(7, -18 - bob); ctx.lineTo(-7, -9 - bob);
        ctx.stroke();
      } else if (a.rank === "guarda-real") {
        // tabardo branco com emblema dourado quadrado
        ctx.fillStyle = "#f4ecd8";
        ctx.fillRect(-3.8, -19.4 - bob, 7.6, 16);
        ctx.fillStyle = "#c39a3a";
        ctx.fillRect(-2.6, -15.8 - bob, 5.2, 5.2);
        ctx.strokeStyle = "#c39a3a";
        ctx.lineWidth = 1.5;
        for (let k = 0; k < 6; k++) {
          const ang = k * Math.PI / 3 + 0.4;
          ctx.beginPath();
          ctx.moveTo(Math.cos(ang) * 3.4, -13.4 - bob + Math.sin(ang) * 3.4);
          ctx.lineTo(Math.cos(ang) * 5, -13.4 - bob + Math.sin(ang) * 5);
          ctx.stroke();
        }
      } else { // malha de anéis do soldado
        ctx.fillStyle = "rgba(74,70,66,0.45)";
        for (let row = 0; row < 4; row++) {
          for (let col = 0; col < 5; col++) {
            ctx.fillRect(-5.8 + col * 2.7 + (row % 2) * 1.3,
              -17.8 + row * 2.7 - bob, 1.7, 1.7);
          }
        }
      }
      ctx.restore();
      if (armorTier >= 1 || a.rank === "guarda-real") {
        boxRect(ctx, -10.4, -20.4 - bob, 6.6, 5.2, armorCol, 2);
        boxRect(ctx, 3.8, -20.4 - bob, 6.6, 5.2, armorCol, 2);
      }
    }
    if (a.role === "soldado" && a.rank && a.rank !== "recruta") {
      // escudo quadrado no braço de trás, aro e umbigo
      const shieldCol = a.rank === "guarda-real" ? "#d9a441" : "#8a6540";
      boxRect(ctx, -15, -17.6 - bob, 8.8, 14, shieldCol, 2);
      ctx.strokeStyle = a.rank === "guarda-real" ? "#8a3434" : "#a83232";
      ctx.lineWidth = 2;
      ctx.strokeRect(-13.4, -16 - bob, 5.6, 10.8);
      ctx.fillStyle = a.rank === "guarda-real" ? "#8a3434" : "#c9ccd2";
      ctx.fillRect(-12.4, -12.4 - bob, 3.6, 3.6);
    }
    if (a.role === "sacerdote") {
      ctx.strokeStyle = "#c39a3a";
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, -18.6 - bob);
      ctx.quadraticCurveTo(1.2, -11 - bob, 0, -4.4 - bob);
      ctx.stroke();
    }
    // gola em V e cinto curvo com fivela e bolsinha
    ctx.fillStyle = "rgba(250,242,220,0.92)";
    this.poly([[-3.6, -19.6 - bob], [3.6, -19.6 - bob], [0, -15.8 - bob]]);
    ctx.fill();
    ctx.fillStyle = "#5d4630";
    ctx.fillRect(-7.5, -7.8 - bob, 15, 3);
    ctx.fillStyle = "#e8b84a";
    ctx.fillRect(-2, -8.2 - bob, 4, 3.8);
    boxRect(ctx, -7.8, -6.4 - bob, 4.2, 5.4, "#7a5636", 2);

    // cabeça em cubo: criança maior, velho adiantada e curvada
    const child = a.role === "crianca";
    const headRx = child ? 7.3 : 6.5;
    const headRy = child ? 7.4 : 6.9;
    const hx = (a.ageKind === "velho" ? 1.8 : 0.4) + bend * 0.16;
    const hy = -25.9 - bob + (child ? 1.1 : 0) + (a.ageKind === "velho" ? 0.9 : 0);
    capsule(ctx, hx - 1, hy + headRy - 1.4, hx - 0.6, -18.6 - bob, 4.6,
      mixColor(a.skin, "#8a5a3a", 0.22), false);
    if (a.hairStyle === 2) { // cabelo longo pelas costas, em bloco
      boxRect(ctx, hx - headRx - 1.8, hy - 3.4, 5.2, 16.4, a.hair, 2);
    }
    boxRect(ctx, hx - headRx, hy - headRy, headRx * 2, headRy * 2, a.skin, 3);
    // orelha, bochecha rosada e rosto simples (olho-pixel)
    ctx.fillStyle = a.skin;
    ctx.fillRect(hx - headRx - 1.2, hy - 1.2, 2.4, 4.2);
    ctx.fillStyle = "rgba(232,140,110,0.4)";
    ctx.fillRect(hx - 0.8, hy + 1.4, 4.6, 3.2);
    // cabelo: tampa quadrada + lateral + coque quando houver
    ctx.fillStyle = a.hair;
    ctx.fillRect(hx - headRx - 0.4, hy - headRy - 0.4, headRx * 2 + 0.8, 4.6);
    ctx.fillRect(hx - headRx - 0.4, hy - headRy - 0.4, 3.4, headRy + 1);
    if (a.hairStyle === 1) {
      boxRect(ctx, hx - headRx - 3.4, hy - headRy + 0.2, 5.4, 5.4, a.hair, 2);
    }
    ctx.strokeStyle = "#2c2118";
    ctx.lineCap = "round";
    if (sleeping) {
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.arc(hx + 3.4, hy - 0.6, 1.9, Math.PI * 0.15, Math.PI * 0.85);
      ctx.stroke();
    } else {
      ctx.fillStyle = "#2c2118";
      ctx.fillRect(hx + 2.6, hy - 2.1, 2.1, 2.9);
      ctx.fillStyle = "#fff8ea";
      ctx.fillRect(hx + 3.6, hy - 1.9, 0.9, 0.9);
    }
    ctx.fillStyle = "#2c2118";
    ctx.fillRect(hx + 1.9, hy - 3.6, 3.4, 1.3);
    ctx.fillStyle = "rgba(122,82,50,0.75)";
    ctx.fillRect(hx + headRx - 1.4, hy + 0.4, 1.8, 2.6);
    if (a.beard && a.role !== "soldado" || a.ageKind === "velho") {
      // barba em bloco (velho: branca e longa)
      const beardCol = a.ageKind === "velho" ? "#e8e4da" : a.hair;
      const beardLen = a.ageKind === "velho" ? 11.5 : 6.4;
      boxRect(ctx, hx - 1.6, hy + 1.8, headRx + 1.8, beardLen - 1.4,
        beardCol, 2);
      boxRect(ctx, hx + 0.4, hy + beardLen - 1.4, headRx - 1.6, 2.6,
        beardCol, 2);
      ctx.strokeStyle = "rgba(110,92,70,0.45)";
      ctx.lineWidth = 1;
      for (const fx of [0.6, 2.6, 4.4]) {
        ctx.beginPath();
        ctx.moveTo(hx + fx, hy + 3.4);
        ctx.quadraticCurveTo(hx + fx - 0.5, hy + beardLen * 0.6,
          hx + fx - 1, hy + beardLen - 1.6);
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = "rgba(90,58,36,0.9)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      if (dancing || a.emoteT > 0) {
        ctx.arc(hx + 3.4, hy + 3.1, 1.9, Math.PI * 0.1, Math.PI * 0.9);
      } else {
        ctx.moveTo(hx + 2.6, hy + 4);
        ctx.quadraticCurveTo(hx + 4.2, hy + 4.5, hx + 5.6, hy + 3.9);
      }
      ctx.stroke();
    }
    this.drawHat(a, hy - headRy + 1.6, hx);
    // neve pousada no chapéu/ombros (token de clima na chave)
    if (agentWeatherToken(a.role, this.weatherVis, this.entityLod) === "neve") {
      ctx.fillStyle = "rgba(250,252,252,0.92)";
      ctx.fillRect(hx - headRx * 0.82, hy - headRy - 2.2, headRx * 1.64, 3.4);
      ctx.fillRect(-8.8, -20.2 - bob, 6.4, 3);
      ctx.fillRect(2.8, -20.2 - bob, 6.2, 3);
    }
    ctx.restore();

    // braço da frente em cápsula + ferramenta / carga / tocha / bengala
    const handLift = !working ? 0
      : training ? -Math.max(0, -swingSin) * 8 + Math.max(0, swingSin) * 4
      : a.role === "lenhador" || a.role === "mineiro" ? -Math.max(0, -swingSin) * 9 + Math.max(0, swingSin) * 3
      : a.role === "construtor" || a.role === "ferreiro" ? -Math.max(0, -swingSin) * 5.5
      : a.role === "agricultor" ? swingSin * 3.4
      : swingSin * 2.2;
    const handX = 8.6 + bend * 0.5
      + (dancing ? Math.sin(a.phase * 2.3) * 2.6 : 0);
    const handY = -9.6 - bob + (working ? handLift
      : walking ? -armSwing * 6
      : dancing ? -6.4 - Math.abs(Math.sin(a.phase * 2.3)) * 4.4 : 0);
    {
      const shX = 6 + bend * 0.4, shY = -17.6 - bob;
      const elX = (shX + handX) / 2 + 1.6, elY = (shY + handY) / 2 + 1.2;
      capsule(ctx, shX, shY, elX, elY, 5.2, mixColor(a.color, "#4a3826", 0.16));
      capsule(ctx, elX, elY, handX, handY, 4.4,
        a.role === "agricultor" || a.role === "ferreiro" ? a.skin
          : mixColor(a.color, "#4a3826", 0.08));
      boxRect(ctx, handX - 2.7, handY - 2.8, 5.4, 5.6, a.skin, 2);
    }
    if (a.carry) this.drawCarry(a, bob);
    else if (a.ageKind === "velho") {
      // bengala apoiando o passo curto, tocando o chão no ritmo
      const tap = walking ? Math.sin(a.phase) * 2.2 : 0;
      ctx.strokeStyle = "#7d5a36";
      ctx.lineWidth = 2.8;
      ctx.lineCap = "butt";
      ctx.beginPath();
      ctx.moveTo(handX, handY);
      ctx.lineTo(handX + 5 + tap, 7.2);
      ctx.moveTo(handX - 2.4, handY - 2.6);
      ctx.lineTo(handX + 2.2, handY - 2.6);
      ctx.lineTo(handX + 2.2, handY + 0.6);
      ctx.stroke();
    }
    else if (a.role === "soldado" && this.isNight() && !training) {
      // tocha do guarda: chama quadrada tremulando na fase (sem
      // relógio cru — a textura assada não congela um instante)
      capsule(ctx, handX, handY + 3.4, handX + 3.2, handY - 7.6, 3, "#6e4f30");
      const flick = 0.88 + Math.sin(a.phase * 3.1) * 0.14;
      const swayF = Math.sin(a.phase * 2.3 + 1) * 1.3;
      ctx.fillStyle = "#e0a83a";
      ctx.fillRect(handX + 0.2, handY - 12.6 * flick, 6.2, 5.6);
      ctx.fillRect(handX + 1.2 + swayF * 0.5, handY - 17.4 * flick, 4.2, 5.4);
      ctx.fillStyle = "#ffe9a8";
      ctx.fillRect(handX + 1.8, handY - 12 * flick, 3.2, 4.2);
      ctx.fillRect(handX + 2.4 + swayF * 0.5, handY - 15.4 * flick, 2.2, 3.8);
    } else this.drawTool(a, handX, handY, working, bob);
    if (child && !walking && !a.carry) {
      // bola da criança quicando ao lado, envelope suave no pouso
      const bounceK = Math.abs(Math.sin(a.phase * 1.9));
      const ballY = 5.6 - bounceK * 6.4;
      boxRect(ctx, 9.2, ballY - 3.4, 6.8, 6.8 - (1 - bounceK) * 0.8,
        "#e8e0cc", 2);
      ctx.fillStyle = "#b83a32";
      ctx.fillRect(10, ballY - 2.4, 3, 3.6);
      ctx.fillRect(13.2, ballY + 0.4, 2.6, 3.2);
    }
    if (agentWeatherToken(a.role, this.weatherVis, this.entityLod) === "chuva") {
      // guarda-chuva de pano com varetas e bainha ondulada
      ctx.save();
      ctx.translate(bend * 0.4, -bob);
      capsule(ctx, 4, -11, 7.4, -35, 2.2, "#6e4f30", false);
      ctx.strokeStyle = "#6e4f30";
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(5.6, -10.2, 2.6, Math.PI * 0.1, Math.PI * 1.15);
      ctx.stroke();
      const canopy = a.role === "crianca" ? "#d99aab" : "#6a994e";
      boxRect(ctx, -12.4, -37.4, 30.8, 3.6, canopy, 2);
      boxRect(ctx, -7.4, -42.2, 20.8, 5, canopy, 2);
      boxRect(ctx, -1.4, -45.8, 8.8, 3.8, canopy, 2);
      ctx.strokeStyle = "rgba(74,52,33,0.45)";
      ctx.lineWidth = 1.2;
      for (const fx of [-6, 0.4, 7, 13]) {
        ctx.beginPath();
        ctx.moveTo(7.2, -44.8);
        ctx.quadraticCurveTo(fx + 3, -40, fx + (fx < 0 ? -5.4 : 5), -35.2);
        ctx.stroke();
      }
      // gotas escorrendo da bainha, nascendo e morrendo no envelope
      for (let i = 0; i < 3; i++) {
        const ph = (a.phase * 0.22 + i / 3) % 1;
        const env = cycleEnvelope(ph);
        ctx.fillStyle = `rgba(140,190,210,${(0.75 * env).toFixed(3)})`;
        ctx.fillRect(-10 + i * 11, -35 + ph * 7, 2, 3.4);
      }
      ctx.restore();
    }
    ctx.restore();
    // balãozinho de humor sobre a cabeça (fase, não relógio)
    const emote = a.emoteT > 0 ? a.emote : sleeping ? "z" : "";
    if (emote) {
      const bx = a.x + 11.5;
      const by = a.y - 29.5 + Math.sin(a.phase * 1.35) * 1.5;
      paperBubble(ctx, bx, by, 17.5, 15, a.x + 4.5, a.y - 19, seedK);
      ctx.fillStyle = emote === "♥" ? "#c94f63"
        : emote === "!" ? "#b03a2a" : "#6e5233";
      ctx.font = "800 10.5px Nunito, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(emote, bx, by + 0.4);
    }
  }

  // Chapéu/capuz do ofício, em blocos. hy = topo da
  // cabeça; hx = centro dela (criança/velho deslocam).
  private drawHat(a: Agent, hy: number, hx = 0.4) {
    const ctx = this.ctx;
    const dome = (color: string, rx: number, ry: number, seed = 1) => {
      // copa em degraus de bloco
      boxRect(ctx, hx - rx, hy + 1.2 - ry * 0.62, rx * 2, ry * 0.72, color, 2);
      boxRect(ctx, hx - rx * 0.72, hy + 1.2 - ry, rx * 1.44, ry * 0.5, color, 2);
      ctx.fillStyle = "rgba(255,244,214,0.3)";
      ctx.fillRect(hx - rx * 0.72, hy + 1.2 - ry, rx * 0.6, ry * 0.34);
      void seed;
    };
    const brim = (color: string, rx: number, droop = 0) => {
      boxRect(ctx, hx + 0.6 - rx, hy + 0.4 + droop, rx * 2, 3.4 + droop, color, 2);
    };
    switch (a.role) {
      case "agricultor":
      case "vaqueiro": {
        // chapéu de palha largo, copa amassada e fita
        brim("#e0c06a", 12.4);
        dome(a.role === "vaqueiro" ? "#c9a86a" : "#d9b458", 6.8, 6.2);
        ctx.strokeStyle = "rgba(122,90,44,0.6)";
        ctx.lineWidth = 1.1;
        for (const k of [0.55, 0.8]) {
          ctx.beginPath();
          ctx.ellipse(hx + 0.6, hy + 1.6, 12.4 * k, 2.6 * k, 0.03, 0.15, Math.PI - 0.15);
          ctx.stroke();
        }
        ctx.fillStyle = a.role === "vaqueiro" ? "#7d4f2c" : "#7a9a4a";
        ctx.fillRect(hx - 6.9, hy - 0.8, 13.8, 3);
        break;
      }
      case "soldado": {
        // recruta couro sem pluma; soldado aço e pluma; guarda dourado
        const helm = a.rank === "guarda-real" ? "#d9a441"
          : a.rank === "recruta" ? "#9a6a42" : "#b8bcc2";
        dome(helm, 7.6, 7);
        ctx.fillStyle = mixColor(helm, "#4a3826", 0.3);
        ctx.fillRect(hx - 7.7, hy + 0.6, 15.4, 3.2);
        // nasal do elmo
        washBlob(ctx, [
          [hx + 4.6, hy + 0.6], [hx + 6.6, hy + 0.9],
          [hx + 6.4, hy + 5.6], [hx + 4.9, hy + 5.2],
        ], helm, 3, 1.1);
        if (a.rank !== "recruta") {
          const plume = a.rank === "guarda-real" ? "#e8b84a" : "#b83a32";
          const swayP = Math.sin(a.phase) * 1.1;
          washBlob(ctx, [
            [hx - 1.4, hy - 5.4], [hx - 3.4 + swayP, hy - 12.6],
            [hx + 0.6 + swayP, hy - 14.4], [hx + 2.6, hy - 6.2],
            [hx + 0.6, hy - 4.6],
          ], plume, 4, 1.2);
        }
        break;
      }
      case "mineiro": {
        // capacete com lamparina acesa quadrada
        dome("#d9a441", 7.6, 6.8);
        brim("#c98f2e", 10.2, 0.4);
        const glow = 0.75 + Math.sin(a.phase * 2.7) * 0.25;
        ctx.fillStyle = `rgba(255,220,140,${(0.4 * glow).toFixed(3)})`;
        this.circ(hx + 6.4, hy - 2.6, 5.2);
        ctx.fill();
        boxRect(ctx, hx + 4, hy - 5.4, 5, 5.6, "#6e5233", 2);
        ctx.fillStyle = "#fff2c0";
        ctx.fillRect(hx + 5.4, hy - 4.2, 2.8, 3.2);
        break;
      }
      case "ferreiro": {
        // bandana com nó e fagulha no rosto
        boxRect(ctx, hx - 7, hy - 3.4, 14, 6.4, "#b83a32", 2);
        boxRect(ctx, hx - 5.2, hy - 5.6, 10.4, 2.6, "#b83a32", 2);
        washBlob(ctx, [
          [hx - 6.6, hy - 0.6], [hx - 10.6, hy + 1.6],
          [hx - 9.4, hy + 6.4], [hx - 6.2, hy + 3.4],
        ], "#a04434", 6, 1.1);
        ctx.fillStyle = "rgba(58,50,42,0.55)";
        ctx.fillRect(hx + 1.2, hy + 5, 4.6, 3);
        break;
      }
      case "construtor": {
        dome("#b83a32", 7.4, 6.4);
        brim("#9c4438", 9.6, 0.3);
        break;
      }
      case "sacerdote": {
        // mitra creme com faixa dourada e auréola fina
        washBlob(ctx, [
          [hx - 5.6, hy + 2.2], [hx - 3.4, hy - 8.6], [hx, hy - 11.4],
          [hx + 3.6, hy - 8.6], [hx + 5.8, hy + 2.2], [hx, hy + 3.6],
        ], "#f0e4c4", 7, 1.4);
        ctx.strokeStyle = "#c39a3a";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hx, hy - 10.6);
        ctx.lineTo(hx, hy + 2.4);
        ctx.stroke();
        ctx.strokeStyle = "rgba(217,164,65,0.65)";
        ctx.lineWidth = 1.6;
        ctx.strokeRect(hx - 6.4, hy - 15, 12.8, 3.6);
        break;
      }
      case "escriba": {
        // capuz de escriba abraçando a cabeça
        ctx.fillStyle = mixColor(a.color, "#2e3a52", 0.25);
        ctx.fillRect(hx - 8.6, hy - 2.6, 4, 12.4);
        ctx.fillRect(hx - 8.6, hy - 4.6, 13.4, 3.4);
        washBlob(ctx, [
          [hx - 7.6, hy + 1.4], [hx - 4.4, hy - 5.8], [hx + 1.4, hy - 7],
          [hx + 4.6, hy - 3.4], [hx + 1.4, hy - 1.6], [hx - 4.8, hy + 0.4],
        ], a.color, 8, 1.3);
        break;
      }
      case "pescador": {
        brim("#e0c06a", 11.6, 1.1);
        dome("#4d7d8a", 6.4, 5.8);
        break;
      }
      case "comerciante": {
        // chapéu largo de viagem com fita da cor da roupa
        brim(mixColor(a.color, "#4a3826", 0.32), 11.8, 0.5);
        dome(mixColor(a.color, "#4a3826", 0.18), 6.6, 6.4);
        ctx.fillStyle = "#d9a441";
        ctx.fillRect(hx - 6.7, hy - 0.6, 13.4, 2.8);
        break;
      }
      case "crianca": {
        // topete espetado
        ctx.strokeStyle = a.hair;
        ctx.lineWidth = 2.6;
        ctx.lineCap = "butt";
        for (const [ox, lean] of [[-2.4, -2.6], [0.6, 0.4], [3.4, 3]] as const) {
          ctx.beginPath();
          ctx.moveTo(hx + ox, hy - 1.2);
          ctx.lineTo(hx + ox + lean, hy - 7.2);
          ctx.stroke();
        }
        break;
      }
      default: {
        if (a.dress) {
          // lenço de cabeça da aldeã com nó atrás, em bloco
          boxRect(ctx, hx - 7.6, hy - 3.6, 15.2, 7.4, "#f0e6d2", 2);
          boxRect(ctx, hx - 5.6, hy - 5.8, 11.2, 2.6, "#f0e6d2", 2);
          washBlob(ctx, [
            [hx - 7, hy + 2.6], [hx - 10.2, hy + 5.4],
            [hx - 8.6, hy + 10.4], [hx - 5.8, hy + 6.4],
          ], "#e8dcc2", 9, 1.1);
        }
        break;
      }
    }
  }

  private toolColor(role: Role): string {
    const kind = role === "lenhador" ? "machado" : role === "mineiro" ? "picareta"
      : role === "agricultor" ? "foice" : role === "construtor" || role === "ferreiro" ? "martelo"
      : role === "soldado" ? "arco" : "";
    const tier = this.equipTiers[kind] ?? 0;
    return tier >= 3 ? "#eef2f8" : tier === 2 ? "#c8ccd4" : tier === 1 ? "#9aa0a8" : "#a87e52";
  }

  private drawTool(a: Agent, hx: number, hy: number, working: boolean, bob: number) {
    const ctx = this.ctx;
    const metal = this.toolColor(a.role);
    // gesto de cada ofício: machado/picareta levantam devagar e descem
    // rápido; enxada empurra e puxa; martelo bate curto e frequente
    const s = Math.sin(a.phase);
    const chop = s < 0 ? s * 1.5 : Math.pow(s, 0.55) * 0.85;
    const training = agentPoseToken(a.taskLabel) === "treino";
    const swing = !working ? 0.12
      : training ? chop * 1.15
      : a.role === "lenhador" || a.role === "mineiro" ? chop
      : a.role === "agricultor" ? s * 0.62
      : a.role === "construtor" || a.role === "ferreiro" ? (s < 0 ? s * 0.85 : Math.pow(s, 0.5) * 0.62)
      : a.role === "pescador" ? Math.sin(a.phase * 0.5) * 0.08
      : a.role === "vaqueiro" ? s * 0.3
      : s * 0.5;
    ctx.save();
    ctx.translate(hx, hy);
    ctx.rotate(swing);
    ctx.lineCap = "butt";
    switch (a.role) {
      case "agricultor": { // enxada abrindo sulco
        if (working) {
          ctx.strokeStyle = "rgba(70,48,28,0.55)";
          ctx.lineWidth = 3.4;
          ctx.beginPath();
          ctx.moveTo(-16, 15.5);
          ctx.quadraticCurveTo(0, 17.5, 13, 14.5);
          ctx.stroke();
          ctx.fillStyle = "rgba(110,80,48,0.8)";
          ctx.fillRect(8.8 + s * 2.4, 11.2, 4.6, 4.4);
          ctx.fillRect(5.4 + s * 2, 13.4, 3.6, 3.4);
        }
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-3, -7); ctx.lineTo(9, 9); ctx.stroke();
        ctx.strokeStyle = metal;
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(6, 12.4); ctx.lineTo(12.4, 6.4); ctx.stroke();
        break;
      }
      case "lenhador": { // machado
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 3.2;
        ctx.beginPath(); ctx.moveTo(-4, -8); ctx.lineTo(8, 8); ctx.stroke();
        washBlob(ctx, [[5, 1.6], [13.8, 4.6], [12.6, 9.6], [9.8, 12.4], [5.4, 9.4]],
          metal, 3, 1.3);
        ctx.strokeStyle = "rgba(255,248,225,0.75)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(12.9, 5.4);
        ctx.quadraticCurveTo(12.2, 8.6, 10.2, 11.4);
        ctx.stroke();
        break;
      }
      case "mineiro": { // picareta
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-3, -7); ctx.lineTo(8, 8); ctx.stroke();
        ctx.strokeStyle = metal;
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.arc(8, 8, 8.4, Math.PI * 0.9, Math.PI * 1.85);
        ctx.stroke();
        break;
      }
      case "construtor":
      case "ferreiro": { // martelo (o do ferreiro bate na bigorna, com faísca)
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-2, -6); ctx.lineTo(7, 7); ctx.stroke();
        ctx.fillStyle = metal;
        this.rr(3.4, 4.6, a.role === "ferreiro" ? 12 : 10, 5.6, 1.6);
        ctx.fill();
        if (a.role === "ferreiro" && working) {
          // faísca nasce e morre no envelope do golpe, sem pop
          const env = smoothStep01((s - 0.55) / 0.45)
            * (1 - smoothStep01((s - 0.97) / 0.03));
          if (env > 0.02) {
            ctx.strokeStyle = `rgba(255,201,92,${(0.95 * env).toFixed(3)})`;
            ctx.lineWidth = 1.7;
            ctx.lineCap = "round";
            for (const [ox, oy] of [[15, 1.4], [18.4, 5.6], [14, 10.6]] as [number, number][]) {
              ctx.beginPath();
              ctx.moveTo(11.6, 6.4);
              ctx.lineTo(11.6 + (ox - 11.6) * env, 6.4 + (oy - 6.4) * env);
              ctx.stroke();
              ctx.fillStyle = `rgba(255,233,168,${env.toFixed(3)})`;
              this.circ(11.6 + (ox - 11.6) * env, 6.4 + (oy - 6.4) * env, 1.3);
              ctx.fill();
            }
          }
        }
        break;
      }
      case "soldado": { // lança, alabarda da guarda ou espada de treino
        ctx.restore();
        if (training) {
          ctx.save();
          ctx.translate(hx, hy);
          ctx.rotate(swing);
          capsule(ctx, -3, -6, 9, 7, 3.4, "#b08a5a");
          ctx.strokeStyle = "#8a6540";
          ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.moveTo(2.4, 0.4); ctx.lineTo(6.4, 4.4); ctx.stroke();
          ctx.restore();
          return;
        }
        const lean = working ? Math.sin(a.phase) * 1.6 : 0;
        capsule(ctx, 10.6, 6, 10.6 + lean, -29 - bob, 2.8, "#7d5a36", false);
        if (a.rank === "guarda-real") {
          // alabarda: lâmina de machado + ponta
          washBlob(ctx, [
            [10.6 + lean, -38.6 - bob], [16.4 + lean, -33.4 - bob],
            [15.2 + lean, -28.6 - bob], [10.8 + lean, -29.6 - bob],
          ], "#d9a441", 4, 1.3);
          washBlob(ctx, [
            [10.6 + lean, -41 - bob], [8.6 + lean, -34 - bob],
            [12.6 + lean, -34 - bob],
          ], metal, 5, 1.2);
        } else {
          washBlob(ctx, [
            [10.6 + lean, -38.6 - bob], [7.4 + lean, -29.4 - bob],
            [10.6 + lean, -31.2 - bob], [13.8 + lean, -29.4 - bob],
          ], metal, 5, 1.2);
        }
        // flâmula curta tremulando na fase
        const wave = Math.sin(a.phase * 2.2) * 1.8;
        ctx.fillStyle = a.rank === "guarda-real" ? "#8a3434" : "#a83232";
        this.poly([[10.6 + lean, -28.6 - bob],
          [17.6 + lean, -26.4 - bob + wave], [10.6 + lean, -24.2 - bob]]);
        ctx.fill();
        return;
      }
      case "sacerdote": { // cajado com sol
        ctx.strokeStyle = "#8a6a35";
        ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.moveTo(3, 10); ctx.lineTo(3, -20); ctx.stroke();
        ctx.fillStyle = "#e8b84a";
        ctx.fillRect(-1.4, -28.4, 8.8, 8.8);
        break;
      }
      case "escriba": { // livro
        ctx.fillStyle = "#7a4a6a";
        this.rr(-3, -4, 15, 11.6, 2);
        ctx.fill();
        ctx.fillStyle = "#f2ead8";
        this.rr(3.4, -3.4, 2.4, 10.4, 1.1);
        ctx.fill();
        ctx.strokeStyle = "rgba(110,82,50,0.6)";
        ctx.lineWidth = 1;
        for (const fy of [-0.6, 2.2, 5]) {
          ctx.beginPath(); ctx.moveTo(-0.6, fy); ctx.lineTo(2.8, fy); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(6.6, fy); ctx.lineTo(10.4, fy); ctx.stroke();
        }
        break;
      }
      case "vaqueiro": { // cajado de pastor + laço enrolado no ombro
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 2.8;
        ctx.beginPath(); ctx.moveTo(4, 11); ctx.lineTo(4, -18); ctx.stroke();
        ctx.beginPath(); ctx.arc(7.4, -18, 3.8, Math.PI * 0.9, Math.PI * 2.1); ctx.stroke();
        ctx.strokeStyle = "#c9a86a";
        ctx.lineWidth = 2;
        for (const rr2 of [4.6, 3.4]) {
          ctx.beginPath();
          ctx.ellipse(-4.4, -3.4, rr2, rr2 * 1.24, 0.24, 0, Math.PI * 2);
          ctx.stroke();
        }
        break;
      }
      case "pescador": { // vara de pesca com linha
        ctx.strokeStyle = "#7d5a36";
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(-3, 7); ctx.quadraticCurveTo(7, -6, 17, -13); ctx.stroke();
        ctx.strokeStyle = "rgba(240,240,230,0.85)";
        ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(17, -13); ctx.lineTo(17, 3 + Math.sin(this.time * 3) * 1.6); ctx.stroke();
        ctx.fillStyle = "#b83a32";
        this.circ(17, 3 + Math.sin(this.time * 3) * 1.6, 1.9);
        ctx.fill();
        break;
      }
      case "comerciante": { // bolsa de moedas amarrada
        washBlob(ctx, [[0.6, 0.4], [7.4, 0.4], [9.6, 6.4], [6, 11.8], [1.6, 11.4], [-1.6, 6]],
          "#9a7a42", 6, 1.3);
        ctx.strokeStyle = "#6e5233";
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0.4, 0.6); ctx.lineTo(7.6, 0.6); ctx.stroke();
        ctx.fillStyle = "#e8b84a";
        ctx.fillRect(1.8, 3.2, 4.4, 4.4);
        break;
      }
      default:
        break;
    }
    ctx.restore();
  }

  private drawCarry(a: Agent, bob: number) {
    const ctx = this.ctx;
    if (a.carryKind === "tabua") {
      // feixe de tábuas no ombro, a caminho da obra
      ctx.save();
      ctx.translate(0, -20 - bob);
      ctx.rotate(-0.14);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i === 1 ? "#c09a68" : "#a87e52";
        this.rr(-17, -4.6 + i * 4.4, 34, 4, 1.8);
        ctx.fill();
        ctx.strokeStyle = "rgba(110,79,48,0.6)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.strokeStyle = "rgba(122,90,54,0.5)";
        ctx.beginPath();
        ctx.moveTo(-15.4, -2.6 + i * 4.4);
        ctx.quadraticCurveTo(0, -3.4 + i * 4.4, 15.4, -2.4 + i * 4.4);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }
    if (a.carryKind === "pedra") {
      // pedra abraçada na frente do peito
      boxRect(ctx, 1.8, -17 - bob, 14.4, 12, "#9a9184", 3);
      ctx.fillStyle = "rgba(255,250,238,0.4)";
      ctx.fillRect(4, -15.4 - bob, 6, 3.6);
      return;
    }
    if (a.role === "lenhador" || a.carryKind === "tora") {
      // tora no ombro
      ctx.save();
      ctx.translate(1, -19 - bob);
      ctx.rotate(-0.24);
      boxRect(ctx, -13, -4.4, 26, 8.8, "#8a6540", 2);
      ctx.fillStyle = "#d9bd8a";
      ctx.fillRect(9.4, -3.6, 7.2, 7.2);
      ctx.fillStyle = "#a87e52";
      ctx.fillRect(11.4, -1.6, 3.2, 3.2);
      ctx.restore();
      return;
    }
    if (a.role === "morador" || a.carryKind === "balde") {
      // balde de água
      ctx.fillStyle = "#7d8a94";
      this.poly([[5.4, -8.4 - bob], [14.6, -8.4 - bob], [13.2, 1.6 - bob], [6.8, 1.6 - bob]]);
      ctx.fill();
      ctx.fillStyle = "#79b2ba";
      ctx.fillRect(5.6, -10 - bob, 8.8, 3);
      ctx.strokeStyle = "#5d686e";
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(10, -8.4 - bob, 4.8, Math.PI, Math.PI * 2);
      ctx.stroke();
      return;
    }
    // cesta nas costas cheia do que colheu / extraiu
    ctx.fillStyle = "#b08a4f";
    this.poly([[-13.6, -17 - bob], [-3.4, -17 - bob], [-5, -5 - bob], [-12, -5 - bob]]);
    ctx.fill();
    ctx.strokeStyle = "rgba(120,88,48,0.65)";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    for (const fy of [-14.6, -11.4, -8.2]) {
      ctx.beginPath();
      ctx.moveTo(-13 + (fy + 17) * 0.14, fy - bob);
      ctx.quadraticCurveTo(-8.5, fy + 0.9 - bob, -4 - (fy + 17) * 0.14, fy - bob);
      ctx.stroke();
    }
    for (const fx of [-11.4, -8.5, -5.6]) {
      ctx.beginPath();
      ctx.moveTo(fx, -16.8 - bob);
      ctx.lineTo(fx + (fx + 8.5) * 0.16, -5.4 - bob);
      ctx.stroke();
    }
    const fill = a.role === "mineiro" ? "#9a9184" : a.role === "comerciante" ? "#c98a5a" : "#e8b84a";
    ctx.fillStyle = fill;
    ctx.fillRect(-14.4, -21.8 - bob, 6.8, 6.4);
    ctx.fillRect(-9.6, -22.4 - bob, 7.2, 6.8);
    ctx.fillRect(-11.6, -24 - bob, 6.4, 6);
  }


  // ------------------------------------------------- grade de construção
  // Linhas de BUILD_GRID_STEP em BUILD_GRID_STEP alinhadas EXATAMENTE aos
  // cruzamentos de snap (origem = Casa Central, mesma conta de
  // snapToBuildGrid/gridLinesInRange), só na viewport, em lote: três
  // traços por quadro (miúdas, mestras de 200, eixos), não um por linha.
  // O Pixi desenha a mesma grade num Graphics reutilizado
  // (pixi-renderer.ts) — ela NÃO mora mais assada no overlay, onde a
  // espessura congelava no zoom do bake e toglar a grade reassava chunks.
  private drawBuildGrid() {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX, vy0 = view.y - WORLD_OY;
    const vx1 = vx0 + view.w, vy1 = vy0 + view.h;
    const STEP = BUILD_GRID_STEP, MAJOR = STEP * 5;
    const ox = capX(), oy = capY();
    const xs = gridLinesInRange(ox, vx0, vx1, STEP);
    const ys = gridLinesInRange(oy, vy0, vy1, STEP);
    const inv = 1 / Math.max(0.45, this.scale);
    ctx.save();
    // miúdas + mestras + eixos: um path por classe
    for (const [cls, style, width] of [
      [0, "rgba(250,244,220,0.28)", 1],
      [1, "rgba(250,244,220,0.55)", 1.7],
      [2, "rgba(232,184,74,0.9)", 1.9],
    ] as [number, string, number][]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = width * inv;
      ctx.beginPath();
      for (let i = 0; i < xs.count; i++) {
        const x = xs.first + i * STEP;
        const k = Math.round((x - ox) / STEP);
        const c = k === 0 ? 2 : k % 5 === 0 ? 1 : 0;
        if (c !== cls) continue;
        ctx.moveTo(x, vy0); ctx.lineTo(x, vy1);
      }
      for (let i = 0; i < ys.count; i++) {
        const y = ys.first + i * STEP;
        const k = Math.round((y - oy) / STEP);
        const c = k === 0 ? 2 : k % 5 === 0 ? 1 : 0;
        if (c !== cls) continue;
        ctx.moveTo(vx0, y); ctx.lineTo(vx1, y);
      }
      ctx.stroke();
    }
    // quadradinhos nos cruzamentos mestres, para mirar o encaixe
    ctx.fillStyle = "rgba(250,244,220,0.8)";
    const dotR = 2.4 * inv;
    const mx = gridLinesInRange(ox, vx0, vx1, MAJOR);
    const my = gridLinesInRange(oy, vy0, vy1, MAJOR);
    for (let i = 0; i < mx.count; i++) {
      for (let j = 0; j < my.count; j++) {
        const x = mx.first + i * MAJOR, y = my.first + j * MAJOR;
        ctx.fillRect(x - dotR / 2, y - dotR / 2, dotR, dotR);
      }
    }
    ctx.restore();
  }

  // Castelo de pedra de cada reino vizinho, no lugar exato dele — em
  // terra firme (e o da Ilha Longínqua, na ilha, com cadeado até o fim).
  private drawNeighborKingdoms(s: GameState) {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 90, vx1 = view.x - WORLD_OX + view.w + 90;
    const vy0 = view.y - WORLD_OY - 110, vy1 = view.y - WORLD_OY + view.h + 70;
    const islandLocked = !islandAccess(s).ok;
    for (const def of activeNeighbors()) {
      const n = s.neighbors.find((x) => x.id === def.id);
      if (!n || def.x < vx0 || def.x > vx1 || def.y < vy0 || def.y > vy1) continue;
      // reino não descoberto não aparece: descobrir é a aventura
      if (!isDiscovered(s, def.id)) continue;
      const x = def.x, y = def.y;
      ctx.save();
      ctx.translate(x, y + 8);
      ctx.scale(0.72, 0.72);
      ctx.translate(-x, -(y + 8));
      this.shadow(x, y + 16, 30, 6, 0.3);
      // muralha de pedra com ameias e tinta
      creamWall(ctx, x - 30, y - 2, 60, 18, "#ddd2ba", false);
      ctx.fillStyle = "#9a8f7c";
      for (let i = 0; i < 6; i++) {
        this.rr(x - 30 + i * 10.6, y - 10, 6.4, 8, 1.6);
        ctx.fill();
        ctx.strokeStyle = ORIG.inkLine;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      // torres dos cantos com chapéu cônico da cor do reino
      for (const tx of [x - 34, x + 22]) {
        creamWall(ctx, tx, y - 26, 13, 42, "#e6dcc4", false);
        roofSlope(ctx, tx + 6.5, y - 40, y - 26, 2.4, 9.5, def.color, "ardosia");
      }
      // torreão central com telhado cônico da cor do reino
      creamWall(ctx, x - 13, y - 38, 26, 54, "#f0e2c2", false);
      roofSlope(ctx, x, y - 64, y - 38, 3.4, 18, def.color, "ardosia");
      // portão e janelinhas (acesas à noite)
      ctx.fillStyle = "#4a3826";
      ctx.fillRect(x - 5, y + 2, 10, 14);
      ctx.fillStyle = this.isNight() ? "#ffd98a" : "#5d6a72";
      ctx.fillRect(x - 8, y - 30, 5, 7);
      ctx.fillRect(x + 4, y - 30, 5, 7);
      ctx.fillRect(x - 30, y - 18, 4.6, 6.4);
      ctx.fillRect(x + 26, y - 18, 4.6, 6.4);
      // bandeira tremulando no topo
      const wave = Math.sin(this.time * 4.4 + x * 0.05) * 2.2;
      ctx.strokeStyle = "#4a3826";
      ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(x, y - 63); ctx.lineTo(x, y - 78); ctx.stroke();
      ctx.fillStyle = n.conquered ? "#d9a441" : def.color;
      this.poly([[x, y - 78], [x + 17, y - 74 + wave], [x, y - 69]]);
      ctx.fill();
      ctx.strokeStyle = ORIG.inkLine;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = "rgba(250,240,212,0.9)";
      this.circ(x + 5.4, y - 73.6 + wave * 0.4, 2.3);
      ctx.fill();
      if (def.island && islandLocked) {
        // cadeado dourado: o último reino espera o fim do jogo
        const bob = Math.sin(this.time * 2.4) * 1.8;
        ctx.strokeStyle = "#e8b84a";
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(x + 24, y - 52 + bob, 6, Math.PI, 0); ctx.stroke();
        ctx.fillStyle = "#d9a441";
        ctx.fillRect(x + 16, y - 52 + bob, 16, 13);
        ctx.fillStyle = "#5d4210";
        ctx.fillRect(x + 22.4, y - 47.4 + bob, 3.4, 5);
      }
      ctx.restore();
    }
  }

  // Sombras dinâmicas do que mora na camada estática (arbustos e pedras):
  // desenhadas por cima do terreno, girando com o sol como todo o resto.
  private drawGroundShadows() {
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 60, vx1 = view.x - WORLD_OX + view.w + 60;
    const vy0 = view.y - WORLD_OY - 60, vy1 = view.y - WORLD_OY + view.h + 60;
    // teto pelo governador (era o resto de uma edição que deixou
    // `out`/`cap` sem declarar e quebrou o typecheck): degrau
    // baixo desenha menos sombras de chão, nunca trava o quadro
    const cap = Math.round(60 + 200 * this.adaptiveQuality().particleMul);
    let drawn = 0;
    const seen = new Set<object>();
    for (const bucket of this.visibleBuckets(70)) {
      for (const b of bucket.bushes) {
        if (drawn >= cap) return;
        if (seen.has(b)) continue;
        seen.add(b);
        if (b.x < vx0 || b.x > vx1 || b.y < vy0 || b.y > vy1) continue;
        this.shadow(b.x, b.y + b.r * 0.55, b.r, b.r * 0.34, 0.18);
        drawn += 1;
      }
      for (const r of bucket.rocks) {
        if (drawn >= cap) return;
        if (seen.has(r)) continue;
        seen.add(r);
        if (r.x < vx0 || r.x > vx1 || r.y < vy0 || r.y > vy1) continue;
        this.shadow(r.x, r.y + r.r * 0.5, r.r, r.r * 0.4, 0.18);
        drawn += 1;
      }
    }
  }

  // ------------------------------------------------ ciclo dia/noite
  // Luz da hora sobre o mundo inteiro + estrelas e tochas acesas
  // tremulando na escuridão. Sol e lua não atravessam mais a tela: quem
  // representa a fase do dia é o emblema fixo no canto esquerdo da
  // interface (ao lado do botão Construir).
  private drawDayNight(s: GameState) {
    const ctx = this.ctx;
    const h = this.hour();
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX, vy0 = view.y - WORLD_OY;
    // calor do amanhecer/entardecer
    const warm = Math.max(
      Math.exp(-((h - 6.6) ** 2) / 1.15),
      Math.exp(-((h - 18.6) ** 2) / 1.15),
    );
    if (warm > 0.03) {
      ctx.fillStyle = `rgba(238,138,62,${(warm * 0.17).toFixed(3)})`;
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
    }
    if (this.darkness > 0.02) {
      ctx.fillStyle = `rgba(14,22,54,${(this.darkness * 0.46).toFixed(3)})`;
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
    }
    // estrelas quadradinhas na madrugada/noite (só no trecho visível)
    if (this.darkness > 0.45) {
      const alpha = (this.darkness - 0.45) * 1.5;
      for (let i = 0; i < 90; i++) {
        const hx = ((Math.imul(i + 7, 374761393) >>> 8) % 1000) / 1000;
        const hy = ((Math.imul(i + 31, 668265263) >>> 8) % 1000) / 1000;
        const tw = 0.55 + 0.45 * Math.sin(this.time * 2.4 + i * 1.7);
        ctx.fillStyle = `rgba(255,248,220,${(alpha * tw).toFixed(3)})`;
        const sz = (i % 5 === 0 ? 3 : 2) / Math.max(0.5, this.scale);
        ctx.fillRect(vx0 + hx * view.w, vy0 + hy * view.h * 0.72, sz, sz);
      }
    }
    if (this.darkness > 0.22) this.drawTorches(s);
  }

  // Tochas e lamparinas: Casa Central, portas das obras, estradas do
  // jogador, aldeias, castelos vizinhos e a tocha na mão dos guardas.
  // Brilho tremulante, só no trecho visível e com teto de quantidade.
  private drawTorches(s: GameState) {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 70, vx1 = view.x - WORLD_OX + view.w + 70;
    const vy0 = view.y - WORLD_OY - 70, vy1 = view.y - WORLD_OY + view.h + 70;
    const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    // mesma lista do Pixi (torchPoints): teto por LOD, culling por
    // viewport, prioridade p/ praça/centro/portão/taverna/mercado
    const points = this.torchPoints(s);
    const k = clamp((this.darkness - 0.22) / 0.6, 0, 1);
    // halo quente aditivo barato: gradiente radial em "lighter"
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    points.forEach((pt, i) => {
      const flick = 0.86 + Math.sin(this.time * 11 + i * 2.39) * 0.09 + Math.sin(this.time * 23 + i * 5.1) * 0.05;
      const r = pt.r * flick;
      const g = ctx.createRadialGradient(pt.x, pt.y, 1.5, pt.x, pt.y, r);
      g.addColorStop(0, `rgba(255,214,130,${(0.52 * k).toFixed(3)})`);
      g.addColorStop(0.45, `rgba(255,170,80,${(0.2 * k).toFixed(3)})`);
      g.addColorStop(1, "rgba(255,150,60,0)");
      ctx.fillStyle = g;
      ctx.fillRect(pt.x - r, pt.y - r, r * 2, r * 2);
    });
    ctx.restore();
    points.forEach((pt, i) => {
      const flick = 0.86 + Math.sin(this.time * 11 + i * 2.39) * 0.09 + Math.sin(this.time * 23 + i * 5.1) * 0.05;
      // poste + chama quadrada tremulando
      ctx.strokeStyle = "#4a3826";
      ctx.lineWidth = 2.4;
      ctx.beginPath(); ctx.moveTo(pt.x, pt.y + 12); ctx.lineTo(pt.x, pt.y + 1); ctx.stroke();
      ctx.fillStyle = "#e8913a";
      const fw = 5.4 * flick;
      ctx.fillRect(pt.x - fw / 2, pt.y - 8 * flick, fw, 8.6 * flick);
      ctx.fillStyle = "#ffe9a8";
      ctx.fillRect(pt.x - fw / 4, pt.y - 5.4 * flick, fw / 2, 5 * flick);
    });
    // janelas acesas das casas e obras (fonte/portão não têm janela)
    ctx.fillStyle = `rgba(255,214,120,${(0.92 * k).toFixed(3)})`;
    let windows = 0;
    const windowCap = lightCapForLod(this.entityLod);
    for (const b of s.buildings) {
      if (windows >= windowCap) break;
      if (b.built < 1 || !inView(b.x, b.y)) continue;
      if (b.type === "praca-fonte" || b.type === "portao-muralha") continue;
      windows += 1;
      ctx.fillRect(b.x - 18, b.y + 1, 6.5, 6.5);
      ctx.fillRect(b.x + 12, b.y + 1, 6.5, 6.5);
    }
  }

  // ------------------------------------------------------------ rótulos
  private drawLabels(s: GameState) {
    const ctx = this.ctx;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const k = this.labelScale();
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 110, vx1 = view.x - WORLD_OX + view.w + 110;
    const vy0 = view.y - WORLD_OY - 90, vy1 = view.y - WORLD_OY + view.h + 90;
    const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    let labelsDrawn = 0;
    const label = (x: number, y: number, text: string, size = 13, color: string = ORIG.ink) => {
      if (!inView(x, y)) return;
      labelsDrawn += 1;
      ctx.font = `700 ${(size * k).toFixed(1)}px Cinzel, Georgia, serif`;
      ctx.lineWidth = 4 * k;
      ctx.strokeStyle = "rgba(250,240,212,0.9)";
      ctx.strokeText(text, x, y);
      ctx.fillStyle = color;
      ctx.fillText(text, x, y);
    };
    // estandarte do reino
    if (inView(capX(), capY())) {
    const name = s.kingdomName.toUpperCase();
    ctx.font = `900 ${(19 * k).toFixed(1)}px Cinzel, Georgia, serif`;
    const tw = ctx.measureText(name).width + 52 * k;
    ctx.fillStyle = "rgba(58,40,24,0.9)";
    this.rr(capX() - tw / 2, capY() - 158 - (s.tier ?? 0) * 8, tw, 34 * k, 8 * k);
    ctx.fill();
    ctx.strokeStyle = "rgba(217,164,65,0.9)";
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = "#d9a441";
    ctx.fillRect(capX() - tw / 2 + 12 * k, capY() - 158 - (s.tier ?? 0) * 8 + 12 * k, 10 * k, 10 * k);
    ctx.fillRect(capX() + tw / 2 - 22 * k, capY() - 158 - (s.tier ?? 0) * 8 + 12 * k, 10 * k, 10 * k);
    ctx.fillStyle = "#f6e8c4";
    ctx.fillText(name, capX(), capY() - 158 - (s.tier ?? 0) * 8 + 17 * k);
    }
    // LOD longe: só o estandarte do reino (rótulo miúdo some)
    if (this.entityLod === 0) { this.drawStats.labelsDrawn = 1; return; }
    label(capX(), capY() + 70 + (s.tier ?? 0) * 3, ["Cabana da coroa", "Casa da aldeia", "Prefeitura da vila", "Prefeitura da cidade", "Palácio da capital", "Prefeitura real"][s.tier ?? 0] ?? "Casa Central", 12.5, "#6e4a1e");
    for (const l of WORLD.labels) {
      if (!exploredAt(s, l.x, l.y)) continue; // nome só onde o mapa conhece
      label(l.x, l.y, l.name, 12.5, l.kind === "agua" ? "#2e5a66" : "#4a3826");
    }
    for (const l of this.generatedSettlementLabels(s, inView)) {
      label(l.x, l.y, l.text, 12.5, ORIG.ink);
    }
    // caverna só ganha nome depois de descoberta
    for (const cave of this.cavesCached()) {
      if (!(s.cavesFound ?? []).includes(cave.id)) continue;
      label(cave.x, cave.y - 62, cave.name, 12.5, ORIG.ink);
    }
    // vizinhos: plaquinha sob o castelo, no lugar exato do reino
    const islandLockedLabel = !islandAccess(s).ok;
    for (const def of activeNeighbors()) {
      const n = s.neighbors.find((x) => x.id === def.id);
      if (!n || !isDiscovered(s, def.id)) continue;
      if (!inView(def.x, def.y)) continue;
      const x = clamp(def.x, -WORLD_OX + 84, WORLD_W - WORLD_OX - 84);
      const y = clamp(def.y + 27, -WORLD_OY + 30, WORLD_H - WORLD_OY - 24);
      const short = def.name
        .replace("Reino de ", "").replace("Porto Livre de ", "")
        .replace("Teocracia de ", "").replace("Clãs da Montanha ", "Clãs ");
      const text = n.conquered ? `${short} ⚑` : def.island && islandLockedLabel ? `${short} 🔒` : short;
      ctx.font = `700 ${(12 * k).toFixed(1)}px Alegreya, Georgia, serif`;
      const w = ctx.measureText(text).width + 34 * k;
      this.shadow(x, y + 13, w / 2, 4, 0.22);
      ctx.fillStyle = "rgba(46,34,22,0.9)";
      this.rr(x - w / 2, y - 13, w, 26, 7);
      ctx.fill();
      ctx.strokeStyle = "rgba(217,164,65,0.7)";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = def.color;
      this.rr(x - w / 2, y - 13, 9, 26, 4);
      ctx.fill();
      ctx.fillStyle = "#f2e4bc";
      ctx.fillText(text, x + 4, y + 0.5);
      ctx.fillStyle = n.conquered ? "#e8b84a" : n.relation > 30 ? "#8ac86a" : n.relation < -30 ? "#e06a4a" : "#e0c06a";
      ctx.fillRect(x + w / 2 - 7.2, y - 18.2, 10.4, 10.4);
      ctx.strokeStyle = "rgba(46,34,22,0.8)";
      ctx.lineWidth = 1.6;
      ctx.strokeRect(x + w / 2 - 7.2, y - 18.2, 10.4, 10.4);
      labelsDrawn += 1;
    }
    this.drawStats.labelsDrawn = labelsDrawn + 1; // + estandarte
  }


  // ------------------------------------------------- construção livre
  // Estradas e cercas desenhadas pelo jogador (e a prévia enquanto desenha).
  private drawDrawings(s: GameState, kind: "estrada" | "cerca" | "praca") {
    const ctx = this.ctx;
    const drawRoad = (pts: [number, number][], ghost: boolean) => {
      if (pts.length < 2) return;
      ctx.save();
      if (ghost) ctx.globalAlpha = 0.75;
      // terra batida só na terra: sobre a água quem aparece é a ponte
      for (const run of pathRuns(pts).runs) {
        if (run.water || run.points.length < 2) continue;
        // caminho de terra original em camadas: véus de poeira,
        // leito de areia clara e centro tracejado
        this.smoothPath(run.points, 19, "rgba(166,128,82,0.35)");
        this.smoothPath(run.points, 15.5, "rgba(196,158,104,0.55)");
        this.smoothPath(run.points, 13.5, "#dec493");
        this.smoothPath(run.points, 9.5, "#e9d4a2");
        this.smoothPath(run.points, 2.2, "rgba(140,100,54,0.55)", [0.1, 10.5]);
      }
      ctx.restore();
    };
    const drawFence = (pts: [number, number][], ghost: boolean) => {
      if (pts.length < 2) return;
      ctx.save();
      if (ghost) ctx.globalAlpha = 0.8;
      this.shadow(pts[0]![0], pts[0]![1] + 3, 6, 2.4, 0.2);
      ctx.lineCap = "butt";
      for (const run of pathRuns(pts).runs) {
        // cerca sobre a água aparece vermelha: ali não pode (é lugar de ponte)
        ctx.strokeStyle = run.water ? "rgba(200,84,58,0.95)" : "rgba(110,74,44,0.95)";
        ctx.lineWidth = 2.6;
        if (run.water) ctx.setLineDash([6, 5]);
        for (const off of [-2.6, 1.8]) {
          ctx.beginPath();
          run.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y + off) : ctx.lineTo(x, y + off)));
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      ctx.fillStyle = ORIG.timber;
      let acc = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [x1, y1] = pts[i]!, [x2, y2] = pts[i + 1]!;
        const seg = Math.hypot(x2 - x1, y2 - y1);
        for (let d = acc; d < seg; d += 17) {
          const t = seg === 0 ? 0 : d / seg;
          const px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t;
          ctx.fillRect(px - 2.2, py - 6.5, 4.4, 11);
          ctx.fillStyle = ORIG.timberDark;
          ctx.fillRect(px - 2.9, py - 8, 5.8, 2.8);
          ctx.fill();
          ctx.fillStyle = ORIG.timber;
          ctx.strokeStyle = ORIG.inkLine;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
        acc = (acc + seg) % 17;
      }
      // cantos/junções: poste grosso com chapéu e escora diagonal
      for (let i = 1; i + 1 < pts.length; i++) {
        const [px, py] = pts[i]!;
        ctx.fillStyle = "#6e4a2c";
        this.rr(px - 3.4, py - 11, 6.8, 16, 2.4);
        ctx.fill();
        ctx.strokeStyle = ORIG.inkLine;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.fillStyle = "#54391f";
        this.rr(px - 4.6, py - 13.4, 9.2, 3.6, 1.8);
        ctx.fill();
        ctx.strokeStyle = "rgba(84,57,31,0.9)";
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(px, py - 6);
        ctx.lineTo(px + 9, py + 5);
        ctx.stroke();
      }
      // PORTÕES da cerca (pastagem/pomar com portão de
      // madeira): a cada ~190 un. e nas pontas abertas, sprite de
      // portão duplo entreaberto sobre a cerca existente — visual,
      // sem mudar regra/pathfinding (o vão já é onde o povo passa)
      {
        let total = 0;
        const segs: { a: [number, number]; b: [number, number]; len: number; at: number }[] = [];
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i]!, b = pts[i + 1]!;
          const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          segs.push({ a, b, len, at: total });
          total += len;
        }
        const closed = pts.length > 2
          && Math.hypot(pts[0]![0] - pts[pts.length - 1]![0],
            pts[0]![1] - pts[pts.length - 1]![1]) < 26;
        const gateDists: number[] = [];
        if (total > 70) {
          for (let d = 95; d < total - 40; d += 190) gateDists.push(d);
          if (gateDists.length === 0) gateDists.push(total / 2);
        }
        const drawGate = (gx: number, gy: number, ang: number) => {
          ctx.save();
          ctx.translate(gx, gy);
          ctx.rotate(ang);
          this.shadow(0, 6, 17, 4, 0.26);
          // caminho de terra sob o vão
          ctx.fillStyle = "rgba(211,186,138,0.85)";
          ctx.fillRect(-15, 0, 30, 8);
          for (const side of [-1, 1]) {
            // poste alto com chapéu e dobradiça de ferro
            ctx.fillStyle = "#6e4a2c";
            this.rr(side * 13 - 3, -17, 6, 23, 2.4);
            ctx.fill();
            ctx.strokeStyle = ORIG.inkLine;
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.fillStyle = "#54391f";
            this.rr(side * 13 - 4.4, -20, 8.8, 4, 1.8);
            ctx.fill();
            // folha de tábuas com travessa em X, entreaberta p/ dentro
            const hingeX = side * 10;
            const leafW = 10.5;
            const skew = side * 3.2;
            ctx.fillStyle = "#9a7248";
            this.poly([[hingeX, -14], [hingeX - side * leafW, -14 + skew],
              [hingeX - side * leafW, 3 + skew], [hingeX, 3]]);
            ctx.fill();
            ctx.strokeStyle = ORIG.inkLine;
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.strokeStyle = "rgba(84,57,31,0.9)";
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(hingeX, -12.6);
            ctx.lineTo(hingeX - side * leafW, 1.6 + skew);
            ctx.moveTo(hingeX, 1.6);
            ctx.lineTo(hingeX - side * leafW, -12.6 + skew);
            ctx.stroke();
            ctx.fillStyle = "#3a2c1c";
            ctx.fillRect(hingeX - side * 1.6 - 1.7, -6.7, 3.4, 3.4);
          }
          // argola de ferro no encontro das folhas
          ctx.strokeStyle = "#3a2c1c";
          ctx.lineWidth = 1.7;
          ctx.beginPath();
          ctx.arc(0, -4.4, 2.8, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        };
        for (const d of gateDists) {
          const seg = segs.find((sg) => d >= sg.at && d <= sg.at + sg.len)
            ?? segs[segs.length - 1];
          if (!seg || seg.len < 1) continue;
          const t = (d - seg.at) / seg.len;
          drawGate(seg.a[0] + (seg.b[0] - seg.a[0]) * t,
            seg.a[1] + (seg.b[1] - seg.a[1]) * t,
            Math.atan2(seg.b[1] - seg.a[1], seg.b[0] - seg.a[0]));
        }
        if (!closed && total > 46) {
          // pontas abertas ganham poste de portão (entrada do cercado)
          const first = segs[0], last = segs[segs.length - 1];
          if (first) drawGate(first.a[0], first.a[1],
            Math.atan2(first.b[1] - first.a[1], first.b[0] - first.a[0]));
          if (last) drawGate(last.b[0], last.b[1],
            Math.atan2(last.b[1] - last.a[1], last.b[0] - last.a[0]));
        }
      }
      ctx.restore();
    };
    const drawPraca = (pts: [number, number][], ghost: boolean) => {
      if (pts.length < 2) return;
      const [a, b] = [pts[0]!, pts[pts.length - 1]!];
      const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
      const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
      ctx.save();
      if (ghost) ctx.globalAlpha = 0.75;
      const halo = ctx.createRadialGradient(x + w / 2, y + h / 2,
        Math.min(w, h) * 0.3, x + w / 2, y + h / 2, Math.max(w, h) * 0.72);
      halo.addColorStop(0, "rgba(196,173,130,0.4)");
      halo.addColorStop(1, "rgba(196,173,130,0)");
      ctx.fillStyle = halo;
      this.ell(x + w / 2, y + h / 2, w * 0.72, h * 0.78);
      ctx.fill();
      ctx.fillStyle = "#c4ad82"; // calçamento da praça
      this.rr(x, y, w, h, 10);
      ctx.fill();
      ctx.strokeStyle = "rgba(130,100,62,0.55)";
      ctx.lineWidth = 2.2;
      ctx.stroke();
      // pedras quadradas do calçamento (teto de performance mantido)
      ctx.fillStyle = "rgba(122,98,66,0.32)";
      const seedR = mulberry(Math.floor(x * 3 + y * 7));
      const stones = Math.min(110, Math.round((w * h) / 1600));
      for (let i = 0; i < stones; i++) {
        const sw = 7 + seedR() * 6;
        ctx.fillRect(x + 8 + seedR() * Math.max(1, w - 16 - sw),
          y + 8 + seedR() * Math.max(1, h - 16 - sw * 0.7), sw, sw * 0.7);
      }
      ctx.restore();
    };
    const view = this.viewBounds(50);
    for (const d of s.drawings ?? []) {
      if (d.kind !== kind) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const [px, py] of d.points) {
        minX = Math.min(minX, px); minY = Math.min(minY, py);
        maxX = Math.max(maxX, px); maxY = Math.max(maxY, py);
      }
      if (!boundsHit(view, minX, minY, maxX, maxY)) continue;
      if (kind === "estrada") drawRoad(d.points, false);
      else if (kind === "praca") drawPraca(d.points, false);
      else drawFence(d.points, false);
    }
    const pv = this.preview;
    if (pv && pv.kind === kind) {
      if (kind === "estrada") drawRoad(pv.points, true);
      else if (kind === "praca") drawPraca(pv.points, true);
      else drawFence(pv.points, true);
    }
    // prévia retangular: campo, desmatar, reflorestar
    if (kind === "cerca" && pv && (pv.kind === "campo" || pv.kind === "desmatar" || pv.kind === "reflorestar" || pv.kind.startsWith("zona-")) && pv.points.length >= 2) {
      const [a, b] = [pv.points[0]!, pv.points[pv.points.length - 1]!];
      const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
      const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
      const zoneKind = pv.kind.startsWith("zona-") ? pv.kind.slice(5) as ZoneKind : null;
      ctx.fillStyle = zoneKind ? `${ZONE_LABELS[zoneKind].color}55`
        : pv.kind === "campo" ? "rgba(122,90,54,0.35)"
        : pv.kind === "desmatar" ? "rgba(224,122,44,0.3)" : "rgba(110,170,80,0.35)";
      this.rr(x, y, w, h, 9);
      ctx.fill();
      ctx.strokeStyle = zoneKind ? ZONE_LABELS[zoneKind].color
        : pv.kind === "desmatar" ? "#c97a3a" : pv.kind === "reflorestar" ? "#8fbf5a" : "#e8b84a";
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 7]);
      ctx.lineDashOffset = -this.time * 36;
      this.rr(x, y, w, h, 9);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // com a grade ligada, cada vértice da prévia mostra o cruzamento de
    // snap onde ele encaixou (mesma conta do App: snapToBuildGrid)
    if (kind === "cerca" && pv && this.buildGrid && pv.points.length > 0) {
      ctx.fillStyle = "rgba(255,243,214,0.95)";
      ctx.strokeStyle = "rgba(122,90,54,0.9)";
      ctx.lineWidth = 1.6;
      for (const [px, py] of pv.points) {
        const snapped = snapToBuildGrid(px, py, capX(), capY());
        ctx.fillRect(snapped.x - 4, snapped.y - 4, 8, 8);
        ctx.strokeRect(snapped.x - 4, snapped.y - 4, 8, 8);
      }
    }
  }


  // ------------------------------------------------- camadas do mapa
  // Fertilidade (heat suave pré-renderizado), cobertura de poço/mercado/
  // templo (círculos com borda viva) e felicidade por bairro (halo por
  // casa). Os números são os mesmos do painel de clique.
  // Trilha desgastada: terra batida onde o povo pisa todo dia fora de
  // estrada. Mais escura/clara conforme o desgaste; some sem uso.
  private drawTrails(s: GameState) {
    const trails = s.trails ?? [];
    if (trails.length === 0) return;
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 60, vx1 = view.x - WORLD_OX + view.w + 60;
    const vy0 = view.y - WORLD_OY - 60, vy1 = view.y - WORLD_OY + view.h + 60;
    for (const t of trails) {
      if (t.x < vx0 || t.x > vx1 || t.y < vy0 || t.y > vy1) continue;
      const w = 15 + t.wear * 17;
      ctx.fillStyle = `rgba(176,141,90,${0.15 + t.wear * 0.3})`;
      ctx.beginPath();
      ctx.ellipse(t.x, t.y, w, w * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
      if (t.wear > 0.55) {
        ctx.fillStyle = `rgba(196,158,104,${(t.wear - 0.55) * 0.5})`;
        ctx.beginPath();
        ctx.ellipse(t.x, t.y, w * 0.55, w * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Zonas de trabalho pintadas: véu colorido + borda tracejada + nome.
  private drawZones(s: GameState) {
    const zones = s.zones ?? [];
    if (zones.length === 0) return;
    const ctx = this.ctx;
    const view = this.viewportWorld();
    for (const z of zones) {
      if (z.x + z.w < view.x - WORLD_OX || z.x > view.x - WORLD_OX + view.w
        || z.y + z.h < view.y - WORLD_OY || z.y > view.y - WORLD_OY + view.h) continue;
      const col = ZONE_LABELS[z.kind].color;
      ctx.fillStyle = `${col}30`;
      this.rr(z.x, z.y, z.w, z.h, 10);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.6;
      ctx.setLineDash([11, 8]);
      ctx.lineDashOffset = -this.time * 14;
      this.rr(z.x, z.y, z.w, z.h, 10);
      ctx.stroke();
      ctx.setLineDash([]);
      if (!this.hideLabels && this.scale >= 0.5) {
        const k = this.labelScale();
        ctx.font = `800 ${(11.5 * k).toFixed(1)}px Cinzel, Georgia, serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.lineWidth = 4 * k;
        ctx.strokeStyle = "rgba(250,240,212,0.9)";
        const label = ZONE_LABELS[z.kind].name;
        ctx.strokeText(label, z.x + 8, z.y + 6);
        ctx.fillStyle = ORIG.ink;
        ctx.fillText(label, z.x + 8, z.y + 6);
      }
    }
  }

  // Rocha/veio/mata/arbusto/sal/argila em blocos quadrados. Esgotado
  // vira entulho/toco apagado até regenerar; marcado ganha anel dourado.
  // Veios dos 15 minérios: cor/accent de ORE_DEFS, gramática por família
  // (carvão fosco, metal em faixas com brilho, gema em cristais
  // facetados) e raridade legível sem farol. Nó de caverna não
  // descoberta não desenha NADA (nem sombra/anel).
  private drawResourceNode(s: GameState, node: ResourceNode) {
    if (nodeHiddenByCave(s, node)) return;
    const ctx = this.ctx;
    const gone = nodeDepleted(s, node);
    const marked = (s.markedNodes ?? []).includes(node.id);
    const v = node.v;
    const detail = this.entityLod; // 1 = simples, 2 = completo (0 é marcador)
    this.shadow(node.x + 2, node.y + 9, 15, 5, 0.26);
    if (marked && !gone) {
      ctx.strokeStyle = "rgba(255,215,106,0.95)";
      ctx.lineWidth = 2.6;
      ctx.setLineDash([6, 5]);
      ctx.lineDashOffset = -this.time * 24;
      ctx.beginPath();
      ctx.ellipse(node.x, node.y + 5, 21, 11, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (gone) {
      // entulho: pedrinhas quadradas e toco apagado até regenerar
      ctx.fillStyle = node.kind === "mata" || node.kind === "arbusto" ? "#8a7a5a" : "#8a8274";
      for (const [ox, oy, w] of [[-11, 2, 9], [-2, 5, 11], [8, 1, 8], [1, -2, 7]] as [number, number, number][]) {
        ctx.fillRect(node.x + ox, node.y + oy, w, 5);
      }
      ctx.strokeStyle = "rgba(90,80,66,0.7)";
      ctx.lineWidth = 1.1;
      this.ell(node.x + 0.5, node.y - 1, 3.6, 2.2);
      ctx.stroke();
      return;
    }
    if (node.kind === "rocha" || node.kind.startsWith("veio-")) {
      const w = 26 + v * 10, h = 17 + v * 8;
      const ore = oreIdOf(node);
      const def = ore ? oreDef(ore) : undefined;
      const col = flatColor(safeHex(def?.color ?? RESOURCE_NODE_LABELS[node.kind]?.color, "#9a8f7c"));
      const accent = safeHex(def?.accent, mixColor(col, "#ffffff", 0.45));
      const rarity = ore ? oreRarityTier(ore) : 0;
      // brilho sutil de raro/lendário atrás da rocha (nunca farol)
      if (ore && rarity >= 2) {
        ctx.fillStyle = accent;
        ctx.globalAlpha = rarity >= 3 ? 0.16 : 0.1;
        this.ell(node.x, node.y - h * 0.42, w * 0.72, h * 0.66);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      // rocha em degraus de bloco; a cor real do minério entra
      // por cima, reconhecível
      inkRock(ctx, node.x, node.y + 6, w + 6, h + 12, "#9a8f7c",
        Math.floor(node.x * 3 + node.y * 7));
      inkRock(ctx, node.x - w * 0.16, node.y - h * 0.62, w * 0.58, h * 0.62,
        "#b8a888", Math.floor(node.y * 5 + node.x));
      if (!ore && node.kind === "rocha") {
        ctx.strokeStyle = "rgba(80,74,64,0.7)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(node.x - 4, node.y - h + 3);
        ctx.lineTo(node.x + 1, node.y - h * 0.45);
        ctx.lineTo(node.x - 3, node.y - 4);
        ctx.stroke();
        return;
      }
      const family = (ore ? ORE_VISUAL[ore]?.family : undefined) ?? "metal";
      const shift = (v - 0.5) * 4;
      if (family === "carvao") {
        // carvão: torrões pretos foscos, sem brilho metálico — só uma
        // aresta cinza fina no topo de cada torrão
        const lumps: [number, number, number][] = detail >= 2
          ? [[-0.3, -0.5, 7], [0.02, -0.72, 8.4], [0.3, -0.42, 6.4], [-0.08, -0.26, 5.6], [0.22, -0.82, 5]]
          : [[-0.24, -0.52, 7.6], [0.16, -0.66, 8.4], [0.05, -0.28, 6]];
        for (const [fx, fy, sz] of lumps) {
          const px = node.x + fx * w + shift, py = node.y + fy * h;
          ctx.fillStyle = col;
          this.poly([[px - sz / 2, py + sz * 0.34], [px - sz * 0.28, py - sz * 0.4],
            [px + sz * 0.3, py - sz * 0.5], [px + sz / 2, py + sz * 0.2], [px + sz * 0.14, py + sz * 0.46]]);
          ctx.fill();
          ctx.strokeStyle = ORIG.inkLine;
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.6;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(px - sz * 0.26, py - sz * 0.42);
          ctx.lineTo(px + sz * 0.28, py - sz * 0.46);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      } else if (family === "gema") {
        // gemas: cristais facetados saindo da rocha — face clara
        // (accent), face escura (cor sombreada) e ponta viva
        const shards: [number, number, number, number][] = detail >= 2
          ? [[-0.3, -0.34, 6.4, 13], [-0.06, -0.42, 8, 18], [0.2, -0.36, 6.8, 14.4], [0.36, -0.28, 4.8, 9.6]]
          : [[-0.2, -0.36, 7.2, 14], [0.14, -0.4, 8.4, 17]];
        for (const [fx, fy, sw, sh] of shards) {
          const px = node.x + fx * w + shift, py = node.y + fy * h;
          const tipY = py - sh, baseY = py + 3;
          ctx.fillStyle = mixColor(col, "#1e1408", 0.28); // faceta da sombra
          this.poly([[px, tipY], [px + sw / 2, baseY], [px, baseY]]);
          ctx.fill();
          ctx.fillStyle = col; // faceta principal
          this.poly([[px, tipY], [px, baseY], [px - sw / 2, baseY]]);
          ctx.fill();
          ctx.fillStyle = accent; // fio de luz na aresta
          this.poly([[px, tipY], [px + sw * 0.16, baseY - sh * 0.34], [px, baseY - sh * 0.3]]);
          ctx.fill();
          ctx.strokeStyle = "rgba(43,30,18,0.45)";
          ctx.lineWidth = 1;
          this.poly([[px, tipY], [px + sw / 2, baseY], [px - sw / 2, baseY]]);
          ctx.stroke();
        }
        if (detail >= 2 && rarity >= 2) this.oreSparkle(node.x + shift, node.y - h - 9, rarity);
      } else {
        // metais (e veio legado): faixas diagonais do minério cortando a
        // face da rocha, fio de accent por cima e pepitas nos cruzamentos
        const bands = detail >= 2 ? 3 : 2;
        ctx.lineCap = "butt";
        for (let i = 0; i < bands; i++) {
          const t = i / (bands - 1);
          const y0 = node.y - h * (0.82 - t * 0.52);
          const slope = (i % 2 ? -1 : 1) * h * 0.16;
          ctx.strokeStyle = "rgba(58,44,26,0.65)";
          ctx.lineWidth = 6.4 - i * 0.7;
          ctx.beginPath();
          ctx.moveTo(node.x - w * 0.4 + shift, y0 + slope);
          ctx.lineTo(node.x - w * 0.05 + shift, y0 - slope * 0.4);
          ctx.lineTo(node.x + w * 0.38 + shift, y0 - slope);
          ctx.stroke();
          ctx.strokeStyle = col;
          ctx.lineWidth = 4.6 - i * 0.7;
          ctx.beginPath();
          ctx.moveTo(node.x - w * 0.4 + shift, y0 + slope);
          ctx.lineTo(node.x - w * 0.05 + shift, y0 - slope * 0.4);
          ctx.lineTo(node.x + w * 0.38 + shift, y0 - slope);
          ctx.stroke();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.7;
          ctx.beginPath();
          ctx.moveTo(node.x - w * 0.4 + shift, y0 + slope - 1.8);
          ctx.lineTo(node.x - w * 0.05 + shift, y0 - slope * 0.4 - 1.8);
          ctx.lineTo(node.x + w * 0.38 + shift, y0 - slope - 1.8);
          ctx.stroke();
        }
        // pepitas quadradas com ponto de luz metálico
        const nuggets: [number, number][] = detail >= 2
          ? [[-0.3, -0.6], [0.06, -0.34], [0.3, -0.68], [-0.1, -0.84], [0.34, -0.2]]
          : [[-0.26, -0.58], [0.18, -0.4], [0.3, -0.76]];
        for (const [fx, fy] of nuggets) {
          const px = node.x + fx * w + shift, py = node.y + fy * h;
          boxRect(ctx, px - 3, py - 3, 6, 6, col, 2);
          ctx.fillStyle = accent;
          ctx.fillRect(px - 2.4, py - 2.2, 3.6, 2);
          if (detail >= 2) {
            ctx.fillStyle = "rgba(255,250,235,0.9)";
            ctx.fillRect(px - 2, py - 2.2, 1.8, 1.8);
          }
        }
        if (detail >= 2 && rarity >= 3) this.oreSparkle(node.x + w * 0.3 + shift, node.y - h - 6, rarity);
      }
      return;
    }
    switch (node.kind) {
      case "mata": {
        // moita densa de copas em cubos com galhos de lenha ao pé
        for (const [ox, oy, sz, col] of [
          [-10, -6, 17, "#527a48"], [4, -11, 19, "#5d9440"], [-3, -2, 16, "#6d9455"], [12, -1, 13, "#527a48"],
        ] as [number, number, number, string][]) {
          roundCanopy(ctx, node.x + ox, node.y + oy, sz * 0.58, col,
            mixColor(col, "#f2e8b8", 0.3), mixColor(col, "#2c4a2c", 0.34),
            Math.floor(node.x + ox * 3 + node.y));
        }
        ctx.strokeStyle = "#7a5636";
        ctx.lineWidth = 2.6;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(node.x - 12, node.y + 7); ctx.lineTo(node.x - 2, node.y + 4);
        ctx.moveTo(node.x + 3, node.y + 8); ctx.lineTo(node.x + 13, node.y + 5);
        ctx.stroke();
        break;
      }
      case "arbusto": {
        for (const [ox, oy, sz] of [[-8, -3, 14], [4, -6, 15], [-1, 0, 13]] as [number, number, number][]) {
          roundCanopy(ctx, node.x + ox, node.y + oy, sz * 0.58, "#6a994e",
            "#aec48c", "#527a48", Math.floor(node.x + ox + node.y * 3));
        }
        ctx.fillStyle = "#c85a6a";
        for (const [ox, oy] of [[-7, -8], [4, -11], [9, -5], [-1, -4]] as [number, number][]) {
          ctx.fillRect(node.x + ox - 2, node.y + oy - 2, 4, 4);
        }
        break;
      }
      case "sal": {
        boxRect(ctx, node.x - 19, node.y - 4, 38, 14, "#f4eedd", 3);
        ctx.fillStyle = "#fffaf0";
        for (const [ox, oy, w] of [[-12, -2, 10], [-2, -6, 12], [7, -2, 9]] as [number, number, number][]) {
          ctx.fillRect(node.x + ox, node.y + oy, w, 5);
        }
        ctx.strokeStyle = "rgba(190,175,145,0.85)";
        ctx.beginPath();
        ctx.moveTo(node.x - 14, node.y + 6);
        ctx.quadraticCurveTo(node.x, node.y + 8.4, node.x + 14, node.y + 6);
        ctx.stroke();
        break;
      }
      case "argila": {
        boxRect(ctx, node.x - 19, node.y - 4, 38, 14.4, "#a8744e", 3);
        ctx.fillStyle = "#bc865c";
        ctx.fillRect(node.x - 14, node.y - 4, 20, 7);
        ctx.strokeStyle = "rgba(110,70,40,0.7)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(node.x - 10, node.y + 4); ctx.lineTo(node.x - 2, node.y + 1); ctx.lineTo(node.x + 7, node.y + 5);
        ctx.stroke();
        break;
      }
      default:
        break;
    }
  }

  // Faísca de raridade: cruzeta de 4 pontas, pequena e parada no
  // assado (Pixi) — sinaliza "isto é raro" sem entregar o mapa.
  private oreSparkle(x: number, y: number, rarity: number) {
    const ctx = this.ctx;
    const r = rarity >= 3 ? 6.4 : 4.8;
    ctx.fillStyle = "rgba(255,248,220,0.92)";
    this.poly([[x, y - r], [x + r * 0.28, y - r * 0.28], [x + r, y], [x + r * 0.28, y + r * 0.28],
      [x, y + r], [x - r * 0.28, y + r * 0.28], [x - r, y], [x - r * 0.28, y - r * 0.28]]);
    ctx.fill();
  }

  // Marcador de LOD longe: quadrado na cor do recurso com o símbolo
  // curto (Fe/Cu/Au/✦/●...), anel de accent só nos raros. Uma textura
  // assada por kind no Pixi; no Canvas é o mesmo desenho direto.
  private drawNodeMarker(s: GameState, node: ResourceNode) {
    if (nodeHiddenByCave(s, node)) return;
    const ctx = this.ctx;
    const gone = nodeDepleted(s, node);
    const marked = (s.markedNodes ?? []).includes(node.id);
    const ore = oreIdOf(node);
    const def = ore ? oreDef(ore) : undefined;
    const col = safeHex(def?.color ?? RESOURCE_NODE_LABELS[node.kind]?.color, "#9a9284");
    const accent = safeHex(def?.accent, mixColor(col, "#ffffff", 0.45));
    const glyph = ore ? ORE_VISUAL[ore]?.glyph ?? "✦"
      : node.kind === "rocha" ? "◆" : node.kind === "mata" ? "♣"
      : node.kind === "arbusto" ? "❀" : node.kind === "sal" ? "○" : "▦";
    const r = ore ? 12.5 : 11;
    ctx.globalAlpha = gone ? 0.4 : 0.96;
    ctx.fillStyle = gone ? "#8a8274" : col;
    boxRect(ctx, node.x - r, node.y - r, r * 2, r * 2,
      gone ? "#8a8274" : col, 3);
    ctx.strokeStyle = marked ? "#d9a441"
      : ore && oreRarityTier(ore) >= 2 ? accent : ORIG.inkLine;
    ctx.lineWidth = marked ? 3 : 2;
    ctx.strokeRect(node.x - r, node.y - r, r * 2, r * 2);
    ctx.fillStyle = inkOn(gone ? "#8a8274" : col);
    ctx.font = `900 ${glyph.length > 1 ? 10.5 : 12}px Nunito, system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(glyph, node.x, node.y + 0.5);
    ctx.globalAlpha = 1;
  }

  // Boca de caverna descoberta: monte de rocha em degraus com boca
  // escura em arco, estalactites, cascalho e sombra funda. Só é
  // chamada para caverna em s.cavesFound (gate em collectEntities,
  // camada de recursos e seleção) — antes disso não existe no desenho.
  private drawCave(cave: CaveSite, marker: boolean) {
    const ctx = this.ctx;
    const v = Math.abs(Math.round(cave.x * 3 + cave.y)) % 3;
    if (marker) {
      // LOD longe: arco escuro sobre pedra, sem rótulo
      ctx.fillStyle = "#8f887c";
      this.poly([[cave.x - 14, cave.y + 8], [cave.x - 8, cave.y - 10], [cave.x + 8, cave.y - 10], [cave.x + 14, cave.y + 8]]);
      ctx.fill();
      ctx.fillStyle = "#171008";
      ctx.fillRect(cave.x - 7.4, cave.y - 3, 14.8, 11);
      ctx.fillRect(cave.x - 4.6, cave.y - 6.4, 9.2, 3.6);
      ctx.strokeStyle = "rgba(43,30,18,0.7)";
      ctx.lineWidth = 1.8;
      ctx.strokeRect(cave.x - 7.4, cave.y - 3, 14.8, 11);
      return;
    }
    this.shadow(cave.x + 4, cave.y + 14, 40, 10, 0.3);
    // monte de rocha em degraus e musgo quadrado no topo
    const rock = ["#9a8f7c", "#b3a58c", "#8a8274"][v] ?? "#9a8f7c";
    inkRock(ctx, cave.x, cave.y + 14, 88, 58, mixColor(rock, "#4a3a28", 0.1),
      Math.floor(cave.x * 3 + cave.y));
    inkRock(ctx, cave.x - 4, cave.y - 18, 52, 34, rock,
      Math.floor(cave.y * 7 + cave.x));
    ctx.fillStyle = "rgba(109,148,85,0.55)";
    ctx.fillRect(cave.x - 30, cave.y - 48, 24, 7);
    ctx.fillRect(cave.x + 11, cave.y - 33, 18, 6);
    const sr = mulberry(Math.floor(cave.x * 3 + cave.y * 7));
    ctx.fillStyle = "rgba(80,70,56,0.4)";
    for (let i = 0; i < 9; i++) {
      ctx.fillRect(cave.x - 38 + sr() * 72, cave.y - 44 + sr() * 42, 5, 3.4);
    }
    // boca: arco externo na sombra, fundo quase preto (profundidade)
    const mouth = (rx: number, top: number, base: number, color: string) => {
      // boca em degraus de bloco, sem arco redondo
      ctx.fillStyle = color;
      ctx.fillRect(cave.x - rx, top + rx * 0.55, rx * 2, base - top - rx * 0.55);
      ctx.fillRect(cave.x - rx * 0.78, top + rx * 0.22, rx * 1.56, rx * 0.4);
      ctx.fillRect(cave.x - rx * 0.5, top, rx, rx * 0.3);
    };
    mouth(19, cave.y - 34, cave.y + 13, "#3a2e20");
    mouth(15.5, cave.y - 30, cave.y + 13, "#120d08");
    // estalactites pendendo do teto da boca
    ctx.fillStyle = "#5d5244";
    for (const [ox, len] of [[-11, 8], [-4, 11], [3.4, 7], [10, 9.4]] as [number, number][]) {
      this.poly([[cave.x + ox - 2.6, cave.y - 29], [cave.x + ox + 2.6, cave.y - 29], [cave.x + ox, cave.y - 29 + len]]);
      ctx.fill();
    }
    // pedras caídas e terra mexida na entrada
    ctx.fillStyle = "rgba(120,100,74,0.5)";
    this.ell(cave.x, cave.y + 15, 26, 6);
    ctx.fill();
    for (const [ox, oy, w] of [[-26, 9, 10], [20, 10, 12], [30, 5, 8], [-34, 4, 8]] as [number, number, number][]) {
      inkRock(ctx, cave.x + ox + w / 2, cave.y + oy + 5.4, w, 6.4,
        "#9a8f7c", Math.floor(cave.x + ox));
    }
  }

  private drawLayer(s: GameState) {
    const ctx = this.ctx;
    if (this.layer === "fertilidade") {
      if (typeof document === "undefined") return;
      const key = `fertilidade|${WORLD.seedText}|${WORLD.sizeId}|${WORLD.start.x},${WORLD.start.y}`;
      if (this.fertilityKey !== key) {
        this.fertilityChunks.clear();
        this.fertilityKey = key;
      }
      // heat em chunks visíveis: cada pedaço nasce sob demanda em baixa
      // resolução e sai do cache quando a câmera vai para longe
      const SS = 0.5;
      const range = this.visibleChunkRange(24);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        for (let cx = range.cx0; cx <= range.cx1; cx++) {
          const bounds = chunkBounds(cx, cy);
          const id = `${cx},${cy}`;
          if (!this.fertilityChunks.has(id)) {
            this.fertilityChunks.request(id, Math.abs(cx) + Math.abs(cy), () => {
            const w = bounds.x1 - bounds.x0, h = bounds.y1 - bounds.y0;
            const c = document.createElement("canvas");
            c.width = Math.max(1, Math.round(w * SS));
            c.height = Math.max(1, Math.round(h * SS));
            const cctx = c.getContext("2d");
            if (!cctx) return null;
            const img = cctx.createImageData(c.width, c.height);
            const stops: [number, number, number][] = [
              [205, 62, 38], [238, 176, 52], [156, 205, 62], [42, 158, 62],
            ];
            for (let py = 0; py < c.height; py++) {
              for (let px = 0; px < c.width; px++) {
                const wx = bounds.x0 + px / SS, wy = bounds.y0 + py / SS;
                const idx = (py * c.width + px) * 4;
                if (isWaterAt(wx, wy)) { img.data[idx + 3] = 0; continue; }
                const f = fertilityAt(wx, wy);
                const pos = clamp((f - 0.2) / 0.8, 0, 0.999) * (stops.length - 1);
                const i = Math.floor(pos), frac = pos - i;
                const a = stops[i]!, b = stops[i + 1] ?? a;
                img.data[idx] = Math.round(a[0] + (b[0] - a[0]) * frac);
                img.data[idx + 1] = Math.round(a[1] + (b[1] - a[1]) * frac);
                img.data[idx + 2] = Math.round(a[2] + (b[2] - a[2]) * frac);
                img.data[idx + 3] = 190;
              }
            }
            cctx.putImageData(img, 0, 0);
            return c;
            });
          }
        }
      }
      this.fertilityChunks.pump(5);
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        for (let cx = range.cx0; cx <= range.cx1; cx++) {
          const bounds = chunkBounds(cx, cy);
          const canvas = this.fertilityChunks.get(`${cx},${cy}`);
          if (canvas) {
            ctx.drawImage(canvas, bounds.x0, bounds.y0, bounds.x1 - bounds.x0, bounds.y1 - bounds.y0);
          }
        }
      }
      ctx.restore();
      ctx.strokeStyle = "rgba(43,33,24,0.75)";
      ctx.lineWidth = 2;
      const view = this.viewportWorld();
      for (const f of s.fields) {
        if (f.x + f.w < view.x - WORLD_OX || f.x > view.x - WORLD_OX + view.w
          || f.y + f.h < view.y - WORLD_OY || f.y > view.y - WORLD_OY + view.h) continue;
        this.rr(f.x, f.y, f.w, f.h, 9);
        ctx.stroke();
      }
      return;
    }
    if (this.layer === "cobertura") {
      const COLORS: Record<string, { fill: string; edge: string }> = {
        poco: { fill: "rgba(56,150,190,0.34)", edge: "rgba(64,170,215,0.95)" },
        mercado: { fill: "rgba(230,170,50,0.30)", edge: "rgba(245,190,70,0.95)" },
        templo: { fill: "rgba(250,238,200,0.28)", edge: "rgba(255,244,214,0.95)" },
      };
      const sources = coverageSources(s);
      // véu leve sobre tudo: fora de cobertura fica visivelmente mais apagado
      ctx.fillStyle = "rgba(36,26,16,0.28)";
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
      for (const src of sources) {
        const col = COLORS[src.kind] ?? COLORS.poco!;
        const grad = ctx.createRadialGradient(src.x, src.y, src.r * 0.55, src.x, src.y, src.r);
        grad.addColorStop(0, col.fill);
        grad.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = grad;
        this.circ(src.x, src.y, src.r);
        ctx.fill();
        ctx.strokeStyle = col.edge;
        ctx.lineWidth = Math.max(2.4, 2.2 / Math.max(0.12, this.scale));
        ctx.setLineDash([9, 7]);
        ctx.lineDashOffset = -this.time * 18;
        this.circ(src.x, src.y, src.r);
        ctx.stroke();
        ctx.setLineDash([]);
        // nome da fonte no centro do círculo
        if (!this.hideLabels) {
          const k = this.labelScale();
          ctx.font = `700 ${(12 * k).toFixed(1)}px Alegreya, Georgia, serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 4 * k;
          ctx.strokeStyle = "rgba(36,26,16,0.85)";
          ctx.strokeText(src.name, src.x, src.y - 34 * k);
          ctx.fillStyle = "#ffe9b8";
          ctx.fillText(src.name, src.x, src.y - 34 * k);
        }
      }
      // casas fora de qualquer cobertura ganham marca de atenção
      for (const b of s.buildings) {
        if (b.type !== "casa" || b.built < 1) continue;
        const covered = sources.some((src) => Math.hypot(b.x - src.x, b.y - src.y) <= src.r);
        if (!covered) {
          ctx.fillStyle = "#e06a4a";
          this.circ(b.x + 26, b.y - 30 + Math.sin(this.time * 3.4 + b.x) * 2, 8);
          ctx.fill();
          ctx.fillStyle = "#fff6dc";
          ctx.font = "900 11px Alegreya, Georgia, serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("!", b.x + 26, b.y - 29 + Math.sin(this.time * 3.4 + b.x) * 2);
        }
      }
      return;
    }
    if (this.layer === "felicidade") {
      ctx.fillStyle = "rgba(36,26,16,0.16)";
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
      const homes = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
      for (const b of homes) {
        const fam = houseFamily(s, b);
        const h = fam.happiness / 100;
        const col = h >= 0.65 ? "110,190,90" : h >= 0.42 ? "232,184,74" : "224,106,74";
        const r = 86;
        const grad = ctx.createRadialGradient(b.x, b.y, 8, b.x, b.y, r);
        grad.addColorStop(0, `rgba(${col},0.42)`);
        grad.addColorStop(1, `rgba(${col},0)`);
        ctx.fillStyle = grad;
        this.circ(b.x, b.y, r);
        ctx.fill();
        ctx.strokeStyle = `rgba(${col},0.8)`;
        ctx.lineWidth = 2.2;
        this.circ(b.x, b.y, 30);
        ctx.stroke();
        if (!this.hideLabels) {
          const k = this.labelScale();
          ctx.font = `900 ${(13 * k).toFixed(1)}px Alegreya, Georgia, serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineWidth = 4 * k;
          ctx.strokeStyle = "rgba(36,26,16,0.85)";
          const label = `${fam.happiness}`;
          ctx.strokeText(label, b.x, b.y - 40 * k);
          ctx.fillStyle = "#ffe9b8";
          ctx.fillText(label, b.x, b.y - 40 * k);
        }
      }
      if (homes.length === 0 && !this.hideLabels) {
        const k = this.labelScale();
        ctx.font = `700 ${(15 * k).toFixed(1)}px Alegreya, Georgia, serif`;
        ctx.textAlign = "center";
        ctx.lineWidth = 5 * k;
        ctx.strokeStyle = "rgba(36,26,16,0.9)";
        ctx.strokeText("Nenhuma casa ainda: construa casas para ver a felicidade por bairro", capX(), capY() + 170);
        ctx.fillStyle = "#ffe9b8";
        ctx.fillText("Nenhuma casa ainda: construa casas para ver a felicidade por bairro", capX(), capY() + 170);
      }
      return;
    }
    if (this.layer === "floresta") {
      // saúde/densidade da mata: verde onde a floresta está de pé, âmbar
      // onde raleou, toco marcado e muda brilhando
      const health = clamp((s.forest ?? 80) / 100, 0, 1);
      ctx.fillStyle = "rgba(24,36,20,0.22)";
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
      const view = this.viewportWorld();
      const vx0 = view.x - WORLD_OX - 90, vx1 = view.x - WORLD_OX + view.w + 90;
      const vy0 = view.y - WORLD_OY - 90, vy1 = view.y - WORLD_OY + view.h + 90;
      const felled = new Set(s.felledTrees ?? []);
      for (const t of TREES) {
        if (!t.inForest || t.x < vx0 || t.x > vx1 || t.y < vy0 || t.y > vy1) continue;
        const standing = !felled.has(treeKey(t.x, t.y)) && t.v <= 0.3 + health * 0.7;
        ctx.fillStyle = standing ? "rgba(96,196,92,0.5)" : "rgba(224,150,64,0.55)";
        this.circ(t.x, t.y, standing ? 13 : 9);
        ctx.fill();
      }
      for (const sap of s.saplings ?? []) {
        if (sap.x < vx0 || sap.x > vx1 || sap.y < vy0 || sap.y > vy1) continue;
        ctx.fillStyle = "rgba(190,242,140,0.95)";
        this.circ(sap.x, sap.y, 5.5 + Math.sin(this.time * 3 + sap.x) * 1.2);
        ctx.fill();
      }
      if (!this.hideLabels) {
        const k = this.labelScale();
        ctx.font = `900 ${(14 * k).toFixed(1)}px Alegreya, Georgia, serif`;
        ctx.textAlign = "center";
        ctx.lineWidth = 4.5 * k;
        ctx.strokeStyle = "rgba(24,36,20,0.9)";
        const label = `Mata ${Math.round(s.forest ?? 80)}% · ${(s.saplings ?? []).length} mudas · ${(s.felledTrees ?? []).length} tocos`;
        ctx.strokeText(label, capX(), capY() - 150 * k);
        ctx.fillStyle = "#dff2c0";
        ctx.fillText(label, capX(), capY() - 150 * k);
      }
      return;
    }
    if (this.layer === "recursos") {
      // ícones só do explorado: prospecção sem revelar o mapa inteiro
      ctx.fillStyle = "rgba(28,24,18,0.34)";
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
      const view = this.viewportWorld();
      const vx0 = view.x - WORLD_OX - 80, vx1 = view.x - WORLD_OX + view.w + 80;
      const vy0 = view.y - WORLD_OY - 80, vy1 = view.y - WORLD_OY + view.h + 80;
      const GLYPH: Record<string, string> = {
        rocha: "◆", mata: "♣", arbusto: "❀", sal: "○", argila: "▦",
      };
      const k = Math.max(0.8, this.labelScale());
      const cavesFound = new Set<string>(s.cavesFound ?? []);
      for (const node of worldResourceNodes(s)) {
        if (node.x < vx0 || node.x > vx1 || node.y < vy0 || node.y > vy1) continue;
        if (nodeHiddenByCave(s, node, cavesFound)) continue; // nem na camada
        if (!exploredAt(s, node.x, node.y)) continue;
        const gone = nodeDepleted(s, node);
        const marked = (s.markedNodes ?? []).includes(node.id);
        const ore = oreIdOf(node);
        const def = ore ? oreDef(ore) : undefined;
        const col = safeHex(def?.color ?? RESOURCE_NODE_LABELS[node.kind]?.color, "#9a9284");
        const r = (node.kind.startsWith("veio-") ? 11 : 9.5) * k;
        ctx.globalAlpha = gone ? 0.35 : 0.95;
        ctx.fillStyle = col;
        ctx.fillRect(node.x - r, node.y - r, r * 2, r * 2);
        // raro/lendário ganha borda no accent (leitura rápida, sem farol)
        const rare = ore !== null && oreRarityTier(ore) >= 2;
        ctx.strokeStyle = marked ? "#ffd76a"
          : rare ? safeHex(def?.accent, "#fff6dc") : "rgba(30,22,14,0.85)";
        ctx.lineWidth = marked ? 3 : rare ? 2.6 : 1.8;
        ctx.strokeRect(node.x - r, node.y - r, r * 2, r * 2);
        ctx.fillStyle = inkOn(col);
        ctx.font = `900 ${(11 * k).toFixed(1)}px Nunito, system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(ore ? ORE_VISUAL[ore]?.glyph ?? "✦" : GLYPH[node.kind] ?? "◆", node.x, node.y + 0.5);
        ctx.globalAlpha = 1;
      }
      // cavernas descobertas: arco escuro na camada (antes: nada)
      for (const cave of this.cavesCached()) {
        if (!cavesFound.has(cave.id)) continue;
        if (cave.x < vx0 || cave.x > vx1 || cave.y < vy0 || cave.y > vy1) continue;
        const r = 12 * k;
        ctx.fillStyle = "#8f887c";
        ctx.fillRect(cave.x - r, cave.y - r, r * 2, r * 2);
        ctx.strokeStyle = "#ffd76a";
        ctx.lineWidth = 2.2;
        ctx.strokeRect(cave.x - r, cave.y - r, r * 2, r * 2);
        ctx.fillStyle = "#171008";
        ctx.beginPath();
        ctx.arc(cave.x, cave.y + r * 0.18, r * 0.52, Math.PI, Math.PI * 2);
        ctx.lineTo(cave.x + r * 0.52, cave.y + r * 0.72);
        ctx.lineTo(cave.x - r * 0.52, cave.y + r * 0.72);
        ctx.closePath();
        ctx.fill();
      }
      return;
    }
    if (this.layer === "logistica") {
      // raio de abastecimento + rede conectada: dourado é rede viva,
      // cinza é estrada solta, vermelho é obra fora da rede
      ctx.fillStyle = "rgba(32,24,14,0.3)";
      ctx.fillRect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H);
      const sources = supplySources(s);
      for (const src of sources) {
        const grad = ctx.createRadialGradient(src.x, src.y, src.r * 0.6, src.x, src.y, src.r);
        grad.addColorStop(0, "rgba(232,196,118,0.3)");
        grad.addColorStop(1, "rgba(232,196,118,0)");
        ctx.fillStyle = grad;
        this.circ(src.x, src.y, src.r);
        ctx.fill();
        ctx.strokeStyle = "rgba(245,214,140,0.95)";
        ctx.lineWidth = Math.max(2.4, 2.2 / Math.max(0.12, this.scale));
        ctx.setLineDash([10, 7]);
        ctx.lineDashOffset = -this.time * 18;
        this.circ(src.x, src.y, src.r);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!this.hideLabels) {
          const k = this.labelScale();
          ctx.font = `700 ${(12 * k).toFixed(1)}px Alegreya, Georgia, serif`;
          ctx.textAlign = "center";
          ctx.lineWidth = 4 * k;
          ctx.strokeStyle = "rgba(36,26,16,0.85)";
          ctx.strokeText(src.name, src.x, src.y - src.r - 10 * k);
          ctx.fillStyle = "#ffe9b8";
          ctx.fillText(src.name, src.x, src.y - src.r - 10 * k);
        }
      }
      const connected = connectedRoadIds(s);
      for (const d of s.drawings ?? []) {
        if (d.kind !== "estrada") continue;
        ctx.strokeStyle = connected.has(d.id) ? "rgba(255,214,110,0.95)" : "rgba(168,168,168,0.75)";
        ctx.lineWidth = connected.has(d.id) ? 7 : 5;
        ctx.lineCap = "round";
        ctx.beginPath();
        d.points.forEach(([x, y], i) => { if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
        ctx.stroke();
      }
      for (const b of s.buildings) {
        if (b.built < 1) continue;
        const fed = sources.some((src) => Math.hypot(b.x - src.x, b.y - src.y) <= src.r)
          || (connected.size > 0 && distToRoads(s, b.x, b.y, connected) <= 78);
        if (!fed) {
          ctx.fillStyle = "#e06a4a";
          this.circ(b.x + 26, b.y - 30 + Math.sin(this.time * 3.4 + b.x) * 2, 8);
          ctx.fill();
          ctx.fillStyle = "#fff6dc";
          ctx.font = "900 11px Alegreya, Georgia, serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("!", b.x + 26, b.y - 29 + Math.sin(this.time * 3.4 + b.x) * 2);
        }
      }
      return;
    }
  }

  // ------------------------------------------------- território pintado
  // A fronteira do reino no mapa: cresce com a etapa, aldeias e regiões
  // reivindicadas. Região disputada por vizinho ganha marca vermelha.
  private drawTerritory(s: GameState) {
    const ctx = this.ctx;
    // território de verdade no mapa principal: cada chunk reivindicado
    // (inclusive fora do continente inicial) ganha véu da cor do reino
    // e fronteira forte só no lado que divide com outro dono/ninguém.
    // Minimapa/mapa grande só refletem isto.
    if (s.geo) {
      const view = this.viewBounds(330);
      for (const cell of territoryPaint(s.geo, PLAYER_KINGDOM, view)) {
        ctx.fillStyle = cell.color;
        ctx.globalAlpha = cell.isPlayer ? 0.13 : 0.16;
        ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = cell.color;
        ctx.lineWidth = cell.isPlayer ? 3.2 : 2.6;
        ctx.setLineDash([11, 7]);
        ctx.lineDashOffset = -this.time * 14;
        ctx.beginPath();
        if (cell.border.n) { ctx.moveTo(cell.x, cell.y); ctx.lineTo(cell.x + cell.w, cell.y); }
        if (cell.border.s) { ctx.moveTo(cell.x, cell.y + cell.h); ctx.lineTo(cell.x + cell.w, cell.y + cell.h); }
        if (cell.border.w) { ctx.moveTo(cell.x, cell.y); ctx.lineTo(cell.x, cell.y + cell.h); }
        if (cell.border.e) { ctx.moveTo(cell.x + cell.w, cell.y); ctx.lineTo(cell.x + cell.w, cell.y + cell.h); }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    const radius = 190 + (s.tier ?? 0) * 95 + s.villages.length * 40;
    const paint = (x: number, y: number, r: number, fill: string, stroke: string) => {
      ctx.save();
      ctx.beginPath();
      const steps = 26;
      for (let i = 0; i <= steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const wob = 1 + Math.sin(ang * 3 + x * 0.01) * 0.07 + Math.cos(ang * 5 + y * 0.013) * 0.05;
        const px = x + Math.cos(ang) * r * wob;
        const py = y + Math.sin(ang) * r * 0.88 * wob;
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([11, 8]);
      ctx.lineDashOffset = -this.time * 7;
      ctx.stroke();
      ctx.restore();
    };
    paint(capX(), capY(), radius, "rgba(195,154,58,0.10)", "rgba(154,116,44,0.6)");
    for (const regionId of s.villages) {
      const def = REGIONS.find((r) => r.id === regionId);
      if (def) paint(def.x, def.y, 118, "rgba(195,154,58,0.12)", "rgba(154,116,44,0.65)");
    }
    for (const [regionId, owner] of Object.entries(s.regionClaims ?? {})) {
      if (s.villages.includes(regionId)) continue;
      const def = REGIONS.find((r) => r.id === regionId);
      if (!def) continue;
      if (owner === "coroa") {
        paint(def.x, def.y, 96, "rgba(127,163,92,0.14)", "rgba(92,127,76,0.7)");
      } else {
        paint(def.x, def.y, 96, "rgba(176,80,63,0.11)", "rgba(160,66,50,0.65)");
      }
      // marco da fronteira: estaca com bandeirinha
      ctx.strokeStyle = "#5d3d1e";
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(def.x, def.y + 12); ctx.lineTo(def.x, def.y - 20); ctx.stroke();
      ctx.fillStyle = owner === "coroa" ? "#d9a441" : "#b03a2a";
      this.poly([[def.x, def.y - 20], [def.x + 17, def.y - 14], [def.x, def.y - 8]]);
      ctx.fill();
    }
  }

  // ------------------------------------------------- pontes de madeira
  // O trecho da estrada sobre rio/lago vira mini ponte: tabuleiro de
  // tábuas atravessadas, vigas laterais, corrimão com postes, pilares
  // pareados na água e cabeceiras de pedra com lamparina. Tudo é
  // amostrado por comprimento de arco ao longo do eixo da estrada —
  // tábua, pilar e poste espaçam igual em ponte horizontal, vertical,
  // diagonal ou curva, sem flutuar, cortar a margem ou sair do eixo
  // (o desenho antigo suavizava o tabuleiro por um caminho e as tábuas
  // por outro, e a lamparina nascia sempre à direita, até em ponte
  // vertical, onde caía no meio do tabuleiro).
  private drawBridges(s: GameState) {
    const ctx = this.ctx;
    const night = clamp((this.dayProgress - 0.82) / 0.08, 0, 1) * clamp((1.03 - this.dayProgress) / 0.06, 0, 1);
    const view = this.viewBounds(90);
    type Sample = { x: number; y: number; tx: number; ty: number; nx: number; ny: number; d: number };
    // amostras uniformes ao longo da polilinha, com tangente/normal locais
    const resample = (pts: [number, number][], step: number): Sample[] => {
      const out: Sample[] = [];
      let walked = 0;
      let nextAt = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i]!, b = pts[i + 1]!;
        const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (seg < 0.001) continue;
        const tx = (b[0] - a[0]) / seg, ty = (b[1] - a[1]) / seg;
        while (nextAt <= walked + seg) {
          const f = (nextAt - walked) / seg;
          out.push({
            x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f,
            tx, ty, nx: -ty, ny: tx, d: nextAt,
          });
          nextAt += step;
        }
        walked += seg;
      }
      return out;
    };
    const strokePts = (pts: [number, number][], width: number, color: string) => {
      if (pts.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pts[0]![0], pts[0]![1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i]![0], pts[i]![1]);
      ctx.stroke();
    };
    const drawDeck = (pts: [number, number][], ghost: boolean) => {
      for (const run of pathRuns(pts).runs) {
        if (!run.water || run.sea || run.length < 10 || run.points.length < 2) continue;
        const rp = run.points;
        // fora da tela, nem calcula: ponte longe não custa quadro
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const [x, y] of rp) {
          minX = Math.min(minX, x); minY = Math.min(minY, y);
          maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
        if (!boundsHit(view, minX, minY, maxX, maxY)) continue;
        // o tabuleiro avança um pouco sobre as margens e abraça a estrada
        const dirAt = (a: [number, number], b: [number, number]) => {
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as [number, number];
        };
        const [sdx, sdy] = dirAt(rp[1]!, rp[0]!);
        const [edx, edy] = dirAt(rp[rp.length - 2]!, rp[rp.length - 1]!);
        const deck: [number, number][] = [
          [rp[0]![0] + sdx * 10, rp[0]![1] + sdy * 10],
          ...rp,
          [rp[rp.length - 1]![0] + edx * 10, rp[rp.length - 1]![1] + edy * 10],
        ];
        ctx.save();
        if (ghost) ctx.globalAlpha = 0.82;
        // sombra do tabuleiro sobre a água, na direção do sol/lua
        ctx.save();
        ctx.translate(this.sunDx * 7 * this.shadowK, 5 + this.sunDy * 4 * this.shadowK);
        strokePts(deck, 16, "rgba(24,52,64,0.34)");
        ctx.restore();
        // pilares pareados + travessa sob o tabuleiro, a cada ~28
        for (const sm of resample(rp, 28)) {
          if (sm.d < 8 || sm.d > run.length - 8) continue;
          const lx = sm.x + sm.nx * 7.6, ly = sm.y + sm.ny * 7.6;
          const rx2 = sm.x - sm.nx * 7.6, ry2 = sm.y - sm.ny * 7.6;
          ctx.strokeStyle = "rgba(70,46,24,0.85)";
          ctx.lineWidth = 4.4;
          ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(lx, ly + 2); ctx.lineTo(rx2, ry2 + 2); ctx.stroke();
          for (const [qx, qy] of [[lx, ly], [rx2, ry2]] as [number, number][]) {
            ctx.strokeStyle = "rgba(255,255,255,0.45)";
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.ellipse(qx, qy + 4.6, 6.4 + Math.sin(this.time * 2.4 + qx * 0.1 + qy * 0.07) * 1.1, 2.5, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.fillStyle = "#4e3418";
            this.circ(qx, qy + 2.6, 3.5);
            ctx.fill();
            ctx.fillStyle = "#7a5230";
            this.circ(qx - 0.8, qy + 1.6, 2.1);
            ctx.fill();
          }
        }
        // Travessia longa vira ponte de pedra com arcos de tinta;
        // curta continua de madeira (tábuas atravessadas no eixo).
        const stoneBridge = run.length > 96;
        if (stoneBridge) {
          for (const sm of resample(rp, 34)) {
            if (sm.d < 14 || sm.d > run.length - 14) continue;
            ctx.strokeStyle = "rgba(74,60,44,0.75)";
            ctx.lineWidth = 2.4;
            ctx.beginPath();
            ctx.ellipse(sm.x, sm.y + 7.5, 13, 6.4, Math.atan2(sm.ty, sm.tx), 0, Math.PI);
            ctx.stroke();
            ctx.fillStyle = "#9a8f7c";
            this.ell(sm.x, sm.y + 6.4, 4.6, 5.4);
            ctx.fill();
            ctx.strokeStyle = ORIG.inkLine;
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
        }
        strokePts(deck, 16.5, stoneBridge ? "#7d7260" : "#6e4a26");
        strokePts(deck, 14, stoneBridge ? "#9a8f7c" : "#7d5a36");
        resample(deck, 7.4).forEach((sm, i) => {
          ctx.save();
          ctx.translate(sm.x, sm.y);
          ctx.rotate(Math.atan2(sm.ty, sm.tx));
          ctx.fillStyle = stoneBridge
            ? (i % 2 === 0 ? "#b8a888" : "#aeb8be")
            : (i % 2 === 0 ? "#c98a4a" : "#b87a3e");
          ctx.fillRect(-3.1, -6.9, 6.2, 13.8);
          ctx.fillStyle = "rgba(70,46,24,0.55)";
          ctx.fillRect(2.4, -6.9, 0.9, 13.8);
          ctx.restore();
        });
        // vigas laterais sobre as pontas das tábuas
        for (const side of [-7.9, 7.9]) {
          const edge = resample(deck, 9).map((sm) =>
            [sm.x + sm.nx * side, sm.y + sm.ny * side] as [number, number]);
          strokePts(edge, 2.7, "#5d3d1e");
        }
        // corrimão: travessa levantada + postes ligando a borda a ela,
        // em qualquer orientação (nada de deslocar sempre para cima)
        for (const side of [-8.4, 8.4]) {
          const samples = resample(deck, 8.5);
          const rail = samples.map((sm) =>
            [sm.x + sm.nx * side, sm.y + sm.ny * side - 4.2] as [number, number]);
          for (const sm of resample(deck, 17)) {
            const bx = sm.x + sm.nx * side, by = sm.y + sm.ny * side;
            ctx.strokeStyle = "#4e3418";
            ctx.lineWidth = 3;
            ctx.lineCap = "round";
            ctx.beginPath(); ctx.moveTo(bx, by + 1); ctx.lineTo(bx, by - 4.6); ctx.stroke();
            ctx.fillStyle = "#8a6238";
            this.circ(bx, by - 5, 1.9);
            ctx.fill();
          }
          strokePts(rail, 2.5, "#7a5230");
          strokePts(rail.map(([x, y]) => [x, y - 0.7] as [number, number]), 1.1, "rgba(255,240,200,0.35)");
        }
        // cabeceiras de pedra orientadas com a estrada + lamparina ao
        // lado do tabuleiro (perpendicular), nunca no meio dele
        const ends: { p: [number, number]; tx: number; ty: number }[] = [
          { p: rp[0]!, tx: -sdx, ty: -sdy },
          { p: rp[rp.length - 1]!, tx: edx, ty: edy },
        ];
        for (const end of ends) {
          const ang = Math.atan2(end.ty, end.tx);
          ctx.save();
          ctx.translate(end.p[0], end.p[1] + 1.5);
          ctx.rotate(ang);
          ctx.fillStyle = "#9a8f7c";
          ctx.fillRect(-7, -10.5, 14, 21);
          ctx.fillStyle = "#c2b498";
          ctx.fillRect(-7, -10.5, 14, 4);
          ctx.fillStyle = "rgba(70,60,46,0.5)";
          ctx.fillRect(-7, -1.2, 14, 2);
          ctx.fillRect(-1, -10.5, 2, 21);
          ctx.strokeStyle = INK_SOFT;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(-7, -10.5, 14, 21);
          ctx.restore();
          const nx = -end.ty, ny = end.tx;
          const lampX = end.p[0] + nx * 12.5, lampY = end.p[1] + ny * 12.5;
          ctx.strokeStyle = "#4c3826";
          ctx.lineWidth = 2.6;
          ctx.lineCap = "round";
          ctx.beginPath(); ctx.moveTo(lampX, lampY + 3); ctx.lineTo(lampX, lampY - 12); ctx.stroke();
          ctx.fillStyle = "#3a2c1c";
          ctx.fillRect(lampX - 3.4, lampY - 19, 6.8, 7.6);
          const glow = 0.35 + night * 0.65;
          ctx.fillStyle = `rgba(255,201,92,${0.4 + glow * 0.55})`;
          ctx.fillRect(lampX - 2.2, lampY - 17.8, 4.4, 5.2);
          if (night > 0.05) {
            ctx.fillStyle = `rgba(255,190,90,${night * 0.16})`;
            this.circ(lampX, lampY - 15, 15);
            ctx.fill();
          }
        }
        ctx.restore();
      }
    };
    for (const d of s.drawings ?? []) {
      if (d.kind === "estrada") drawDeck(d.points, false);
    }
    const pv = this.preview;
    if (pv && pv.kind === "estrada") drawDeck(pv.points, true);
  }

  // ------------------------------------------------- caravanas nas estradas
  private caravanVis = new Map<string, number>();
  private drawCaravans(s: GameState) {
    const ctx = this.ctx;
    for (const c of s.caravans ?? []) {
      const road = (s.drawings ?? []).find((d) => d.id === c.drawingId);
      if (!road) continue;
      // suaviza o avanço diário: a carroça desliza em vez de pular
      const prev = this.caravanVis.get(c.id) ?? c.progress;
      const vis = prev + (c.progress - prev) * 0.045;
      this.caravanVis.set(c.id, vis);
      const pos = this.pathPoint(road.points, clamp(vis, 0, 1));
      const bob = isWaterAt(pos.x, pos.y) ? Math.sin(this.time * 11) * 1.1 - 1.5 : 0;
      ctx.save();
      ctx.translate(pos.x, pos.y + bob);
      // alinhada com a estrada: cavalos e escolta ficam sobre o tabuleiro
      // da ponte mesmo quando ela cruza o rio na vertical
      ctx.rotate(pos.ang);
      this.creatureShadow(0, 10, 30, 5.5, 0.28);
      // dois cavalos de tração (pelagens distintas, mesmo desenhista)
      for (const [hx, hseed] of [[16, 34], [34, 18]] as const) {
        this.drawAnimal("cavalos", hx, -3.5, 1, false, hseed, {
          pose: animalPose(this.time * 3.2, hseed, 0, "cavalos"),
          scale: 0.92, shadow: false, marker: false,
        });
        // arreio: peitoral e barrigueira de couro
        ctx.strokeStyle = "rgba(84,57,31,0.8)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(hx + 3, -8.6, 5.4, 6.4, 0.2, -0.7, 1.9);
        ctx.stroke();
      }
      // varais e rédeas até o cocheiro
      capsule(ctx, 8, 0, -8, 1, 2.6, "#6e5233", false);
      ctx.strokeStyle = "rgba(93,66,42,0.85)";
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(46, -12.6);
      ctx.quadraticCurveTo(20, -17.6, -4.6, -15.4);
      ctx.moveTo(28, -12.2);
      ctx.quadraticCurveTo(10, -16.4, -4.6, -14.4);
      ctx.stroke();
      // carroça coberta: tábuas, capota de lona costurada e carga
      washBlob(ctx, [
        [-34, -8.6], [-7, -8.6], [-8.4, 4.2], [-20.5, 5.6], [-32.6, 4.2],
      ], "#a87e52", 3, 1.6);
      ctx.strokeStyle = "rgba(84,57,31,0.5)";
      ctx.lineWidth = 1.2;
      for (const fx of [-27.5, -20.5, -13.5]) {
        ctx.beginPath();
        ctx.moveTo(fx, -8.2);
        ctx.lineTo(fx - 0.7, 4.6);
        ctx.stroke();
      }
      const coverCol = c.robbed ? "#c9b48c" : "#ecdcb4";
      washBlob(ctx, [
        [-34.4, -8.2], [-31, -19.6], [-20.5, -24.6], [-10, -19.6],
        [-6.6, -8.2], [-14, -10.4], [-20.5, -9.2], [-27, -10.4],
      ], coverCol, 5, 1.6);
      ctx.strokeStyle = "rgba(140,110,70,0.55)";
      ctx.lineWidth = 1.2;
      for (const fx of [-27, -20.5, -14]) {
        ctx.beginPath();
        ctx.moveTo(fx, -9.6);
        ctx.quadraticCurveTo(fx + (fx + 20.5) * 0.24, -17.4,
          -20.5 + (fx + 20.5) * 0.72, -22.8);
        ctx.stroke();
      }
      if (c.robbed) { // remendo e saco rasgado da caravana roubada
        washBlob(ctx, [[-25, -16.4], [-19.4, -17.4], [-19.8, -12.4], [-24.6, -11.8]],
          "#b49a72", 6, 1.1);
      } else {
        washBlob(ctx, [[-31.4, -8.8], [-29.4, -14.6], [-25.6, -14.8], [-24.4, -8.8]],
          "#c9a86a", 7, 1.2);
      }
      // cocheiro sentado na frente, chapéu largo e mãos nas rédeas
      const driverBob = Math.sin(this.time * 6.4) * 0.7;
      washBlob(ctx, [
        [-8.6, -9.6 + driverBob], [-2.6, -10.2 + driverBob],
        [-1.8, -17.6 + driverBob], [-5.4, -19.4 + driverBob],
        [-8.8, -16.8 + driverBob],
      ], "#8a5a6e", 8, 1.4);
      washEllipse(ctx, -5.2, -21.6 + driverBob, 3.7, 3.9, "#e8b88a", 0, 9, 1.2);
      washEllipse(ctx, -5, -24.4 + driverBob, 6.4, 1.9, "#8a6540", 0.04, 10, 1.2);
      ctx.fillStyle = "#7a5636";
      ctx.beginPath();
      ctx.ellipse(-5.2, -24.2 + driverBob, 3.7, 3, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      capsule(ctx, -3.4, -15.4 + driverBob, -4.4, -14.8, 3.4, "#e8b88a", false);
      // bandeirinha da coroa ondulando
      capsule(ctx, -20.5, -23.6, -20.5, -33.4, 2.2, "#4c3826", false);
      const wave = Math.sin(this.time * 5.2) * 2.2;
      ctx.fillStyle = c.escort ? "#7ab84a" : "#d9a441";
      this.poly([[-20.5, -33.4], [-6.4, -30.4 + wave], [-20.5, -26.8]]);
      ctx.fill();
      inkOutline(ctx, 1.1, 0.4);
      // rodas com raios girando pelo avanço (não pelo relógio solto)
      for (const wx of [-27, -13]) {
        ctx.fillStyle = "#7a5a38";
        this.circ(wx, 7, 5.4);
        ctx.fill();
        inkOutline(ctx, 1.6, 0.6);
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        const spin = vis * 46 + wx;
        for (let k = 0; k < 3; k++) {
          const ang = spin + k * Math.PI / 3;
          ctx.beginPath();
          ctx.moveTo(wx - Math.cos(ang) * 4.4, 7 - Math.sin(ang) * 4.4);
          ctx.lineTo(wx + Math.cos(ang) * 4.4, 7 + Math.sin(ang) * 4.4);
          ctx.stroke();
        }
        ctx.fillStyle = "#c9a86a";
        this.circ(wx, 7, 1.8);
        ctx.fill();
      }
      // escolta a cavalo atrás: manta, cavaleiro de elmo e espada
      if (c.escort) {
        for (const [ex, eseed] of [[-52, 13], [-68, 31]] as const) {
          this.drawAnimal("cavalos", ex, -3, 1, false, eseed, {
            pose: animalPose(this.time * 3.4, eseed, 0, "cavalos"),
            scale: 0.9, shadow: false, marker: false,
          });
          const riderBob = Math.abs(Math.sin(this.time * 6.8 + eseed)) * 1.1;
          washBlob(ctx, [
            [ex - 6.8, -10.4 - riderBob], [ex + 6.8, -10.4 - riderBob],
            [ex + 5.6, -5.8 - riderBob], [ex, -4.8 - riderBob],
            [ex - 5.6, -5.8 - riderBob],
          ], "#a83232", eseed, 1.3);
          capsule(ctx, ex + 0.6, -8.6 - riderBob, ex + 3.6, -1.4, 3, "#6b543a");
          washEllipse(ctx, ex + 4.4, -0.8, 3, 1.6, "#4a3826", 0, eseed, 1);
          washBlob(ctx, [
            [ex - 3.6, -10 - riderBob], [ex + 4, -10.4 - riderBob],
            [ex + 3.4, -19 - riderBob], [ex - 0.4, -20.6 - riderBob],
            [ex - 3.8, -18.4 - riderBob],
          ], "#a83232", eseed + 2, 1.4);
          washEllipse(ctx, ex + 0.4, -23 - riderBob, 3.8, 4, "#e8b88a", 0, eseed, 1.2);
          ctx.fillStyle = "#b8bcc2";
          ctx.beginPath();
          ctx.ellipse(ex + 0.4, -24.6 - riderBob, 4.2, 3.6, 0, Math.PI, Math.PI * 2);
          ctx.quadraticCurveTo(ex + 0.4, -22.6 - riderBob, ex - 3.8, -24.6 - riderBob);
          ctx.closePath();
          ctx.fill();
          inkOutline(ctx, 1.1, 0.45);
          const swordSway = Math.sin(this.time * 3.4 + eseed) * 1.6;
          capsule(ctx, ex + 3.6, -16.4 - riderBob,
            ex + 11.8, -24.6 - riderBob + swordSway, 2.1, "#d8dce4", false);
        }
      }
      ctx.restore();
    }
  }

  // ------------------------------------------------- desastres no mapa
  private drawDisaster(s: GameState) {
    const d = s.disaster;
    if (!d) return;
    const ctx = this.ctx;
    const t = this.time;
    if (d.kind === "incendio") {
      for (let i = 0; i < 4; i++) {
        const flick = Math.sin(t * 10 + i * 1.7) * 3.5;
        ctx.fillStyle = ["rgba(192,57,43,0.8)", "rgba(224,106,44,0.88)", "rgba(240,160,60,0.92)", "rgba(255,217,122,0.95)"][i]!;
        this.ell(d.x + Math.sin(i * 2.4) * 7, d.y - 16 - i * 11 + flick * 0.4, 19 - i * 4, 26 - i * 5);
        ctx.fill();
      }
      ctx.fillStyle = "rgba(70,60,55,0.4)";
      for (let i = 0; i < 6; i++) {
        const k = (t * 0.22 + i * 0.17) % 1;
        this.circ(d.x + Math.sin(i * 5 + t) * 12 * k + k * 22, d.y - 52 - k * 66, 6 + k * 13);
        ctx.fill();
      }
      ctx.fillStyle = "rgba(255,190,90,0.95)";
      for (let i = 0; i < 12; i++) {
        const k = (t * 0.5 + i * 0.11) % 1;
        this.circ(d.x + Math.sin(i * 9 + t * 3) * 18 * k, d.y - 24 - k * 58, 1.7);
        ctx.fill();
      }
    } else if (d.kind === "doenca") {
      const houses = s.buildings.filter((b) => b.type === "casa" && b.built >= 1).slice(0, 9);
      for (const [i, b] of houses.entries()) {
        const bobY = Math.sin(t * 2 + i * 1.3) * 2;
        ctx.fillStyle = "rgba(110,170,90,0.9)";
        const x = b.x + 16, y = b.y - 34 + bobY;
        this.rr(x - 2.2, y - 7, 4.4, 14, 1.6); ctx.fill();
        this.rr(x - 7, y - 2.2, 14, 4.4, 1.6); ctx.fill();
      }
      ctx.fillStyle = "rgba(140,190,120,0.13)";
      this.ell(capX(), capY(), 150 + Math.sin(t * 1.4) * 8, 128);
      ctx.fill();
    } else {
      ctx.fillStyle = "rgba(74,147,173,0.42)";
      this.ell(d.x, d.y + 8, 96 + Math.sin(t * 1.8) * 7, 52);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.65)";
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const rr2 = ((t * 16 + i * 22) % 84) + 10;
        ctx.globalAlpha = Math.max(0, 0.7 - rr2 / 110);
        ctx.beginPath();
        ctx.ellipse(d.x, d.y + 8, rr2, rr2 * 0.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  // ------------------------------------------------------------ vida
  // O que se mexe sem ser ordem do jogador: nuvens, pássaros, borboletas,
  // cervos, cachorros, carroças nas estradas, vaga-lumes e lamparinas.
  private pathPoint(path: [number, number][], t: number): { x: number; y: number; dir: number; ang: number } {
    const lens: number[] = [];
    let total = 0;
    for (let i = 0; i + 1 < path.length; i++) {
      const l = Math.hypot(path[i + 1]![0] - path[i]![0], path[i + 1]![1] - path[i]![1]);
      lens.push(l); total += l;
    }
    let d = ((t % 1) + 1) % 1 * total;
    for (let i = 0; i < lens.length; i++) {
      const l = lens[i]!;
      if (d <= l || i === lens.length - 1) {
        const a = path[i]!, b = path[i + 1]!;
        const k = l === 0 ? 0 : clamp(d / l, 0, 1);
        return {
          x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k,
          dir: b[0] >= a[0] ? 1 : -1, ang: Math.atan2(b[1] - a[1], b[0] - a[0]),
        };
      }
      d -= l;
    }
    const last = path[path.length - 1]!;
    return { x: last[0], y: last[1], dir: 1, ang: 0 };
  }

  // Ruínas e lugares antigos em blocos: só aparecem onde a névoa já
  // abriu; explorado fica mais apagado (o tesouro já saiu de lá).
  private drawPois(s: GameState) {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    for (const poi of WORLD.pois ?? []) {
      const wx = poi.x + WORLD_OX, wy = poi.y + WORLD_OY;
      if (wx < view.x - 90 || wx > view.x + view.w + 90 || wy < view.y - 90 || wy > view.y + view.h + 90) continue;
      if (!exploredAt(s, poi.x, poi.y)) continue;
      const claimed = (s.poisClaimed ?? []).includes(poi.id);
      ctx.save();
      ctx.translate(poi.x, poi.y);
      if (claimed) ctx.globalAlpha = 0.62;
      this.shadow(0, 16, 34, 9, 0.3);
      const stone = "#9a8f7c", stoneDark = "#7d7060", stoneLight = "#c2b498";
      const block = (x: number, y: number, w: number, h: number, c: string) => {
        // pedra de ruína em bloco: topo claro, lado sombreado
        ctx.fillStyle = c;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = "rgba(255,250,238,0.3)";
        ctx.fillRect(x + 1.4, y + 1.4, w * 0.38, h - 2.8);
        ctx.fillStyle = "rgba(74,60,44,0.26)";
        ctx.fillRect(x + w * 0.76, y + 1.4, w * 0.24 - 1.4, h - 2.8);
        ctx.strokeStyle = "rgba(74,60,44,0.4)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let yy = y + 8; yy < y + h - 3; yy += 8) {
          ctx.moveTo(x + 1.4, yy);
          ctx.lineTo(x + w - 1.4, yy);
        }
        ctx.stroke();
        ctx.strokeStyle = ORIG.inkLine;
        ctx.lineWidth = 1.4;
        ctx.strokeRect(x, y, w, h);
      };
      switch (poi.kind) {
        case "ruina":
          block(-30, -8, 12, 24, stone); block(-14, -22, 11, 38, stoneLight);
          block(2, -14, 11, 30, stone); block(17, -4, 12, 20, stoneDark);
          block(-16, -28, 34, 7, stoneDark);
          ctx.fillStyle = "rgba(109,148,85,0.8)";
          ctx.fillRect(-15.5, -25.6, 14, 5);
          ctx.fillRect(15.6, -7.6, 14.8, 5);
          break;
        case "mina":
          block(-26, -26, 52, 42, "#6e6252");
          ctx.fillStyle = "#241a10"; ctx.fillRect(-11, -12, 22, 28);
          block(-30, -32, 60, 8, "#8a6a45");
          block(-30, -32, 7, 48, "#75572f"); block(23, -32, 7, 48, "#75572f");
          ctx.fillStyle = "#c9a86a"; ctx.fillRect(-3, -20, 6, 6);
          break;
        case "bosque":
          for (const [ox, oy, r] of [[-22, 2, 17], [0, -12, 22], [22, 2, 17]] as [number, number, number][]) {
            ctx.strokeStyle = ORIG.timber;
            ctx.lineWidth = 4.4;
            ctx.lineCap = "butt";
            ctx.beginPath();
            ctx.moveTo(ox, oy + r + 8);
            ctx.lineTo(ox, oy + r * 0.3);
            ctx.stroke();
            roundCanopy(ctx, ox, oy - r * 0.28, r, "#5d9440",
              "#93b06a", "#4a7a5e", Math.floor(ox * 7 + oy));
          }
          break;
        case "torre":
          block(-13, -58, 26, 74, stone);
          block(-17, -66, 34, 10, stoneDark);
          roofSlope(ctx, 0, -88, -64, 7, 20, ORIG.terracotta, "terracota");
          ctx.fillStyle = "#ffd97a"; ctx.fillRect(-4, -48, 8, 11);
          ctx.fillStyle = "#3a2a1c"; ctx.fillRect(-5, -8, 10, 24);
          break;
        case "fonte":
          ctx.fillStyle = ORIG.turquoise;
          this.ell(0, 9, 27, 8.6); ctx.fill();
          ctx.strokeStyle = "rgba(46,95,107,0.6)";
          ctx.lineWidth = 1.4; ctx.stroke();
          ctx.fillStyle = "rgba(220,245,240,0.75)";
          this.ell(-6, 6.4, 15, 3.2); ctx.fill();
          block(-30, -2, 60, 6, stoneLight);
          block(-8, -24, 16, 22, stone);
          ctx.fillStyle = ORIG.turquoiseDeep; ctx.fillRect(-3, -20, 6, 18);
          break;
        case "tumulo":
          block(-24, -4, 48, 20, "#7a7264");
          block(-17, -16, 34, 13, stone);
          block(-9, -27, 18, 12, stoneLight);
          ctx.fillStyle = "#e8c476"; ctx.fillRect(-3, -34, 6, 8);
          break;
        case "farol":
          block(-11, -52, 22, 68, "#f0e2c2");
          ctx.fillStyle = "#b83a32"; ctx.fillRect(-11, -40, 22, 12); ctx.fillRect(-11, -16, 22, 12);
          block(-14, -60, 28, 9, stoneDark);
          ctx.fillStyle = claimed ? "#8a7a52" : "#ffd97a"; ctx.fillRect(-6, -70, 12, 11);
          ctx.fillStyle = "#3a2a1c"; ctx.fillRect(-4, -2, 8, 18);
          break;
        case "circulo":
          for (let i = 0; i < 7; i++) {
            const ang = (i / 7) * Math.PI * 2;
            const ox = Math.cos(ang) * 28, oy = Math.sin(ang) * 15;
            block(ox - 5, oy - 22 - (i % 3) * 4, 10, 24 + (i % 3) * 4, i % 2 ? stone : stoneLight);
          }
          ctx.fillStyle = "#e8c476"; ctx.fillRect(-3, -6, 6, 6);
          break;
      }
      if (!claimed && this.scale >= 0.34) {
        // brilho de "vem ver" enquanto o lugar guarda segredo
        const pulse = 0.5 + Math.sin(this.time * 2.6 + poi.x) * 0.5;
        ctx.strokeStyle = `rgba(255,217,122,${(0.3 + pulse * 0.42).toFixed(3)})`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.ellipse(0, 16, 40 + pulse * 5, 12 + pulse * 2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  // Coleta da estação e pontos de pesca: o convite brilhante para tocar.
  private drawValeLife(s: GameState) {
    const ctx = this.ctx;
    const view = this.viewportWorld();
    const inView = (x: number, y: number, pad = 60) =>
      x + WORLD_OX > view.x - pad && x + WORLD_OX < view.x + view.w + pad &&
      y + WORLD_OY > view.y - pad && y + WORLD_OY < view.y + view.h + pad;
    // pontos de pesca: argolas respirando e sombra de peixe circulando
    for (const spot of FISHING_SPOTS) {
      if (!inView(spot.x, spot.y, 90)) continue;
      for (let i = 0; i < 3; i++) {
        const rr = ((this.time * 13 + i * 9) % 27) + 4;
        ctx.strokeStyle = `rgba(255,255,255,${Math.max(0, 0.62 - rr / 44).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(spot.x, spot.y, rr, rr * 0.5, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      const fa = this.time * 0.9 + spot.x;
      const fx = spot.x + Math.cos(fa) * 13, fy = spot.y + Math.sin(fa) * 6.4;
      ctx.save();
      ctx.translate(fx, fy);
      ctx.rotate(Math.atan2(Math.cos(fa) * 6.4, -Math.sin(fa) * 13));
      ctx.fillStyle = "rgba(38,84,102,0.55)";
      this.ell(0, 0, 7.6, 3.2);
      ctx.fill();
      this.poly([[-7, 0], [-12, -4.2], [-12, 4.2]]);
      ctx.fill();
      ctx.restore();
      if (Math.sin(this.time * 2.4 + spot.x) > 0.72) {
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        this.circ(spot.x + 9, spot.y - 5 - Math.sin(this.time * 5) * 1.6, 2.1);
        ctx.fill();
        this.circ(spot.x + 13.4, spot.y - 8.4, 1.4);
        ctx.fill();
      }
    }
    // coleta: brilho pulsante, anel macio e o tesourinho desenhado
    for (const f of s.forage ?? []) {
      if (!inView(f.x, f.y, 70)) continue;
      const bob = Math.sin(this.time * 2.6 + f.x * 0.11 + f.y * 0.07) * 1.7;
      const pulse = 0.5 + Math.sin(this.time * 3.2 + f.x) * 0.5;
      ctx.strokeStyle = `rgba(255,217,122,${(0.34 + pulse * 0.4).toFixed(3)})`;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(f.x, f.y + 6, 15 + pulse * 3.4, 6.4 + pulse * 1.4, 0, 0, Math.PI * 2);
      ctx.stroke();
      this.shadow(f.x, f.y + 7, 10, 3.4, 0.26);
      ctx.save();
      ctx.translate(f.x, f.y + bob);
      switch (f.kind) {
        case "cogumelos":
          ctx.fillStyle = "#f2ead8"; this.rr(-3.4, -2, 6.8, 9, 3); ctx.fill();
          boxRect(ctx, -10.4, -8.4, 20.8, 7.6, "#c94f3d", 2);
          boxRect(ctx, -6.4, -11.4, 12.8, 3.4, "#c94f3d", 2);
          ctx.fillStyle = "#fff3d6";
          ctx.fillRect(-6.2, -8.2, 3.6, 3.6);
          ctx.fillRect(2.2, -9.6, 3, 3);
          ctx.fillRect(-0.6, -5.4, 2.6, 2.6);
          break;
        case "frutas":
          boxRect(ctx, -13, -5, 13, 13, "#3f7a34", 2);
          boxRect(ctx, 0, -5, 13, 13, "#3f7a34", 2);
          boxRect(ctx, -8, -12.4, 16, 14, "#35702c", 2);
          ctx.fillStyle = "#c85a6a";
          for (const [ox, oy] of [[-6, -2], [0, -8], [6, -3], [-2.6, 3], [4.4, 3.6]] as [number, number][]) {
            ctx.fillRect(ox - 2.7, oy - 2.7, 5.4, 5.4);
          }
          break;
        case "ervas":
          ctx.strokeStyle = "#4c9436"; ctx.lineWidth = 2.6; ctx.lineCap = "butt";
          for (const lean of [-6, -2, 2, 6]) {
            ctx.beginPath();
            ctx.moveTo(lean * 0.5, 7);
            ctx.quadraticCurveTo(lean, -2, lean * 1.5, -10 - Math.abs(lean));
            ctx.stroke();
          }
          ctx.fillStyle = "#8fbf5a";
          for (const [ox, oy] of [[-7, -8], [0, -13], [7, -9]] as [number, number][]) {
            ctx.fillRect(ox - 3.6, oy - 2.2, 7.2, 4.4);
          }
          break;
        case "conchas":
          ctx.fillStyle = "#f2c8a8";
          ctx.beginPath(); ctx.arc(0, 4, 9.6, Math.PI, 0); ctx.closePath(); ctx.fill();
          ctx.strokeStyle = "rgba(180,110,80,0.7)"; ctx.lineWidth = 1.6;
          for (const ang of [-0.9, -0.45, 0, 0.45, 0.9]) {
            ctx.beginPath();
            ctx.moveTo(0, 4);
            ctx.lineTo(Math.sin(ang) * 9.2, 4 - Math.cos(ang) * 9.2);
            ctx.stroke();
          }
          ctx.fillStyle = "#fff6e8";
          this.circ(7.4, 4.6, 2.6); ctx.fill();
          break;
        case "castanhas":
          for (const [ox, oy, rot] of [[-5, 2, -0.5], [4.6, 0, 0.55], [0, -5.4, 0.1]] as [number, number, number][]) {
            ctx.save(); ctx.translate(ox, oy); ctx.rotate(rot);
            boxRect(ctx, -4.6, -4.2, 9.2, 11.4, "#a86a34", 2);
            ctx.fillStyle = "#6e4a26"; ctx.fillRect(-5, -6.2, 10, 5.4);
            ctx.restore();
          }
          break;
        case "flores":
          ctx.strokeStyle = "#4c9436"; ctx.lineWidth = 2.2; ctx.lineCap = "butt";
          for (const ox of [-6, 0, 6]) {
            ctx.beginPath(); ctx.moveTo(ox * 0.6, 7); ctx.lineTo(ox, -4); ctx.stroke();
          }
          for (const [ox, oy, col] of [[-6, -7, "#f2a8c8"], [0, -11, "#f6efdc"], [6, -7, "#c9a8e8"]] as [number, number, string][]) {
            ctx.fillStyle = col;
            for (const [px, py] of [[-3.4, 0], [3.4, 0], [0, -3.4], [0, 3.4]] as [number, number][]) {
              ctx.fillRect(ox + px - 2.4, oy + py - 2.4, 4.8, 4.8);
            }
            ctx.fillStyle = "#e8c85a";
            ctx.fillRect(ox - 2.1, oy - 2.1, 4.2, 4.2);
          }
          break;
        case "mel-silvestre":
          boxRect(ctx, -8.6, -12.4, 17.2, 20.8, "#e0a83a", 3);
          ctx.strokeStyle = "rgba(150,96,30,0.65)"; ctx.lineWidth = 1.7;
          for (const oy of [-8, -3.4, 1.4, 5.8]) {
            ctx.beginPath(); ctx.moveTo(-7.6, oy); ctx.quadraticCurveTo(0, oy + 2.6, 7.6, oy); ctx.stroke();
          }
          ctx.fillStyle = "#8a5f2c"; this.rr(-4.4, -14.6, 8.8, 4, 2); ctx.fill();
          ctx.fillStyle = "#e8b84a";
          ctx.fillRect(1.4, 5.4, 4.2, 6.8);
          break;
        case "cristais":
          for (const [ox, hh, col] of [[-6, 13, "#9ad8e8"], [0, 19, "#c9a8e8"], [6.4, 11, "#a8e8c8"]] as [number, number, string][]) {
            ctx.fillStyle = col;
            this.poly([[ox - 4.2, 7], [ox, 7 - hh], [ox + 4.2, 7]]);
            ctx.fill();
            ctx.fillStyle = "rgba(255,255,255,0.55)";
            this.poly([[ox - 1.4, 7], [ox, 7 - hh], [ox + 1.8, 7]]);
            ctx.fill();
          }
          break;
      }
      ctx.restore();
      // faísca girando sobre a coleta
      const sa = this.time * 2.2 + f.x;
      const sx = f.x + Math.cos(sa) * 13, sy = f.y - 12 + Math.sin(sa * 1.7) * 3.4;
      ctx.fillStyle = `rgba(255,226,140,${(0.55 + pulse * 0.45).toFixed(3)})`;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(sa);
      this.poly([[0, -5], [1.5, -1.5], [5, 0], [1.5, 1.5], [0, 5], [-1.5, 1.5], [-5, 0], [-1.5, -1.5]]);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFloaters(_dt: number) {
    if (this.entityLod === 0) return; // sem rótulo/texto flutuante no longe
    const ctx = this.ctx;
    const view = this.viewRect(80);
    for (const f of this.floaters) {
      if (!pointInView(f.x, f.y, view)) continue;
      const alpha = clamp(f.life / 0.7, 0, 1);
      const k = this.labelScale();
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(k, k);
      ctx.font = "800 15px Nunito, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 4.4;
      ctx.strokeStyle = "rgba(58,38,20,0.85)";
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  private drawLife(s: GameState) {
    const ctx = this.ctx;
    const t = this.time;
    // culling rigoroso também na vida ambiente: fora da viewport+anel
    // não desenha (nuvem/cervo/cachorro/borboleta/pássaro/vaga-lume)
    const view = this.viewRect(160);
    const inView = (x: number, y: number, pad = 0) => pointInView(x, y, view, pad);
    const lod = this.entityLod;
    // sombras de nuvem deslizando sobre o reino
    for (let i = 0; i < 5; i++) {
      const cx = ((t * (7 + i * 1.6) + i * 379) % (WORLD_W + 560)) - 280 - WORLD_OX;
      const cy = 90 + i * 168 + Math.sin(t * 0.07 + i * 2.1) * 34;
      const rx = 150 + i * 26;
      if (!inView(cx, cy, rx)) continue;
      for (const [ox, oy, k] of [[0, 0, 1], [-rx * 0.45, 12, 0.62], [rx * 0.48, 9, 0.7]] as [number, number, number][]) {
        ctx.fillStyle = "rgba(46,58,40,0.10)";
        this.ell(cx + ox, cy + oy, rx * k, rx * 0.34 * k);
        ctx.fill();
      }
    }
    // carroças só andam nas estradas que o jogador desenhou
    const playerRoads = (s.drawings ?? []).filter((d) => d.kind === "estrada" && d.length > 160);
    const cartLoads = ["#c9a86a", "#a85b3a", "#7a9a3f"];
    const cartRoutes = playerRoads.slice(0, 3).map((d, i) => ({
      road: d.points, speed: 0.016 - i * 0.003, phase: i * 0.37, load: cartLoads[i] ?? "#c9a86a",
    }));
    for (const cr of cartRoutes) {
      const cycle = (t * cr.speed + cr.phase) % 2;
      const going = cycle < 1;
      const pos = this.pathPoint(cr.road, going ? cycle : 2 - cycle);
      if (!inView(pos.x, pos.y, 60)) continue;
      ctx.save();
      const onBridge = isWaterAt(pos.x, pos.y);
      ctx.translate(pos.x, pos.y + (onBridge ? Math.sin(t * 11 + cr.phase * 30) * 1.1 - 1.5 : 0));
      // virada de manobra nas pontas da estrada: o rumo gira suave
      // nos últimos 6% do ciclo em vez de espelhar de repente
      const turn = smoothStep01((cycle - 0.94) / 0.06)
        - smoothStep01((cycle - 1.94) / 0.06);
      ctx.rotate(pos.ang + turn * Math.PI);
      this.creatureShadow(0, 9, 24, 5, 0.26);
      // cavalo de tração: mesmo desenhista do rebanho, em trote
      this.drawAnimal("cavalos", 22, -3, 1, false, 22, {
        pose: animalPose(t * 3.2, 22, 0, "cavalos"),
        scale: 0.95, shadow: false, marker: false,
      });
      // rédea do focinho até o cocheiro
      ctx.strokeStyle = "#5d422a";
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(37, -9); ctx.lineTo(-2, -12); ctx.stroke();
      // varais e carroça de tábuas com sacos e barril
      capsule(ctx, 12, 0, -6, 1, 2.6, "#6e5233", false);
      washBlob(ctx, [
        [-26.4, -9.4], [-4.4, -9.4], [-5.6, 3.4], [-15.4, 4.6], [-25.2, 3.4],
      ], "#a87e52", 4, 1.5);
      ctx.strokeStyle = "rgba(84,57,31,0.5)";
      ctx.lineWidth = 1.2;
      for (const fx of [-20.4, -15.4, -10.4]) {
        ctx.beginPath(); ctx.moveTo(fx, -9); ctx.lineTo(fx - 0.6, 3.8); ctx.stroke();
      }
      washBlob(ctx, [[-24.6, -9.6], [-22.4, -15.8], [-17.6, -16.2], [-16.2, -9.6], [-20.4, -8.6]],
        cr.load, 6, 1.3);
      washBlob(ctx, [[-15.8, -9.6], [-13.8, -14.8], [-9.6, -15], [-8.6, -9.6], [-12.2, -8.8]],
        mixColor(cr.load, "#f0e2c2", 0.35), 7, 1.3);
      washEllipse(ctx, -6.4, -11.4, 3.4, 4.4, "#8a6540", 0, 8, 1.3);
      ctx.strokeStyle = "rgba(74,52,33,0.65)";
      ctx.lineWidth = 1.4;
      for (const fy of [-14.2, -8.8]) {
        ctx.beginPath();
        ctx.moveTo(-9.6, fy);
        ctx.quadraticCurveTo(-6.4, fy + 1.1, -3.2, fy);
        ctx.stroke();
      }
      // rodas com raios girando pelo avanço do ciclo
      for (const wx of [-20, -9]) {
        ctx.fillStyle = "#7a5a38";
        this.circ(wx, 6, 5.6);
        ctx.fill();
        inkOutline(ctx, 1.6, 0.6);
        ctx.strokeStyle = "#54391f";
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        const spin = cycle * 34 + wx;
        for (let k = 0; k < 3; k++) {
          const ang = spin + k * Math.PI / 3;
          ctx.beginPath();
          ctx.moveTo(wx - Math.cos(ang) * 4.6, 6 - Math.sin(ang) * 4.6);
          ctx.lineTo(wx + Math.cos(ang) * 4.6, 6 + Math.sin(ang) * 4.6);
          ctx.stroke();
        }
        ctx.fillStyle = "#c9a86a";
        this.circ(wx, 6, 1.8);
        ctx.fill();
      }
      // cocheiro sentado, balançando com o trote
      const driverBob = Math.sin(t * 6.4 + cr.phase * 20) * 0.7;
      washBlob(ctx, [
        [-7.2, -8.6 + driverBob], [-0.6, -9.2 + driverBob],
        [0.2, -16.4 + driverBob], [-3.4, -18.2 + driverBob],
        [-7.4, -15.6 + driverBob],
      ], "#7a5a72", 9, 1.4);
      washEllipse(ctx, -3.4, -20.4 + driverBob, 3.6, 3.8, "#e8b88a", 0, 10, 1.2);
      washEllipse(ctx, -3.2, -23.2 + driverBob, 6.2, 1.9, "#e0c06a", 0.04, 11, 1.2);
      ctx.fillStyle = "#d9b458";
      ctx.beginPath();
      ctx.ellipse(-3.4, -23 + driverBob, 3.6, 2.9, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      capsule(ctx, -1.4, -14.4 + driverBob, -2.2, -12.2, 3.2, "#e8b88a", false);
      ctx.restore();
    }
    // cervos pastando na beira da floresta + cachorros rondando as
    // casas da capital: mesmo desenhista do rebanho (ambientAnimal-
    // Placements é a fonte única de posição; o Pixi assa daí também)
    for (const a of this.ambientAnimalPlacements()) {
      this.drawAnimal(a.kind, a.x, a.y, a.dir, a.graze, a.seed, {
        pose: animalPose(t, a.seed, a.grazeK, a.kind),
        scale: animalYoungScale(a.seed),
      });
    }
    // borboletas sobre flores e campos (primavera/verão, de dia; somem no longe)
    if (lod > 0 && s.season <= 1 && !this.isNight()) {
      for (let i = 0; i < 12; i++) {
        const bx = 180 + ((i * 173) % 980) + Math.sin(t * 0.7 + i * 2.6) * 26;
        const by = 300 + ((i * 131) % 470) + Math.cos(t * 0.9 + i * 1.9) * 18;
        if (!inView(bx, by, 20)) continue;
        const flap = Math.abs(Math.sin(t * 11 + i * 2)) * 0.8 + 0.25;
        ctx.fillStyle = ["#e8a8bf", "#e8b84a", "#a8c8e8", "#f6efdc"][i % 4]!;
        this.ell(bx - 3 * flap, by, 3.4 * flap, 2.4, -0.5);
        ctx.fill();
        this.ell(bx + 3 * flap, by, 3.4 * flap, 2.4, 0.5);
        ctx.fill();
        ctx.fillStyle = "#4a3826";
        this.ell(bx, by, 1, 2.6);
        ctx.fill();
      }
    }
    // bandos de pássaros cruzando o céu (com sombra no chão)
    for (let flock = 0; flock < 2; flock++) {
      const speed = flock === 0 ? 26 : 19;
      const fx = ((t * speed + flock * 820) % (WORLD_W + 420)) - 210 - WORLD_OX;
      const fy = (flock === 0 ? 150 : 620) + Math.sin(t * 0.3 + flock * 3) * 42;
      for (let i = 0; i < 7; i++) {
        const row = Math.ceil(i / 2), side = i === 0 ? 0 : i % 2 ? 1 : -1;
        const bx = fx - row * 17, by = fy + side * row * 11 + Math.sin(t * 2 + i) * 2;
        if (!inView(bx, by, 60)) continue;
        const flap = Math.sin(t * 9 + i * 1.4) * 3.6;
        ctx.strokeStyle = "rgba(60,50,40,0.28)";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(bx + 26 - 6, by + 44 + flap * 0.4);
        ctx.quadraticCurveTo(bx + 26, by + 40, bx + 26 + 6, by + 44 + flap * 0.4);
        ctx.stroke();
        ctx.strokeStyle = "rgba(44,38,34,0.85)";
        ctx.lineWidth = 2.1;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(bx - 6.4, by + flap);
        ctx.quadraticCurveTo(bx - 2, by - 2.4, bx, by);
        ctx.quadraticCurveTo(bx + 2, by - 2.4, bx + 6.4, by + flap);
        ctx.stroke();
      }
    }
    // lamparinas ao redor da Casa Central (só quando ela já é prefeitura)
    // e vaga-lumes ao cair da noite
    if (this.isNight() || this.hour() > 17.8) {
      const glowK = this.isNight() ? 1 : 0.55;
      const lampCount = (s.tier ?? 0) >= 2 ? 4 + (s.tier ?? 0) * 2 : 0;
      const lampR = [64, 72, 82, 94, 106, 118][s.tier ?? 0] ?? 82;
      for (let i = 0; i < lampCount; i++) {
        const ang = (i / Math.max(1, lampCount)) * Math.PI * 2 + 0.4;
        const x = capX() + Math.cos(ang) * lampR, y = capY() + 8 + Math.sin(ang) * lampR * 0.9;
        if (!inView(x, y, 50)) continue;
        const flick = 0.85 + Math.sin(t * 7 + i * 2.3) * 0.15;
        const g = ctx.createRadialGradient(x, y - 13, 2, x, y - 13, 34 * flick);
        g.addColorStop(0, `rgba(255,205,110,${0.5 * glowK})`);
        g.addColorStop(1, "rgba(255,205,110,0)");
        ctx.fillStyle = g;
        this.circ(x, y - 13, 34 * flick);
        ctx.fill();
        ctx.strokeStyle = "#4a3826";
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(x, y + 4); ctx.lineTo(x, y - 12); ctx.stroke();
        ctx.fillStyle = "#ffd98a";
        this.rr(x - 3, y - 17, 6, 7.4, 2);
        ctx.fill();
      }
      for (let i = 0; lod > 0 && i < 26; i++) {
        const x = capX() - 330 + ((i * 211) % 660) + Math.sin(t * 0.8 + i * 2.7) * 20;
        const y = capY() - 250 + ((i * 157) % 520) + Math.cos(t * 0.6 + i * 1.8) * 14;
        if (!inView(x, y, 20)) continue;
        const pulse = Math.max(0, Math.sin(t * 2.2 + i * 2.9));
        if (pulse < 0.25) continue;
        ctx.fillStyle = `rgba(240,230,140,${(pulse * 0.9).toFixed(3)})`;
        this.circ(x, y, 1.9);
        ctx.fill();
      }
    }
  }

  // ------------------------------------------------ ponte PixiJS
  // Métodos públicos consumidos por pixi-renderer.ts. Nada aqui muda
  // regra de jogo: é a mesma cena, exposta em pedaços assáveis.

  paletteFor(s: GameState): Palette {
    return SEASON_PALETTES[s.season] ?? SEASON_PALETTES[0]!;
  }
  timeNow(): number { return this.time; }
  darknessNow(): number { return this.darkness; }
  sunVector(): { dx: number; dy: number; k: number } {
    return { dx: this.sunDx, dy: this.sunDy, k: this.shadowK };
  }
  particlePool(): ParticlePool { return this.particles; }
  floatersList(): { x: number; y: number; text: string; color: string; life: number }[] {
    return this.floaters;
  }
  seasonOverlay(s: GameState): string { return this.paletteFor(s).overlay; }
  notePerfSection(name: string, ms: number) { this.noteSection(name, ms); }
  // Prévia fantasma da obra (assada pelo Pixi como sprite).
  drawBuildingGhost(s: GameState, type: string, x: number, y: number) {
    // pegada quadrada tracejada + terra mexida sob o fantasma
    // (válido/inválido é cor do Graphics do Pixi, fora daqui)
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = "rgba(166,128,82,0.4)";
    ctx.fillRect(x - 38, y + 4, 76, 24);
    ctx.strokeStyle = "rgba(101,74,44,0.8)";
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.lineDashOffset = -this.time * 22;
    this.rr(x - 34, y - 28, 68, 58, 9);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    this.drawBuilding(s, { slotId: "__ghost", type, x, y, built: 1, level: 1 }, false);
  }

  // Assa um desenho procedural num canvas fora da tela: a origem do
  // mundo (x, y) da entidade cai em (anchorFx*w, anchorFy*h) do canvas.
  // Sombras ficam fora do assado (shadowK=0): no Pixi elas são sprites
  // de elipse que seguem o sol de verdade, sem rebake.
  bakeEnt(ent: EntSprite, ss = 2): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = Math.max(2, Math.round(ent.w * ss));
    c.height = Math.max(2, Math.round(ent.h * ss));
    const cctx = c.getContext("2d");
    if (!cctx) return c;
    const mainCtx = this.ctx;
    const prevShadowK = this.shadowK;
    this.ctx = cctx;
    this.shadowK = 0;
    const restore = ent.prepare ? ent.prepare() : null;
    try {
      cctx.setTransform(
        ss, 0, 0, ss,
        (ent.anchorFx * ent.w - ent.x) * ss,
        (ent.anchorFy * ent.h - ent.y) * ss,
      );
      ent.draw();
    } catch (err) {
      this.logSection(`bake:${ent.kind}`, err);
    } finally {
      if (restore) restore();
      this.shadowK = prevShadowK;
      this.ctx = mainCtx;
    }
    return c;
  }

  private overlayCache = new Map<string, { sig: string; canvas: HTMLCanvasElement }>();

  // Assinatura barata do que muda o overlay: se nada disto mudou, os
  // chunks assados continuam valendo e o Pixi só compõe texturas.
  private overlaySignature(s: GameState, selected: string | null, lod: number): string {
    let h = 2166136261;
    const mix = (n: number) => {
      h ^= Math.round(n * 1000) | 0;
      h = Math.imul(h, 16777619);
    };
    mix(s.totalDays); mix(s.season); mix(s.tier ?? 0); mix(lod);
    mix(s.forest ?? 80); mix(s.crisis);
    // clima/seca/umidade mudam o solo dos campos assados (poça/rachadura)
    for (let i = 0; i < this.weatherVis.length; i++) mix(this.weatherVis.charCodeAt(i));
    mix(Math.round(drynessOf(s.dryDays, null) * 4));
    if (s.fields.length > 0) {
      mix(Math.round(
        s.fields.reduce((a, f) => a + (f.moisture ?? 0.55), 0)
        / s.fields.length * 5,
      ));
    }
    for (const b of s.buildings) {
      mix(b.x); mix(b.y); mix(b.built * 20); mix(b.level ?? 1);
      for (let i = 0; i < b.type.length; i++) mix(b.type.charCodeAt(i));
    }
    for (const f of s.fields) {
      mix(f.x); mix(f.y); mix(f.w); mix(f.h);
      mix(f.growth); mix(f.stage.length);
      const crop = f.cropId ?? "";
      for (let i = 0; i < crop.length; i++) mix(crop.charCodeAt(i));
    }
    for (const d of s.drawings ?? []) {
      mix(d.length); mix(d.points.length);
      const first = d.points[0]; const last = d.points[d.points.length - 1];
      if (first) { mix(first[0]); mix(first[1]); }
      if (last) { mix(last[0]); mix(last[1]); }
    }
    for (const z of s.zones ?? []) { mix(z.x); mix(z.y); mix(z.w); mix(z.h); }
    for (const r of s.clearings ?? []) { mix(r.x); mix(r.y); mix(r.w); mix(r.h); }
    for (const r of s.groves ?? []) { mix(r.x); mix(r.y); mix(r.w); mix(r.h); }
    mix((s.trails ?? []).length);
    for (const id of s.cavesFound ?? []) for (let i = 0; i < id.length; i++) mix(id.charCodeAt(i));
    mix((s.markedNodes ?? []).length);
    for (const id of s.markedNodes ?? []) for (let i = 0; i < id.length; i++) mix(id.charCodeAt(i));
    mix((s.felledTrees ?? []).length);
    mix(s.villages.length);
    for (const v of s.villages) for (let i = 0; i < v.length; i++) mix(v.charCodeAt(i));
    for (const n of s.neighbors) { mix(n.relation); mix(n.conquered ? 1 : 0); }
    const explored = s.explored ?? "";
    mix(explored.length);
    // string de exploração pode ter 269k chars (Grande): o hash
    // amostrado era ~2,8k iterações/quadro. Mesma string (identidade)
    // = mesmo hash; troca só quando o estado muda de verdade.
    if (this.exploredHashCache?.src === explored) {
      mix(this.exploredHashCache.hash);
    } else {
      let eh = 2166136261;
      for (let i = 0; i < explored.length; i += 97) {
        eh ^= explored.charCodeAt(i);
        eh = Math.imul(eh, 16777619);
      }
      this.exploredHashCache = { src: explored, hash: eh };
      mix(eh);
    }
    // selecionar qualquer coisa NÃO reassava o overlay inteiro:
    // só campo selecionado muda o desenho assado (contorno do campo)
    const selField = selected && s.fields.some((f) => f.id === selected)
      ? selected : "";
    return [
      WORLD.seedText, WORLD.sizeId, this.layer,
      this.hideLabels ? 1 : 0, selField, (h >>> 0).toString(36),
    ].join("|");
  }

  // Camadas de overlay (estradas, campos, zonas, território, aldeias,
  // pontes, reinos vizinhos, grade, camada de informação) assadas por
  // chunk, só quando a assinatura muda. A prévia de desenho e o
  // fantasma de obra ficam fora: são dinâmicos e o Pixi os desenha
  // com Graphics a cada quadro.
  overlayChunks(s: GameState, selected: string | null): ChunkSprite[] {
    if (typeof document === "undefined") return [];
    const pal = this.paletteFor(s);
    const lod = this.lodTier();
    const sig = this.overlaySignature(s, selected, lod);
    const ssBucket = this.chunkScaleBucket();
    const SS = this.chunkSS(lod, ssBucket);
    // Orçamento de rebake GLOBAL (FrameBakeBudget): assinatura mudou
    // ou área nova revelada NÃO reassava todos os chunks num quadro
    // só — chunk sem canvas nenhum tinha bypass sem teto (até 28
    // bakes + 35MB de canvas num quadro no zoom-out do celular).
    // Agora: no máximo 2 chunks novos/quadro e tudo debita do mesmo
    // orçamento do terreno/entidade; o resto entra nos próximos
    // quadros do centro para a borda sobre terreno/backdrop.
    const wanted = this.wantedChunks(s, "ov:", lod, ssBucket);
    const out: ChunkSprite[] = [];
    const prevPreview = this.preview;
    this.preview = null;
    const budget = this.bakeBudget();
    let bakedNew = 0;
    try {
      for (const w of wanted) {
        const b = chunkBounds(w.cx, w.cy);
        const cached = this.overlayCache.get(w.id);
        const fresh = cached && cached.sig === sig;
        const mustBake = !cached;
        if (!fresh && budget.canBake()
          && (!mustBake || bakedNew < 2)) {
          const bakeT0 = performance.now();
          const c = this.bakeOverlayChunk(s, pal, b, SS, selected);
          budget.charge(performance.now() - bakeT0);
          if (c) {
            if (mustBake) bakedNew += 1;
            this.overlayCache.delete(w.id);
            this.overlayCache.set(w.id, { sig, canvas: c });
            out.push({ id: w.id, canvas: c, x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
            continue;
          }
        }
        if (cached) {
          // LRU: uso recente vai para o fim do Map
          this.overlayCache.delete(w.id);
          this.overlayCache.set(w.id, cached);
          out.push({ id: w.id, canvas: cached.canvas, x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 });
        }
      }
    } finally {
      this.preview = prevPreview;
    }
    // teto de memória do overlay (antes 96 canvases ~576² = ~170MB):
    // despeja o menos recente que não está na tela
    const cap = this.adaptiveQuality().cacheCap;
    if (this.overlayCache.size > cap) {
      const visible = new Set(wanted.map((w) => w.id));
      for (const id of this.overlayCache.keys()) {
        if (this.overlayCache.size <= cap) break;
        if (!visible.has(id)) this.overlayCache.delete(id);
      }
    }
    return out;
  }

  private bakeOverlayChunk(
    s: GameState, pal: Palette, b: ChunkBounds, SS: number,
    selected: string | null,
  ): HTMLCanvasElement | null {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * SS));
    c.height = Math.max(1, Math.round(h * SS));
    const cctx = c.getContext("2d");
    if (!cctx) return null;
    const mainCtx = this.ctx;
    this.ctx = cctx;
    try {
      cctx.setTransform(SS, 0, 0, SS, -b.x0 * SS, -b.y0 * SS);
      cctx.beginPath();
      cctx.rect(b.x0, b.y0, w, h);
      cctx.clip();
      const layer = (name: string, fn: () => void) => {
        try { fn(); } catch (err) { this.logSection(`overlay:${name}`, err); }
      };
      layer("land", () => this.drawLandRects(s, pal));
      layer("territory", () => this.drawTerritory(s));
      if (this.layer !== "nenhuma") layer("layer", () => this.drawLayer(s));
      layer("trails", () => this.drawTrails(s));
      layer("estradas", () => this.drawDrawings(s, "estrada"));
      layer("pracas", () => this.drawDrawings(s, "praca"));
      layer("fields", () => this.drawFields(s, pal, selected));
      layer("zones", () => this.drawZones(s));
      layer("cercas", () => this.drawDrawings(s, "cerca"));
      layer("villages", () => this.drawVillages(s, selected));
      layer("pois", () => this.drawPois(s));
      layer("bridges", () => this.drawBridges(s));
      layer("kingdoms", () => this.drawNeighborKingdoms(s));
    } finally {
      this.ctx = mainCtx;
    }
    return c;
  }

  // Sombras de chão da decoração (arbustos/pedras) como elipses.
  groundShadowSpots(): { x: number; y: number; rx: number; ry: number; alpha: number }[] {
    if (this.entityLod === 0) return []; // sombra de chão no médio/perto (zoom padrão)
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 60, vx1 = view.x - WORLD_OX + view.w + 60;
    const vy0 = view.y - WORLD_OY - 60, vy1 = view.y - WORLD_OY + view.h + 60;
    const seen = new Set<object>();
    const cap = Math.round(110 * this.adaptiveQuality().particleMul);
    const out: { x: number; y: number; rx: number; ry: number; alpha: number }[] = [];
    for (const bucket of this.visibleBuckets(70)) {
      for (const b of bucket.bushes) {
        if (out.length >= cap) return out;
        if (seen.has(b)) continue;
        seen.add(b);
        if (b.x < vx0 || b.x > vx1 || b.y < vy0 || b.y > vy1) continue;
        out.push({ x: b.x, y: b.y + b.r * 0.55, rx: b.r, ry: b.r * 0.34, alpha: 0.18 });
      }
      for (const r of bucket.rocks) {
        if (out.length >= cap) return out;
        if (seen.has(r)) continue;
        seen.add(r);
        if (r.x < vx0 || r.x > vx1 || r.y < vy0 || r.y > vy1) continue;
        out.push({ x: r.x, y: r.y + r.r * 0.5, rx: r.r, ry: r.r * 0.4, alpha: 0.18 });
      }
    }
    return out;
  }

  // Rebanho como entidades assáveis (mesmas posições do drawHerd, só
  // dentro de cercado). LOD longe: marcador com chave estável (uma
  // textura por espécie, sem animação); médio: sprite sem sombra;
  // perto: detalhe com sombra e pastar.
  herdSprites(s: GameState): EntSprite[] {
    const lod = this.entityLod;
    const out: EntSprite[] = [];
    for (const a of this.herdPlacements(s)) {
      if (lod === 0) {
        const mw = WORLD_SCALE.animais[a.kind].length + 16;
        out.push({
          kind: `animal-marker:${a.kind}`, x: a.x, y: a.y, sortY: a.y + 4,
          w: mw, h: mw * 0.82, anchorFx: 0.5, anchorFy: 0.78,
          key: animalMarkerKey(a.kind),
          flipX: a.dir < 0,
          draw: () => this.drawAnimal(a.kind, a.x, a.y, 1, false, a.seed,
            { marker: true }),
        });
        continue;
      }
      // chave = espécie + variante de pelagem + pastar + pose (2
      // quadros): teto de 16 texturas por espécie, sem seed na chave.
      // Filhote escala o sprite (mesma textura), com o pé compensado.
      // Caixa do sprite e sombra derivam da tabela de escala.
      const sc = animalYoungScale(a.seed);
      const bucket = animalPoseBucket(this.time, a.seed, a.kind);
      out.push({
        kind: `animal:${a.kind}`,
        x: a.x,
        y: a.y + ANIMAL_FEET_Y[a.kind] * WORLD_SCALE.animais[a.kind].scale * (1 - sc),
        sortY: a.y + 4,
        w: (WORLD_SCALE.animais[a.kind].length + 26) * sc,
        h: (WORLD_SCALE.animais[a.kind].height + 22) * sc, anchorFx: 0.5, anchorFy: 0.74,
        key: animalBakeKey(a.kind, a.seed, a.graze, this.time),
        flipX: a.dir < 0,
        shadowRx: lod >= 1 ? animalShadowRx(a.kind, sc) : 0,
        shadowRy: lod >= 1 ? 3.2 * sc : 0,
        shadowAlpha: 0.24,
        draw: () => this.drawAnimal(a.kind, a.x, a.y, 1, a.graze, a.seed, {
          pose: animalBakedPose(bucket, a.graze), scale: 1,
        }),
      });
    }
    return out;
  }

  // Cervos na beira da floresta e cachorros rondando a capital: as
  // mesmas posições no Canvas (drawLife) e no Pixi (sprite assado do
  // mesmo drawAnimal), com culling pela viewport+anel.
  private ambientAnimalPlacements(): {
    kind: AnimalKind; x: number; y: number; dir: number;
    graze: boolean; grazeK: number; seed: number;
  }[] {
    const t = this.time;
    const view = this.viewRect(160);
    const out: {
      kind: AnimalKind; x: number; y: number; dir: number;
      graze: boolean; grazeK: number; seed: number;
    }[] = [];
    // seeds fixos: macho de galhada, fêmea e filhote
    const deerSeeds = [4, 1, 10];
    const deerBase = WORLD.forests[0] ?? { x: capX() - 320, y: capY() - 160 };
    for (let i = 0; i < 3; i++) {
      let x = deerBase.x + (i - 1) * 64 + Math.sin(t * 0.05 + i * 2.4) * 22;
      let y = deerBase.y + 70 + (i % 2) * 26 + Math.cos(t * 0.04 + i) * 8;
      if (isWaterAt(x, y)) {
        let dry = false;
        for (const k of [0.7, 0.45, 0.2, 0]) {
          const px = deerBase.x + (x - deerBase.x) * k;
          const py = deerBase.y + (y - deerBase.y) * k;
          if (!isWaterAt(px, py)) { x = px; y = py; dry = true; break; }
        }
        if (!dry) continue;
      }
      if (!pointInView(x, y, view, 40)) continue;
      const grazeK = clamp((Math.sin(t * 0.55 + i * 2.2) + 0.1) / 0.5, 0, 1);
      out.push({
        kind: "cervos", x, y, dir: i === 1 ? -1 : 1,
        graze: grazeK > 0.5, grazeK, seed: deerSeeds[i]!,
      });
    }
    // seeds fixos: as 4 pelagens, um filhote
    const dogSeeds = [22, 6, 1, 5];
    for (let i = 0; i < 4; i++) {
      const ang = t * (0.05 + i * 0.012) + i * 1.7;
      let x = capX() + Math.cos(ang) * (118 + i * 17);
      let y = capY() + Math.sin(ang) * (104 + i * 15) * 0.92;
      // capital na margem: cachorro recua para a terra, não nada em círculo
      if (isWaterAt(x, y)) {
        let dry = false;
        for (const k of [0.78, 0.6, 0.45, 0.32]) {
          const px = capX() + (x - capX()) * k;
          const py = capY() + (y - capY()) * k;
          if (!isWaterAt(px, py)) { x = px; y = py; dry = true; break; }
        }
        if (!dry) continue;
      }
      if (!pointInView(x, y, view, 30)) continue;
      out.push({
        kind: "cachorros", x, y, dir: Math.cos(ang) > 0 ? -1 : 1,
        graze: false, grazeK: 0, seed: dogSeeds[i]!,
      });
    }
    return out;
  }

  // Cervos/cachorros como entidades assáveis para o Pixi (antes só
  // existiam no Canvas): mesmo desenhista, mesma chave quantizada.
  ambientAnimalSprites(): EntSprite[] {
    const lod = this.entityLod;
    const out: EntSprite[] = [];
    for (const a of this.ambientAnimalPlacements()) {
      if (lod === 0) {
        const mw = WORLD_SCALE.animais[a.kind].length + 16;
        out.push({
          kind: `animal-marker:${a.kind}`, x: a.x, y: a.y, sortY: a.y + 4,
          w: mw, h: mw * 0.82, anchorFx: 0.5, anchorFy: 0.78,
          key: animalMarkerKey(a.kind),
          flipX: a.dir < 0,
          draw: () => this.drawAnimal(a.kind, a.x, a.y, 1, false, a.seed,
            { marker: true }),
        });
        continue;
      }
      const sc = animalYoungScale(a.seed);
      const bucket = animalPoseBucket(this.time, a.seed, a.kind);
      out.push({
        kind: `animal:${a.kind}`,
        x: a.x,
        y: a.y + ANIMAL_FEET_Y[a.kind] * WORLD_SCALE.animais[a.kind].scale * (1 - sc),
        sortY: a.y + 4,
        w: (WORLD_SCALE.animais[a.kind].length + 26) * sc,
        h: (WORLD_SCALE.animais[a.kind].height + 22) * sc,
        anchorFx: 0.5, anchorFy: 0.74,
        key: animalBakeKey(a.kind, a.seed, a.graze, this.time),
        flipX: a.dir < 0,
        shadowRx: lod >= 1 ? animalShadowRx(a.kind, sc) : 0,
        shadowRy: lod >= 1 ? 3.2 * sc : 0,
        shadowAlpha: 0.24,
        draw: () => this.drawAnimal(a.kind, a.x, a.y, 1, a.graze, a.seed, {
          pose: animalBakedPose(bucket, a.graze), scale: 1,
        }),
      });
    }
    return out;
  }

  // Rótulos do mapa como lista (o Pixi desenha com Text + fundo).
  labelsSnapshot(s: GameState): LabelItem[] {
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 110, vx1 = view.x - WORLD_OX + view.w + 110;
    const vy0 = view.y - WORLD_OY - 90, vy1 = view.y - WORLD_OY + view.h + 90;
    const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    const out: LabelItem[] = [];
    if (inView(capX(), capY())) {
      out.push({
        x: capX(), y: capY() - 141 - (s.tier ?? 0) * 8,
        text: s.kingdomName.toUpperCase(),
        size: 19, color: "#f6e8c4", font: "Cinzel, Georgia, serif", weight: 900,
        bg: "rgba(58,40,24,0.9)", border: "rgba(217,164,65,0.8)", padX: 26, padY: 8,
      });
    }
    // LOD longe: só o estandarte (sem rótulo miúdo)
    if (this.entityLod === 0) {
      this.drawStats.labelsDrawn = out.length;
      return out;
    }
    if (inView(capX(), capY())) out.push({
      x: capX(), y: capY() + 70 + (s.tier ?? 0) * 3,
      text: ["Cabana da coroa", "Casa da aldeia", "Prefeitura da vila", "Prefeitura da cidade", "Palácio da capital", "Prefeitura real"][s.tier ?? 0] ?? "Casa Central",
      size: 12.5, color: "#6e4a1e", font: "Cinzel, Georgia, serif", weight: 700,
    });
    for (const l of this.generatedSettlementLabels(s, inView)) {
      out.push({
        x: l.x, y: l.y, text: l.text, size: 12.5,
        color: "#4a3826", font: "Cinzel, Georgia, serif", weight: 700,
      });
    }
    for (const cave of this.cavesCached()) {
      if (!(s.cavesFound ?? []).includes(cave.id) || !inView(cave.x, cave.y)) continue;
      out.push({
        x: cave.x, y: cave.y - 62, text: cave.name, size: 12.5,
        color: "#4a3826", font: "Cinzel, Georgia, serif", weight: 700,
      });
    }
    for (const l of WORLD.labels) {
      if (!exploredAt(s, l.x, l.y) || !inView(l.x, l.y)) continue;
      out.push({
        x: l.x, y: l.y, text: l.name, size: 12.5,
        color: l.kind === "agua" ? "#2e5a66" : "#4a3826",
        font: "Cinzel, Georgia, serif", weight: 700,
      });
    }
    const islandLockedLabel = !islandAccess(s).ok;
    for (const def of activeNeighbors()) {
      const n = s.neighbors.find((x) => x.id === def.id);
      if (!n || !isDiscovered(s, def.id) || !inView(def.x, def.y)) continue;
      const x = clamp(def.x, -WORLD_OX + 84, WORLD_W - WORLD_OX - 84);
      const y = clamp(def.y + 27, -WORLD_OY + 30, WORLD_H - WORLD_OY - 24);
      const short = def.name
        .replace("Reino de ", "").replace("Porto Livre de ", "")
        .replace("Teocracia de ", "").replace("Clãs da Montanha ", "Clãs ");
      out.push({
        x, y,
        text: n.conquered ? `${short} ⚑` : def.island && islandLockedLabel ? `${short} 🔒` : short,
        size: 12, color: "#f6e8c4", font: "Alegreya, Georgia, serif", weight: 700,
        bg: "rgba(46,34,22,0.9)", padX: 17, padY: 7,
      });
    }
    // zoom out: teto de rótulos (capital/regiões primeiro na lista)
    const capped = out.slice(0, zoomOutPolicy(this.scale).labelCap + 6);
    this.drawStats.labelsDrawn = capped.length;
    return capped;
  }

  // Pontos de tocha/lamparina (halo quente nos dois modos à noite):
  // Casa Central, praça da fonte, centro de treinamento, portão,
  // taverna/mercado, casas/obras, estradas, aldeias, vizinhos e a
  // tocha do guarda. Culling por viewport+anel e teto por LOD
  // (40/64/96), com prioridade para os lugares de encontro/defesa.
  torchPoints(s: GameState): { x: number; y: number; r: number }[] {
    const view = this.viewportWorld();
    const vx0 = view.x - WORLD_OX - 70, vx1 = view.x - WORLD_OX + view.w + 70;
    const vy0 = view.y - WORLD_OY - 70, vy1 = view.y - WORLD_OY + view.h + 70;
    const inView = (x: number, y: number) => x > vx0 && x < vx1 && y > vy0 && y < vy1;
    const cand: { x: number; y: number; r: number; prio: number }[] = [];
    const add = (x: number, y: number, r: number, prio: number) => {
      if (inView(x, y)) cand.push({ x, y, r, prio });
    };
    const lampR = [52, 59, 67, 77, 87, 96][s.tier ?? 0] ?? 67;
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.4;
      add(capX() + Math.cos(ang) * lampR, capY() + 8 + Math.sin(ang) * lampR * 0.9, 44, 0);
    }
    for (const b of s.buildings) {
      if (b.built < 1) continue;
      if (b.type === "praca-fonte") {
        add(b.x - 46, b.y - 2, 42, 0);
        add(b.x + 46, b.y - 2, 42, 0);
      } else if (b.type === "centro-treinamento") {
        add(b.x - 52, b.y + 30, 42, 0);
        add(b.x + 52, b.y + 30, 42, 0);
      } else if (b.type === "portao-muralha") {
        add(b.x - 44, b.y + 14, 44, 0);
        add(b.x + 44, b.y + 14, 44, 0);
      } else if (b.type === "taverna" || b.type === "mercado" || b.type === "escola") {
        add(b.x + 15, b.y + 16, 46, 1);
      } else {
        add(b.x + 15, b.y + 16, 30, 3);
      }
    }
    for (const d of s.drawings ?? []) {
      if (d.kind !== "estrada") continue;
      let acc = 0;
      for (let i = 0; i + 1 < d.points.length; i++) {
        const [x1, y1] = d.points[i]!, [x2, y2] = d.points[i + 1]!;
        const seg = Math.hypot(x2 - x1, y2 - y1);
        for (let dist = 90 - acc; dist < seg; dist += 180) {
          const tt = seg === 0 ? 0 : dist / seg;
          const x = x1 + (x2 - x1) * tt, y = y1 + (y2 - y1) * tt;
          if (!isWaterAt(x, y)) add(x, y - 6, 36, 4);
        }
        acc = (acc + seg) % 180;
      }
    }
    for (const region of activeRegions()) {
      if (s.villages.includes(region.id)) add(region.x, region.y - 8, 46, 2);
    }
    for (const def of activeNeighbors()) {
      if (isDiscovered(s, def.id)) {
        add(def.x - 19, def.y + 6, 36, 2);
        add(def.x + 19, def.y + 6, 36, 2);
      }
    }
    for (const a of this.agents) {
      if (a.role === "soldado" && !a.inside) {
        add(a.x + a.dir * 8, a.y - 14, 42, 1);
      }
    }
    cand.sort((p, q) => p.prio - q.prio);
    return cand.slice(0, Math.round(lightCapForLod(this.entityLod)
      * (0.45 + 0.55 * this.adaptiveQuality().particleMul)))
      .map(({ x, y, r }) => ({ x, y, r }));
  }

  // Batedores do estado (scouts): saem da capital, somem na mata e
  // voltam — posição do estado manda se vier x/y; senão, vai-e-vem
  // determinístico por índice (teto 6, culling na coleta).
  scoutPlacements(s: GameState): {
    x: number; y: number; dir: 1 | -1; seed: number; returning: boolean;
  }[] {
    const raw = phase2Of(s).scouts;
    const count = scoutCountOf(raw);
    const out: ReturnType<Renderer["scoutPlacements"]> = [];
    for (let i = 0; i < count; i++) {
      const item = Array.isArray(raw) ? asRecord(raw[i]) : null;
      const sx = item ? numOf(item.x) : null;
      const sy = item ? numOf(item.y) : null;
      if (sx !== null && sy !== null) {
        // Scout do engine: x/y atuais, targetX/Y e etaDays — voltando
        // quando já passou da metade da viagem (olha para a capital)
        const eta = item ? numOf(item.etaDays) : null;
        const total = item ? numOf(item.totalDays) : null;
        const returning = item?.returning === true
          || (eta !== null && total !== null && total > 0 && eta < total / 2);
        const tx = item ? numOf(item.targetX) : null;
        const lookX = returning ? capX() : (tx ?? sx + 1);
        out.push({
          x: sx, y: sy, dir: lookX >= sx ? 1 : -1,
          seed: i * 0.37 + 0.11, returning,
        });
        continue;
      }
      const ang = i * 2.4 + 0.7;
      // ping-pong lento: 0 = portão da vila, 1 = longe na mata
      const cycle = (this.time * 0.014 + i * 0.31) % 2;
      const t = cycle < 1 ? cycle : 2 - cycle;
      const ease = t * t * (3 - 2 * t);
      const rad = 150 + ease * 430;
      let x = capX() + Math.cos(ang) * rad;
      let y = capY() + Math.sin(ang) * rad * 0.86;
      if (isWaterAt(x, y)) {
        for (const k of [0.78, 0.6, 0.44, 0.3]) {
          const px = capX() + (x - capX()) * k;
          const py = capY() + (y - capY()) * k;
          if (!isWaterAt(px, py)) { x = px; y = py; break; }
        }
      }
      const returning = cycle >= 1;
      out.push({
        x, y, seed: i * 0.37 + 0.11, returning,
        dir: (Math.cos(ang) * (returning ? -1 : 1)) >= 0 ? 1 : -1,
      });
    }
    return out;
  }
  // Batedor de manto verde-musgo com arco/aljava e ladrão
  // encapuzado azul-noite com saco de saque: mesma
  // régua do humano, pose em 4 baldes no bake, fuga inclinada.
  private drawScoutFigure(
    x: number, y: number, dir: 1 | -1, phase: number, thief = false,
  ) {
    const ctx = this.ctx;
    if (this.entityLod === 0) {
      washBlob(ctx, [
        [x - 4.2, y - 3.6], [x + 4.2, y - 3.6], [x + 4.8, y + 3.4],
        [x, y + 4.2], [x - 4.8, y + 3.4],
      ], thief ? "#34384a" : "#5d9440", 1, 1);
      boxRect(ctx, x - 2.9, y - 9.3, 5.8, 6.2,
        thief ? "#23202a" : "#e8b88a", 2);
      ctx.fillStyle = thief ? "#232838" : "#3d6350";
      ctx.fillRect(x - 3.6, y - 10.2, 7.2, 3);
      return;
    }
    const bob = Math.abs(Math.sin(phase)) * 2.2;
    const cloak = thief ? "#34384a" : "#5d9440";
    const cloakDark = thief ? "#232838" : "#3d6350";
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(dir * 0.46, 0.46); // mesma régua do humano adulto
    this.creatureShadow(0, 7, 9.4, 3.6, 0.3);
    if (thief) ctx.rotate(0.1 + Math.sin(phase) * 0.03); // fuga inclinada
    // pernas em passo largo, bota quadrada
    const swing = Math.sin(phase) * (thief ? 0.78 : 0.62);
    for (const side of [-1, 1]) {
      const hipX = side * 3.1, hipY = -4.6 - bob * 0.4;
      const footX = hipX + swing * side * 7, footY = 7.6;
      const kneeX = hipX + swing * side * 3.6 + 0.9, kneeY = 1.4;
      const pants = thief ? "#3a3f52" : "#6b543a";
      capsule(ctx, hipX, hipY, kneeX, kneeY, 5,
        side < 0 ? mixColor(pants, "#241a12", 0.28) : pants);
      capsule(ctx, kneeX, kneeY, footX, footY - 1.2, 4.2, pants);
      ctx.fillStyle = "#3a2c1e";
      ctx.fillRect(footX - 2, footY - 1.6, 7.6, 3.4);
    }
    // manto com bainha ondulando atrás, cinto e fivela
    const sway = Math.sin(phase) * 2.2;
    const hem = Math.sin(phase * 2 + 0.8) * 1.5;
    washBlob(ctx, [
      [-6.8, -18.4 - bob], [6.8, -18.4 - bob], [8.6, -6 - bob * 0.5],
      [9.8 - sway * 0.4, 2.6 + hem], [3.4, 0.6 - hem], [-2.6, 2.2 + hem],
      [-9.8 - sway, 2.8 - hem], [-8.8 - sway * 0.6, -7 - bob * 0.5],
    ], cloak, thief ? 7 : 3, 1.6);
    ctx.strokeStyle = "rgba(58,40,24,0.75)";
    ctx.lineWidth = 2.8;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-7.4, -8.2 - bob);
    ctx.quadraticCurveTo(0, -6.8 - bob, 7.4, -8.2 - bob);
    ctx.stroke();
    ctx.fillStyle = "#c39a3a";
    ctx.fillRect(-2, -9.2 - bob, 4, 3.4);
    if (thief) {
      // saco de saque nas costas balançando com a corrida
      const sackSway = Math.sin(phase + 0.7) * 1.8;
      washBlob(ctx, [
        [-11.6 + sackSway, -16.4 - bob], [-6.4 + sackSway, -17.8 - bob],
        [-4.8 + sackSway, -8.6 - bob], [-8.6 + sackSway, -5.4 - bob],
        [-12.8 + sackSway, -9.4 - bob],
      ], "#9a8460", 8, 1.5);
      ctx.strokeStyle = "rgba(84,64,40,0.7)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-11 + sackSway, -15.6 - bob);
      ctx.quadraticCurveTo(-8.6 + sackSway, -14.2 - bob, -6.6 + sackSway, -15.8 - bob);
      ctx.stroke();
      // adaga curta na mão da frente
      capsule(ctx, 7.6, -11 - bob, 10.6, -8.6 - bob, 4.2, cloakDark);
      boxRect(ctx, 8.4, -11 - bob, 4.8, 5.2, "#c98a5a", 2);
      washBlob(ctx, [
        [11.6, -9.6 - bob], [18.6, -12.6 - bob], [17.2, -8.8 - bob],
        [12.2, -7.2 - bob],
      ], "#c9ccd2", 9, 1.2);
    } else {
      // arco nas costas, aljava com flechas e bolsa de mapa
      ctx.strokeStyle = "#7d5a36";
      ctx.lineWidth = 2.8;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(-7.8, -13.6 - bob, 11.6, Math.PI * 0.58, Math.PI * 1.52);
      ctx.stroke();
      ctx.strokeStyle = "rgba(246,240,222,0.8)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-13.6, -23.4 - bob);
      ctx.lineTo(-13.2, -4.4 - bob);
      ctx.stroke();
      washBlob(ctx, [
        [-12.6, -17.4 - bob], [-7.6, -18.6 - bob], [-6.8, -8 - bob],
        [-9.8, -5.8 - bob], [-12.2, -8.4 - bob],
      ], "#a87e52", 6, 1.4);
      ctx.strokeStyle = "#8a6540";
      ctx.lineWidth = 1.7;
      for (const fx of [-11.4, -9.6, -7.9]) {
        ctx.beginPath();
        ctx.moveTo(fx, -17.8 - bob);
        ctx.lineTo(fx - 1.2, -23.6 - bob);
        ctx.stroke();
        ctx.fillStyle = "#e8dcc0";
        this.poly([[fx - 1.2, -23.6 - bob], [fx - 3.2, -21.8 - bob],
          [fx + 0.4, -21.4 - bob]]);
        ctx.fill();
      }
      washBlob(ctx, [
        [3.2, -9.8 - bob], [9.4, -9.4 - bob], [9, -4.8 - bob],
        [5.8, -3.8 - bob], [3.4, -5.2 - bob],
      ], "#d9c9a0", 7, 1.2);
      // braço da frente balançando no passo
      const armA = Math.sin(phase) * 0.55;
      capsule(ctx, 6.4, -16.8 - bob,
        6.4 + Math.sin(armA) * 8, -16.8 - bob + Math.cos(armA) * 8,
        4.8, cloakDark);
    }
    // cabeça em cubo sob o capuz (ladrão: olhos na sombra)
    const hx = thief ? 1.4 : 0.4;
    const hy = -24.6 - bob;
    boxRect(ctx, hx - 6.1, hy - 6.5, 12.2, 13,
      thief ? "#4a3a34" : "#e8b88a", 3);
    if (!thief) {
      ctx.fillStyle = "#2c2118";
      ctx.fillRect(hx + 2.2, hy - 2, 2, 2.8);
      ctx.strokeStyle = "rgba(90,58,36,0.9)";
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(hx + 2.4, hy + 3.8);
      ctx.quadraticCurveTo(hx + 4, hy + 4.3, hx + 5.3, hy + 3.7);
      ctx.stroke();
    }
    // capuz: calota com ponta caída atrás e abertura emoldurada
    washBlob(ctx, [
      [hx - 7.4, hy + 3.4], [hx - 6.8, hy - 4.6], [hx - 2.4, hy - 8.6],
      [hx + 3.8, hy - 8.2], [hx + 7.2, hy - 3.4], [hx + 5.6, hy + 1.2],
      [hx + 1.6, hy - 2.2], [hx - 3.4, hy - 1.6], [hx - 6.2, hy + 5.6],
    ], cloakDark, thief ? 10 : 6, 1.5);
    washBlob(ctx, [
      [hx - 6.8, hy - 3.4], [hx - 11.4, hy + 1.6], [hx - 10.2, hy + 8.6],
      [hx - 6.2, hy + 5.4],
    ], cloak, thief ? 11 : 7, 1.3);
    if (thief) {
      ctx.fillStyle = "#f2e8d8";
      ctx.fillRect(hx + 0.8, hy - 1.7, 2.2, 2.6);
      ctx.fillRect(hx + 3.7, hy - 1.7, 2.2, 2.6);
      // máscara de pano sobre a boca
      washBlob(ctx, [
        [hx - 1.6, hy + 2.2], [hx + 6.2, hy + 1.8], [hx + 5.6, hy + 6],
        [hx + 1.8, hy + 7], [hx - 1.2, hy + 5.4],
      ], "#232838", 12, 1.1);
    }
    ctx.restore();
  }
  // Feira no mercado: barracas coloridas, caixotes e bandeirolas.
  // Canvas desenha antes das entidades; Pixi assa como cena "under".
  drawMarketFair(s: GameState) {
    const market = s.buildings.find((b) => b.type === "mercado" && b.built >= 1);
    if (!market || !this.fairToday || this.isNight()) return;
    const ctx = this.ctx;
    const view = this.viewBounds(120);
    if (!boundsHit(view, market.x - 130, market.y - 60, market.x + 130, market.y + 110)) return;
    const cols = ["#b83a32", "#5f8a8c", "#d9a441", "#9d6472", "#7ab84a", "#c47e44"];
    const stalls: [number, number][] = [
      [-72, 44], [-38, 58], [0, 64], [38, 58], [72, 44], [-54, 82], [54, 82],
    ];
    stalls.forEach(([ox, oy], i) => {
      const x = market.x + ox, y = market.y + oy;
      this.creatureShadow(x, y + 10, 19, 5, 0.22);
      washBlob(ctx, [
        [x - 16, y - 2.6], [x + 16, y - 2.6], [x + 15, y + 9.4],
        [x, y + 11], [x - 15, y + 9.4],
      ], "#8a6540", i, 1.4);
      washBlob(ctx, [
        [x - 20.4, y - 2.4], [x - 12.4, y - 18.4], [x + 12.4, y - 18.4],
        [x + 20.4, y - 2.4], [x + 13.4, y - 5], [x + 6.7, y - 2.8],
        [x, y - 5.2], [x - 6.7, y - 2.8], [x - 13.4, y - 5],
      ], cols[i % cols.length]!, i + 2, 1.4);
      ctx.save();
      blobPath(ctx, [
        [x - 20.4, y - 2.4], [x - 12.4, y - 18.4], [x + 12.4, y - 18.4],
        [x + 20.4, y - 2.4], [x, y - 5.2],
      ]);
      ctx.clip();
      ctx.fillStyle = "rgba(250,242,220,0.6)";
      for (const fx of [-11.4, -3.8, 3.8, 11.4]) {
        ctx.beginPath();
        ctx.moveTo(x + fx - 2, y - 19);
        ctx.lineTo(x + fx + 2, y - 19);
        ctx.lineTo(x + fx + 3.3, y - 1);
        ctx.lineTo(x + fx - 3.3, y - 1);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
      // mercadoria colorida na banca + caixote ao lado
      const goods = ["#c94f3d", "#e8c85a", "#7ab84a", "#f0e2c2"];
      for (let k = 0; k < 4; k++) {
        ctx.fillStyle = goods[(i + k) % goods.length]!;
        this.circ(x - 10 + k * 6.8, y + 3.4, 2.7);
        ctx.fill();
      }
      washBlob(ctx, [
        [x + 14, y + 4.4], [x + 25, y + 4.4], [x + 24.4, y + 12.6],
        [x + 19.5, y + 13.6], [x + 14.6, y + 12.6],
      ], "#a87e52", i + 4, 1.2);
      ctx.strokeStyle = "rgba(84,57,31,0.55)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(x + 14.4, y + 8.6);
      ctx.quadraticCurveTo(x + 19.5, y + 9.6, x + 24.6, y + 8.6);
      ctx.stroke();
    });
    // bandeirolas entre as barracas
    ctx.strokeStyle = "rgba(94,66,38,0.6)";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(market.x - 78, market.y + 26);
    ctx.quadraticCurveTo(market.x, market.y + 44, market.x + 78, market.y + 26);
    ctx.stroke();
    for (let i = 0; i < 11; i++) {
      const t = i / 10;
      const x = market.x - 78 + t * 156;
      const y = market.y + 26 + Math.sin(t * Math.PI) * 13
        + Math.sin(this.time * 4 + i * 1.4) * 1.6;
      ctx.fillStyle = cols[i % cols.length]!;
      this.poly([[x - 5, y], [x + 5, y], [x, y + 10]]);
      ctx.fill();
    }
  }

  // Cenas episódicas animadas (ameaça, caravanas, frotas, desastre,
  // festival): o Pixi assa cada uma em sprite a ~6 fps sobre a região
  // visível. São eventos raros e curtos; o resto da cena é sprite/GPU.
  dynamicScenes(s: GameState): SceneSprite[] {
    const out: SceneSprite[] = [];
    if ((s.caravans ?? []).length > 0) {
      out.push({ key: "caravans", draw: () => this.drawCaravans(s) });
    }
    if (s.disaster) {
      out.push({ key: "disaster", draw: () => this.drawDisaster(s) });
    }
    if (s.festivalDays > 0) {
      out.push({ key: "festival", draw: () => this.drawFestival(s) });
    }
    if (this.fairToday && !this.isNight()
      && s.buildings.some((b) => b.type === "mercado" && b.built >= 1)) {
      out.push({ key: "market-fair", draw: () => this.drawMarketFair(s) });
    }
    if (s.threat) {
      out.push({ key: "threat", draw: () => this.drawThreat(s) });
    }
    if (s.shipments && s.shipments.length > 0) {
      out.push({ key: "shipments", draw: () => this.drawShipments(s) });
    }
    return out;
  }

  // Assa uma cena sobre uma região do mundo (para dynamicScenes).
  bakeRegion(
    region: { x: number; y: number; w: number; h: number },
    ss: number,
    draw: () => void,
  ): HTMLCanvasElement {
    const c = document.createElement("canvas");
    c.width = Math.max(2, Math.round(region.w * ss));
    c.height = Math.max(2, Math.round(region.h * ss));
    const cctx = c.getContext("2d");
    if (!cctx) return c;
    const mainCtx = this.ctx;
    this.ctx = cctx;
    try {
      cctx.setTransform(ss, 0, 0, ss, -region.x * ss, -region.y * ss);
      draw();
    } catch (err) {
      this.logSection("bake-region", err);
    } finally {
      this.ctx = mainCtx;
    }
    return c;
  }

  // ------------------------------------------------------------ clima
  private drawWeather(s: GameState, dt: number) {
    const ctx = this.ctx;
    const view = this.viewRect(60);
    // Véu do clima sobre a viewport com crossfade: trocar de clima
    // (chuva→neve→neblina) ou de LOD nunca pisca — o véu antigo
    // desce enquanto o novo sobe, em ~1,4s. No LOD longe é ele
    // (sem partícula) que conta chuva/neve; perto, só tinge.
    if (this.weatherVis !== this.veilTo) {
      this.veilFrom = this.veilTo;
      this.veilTo = this.weatherVis;
      this.veilT = 0;
    }
    this.veilT = Math.min(1, this.veilT + Math.max(0, dt) / 1.4);
    const lodTarget = this.entityLod === 0 ? 1 : 0.55;
    this.veilLodK += (lodTarget - this.veilLodK)
      * (1 - Math.exp(-Math.max(0, dt) * 3));
    const veilRgb: Partial<Record<WeatherVisual, [number, number, number, number]>> = {
      chuva: [84, 108, 128, 0.2],
      neve: [232, 240, 244, 0.22],
      nevasca: [236, 242, 248, 0.34],
      neblina: [224, 232, 226, 0.16],
      areia: [222, 182, 110, 0.13],
      geada: [226, 238, 242, 0.1],
    };
    const easeT = this.veilT * this.veilT * (3 - 2 * this.veilT);
    for (const [kind, k] of [[this.veilFrom, 1 - easeT], [this.veilTo, easeT]] as [WeatherVisual, number][]) {
      const v = veilRgb[kind];
      if (!v || k < 0.01) continue;
      ctx.fillStyle = `rgba(${v[0]},${v[1]},${v[2]},${(v[3] * k * this.veilLodK).toFixed(3)})`;
      ctx.fillRect(view.x0, view.y0, view.x1 - view.x0, view.y1 - view.y0);
    }
    // rajadas da nevasca: riscos brancos rápidos mesmo sem partícula
    if (this.weatherVis === "nevasca") {
      ctx.strokeStyle = "rgba(255,255,255,0.55)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      const n = this.entityLod === 0 ? 26 : 16;
      const span = Math.max(60, view.x1 - view.x0 + 200);
      for (let i = 0; i < n; i++) {
        const ph = weatherPhase(this.time, 520, span, i * 173, 110);
        const x = view.x0 + ph.pos - 100;
        const y = view.y0 + ((i * 131) % Math.max(60, view.y1 - view.y0));
        ctx.strokeStyle = `rgba(255,255,255,${(0.55 * ph.alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 34, y + 13);
        ctx.stroke();
      }
    }
    if (this.weatherVis === "neblina") {
      // bancos também sobre a câmera (rio/lago/pântano ou onde ela estiver)
      const fogSpan = Math.max(80, view.x1 - view.x0 + 320);
      for (let i = 0; i < 10; i++) {
        const ph = weatherPhase(this.time, 9 + (i % 3) * 3, fogSpan, i * 211, 170);
        const fx = view.x0 + ph.pos - 160;
        const fy = view.y0 + ((i * 97) % Math.max(60, view.y1 - view.y0)) + Math.sin(this.time * 0.22 + i * 1.9) * 12;
        for (const [ox, k] of [[0, 1], [-58, 0.66], [60, 0.72]] as [number, number][]) {
          ctx.fillStyle = `rgba(238,242,238,${(0.15 * ph.alpha).toFixed(3)})`;
          this.ell(fx + ox, fy, 82 * k, 18 * k);
          ctx.fill();
        }
      }
    }
    if (s.weather === "neblina") {
      // bancos de névoa deslizando sobre pântano, lago e rio oeste
      for (let i = 0; i < 14; i++) {
        const ph = weatherPhase(this.time, 6 + (i % 3) * 2.4, 620, i * 97, 150);
        const fx = -40 + ph.pos;
        const fy = 210 + (i % 5) * 74 + Math.sin(this.time * 0.24 + i * 1.7) * 13;
        for (const [ox, k] of [[0, 1], [-52, 0.66], [54, 0.72]] as [number, number][]) {
          ctx.fillStyle = `rgba(238,242,238,${(0.16 * ph.alpha).toFixed(3)})`;
          this.ell(fx + ox, fy, 74 * k, 17 * k);
          ctx.fill();
        }
      }
    }
    if (s.weather === "tempestade-areia") {
      // véu de areia sobre o deserto + rajadas rápidas
      const g = ctx.createLinearGradient(880, 0, CORE_W + WORLD_OX, 0);
      g.addColorStop(0, "rgba(222,178,104,0)");
      g.addColorStop(1, "rgba(222,178,104,0.34)");
      ctx.fillStyle = g;
      ctx.fillRect(880, 430, CORE_W + WORLD_OX - 880, 450);
      ctx.strokeStyle = "rgba(236,200,130,0.65)";
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      for (let i = 0; i < 34; i++) {
        const ph = weatherPhase(this.time, 330, 620, i * 137, 90);
        const x = 870 + ph.pos;
        const y = 470 + ((i * 89) % 380) + Math.sin(this.time * 3 + i) * 7;
        ctx.strokeStyle = `rgba(236,200,130,${(0.65 * ph.alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 34 + (i % 4) * 9, y - 3);
        ctx.stroke();
      }
    }
    if (s.weather === "vento") {
      ctx.strokeStyle = "rgba(246,242,226,0.4)";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      for (let i = 0; i < 16; i++) {
        const ph = weatherPhase(this.time, 190, WORLD_W + 240, i * 211, 120);
        const x = ph.pos - 120 - WORLD_OX;
        const y = 70 + ((i * 149) % 720);
        ctx.strokeStyle = `rgba(246,242,226,${(0.4 * ph.alpha).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 26, y - 6, x + 52, y);
        ctx.stroke();
      }
    }
    // pool SoA já avançado em updateEffects; desenho lê os typed arrays.
    // Culling: partícula fora da viewport+anel não desenha (chuva nasce
    // no mundo inteiro); LOD longe não desenha partícula, médio metade.
    const pool = this.particles;
    this.drawStats.particlesTotal = pool.count;
    this.drawStats.particlesDrawn = 0;
    if (this.entityLod === 0) return;
    const pView = this.viewRect(50);
    for (let i = 0; i < pool.count; i++) {
      if (this.entityLod === 1 && i % 2 === 1) continue;
      const px = pool.x[i]!, py = pool.y[i]!;
      if (!pointInView(px, py, pView)) continue;
      this.drawStats.particlesDrawn += 1;
      const size = pool.size[i]!;
      const age = pool.maxLife[i]! - pool.life[i]!;
      const fade = clamp(Math.min(age / 0.45, pool.life[i]! / 0.6), 0, 1);
      const kind = pool.kind[i]!;
      if (kind === 0) { // rain
        ctx.strokeStyle = `rgba(120,172,196,${(0.65 * fade).toFixed(3)})`;
        ctx.lineWidth = 1.7;
        ctx.lineCap = "butt";
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - 4.4, py + 15);
        ctx.stroke();
      } else if (kind === 4) { // heat
        ctx.fillStyle = `rgba(255,205,130,${(0.17 * fade).toFixed(3)})`;
        this.ell(px, py, size * 2.4, size);
        ctx.fill();
      } else if (kind === 5) { // spark
        ctx.strokeStyle = `rgba(255,196,84,${(0.95 * fade).toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - pool.vx[i]! * 0.03, py - pool.vy[i]! * 0.03);
        ctx.stroke();
      } else if (kind === 6) { // dust
        ctx.fillStyle = `rgba(214,192,150,${(0.5 * fade).toFixed(3)})`;
        const ds = size * (1.6 - fade * 0.6);
        ctx.fillRect(px - ds, py - ds, ds * 2, ds * 2);
      } else if (kind === 7) { // burst
        ctx.fillStyle = unpackRgbCss(pool.color[i]! || 0xffd97a, fade);
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(this.time * 6 + px);
        this.poly([[0, -size * 1.7], [size * 0.5, -size * 0.5], [size * 1.7, 0], [size * 0.5, size * 0.5],
          [0, size * 1.7], [-size * 0.5, size * 0.5], [-size * 1.7, 0], [-size * 0.5, -size * 0.5]]);
        ctx.fill();
        ctx.restore();
      } else if (kind === 1) { // leaf
        ctx.fillStyle = `rgba(207,110,48,${(0.85 * fade).toFixed(3)})`;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(this.time * 2.4 + px * 0.05);
        ctx.fillRect(-size, -size * 0.55, size * 2, size * 1.1);
        ctx.restore();
      } else { // snow / petal
        ctx.fillStyle = kind === 2
          ? `rgba(255,255,255,${(0.9 * fade).toFixed(3)})`
          : `rgba(240,184,204,${(0.8 * fade).toFixed(3)})`;
        ctx.fillRect(px - size * 0.72, py - size * 0.72, size * 1.44, size * 1.44);
      }
    }
  }
}
