// Núcleo orientado a dados do motor de Maloria.
//
// O jogo continua desenhando exatamente os mesmos blocos, NPCs e menus —
// o que muda é o caminho quente por baixo: entidades frequentes moram em
// typed arrays (SoA), vizinhança é spatial hash, partículas são pool sem
// alocação por quadro, chunks/tiles entram e saem por um streamer com
// orçamento por quadro e cache LRU, e a névoa de exploração é um bitset
// compacto. React/DOM cuida só da interface; nenhuma entidade do mundo é
// um nó DOM. Tudo aqui é determinístico e testável fora do navegador.

import { wasmParticlesUpdate, wasmReady } from "./wasm-core";

// ------------------------------------------------------------ spatial hash
// Grade espacial reutilizável: insert/query sem alocar arrays novos a
// cada quadro (os baldes são reaproveitados entre rebuilds).
export class SpatialHash<T extends { x: number; y: number }> {
  private buckets = new Map<number, T[]>();
  private usedKeys: number[] = [];
  constructor(private cell = 64) {}
  private key(cx: number, cy: number): number {
    // coordenadas do mundo cabem em ±8192 células com folga
    return (cx + 8192) * 16384 + (cy + 8192);
  }
  clear(): void {
    for (const k of this.usedKeys) {
      const b = this.buckets.get(k);
      if (b) b.length = 0;
    }
    this.usedKeys.length = 0;
  }
  insert(item: T): void {
    const cx = Math.floor(item.x / this.cell);
    const cy = Math.floor(item.y / this.cell);
    const k = this.key(cx, cy);
    let b = this.buckets.get(k);
    if (!b) { b = []; this.buckets.set(k, b); }
    if (b.length === 0) this.usedKeys.push(k);
    b.push(item);
  }
  rebuild(items: Iterable<T>): void {
    this.clear();
    for (const item of items) this.insert(item);
  }
  // Visita vizinhos dentro do raio (células que o círculo toca).
  forEachNear(x: number, y: number, radius: number, fn: (item: T) => void): void {
    const cx0 = Math.floor((x - radius) / this.cell);
    const cx1 = Math.floor((x + radius) / this.cell);
    const cy0 = Math.floor((y - radius) / this.cell);
    const cy1 = Math.floor((y + radius) / this.cell);
    const r2 = radius * radius;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const b = this.buckets.get(this.key(cx, cy));
        if (!b) continue;
        for (const item of b) {
          const dx = item.x - x, dy = item.y - y;
          if (dx * dx + dy * dy <= r2) fn(item);
        }
      }
    }
  }
  nearest(x: number, y: number, radius: number, accept?: (item: T) => boolean): T | null {
    let best: T | null = null;
    let bestD2 = radius * radius;
    this.forEachNear(x, y, radius, (item) => {
      if (accept && !accept(item)) return;
      const dx = item.x - x, dy = item.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = item; }
    });
    return best;
  }
  get bucketCount(): number { return this.usedKeys.length; }
}

// ------------------------------------------------------------ partículas SoA
// Pool de partículas em Structure-of-Arrays: posição/velocidade/vida em
// Float32Array, tipo em Uint8Array, cor de "burst" empacotada em
// Uint32Array. Spawn/update/desenho não alocam objetos; remoção é
// swap-remove O(1). Capacidade fixa = teto de memória conhecido.
export const PARTICLE_KINDS = [
  "rain", "leaf", "snow", "petal", "heat", "spark", "dust", "burst",
] as const;
export type ParticleKind = (typeof PARTICLE_KINDS)[number];
export const particleKindIndex = (kind: string): number => {
  const i = (PARTICLE_KINDS as readonly string[]).indexOf(kind);
  return i >= 0 ? i : 3;
};
export class ParticlePool {
  readonly capacity: number;
  count = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly life: Float32Array;
  readonly maxLife: Float32Array;
  readonly size: Float32Array;
  readonly kind: Uint8Array;
  readonly color: Uint32Array; // RGB empacotado (burst); 0 = cor do tipo
  constructor(capacity = 512) {
    this.capacity = capacity;
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.kind = new Uint8Array(capacity);
    this.color = new Uint32Array(capacity);
  }
  spawn(
    kind: ParticleKind, x: number, y: number, vx: number, vy: number,
    life: number, size: number, colorRgb = 0,
  ): boolean {
    if (this.count >= this.capacity) return false;
    const i = this.count++;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.life[i] = life; this.maxLife[i] = life; this.size[i] = size;
    this.kind[i] = particleKindIndex(kind);
    this.color[i] = colorRgb;
    return true;
  }
  private swapRemove(i: number): void {
    const last = --this.count;
    if (i === last) return;
    this.x[i] = this.x[last]!; this.y[i] = this.y[last]!;
    this.vx[i] = this.vx[last]!; this.vy[i] = this.vy[last]!;
    this.life[i] = this.life[last]!; this.maxLife[i] = this.maxLife[last]!;
    this.size[i] = this.size[last]!; this.kind[i] = this.kind[last]!;
    this.color[i] = this.color[last]!;
  }
  // Avança todas as partículas; devolve quantas morreram. `bounds`
  // descarta quem saiu do mundo (chuva que passou do mapa etc.).
  update(
    dt: number, time: number,
    bounds?: { x0: number; y0: number; x1: number; y1: number },
  ): number {
    // núcleo Rust/WASM quando pronto (mesma matemática, testado contra
    // este TS); sem WASM, o laço abaixo é o fallback idêntico
    if (wasmReady() && this.count > 0) {
      const r = wasmParticlesUpdate(this, this.count, dt, time, bounds);
      if (r) { this.count = r.count; return r.died; }
    }
    let died = 0;
    for (let i = this.count - 1; i >= 0; i--) {
      this.life[i] = this.life[i]! - dt;
      const kind = this.kind[i]!;
      if (kind === 5) this.vy[i] = this.vy[i]! + 260 * dt; // spark cai
      else if (kind === 7) this.vy[i] = this.vy[i]! + 130 * dt; // burst cai
      const sway = kind === 0 ? 0 : Math.sin(time * 2.2 + this.y[i]! * 0.05) * 16 * dt;
      this.x[i] = this.x[i]! + this.vx[i]! * dt + sway;
      this.y[i] = this.y[i]! + this.vy[i]! * dt;
      const out = bounds !== undefined
        && (this.x[i]! < bounds.x0 || this.x[i]! > bounds.x1
          || this.y[i]! < bounds.y0 || this.y[i]! > bounds.y1);
      if (this.life[i]! <= 0 || out) { this.swapRemove(i); died += 1; }
    }
    return died;
  }
  clear(): void { this.count = 0; }
}
export const packRgb = (hex: string): number => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  return m ? parseInt(m[1]!, 16) : 0xffd97a;
};
export const unpackRgbCss = (rgb: number, alpha: number): string =>
  `rgba(${(rgb >> 16) & 255},${(rgb >> 8) & 255},${rgb & 255},${alpha.toFixed(3)})`;

// ------------------------------------------------------------ streamer LRU
// Cache de chunks/tiles com teto de memória, orçamento de construção por
// quadro e dirty-tracking: quem pede um pedaço que não existe entra na
// fila; o streamer constrói do centro para a borda até o orçamento de
// milissegundos acabar, e o resto espera o próximo quadro (o chamador
// desenha o nível anterior/fundo enquanto isso). Pedaço longe sai pelo
// LRU. É o mesmo mecanismo para terreno, fertilidade e tiles do mapa.
export interface StreamerStats {
  size: number; capacity: number; hits: number; misses: number;
  builds: number; evictions: number; queued: number; lastBuildMs: number;
}
export class ChunkStreamer<T> {
  private cache = new Map<string, T>();
  private dirty = new Set<string>();
  private queue: { id: string; priority: number; build: () => T | null }[] = [];
  private queuedIds = new Set<string>();
  hits = 0; misses = 0; builds = 0; evictions = 0; lastBuildMs = 0;
  constructor(private capacity = 64) {}
  get size(): number { return this.cache.size; }
  // Teto de memória ajustável pela qualidade: encolher despeja o LRU.
  setCapacity(capacity: number): void {
    this.capacity = Math.max(8, capacity);
    while (this.cache.size > this.capacity) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
      this.dirty.delete(oldest);
      this.evictions += 1;
    }
  }
  has(id: string): boolean { return this.cache.has(id) && !this.dirty.has(id); }
  // Busca e marca como recentemente usado. Dirty conta como ausente.
  get(id: string): T | undefined {
    const hit = this.cache.get(id);
    if (hit === undefined || this.dirty.has(id)) { this.misses += 1; return undefined; }
    this.hits += 1;
    this.cache.delete(id);
    this.cache.set(id, hit);
    return hit;
  }
  peek(id: string): T | undefined { return this.cache.get(id); }
  set(id: string, value: T): void {
    this.dirty.delete(id);
    if (this.cache.has(id)) this.cache.delete(id);
    this.cache.set(id, value);
    while (this.cache.size > this.capacity) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
      this.dirty.delete(oldest);
      this.evictions += 1;
    }
  }
  // Invalida pedaços (obra nova, estação virada): o próximo pedido
  // reconstrói; o valor velho pode servir de fundo até lá via peek().
  markDirty(id: string): void { if (this.cache.has(id)) this.dirty.add(id); }
  markAllDirty(): void { for (const id of this.cache.keys()) this.dirty.add(id); }
  clear(): void {
    this.cache.clear();
    this.dirty.clear();
    this.queue.length = 0;
    this.queuedIds.clear();
  }
  request(id: string, priority: number, build: () => T | null): void {
    if (this.has(id) || this.queuedIds.has(id)) return;
    this.queuedIds.add(id);
    this.queue.push({ id, priority, build });
  }
  // Constrói até o orçamento (ms) acabar, menor prioridade primeiro
  // (distância ao centro da tela). Devolve quantos nasceram.
  pump(budgetMs: number, now: () => number = () => performance.now()): number {
    if (this.queue.length === 0) return 0;
    this.queue.sort((a, b) => a.priority - b.priority);
    const start = now();
    let built = 0;
    while (this.queue.length > 0) {
      const job = this.queue[0]!;
      // sempre constrói pelo menos um: progresso garantido mesmo em
      // aparelho lento (senão o mapa nunca terminaria de carregar)
      if (built > 0 && now() - start >= budgetMs) break;
      this.queue.shift();
      this.queuedIds.delete(job.id);
      const t0 = now();
      const value = job.build();
      this.lastBuildMs = now() - t0;
      if (value !== null) { this.set(job.id, value); this.builds += 1; built += 1; }
    }
    return built;
  }
  stats(): StreamerStats {
    return {
      size: this.cache.size, capacity: this.capacity,
      hits: this.hits, misses: this.misses, builds: this.builds,
      evictions: this.evictions, queued: this.queue.length,
      lastBuildMs: this.lastBuildMs,
    };
  }
}

// ------------------------------------------------------------ bitset da névoa
// Exploração como bits: 1 bit por célula em vez de 1 caractere. O save
// continua guardando a string "0"/"1" de sempre (compatível), mas em
// memória revelar/contar/fronteira trabalha sobre Uint8Array — revelar
// uma estrada longa não copia a string inteira a cada amostra.
export class ExploredBitset {
  readonly bits: Uint8Array;
  private knownCount = 0;
  constructor(readonly cols: number, readonly rows: number, from?: string) {
    this.bits = new Uint8Array(Math.ceil((cols * rows) / 8));
    if (from) this.load(from);
  }
  load(from: string): void {
    this.bits.fill(0);
    this.knownCount = 0;
    const n = Math.min(from.length, this.cols * this.rows);
    for (let i = 0; i < n; i++) {
      if (from[i] === "1") {
        this.bits[i >> 3] = this.bits[i >> 3]! | (1 << (i & 7));
        this.knownCount += 1;
      }
    }
  }
  get(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return false;
    const i = cy * this.cols + cx;
    return (this.bits[i >> 3]! & (1 << (i & 7))) !== 0;
  }
  // Devolve true se a célula era nova.
  set(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return false;
    const i = cy * this.cols + cx;
    const mask = 1 << (i & 7);
    if ((this.bits[i >> 3]! & mask) !== 0) return false;
    this.bits[i >> 3] = this.bits[i >> 3]! | mask;
    this.knownCount += 1;
    return true;
  }
  get known(): number { return this.knownCount; }
  get share(): number { return this.knownCount / (this.cols * this.rows); }
  toString(): string {
    const out = new Array<string>(this.cols * this.rows);
    for (let i = 0; i < out.length; i++) {
      out[i] = (this.bits[i >> 3]! & (1 << (i & 7))) !== 0 ? "1" : "0";
    }
    return out.join("");
  }
  // Segmentos da fronteira do conhecido (arestas entre célula conhecida
  // e névoa), calculados uma vez por mudança — não a cada quadro.
  frontier(): { x0: number; y0: number; x1: number; y1: number }[] {
    const segs: { x0: number; y0: number; x1: number; y1: number }[] = [];
    for (let cy = 0; cy < this.rows; cy++) {
      for (let cx = 0; cx < this.cols; cx++) {
        if (!this.get(cx, cy)) continue;
        if (!this.get(cx, cy - 1)) segs.push({ x0: cx, y0: cy, x1: cx + 1, y1: cy });
        if (!this.get(cx, cy + 1)) segs.push({ x0: cx, y0: cy + 1, x1: cx + 1, y1: cy + 1 });
        if (!this.get(cx - 1, cy)) segs.push({ x0: cx, y0: cy, x1: cx, y1: cy + 1 });
        if (!this.get(cx + 1, cy)) segs.push({ x0: cx + 1, y0: cy, x1: cx + 1, y1: cy + 1 });
      }
    }
    return segs;
  }
  // Hash barato para chave de cache de tiles de névoa.
  hash(): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < this.bits.length; i++) {
      h ^= this.bits[i]!;
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
}

// ------------------------------------------------------------ pirâmide de tiles
// Mapa grande estilo JourneyMap/Google Maps: o mundo é fatiado em tiles
// de 256px em níveis de detalhe (LOD). Abrir/pan/zoom desenha só os
// tiles que cruzam a tela no nível certo — explorar o mundo inteiro não
// aumenta o custo por quadro.
export const TILE_PX = 256;
// Nível 0 = mundo inteiro em poucos tiles; cada nível dobra a resolução
// (unidades do mundo por pixel do tile cai pela metade).
export function tileLevelForScale(scale: number, baseUnitsPerPx: number): number {
  // scale = px de tela por unidade do mundo; queremos tile ~1:1 na tela
  const want = 1 / Math.max(0.0001, scale); // unidades por px de tela
  const level = Math.round(Math.log2(baseUnitsPerPx / want));
  return Math.max(0, Math.min(4, level));
}
export interface VisibleTile { level: number; tx: number; ty: number; id: string }
export function visibleTiles(
  level: number, tileWorldSize: number,
  view: { x0: number; y0: number; x1: number; y1: number },
  world: { x0: number; y0: number; x1: number; y1: number },
): VisibleTile[] {
  const tx0 = Math.max(0, Math.floor((view.x0 - world.x0) / tileWorldSize));
  const ty0 = Math.max(0, Math.floor((view.y0 - world.y0) / tileWorldSize));
  const tx1 = Math.min(
    Math.ceil((world.x1 - world.x0) / tileWorldSize) - 1,
    Math.floor((view.x1 - world.x0) / tileWorldSize),
  );
  const ty1 = Math.min(
    Math.ceil((world.y1 - world.y0) / tileWorldSize) - 1,
    Math.floor((view.y1 - world.y0) / tileWorldSize),
  );
  const out: VisibleTile[] = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      out.push({ level, tx, ty, id: `${level}/${tx}/${ty}` });
    }
  }
  return out;
}

// ------------------------------------------------------------ simulação em camadas
// Perto da câmera: NPC completo a cada quadro. Anel médio: passos de
// ~0,09s. Longe: agregado em passos de ~0,35s seguindo a mesma rota e
// rotina (sem teleporte). Região/caravana/expedição longe já são
// agregados por dia no motor de regras.
export type SimTier = "perto" | "medio" | "longe";
export function simTierFor(
  x: number, y: number,
  view: { x0: number; y0: number; x1: number; y1: number },
  ring: number,
): SimTier {
  if (x >= view.x0 - ring && x <= view.x1 + ring
    && y >= view.y0 - ring && y <= view.y1 + ring) return "perto";
  const ring2 = ring * 2.6;
  if (x >= view.x0 - ring2 && x <= view.x1 + ring2
    && y >= view.y0 - ring2 && y <= view.y1 + ring2) return "medio";
  return "longe";
}
export const SIM_STEP: Record<SimTier, number> = {
  perto: 0, medio: 0.09, longe: 0.35,
};

// ------------------------------------------------------------ limites de zoom
// Zoom da câmera principal é zoom de CONSTRUÇÃO, medido em largura de
// mundo visível (não em multiplicador): afastar mostra no máximo
// maxViewWidth unidades — no celular, menos ainda — e aproximar para em
// minViewWidth. Assim o limite vale igual no Pequeno e no Grande: nunca
// o continente inteiro na câmera (isso é o mapa grande, em tiles), e
// aproximar de verdade continua possível no mundo maior.
export interface ZoomLimits {
  minZoom: number; maxZoom: number;
  maxViewWidth: number; minViewWidth: number;
}
// Classe de tela só pela largura do viewport (px CSS): é ela que manda
// no teto de aproximação. Celular mantém o teto de sempre (300 unidades
// de mundo na tela); tablet aproxima 1,25× mais (240) e PC 1,5× mais
// (200) para posicionar obra/campo/cerca com precisão — a célula da
// grade de construção (40 unidades) fica com ~170px no tablet típico e
// ~320px num monitor de 1600px, sem passar do ponto em que o sprite da
// obra domina a tela e borra. Toque (coarsePointer) não rebaixa mais
// tablet/PC para o teto do celular: quem tem tela grande usa a tela.
export type ViewportClass = "celular" | "tablet" | "pc";
export function viewportClassForWidth(width: number): ViewportClass {
  return width < 680 ? "celular" : width < 1280 ? "tablet" : "pc";
}
// Menor largura de mundo visível (zoom máximo) por largura de viewport.
export function closestViewWidthForViewport(width: number): number {
  const cls = viewportClassForWidth(width);
  return cls === "celular" ? 300 : cls === "tablet" ? 240 : 200;
}
export function cameraZoomLimits(
  viewW: number, viewH: number, worldW: number, worldH: number,
  coarsePointer: boolean,
): ZoomLimits {
  void coarsePointer; // assinatura mantida; a largura do viewport decide
  const cls = viewportClassForWidth(viewW);
  const maxViewWidth = cls === "celular" ? 760 : 980;
  const minViewWidth = closestViewWidthForViewport(viewW);
  const base = Math.min(viewW / Math.max(1, worldW), viewH / Math.max(1, worldH));
  const zoomForWidth = (w: number) => (viewW / w) / Math.max(0.0001, base);
  const minZoom = zoomForWidth(maxViewWidth);
  const maxZoom = Math.max(minZoom * 1.2, zoomForWidth(minViewWidth));
  return { minZoom, maxZoom, maxViewWidth, minViewWidth };
}
export const clampZoom = (zoom: number, limits: ZoomLimits): number =>
  Math.max(limits.minZoom, Math.min(limits.maxZoom, zoom));

// ------------------------------------------------------------ governador de quadro
// Orçamento de quadro com histerese: se o quadro estoura de forma
// sustentada, desce degraus (resolução interna, detalhe/partículas/
// sombras, raio de pré-carga); quando folga, sobe de volta devagar.
// Qualidade manual fixa o teto; Automática deixa o governador mandar.
export type QualityMode = "auto" | "baixa" | "media" | "alta";
export interface QualityState {
  scale: number; // resolução interna 0.55..1
  detail: 0 | 1 | 2; // 0 = econômico, 2 = cheio
  dprCap: number;
  chunkBudgetMs: number;
  ringPad: number; // pré-carga ao redor da tela (unidades do mundo)
  particleMul: number;
  cacheCap: number; // teto de chunks de terreno em memória
}
const QUALITY_PRESETS: Record<Exclude<QualityMode, "auto">, QualityState> = {
  baixa: { scale: 0.72, detail: 0, dprCap: 1, chunkBudgetMs: 4, ringPad: 0, particleMul: 0.35, cacheCap: 36 },
  media: { scale: 0.88, detail: 1, dprCap: 1.25, chunkBudgetMs: 6, ringPad: 160, particleMul: 0.65, cacheCap: 56 },
  alta: { scale: 1, detail: 2, dprCap: 2, chunkBudgetMs: 9, ringPad: 320, particleMul: 1, cacheCap: 80 },
};
export class FrameGovernor {
  mode: QualityMode = "auto";
  private ema = 16;
  private cooldown = 0;
  private autoScale = 1;
  private autoDetail: 0 | 1 | 2 = 2;
  constructor(private coarsePointer = false) {}
  setMode(mode: QualityMode): void {
    this.mode = mode;
    this.cooldown = 0;
  }
  get frameEma(): number { return this.ema; }
  state(): QualityState {
    if (this.mode !== "auto") {
      const preset = QUALITY_PRESETS[this.mode];
      return this.coarsePointer && preset.dprCap > 1.5
        ? { ...preset, dprCap: 1.5 }
        : preset;
    }
    return {
      scale: this.autoScale,
      detail: this.autoDetail,
      dprCap: this.coarsePointer ? 1.5 : 1.75,
      chunkBudgetMs: this.ema > 22 ? 4 : this.ema > 18 ? 6 : 8,
      ringPad: this.autoDetail === 2 ? 320 : this.autoDetail === 1 ? 160 : 0,
      particleMul: this.autoDetail === 2 ? 1 : this.autoDetail === 1 ? 0.65 : 0.35,
      cacheCap: this.autoDetail === 2 ? 80 : this.autoDetail === 1 ? 56 : 36,
    };
  }
  // Alimenta o governador com o tempo real do quadro; devolve true se o
  // estado mudou (quem desenha reaplica resolução/cache).
  update(frameMs: number, dtSeconds: number): boolean {
    this.ema = this.ema * 0.92 + Math.min(80, frameMs) * 0.08;
    if (this.mode !== "auto") return false;
    this.cooldown -= dtSeconds;
    if (this.cooldown > 0) return false;
    if (this.ema > 24) {
      // estourando: primeiro resolução, depois detalhe
      if (this.autoScale > 0.62) {
        this.autoScale = Math.max(0.62, this.autoScale - 0.13);
        this.cooldown = 2.2;
        return true;
      }
      if (this.autoDetail > 0) {
        this.autoDetail = (this.autoDetail - 1) as 0 | 1 | 2;
        this.cooldown = 3;
        return true;
      }
      return false;
    }
    if (this.ema < 13.5) {
      if (this.autoDetail < 2) {
        this.autoDetail = (this.autoDetail + 1) as 0 | 1 | 2;
        this.cooldown = 4;
        return true;
      }
      if (this.autoScale < 1) {
        this.autoScale = Math.min(1, this.autoScale + 0.13);
        this.cooldown = 4;
        return true;
      }
    }
    return false;
  }
}

// ------------------------------------------------------------ IA por utilidade
// Escolha de tarefa do povo: urgência da necessidade, distância,
// equipe já reservada no alvo, capacidade do alvo, habilidade de quem
// vai e memória (continuar no mesmo lugar vale um bônus — sem isso o
// povo troca de alvo a cada decisão e ninguém termina nada).
export interface UtilityInput {
  urgency: number; // 0..3 (fome/obra prioritária/colheita pronta)
  distance: number; // unidades do mundo até o alvo
  crew: number; // quantos já reservaram este alvo
  capacity: number; // quantos o alvo comporta bem
  skill: number; // 0.8..1.25
  sameAsBefore: boolean;
  jitter: number; // 0..1, desempate humano
}
export function utilityScore(u: UtilityInput): number {
  const overCrew = Math.max(0, u.crew - Math.max(1, u.capacity) + 1);
  return u.urgency * 420
    - u.distance
    - u.crew * 95
    - overCrew * 520
    + (u.skill - 1) * 160 * (1 + u.urgency)
    + (u.sameAsBefore ? 130 : 0)
    + u.jitter * 55;
}

// Reserva de tarefa/recurso: dois NPCs não vão ao mesmo alvo único
// (árvore, vaga de pesca, poço) e alvo coletivo tem capacidade. A
// reserva expira sozinha se o dono desistir/morrer de velho no caminho.
export class ReservationBook {
  private holds = new Map<string, Map<string, number>>(); // alvo -> dono -> expira em (s)
  constructor(private ttlSeconds = 26) {}
  private prune(key: string, now: number): Map<string, number> {
    let owners = this.holds.get(key);
    if (!owners) { owners = new Map(); this.holds.set(key, owners); }
    for (const [owner, expires] of owners) {
      if (expires <= now) owners.delete(owner);
    }
    return owners;
  }
  crew(key: string, exceptOwner: string, now: number): number {
    const owners = this.prune(key, now);
    let n = 0;
    for (const owner of owners.keys()) if (owner !== exceptOwner) n += 1;
    return n;
  }
  // Tenta reservar; devolve false se a capacidade já está tomada.
  reserve(key: string, owner: string, capacity: number, now: number): boolean {
    const owners = this.prune(key, now);
    if (!owners.has(owner) && owners.size >= Math.max(1, capacity)) return false;
    owners.set(owner, now + this.ttlSeconds);
    return true;
  }
  release(owner: string): void {
    for (const owners of this.holds.values()) owners.delete(owner);
  }
  get size(): number { return this.holds.size; }
}

// ------------------------------------------------------------ grade de obra
// Grade de construção compartilhada (App e renderizadores): obras e
// retângulos arrastados encaixam em múltiplos de BUILD_GRID_STEP a partir
// de uma origem — na prática, a Casa Central. Helper puro: sem estado,
// sem alocação além do objeto devolvido.
// Regra do meio-passo (empate): Math.round arredonda o .5 para cima
// (em direção a +infinito), então origin+20 encaixa em origin+40 e
// origin-20 encaixa na própria origem. Determinístico dos dois lados.
export const BUILD_GRID_STEP = 40;
export function snapToBuildGrid(
  x: number, y: number, originX: number, originY: number,
): { x: number; y: number } {
  const snap = (v: number, origin: number) =>
    origin + Math.round((v - origin) / BUILD_GRID_STEP) * BUILD_GRID_STEP + 0; // +0 mata o -0
  return { x: snap(x, originX), y: snap(y, originY) };
}

// ------------------------------------------------------------ culling + LOD
// Decisões puras de desenho (testáveis sem navegador): quem entra na
// tela e com quanto detalhe. Os dois renderizadores (Canvas e Pixi)
// consultam as mesmas funções — longe não vira sprite nem entra em
// loop de desenho, e o detalhe cai por tamanho na tela, não por chute.
//
// Limiares (scale = px de tela por unidade do mundo; aldeão tem ~24
// unidades de altura, bicho ~16):
// - longe  (scale < 0.62): aldeão < ~15px na tela. Marcador simples
//   (bloco + cabeça, cor do ofício/espécie), sem animação por entidade,
//   sem sombra, sem rótulo miúdo, sem partícula desenhada.
// - médio  (0.62..1.08): sprite simples (o desenho "de longe" que já
//   existia), sem sombra de entidade nem de chão, partículas pela
//   metade, balanço de árvore desligado.
// - perto  (scale >= 1.08): detalhe completo, sombra, rótulos,
//   partículas e animação por entidade.
// Histerese de ±0.05 em volta dos limiares: pinçar devagar na fronteira
// não fica piscando entre níveis (pop-in).
export type LodTier = 0 | 1 | 2; // 0 longe, 1 médio, 2 perto
export const LOD_FAR_MAX_SCALE = 0.62;
export const LOD_NEAR_MIN_SCALE = 1.08;
export const LOD_HYSTERESIS = 0.05;
export function lodForScale(scale: number, prev?: LodTier): LodTier {
  if (prev === 0 && scale < LOD_FAR_MAX_SCALE + LOD_HYSTERESIS) return 0;
  if (prev === 2 && scale >= LOD_NEAR_MIN_SCALE - LOD_HYSTERESIS) return 2;
  if (prev === 1) {
    if (scale < LOD_FAR_MAX_SCALE - LOD_HYSTERESIS) return 0;
    if (scale >= LOD_NEAR_MIN_SCALE + LOD_HYSTERESIS) return 2;
    return 1;
  }
  return scale < LOD_FAR_MAX_SCALE ? 0 : scale < LOD_NEAR_MIN_SCALE ? 1 : 2;
}
export const LOD_NAMES: Record<LodTier, string> = {
  0: "longe", 1: "medio", 2: "perto",
};

export interface ViewRect { x0: number; y0: number; x1: number; y1: number }
// Ponto dentro da viewport + anel (pad em unidades do mundo). É o teste
// único de culling: fora daqui, a entidade não é coletada nem desenhada.
export function pointInView(
  x: number, y: number, view: ViewRect, pad = 0,
): boolean {
  return x >= view.x0 - pad && x <= view.x1 + pad
    && y >= view.y0 - pad && y <= view.y1 + pad;
}
export function rectInView(
  x: number, y: number, w: number, h: number, view: ViewRect, pad = 0,
): boolean {
  return x + w >= view.x0 - pad && x <= view.x1 + pad
    && y + h >= view.y0 - pad && y <= view.y1 + pad;
}
// Quantos itens sobrevivem ao culling (para contadores e testes).
export function countInView<T extends { x: number; y: number }>(
  items: readonly T[], view: ViewRect, pad = 0,
): number {
  let n = 0;
  for (const item of items) if (pointInView(item.x, item.y, view, pad)) n += 1;
  return n;
}

// Linhas da grade de construção que cruzam [min, max] num eixo, alinhadas
// EXATAMENTE aos cruzamentos de snap: toda linha é origin + k*step, a
// mesma conta de snapToBuildGrid. Devolve a primeira linha e quantas são
// (sem alocar array: quem desenha itera em lote).
export function gridLinesInRange(
  origin: number, min: number, max: number, step = BUILD_GRID_STEP,
): { first: number; count: number } {
  const first = origin + Math.ceil((min - origin) / step) * step;
  if (first > max) return { first, count: 0 };
  return { first, count: Math.floor((max - first) / step) + 1 };
}

// Hash determinístico 0..1 (posições de rebanho dentro do cercado: o
// mesmo bicho nasce no mesmo lugar em todo quadro, sem guardar estado).
export function hash01(seed: number): number {
  let h = Math.imul(Math.floor(seed * 1000) | 0, 2654435761) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// Quantos animais DESENHAR por cabeças reais: raiz quadrada (rebanho
// grande não vira multidão de sprites), pelo menos 1 se há cabeça, com
// teto visual por cercado/espécie. Zero cabeça = zero desenho.
export function visualHerdCount(heads: number, cap: number): number {
  if (!(heads > 0) || cap <= 0) return 0;
  return Math.max(1, Math.min(cap, Math.ceil(Math.sqrt(heads) * 1.7)));
}

// Ponto dentro de polígono (cerca desenhada à mão): ray casting puro.
export function pointInPolygon(
  x: number, y: number, points: readonly (readonly [number, number])[],
): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if ((yi > y) !== (yj > y)
      && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
