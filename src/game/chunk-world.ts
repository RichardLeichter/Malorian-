// Arquitetura de chunks estilo Minecraft + atlas blocado (puro, testável).
// Regra central: custo por quadro é função da TELA, não do tamanho do
// mundo. Chunk longe = 1 textura assada; entidade individual só perto.
import { wasmNumericBatch } from "./wasm-core";

export const WORLD_CHUNK = 320;

export interface ChunkCoord { cx: number; cy: number }
export const chunkOf = (x: number, y: number, ox = 0, oy = 0): ChunkCoord => ({
  cx: Math.floor((x + ox) / WORLD_CHUNK),
  cy: Math.floor((y + oy) / WORLD_CHUNK),
});
export const chunkKey = (cx: number, cy: number) => `${cx},${cy}`;

// Dirty por chunk: mudança local só reassava os chunks tocados (+vizinhos
// se encosta na borda), nunca o mundo inteiro.
export class DirtyChunks {
  private set = new Set<string>();
  mark(x: number, y: number, radius = 0, ox = 0, oy = 0) {
    const a = chunkOf(x - radius, y - radius, ox, oy);
    const b = chunkOf(x + radius, y + radius, ox, oy);
    for (let cy = a.cy; cy <= b.cy; cy++)
      for (let cx = a.cx; cx <= b.cx; cx++) this.set.add(chunkKey(cx, cy));
  }
  has(cx: number, cy: number) { return this.set.has(chunkKey(cx, cy)); }
  take(cx: number, cy: number) { return this.set.delete(chunkKey(cx, cy)); }
  get size() { return this.set.size; }
  clear() { this.set.clear(); }
}

// LRU com teto de entradas E bytes (memória limitada ao explorar).
export class ByteLru<V> {
  private map = new Map<string, { v: V; bytes: number }>();
  bytes = 0;
  constructor(private capEntries: number, private capBytes: number,
    private onEvict?: (v: V) => void) {}
  get(k: string): V | undefined {
    const e = this.map.get(k); if (!e) return undefined;
    this.map.delete(k); this.map.set(k, e); return e.v;
  }
  set(k: string, v: V, bytes: number) {
    const old = this.map.get(k);
    if (old) { this.bytes -= old.bytes; this.map.delete(k); }
    this.map.set(k, { v, bytes }); this.bytes += bytes;
    while (this.map.size > this.capEntries || this.bytes > this.capBytes) {
      const first = this.map.entries().next().value;
      if (!first || first[0] === k) break;
      this.map.delete(first[0]); this.bytes -= first[1].bytes;
      this.onEvict?.(first[1].v);
    }
  }
  get size() { return this.map.size; }
  clear() { for (const e of this.map.values()) this.onEvict?.(e.v); this.map.clear(); this.bytes = 0; }
}

// Política de zoom out: tetos que caem com a escala (unidades visíveis
// sobem, detalhe por entidade desce). É o que impede o zoom afastado
// de desenhar milhares de sprites de poucos pixels.
export interface ZoomOutPolicy {
  lod: 0 | 1 | 2;
  treeKeep: number;      // fração determinística de árvores individuais
  agentCap: number;      // marcadores de aldeão por quadro
  animalCap: number;
  labelCap: number;
  particleCap: number;
  shadows: boolean;
  scenes: boolean;       // cenas episódicas animadas
  waterPasses: number;
}
export function zoomOutPolicy(scale: number, detail = 2): ZoomOutPolicy {
  const rust = wasmNumericBatch(3, [scale, detail], 9);
  if (rust) return {
    lod: rust[0] as 0 | 1 | 2, treeKeep: rust[1]!, agentCap: rust[2]!,
    animalCap: rust[3]!, labelCap: rust[4]!, particleCap: rust[5]!,
    shadows: rust[6] !== 0, scenes: rust[7] !== 0, waterPasses: rust[8]!,
  };
  if (scale < 0.45) return { lod: 0, treeKeep: 0.34, agentCap: 90, animalCap: 40, labelCap: 8, particleCap: 40, shadows: false, scenes: false, waterPasses: 1 };
  if (scale < 0.62) return { lod: 0, treeKeep: 0.5, agentCap: 140, animalCap: 64, labelCap: 14, particleCap: 80, shadows: false, scenes: false, waterPasses: 1 };
  if (scale < 1.08) return { lod: 1, treeKeep: 0.82, agentCap: 240, animalCap: 120, labelCap: 28, particleCap: 180, shadows: detail > 0, scenes: true, waterPasses: 2 };
  return { lod: 2, treeKeep: 1, agentCap: 9999, animalCap: 9999, labelCap: 64, particleCap: 512, shadows: true, scenes: true, waterPasses: 3 };
}
// Amostragem determinística estável (não cintila ao arrastar).
export const keepByHash = (x: number, y: number, keep: number) =>
  keep >= 1 || tileHash(Math.round(x), Math.round(y), 77) < keep;

// Entidade dormindo: fora do anel de simulação detalhada, só o macro
// (worker) avança; render nem coleta.
export const entityAwake = (
  x: number, y: number,
  view: { x0: number; y0: number; x1: number; y1: number }, ring = WORLD_CHUNK,
) => x > view.x0 - ring && x < view.x1 + ring && y > view.y0 - ring && y < view.y1 + ring;

// ---- Atlas blocado Minecraft/Terraria (desenhado em código) ----
// Tiles 16x16 de pixels com ruído determinístico por pixel: mesma
// textura em qualquer chunk, sem emenda, assada 1x no atlas.
// Tiles aprovados pelo Richard (modelos-textura.png): 32x32, 4 tons +
// estrutura, cores exatas do modelo. Trocar textura = trocar esta tabela.
export type TileKind = "grama" | "terra" | "pedra" | "areia" | "neve"
  | "agua" | "tabuas" | "tijolo" | "telhado" | "folhas" | "tronco" | "pedregulho"
  | "ouro" | "esmeralda" | "pantano" | "deserto";
export const TILE_KINDS: TileKind[] = ["grama", "terra", "pedra", "areia", "neve", "agua", "tabuas", "tijolo", "telhado", "folhas", "tronco", "pedregulho", "ouro", "esmeralda", "pantano", "deserto"];
const hex = (h: string): [number, number, number] =>
  [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
export const TILE_TONES: Record<TileKind, string[]> = {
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
export const TILE_BASE: Record<TileKind, [number, number, number]> =
  Object.fromEntries(TILE_KINDS.map((k) => [k, hex(TILE_TONES[k][0]!)])) as Record<TileKind, [number, number, number]>;
export function tileHash(x: number, y: number, salt = 0): number {
  let h = Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263)
    + Math.imul(salt + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// Cor de um pixel do tile: ruído em 4 tons + estrutura (tábua/tijolo/
// telha têm fileiras; grama tem topo claro; folhas têm buracos escuros).
export function tilePixel(kind: TileKind, px: number, py: number, seed = 0): [number, number, number] {
  const tones = TILE_TONES[kind];
  const n = tileHash(px, py, seed + kind.length * 31);
  let tone = n < 0.45 ? tones[0]! : tones[Math.floor(tileHash(px, py, seed + 7) * 4)]!;
  const dark = tones[3]!;
  if ((kind === "tabuas" || kind === "tronco") && py % 8 === 0) tone = dark;
  if (kind === "tabuas" && [8, 24, 12, 28].some((x, i) => px === x && Math.floor(py / 8) === i)) tone = dark;
  if ((kind === "tijolo" || kind === "pedregulho") && py % 8 === 0) tone = dark;
  if ((kind === "tijolo" || kind === "pedregulho") && (px + (Math.floor(py / 8) % 2) * 8) % 16 === 0) tone = dark;
  if (kind === "telhado" && (py % 6 === 0 || (px + (Math.floor(py / 6) % 2) * 4) % 8 === 0)) tone = dark;
  if (kind === "folhas" && tileHash(px >> 2, py >> 2, seed + 3) > 0.72) tone = tones[Math.floor(n * 4)]!;
  if ((kind === "ouro" || kind === "esmeralda") && tileHash(px >> 2, py >> 2, seed + 5) > 0.86) tone = dark;
  if ((kind === "agua" || kind === "pantano") && py % 8 === 4 && (px + (py % 16)) % 12 < 7) tone = tones[3]!;
  return hex(tone);
}
// Atlas: grade de tiles; UV de cada kind (batching: 1 textura p/ tudo).
export const ATLAS_TILE = 32;
export const atlasUv = (kind: TileKind) => {
  const i = TILE_KINDS.indexOf(kind);
  const cols = 4;
  return { x: (i % cols) * ATLAS_TILE, y: Math.floor(i / cols) * ATLAS_TILE, w: ATLAS_TILE, h: ATLAS_TILE };
};
export function paintTileAtlas(
  create: (w: number, h: number) => { canvas: unknown; put: (data: Uint8ClampedArray, w: number, h: number) => void },
) {
  const cols = 4, rows = Math.ceil(TILE_KINDS.length / cols);
  const w = cols * ATLAS_TILE, h = rows * ATLAS_TILE;
  const data = new Uint8ClampedArray(w * h * 4);
  TILE_KINDS.forEach((kind, i) => {
    const ox = (i % cols) * ATLAS_TILE, oy = Math.floor(i / cols) * ATLAS_TILE;
    for (let py = 0; py < ATLAS_TILE; py++) for (let px = 0; px < ATLAS_TILE; px++) {
      const [r, g, b] = tilePixel(kind, px, py);
      const o = ((oy + py) * w + ox + px) * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
    }
  });
  const made = create(w, h); made.put(data, w, h);
  return made.canvas;
}
// Estimativa honesta de draw calls: sprites com texturas distintas
// quebram lote; atlas/chunk = 1 por grupo.
export const estimateDrawCalls = (sprites: number, distinctTextures: number, graphicsLayers = 14) =>
  Math.min(sprites, Math.max(1, distinctTextures)) + graphicsLayers;

// LOD do chunk assado por scale de tela, com histerese. O limiar do
// LOD longe acompanha o LOD de entidade (0,62): no zoom-out máximo do
// celular (scale ~0,51, 760 un. visíveis) o chunk assava em LOD1
// (SS 1,8 = canvas 576px para 328px físicos na tela, 3,1x os pixels
// necessários, 18-28 chunks/camada). Em LOD0 o SS é 1,05 (336px,
// ~1:1 com a tela) e a miudeza do decor some — subpixel nesse zoom.
export function chunkLodForScale(scale: number, prev = 1): 0 | 1 | 2 {
  if (prev === 0 && scale < 0.67) return 0;
  if (prev === 2 && scale >= 0.8) return 2;
  if (prev === 1 && scale >= 0.57 && scale < 0.9) return 1;
  return scale < 0.62 ? 0 : scale < 0.85 ? 1 : 2;
}

// Orçamento GLOBAL de bake/upload por quadro (scheduler único).
// Antes cada sistema tinha o seu teto e eles empilhavam no mesmo
// quadro: terreno <=6ms + overlay <=6ms (chunk novo SEM teto: até 28
// bakes de overlay num quadro ao revelar área nova) + entidade <=7ms
// + cena sem orçamento + uploads de entidade sem teto. Agora todos
// debitam do mesmo orçamento: quem chega depois espera o próximo
// quadro sobre o stale/backdrop, e o total de bake do quadro tem
// teto conhecido. Progresso garantido: o primeiro job do quadro
// sempre pode assar (senão área nova nunca carregaria).
export class FrameBakeBudget {
  private budgetMs = 0;
  private uploadCap = 0;
  spentMs = 0;
  uploads = 0;
  jobs = 0;
  begin(budgetMs: number, uploadCap: number): void {
    this.budgetMs = Math.max(0, budgetMs);
    this.uploadCap = Math.max(0, Math.floor(uploadCap));
    this.spentMs = 0;
    this.uploads = 0;
    this.jobs = 0;
  }
  remainingMs(): number {
    return Math.max(0, this.budgetMs - this.spentMs);
  }
  // Pode assar mais um job? Primeiro job sempre pode (progresso).
  canBake(): boolean {
    return this.jobs === 0 || this.spentMs < this.budgetMs;
  }
  charge(ms: number): void {
    if (ms > 0) this.spentMs += ms;
    this.jobs += 1;
  }
  // Upload de textura (GPU + mipmap): teto por quadro entre chunk,
  // entidade e cena. Prioridade (ghost/seleção) fura o teto.
  claimUpload(priority = false): boolean {
    if (!priority && this.uploads >= this.uploadCap) return false;
    this.uploads += 1;
    return true;
  }
  get exhausted(): boolean {
    return this.jobs > 0 && this.spentMs >= this.budgetMs;
  }
}
