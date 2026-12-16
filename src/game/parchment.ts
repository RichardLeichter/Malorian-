// Identidade visual PERGAMINHO ILUSTRADO do Maloria (frente A: mundo).
//
// Mapa antigo pintado à mão: papel creme, tons terrosos suaves,
// verde-musgo aquarelado, contorno de tinta marrom, telhados de
// terracota/palha/ardósia, rio turquesa com correnteza desenhada,
// montanhas como triângulos sombreados de mapa antigo e campos em
// retalhos. Interface e botões (Modelo B) NÃO usam este módulo.
//
// Este arquivo é o contrato de estilo entre as frentes: paleta,
// cores de bioma/cultura/telhado (espelhadas em data.ts e conferidas
// por tests/parchment-style.test.ts), helpers de desenho em canvas
// (tinta, aquarela, hachura, telha, copa redonda, textura de papel)
// e a matemática de continuidade das animações do mundo — em
// especial a correnteza do rio, cuja fase é função contínua do
// tempo e da posição ao longo do rio (sem reset por chunk/quadro,
// sem salto: a marca nasce e morre com alpha zero nas pontas).
//
// Sem assets, sem custo por quadro novo: textura de papel e hachura
// entram no bake dos chunks; a correnteza é uma camada leve de
// traços sobre a água já assada, com teto por LOD.

export const PARCHMENT = {
  paper: "#f3e6c4",
  paperLight: "#faf0d4",
  paperDark: "#e2d0a4",
  ink: "#4a3421",
  inkSoft: "rgba(74,52,33,0.55)",
  inkFaint: "rgba(74,52,33,0.28)",
  inkLine: "rgba(74,52,33,0.72)",
  wallCream: "#f0e2c2",
  wallShade: "#e0cda2",
  stone: "#a89a82",
  stoneLight: "#c2b498",
  stoneDark: "#7d7060",
  timber: "#6e4a2c",
  timberDark: "#54391f",
  terracotta: "#b45f3c",
  terracottaDark: "#8f4529",
  terracottaLight: "#cd7f52",
  straw: "#c2a05e",
  slate: "#66707c",
  slateDark: "#4d5866",
  copperRoof: "#5f8a7c",
  moss: "#6d9455",
  mossDark: "#4e7d43",
  mossLight: "#93b06a",
  turquoise: "#63b3b8",
  turquoiseLight: "#9fd0d2",
  turquoiseDeep: "#357d8c",
  foam: "#f4fbf6",
  road: "#e6d2a2",
  roadEdge: "#b08d5a",
  soil: "#8a6844",
  gold: "#c39a3a",
} as const;

export type SeasonWatercolor = {
  base: string; meadow: string; meadow2: string; dry: string;
  forest: string; desert: string; tree: string; tree2: string;
  pine: string; soil: string; plaza: string; overlay: string;
};

// Paleta de estações aquarelada: mesmos papéis da paleta antiga do
// render (base/prado/seco/mata/deserto/copa/pinheiro/solo/praça),
// tons puxados para o papel — nada de verde neon de desenho animado.
export const SEASON_WATERCOLOR: SeasonWatercolor[] = [
  // Primavera
  { base: "#a9bf72", meadow: "#97b96a", meadow2: "#7fa35c", dry: "#d9be7d",
    forest: "#5c7f4c", desert: "#ecd3a0", tree: "#4e7d43", tree2: "#6d9a52",
    pine: "#3d6350", soil: "#8a6844", plaza: "#cdb287", overlay: "rgba(190,210,140,0.06)" },
  // Verão
  { base: "#b3bd6d", meadow: "#a3b25e", meadow2: "#8a9c52", dry: "#e3c98a",
    forest: "#637f45", desert: "#f0d9a8", tree: "#527f3e", tree2: "#779c4a",
    pine: "#40684f", soil: "#93703f", plaza: "#d2b98c", overlay: "rgba(240,205,120,0.07)" },
  // Outono
  { base: "#c2a96b", meadow: "#b39a5c", meadow2: "#9c834e", dry: "#e0c184",
    forest: "#8a7a44", desert: "#ecd09a", tree: "#a87848", tree2: "#c08a4c",
    pine: "#4d6b4c", soil: "#86603c", plaza: "#c9ae84", overlay: "rgba(215,150,80,0.07)" },
  // Inverno
  { base: "#c3c6ac", meadow: "#aeb49a", meadow2: "#99a284", dry: "#ddcba6",
    forest: "#75866a", desert: "#e9dcbc", tree: "#6d8262", tree2: "#87997a",
    pine: "#42655a", soil: "#7d6c50", plaza: "#bfb294", overlay: "rgba(190,205,220,0.12)" },
];

// Cores de bioma do mapa pintado (data.ts espelha estes valores;
// o raster do terreno nasce daqui, então mudar aqui muda o mundo).
export const BIOME_PARCHMENT_COLORS: Record<string, string> = {
  oceano: "#4f8f9a",
  praia: "#ecd9ac",
  rio: "#63b3b8",
  lago: "#6fb6b4",
  delta: "#9dbb6e",
  pradaria: "#a9bf72",
  floresta: "#6d9455",
  "floresta-antiga": "#527a48",
  taiga: "#5f8570",
  selva: "#5c8f57",
  savana: "#d9be7d",
  deserto: "#ecd3a0",
  pantano: "#8ba06e",
  colinas: "#97b96a",
  montanha: "#b3a58c",
  "picos-gelados": "#f0ead8",
  tundra: "#bcc0a4",
};

// Culturas: verde jovem aquarelado → cor madura de retalho de campo.
export const CROP_PARCHMENT_COLORS: Record<string, { young: string; ripe: string }> = {
  trigo: { young: "#86a85a", ripe: "#d3a24a" },
  cevada: { young: "#93ad5e", ripe: "#c7ad5c" },
  milho: { young: "#6d9c52", ripe: "#dfb84a" },
  legumes: { young: "#5f8f4e", ripe: "#86a04e" },
  vinhedo: { young: "#6d8452", ripe: "#7d5468" },
  ervas: { young: "#7cab7c", ripe: "#aec48c" },
  pastagem: { young: "#93b06a", ripe: "#bcb06e" },
  arroz: { young: "#8ab86e", ripe: "#e2d18c" },
  batata: { young: "#779a5c", ripe: "#ac8a5e" },
  mandioca: { young: "#6d945e", ripe: "#948052" },
  sorgo: { young: "#93a85c", ripe: "#c47e44" },
  algodao: { young: "#7c9c5e", ripe: "#f0e6d0" },
  cana: { young: "#7cab5c", ripe: "#b4c06e" },
  cafe: { young: "#4e7d4c", ripe: "#a84a3e" },
  olival: { young: "#869a74", ripe: "#67784a" },
  girassol: { young: "#7c9c56", ripe: "#eec24e" },
  tamaras: { young: "#6d9c64", ripe: "#d18a44" },
};

export type RoofStyle = "terracota" | "palha" | "ardosia" | "pedra" | "cobre";

// Telhado de cada construção do catálogo (44): terracota manda,
// palha nas obras rurais, ardósia/pedra nas de pedra e cobre
// esverdeado nas de água. data.ts espelha `roof`; o estilo diz
// como o render risca a telha/palha/pedra por cima.
export const BUILDING_ROOF_PARCHMENT: Record<string, { roof: string; style: RoofStyle }> = {
  casa: { roof: "#b45f3c", style: "terracota" },
  poco: { roof: "#66707c", style: "ardosia" },
  "barril-chuva": { roof: "#7d9a9e", style: "cobre" },
  "cisterna-chuva": { roof: "#5f8a8c", style: "cobre" },
  patio: { roof: "#a07c4e", style: "palha" },
  lenhadora: { roof: "#8a6844", style: "palha" },
  pedreira: { roof: "#8d8474", style: "pedra" },
  serraria: { roof: "#a07c4e", style: "palha" },
  taverna: { roof: "#a85638", style: "terracota" },
  celeiro: { roof: "#b08a4e", style: "palha" },
  armazem: { roof: "#96754e", style: "palha" },
  mercado: { roof: "#c08a3e", style: "terracota" },
  quartel: { roof: "#8a5a44", style: "terracota" },
  templo: { roof: "#bfa04e", style: "terracota" },
  oficina: { roof: "#66707c", style: "ardosia" },
  canais: { roof: "#4f8a94", style: "cobre" },
  aqueduto: { roof: "#5f8a94", style: "cobre" },
  muralha: { roof: "#8d8474", style: "pedra" },
  estufa: { roof: "#8fb3a0", style: "cobre" },
  hospital: { roof: "#e3d7bd", style: "terracota" },
  moinho: { roof: "#b45f3c", style: "terracota" },
  biblioteca: { roof: "#5d6a8a", style: "ardosia" },
  porto: { roof: "#4f7d8a", style: "cobre" },
  curral: { roof: "#a07c4e", style: "palha" },
  queijaria: { roof: "#d3ae54", style: "palha" },
  torre: { roof: "#b45f3c", style: "terracota" },
  forja: { roof: "#6b4a3a", style: "ardosia" },
  ferraria: { roof: "#565660", style: "ardosia" },
  padaria: { roof: "#c48a4e", style: "terracota" },
  cervejaria: { roof: "#a87c3e", style: "terracota" },
  tecelagem: { roof: "#7d5a72", style: "terracota" },
  farol: { roof: "#b0503f", style: "terracota" },
  espantalho: { roof: "#d9ba6a", style: "palha" },
  composteira: { roof: "#7d9a5c", style: "palha" },
  colmeia: { roof: "#e0b04e", style: "palha" },
  "caixa-entregas": { roof: "#b06a42", style: "terracota" },
  "fazenda-galpao": { roof: "#a85638", style: "terracota" },
  joalheria: { roof: "#7d5a72", style: "ardosia" },
  estabulo: { roof: "#8a6844", style: "palha" },
  fundicao: { roof: "#4f4038", style: "ardosia" },
  "centro-treinamento": { roof: "#8a5a44", style: "terracota" },
  "praca-fonte": { roof: "#5f8a94", style: "cobre" },
  escola: { roof: "#5d6a8a", style: "ardosia" },
  "portao-muralha": { roof: "#6e6258", style: "pedra" },
};

export const roofStyleOf = (buildingType: string): RoofStyle =>
  BUILDING_ROOF_PARCHMENT[buildingType]?.style ?? "terracota";

// ------------------------------------------------------------- cores
export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

export function mixHex(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexRgb(a);
  const [r2, g2, b2] = hexRgb(b);
  const k = Math.max(0, Math.min(1, t));
  const c = (u: number, v: number) => Math.round(u + (v - u) * k);
  return `rgb(${c(r1, r2)},${c(g1, g2)},${c(b1, b2)})`;
}

export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

// Hash determinístico barato 0..1 (textura de papel, variação de
// copa/pedra): mesmo ponto = mesmo valor em qualquer chunk/quadro,
// então não há costura nem cintilação entre bakes vizinhos.
export function paperHash(x: number, y: number, seed = 0): number {
  let h = Math.imul(Math.round(x * 8) + seed * 101, 374761393)
    ^ Math.imul(Math.round(y * 8) - seed * 57, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ------------------------------------------- continuidade de animação
// Envelope de ciclo: 0 nas pontas, 1 no meio. Toda animação que
// reinicia por módulo (fumaça, argola de água, gota) multiplica o
// alpha por isto — o reinício acontece invisível, sem teleporte.
export const cycleEnvelope = (phase: number): number => {
  const p = phase - Math.floor(phase);
  return Math.sin(Math.PI * p);
};

export const modPositive = (v: number, m: number): number =>
  m <= 0 ? 0 : ((v % m) + m) % m;

// Fase da correnteza: posição (em unidades de mundo ao longo do rio)
// da marca `index` no tempo `time`. Função contínua de time e do
// índice: ds/dt = speed > 0 (rio abaixo, na direção do caminho
// nascente→foz); o único "salto" é o wrap foz→nascente, onde o
// envelope de alpha é zero dos dois lados — nada pisca nem costura,
// e chunk nenhum entra na conta (a fase é do rio inteiro).
export function currentMark(
  index: number, spacing: number, totalLength: number,
  time: number, speed: number,
): { s: number; alpha: number } {
  if (totalLength <= 0 || spacing <= 0) return { s: 0, alpha: 0 };
  const s = modPositive(index * spacing + time * speed, totalLength);
  const edge = Math.min(1, Math.min(s, totalLength - s) / (spacing * 1.6));
  return { s, alpha: Math.pow(Math.max(0, edge), 0.7) };
}

export const currentMarkCount = (spacing: number, totalLength: number): number =>
  spacing <= 0 ? 0 : Math.max(1, Math.ceil(totalLength / spacing));

// ------------------------------------------------- helpers de desenho
type Ctx = CanvasRenderingContext2D;

// Textura de papel como função das coordenadas do MUNDO (nunca do
// chunk): o grão nasce numa grade ancorada no mundo e a mancha de
// aquarela é ruído suave interpolado — amostrar o mesmo ponto a
// partir de qualquer chunk dá o mesmo desenho, sem emenda, sem
// repetição óbvia e sem corte na borda. Só entra no bake.
export interface PaperSpeckle { x: number; y: number; v: number; fiber: boolean }

export function paperSpeckles(
  x0: number, y0: number, x1: number, y1: number, lod: number,
): PaperSpeckle[] {
  const cell = lod === 0 ? 17 : lod === 1 ? 13 : 10;
  const out: PaperSpeckle[] = [];
  const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell);
  const cy0 = Math.floor(y0 / cell), cy1 = Math.floor(y1 / cell);
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const v = paperHash(cx * cell, cy * cell, 7);
      if (v > 0.78) continue; // respiro: nem toda célula tem grão
      const x = cx * cell + paperHash(cx, cy, 17) * cell;
      const y = cy * cell + paperHash(cy, cx, 19) * cell;
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      out.push({ x, y, v, fiber: v > 0.55 });
    }
  }
  return out;
}

// Mancha larga de aquarela: ruído de valor bilinear (suave) sobre
// rede do mundo — contínua em qualquer fronteira de chunk.
export function paperWashValue(x: number, y: number): number {
  const cell = 190;
  const gx = Math.floor(x / cell), gy = Math.floor(y / cell);
  const fx = x / cell - gx, fy = y / cell - gy;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const sx = smooth(fx), sy = smooth(fy);
  const a = paperHash(gx * cell, gy * cell, 11);
  const b = paperHash((gx + 1) * cell, gy * cell, 11);
  const c = paperHash(gx * cell, (gy + 1) * cell, 11);
  const d = paperHash((gx + 1) * cell, (gy + 1) * cell, 11);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function paperTexture(
  ctx: Ctx, x0: number, y0: number, x1: number, y1: number, lod: number,
): void {
  if (x1 <= x0 || y1 <= y0) return;
  // manchas largas: centros na rede do mundo; o chunk vizinho
  // desenha a mesma mancha recortada — a borda não aparece
  const cell = 190;
  for (let gy = Math.floor(y0 / cell) - 1; gy <= Math.floor(y1 / cell) + 1; gy++) {
    for (let gx = Math.floor(x0 / cell) - 1; gx <= Math.floor(x1 / cell) + 1; gx++) {
      const cx = gx * cell + cell / 2, cy = gy * cell + cell / 2;
      const v = paperWashValue(cx, cy);
      if (v < 0.42) continue;
      const grad = ctx.createRadialGradient(cx, cy, 10, cx, cy, cell * 0.95);
      grad.addColorStop(0, `rgba(226,208,164,${(0.05 + v * 0.07).toFixed(3)})`);
      grad.addColorStop(1, "rgba(226,208,164,0)");
      ctx.fillStyle = grad;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
    }
  }
  for (const sp of paperSpeckles(x0, y0, x1, y1, lod)) {
    if (sp.fiber) {
      ctx.strokeStyle = "rgba(122,92,56,0.07)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sp.x, sp.y);
      ctx.lineTo(sp.x + 3 + sp.v * 4, sp.y + (sp.v - 0.66) * 5);
      ctx.stroke();
    } else {
      ctx.fillStyle = sp.v < 0.28
        ? "rgba(122,92,56,0.08)" : "rgba(255,248,225,0.09)";
      ctx.fillRect(sp.x, sp.y, 1.6, 1.6);
    }
  }
}

// Fase de clima (rajada, banco de névoa, areia): posição contínua no
// tempo com fade nas pontas do wrap — entra e sai sem piscar.
export function weatherPhase(
  time: number, speed: number, span: number, offset: number, fade = 90,
): { pos: number; alpha: number } {
  if (span <= 0) return { pos: 0, alpha: 0 };
  const pos = modPositive(offset + time * speed, span);
  const edge = Math.min(pos, span - pos);
  return { pos, alpha: Math.max(0, Math.min(1, edge / Math.max(1, fade))) };
}

// Mancha de aquarela: camadas translúcidas desencontradas com
// contorno de tinta parcial — o "borrão pintado" do mapa antigo.
export function watercolorWash(
  ctx: Ctx, x: number, y: number, rx: number, ry: number,
  color: string, seed = 0, alpha = 0.5,
): void {
  for (let i = 0; i < 3; i++) {
    const ox = (paperHash(seed, i * 3.1, 17) - 0.5) * rx * 0.36;
    const oy = (paperHash(i * 5.7, seed, 19) - 0.5) * ry * 0.36;
    ctx.fillStyle = withAlpha(color, alpha * (0.55 - i * 0.13));
    ctx.beginPath();
    ctx.ellipse(x + ox, y + oy, rx * (1 - i * 0.14), ry * (1 - i * 0.14),
      (paperHash(seed + i, 1, 23) - 0.5) * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
}

// Hachura de tinta dentro do clip atual (sombra de montanha, pedra,
// telha): linhas paralelas finas, espaçamento fixo em mundo.
export function inkHatch(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  angle: number, gap: number, color: string, width = 1.1,
): void {
  if (gap <= 0) return;
  const diag = Math.hypot(w, h);
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const nx = -dy, ny = dx;
  const cx = x + w / 2, cy = y + h / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let d = -diag / 2; d <= diag / 2; d += gap) {
    ctx.moveTo(cx + nx * d - dx * diag / 2, cy + ny * d - dy * diag / 2);
    ctx.lineTo(cx + nx * d + dx * diag / 2, cy + ny * d + dy * diag / 2);
  }
  ctx.stroke();
}

// Copa redonda aquarelada: lóbulos sobrepostos (sombra embaixo,
// luz em cima à esquerda) com contorno de tinta só no arco inferior
// — lê como árvore pintada, não como cubo.
export function roundCanopy(
  ctx: Ctx, x: number, y: number, r: number,
  base: string, light: string, dark: string, seed = 0,
): void {
  const lobes: [number, number, number, string][] = [
    [-0.52, 0.18, 0.62, dark], [0.52, 0.18, 0.62, dark],
    [0, 0.3, 0.72, dark], [-0.4, -0.28, 0.66, base],
    [0.42, -0.26, 0.64, base], [0, -0.52, 0.7, base],
    [-0.18, -0.62, 0.46, light],
  ];
  for (const [ox, oy, k, col] of lobes) {
    const jx = (paperHash(seed + ox * 10, oy * 10, 29) - 0.5) * r * 0.12;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x + ox * r + jx, y + oy * r, r * k, 0, Math.PI * 2);
    ctx.fill();
  }
  // pinceladas de luz e sombra dentro da copa
  for (let i = 0; i < 7; i++) {
    const a = paperHash(seed, i * 7.3, 31) * Math.PI * 2;
    const d = paperHash(i * 3.9, seed, 37) * r * 0.72;
    ctx.fillStyle = i % 2
      ? "rgba(255,246,200,0.20)" : "rgba(30,52,28,0.20)";
    ctx.beginPath();
    ctx.ellipse(x + Math.cos(a) * d, y - r * 0.18 + Math.sin(a) * d * 0.7,
      r * 0.2, r * 0.11, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(58,44,26,0.4)";
  ctx.lineWidth = Math.max(1, r * 0.055);
  ctx.beginPath();
  ctx.arc(x, y + r * 0.08, r * 0.98, Math.PI * 0.12, Math.PI * 0.88);
  ctx.stroke();
}

// Água de telhado trapezoidal (frente) com fileiras de telha/palha/
// pedra riscadas em tinta e cumeeira — substitui o telhado em
// degraus de bloco em casas e no casco genérico das construções.
export function roofSlope(
  ctx: Ctx, cx: number, ridgeY: number, eaveY: number,
  ridgeHalf: number, eaveHalf: number, color: string, style: RoofStyle,
): void {
  const pts: [number, number][] = [
    [cx - eaveHalf, eaveY], [cx - ridgeHalf, ridgeY],
    [cx + ridgeHalf, ridgeY], [cx + eaveHalf, eaveY],
  ];
  const path = () => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
  };
  ctx.fillStyle = color;
  path();
  ctx.fill();
  // luz à esquerda, sombra à direita (aquarela, sem degradê caro)
  ctx.save();
  path();
  ctx.clip();
  ctx.fillStyle = "rgba(255,240,205,0.20)";
  ctx.fillRect(cx - eaveHalf, ridgeY, eaveHalf * 0.72, eaveY - ridgeY);
  ctx.fillStyle = "rgba(70,40,22,0.20)";
  ctx.fillRect(cx + eaveHalf * 0.34, ridgeY, eaveHalf * 0.66, eaveY - ridgeY);
  const rows = Math.max(2, Math.round((eaveY - ridgeY) / 6.5));
  ctx.strokeStyle = style === "palha"
    ? "rgba(122,92,44,0.45)" : "rgba(74,44,26,0.42)";
  ctx.lineWidth = 1.15;
  for (let i = 1; i <= rows; i++) {
    const t = i / (rows + 0.4);
    const y = ridgeY + (eaveY - ridgeY) * t;
    const half = ridgeHalf + (eaveHalf - ridgeHalf) * t;
    ctx.beginPath();
    if (style === "palha") {
      // palha: fios verticais curtos em vez de fileira de telha
      for (let fx = -half + 3; fx < half - 2; fx += 5.2) {
        ctx.moveTo(cx + fx, y - 4.6);
        ctx.lineTo(cx + fx + 1.2, y + 1.4);
      }
    } else if (style === "pedra") {
      ctx.moveTo(cx - half, y);
      ctx.lineTo(cx + half, y);
      for (let fx = -half + 8; fx < half - 4; fx += 13) {
        ctx.moveTo(cx + fx + (i % 2) * 6, y - 5.4);
        ctx.lineTo(cx + fx + (i % 2) * 6, y);
      }
    } else {
      // telha/ardósia/cobre: fileira com arcos de telha canal
      const tileW = style === "ardosia" ? 9 : 7.4;
      for (let fx = -half; fx < half - 2; fx += tileW) {
        ctx.arc(cx + fx + tileW / 2, y, tileW / 2, Math.PI, 0);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.strokeStyle = PARCHMENT.inkLine;
  ctx.lineWidth = 1.7;
  ctx.lineJoin = "round";
  path();
  ctx.stroke();
  // cumeeira
  ctx.strokeStyle = mixHex(color, "#4a2c18", 0.35);
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(cx - ridgeHalf - 1.5, ridgeY);
  ctx.lineTo(cx + ridgeHalf + 1.5, ridgeY);
  ctx.stroke();
}

// Parede creme/pedra com enxaimel e contorno de tinta.
export function creamWall(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  fill: string = PARCHMENT.wallCream, timber = true,
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.fillStyle = "rgba(255,248,225,0.35)";
  ctx.fillRect(x + 1.5, y + 1.5, w * 0.4, h - 3);
  ctx.fillStyle = "rgba(120,92,58,0.18)";
  ctx.fillRect(x + w * 0.78, y + 1.5, w * 0.22 - 1.5, h - 3);
  if (timber) {
    ctx.strokeStyle = "rgba(110,74,44,0.65)";
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(x + 2.6, y + 1); ctx.lineTo(x + 2.6, y + h - 1);
    ctx.moveTo(x + w - 2.6, y + 1); ctx.lineTo(x + w - 2.6, y + h - 1);
    ctx.moveTo(x + 1, y + h * 0.42); ctx.lineTo(x + w - 1, y + h * 0.42);
    ctx.stroke();
  }
  ctx.strokeStyle = PARCHMENT.inkLine;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.stroke();
}

// Rocha facetada de mapa antigo: polígono irregular, face clara à
// esquerda, sombra hachurada à direita, contorno de tinta.
export function inkRock(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  base: string = PARCHMENT.stone, seed = 0,
): void {
  const j = (i: number) => (paperHash(seed, i * 11.7, 41) - 0.5) * 0.14;
  const pts: [number, number][] = [
    [x - w / 2, y], [x - w * (0.36 + j(1)), y - h * 0.72],
    [x - w * 0.08, y - h], [x + w * (0.3 + j(2)), y - h * 0.78],
    [x + w / 2, y - h * 0.3], [x + w * 0.42, y],
  ];
  const path = () => {
    ctx.beginPath();
    pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
  };
  ctx.fillStyle = base;
  path();
  ctx.fill();
  ctx.save();
  path();
  ctx.clip();
  ctx.fillStyle = "rgba(255,248,225,0.28)";
  ctx.fillRect(x - w / 2, y - h, w * 0.42, h);
  ctx.fillStyle = "rgba(74,60,44,0.24)";
  ctx.fillRect(x + w * 0.16, y - h, w * 0.34, h);
  inkHatch(ctx, x + w * 0.05, y - h, w * 0.45, h, 0.9, 5.2,
    "rgba(74,60,44,0.30)", 1);
  ctx.restore();
  ctx.strokeStyle = PARCHMENT.inkLine;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  path();
  ctx.stroke();
}

// ------------------------------------------- criaturas (frente B)
// Gente e bicho no mesmo pergaminho: silhueta arredondada de
// aquarela (luz em cima à esquerda, sombra quente embaixo à
// direita, manchas translúcidas desencontradas) com contorno de
// tinta marrom — nada de bloco quadrado. Os helpers recebem a
// forma como caminho e pintam wash + tinta por cima; a variação
// (seed) só desloca manchas dentro da silhueta, então a mesma
// variante assada serve para todo indivíduo igual (teto de
// texturas intacto) e nenhum desenho depende do relógio cru.

// Suaviza um limiar 0..1 (língua do cachorro, faísca da forja,
// salto do peixe): nasce e morre sem pop, em vez de ligar/desligar.
export const smoothStep01 = (v: number): number => {
  const t = Math.max(0, Math.min(1, v));
  return t * t * (3 - 2 * t);
};

// Fase de pose em baldes (bake do Pixi): devolve o centro do balde
// deslocado de meio passo, para quadros vizinhos diferirem o mínimo
// (ex.: 4 baldes de batedor/ladrão viram sin ±0,71 alternando, sem
// o bob saltar de 0 a 1 entre texturas). Contínuo no tempo dentro
// do Canvas; no bake, só o índice do balde entra na chave.
export function poseBucketPhase(
  time: number, rate: number, buckets: number, offset = 0,
): { bucket: number; phase: number } {
  const n = Math.max(1, Math.round(buckets));
  const raw = Math.floor(time * rate + offset);
  const bucket = ((raw % n) + n) % n;
  return { bucket, phase: ((bucket + 0.5) / n) * Math.PI * 2 };
}

// Contorno de tinta padrão das criaturas.
export function inkOutline(ctx: Ctx, width = 1.5, alpha = 0.58): void {
  ctx.strokeStyle = `rgba(74,52,33,${alpha.toFixed(3)})`;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
}

// Pinta um caminho já traçado como aquarela: base, luz deslocada,
// sombra quente e grão de papel recortados na silhueta, e por fim
// o contorno de tinta. `path` é chamado de novo para clip/stroke.
export function washShape(
  ctx: Ctx, path: () => void, color: string,
  opts?: { seed?: number; ink?: number; light?: number; shade?: number;
    cx?: number; cy?: number; r?: number },
): void {
  const seed = opts?.seed ?? 0;
  ctx.fillStyle = color;
  path();
  ctx.fill();
  ctx.save();
  path();
  ctx.clip();
  // luz e sombra como véus translúcidos sobre a forma inteira:
  // o clip faz o trabalho; cx/cy/r só posicionam os véus
  const cx = opts?.cx ?? 0, cy = opts?.cy ?? 0, r = opts?.r ?? 60;
  ctx.fillStyle = `rgba(255,244,214,${(opts?.light ?? 0.16).toFixed(3)})`;
  ctx.fillRect(cx - r, cy - r, r * 1.2, r * 2);
  ctx.fillStyle = `rgba(88,58,32,${(opts?.shade ?? 0.15).toFixed(3)})`;
  ctx.fillRect(cx + r * 0.07, cy - r, r * 0.93, r * 2);
  ctx.fillStyle = `rgba(88,58,32,${((opts?.shade ?? 0.15) * 0.7).toFixed(3)})`;
  ctx.fillRect(cx - r, cy + r * 0.1, r * 2, r * 0.9);
  // grão: pontinhos determinísticos pela variante (seed pequeno)
  for (let i = 0; i < 5; i++) {
    const gx = cx - r * 0.45 + paperHash(seed, i * 3.7, 43) * r * 0.9;
    const gy = cy - r * 0.5 + paperHash(i * 5.3, seed, 47) * r;
    ctx.fillStyle = i % 2
      ? "rgba(255,248,225,0.13)" : "rgba(96,68,40,0.10)";
    ctx.beginPath();
    ctx.ellipse(gx, gy, 2.6 + paperHash(seed + i, 1, 53) * 2.4, 1.7,
      paperHash(i, seed, 59) * 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if ((opts?.ink ?? 1.5) > 0) {
    path();
    inkOutline(ctx, opts?.ink ?? 1.5);
  }
}

// Elipse aquarelada com tinta (corpo, cabeça, focinho, carga).
export function washEllipse(
  ctx: Ctx, x: number, y: number, rx: number, ry: number,
  color: string, rot = 0, seed = 0, ink = 1.4,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  washShape(ctx, () => {
    ctx.beginPath();
    ctx.ellipse(0, 0, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
  }, color, { seed, ink });
  ctx.restore();
}

// Mancha arredondada por pontos de controle (tronco, vestido,
// manto, capa): curva suave passando perto dos pontos, sem quina.
export function blobPath(ctx: Ctx, pts: [number, number][]): void {
  if (pts.length < 3) {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    return;
  }
  ctx.beginPath();
  const mid = (a: [number, number], b: [number, number]): [number, number] =>
    [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const start = mid(pts[pts.length - 1]!, pts[0]!);
  ctx.moveTo(start[0], start[1]);
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const m = mid(p, pts[(i + 1) % pts.length]!);
    ctx.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  ctx.closePath();
}

export function washBlob(
  ctx: Ctx, pts: [number, number][], color: string,
  seed = 0, ink = 1.5,
): void {
  const cx = pts.reduce((a, p) => a + p[0], 0) / Math.max(1, pts.length);
  const cy = pts.reduce((a, p) => a + p[1], 0) / Math.max(1, pts.length);
  const r = Math.max(8, ...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
  washShape(ctx, () => blobPath(ctx, pts), color, { seed, ink, cx, cy, r });
}

// Membro/cabo como cápsula afunilada com tinta por baixo e fio de
// luz por cima — perna, braço, pescoço, rabo e cabo de ferramenta
// saem do retângulo sem custar textura nova.
export function capsule(
  ctx: Ctx, x1: number, y1: number, x2: number, y2: number,
  width: number, color: string, ink = true,
): void {
  ctx.lineCap = "round";
  if (ink) {
    ctx.strokeStyle = "rgba(74,52,33,0.45)";
    ctx.lineWidth = width + 1.7;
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
  ctx.strokeStyle = "rgba(255,244,214,0.28)";
  ctx.lineWidth = Math.max(0.8, width * 0.34);
  ctx.beginPath();
  ctx.moveTo(x1 - width * 0.16, y1 - width * 0.1);
  ctx.lineTo(x2 - width * 0.16, y2 - width * 0.1);
  ctx.stroke();
}

// Balão de humor em papel: nuvenzinha de pergaminho com tinta e
// rabicho curvo, no lugar do retângulo branco.
export function paperBubble(
  ctx: Ctx, x: number, y: number, w: number, h: number,
  tailX: number, tailY: number, seed = 0,
): void {
  const pts: [number, number][] = [
    [x - w / 2, y - h * 0.28], [x - w * 0.3, y - h / 2],
    [x + w * 0.18, y - h / 2], [x + w / 2, y - h * 0.24],
    [x + w / 2, y + h * 0.3], [x + w * 0.16, y + h / 2],
    [x - w * 0.34, y + h / 2], [x - w / 2, y + h * 0.26],
  ];
  // rabicho primeiro (fica sob a nuvem)
  ctx.fillStyle = PARCHMENT.paperLight;
  ctx.beginPath();
  ctx.moveTo(x - w * 0.18, y + h * 0.42);
  ctx.quadraticCurveTo(tailX + 2, tailY - 3, tailX, tailY);
  ctx.quadraticCurveTo(tailX + 5, tailY - 5, x + w * 0.08, y + h * 0.46);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(110,82,50,0.6)";
  ctx.lineWidth = 1.2;
  ctx.stroke();
  washBlob(ctx, pts, PARCHMENT.paperLight, seed, 1.3);
}
