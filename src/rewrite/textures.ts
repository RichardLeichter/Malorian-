// Atlas único da reescrita do Maloria (Rust + PixiJS).
//
// Recria em canvas os tiles blocados aprovados pelo Richard
// (modelos-textura.png): 32x32, 4 tons + estrutura, cores exatas do
// modelo. Tudo que o renderer desenha em lote (terreno assado por
// chunk, construções, NPCs, animais, partículas, névoa, brilhos)
// sai DESTE atlas — uma única textura-fonte, então o Pixi agrupa
// sprites/particles em poucos draw calls por camada, sem trocar de
// textura no caminho quente.
//
// Layout do atlas (grade 8 colunas, célula 32px):
//   linha 0-1: tiles de terreno/material (16 kinds)
//   linha 2:   utilidades (branco p/ tint, sombra elíptica, brilho
//              radial, degradê de névoa, círculo, gota/faísca)
//   linha 3-4: árvores blocadas detalhadas (32x64 cada: copa em
//              camadas/tons, tronco visível, pinheiro em tiers,
//              frutífera com frutas, variações por bioma/estação)
//   abaixo:    construções (85x96 cada, 3 por linha): os 46 tipos
//              do catálogo com fundação de pedra, parede com
//              textura, telhado com beiral/cumeeira, porta/janelas
//              e detalhe da função (emblema + props) — 1 sprite
//              por obra no renderer, mesmo atlas, lote intacto
// Árvore entra assada no chunk (drawImage do atlas) ou como sprite
// do mesmo atlas: variação por instância = flip/escala/tint leve,
// sem textura nova e sem quebrar o lote.
// As texturas utilitárias são desenhadas em branco/cinza e ganham
// cor via tint no sprite/particle — zero textura extra por cor.

import { CanvasSource, Rectangle, Texture } from "pixi.js";

export type TileKind =
  | "grama" | "terra" | "pedra" | "areia" | "neve" | "agua"
  | "tabuas" | "tijolo" | "telhado" | "folhas" | "tronco"
  | "pedregulho" | "ouro" | "esmeralda" | "pantano" | "deserto";

export const TILE_KINDS: TileKind[] = [
  "grama", "terra", "pedra", "areia", "neve", "agua",
  "tabuas", "tijolo", "telhado", "folhas", "tronco",
  "pedregulho", "ouro", "esmeralda", "pantano", "deserto",
];

/** 4 tons aprovados por tile (mesma tabela do jogo publicado). */
export const TILE_TONES: Record<TileKind, [string, string, string, string]> = {
  grama: ["#7cbc58", "#5f9c42", "#8cc868", "#4e8a38"],
  terra: ["#9a7044", "#7a5430", "#a87e52", "#5d4028"],
  pedra: ["#9da2a8", "#7d8288", "#adb2b8", "#6a6f76"],
  areia: ["#eedcae", "#d5be86", "#f6e8bc", "#c9ae74"],
  neve: ["#ffffff", "#e2e8ee", "#f6f9fb", "#d2dae2"],
  agua: ["#4fb0e0", "#2f8cbc", "#6ac2ec", "#bdeaf7"],
  tabuas: ["#b98c5e", "#977046", "#c99a6a", "#6e5233"],
  tijolo: ["#b86850", "#98503c", "#c4765c", "#7a4030"],
  telhado: ["#c05a34", "#a84a2a", "#d06840", "#8a3a20"],
  folhas: ["#5d9c44", "#3f7830", "#6fae4e", "#2f6428"],
  tronco: ["#7d5f3c", "#5d4630", "#8a6a45", "#4a3826"],
  pedregulho: ["#8d9299", "#6a6f76", "#9da2a8", "#565b62"],
  ouro: ["#9da2a8", "#7d8288", "#adb2b8", "#f2c14e"],
  esmeralda: ["#9da2a8", "#7d8288", "#adb2b8", "#2ecc71"],
  pantano: ["#6a8a50", "#4e6a38", "#7a9a5c", "#3f5a30"],
  deserto: ["#f2d69c", "#dcb878", "#f8e2ae", "#c9a86a"],
};

export const TILE_PX = 32;
const ATLAS_COLS = 8;
export const ATLAS_W = ATLAS_COLS * TILE_PX; // 256
// Seção de construções abaixo de tiles/util/árvores (160px).
export const BUILDING_W = 85;
export const BUILDING_H = 96;
const BUILDING_COLS = 3;
const BUILDINGS_Y = 5 * TILE_PX;

/** Os 46 tipos do catálogo Rust (rust/src/catalog.rs BUILDINGS). */
export const BUILDING_TYPES = [
  "casa", "poco", "barril-chuva", "cisterna-chuva", "patio",
  "lenhadora", "pedreira", "serraria", "taverna", "celeiro",
  "armazem", "mercado", "quartel", "templo", "oficina",
  "canais", "aqueduto", "muralha", "estufa", "hospital",
  "moinho", "biblioteca", "porto", "curral", "queijaria",
  "torre", "forja", "ferraria", "padaria", "cervejaria",
  "tecelagem", "farol", "espantalho", "composteira", "colmeia",
  "caixa-entregas", "fazenda-galpao", "joalheria", "estabulo",
  "fundicao", "centro-treinamento", "praca-fonte", "escola",
  "posto-fronteira", "casa-moeda", "portao-muralha",
] as const;
export type BuildingKind = typeof BUILDING_TYPES[number];
export const ATLAS_H = BUILDINGS_Y
  + Math.ceil(BUILDING_TYPES.length / BUILDING_COLS) * BUILDING_H;

/** Retângulo (UV em px) da construção no atlas. */
export function buildingFrame(type: string): Rectangle {
  const i = Math.max(0, (BUILDING_TYPES as readonly string[]).indexOf(type));
  return new Rectangle(
    (i % BUILDING_COLS) * BUILDING_W,
    BUILDINGS_Y + Math.floor(i / BUILDING_COLS) * BUILDING_H,
    BUILDING_W, BUILDING_H,
  );
}

/** Hash determinístico 0..1 (mesmo do atlas publicado: sem emenda). */
export function tileHash(x: number, y: number, salt = 0): number {
  let h = Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263)
    + Math.imul(salt + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const hexRgb = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

/**
 * Cor de um pixel do tile: ruído em 4 tons + estrutura (tábua/tronco
 * têm fileiras, tijolo/pedregulho têm junta desencontrada, telhado
 * tem telha, folhas têm buracos, minério tem veio, água tem espuma).
 */
export function tilePixel(
  kind: TileKind, px: number, py: number, seed = 0,
): [number, number, number] {
  const tones = TILE_TONES[kind];
  const n = tileHash(px, py, seed + kind.length * 31);
  let tone = n < 0.45
    ? tones[0]
    : tones[Math.min(3, Math.floor(tileHash(px, py, seed + 7) * 4))]!;
  const dark = tones[3];
  if ((kind === "tabuas" || kind === "tronco") && py % 8 === 0) tone = dark;
  if (kind === "tabuas"
    && [8, 24, 12, 28].some((x, i) => px === x && Math.floor(py / 8) === i)) {
    tone = dark;
  }
  if ((kind === "tijolo" || kind === "pedregulho") && py % 8 === 0) tone = dark;
  if ((kind === "tijolo" || kind === "pedregulho")
    && (px + (Math.floor(py / 8) % 2) * 8) % 16 === 0) tone = dark;
  if (kind === "telhado"
    && (py % 6 === 0 || (px + (Math.floor(py / 6) % 2) * 4) % 8 === 0)) {
    tone = dark;
  }
  if (kind === "folhas" && tileHash(px >> 2, py >> 2, seed + 3) > 0.72) {
    tone = tones[Math.min(3, Math.floor(n * 4))]!;
  }
  if ((kind === "ouro" || kind === "esmeralda")
    && tileHash(px >> 2, py >> 2, seed + 5) > 0.86) tone = dark;
  if ((kind === "agua" || kind === "pantano")
    && py % 8 === 4 && (px + (py % 16)) % 12 < 7) tone = tones[3];
  if (kind === "grama" && py === 0) tone = tones[2];
  return hexRgb(tone);
}

/** Retângulo (UV em px) de um tile dentro do atlas. */
export function tileFrame(kind: TileKind): Rectangle {
  const i = TILE_KINDS.indexOf(kind);
  return new Rectangle(
    (i % ATLAS_COLS) * TILE_PX,
    Math.floor(i / ATLAS_COLS) * TILE_PX,
    TILE_PX, TILE_PX,
  );
}

// Utilidades na linha 2 do atlas (índices de célula).
const UTIL = {
  white: 16, // quadrado branco: corpo de NPC/animal/partícula via tint
  shadow: 17, // elipse macia preta (alpha no desenho)
  glow: 18, // radial branco -> transparente (tocha, sol, seleção)
  fog: 19, // mancha de névoa macia e irregular (alpha no desenho)
  disc: 20, // círculo macio (partícula redonda, espuma, fumaça)
  spark: 21, // losango/faísca (brilho de minério, vaga-lume)
} as const;
export type UtilKind = keyof typeof UTIL;

// ---------------------------------------------------------- árvores
// Sprites blocados 32x64 detalhados, desenhados em código no mesmo
// atlas: copa em 3 camadas de tom (sombra/base/luz), tronco visível
// com casca e raízes, pinheiro em tiers, frutífera com frutas.
// Variação por instância no bake: flip, escala e brilho leve —
// mesma textura, lote intacto.
export type TreeKind =
  | "carvalho" | "pinheiro" | "frutifera" | "salgueiro"
  | "cacto" | "pinheiro-neve" | "outono" | "seca";
export const TREE_KINDS: TreeKind[] = [
  "carvalho", "pinheiro", "frutifera", "salgueiro",
  "cacto", "pinheiro-neve", "outono", "seca",
];
export const TREE_W = 32;
export const TREE_H = 64;
/** Retângulo (UV em px) da árvore no atlas (linhas 3-4). */
export function treeFrame(kind: TreeKind): Rectangle {
  const i = TREE_KINDS.indexOf(kind);
  const band = Math.floor(i / ATLAS_COLS); // 0 ou 1 (8 por banda)
  return new Rectangle(
    (i % ATLAS_COLS) * TILE_PX,
    (3 + band * 2) * TILE_PX,
    TREE_W, TREE_H,
  );
}

type Ctx2D = CanvasRenderingContext2D;
function px(ctx: Ctx2D, x: number, y: number, w: number, h: number, c: string) {
  ctx.fillStyle = c;
  ctx.fillRect(x, y, w, h);
}
/** Mancha blocada (elipse em degraus de 2px) — copa sem borrão. */
function blob(
  ctx: Ctx2D, cx: number, cy: number, rx: number, ry: number, c: string,
) {
  ctx.fillStyle = c;
  for (let y = -ry; y < ry; y += 2) {
    const t = 1 - (y / ry) * (y / ry);
    if (t <= 0) continue;
    const w = Math.max(2, Math.round(rx * Math.sqrt(t) / 2) * 2);
    ctx.fillRect(cx - w, cy + y, w * 2, 2);
  }
}
function trunk(ctx: Ctx2D, ox: number, oy: number, tall = 26, pale = false) {
  const dark = pale ? "#8a7a68" : "#4a3826";
  const mid = pale ? "#b8a88e" : "#7d5f3c";
  const light = pale ? "#d8cbb2" : "#8a6a45";
  const top = oy + TREE_H - tall;
  px(ctx, ox + 13, top, 6, tall, mid); // tronco visível
  px(ctx, ox + 13, top, 2, tall, light); // luz à esquerda
  px(ctx, ox + 17, top, 2, tall, dark); // sombra à direita
  px(ctx, ox + 15, top + 6, 1, tall - 12, dark); // casca
  px(ctx, ox + 14, top + 14, 1, 8, dark);
  // raízes
  px(ctx, ox + 10, oy + TREE_H - 4, 4, 4, dark);
  px(ctx, ox + 18, oy + TREE_H - 4, 4, 4, dark);
  px(ctx, ox + 12, oy + TREE_H - 2, 8, 2, dark);
  // galhos
  px(ctx, ox + 8, top + 2, 6, 3, mid);
  px(ctx, ox + 6, top - 2, 4, 4, mid);
  px(ctx, ox + 18, top + 4, 6, 3, mid);
  px(ctx, ox + 22, top, 4, 4, dark);
}
function canopy(
  ctx: Ctx2D, ox: number, oy: number,
  dark: string, mid: string, light: string, hi: string,
) {
  // 3 camadas: silhueta escura, massa média, luz no topo-esquerda
  blob(ctx, ox + 16, oy + 22, 15, 17, dark);
  blob(ctx, ox + 10, oy + 28, 9, 10, dark);
  blob(ctx, ox + 22, oy + 28, 9, 10, dark);
  blob(ctx, ox + 15, oy + 20, 13, 15, mid);
  blob(ctx, ox + 9, oy + 26, 7, 8, mid);
  blob(ctx, ox + 21, oy + 25, 7, 8, mid);
  blob(ctx, ox + 12, oy + 14, 9, 9, light);
  blob(ctx, ox + 8, oy + 20, 5, 6, light);
  blob(ctx, ox + 11, oy + 11, 5, 5, hi);
  // buracos de sombra e pontos de luz (detalhe blocado)
  const holes: [number, number][] = [[20, 30], [13, 33], [24, 20], [7, 30], [17, 36]];
  for (const [hx, hy] of holes) px(ctx, ox + hx, oy + hy, 3, 3, dark);
  const sparks: [number, number][] = [[9, 13], [15, 8], [6, 22], [19, 15]];
  for (const [hx, hy] of sparks) px(ctx, ox + hx, oy + hy, 2, 2, hi);
}
function pine(ctx: Ctx2D, ox: number, oy: number, snowy: boolean) {
  trunk(ctx, ox, oy, 18);
  const dark = snowy ? "#2c4a3a" : "#2f6428";
  const mid = snowy ? "#3f6a50" : "#3f7830";
  const light = snowy ? "#5d8a6a" : "#5d9c44";
  // tiers: 4 saias triangulares em degraus, escurecendo p/ baixo
  const tiers: [number, number, number][] = [
    [2, 7, 7], [12, 11, 8], [23, 14, 9], [35, 16, 9],
  ];
  tiers.forEach(([ty, half, th], i) => {
    const c = i === 0 ? light : i === 1 ? mid : dark;
    for (let r = 0; r < th; r += 2) {
      const w = Math.round((half * (r + 2)) / th / 2) * 2;
      px(ctx, ox + 16 - w, oy + ty + r, w * 2, 2, c);
    }
    // luz na borda esquerda + neve por cima da saia
    px(ctx, ox + 16 - half, oy + ty + th - 2, 4, 2, light);
    if (snowy) px(ctx, ox + 16 - half + 2, oy + ty + th - 4, half * 2 - 6, 2, "#eef4f8");
  });
  px(ctx, ox + 15, oy, 2, 5, light); // ponta
  if (snowy) px(ctx, ox + 14, oy + 1, 4, 2, "#ffffff");
}
function paintTrees(ctx: Ctx2D): void {
  for (const kind of TREE_KINDS) {
    const f = treeFrame(kind);
    const ox = f.x, oy = f.y;
    if (kind === "pinheiro") { pine(ctx, ox, oy, false); continue; }
    if (kind === "pinheiro-neve") { pine(ctx, ox, oy, true); continue; }
    if (kind === "cacto") {
      const dark = "#3f7a3a", mid = "#54984c", light = "#74b866";
      px(ctx, ox + 13, oy + 14, 7, 48, mid); // coluna
      px(ctx, ox + 13, oy + 14, 2, 48, light);
      px(ctx, ox + 18, oy + 14, 2, 48, dark);
      px(ctx, ox + 14, oy + 11, 5, 4, mid);
      px(ctx, ox + 5, oy + 26, 5, 6, mid); // braço esquerdo
      px(ctx, ox + 5, oy + 18, 5, 10, mid);
      px(ctx, ox + 5, oy + 18, 2, 14, light);
      px(ctx, ox + 9, oy + 30, 5, 4, dark);
      px(ctx, ox + 22, oy + 32, 5, 6, mid); // braço direito
      px(ctx, ox + 22, oy + 24, 5, 10, mid);
      px(ctx, ox + 25, oy + 24, 2, 14, dark);
      px(ctx, ox + 19, oy + 36, 4, 4, dark);
      for (const sx of [15, 17]) px(ctx, ox + sx, oy + 20, 1, 36, dark); // sulcos
      px(ctx, ox + 15, oy + 8, 3, 3, "#e86a8a"); // flor
      px(ctx, ox + 16, oy + 7, 1, 2, "#f6c453");
      continue;
    }
    if (kind === "seca") {
      // árvore seca/inverno: tronco e galhos nus, sem copa
      trunk(ctx, ox, oy, 34, true);
      const c = "#6a5a48", d = "#4e4234";
      px(ctx, ox + 12, oy + 22, 3, 12, c);
      px(ctx, ox + 6, oy + 14, 3, 10, c);
      px(ctx, ox + 2, oy + 8, 3, 8, d);
      px(ctx, ox + 18, oy + 20, 3, 12, c);
      px(ctx, ox + 23, oy + 12, 3, 10, c);
      px(ctx, ox + 27, oy + 6, 3, 8, d);
      px(ctx, ox + 15, oy + 12, 2, 16, c);
      px(ctx, ox + 14, oy + 4, 2, 9, d);
      px(ctx, ox + 8, oy + 10, 6, 2, d);
      px(ctx, ox + 19, oy + 8, 6, 2, d);
      continue;
    }
    trunk(ctx, ox, oy, kind === "salgueiro" ? 30 : 26);
    if (kind === "carvalho") {
      canopy(ctx, ox, oy, "#2f6428", "#4e8a38", "#6fae4e", "#8cc868");
    } else if (kind === "frutifera") {
      canopy(ctx, ox, oy, "#35682c", "#54923e", "#7ab856", "#a4d47a");
      const fruits: [number, number][] = [
        [8, 18], [13, 12], [19, 16], [23, 24], [10, 27],
        [16, 24], [6, 24], [21, 31], [14, 32], [25, 17],
      ];
      fruits.forEach(([fx, fy], i) => {
        px(ctx, ox + fx, oy + fy, 3, 3, i % 3 === 0 ? "#f29a3c" : "#d63c2e");
        px(ctx, ox + fx, oy + fy, 1, 1, "#ffd9a0");
      });
    } else if (kind === "outono") {
      canopy(ctx, ox, oy, "#8a4a1e", "#c46a28", "#e08a34", "#f2b04e");
      const leaves: [number, number][] = [[7, 34], [22, 36], [14, 40], [26, 30]];
      for (const [lx, ly] of leaves) px(ctx, ox + lx, oy + ly, 3, 2, "#d97c2e");
    } else if (kind === "salgueiro") {
      // copa alta + cortina de ramos pendentes (pântano/margem)
      canopy(ctx, ox, oy, "#3f5a30", "#5d7f42", "#7a9a5c", "#9ab878");
      for (let i = 0; i < 9; i++) {
        const sx = ox + 3 + i * 3;
        const len = 16 + ((i * 7) % 12);
        px(ctx, sx, oy + 26, 2, len, i % 2 ? "#4e6a38" : "#6a8a50");
        px(ctx, sx, oy + 26 + len, 2, 3, "#7a9a5c");
      }
    }
  }
}

// ------------------------------------------------------ construções
// Um sprite 85x96 por tipo do catálogo, desenhado em código no
// mesmo atlas: fundação de pedra encaixando no chão, parede com
// textura (tábua/tijolo/pedra/reboco), telhado com beiral,
// cumeeira e telhas, porta com batente/degrau, janelas com
// caixilho e detalhe da função (emblema na fachada + props ao pé:
// barris, caixas, lenha, feno, sacos...). Tipos que não são casa
// (poço, curral, muralha, canais, farol...) têm silhueta própria.
// O renderer usa 1 sprite/obra (antes: 6 sprites esticados do
// tile 32px) — menos draw calls e textura sem esticar.
type WallStyle = "tabuas" | "tijolo" | "pedra" | "reboco";
interface BuildingSpec {
  wall: string; wallDark: string; style: WallStyle;
  roof: string; roofDark: string; roofLight: string;
  accent: string; detail: string;
  awning?: boolean; chimney?: boolean; flag?: boolean; wide?: boolean;
}
const B = (
  wall: string, wallDark: string, style: WallStyle,
  roof: string, roofDark: string, roofLight: string,
  accent: string, detail: string, extra: Partial<BuildingSpec> = {},
): BuildingSpec => ({
  wall, wallDark, style, roof, roofDark, roofLight, accent, detail, ...extra,
});
const WOOD = ["#b98c5e", "#6e5233"] as const;
const PLASTER = ["#e8dcc0", "#b8a888"] as const;
const BRICK = ["#b86850", "#7a4030"] as const;
const STONE = ["#9da2a8", "#565b62"] as const;
const ROOF_RED = ["#c05a34", "#8a3a20", "#d06840"] as const;
const ROOF_BROWN = ["#8a6844", "#5d4630", "#a87e52"] as const;
const ROOF_SLATE = ["#5d6a8a", "#3c465e", "#7a8aaa"] as const;
const ROOF_THATCH = ["#c9a86a", "#96783e", "#e0c184"] as const;
const ROOF_GREEN = ["#4e7d4a", "#33552f", "#6a9c62"] as const;

const BUILDING_SPECS: Record<string, BuildingSpec> = {
  casa: B(...PLASTER, "reboco", ...ROOF_RED, "#7a9a3c", "flor", { chimney: true }),
  lenhadora: B(...WOOD, "tabuas", ...ROOF_THATCH, "#5d7a3a", "lenha"),
  serraria: B(...WOOD, "tabuas", ...ROOF_BROWN, "#8a6a45", "serra", { wide: true }),
  taverna: B(...PLASTER, "reboco", ...ROOF_BROWN, "#a84a6a", "caneca", { chimney: true, awning: true }),
  celeiro: B("#a84a3a", "#6e2f24", "tabuas", ...ROOF_BROWN, "#e8c84a", "feno", { wide: true }),
  armazem: B(...WOOD, "tabuas", ...ROOF_SLATE, "#c9a86a", "caixas", { wide: true }),
  mercado: B(...PLASTER, "reboco", ...ROOF_RED, "#c0392b", "banca", { awning: true, wide: true }),
  quartel: B(...STONE, "pedra", ...ROOF_SLATE, "#8a3a3a", "escudo", { flag: true, wide: true }),
  templo: B("#f2ead2", "#c9bda0", "reboco", ...["#bfa04e", "#8a7434", "#dcc06a"] as const, "#e8b84a", "sol", { wide: true }),
  oficina: B(...BRICK, "tijolo", ...ROOF_BROWN, "#6a6f76", "engrenagem", { chimney: true }),
  hospital: B("#f6f1e2", "#c9bda0", "reboco", ...ROOF_GREEN, "#c0392b", "cruz", { wide: true }),
  biblioteca: B(...BRICK, "tijolo", ...ROOF_SLATE, "#5d6a8a", "livro", { wide: true }),
  queijaria: B(...PLASTER, "reboco", ...ROOF_THATCH, "#e8c84a", "queijo"),
  forja: B(...STONE, "pedra", ...["#4e4e58", "#2e2e36", "#6a6a76"] as const, "#e86a2e", "bigorna", { chimney: true }),
  ferraria: B(...STONE, "pedra", ...["#4e4e58", "#2e2e36", "#6a6a76"] as const, "#e86a2e", "espada", { chimney: true, wide: true }),
  padaria: B(...PLASTER, "reboco", ...ROOF_RED, "#d98a3c", "pao", { chimney: true, awning: true }),
  cervejaria: B(...BRICK, "tijolo", ...ROOF_BROWN, "#c98a2e", "barril", { chimney: true }),
  tecelagem: B(...PLASTER, "reboco", ...ROOF_GREEN, "#7a5aa8", "tecido"),
  joalheria: B(...PLASTER, "reboco", ...ROOF_SLATE, "#2ecc71", "gema", { awning: true }),
  estabulo: B(...WOOD, "tabuas", ...ROOF_THATCH, "#8a6844", "ferradura", { wide: true }),
  fundicao: B(...STONE, "pedra", ...["#4e4e58", "#2e2e36", "#6a6a76"] as const, "#e86a2e", "lingote", { chimney: true, wide: true }),
  "centro-treinamento": B(...WOOD, "tabuas", ...ROOF_RED, "#8a3a3a", "alvo", { flag: true, wide: true }),
  escola: B(...PLASTER, "reboco", ...ROOF_SLATE, "#5d6a8a", "livro", { flag: true }),
  "posto-fronteira": B(...WOOD, "tabuas", ...ROOF_BROWN, "#e8b84a", "escudo", { flag: true }),
  "casa-moeda": B(...STONE, "pedra", ...["#b08d4a", "#7d6230", "#cda85e"] as const, "#f2c14e", "moeda", { wide: true }),
  "fazenda-galpao": B(...WOOD, "tabuas", ...ROOF_THATCH, "#7a9a3c", "trigo", { wide: true }),
  porto: B(...WOOD, "tabuas", ...ROOF_SLATE, "#4f8a94", "ancora", { wide: true }),
};

function shadeHex(hex: string, f: number): string {
  const [r, g, b] = hexRgb(hex);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}
/** Parede com textura: fileiras/juntas conforme o material. */
function wallPanel(
  ctx: Ctx2D, x: number, y: number, w: number, h: number,
  spec: BuildingSpec,
) {
  px(ctx, x, y, w, h, spec.wall);
  px(ctx, x, y, 3, h, shadeHex(spec.wall, 1.12)); // luz esquerda
  px(ctx, x + w - 4, y, 4, h, shadeHex(spec.wall, 0.78)); // sombra direita
  ctx.fillStyle = spec.wallDark;
  ctx.globalAlpha = 0.45;
  if (spec.style === "tabuas") {
    for (let i = x + 7; i < x + w - 2; i += 8) ctx.fillRect(i, y, 1.6, h);
    ctx.fillRect(x, y + h * 0.45, w, 2); // travessa
  } else if (spec.style === "tijolo") {
    for (let j = y + 6; j < y + h; j += 7) ctx.fillRect(x, j, w, 1.6);
    for (let j = y, row = 0; j < y + h; j += 7, row++) {
      for (let i = x + (row % 2) * 8; i < x + w; i += 16) {
        ctx.fillRect(i, j, 1.6, 7);
      }
    }
  } else if (spec.style === "pedra") {
    for (let j = y + 8; j < y + h; j += 9) ctx.fillRect(x, j, w, 2);
    for (let j = y, row = 0; j < y + h; j += 9, row++) {
      for (let i = x + (row % 2) * 10; i < x + w; i += 20) {
        ctx.fillRect(i, j, 2, 9);
      }
    }
  } else { // reboco: vigas de madeira (enxaimel)
    ctx.globalAlpha = 0.8;
    ctx.fillRect(x, y, 4, h);
    ctx.fillRect(x + w - 4, y, 4, h);
    ctx.fillRect(x, y, w, 4);
    ctx.fillRect(x + w / 2 - 2, y, 4, h * 0.5);
  }
  ctx.globalAlpha = 1;
  // fundação de pedra: encaixa a obra no chão
  px(ctx, x - 2, y + h - 7, w + 4, 7, "#7d8288");
  px(ctx, x - 2, y + h - 7, w + 4, 2, "#9da2a8");
  ctx.fillStyle = "#565b62";
  for (let i = x + 4; i < x + w; i += 11) ctx.fillRect(i, y + h - 6, 2, 5);
}
/** Telhado de duas águas em degraus: beiral, telhas, cumeeira. */
function gableRoof(
  ctx: Ctx2D, cx: number, topY: number, w: number, h: number,
  spec: BuildingSpec,
) {
  const steps = 7;
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const rw = w * (0.16 + 0.84 * t);
    const y = topY + t * h;
    px(ctx, cx - rw / 2, y, rw, h / steps + 1, i % 2 ? spec.roof : shadeHex(spec.roof, 0.92));
    px(ctx, cx - rw / 2, y, rw * 0.42, h / steps + 1, spec.roofLight); // luz
    px(ctx, cx + rw * 0.3, y, rw * 0.2, h / steps + 1, spec.roofDark); // sombra
  }
  px(ctx, cx - w * 0.11, topY - 2, w * 0.22, 4, spec.roofDark); // cumeeira
  px(ctx, cx - w / 2 - 2, topY + h - 2, w + 4, 4, spec.roofDark); // beiral
  px(ctx, cx - w / 2 - 2, topY + h + 2, w + 4, 2, "rgba(46,32,20,0.35)");
}
function doorDraw(ctx: Ctx2D, cx: number, baseY: number, w: number, h: number, color = "#5d4630") {
  px(ctx, cx - w / 2 - 2, baseY - h - 2, w + 4, h + 2, "#4a3826"); // batente
  px(ctx, cx - w / 2, baseY - h, w, h, color);
  px(ctx, cx - 1, baseY - h, 2, h, shadeHex(color, 0.7));
  px(ctx, cx - w / 2, baseY - h * 0.55, w, 2, shadeHex(color, 0.75));
  px(ctx, cx + w / 2 - 4, baseY - h * 0.45, 3, 3, "#e8b84a"); // maçaneta
  px(ctx, cx - w / 2 - 4, baseY, w + 8, 3, "#8d9299"); // degrau de pedra
}
function windowDraw(ctx: Ctx2D, x: number, y: number, w: number, h: number, lit = "#ffe9a8") {
  px(ctx, x - 2, y - 2, w + 4, h + 4, "#4a3826");
  px(ctx, x, y, w, h, lit);
  px(ctx, x, y, w, h * 0.4, "#fff6d8");
  px(ctx, x + w / 2 - 1, y, 2, h, "#4a3826");
  px(ctx, x, y + h / 2 - 1, w, 2, "#4a3826");
  px(ctx, x - 3, y + h + 2, w + 6, 3, "#6e5233"); // peitoril
}
/** Emblema da função numa placa redonda sobre a porta. */
function emblem(ctx: Ctx2D, cx: number, cy: number, spec: BuildingSpec) {
  ctx.fillStyle = "#4a3826";
  ctx.beginPath(); ctx.arc(cx, cy, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#f2ead2";
  ctx.beginPath(); ctx.arc(cx, cy, 6.5, 0, Math.PI * 2); ctx.fill();
  const a = spec.accent;
  switch (spec.detail) {
    case "cruz": px(ctx, cx - 1.5, cy - 5, 3, 10, a); px(ctx, cx - 5, cy - 1.5, 10, 3, a); break;
    case "moeda": ctx.fillStyle = a; ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill(); px(ctx, cx - 1, cy - 3, 2, 6, "#8a6a1e"); break;
    case "sol": ctx.fillStyle = a; ctx.beginPath(); ctx.arc(cx, cy, 3.5, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 8; i++) { const t = i * Math.PI / 4; px(ctx, cx + Math.cos(t) * 5 - 1, cy + Math.sin(t) * 5 - 1, 2, 2, a); } break;
    case "livro": px(ctx, cx - 5, cy - 4, 10, 8, a); px(ctx, cx - 1, cy - 4, 2, 8, "#f2ead2"); break;
    case "gema": ctx.fillStyle = a; ctx.beginPath(); ctx.moveTo(cx, cy - 5); ctx.lineTo(cx + 4, cy); ctx.lineTo(cx, cy + 5); ctx.lineTo(cx - 4, cy); ctx.closePath(); ctx.fill(); break;
    case "queijo": ctx.fillStyle = a; ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
      px(ctx, cx - 3, cy - 2, 2, 2, "#c9a83c"); px(ctx, cx + 1, cy + 1, 2, 2, "#c9a83c"); break;
    case "escudo": px(ctx, cx - 4, cy - 5, 8, 7, a); px(ctx, cx - 2, cy + 2, 4, 3, a); px(ctx, cx - 1, cy - 4, 2, 8, "#f2ead2"); break;
    case "alvo": for (const [r, c] of [[5, a], [3.5, "#f2ead2"], [2, a]] as const) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill(); } break;
    case "pao": ctx.fillStyle = a; ctx.beginPath(); ctx.ellipse(cx, cy, 5.5, 3.5, 0, 0, Math.PI * 2); ctx.fill(); px(ctx, cx - 3, cy - 2, 2, 2, "#f2d49a"); px(ctx, cx + 1, cy - 2, 2, 2, "#f2d49a"); break;
    case "caneca": px(ctx, cx - 4, cy - 3, 7, 7, a); px(ctx, cx - 4, cy - 5, 7, 3, "#f6e8bc"); px(ctx, cx + 3, cy - 2, 3, 4, a); break;
    case "ancora": px(ctx, cx - 1, cy - 5, 2, 9, a); px(ctx, cx - 4, cy - 3, 8, 2, a); px(ctx, cx - 5, cy + 2, 3, 3, a); px(ctx, cx + 2, cy + 2, 3, 3, a); break;
    case "ferradura": ctx.strokeStyle = a; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(cx, cy, 4, Math.PI * 0.15, Math.PI * 0.85, true); ctx.stroke(); break;
    case "trigo": px(ctx, cx - 1, cy - 5, 2, 10, a); px(ctx, cx - 4, cy - 4, 3, 3, a); px(ctx, cx + 1, cy - 4, 3, 3, a); px(ctx, cx - 4, cy, 3, 3, a); px(ctx, cx + 1, cy, 3, 3, a); break;
    case "flor": px(ctx, cx - 1, cy, 2, 5, "#4e8a38"); for (const [dx, dy] of [[-3, -3], [1, -3], [-3, 0], [1, 0]] as const) px(ctx, cx + dx, cy + dy, 3, 3, "#e86a8a"); px(ctx, cx - 1, cy - 2, 3, 3, "#f6c453"); break;
    case "engrenagem": ctx.fillStyle = a; ctx.beginPath(); ctx.arc(cx, cy, 4, 0, Math.PI * 2); ctx.fill();
      for (let i = 0; i < 6; i++) { const t = i * Math.PI / 3; px(ctx, cx + Math.cos(t) * 5 - 1, cy + Math.sin(t) * 5 - 1, 2.5, 2.5, a); }
      ctx.fillStyle = "#f2ead2"; ctx.beginPath(); ctx.arc(cx, cy, 1.8, 0, Math.PI * 2); ctx.fill(); break;
    case "bigorna": px(ctx, cx - 5, cy - 3, 10, 3, "#3c3c44"); px(ctx, cx - 2, cy, 4, 3, "#3c3c44"); px(ctx, cx - 4, cy + 3, 8, 2, "#3c3c44"); px(ctx, cx - 1, cy - 5, 2, 2, a); break;
    case "espada": ctx.strokeStyle = "#8d9299"; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(cx - 4, cy + 4); ctx.lineTo(cx + 4, cy - 5); ctx.stroke();
      px(ctx, cx - 5, cy + 1, 4, 2, a); break;
    case "lingote": ctx.fillStyle = a; ctx.beginPath();
      ctx.moveTo(cx - 5, cy + 3); ctx.lineTo(cx - 3, cy - 2); ctx.lineTo(cx + 3, cy - 2);
      ctx.lineTo(cx + 5, cy + 3); ctx.closePath(); ctx.fill(); break;
    case "serra": ctx.fillStyle = "#adb2b8"; ctx.beginPath();
      ctx.moveTo(cx - 5, cy + 2); ctx.lineTo(cx + 3, cy - 3); ctx.lineTo(cx + 5, cy + 2);
      ctx.closePath(); ctx.fill(); px(ctx, cx + 3, cy - 4, 3, 4, a); break;
    case "lenha": for (const [dx, dy] of [[-4, 1], [1, 1], [-1, -3]] as const) {
      ctx.fillStyle = a; ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 2.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#d8b98a"; ctx.beginPath(); ctx.arc(cx + dx, cy + dy, 1.4, 0, Math.PI * 2); ctx.fill(); } break;
    case "caixas": px(ctx, cx - 4, cy - 4, 8, 8, a); px(ctx, cx - 4, cy - 1, 8, 2, "#6e5233"); px(ctx, cx - 1, cy - 4, 2, 8, "#6e5233"); break;
    case "feno": blob(ctx, cx, cy + 2, 6, 4, a); blob(ctx, cx - 1, cy, 4, 3, "#f2d49a"); break;
    case "banca": for (let i = 0; i < 3; i++) px(ctx, cx - 6 + i * 4, cy - 4, 4, 4, i % 2 ? "#f2ead2" : a);
      px(ctx, cx - 5, cy + 1, 10, 4, "#8a6844"); break;
    case "tecido": for (let i = 0; i < 3; i++) px(ctx, cx - 5, cy - 4 + i * 3, 10, 2, i % 2 ? "#f2ead2" : a); break;
    case "barril": px(ctx, cx - 4, cy - 5, 8, 10, "#8a6844");
      px(ctx, cx - 4, cy - 2, 8, 2, "#4a3826"); px(ctx, cx - 4, cy + 2, 8, 2, "#4a3826"); break;
    default: px(ctx, cx - 3, cy - 3, 6, 6, a); // losango genérico
  }
}
/** Props ao pé da parede, conforme a função. */
function props(ctx: Ctx2D, ox: number, baseY: number, spec: BuildingSpec) {
  const barrel = (x: number) => {
    px(ctx, x, baseY - 11, 9, 11, "#8a6844");
    px(ctx, x, baseY - 11, 9, 2, "#a87e52");
    px(ctx, x, baseY - 7, 9, 2, "#4a3826");
    px(ctx, x, baseY - 3, 9, 2, "#4a3826");
  };
  const crate = (x: number, y: number, s = 10) => {
    px(ctx, x, y - s, s, s, "#b98c5e");
    px(ctx, x, y - s, s, 2, "#6e5233"); px(ctx, x, y - 2, s, 2, "#6e5233");
    px(ctx, x, y - s, 2, s, "#6e5233"); px(ctx, x + s - 2, y - s, 2, s, "#6e5233");
  };
  const logs = (x: number) => {
    for (const [dx, dy] of [[0, 0], [7, 0], [14, 0], [3, -6], [10, -6]] as const) {
      ctx.fillStyle = "#7d5f3c"; ctx.beginPath();
      ctx.arc(x + dx + 3, baseY - 3 + dy, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#d8b98a"; ctx.beginPath();
      ctx.arc(x + dx + 3, baseY - 3 + dy, 2, 0, Math.PI * 2); ctx.fill();
    }
  };
  const hay = (x: number) => {
    blob(ctx, x + 8, baseY - 5, 9, 6, "#e0c184");
    blob(ctx, x + 7, baseY - 7, 6, 4, "#c9a86a");
  };
  const sacks = (x: number) => {
    blob(ctx, x + 5, baseY - 5, 5, 6, "#cbb894");
    blob(ctx, x + 13, baseY - 4, 5, 5, "#b8a888");
    px(ctx, x + 3, baseY - 12, 4, 3, "#8a7a68");
  };
  switch (spec.detail) {
    case "lenha": case "serra": logs(ox + 2); break;
    case "barril": case "caneca": barrel(ox + 3); barrel(ox + 70); break;
    case "caixas": crate(ox + 2, baseY); crate(ox + 4, baseY - 10, 8); crate(ox + 72, baseY); break;
    case "feno": case "ferradura": hay(ox + 1); break;
    case "trigo": case "pao": sacks(ox + 2); break;
    case "bigorna": case "espada": case "lingote": case "engrenagem":
      px(ctx, ox + 3, baseY - 6, 12, 4, "#3c3c44"); px(ctx, ox + 6, baseY - 10, 6, 4, "#565662");
      px(ctx, ox + 70, baseY - 8, 10, 8, "#6a6f76"); break;
    case "banca": crate(ox + 1, baseY); crate(ox + 73, baseY); hay(ox + 60); break;
    case "flor": // canteiro
      px(ctx, ox + 2, baseY - 4, 14, 4, "#5d4028");
      for (let i = 0; i < 4; i++) px(ctx, ox + 4 + i * 4, baseY - 8, 3, 4, i % 2 ? "#e86a8a" : "#f6c453");
      break;
    default: barrel(ox + 72); break;
  }
}
/** Casa genérica polida (a maioria dos tipos). */
function houseDraw(ctx: Ctx2D, ox: number, oy: number, spec: BuildingSpec) {
  const baseY = oy + 90;
  const w = spec.wide ? 68 : 60;
  const x = ox + (BUILDING_W - w) / 2;
  const wallY = oy + 46, wallH = baseY - wallY;
  // sombra de contato
  ctx.fillStyle = "rgba(30,40,20,0.30)";
  ctx.beginPath(); ctx.ellipse(ox + 42, baseY + 2, w * 0.58, 5, 0, 0, Math.PI * 2); ctx.fill();
  wallPanel(ctx, x, wallY, w, wallH, spec);
  if (spec.chimney) {
    px(ctx, x + w - 16, oy + 12, 9, 22, "#8d9299");
    px(ctx, x + w - 18, oy + 10, 13, 4, "#6a6f76");
    ctx.fillStyle = "rgba(240,240,240,0.55)";
    ctx.beginPath(); ctx.arc(x + w - 11, oy + 7, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + w - 8, oy + 4, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  gableRoof(ctx, ox + 42, oy + 14, w + 12, 34, spec);
  if (spec.flag) {
    px(ctx, ox + 41, oy + 2, 2.5, 14, "#5d4630");
    ctx.fillStyle = spec.accent;
    ctx.beginPath();
    ctx.moveTo(ox + 43, oy + 2); ctx.lineTo(ox + 56, oy + 6);
    ctx.lineTo(ox + 43, oy + 10); ctx.closePath(); ctx.fill();
  }
  if (spec.awning) { // toldo listrado da loja
    for (let i = 0; i < 6; i++) {
      px(ctx, x + 4 + i * ((w - 8) / 6), wallY + 12, (w - 8) / 6, 7,
        i % 2 ? "#f2ead2" : spec.accent);
    }
    px(ctx, x + 4, wallY + 19, w - 8, 2, "rgba(46,32,20,0.35)");
  }
  const bigDoor = ["celeiro", "estabulo", "armazem", "fazenda-galpao"]
    .includes(spec.detail) || spec.detail === "feno";
  doorDraw(ctx, ox + 42, baseY, bigDoor ? 20 : 14, bigDoor ? 30 : 26,
    bigDoor ? "#7a4a3a" : "#5d4630");
  if (bigDoor) { // X de celeiro nas folhas
    ctx.strokeStyle = "#e8dcc0"; ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(ox + 33, baseY - 29); ctx.lineTo(ox + 51, baseY - 2);
    ctx.moveTo(ox + 51, baseY - 29); ctx.lineTo(ox + 33, baseY - 2);
    ctx.stroke();
  }
  windowDraw(ctx, x + 7, wallY + (spec.awning ? 24 : 10), 10, 11);
  windowDraw(ctx, x + w - 17, wallY + (spec.awning ? 24 : 10), 10, 11);
  emblem(ctx, ox + 42, wallY + 9, spec);
  props(ctx, ox, baseY, spec);
}
/** Silhuetas próprias dos tipos que não são casa. */
function specialDraw(ctx: Ctx2D, ox: number, oy: number, type: string): boolean {
  const baseY = oy + 90;
  const cx = ox + 42;
  const shadow = (rw: number) => {
    ctx.fillStyle = "rgba(30,40,20,0.30)";
    ctx.beginPath(); ctx.ellipse(cx, baseY + 2, rw, 5, 0, 0, Math.PI * 2); ctx.fill();
  };
  const stoneSpec = B(...STONE, "pedra", ...ROOF_BROWN, "#e8b84a", "sol");
  switch (type) {
    case "poco": { // poço: anel de pedra, telhadinho, balde
      shadow(26);
      px(ctx, cx - 20, baseY - 20, 40, 20, "#8d9299");
      px(ctx, cx - 20, baseY - 20, 40, 4, "#adb2b8");
      for (let i = -16; i < 18; i += 9) px(ctx, cx + i, baseY - 15, 2, 13, "#565b62");
      px(ctx, cx - 14, baseY - 24, 28, 6, "#2f6a8a"); // água
      px(ctx, cx - 24, baseY - 52, 5, 34, "#6e5233");
      px(ctx, cx + 19, baseY - 52, 5, 34, "#6e5233");
      gableRoof(ctx, cx, oy + 26, 58, 18, B(...WOOD, "tabuas", ...ROOF_RED, "#fff", "sol"));
      px(ctx, cx - 1, baseY - 46, 2, 14, "#4a3826");
      px(ctx, cx - 6, baseY - 34, 12, 10, "#8a6844"); // balde
      px(ctx, cx - 6, baseY - 34, 12, 3, "#4fb0e0");
      return true;
    }
    case "barril-chuva": case "cisterna-chuva": {
      shadow(30);
      const n = type === "barril-chuva" ? 3 : 0;
      for (let i = 0; i < n; i++) {
        const bx = cx - 30 + i * 21;
        px(ctx, bx, baseY - 34, 19, 34, "#8a6844");
        px(ctx, bx, baseY - 34, 5, 34, "#a87e52");
        px(ctx, bx, baseY - 26, 19, 3, "#4a3826");
        px(ctx, bx, baseY - 12, 19, 3, "#4a3826");
        px(ctx, bx + 1, baseY - 37, 17, 4, "#4fb0e0"); // água no topo
      }
      if (type === "cisterna-chuva") { // cisterna de pedra com tampa e cano
        px(ctx, cx - 26, baseY - 40, 52, 40, "#8d9299");
        px(ctx, cx - 26, baseY - 40, 52, 5, "#adb2b8");
        for (let i = -20; i < 24; i += 11) px(ctx, cx + i, baseY - 34, 2, 30, "#565b62");
        px(ctx, cx - 16, baseY - 48, 32, 9, "#6e5233");
        px(ctx, cx + 26, baseY - 30, 8, 4, "#565b62");
        px(ctx, cx + 30, baseY - 26, 4, 12, "#4fb0e0");
      }
      return true;
    }
    case "patio": case "caixa-entregas": { // pilhas de caixas/sacos
      shadow(36);
      px(ctx, ox + 6, baseY - 4, 73, 5, "#8a6a45"); // estrado
      const crate = (x: number, y: number, s: number) => {
        px(ctx, x, y - s, s, s, "#b98c5e");
        px(ctx, x, y - s, s, 2.5, "#6e5233"); px(ctx, x, y - 2.5, s, 2.5, "#6e5233");
        px(ctx, x, y - s, 2.5, s, "#6e5233"); px(ctx, x + s - 2.5, y - s, 2.5, s, "#6e5233");
      };
      crate(ox + 8, baseY - 4, 24); crate(ox + 13, baseY - 28, 18);
      crate(ox + 36, baseY - 4, 20);
      blob(ctx, ox + 66, baseY - 10, 10, 9, "#cbb894");
      blob(ctx, ox + 62, baseY - 22, 8, 7, "#b8a888");
      if (type === "caixa-entregas") {
        px(ctx, ox + 40, oy + 30, 4, 34, "#6e5233");
        px(ctx, ox + 30, oy + 22, 24, 16, "#8a6844");
        px(ctx, ox + 28, oy + 18, 28, 6, "#a84a2a");
        px(ctx, ox + 38, oy + 27, 8, 6, "#f2ead2"); // carta
      }
      return true;
    }
    case "pedreira": { // frente de pedra com blocos e andaime
      shadow(38);
      ctx.fillStyle = "#7d8288";
      ctx.beginPath();
      ctx.moveTo(ox + 6, baseY); ctx.lineTo(ox + 14, oy + 34);
      ctx.lineTo(ox + 38, oy + 20); ctx.lineTo(ox + 62, oy + 30);
      ctx.lineTo(ox + 79, baseY); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#9da2a8";
      ctx.beginPath();
      ctx.moveTo(ox + 14, oy + 34); ctx.lineTo(ox + 38, oy + 20);
      ctx.lineTo(ox + 48, oy + 44); ctx.lineTo(ox + 24, baseY);
      ctx.lineTo(ox + 6, baseY); ctx.closePath(); ctx.fill();
      px(ctx, ox + 30, oy + 40, 18, 14, "#565b62"); // corte
      px(ctx, ox + 8, baseY - 14, 16, 14, "#adb2b8"); // bloco cortado
      px(ctx, ox + 58, baseY - 12, 15, 12, "#9da2a8");
      px(ctx, ox + 60, baseY - 22, 13, 10, "#adb2b8");
      px(ctx, ox + 66, oy + 26, 4, 44, "#6e5233"); // guindaste
      px(ctx, ox + 48, oy + 24, 24, 4, "#6e5233");
      px(ctx, ox + 50, oy + 28, 2, 16, "#4a3826");
      px(ctx, ox + 44, oy + 44, 14, 10, "#8d9299");
      return true;
    }
    case "canais": case "aqueduto": { // água correndo em pedra
      shadow(38);
      if (type === "canais") {
        px(ctx, ox + 4, baseY - 26, 77, 26, "#7a9a5c");
        px(ctx, ox + 4, baseY - 20, 77, 14, "#4fb0e0");
        px(ctx, ox + 4, baseY - 20, 77, 3, "#bdeaf7");
        for (let i = 0; i < 5; i++) px(ctx, ox + 10 + i * 16, baseY - 12, 9, 2.5, "#ffffff");
        px(ctx, ox + 4, baseY - 26, 77, 4, "#8d9299");
        px(ctx, ox + 4, baseY - 6, 77, 4, "#8d9299");
      } else {
        for (const ax of [ox + 8, ox + 38, ox + 66]) {
          px(ctx, ax, oy + 40, 10, 50, "#9da2a8");
          px(ctx, ax, oy + 40, 3, 50, "#adb2b8");
        }
        px(ctx, ox + 2, oy + 30, 81, 12, "#8d9299");
        px(ctx, ox + 2, oy + 30, 81, 4, "#4fb0e0");
        px(ctx, ox + 2, oy + 42, 81, 3, "#565b62");
        for (let i = 0; i < 4; i++) px(ctx, ox + 8 + i * 20, oy + 31, 10, 2, "#bdeaf7");
      }
      return true;
    }
    case "muralha": case "portao-muralha": {
      shadow(40);
      wallPanel(ctx, ox + 4, oy + 44, 77, 46, stoneSpec);
      for (let i = 0; i < 6; i++) px(ctx, ox + 6 + i * 13, oy + 34, 9, 12, "#8d9299");
      px(ctx, ox + 4, oy + 44, 77, 4, "#adb2b8");
      if (type === "portao-muralha") {
        px(ctx, cx - 17, baseY - 38, 34, 38, "#3c3226"); // vão
        px(ctx, cx - 15, baseY - 36, 14, 36, "#6e5233"); // folhas
        px(ctx, cx + 1, baseY - 36, 14, 36, "#5d4630");
        px(ctx, cx - 15, baseY - 26, 30, 3, "#3c3c44");
        px(ctx, cx - 15, baseY - 12, 30, 3, "#3c3c44");
        px(ctx, cx - 20, baseY - 44, 40, 7, "#6a6f76"); // verga
        emblem(ctx, cx, oy + 52, B(...STONE, "pedra", ...ROOF_RED, "#e8b84a", "escudo"));
      } else {
        px(ctx, ox + 12, oy + 58, 5, 12, "#3c3226"); // seteiras
        px(ctx, ox + 66, oy + 58, 5, 12, "#3c3226");
      }
      return true;
    }
    case "estufa": { // vidro com armação e plantas dentro
      shadow(36);
      px(ctx, ox + 10, oy + 44, 65, 46, "rgba(170,220,230,0.75)");
      ctx.fillStyle = "#4e8a38";
      for (let i = 0; i < 5; i++) blob(ctx, ox + 20 + i * 12, baseY - 12, 7, 10, i % 2 ? "#5d9c44" : "#3f7830");
      gableRoof(ctx, cx, oy + 16, 74, 30,
        B("#cfe8ec", "#8ab8c0", "reboco", "#a8d4dc", "#6a9aa4", "#dff2f5", "#fff", "sol"));
      ctx.strokeStyle = "#5d7a72"; ctx.lineWidth = 2.5;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath(); ctx.moveTo(ox + 10 + i * 16, oy + 44);
        ctx.lineTo(ox + 10 + i * 16, baseY); ctx.stroke();
      }
      px(ctx, ox + 8, baseY - 6, 69, 6, "#7d8288");
      doorDraw(ctx, cx, baseY, 13, 24, "#5d7a72");
      return true;
    }
    case "curral": { // cerca redonda, feno, cocho (animais vêm do renderer)
      shadow(38);
      ctx.fillStyle = "#b08d5a";
      ctx.beginPath(); ctx.ellipse(cx, baseY - 14, 38, 17, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#c9a86a";
      ctx.beginPath(); ctx.ellipse(cx, baseY - 16, 33, 14, 0, 0, Math.PI * 2); ctx.fill();
      blob(ctx, ox + 24, baseY - 18, 10, 7, "#e0c184"); // feno
      px(ctx, ox + 52, baseY - 16, 20, 7, "#6e5233"); // cocho
      px(ctx, ox + 54, baseY - 18, 16, 4, "#4fb0e0");
      for (let i = 0; i <= 8; i++) { // postes da cerca (frente)
        const t = i / 8, a = Math.PI * (0.08 + 0.84 * t);
        const x = cx + Math.cos(a) * 38, y = baseY - 14 + Math.sin(a) * 16;
        px(ctx, x - 2.5, y - 15, 5, 17, "#6e5233");
        px(ctx, x - 2.5, y - 15, 2, 17, "#8a6a45");
      }
      ctx.strokeStyle = "#a87e52"; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.ellipse(cx, baseY - 22, 38, 16, 0, Math.PI * 0.05, Math.PI * 0.95); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(cx, baseY - 14, 38, 16, 0, Math.PI * 0.05, Math.PI * 0.95); ctx.stroke();
      return true;
    }
    case "torre": case "farol": {
      shadow(24);
      const tw = type === "torre" ? 40 : 34;
      const x = cx - tw / 2;
      if (type === "farol") {
        for (let i = 0; i < 5; i++) {
          px(ctx, x + i * 1.2, oy + 30 + i * 12, tw - i * 2.4, 12,
            i % 2 ? "#f2ead2" : "#c0392b");
        }
        px(ctx, cx - 13, oy + 18, 26, 14, "#3c3c44"); // lanterna
        px(ctx, cx - 9, oy + 21, 18, 8, "#ffe9a8");
        gableRoof(ctx, cx, oy + 4, 34, 15, B(...STONE, "pedra", ...ROOF_RED, "#fff", "sol"));
        ctx.fillStyle = "rgba(255,233,168,0.35)";
        ctx.beginPath(); ctx.moveTo(cx + 10, oy + 25);
        ctx.lineTo(ox + 84, oy + 12); ctx.lineTo(ox + 84, oy + 40);
        ctx.closePath(); ctx.fill();
      } else {
        wallPanel(ctx, x, oy + 34, tw, baseY - oy - 34, stoneSpec);
        px(ctx, x - 4, oy + 26, tw + 8, 10, "#8d9299"); // ameias
        for (let i = 0; i < 4; i++) px(ctx, x - 3 + i * 12, oy + 18, 8, 10, "#7d8288");
        gableRoof(ctx, cx, oy + 2, 46, 20, B(...STONE, "pedra", ...ROOF_RED, "#fff", "sol"));
        windowDraw(ctx, cx - 5, oy + 44, 10, 13);
      }
      doorDraw(ctx, cx, baseY, 13, 24);
      return true;
    }
    case "moinho": { // torre + pás em X
      shadow(28);
      const spec = B(...PLASTER, "reboco", ...ROOF_BROWN, "#fff", "sol");
      wallPanel(ctx, cx - 19, oy + 38, 38, baseY - oy - 38, spec);
      gableRoof(ctx, cx, oy + 20, 46, 20, spec);
      doorDraw(ctx, cx, baseY, 13, 24);
      windowDraw(ctx, cx - 5, oy + 52, 10, 11);
      ctx.strokeStyle = "#6e5233"; ctx.lineWidth = 4;
      for (const [dx, dy] of [[-26, -26], [26, -26], [-26, 26], [26, 26]] as const) {
        ctx.beginPath(); ctx.moveTo(cx, oy + 30);
        ctx.lineTo(cx + dx, oy + 30 + dy); ctx.stroke();
        // lâmina de lona na ponta do braço, deslocada p/ o lado
        for (let i = 2; i <= 3; i++) {
          const bx = cx + (dx * i) / 3 - Math.sign(dy) * 4;
          const by = oy + 30 + (dy * i) / 3 + Math.sign(dx) * 4;
          px(ctx, bx - 4, by - 4, 8, 8, "#f2ead2");
          px(ctx, bx - 4, by - 4, 8, 2.5, "#d8cbb2");
        }
      }
      ctx.fillStyle = "#4a3826";
      ctx.beginPath(); ctx.arc(cx, oy + 30, 5, 0, Math.PI * 2); ctx.fill();
      return true;
    }
    case "espantalho": {
      shadow(20);
      px(ctx, cx - 2, oy + 34, 4, 56, "#6e5233");
      px(ctx, cx - 24, oy + 44, 48, 4, "#6e5233");
      px(ctx, cx - 13, oy + 40, 26, 26, "#7a9a3c"); // camisa
      px(ctx, cx - 24, oy + 42, 12, 10, "#7a9a3c");
      px(ctx, cx + 12, oy + 42, 12, 10, "#7a9a3c");
      for (const hx of [cx - 26, cx + 22]) px(ctx, hx, oy + 46, 6, 8, "#e0c184"); // palha
      ctx.fillStyle = "#e8c98a";
      ctx.beginPath(); ctx.arc(cx, oy + 30, 10, 0, Math.PI * 2); ctx.fill();
      px(ctx, cx - 14, oy + 20, 28, 4, "#c9a86a"); // chapéu
      px(ctx, cx - 8, oy + 12, 16, 9, "#c9a86a");
      px(ctx, cx - 5, oy + 28, 3, 3, "#3c3226");
      px(ctx, cx + 3, oy + 28, 3, 3, "#3c3226");
      blob(ctx, cx, baseY - 4, 16, 5, "#e0c184");
      return true;
    }
    case "composteira": {
      shadow(30);
      px(ctx, cx - 28, baseY - 30, 56, 30, "#6e5233");
      for (let i = 0; i < 5; i++) px(ctx, cx - 28 + i * 12, baseY - 30, 5, 30, "#8a6a45");
      px(ctx, cx - 28, baseY - 30, 56, 5, "#4a3826");
      blob(ctx, cx, baseY - 32, 24, 10, "#4e6a38"); // monte orgânico
      blob(ctx, cx - 8, baseY - 38, 12, 7, "#5d7f42");
      for (const [dx, dy, c] of [[-14, -36, "#e86a2e"], [4, -40, "#c0392b"], [14, -34, "#e8c84a"]] as const) {
        px(ctx, cx + dx, baseY + dy, 5, 5, c);
      }
      px(ctx, cx + 24, baseY - 44, 4, 30, "#8a6a45"); // pá
      px(ctx, cx + 21, baseY - 50, 10, 8, "#6a6f76");
      return true;
    }
    case "colmeia": {
      shadow(28);
      for (const [hx, s] of [[cx - 26, 1], [cx - 2, 1.15], [cx + 20, 0.9]] as const) {
        for (let i = 0; i < 4; i++) {
          const w = (22 - i * 3) * s;
          px(ctx, hx + 11 * s - w / 2, baseY - 12 - i * 10 * s, w, 10 * s,
            i % 2 ? "#e8b84a" : "#d9a83c");
        }
        px(ctx, hx + 8 * s, baseY - 16 * s, 6, 5, "#4a3826"); // entrada
      }
      for (const [dx, dy] of [[-30, -58], [-6, -66], [18, -56], [30, -44]] as const) {
        px(ctx, cx + dx, baseY + dy, 4, 3, "#f2c14e"); // abelhas
        px(ctx, cx + dx + 1, baseY + dy - 2, 2, 2, "#ffffff");
      }
      return true;
    }
    case "praca-fonte": {
      shadow(38);
      ctx.fillStyle = "#8d9299";
      ctx.beginPath(); ctx.ellipse(cx, baseY - 12, 38, 16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#4fb0e0";
      ctx.beginPath(); ctx.ellipse(cx, baseY - 14, 32, 12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#bdeaf7";
      ctx.beginPath(); ctx.ellipse(cx - 8, baseY - 17, 16, 5, 0, 0, Math.PI * 2); ctx.fill();
      px(ctx, cx - 4, baseY - 44, 8, 32, "#9da2a8"); // coluna
      ctx.fillStyle = "#adb2b8";
      ctx.beginPath(); ctx.ellipse(cx, baseY - 44, 15, 6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(189,234,247,0.9)"; ctx.lineWidth = 2.5;
      for (const dx of [-13, -6, 6, 13]) {
        ctx.beginPath(); ctx.moveTo(cx, baseY - 52);
        ctx.quadraticCurveTo(cx + dx, baseY - 58, cx + dx * 1.6, baseY - 18);
        ctx.stroke();
      }
      px(ctx, cx - 2, baseY - 58, 4, 10, "#6a6f76");
      return true;
    }
    default:
      return false;
  }
}
function paintBuildings(ctx: Ctx2D): void {
  for (const type of BUILDING_TYPES) {
    const f = buildingFrame(type);
    if (specialDraw(ctx, f.x, f.y, type)) continue;
    const spec = BUILDING_SPECS[type]
      ?? B(...PLASTER, "reboco", ...ROOF_RED, "#7a9a3c", "flor");
    houseDraw(ctx, f.x, f.y, spec);
  }
}

function utilFrame(kind: UtilKind): Rectangle {
  const i = UTIL[kind];
  return new Rectangle(
    (i % ATLAS_COLS) * TILE_PX,
    Math.floor(i / ATLAS_COLS) * TILE_PX,
    TILE_PX, TILE_PX,
  );
}

/**
 * Pinta o atlas inteiro num canvas 2D. Exportado para o bake de
 * chunk desenhar tiles com drawImage a partir do mesmo canvas
 * (sem reler pixel a pixel) e para testes/preview fora do Pixi.
 */
export function paintAtlasCanvas(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Tiles: pixel a pixel via ImageData (uma vez, na partida).
  const img = ctx.createImageData(ATLAS_W, TILE_PX * 2);
  TILE_KINDS.forEach((kind, i) => {
    const ox = (i % ATLAS_COLS) * TILE_PX;
    const oy = Math.floor(i / ATLAS_COLS) * TILE_PX;
    for (let py = 0; py < TILE_PX; py++) {
      for (let px = 0; px < TILE_PX; px++) {
        const [r, g, b] = tilePixel(kind, px, py);
        const o = ((oy + py) * ATLAS_W + ox + px) * 4;
        img.data[o] = r;
        img.data[o + 1] = g;
        img.data[o + 2] = b;
        img.data[o + 3] = 255;
      }
    }
  });
  ctx.putImageData(img, 0, 0);

  const cell = (kind: UtilKind) => {
    const f = utilFrame(kind);
    return { x: f.x, y: f.y };
  };

  // Branco chapado (tint faz o resto).
  let c = cell("white");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Sombra elíptica macia.
  c = cell("shadow");
  let grad = ctx.createRadialGradient(
    c.x + 16, c.y + 16, 2, c.x + 16, c.y + 16, 15,
  );
  grad.addColorStop(0, "rgba(20,14,8,0.55)");
  grad.addColorStop(0.7, "rgba(20,14,8,0.28)");
  grad.addColorStop(1, "rgba(20,14,8,0)");
  ctx.save();
  ctx.translate(c.x + 16, c.y + 16);
  ctx.scale(1, 0.45);
  ctx.translate(-(c.x + 16), -(c.y + 16));
  ctx.fillStyle = grad;
  ctx.fillRect(c.x, c.y - 16, TILE_PX, TILE_PX * 2);
  ctx.restore();

  // Brilho radial (tocha/sol): centro quente, borda some.
  c = cell("glow");
  grad = ctx.createRadialGradient(c.x + 16, c.y + 16, 1, c.x + 16, c.y + 16, 16);
  grad.addColorStop(0, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.35, "rgba(255,255,255,0.45)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Névoa SEM nuvens: degradê radial suave e uniforme (nada de
  // manchas/lóbulos). O renderer assa o degradê por chunk a partir
  // do campo de distância das áreas desbloqueadas; esta célula é o
  // placeholder/gradiente base de mesma cor.
  c = cell("fog");
  grad = ctx.createRadialGradient(c.x + 16, c.y + 16, 2, c.x + 16, c.y + 16, 23);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.7, "rgba(255,255,255,0.92)");
  grad.addColorStop(1, "rgba(255,255,255,0.78)");
  ctx.fillStyle = grad;
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Disco macio (partícula).
  c = cell("disc");
  grad = ctx.createRadialGradient(c.x + 16, c.y + 16, 4, c.x + 16, c.y + 16, 15);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.75, "rgba(255,255,255,0.85)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Faísca em losango.
  c = cell("spark");
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(c.x + 16, c.y + 3);
  ctx.lineTo(c.x + 20, c.y + 16);
  ctx.lineTo(c.x + 16, c.y + 29);
  ctx.lineTo(c.x + 12, c.y + 16);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  ctx.moveTo(c.x + 3, c.y + 16);
  ctx.lineTo(c.x + 16, c.y + 12);
  ctx.lineTo(c.x + 29, c.y + 16);
  ctx.lineTo(c.x + 16, c.y + 20);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  paintTrees(ctx);
  paintBuildings(ctx);
  return canvas;
}

export interface TileAtlas {
  /** Canvas fonte (bake de chunk desenha daqui). */
  canvas: HTMLCanvasElement;
  /** Textura do atlas inteiro. */
  texture: Texture;
  /** Sub-textura por tile (mesma fonte: batching preservado). */
  tiles: Record<TileKind, Texture>;
  /** Sub-texturas utilitárias (branco/sombra/brilho/névoa/...). */
  util: Record<UtilKind, Texture>;
  /** Árvores blocadas detalhadas (mesma fonte: lote preservado). */
  trees: Record<TreeKind, Texture>;
  /** Construções por tipo do catálogo (mesma fonte: 1 sprite/obra). */
  buildings: Record<string, Texture>;
  destroy(): void;
}

/**
 * Cria o atlas Pixi: nearest (pixel blocado nítido, identidade
 * Minecraft/Terraria aprovada), mipmap p/ minificar no zoom out
 * sem cintilar, clamp-to-edge (sem sangria entre células vizinhas
 * além do mipmap — o bake de chunk usa o canvas, não UV repetido).
 */
export function createTileAtlas(): TileAtlas {
  const canvas = paintAtlasCanvas();
  const source = new CanvasSource({
    resource: canvas,
    scaleMode: "nearest",
    autoGenerateMipmaps: true,
    maxAnisotropy: 2,
    addressMode: "clamp-to-edge",
    alphaMode: "premultiply-alpha-on-upload",
  });
  const texture = new Texture({ source });
  const tiles = {} as Record<TileKind, Texture>;
  for (const kind of TILE_KINDS) {
    tiles[kind] = new Texture({ source, frame: tileFrame(kind) });
  }
  const util = {} as Record<UtilKind, Texture>;
  (Object.keys(UTIL) as UtilKind[]).forEach((kind) => {
    util[kind] = new Texture({ source, frame: utilFrame(kind) });
  });
  const trees = {} as Record<TreeKind, Texture>;
  for (const kind of TREE_KINDS) {
    trees[kind] = new Texture({ source, frame: treeFrame(kind) });
  }
  const buildings: Record<string, Texture> = {};
  for (const type of BUILDING_TYPES) {
    buildings[type] = new Texture({ source, frame: buildingFrame(type) });
  }
  return {
    canvas,
    texture,
    tiles,
    util,
    trees,
    buildings,
    destroy() {
      for (const t of Object.values(tiles)) t.destroy(false);
      for (const t of Object.values(util)) t.destroy(false);
      for (const t of Object.values(trees)) t.destroy(false);
      for (const t of Object.values(buildings)) t.destroy(false);
      texture.destroy(true);
    },
  };
}

/** Cor base (tom 0) de um tile como número Pixi — p/ placeholder/tint. */
export function tileBaseColor(kind: TileKind): number {
  return parseInt(TILE_TONES[kind][0].slice(1), 16);
}

// ------------------------------------- bioma (worldgen) -> apresentação
// O bioma quem decide é o worldgen fino (climateAt/biomeAt/riverAt
// de src/rewrite/worldgen.ts, port fiel do Rust): aqui só traduzimos o
// bioma já decidido p/ tile/árvore do atlas. Nenhuma fórmula de
// clima/bioma mora neste arquivo — apresentação nunca diverge da
// regra porque lê a mesma fonte.

export type WorldgenBiome =
  | "planicie" | "floresta" | "pantano" | "deserto"
  | "tundra" | "montanha" | "costa" | "oceano";

export interface BiomeClimate { elev: number; moisture: number; temp: number }

/**
 * Tile + árvore de um ponto, dado o bioma do worldgen.
 * `h` = hash determinístico do tile (0..1) p/ variação/minério;
 * `season` 0..3 (3 = inverno, só salpica neve visual);
 * `nearHome` libera frutífera no pomar da capital.
 */
export function tileForBiome(
  biome: WorldgenBiome, climate: BiomeClimate,
  season: number, h: number, nearHome = false,
): { kind: TileKind; tree: TreeKind | null } {
  switch (biome) {
    case "oceano":
      // mar do worldgen; inverno gelado só salpica gelo visual
      return {
        kind: season === 3 && climate.temp < 0.25 && h > 0.62 ? "neve" : "agua",
        tree: null,
      };
    case "costa":
      return { kind: "areia", tree: h < 0.02 ? "carvalho" : null };
    case "montanha": {
      const kind: TileKind = climate.elev >= 0.86
        ? (h > 0.45 ? "neve" : "pedregulho")
        : h > 0.965 ? "esmeralda" : h > 0.93 ? "ouro" : "pedra";
      return {
        kind,
        tree: climate.elev < 0.8 && h < 0.1 ? "pinheiro" : null,
      };
    }
    case "tundra":
      return { kind: "neve", tree: h < 0.3 ? "pinheiro-neve" : null };
    case "pantano":
      return { kind: "pantano", tree: h < 0.3 ? "salgueiro" : null };
    case "deserto":
      return { kind: "deserto", tree: h < 0.055 ? "cacto" : null };
    case "floresta": {
      const kind: TileKind = season === 3 && h > 0.88 ? "neve" : "grama";
      let tree: TreeKind | null = null;
      if (h < 0.55) {
        tree = season === 2 ? (h < 0.42 ? "outono" : "pinheiro")
          : season === 3 ? (h < 0.3 ? "pinheiro-neve" : "seca")
            : h < 0.21 ? "pinheiro" : "carvalho";
      }
      return { kind, tree };
    }
    case "planicie":
    default: {
      const kind: TileKind = season === 3 && h > 0.9 ? "neve"
        : season === 2 && h > 0.82 ? "terra" : "grama";
      let tree: TreeKind | null = null;
      if (h < 0.09) {
        tree = season === 3 ? "seca"
          : season === 2 ? "outono"
            : nearHome && h < 0.05 ? "frutifera" : "carvalho";
      } else if (nearHome && season !== 3 && h > 0.965) {
        tree = "frutifera"; // pomar espontâneo perto da capital
      }
      return { kind, tree };
    }
  }
}
