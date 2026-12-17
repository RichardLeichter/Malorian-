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
const ATLAS_ROWS = 5;
export const ATLAS_W = ATLAS_COLS * TILE_PX;
export const ATLAS_H = ATLAS_ROWS * TILE_PX;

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
  return {
    canvas,
    texture,
    tiles,
    util,
    trees,
    destroy() {
      for (const t of Object.values(tiles)) t.destroy(false);
      for (const t of Object.values(util)) t.destroy(false);
      for (const t of Object.values(trees)) t.destroy(false);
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
