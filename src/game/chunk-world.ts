// Arquitetura de chunks estilo Minecraft + atlas blocado (puro, testável).
// Regra central: custo por quadro é função da TELA, não do tamanho do
// mundo. Chunk longe = 1 textura assada; entidade individual só perto.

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
export type TileKind = "grama" | "terra" | "pedra" | "areia" | "neve"
  | "agua" | "tabuas" | "tijolo" | "telhado" | "folhas" | "tronco" | "pedregulho";
export const TILE_KINDS: TileKind[] = ["grama", "terra", "pedra", "areia", "neve", "agua", "tabuas", "tijolo", "telhado", "folhas", "tronco", "pedregulho"];
export const TILE_BASE: Record<TileKind, [number, number, number]> = {
  grama: [156, 196, 94], terra: [134, 96, 67], pedra: [128, 128, 128],
  areia: [219, 207, 163], neve: [240, 248, 248], agua: [77, 163, 184],
  tabuas: [168, 136, 82], tijolo: [150, 97, 83], telhado: [172, 74, 52],
  folhas: [56, 118, 38], tronco: [106, 84, 50], pedregulho: [110, 110, 110],
};
export function tileHash(x: number, y: number, salt = 0): number {
  let h = Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263)
    + Math.imul(salt + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// Cor de um pixel do tile: ruído em 4 tons + estrutura (tábua/tijolo/
// telha têm fileiras; grama tem topo claro; folhas têm buracos escuros).
export function tilePixel(kind: TileKind, px: number, py: number, seed = 0): [number, number, number] {
  const [r, g, b] = TILE_BASE[kind];
  const n = tileHash(px, py, seed + kind.length * 31);
  let k = 0.86 + Math.floor(n * 4) * 0.09; // 4 tons blocados
  if (kind === "tabuas" && py % 4 === 3) k *= 0.72;
  if (kind === "tabuas" && (px + (py >> 2) * 8) % 16 === 0) k *= 0.8;
  if (kind === "tijolo" && (py % 4 === 3 || (px + ((py >> 2) % 2) * 4) % 8 === 7)) k *= 0.78;
  if (kind === "telhado" && py % 5 === 4) k *= 0.7;
  if (kind === "telhado" && px % 4 === 3) k *= 0.88;
  if (kind === "folhas" && n > 0.82) k *= 0.55;
  if (kind === "pedregulho" && (px % 5 === 0 || py % 5 === 0)) k *= 0.74;
  if (kind === "tronco" && px % 4 === 0) k *= 0.74;
  if (kind === "agua" && (py + ((px >> 2) % 2)) % 6 === 0) k *= 1.22;
  return [Math.min(255, r * k), Math.min(255, g * k), Math.min(255, b * k)];
}
// Atlas: grade de tiles; UV de cada kind (batching: 1 textura p/ tudo).
export const ATLAS_TILE = 16;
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
