// Atlas único da reescrita do Maloria (Rust + PixiJS).
//
// Direção visual do MUNDO (terreno, água, árvores e utilitários de
// ambiente): sensação de aventura blocada e dramática — blocos com
// volume, luz quente vindo do canto superior esquerdo, sombras
// frias e profundas no canto oposto, cores saturadas e silhuetas
// legíveis de longe. Arte 100% nossa, desenhada em código neste
// arquivo; nenhum asset externo é copiado ou embutido.
//
// Escopo preservado por decisão do Richard: construções/reinos e
// NPCs mantêm EXATAMENTE as texturas atuais. Por isso o layout do
// atlas, os frames das 46 construções, o código que as pinta e a
// célula branca (corpo tintado de NPC/animal no renderer) são os
// mesmos de antes — só o mundo ao redor foi refeito.
//
// Layout (grade de 8 colunas, célula de 32px, atlas 256px):
//   linhas 0-1: tiles de terreno/material (16 kinds, 32x32)
//   linha 2:    utilidades (branco p/ tint, sombra, brilho, névoa,
//               disco, faísca)
//   linhas 3-4: árvores (32x64 cada, 8 kinds)
//   abaixo:     construções (85x96 cada, 3 por linha, 46 tipos)
// Tudo sai de UMA textura-fonte: o Pixi agrupa sprites/particles
// em poucos draw calls por camada e o bake de chunk desenha os
// tiles/árvores direto deste canvas, sem trocar de textura.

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

/**
 * 4 tons por tile: [base, sombra, luz, fundo/acento]. Paleta nova
 * do mundo: saturada, com sombra puxando p/ o frio e luz quente.
 */
export const TILE_TONES: Record<TileKind, [string, string, string, string]> = {
  grama: ["#69b84a", "#4c9440", "#93d95e", "#2f6e35"],
  terra: ["#a4713f", "#7d5228", "#c08d52", "#5b3a1e"],
  pedra: ["#8d99a6", "#66727f", "#b3bfca", "#48525e"],
  areia: ["#f0d795", "#d9b96e", "#fbeec0", "#bd9a52"],
  neve: ["#f4f9fc", "#cfdfec", "#ffffff", "#a9c2d8"],
  agua: ["#2f9fd8", "#1c6fae", "#63c7ee", "#e8fbff"],
  tabuas: ["#b07a42", "#855a2c", "#cb9a5c", "#5f3f1f"],
  tijolo: ["#b45a41", "#8c3f2d", "#cf7a58", "#6e2f22"],
  telhado: ["#c4552f", "#96401f", "#e07c46", "#74301a"],
  folhas: ["#4f9c3f", "#35702c", "#74c254", "#234d20"],
  tronco: ["#7a5636", "#573d24", "#9a744a", "#3d2a17"],
  pedregulho: ["#7e8a94", "#59646e", "#a7b3bc", "#3f4952"],
  ouro: ["#7e8a94", "#59646e", "#a7b3bc", "#f6c945"],
  esmeralda: ["#7e8a94", "#59646e", "#a7b3bc", "#2fe08a"],
  pantano: ["#5f7f46", "#415c30", "#7fa35c", "#2c4224"],
  deserto: ["#f2cd7e", "#dfae55", "#ffe6a8", "#c48f3e"],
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

/** Hash determinístico 0..1 (variação estável por posição/seed). */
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

// ------------------------------------------------------------ tiles
// Cada tile é um "bloco" com volume: massa em aglomerados de 4px
// (não ruído pixel a pixel), luz diagonal do topo-esquerda, sombra
// fria no fundo-direita, chanfro sutil nas bordas dos materiais
// sólidos e um motivo próprio por material (ondulação na areia,
// cáustica na água, pedra arredondada no pedregulho, gema lapidada
// no minério...). tilePixel é a fonte da verdade: o atlas pinta
// exatamente o que esta função devolve.

type Rgb = [number, number, number];

const clamp255 = (v: number): number =>
  v < 0 ? 0 : v > 255 ? 255 : Math.round(v);

function scaled(rgb: Rgb, f: number): Rgb {
  return [clamp255(rgb[0] * f), clamp255(rgb[1] * f), clamp255(rgb[2] * f)];
}

function mixed(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    clamp255(a[0] + (b[0] - a[0]) * t),
    clamp255(a[1] + (b[1] - a[1]) * t),
    clamp255(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Acentos próprios de alguns materiais (fora dos 4 tons). */
const TILE_ACCENT: Partial<Record<TileKind, string>> = {
  grama: "#8a5f36", // terra aparecendo entre os tufos
  terra: "#cbb894", // pedrinhas claras
  agua: "#14507e", // fundo profundo
  pantano: "#2e5f5a", // água parada esverdeada
  tronco: "#4c7a3a", // musgo na casca
  neve: "#ffffff", // brilho de cristal
  areia: "#fff6d8",
  deserto: "#a8742f", // sombra quente da duna
  folhas: "#a8e063", // ponta de folha na luz
};

const SOFT_TILES: ReadonlySet<TileKind> = new Set([
  "agua", "areia", "deserto", "neve", "pantano",
]);

export function tilePixel(
  kind: TileKind, px: number, py: number, seed = 0,
): [number, number, number] {
  const tones = TILE_TONES[kind].map(hexRgb) as [Rgb, Rgb, Rgb, Rgb];
  const salt = seed + TILE_KINDS.indexOf(kind) * 131;
  // Três escalas de variação: aglomerado (4px), detalhe (2px), grão.
  const cluster = tileHash(px >> 2, py >> 2, salt);
  const detail = tileHash(px >> 1, py >> 1, salt + 17);
  const grain = tileHash(px, py, salt + 41);
  // Luz direcional: topo-esquerda quente, fundo-direita em sombra.
  const diag = ((TILE_PX - 1 - px) + (TILE_PX - 1 - py)) / (2 * (TILE_PX - 1));
  let f = 0.94 + diag * 0.1 + (cluster - 0.5) * 0.07 + (detail - 0.5) * 0.04;
  // Materiais macios quase não têm gradiente por tile: sem colunas
  // de luz repetidas na areia/água/neve emendada.
  if (SOFT_TILES.has(kind)) f = 1 + (f - 1) * 0.4;

  // Massa base por aglomerado: manchas grandes, não chuvisco.
  let rgb: Rgb = cluster < 0.3 ? tones[1]
    : cluster > 0.78 ? tones[2]
    : tones[0];
  const accent = TILE_ACCENT[kind] ? hexRgb(TILE_ACCENT[kind]!) : tones[3];

  switch (kind) {
    case "grama": {
      // Tufos: lâminas verticais claras sobre massa funda; terra rara.
      if (cluster > 0.9 && detail > 0.45) rgb = accent;
      else if (tileHash(px, py >> 2, salt + 7) > 0.72 && py % 4 !== 3) {
        rgb = tones[2]; // lâmina pegando luz
      } else if (detail > 0.88) rgb = tones[3]; // sombra entre tufos
      if (grain > 0.985) rgb = hexRgb("#f6e27a"); // florzinha esparsa
      break;
    }
    case "terra": {
      // Torrões irregulares: massa terrosa com topo seco e sombra
      // só onde o aglomerado manda (nada de grade repetida).
      rgb = mixed(
        cluster < 0.42 ? tones[1] : cluster > 0.82 ? tones[2] : tones[0],
        tones[0], 0.38,
      );
      if (py % 4 === 0 && cluster > 0.62) rgb = mixed(rgb, tones[2], 0.6);
      if (py % 4 === 3 && cluster < 0.3) rgb = mixed(rgb, tones[3], 0.55);
      if (detail > 0.92) rgb = tones[3]; // sombra entre torrões
      if (grain > 0.962) rgb = accent; // pedrinha
      break;
    }
    case "pedra": {
      // Rocha facetada: planos grandes de tom próximo, aresta só
      // onde dois planos se encontram, trinca rara e curta.
      const facet = tileHash(px >> 3, py >> 3, salt + 3);
      const facetTone = facet < 0.33 ? tones[1]
        : facet > 0.72 ? tones[2] : tones[0];
      rgb = mixed(facetTone, tones[0], 0.45);
      if (cluster > 0.86) rgb = mixed(rgb, tones[2], 0.5);
      if (cluster < 0.14) rgb = mixed(rgb, tones[3], 0.45);
      if ((px % 8 === 0 || py % 8 === 0) && facet > 0.5) f *= 1.05;
      if ((px % 8 === 7 || py % 8 === 7) && facet <= 0.5) f *= 0.92;
      if (detail > 0.965) rgb = tones[3]; // lasca funda
      break;
    }
    case "areia":
    case "deserto": {
      // Ondulações de vento em diagonal; crista clara, vale quente.
      const wave = Math.sin((py + px * 0.38) * 0.85 + Math.sin(px * 0.21) * 0.9);
      rgb = wave > 0.55 ? mixed(tones[0], tones[2], 0.65)
        : wave < -0.62 ? mixed(tones[0], tones[1], 0.6) : tones[0];
      if (wave < -0.93) rgb = mixed(rgb, accent, 0.55);
      if (grain > 0.982) rgb = hexRgb("#ffffff"); // grão brilhando
      break;
    }
    case "neve": {
      // Montículos suaves com sombra azulada e cristais.
      const drift = Math.sin((py * 0.7 + px * 0.22) * 0.6 + Math.sin(px * 0.18) * 1.1);
      rgb = drift > 0.45 ? tones[2]
        : drift < -0.55 ? mixed(tones[0], tones[1], 0.55) : tones[0];
      if (cluster < 0.16) rgb = mixed(rgb, tones[3], 0.28);
      if (grain > 0.975) rgb = accent;
      break;
    }
    case "agua": {
      // Profundidade em manchas + cáustica ondulante + espuma fina.
      rgb = cluster < 0.34 ? mixed(tones[1], accent, 0.5)
        : cluster > 0.8 ? tones[2] : tones[0];
      const caustic = Math.sin(px * 0.55 + Math.sin(py * 0.7) * 2.4)
        + Math.sin(py * 0.62 + Math.sin(px * 0.4) * 2.0);
      if (caustic > 1.55) rgb = mixed(rgb, tones[3], 0.65);
      else if (caustic > 1.15) rgb = mixed(rgb, tones[2], 0.6);
      if (py % 8 === 3 && (px + (py >> 3) * 5) % 16 < 6 && detail > 0.3) {
        rgb = tones[3]; // filete de espuma da correnteza
      }
      break;
    }
    case "pantano": {
      // Lama com poças paradas, algas claras e bolhas.
      rgb = cluster < 0.36 ? mixed(tones[1], accent, 0.55)
        : cluster > 0.82 ? tones[2] : tones[0];
      if (detail > 0.9) rgb = tones[3]; // sombra de junco
      if (grain > 0.972) rgb = mixed(tones[2], hexRgb("#e8f2c8"), 0.6);
      if (px % 9 === 4 && py % 7 < 3 && cluster > 0.55) rgb = tones[3];
      break;
    }
    case "tabuas": {
      // Tábuas horizontais: veio, nó, prego e junta funda.
      const plank = py >> 3;
      const tone = tileHash(plank, 3, salt + 5);
      rgb = tone < 0.3 ? tones[1] : tone > 0.75 ? tones[2] : tones[0];
      if (py % 8 === 7) rgb = tones[3]; // junta
      else if (py % 8 === 0) f *= 1.12; // topo da tábua na luz
      if (Math.sin(px * 0.52 + plank * 13.7) > 0.92) f *= 0.92; // veio
      const knotX = 4 + Math.floor(tileHash(plank, 9, salt) * 22);
      if (tone > 0.62 && px === knotX && py % 8 === 3) rgb = tones[3];
      if (tone > 0.62 && px === knotX + 1 && py % 8 === 3) {
        rgb = mixed(rgb, tones[3], 0.5); // nó oval, sem cruz
      }
      if ((px === 2 || px === 29) && py % 8 === 3) rgb = hexRgb("#4a4238");
      break;
    }
    case "tronco": {
      // Casca em sulcos verticais com musgo na base dos aglomerados.
      const ridge = px % 5;
      rgb = ridge === 0 ? tones[3] : ridge === 1 ? tones[2]
        : cluster > 0.7 ? tones[0] : tones[1];
      if (cluster > 0.92 && detail > 0.45) rgb = accent; // musgo raro
      if (detail > 0.93) rgb = tones[3]; // fenda
      break;
    }
    case "tijolo": {
      // Fiadas desencontradas, argamassa clara e tijolo lascado.
      const row = py >> 3;
      const offset = row % 2 === 0 ? 0 : 8;
      const brick = tileHash((px + offset) >> 4, row, salt + 11);
      rgb = brick < 0.3 ? tones[1] : brick > 0.74 ? tones[2] : tones[0];
      if (py % 8 === 7 || (px + offset) % 16 === 15) {
        rgb = hexRgb("#d8c4a8"); // argamassa
      } else if (py % 8 === 0) f *= 1.1;
      if (grain > 0.965) rgb = tones[3]; // lasca
      break;
    }
    case "telhado": {
      // Telhas em escama: fileira com topo claro e sombra embaixo.
      const row = Math.floor(py / 6);
      const seam = (px + (row % 2) * 4) % 8;
      const tone = tileHash(px >> 3, row, salt + 13);
      rgb = tone < 0.3 ? tones[1] : tone > 0.74 ? tones[2] : tones[0];
      if (py % 6 === 5) rgb = tones[3]; // sombra da escama
      else if (py % 6 === 0) f *= 1.14; // crista na luz
      if (seam === 7) f *= 0.84; // junta lateral
      break;
    }
    case "folhas": {
      // Copas em miniatura: aglomerados com ponta clara e buracos.
      rgb = cluster < 0.3 ? tones[3] : cluster > 0.72 ? tones[2] : tones[0];
      if (detail > 0.86) rgb = tones[1];
      if (grain > 0.94) rgb = accent; // ponta de folha
      if (cluster < 0.14 && detail > 0.5) rgb = hexRgb("#173d16");
      break;
    }
    case "pedregulho":
    case "ouro":
    case "esmeralda": {
      // Pedras arredondadas desencontradas sobre argamassa funda;
      // minério vira gema lapidada com núcleo branco e contorno.
      const row = py >> 3;
      const offset = row % 2 === 0 ? 0 : 4;
      const cx = (px + offset) % 8;
      const cy = py % 8;
      const stone = tileHash((px + offset) >> 3, row, salt + 19);
      // Centro e raio variam por pedra: nada de bolinhas em grade.
      const jx = (tileHash((px + offset) >> 3, row, salt + 23) - 0.5) * 1.6;
      const jy = (tileHash((px + offset) >> 3, row, salt + 29) - 0.5) * 1.6;
      const radius = 3.1 + stone * 0.9;
      const dx = cx - 3.5 - jx;
      const dy = cy - 3.5 - jy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > radius) {
        rgb = hexRgb("#333c44"); // junta funda entre pedras
      } else {
        rgb = stone < 0.3 ? tones[1] : stone > 0.72 ? tones[2] : tones[0];
        f *= 1.14 - dist * 0.06 - (dx + dy) * 0.03; // volume da pedra
        // Veio garantido em duas pedras + chance nas demais: tile
        // de minério nunca nasce sem gema visível.
        const cellX = (px + offset) >> 3;
        const vein = stone > 0.84
          || (cellX === 1 && row === 2) || (cellX === 3 && row === 5);
        if (kind !== "pedregulho" && vein) {
          const gem = Math.abs(dx) + Math.abs(dy);
          if (gem <= 1.4) rgb = tones[3];
          else if (gem <= 2.3) rgb = mixed(tones[3], hexRgb("#ffffff"), 0.18);
          if (Math.abs(dx + 0.5) < 0.6 && Math.abs(dy + 0.5) < 0.6) {
            rgb = hexRgb("#ffffff"); // faceta da gema
          }
        }
      }
      break;
    }
  }

  // Chanfro de BLOCO em todo material (inclusive água/areia/neve):
  // o mundo lê como grade de blocos encaixados estilo Minecraft,
  // com luz no topo/esquerda e sombra no pé/direita de cada tile.
  const soft = SOFT_TILES.has(kind);
  if (py === 0) f *= soft ? 1.05 : 1.1;
  if (py === 1) f *= soft ? 1.02 : 1.04;
  if (py === TILE_PX - 1) f *= soft ? 0.92 : 0.86;
  if (py === TILE_PX - 2) f *= soft ? 0.97 : 0.94;
  if (px === 0) f *= soft ? 1.03 : 1.05;
  if (px === TILE_PX - 1) f *= soft ? 0.95 : 0.92;
  return scaled(rgb, f);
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
  shadow: 17, // sombra de contato macia (alpha no desenho)
  glow: 18, // brilho radial (tocha, sol, seleção)
  fog: 19, // névoa macia (alpha no desenho)
  disc: 20, // disco macio (partícula, espuma, fumaça)
  spark: 21, // estrela de 4 pontas (brilho, vaga-lume)
} as const;
export type UtilKind = keyof typeof UTIL;

// ---------------------------------------------------------- árvores
// Árvores volumétricas novas (32x64): copa em aglomerados com face
// de luz no topo-esquerda, massa média, sombra fria embaixo e à
// direita, tronco afunilado com raízes e luz de borda. Cada espécie
// tem silhueta própria legível de longe. Variação por instância no
// renderer (flip/escala/brilho) sem textura nova.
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

/** Paleta de copa: [fundo frio, massa, luz, brilho quente]. */
type CanopyPalette = readonly [string, string, string, string];

/**
 * Aglomerado de copa com volume: sombra deslocada p/ baixo-direita,
 * massa, face de luz no topo-esquerda e grão blocado determinístico.
 */
function leafCluster(
  ctx: Ctx2D, cx: number, cy: number, rx: number, ry: number,
  pal: CanopyPalette, salt: number,
): void {
  blob(ctx, cx + 2, cy + 3, rx, ry, pal[0]); // sombra fria
  blob(ctx, cx, cy, rx, ry, pal[1]); // massa
  blob(ctx, cx - rx * 0.28, cy - ry * 0.34, rx * 0.66, ry * 0.58, pal[2]);
  blob(ctx, cx - rx * 0.42, cy - ry * 0.52, rx * 0.34, ry * 0.3, pal[3]);
  // Grão de folhas: quadradinhos de luz/sombra dentro da silhueta.
  for (let i = 0; i < 14; i++) {
    const a = tileHash(i, salt, 7) * Math.PI * 2;
    const r = Math.sqrt(tileHash(i, salt, 13)) * 0.82;
    const gx = cx + Math.cos(a) * rx * r;
    const gy = cy + Math.sin(a) * ry * r;
    const lit = gx + gy < cx + cy;
    px(ctx, gx - 1, gy - 1, 2, 2, lit ? pal[3] : pal[0]);
  }
}

/** Tronco afunilado com casca, luz de borda, raízes e galhos. */
function treeTrunk(
  ctx: Ctx2D, ox: number, oy: number,
  opts: { top: number; lean?: number; pale?: boolean } = { top: 34 },
): void {
  const dark = opts.pale ? "#6a5a48" : "#3d2a17";
  const mid = opts.pale ? "#97836a" : "#6e4c2a";
  const light = opts.pale ? "#c4b096" : "#9a744a";
  const baseY = oy + TREE_H;
  const lean = opts.lean ?? 0;
  const topX = ox + 16 + lean;
  const topY = oy + opts.top;
  // Corpo afunilado em degraus (base larga, topo fino).
  const steps = Math.max(4, Math.round((baseY - topY) / 4));
  for (let i = 0; i < steps; i++) {
    const t = i / steps;
    const y = baseY - (i + 1) * 4;
    const cx = ox + 16 + lean * t;
    const half = 4.4 - t * 2.2;
    px(ctx, cx - half, y, half * 2, 4, mid);
    px(ctx, cx - half, y, 2, 4, light); // luz à esquerda
    px(ctx, cx + half - 2, y, 2, 4, dark); // sombra à direita
    if (i % 2 === 0) px(ctx, cx - 1 + (i % 3), y + 1, 1, 3, dark); // casca
  }
  // Raízes abraçando o chão.
  px(ctx, ox + 8, baseY - 3, 6, 3, dark);
  px(ctx, ox + 18, baseY - 3, 6, 3, dark);
  px(ctx, ox + 11, baseY - 2, 10, 2, mid);
  px(ctx, ox + 6, baseY - 1, 4, 1, dark);
  px(ctx, ox + 22, baseY - 1, 4, 1, dark);
  // Galhos principais saindo do topo.
  limb(ctx, topX, topY + 6, -8, -7, 3, mid, dark);
  limb(ctx, topX, topY + 4, 8, -8, 3, mid, dark);
  limb(ctx, topX, topY + 2, lean >= 0 ? 3 : -3, -9, 2, mid, dark);
}

/** Galho em degraus diagonais com sombra embaixo. */
function limb(
  ctx: Ctx2D, x: number, y: number, dx: number, dy: number,
  w: number, mid: string, dark: string,
): void {
  const steps = Math.max(Math.abs(dx), Math.abs(dy));
  for (let i = 0; i <= steps; i++) {
    const t = steps === 0 ? 0 : i / steps;
    const ww = Math.max(1, Math.round(w * (1 - t * 0.55)));
    px(ctx, x + dx * t - ww / 2, y + dy * t, ww, ww, i % 3 === 2 ? dark : mid);
  }
}

/** Montículo de chão sob a árvore (raiz/terra/folhas caídas). */
function treeBase(
  ctx: Ctx2D, ox: number, oy: number, dark: string, light: string,
): void {
  ctx.fillStyle = dark;
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.ellipse(ox + 16, oy + TREE_H - 2, 13, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
  for (let i = 0; i < 7; i++) {
    const gx = ox + 4 + tileHash(i, 31, 3) * 24;
    px(ctx, gx, oy + TREE_H - 3 + tileHash(i, 37, 3) * 2, 2, 1, light);
  }
}

/** Pinheiro em saias com face de luz/sombra e borda serrilhada. */
function pineTree(ctx: Ctx2D, ox: number, oy: number, snowy: boolean): void {
  const pal: CanopyPalette = snowy
    ? ["#1e4034", "#2c5c46", "#47805e", "#74a884"]
    : ["#1c4a2a", "#2c6e3a", "#43934a", "#6fbc5a"];
  treeTrunk(ctx, ox, oy, { top: 44 });
  // Saias de baixo p/ cima: cada uma é um trapézio com duas faces.
  const tiers: readonly [number, number, number][] = [
    [38, 15, 13], [28, 13, 12], [18, 10.5, 11], [8, 7.5, 10],
  ];
  tiers.forEach(([ty, half, th], i) => {
    const topY = oy + ty;
    const cx = ox + 16;
    ctx.fillStyle = pal[1];
    ctx.beginPath();
    ctx.moveTo(cx - 2.5, topY);
    ctx.lineTo(cx + 2.5, topY);
    ctx.lineTo(cx + half, topY + th);
    ctx.lineTo(cx - half, topY + th);
    ctx.closePath();
    ctx.fill();
    // Face direita em sombra fria, esquerda pegando luz.
    ctx.fillStyle = pal[0];
    ctx.beginPath();
    ctx.moveTo(cx + 1, topY);
    ctx.lineTo(cx + 2.5, topY);
    ctx.lineTo(cx + half, topY + th);
    ctx.lineTo(cx + 1, topY + th);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal[2];
    ctx.beginPath();
    ctx.moveTo(cx - 2.5, topY);
    ctx.lineTo(cx - 0.5, topY);
    ctx.lineTo(cx - half * 0.45, topY + th);
    ctx.lineTo(cx - half, topY + th);
    ctx.closePath();
    ctx.fill();
    // Borda inferior serrilhada (agulhas pendendo).
    for (let x = -half; x < half; x += 3) {
      const len = 2 + tileHash(Math.round(x + half), i, 5) * 2.4;
      px(ctx, cx + x, topY + th - 1, 2, len, x < 0 ? pal[1] : pal[0]);
    }
    // Brilhos de agulha e pinhas.
    for (let k = 0; k < 5; k++) {
      const gx = cx - half + 2 + tileHash(k, i, 11) * (half * 2 - 4);
      const gy = topY + 2 + tileHash(k, i, 17) * (th - 4);
      px(ctx, gx, gy, 2, 1, gx < cx ? pal[3] : pal[2]);
    }
    if (!snowy && i < 3) {
      px(ctx, cx - half * 0.55, topY + th - 3, 2, 3, "#7a4a26"); // pinha
      px(ctx, cx + half * 0.5, topY + th - 4, 2, 3, "#5f3a1e");
    }
    if (snowy) {
      // Neve pousada sobre a saia, mais grossa no lado da luz.
      blob(ctx, cx - half * 0.34, topY + th * 0.42, half * 0.5, 1.6, "#eef6fb");
      blob(ctx, cx + half * 0.38, topY + th * 0.52, half * 0.38, 1.4, "#d7e7f2");
      px(ctx, cx - half + 1, topY + th, 2, 3, "#ffffff"); // pingente
    }
  });
  px(ctx, ox + 15, oy + 2, 2, 7, pal[2]); // ponta
  px(ctx, ox + 15, oy + 2, 1, 7, pal[3]);
  if (snowy) blob(ctx, ox + 16, oy + 5, 4, 2.4, "#ffffff");
}

function paintTrees(ctx: Ctx2D): void {
  for (const kind of TREE_KINDS) {
    const f = treeFrame(kind);
    const ox = f.x;
    const oy = f.y;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, TREE_W, TREE_H);
    ctx.clip(); // nada vaza p/ célula vizinha (construção/NPC intactos)
    switch (kind) {
      case "pinheiro":
        treeBase(ctx, ox, oy, "#1c3a24", "#2c6e3a");
        pineTree(ctx, ox, oy, false);
        break;
      case "pinheiro-neve":
        treeBase(ctx, ox, oy, "#33506a", "#eef6fb");
        pineTree(ctx, ox, oy, true);
        break;
      case "cacto": {
        treeBase(ctx, ox, oy, "#8a6a34", "#e8c87a");
        const pal: CanopyPalette = ["#256b3a", "#35934c", "#55b45e", "#8ad47a"];
        const column = (x: number, y: number, w: number, h: number) => {
          px(ctx, x, y, w, h, pal[1]);
          px(ctx, x, y, 2, h, pal[2]); // luz
          px(ctx, x + w - 2, y, 2, h, pal[0]); // sombra
          blob(ctx, x + w / 2, y + 1, w / 2, 3, pal[1]); // topo redondo
          blob(ctx, x + w / 2 - 1, y, w / 3, 2, pal[3]);
          for (let ry = y + 4; ry < y + h - 2; ry += 5) {
            px(ctx, x + 3, ry, 1, 1, "#e8f2c8"); // espinho
            px(ctx, x + w - 4, ry + 2, 1, 1, "#e8f2c8");
          }
          px(ctx, x + Math.floor(w / 2), y + 3, 1, h - 5, pal[0]); // sulco
        };
        // Braços com cotovelo antes da coluna principal.
        px(ctx, ox + 6, oy + 30, 8, 5, pal[1]);
        column(ox + 6, oy + 16, 6, 18);
        px(ctx, ox + 18, oy + 36, 8, 5, pal[1]);
        column(ox + 20, oy + 22, 6, 18);
        column(ox + 12, oy + 10, 9, 52);
        // Flor no topo + botão no braço.
        px(ctx, ox + 14, oy + 6, 5, 4, "#e86a8a");
        px(ctx, ox + 15, oy + 5, 3, 2, "#f29ab4");
        px(ctx, ox + 16, oy + 7, 1, 2, "#f6c453");
        px(ctx, ox + 7, oy + 13, 3, 3, "#e86a8a");
        // Pedrinhas na base.
        px(ctx, ox + 7, oy + 60, 4, 3, "#9a8a72");
        px(ctx, ox + 22, oy + 61, 5, 2, "#7d6c56");
        break;
      }
      case "seca": {
        treeBase(ctx, ox, oy, "#4a3a28", "#8a6a42");
        treeTrunk(ctx, ox, oy, { top: 30, pale: true });
        const mid = "#7d6a52";
        const dark = "#4e4234";
        // Galharia nua e retorcida, pontas finas.
        limb(ctx, ox + 15, oy + 32, -10, -14, 4, mid, dark);
        limb(ctx, ox + 5, oy + 18, -3, -9, 2, mid, dark);
        limb(ctx, ox + 8, oy + 24, -6, -4, 2, mid, dark);
        limb(ctx, ox + 17, oy + 30, 10, -16, 4, mid, dark);
        limb(ctx, ox + 27, oy + 14, 3, -8, 2, mid, dark);
        limb(ctx, ox + 24, oy + 20, 6, -3, 2, mid, dark);
        limb(ctx, ox + 16, oy + 30, 1, -20, 3, mid, dark);
        limb(ctx, ox + 17, oy + 12, -5, -7, 2, mid, dark);
        limb(ctx, ox + 17, oy + 12, 5, -6, 2, mid, dark);
        // Oco no tronco + últimas folhas mortas.
        blob(ctx, ox + 16, oy + 46, 1.8, 2.8, "#2c2118");
        px(ctx, ox + 15, oy + 43, 2, 1, "#c4b096");
        for (const [lx, ly] of [[6, 16], [25, 18], [14, 8], [20, 26]] as const) {
          px(ctx, ox + lx, oy + ly, 3, 2, "#b07a3a");
        }
        break;
      }
      case "salgueiro": {
        treeBase(ctx, ox, oy, "#24382a", "#5d7f42");
        treeTrunk(ctx, ox, oy, { top: 36, lean: -2 });
        const pal: CanopyPalette = ["#2c4a2c", "#4a7a42", "#74a85c", "#a8cc82"];
        leafCluster(ctx, ox + 16, oy + 14, 13, 11, pal, 21);
        leafCluster(ctx, ox + 9, oy + 20, 7.5, 8, pal, 22);
        leafCluster(ctx, ox + 23, oy + 20, 7.5, 8, pal, 23);
        // Cortina de ramos pendentes com pontas claras balançando.
        for (let i = 0; i < 11; i++) {
          const sx = ox + 2 + i * 2.8;
          const len = 18 + tileHash(i, 7, 29) * 16;
          const sway = (tileHash(i, 11, 29) - 0.5) * 4;
          for (let s = 0; s < len; s += 3) {
            const t = s / len;
            px(ctx, sx + sway * t * t, oy + 18 + s, 2, 3,
              i % 2 === 0 ? pal[1] : pal[0]);
          }
          px(ctx, sx + sway, oy + 18 + len, 2, 3, pal[3]); // ponta na luz
        }
        break;
      }
      case "frutifera": {
        treeBase(ctx, ox, oy, "#2c4a24", "#7ab856");
        treeTrunk(ctx, ox, oy, { top: 38 });
        const pal: CanopyPalette = ["#25602c", "#43923e", "#6fbc52", "#a4d97a"];
        leafCluster(ctx, ox + 16, oy + 20, 13, 14, pal, 31);
        leafCluster(ctx, ox + 8.5, oy + 27, 7.5, 9, pal, 32);
        leafCluster(ctx, ox + 23.5, oy + 27, 7.5, 9, pal, 33);
        leafCluster(ctx, ox + 13, oy + 12, 9, 8, pal, 34);
        // Frutas em cachos com brilho + flores rosadas esparsas.
        const fruits: readonly [number, number][] = [
          [8, 20], [13, 14], [20, 17], [25, 25], [10, 30],
          [17, 26], [6, 27], [22, 33], [14, 34], [26, 18], [18, 9],
        ];
        fruits.forEach(([fx, fy], i) => {
          px(ctx, ox + fx, oy + fy, 3, 3, i % 3 === 0 ? "#f29a3c" : "#d63c2e");
          px(ctx, ox + fx, oy + fy, 1, 1, "#ffe0b0");
          px(ctx, ox + fx + 1, oy + fy - 1, 1, 1, pal[2]); // cabinho
        });
        for (const [fx, fy] of [[11, 17], [23, 13], [7, 33]] as const) {
          px(ctx, ox + fx, oy + fy, 2, 2, "#f2b8c8");
        }
        break;
      }
      case "outono": {
        treeBase(ctx, ox, oy, "#5a3418", "#e08a34");
        treeTrunk(ctx, ox, oy, { top: 36 });
        const pal: CanopyPalette = ["#7a3418", "#c45a24", "#e88a34", "#f6bc4e"];
        leafCluster(ctx, ox + 16, oy + 19, 13, 14, pal, 41);
        leafCluster(ctx, ox + 8.5, oy + 26, 7.5, 9, pal, 42);
        leafCluster(ctx, ox + 23.5, oy + 25, 7.5, 9, pal, 43);
        leafCluster(ctx, ox + 12, oy + 10, 8, 7, pal, 44);
        // Folhas caindo + monte de folhas na base.
        for (const [lx, ly] of [[5, 38], [24, 42], [13, 46], [27, 34], [8, 50]] as const) {
          px(ctx, ox + lx, oy + ly, 3, 2, "#e07c2e");
          px(ctx, ox + lx + 1, oy + ly - 1, 1, 1, "#f6bc4e");
        }
        blob(ctx, ox + 16, oy + 61, 11, 2.6, "#b05a24");
        blob(ctx, ox + 13, oy + 60, 7, 2, "#e08a34");
        break;
      }
      case "carvalho":
      default: {
        treeBase(ctx, ox, oy, "#22401f", "#69b84a");
        treeTrunk(ctx, ox, oy, { top: 38 });
        const pal: CanopyPalette = ["#1f5226", "#357a34", "#55a844", "#8ad45e"];
        // Copa grande em camadas: fundo escuro, massa, coroa na luz.
        leafCluster(ctx, ox + 16, oy + 21, 13.5, 15, pal, 51);
        leafCluster(ctx, ox + 8.5, oy + 28, 7.5, 9, pal, 52);
        leafCluster(ctx, ox + 23.5, oy + 28, 7.5, 9, pal, 53);
        leafCluster(ctx, ox + 12, oy + 11, 10, 8, pal, 54);
        leafCluster(ctx, ox + 21, oy + 14, 8, 7, pal, 55);
        // Bolotas e musgo no tronco.
        for (const [ax, ay] of [[10, 24], [21, 20], [15, 30], [25, 32]] as const) {
          px(ctx, ox + ax, oy + ay, 2, 3, "#a4713f");
          px(ctx, ox + ax, oy + ay, 2, 1, "#6e4c2a");
        }
        px(ctx, ox + 13, oy + 50, 2, 6, "#4c7a3a");
        px(ctx, ox + 18, oy + 54, 2, 4, "#3a6330");
        break;
      }
    }
    ctx.restore();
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

// ------------------------------------------ utilidades de ambiente
// Sombra/brilho/névoa/disco/faísca novos, desenhados em branco ou
// preto com alpha e coloridos via tint no renderer. A célula
// branca NÃO muda: é o corpo tintado de NPC/animal (e barras e
// bandeiras), preservada exatamente como estava.
function paintUtils(ctx: Ctx2D): void {
  const cell = (kind: UtilKind): { x: number; y: number } => {
    const f = utilFrame(kind);
    return { x: f.x, y: f.y };
  };
  const radial = (
    cx: number, cy: number, r: number,
    stops: readonly [number, string][],
  ): CanvasGradient => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    for (const [at, color] of stops) g.addColorStop(at, color);
    return g;
  };

  // Branco chapado (tint faz o resto) — célula do NPC/animal.
  let c = cell("white");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Sombra de contato: núcleo denso + halo macio, elipse achatada
  // com leve deslocamento p/ a direita (luz vem da esquerda).
  c = cell("shadow");
  ctx.save();
  ctx.translate(c.x + 17, c.y + 16);
  ctx.scale(1, 0.42);
  ctx.fillStyle = radial(0, 0, 16, [
    [0, "rgba(16,20,28,0.62)"],
    [0.45, "rgba(16,20,28,0.42)"],
    [0.78, "rgba(16,20,28,0.16)"],
    [1, "rgba(16,20,28,0)"],
  ]);
  ctx.fillRect(-16, -16, TILE_PX, TILE_PX);
  ctx.restore();

  // Brilho de tocha/sol: núcleo quente quase sólido, queda suave
  // em duas etapas (halo interno + auréola) sem borda dura.
  c = cell("glow");
  ctx.fillStyle = radial(c.x + 16, c.y + 16, 16, [
    [0, "rgba(255,255,255,1)"],
    [0.18, "rgba(255,255,255,0.82)"],
    [0.42, "rgba(255,255,255,0.42)"],
    [0.72, "rgba(255,255,255,0.14)"],
    [1, "rgba(255,255,255,0)"],
  ]);
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Névoa: véu uniforme e macio, sem nuvens nem lóbulos — o
  // renderer assa o degradê de distância por chunk e esta célula
  // é o placeholder de mesma leitura (alpha alto até a borda).
  c = cell("fog");
  ctx.fillStyle = radial(c.x + 16, c.y + 16, 23, [
    [0, "rgba(255,255,255,1)"],
    [0.55, "rgba(255,255,255,0.96)"],
    [0.85, "rgba(255,255,255,0.88)"],
    [1, "rgba(255,255,255,0.8)"],
  ]);
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Disco de partícula: centro sólido com borda dissolvendo
  // (neve, espuma, fumaça, chama de tocha via tint).
  c = cell("disc");
  ctx.fillStyle = radial(c.x + 16, c.y + 16, 15, [
    [0, "rgba(255,255,255,1)"],
    [0.55, "rgba(255,255,255,0.95)"],
    [0.82, "rgba(255,255,255,0.55)"],
    [1, "rgba(255,255,255,0)"],
  ]);
  ctx.fillRect(c.x, c.y, TILE_PX, TILE_PX);

  // Faísca: estrela de 4 pontas com núcleo brilhante e halo curto
  // (vaga-lume, brilho de minério, magia).
  c = cell("spark");
  ctx.fillStyle = radial(c.x + 16, c.y + 16, 10, [
    [0, "rgba(255,255,255,0.75)"],
    [1, "rgba(255,255,255,0)"],
  ]);
  ctx.fillRect(c.x + 6, c.y + 6, 20, 20);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.moveTo(c.x + 16, c.y + 1);
  ctx.quadraticCurveTo(c.x + 18, c.y + 14, c.x + 31, c.y + 16);
  ctx.quadraticCurveTo(c.x + 18, c.y + 18, c.x + 16, c.y + 31);
  ctx.quadraticCurveTo(c.x + 14, c.y + 18, c.x + 1, c.y + 16);
  ctx.quadraticCurveTo(c.x + 14, c.y + 14, c.x + 16, c.y + 1);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(c.x + 16, c.y + 16, 3, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Pinta o atlas inteiro num canvas 2D. Exportado para o bake de
 * chunk desenhar tiles/árvores com drawImage a partir do mesmo
 * canvas e para testes/preview fora do Pixi.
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

  paintUtils(ctx);
  paintTrees(ctx);
  ctx.globalAlpha = 1;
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
  /** Árvores volumétricas (mesma fonte: lote preservado). */
  trees: Record<TreeKind, Texture>;
  /** Construções por tipo do catálogo (mesma fonte: 1 sprite/obra). */
  buildings: Record<string, Texture>;
  destroy(): void;
}

/**
 * Cria o atlas Pixi: nearest (bloco nítido), mipmap p/ minificar
 * no zoom out sem cintilar, clamp-to-edge. Configuração mantida
 * p/ construções e NPCs renderizarem exatamente como antes.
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
