// Renderizador PixiJS do Maloria (modo GPU/WebGL).
//
// A cena é a mesma do Canvas 2D — mesma câmera, mesmos agentes,
// mesmos chunks — mas composta na GPU:
// - terreno e overlay: chunks assados viram texturas de sprite, com
//   culling e cache (só reassam quando a assinatura do estado muda);
// - entidades (árvores, obras, povo, rebanho): cada variante é assada
//   uma vez a partir do desenho procedural e reutilizada como sprite
//   em lote, ordenada por Y, com sombra de elipse seguindo o sol;
// - partículas, clima, água, vida ambiente, rótulos, textos
//   flutuantes, dia/noite e tochas: sprites/Graphics/Text do Pixi;
// - cenas episódicas (ameaça, caravanas, frotas, desastre, festival):
//   assadas em sprite a ~6 fps enquanto duram o evento.
//
// Animais (rebanho do cercado, cervos e cachorros ambientes) assam do
// mesmo desenhista do Canvas (drawAnimal), com chave quantizada
// espécie+variante+pastar+pose — teto de texturas conhecido, sem seed.
// O que NÃO está aqui (fica no modo Canvas, documentado no README):
// carroças ambientes do drawLife e a fumaça animada das chaminés
// (congelada no assado da obra).

import "pixi.js/unsafe-eval";
import {
  Application, CanvasSource, Container, Graphics, Sprite, Text, Texture,
} from "pixi.js";
import {
  CAPITAL, RIVERS, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W, caves, isWaterAt,
  resourceNodes,
} from "./data";
import {
  BUILD_GRID_STEP, gridLinesInRange, pointInView, snapToBuildGrid,
} from "./engine-core";
import type { GameState } from "./engine";
import {
  FISHING_SPOTS, lightCapForLod,
  type ChunkSprite, type EntSprite, type Renderer,
} from "./render";
import { supplySources } from "./engine";

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));

// Constantes do caminho quente (nada de tupla/array novo por quadro)
const WATER_PASSES: [number, number, number, number][] = [
  [46, 0.5, 2.6, 13], [30, 0.34, 2, 9], [34, 0.38, 2, 10],
];
const CLOUD_LOBES: [number, number][] = [[0, 1], [-0.45, 0.62], [0.48, 0.7]];
const FOG_LOBES: [number, number][] = [[0, 1], [-52, 0.66], [54, 0.72]];
const BUTTERFLY_COLORS = [0xe8a8bf, 0xf2c53a, 0xa8c8e8, 0xf6efdc];
const PARTICLE_COLORS = [
  0x82b4d2, 0xcf6e30, 0xffffff, 0xf0b8cc,
  0xffcd82, 0xffc454, 0xd6c096, 0xffd97a,
];

const cssColorCache = new Map<string, { color: number; alpha: number }>();
function cssColor(css: string): { color: number; alpha: number } {
  const hit = cssColorCache.get(css);
  if (hit) return hit;
  const parsed = parseCssColor(css);
  if (cssColorCache.size > 128) cssColorCache.clear();
  cssColorCache.set(css, parsed);
  return parsed;
}
function parseCssColor(css: string): { color: number; alpha: number } {
  const rgba = /rgba?\(([^)]+)\)/.exec(css);
  if (rgba) {
    const parts = (rgba[1] ?? "").split(",").map((p) => parseFloat(p));
    const [r = 0, g = 0, b = 0, a = 1] = parts;
    return { color: (r << 16) | (g << 8) | b, alpha: a };
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(css.trim());
  if (hex) return { color: parseInt(hex[1]!, 16), alpha: 1 };
  return { color: 0xffffff, alpha: 1 };
}

function canvasTexture(canvas: HTMLCanvasElement): Texture {
  return new Texture({ source: new CanvasSource({ resource: canvas }) });
}

function radialTexture(inner: string, outer: string, size = 128): Texture {
  const c = document.createElement("canvas");
  c.width = size; c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
    g.addColorStop(0, inner);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return canvasTexture(c);
}

function ellipseTexture(): Texture {
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const ctx = c.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, "rgba(46,34,24,0.85)");
    g.addColorStop(0.7, "rgba(46,34,24,0.45)");
    g.addColorStop(1, "rgba(46,34,24,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(64, 64, 62, 62, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c);
}

// Pool de sprites reutilizáveis por camada: nada de alocar por quadro.
class SpritePool {
  private sprites: Sprite[] = [];
  private index = 0;
  constructor(private parent: Container) {}
  begin() { this.index = 0; }
  next(texture: Texture): Sprite {
    let sprite = this.sprites[this.index];
    if (!sprite) {
      sprite = new Sprite(texture);
      this.sprites.push(sprite);
      this.parent.addChild(sprite);
    } else {
      sprite.texture = texture;
    }
    this.index += 1;
    sprite.visible = true;
    sprite.alpha = 1;
    sprite.rotation = 0;
    sprite.tint = 0xffffff;
    sprite.blendMode = "normal";
    return sprite;
  }
  end() {
    for (let i = this.index; i < this.sprites.length; i++) {
      this.sprites[i]!.visible = false;
    }
  }
  get active(): number { return this.index; }
  get total(): number { return this.sprites.length; }
}

interface ChunkEntry {
  sprite: Sprite;
  canvas: HTMLCanvasElement;
}

export class PixiRenderer {
  private app: Application;
  private world = new Container();
  private backdropSprite: Sprite | null = null;
  private backdropCanvas: HTMLCanvasElement | null = null;
  private terrainLayer = new Container();
  private overlayLayer = new Container();
  private gridGfx = new Graphics();
  private gridCacheKey = "";
  private gridCover: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private scratchSeen = new Set<string>();
  private borderCacheKey = "";
  private lastLabel = "";
  private waterGfx = new Graphics();
  private scenesUnder = new Container();
  private entityLayer = new Container();
  private scenesOver = new Container();
  private lifeGfx = new Graphics();
  private dynamicGfx = new Graphics();
  private labelLayer = new Container();
  private weatherGfx = new Graphics();
  private nightGfx = new Graphics();
  private borderGfx = new Graphics();
  private vignette: Sprite;
  private entityPool: SpritePool;
  private shadowPool: SpritePool;
  private particlePool: SpritePool;
  private glowPool: SpritePool;
  private cloudPool: SpritePool;
  private terrainChunks = new Map<string, ChunkEntry>();
  private overlayChunkMap = new Map<string, ChunkEntry>();
  private textureCache = new Map<string, { texture: Texture; used: number }>();
  private sceneCache = new Map<string, { texture: Texture; bucket: number; region: string }>();
  private sceneSprites = new Map<string, Sprite>();
  private labelPool: { bg: Graphics; text: Text; styleKey: string }[] = [];
  private floaterPool: { text: Text; styleKey: string }[] = [];
  private shadowTexture: Texture;
  private glowTexture: Texture;
  private dotTexture: Texture;
  private frameCount = 0;
  private destroyed = false;
  private photoProviderFn: (() => HTMLCanvasElement | null) | null = null;
  private contextLostHandler: ((event: Event) => void) | null = null;
  spritesDrawn = 0;

  private constructor(
    app: Application,
    private renderer: Renderer,
    onContextLost?: () => void,
  ) {
    this.app = app;
    this.entityLayer.sortableChildren = true;
    // culling é manual e rigoroso (viewport+anel em render.ts): o
    // cullable do Pixi usaria bounds da camada inteira e só custaria
    for (const layer of [
      this.terrainLayer, this.overlayLayer, this.entityLayer,
      this.scenesUnder, this.scenesOver, this.labelLayer,
    ]) layer.cullable = false;
    this.world.addChild(
      this.terrainLayer,
      this.overlayLayer,
      this.gridGfx,
      this.waterGfx,
      this.scenesUnder,
      this.entityLayer,
      this.scenesOver,
      this.lifeGfx,
      this.dynamicGfx,
      this.labelLayer,
      this.weatherGfx,
      this.nightGfx,
      this.borderGfx,
    );
    this.vignette = new Sprite(radialTexture(
      "rgba(60,40,20,0)", "rgba(60,40,20,0.30)", 256,
    ));
    this.vignette.alpha = 0.85;
    app.stage.addChild(this.world, this.vignette);
    this.entityPool = new SpritePool(this.entityLayer);
    this.shadowPool = new SpritePool(this.entityLayer);
    // partículas acima dos rótulos, abaixo da noite; nuvens sobre a
    // cena; brilho das tochas por cima da escuridão
    const particleLayer = new Container();
    this.world.addChildAt(particleLayer, this.world.getChildIndex(this.nightGfx));
    this.particlePool = new SpritePool(particleLayer);
    const glowLayer = new Container();
    this.world.addChild(glowLayer);
    this.glowPool = new SpritePool(glowLayer);
    const cloudLayer = new Container();
    this.world.addChildAt(cloudLayer, this.world.getChildIndex(this.lifeGfx));
    this.cloudPool = new SpritePool(cloudLayer);
    this.shadowTexture = ellipseTexture();
    this.glowTexture = radialTexture(
      "rgba(255,214,130,0.85)", "rgba(255,150,60,0)",
    );
    this.dotTexture = radialTexture(
      "rgba(255,255,255,1)", "rgba(255,255,255,0)", 64,
    );
    // modo foto: o Renderer captura PNG por aqui no modo Pixi
    // (capturePhotoPng), sem o App precisar conhecer o WebGL
    this.photoProviderFn = () => this.captureCanvas();
    renderer.photoProvider = this.photoProviderFn;
    if (onContextLost) {
      this.contextLostHandler = (event) => {
        event.preventDefault();
        onContextLost();
      };
      app.canvas.addEventListener("webglcontextlost", this.contextLostHandler);
    }
  }

  static async create(
    parent: HTMLElement,
    before: HTMLElement,
    renderer: Renderer,
    onContextLost?: () => void,
  ): Promise<PixiRenderer> {
    const app = new Application();
    await app.init({
      width: Math.max(2, renderer.viewW),
      height: Math.max(2, renderer.viewH),
      background: 0x241a10,
      preference: "webgl",
      powerPreference: "high-performance",
      // MSAA só compensa em DPR baixo: em tela retina a resolução
      // adaptativa (FrameGovernor) já entrega a borda, e o antialias
      // custaria banda de GPU em todo quadro no zoom afastado
      antialias: (window.devicePixelRatio || 1) < 1.5,
      autoDensity: true,
      resolution: clamp(window.devicePixelRatio || 1, 1, 2),
    });
    const canvas = app.canvas;
    canvas.style.position = "absolute";
    canvas.style.inset = "0";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.pointerEvents = "none";
    canvas.setAttribute("aria-hidden", "true");
    parent.insertBefore(canvas, before);
    return new PixiRenderer(app, renderer, onContextLost);
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    // solta o provedor de foto se ainda for o nosso (volta ao Canvas)
    if (this.renderer.photoProvider === this.photoProviderFn) {
      this.renderer.photoProvider = null;
    }
    if (this.contextLostHandler) {
      this.app.canvas.removeEventListener(
        "webglcontextlost",
        this.contextLostHandler,
      );
      this.contextLostHandler = null;
    }
    for (const entry of this.textureCache.values()) entry.texture.destroy(true);
    for (const entry of this.sceneCache.values()) entry.texture.destroy(true);
    this.textureCache.clear();
    this.sceneCache.clear();
    try {
      this.app.destroy(true, { children: true });
    } catch { /* contexto já caiu */ }
  }

  captureCanvas(): HTMLCanvasElement | null {
    try {
      this.app.render();
      const extracted = this.app.renderer.extract.canvas(this.app.stage);
      const src = extracted as unknown as HTMLCanvasElement;
      if (!src || src.width < 8 || src.height < 8) return null;
      const copy = document.createElement("canvas");
      copy.width = src.width;
      copy.height = src.height;
      const ctx = copy.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0);
      return copy;
    } catch {
      return null;
    }
  }

  // PNG do quadro atual (modo foto); o Renderer expõe o mesmo método
  // para os dois modos via capturePhotoPng().
  capturePng(): Promise<Blob | null> {
    const source = this.captureCanvas();
    if (!source) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        source.toBlob((blob) => resolve(blob), "image/png");
      } catch {
        resolve(null);
      }
    });
  }

  snapshotThumb(): string | null {
    try {
      const src = this.captureCanvas();
      if (!src) return null;
      const c = document.createElement("canvas");
      c.width = 384; c.height = 216;
      const ctx = c.getContext("2d");
      if (!ctx) return null;
      const srcRatio = src.width / src.height;
      const dstRatio = 384 / 216;
      let sw = src.width, sh = src.height, sx = 0, sy = 0;
      if (srcRatio > dstRatio) { sw = sh * dstRatio; sx = (src.width - sw) / 2; }
      else { sh = sw / dstRatio; sy = (src.height - sh) / 2; }
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, 384, 216);
      const url = c.toDataURL("image/jpeg", 0.55);
      return url.length <= 110_000 ? url : null;
    } catch {
      return null;
    }
  }

  // Cache de texturas assadas com teto + despejo LRU sem alocar: a ordem
  // do Map É a ordem de uso (hit move para o fim), despejo sai pela
  // frente e nunca destrói textura usada neste quadro.
  private static TEXTURE_CAP = 640;
  private textureFor(ent: EntSprite): Texture {
    // faixa de resolução pelo zoom (bakeScale): aproximar reassava as
    // entidades visíveis maiores em vez de esticar a textura de longe;
    // o teto LRU é o mesmo e as faixas antigas saem pela frente
    const ss = this.renderer.bakeScaleFor(ent.w, ent.h);
    const key = `${ent.key}@${ss}`;
    const cached = this.textureCache.get(key);
    if (cached) {
      cached.used = this.frameCount;
      this.textureCache.delete(key);
      this.textureCache.set(key, cached);
      return cached.texture;
    }
    const canvas = this.renderer.bakeEnt(ent, ss);
    const texture = canvasTexture(canvas);
    this.textureCache.set(key, { texture, used: this.frameCount });
    while (this.textureCache.size > PixiRenderer.TEXTURE_CAP) {
      const oldest = this.textureCache.entries().next().value;
      if (!oldest || oldest[1].used >= this.frameCount) break;
      oldest[1].texture.destroy(true);
      this.textureCache.delete(oldest[0]);
    }
    return texture;
  }

  private syncChunks(
    layer: Container,
    map: Map<string, ChunkEntry>,
    chunks: ChunkSprite[],
  ) {
    const seen = this.scratchSeen;
    seen.clear();
    for (const chunk of chunks) {
      seen.add(chunk.id);
      let entry = map.get(chunk.id);
      if (!entry) {
        const sprite = new Sprite(canvasTexture(chunk.canvas));
        layer.addChild(sprite);
        entry = { sprite, canvas: chunk.canvas };
        map.set(chunk.id, entry);
      } else if (entry.canvas !== chunk.canvas) {
        const old = entry.sprite.texture;
        entry.sprite.texture = canvasTexture(chunk.canvas);
        entry.canvas = chunk.canvas;
        old.destroy(true);
      }
      entry.sprite.visible = true;
      entry.sprite.position.set(chunk.x, chunk.y);
      entry.sprite.width = chunk.w;
      entry.sprite.height = chunk.h;
    }
    for (const [id, entry] of map) {
      if (!seen.has(id)) entry.sprite.visible = false;
    }
    // teto de chunks/texturas residentes: explorar o mundo inteiro não
    // pode acumular sprite+textura para sempre (era vazamento lento)
    if (map.size > 96) {
      for (const [id, entry] of map) {
        if (map.size <= 80) break;
        if (seen.has(id)) continue;
        entry.sprite.removeFromParent();
        entry.sprite.texture.destroy(true);
        entry.sprite.destroy();
        map.delete(id);
      }
    }
  }

  frame(s: GameState, selected: string | null, _dt: number) {
    if (this.destroyed) return;
    const r = this.renderer;
    this.frameCount += 1;
    const viewW = Math.max(2, r.viewW);
    const viewH = Math.max(2, r.viewH);
    // resolução adaptativa do FrameGovernor sem montar perfInfo/quadro
    const resolution = clamp(r.internalWidth() / viewW, 0.5, 2);
    if (
      Math.abs(this.app.renderer.width / this.app.renderer.resolution - viewW) > 1
      || Math.abs(this.app.renderer.height / this.app.renderer.resolution - viewH) > 1
      || Math.abs(this.app.renderer.resolution - resolution) > 0.05
    ) {
      this.app.renderer.resolution = resolution;
      this.app.renderer.resize(viewW, viewH);
    }
    this.world.position.set(r.offX + WORLD_OX * r.scale, r.offY + WORLD_OY * r.scale);
    this.world.scale.set(r.scale);
    this.vignette.position.set(0, 0);
    this.vignette.width = viewW;
    this.vignette.height = viewH;
    const pal = r.paletteFor(s);
    const section = (name: string, fn: () => void) => {
      const t0 = performance.now();
      try { fn(); } catch (err) {
        console.error(`pixi section ${name} failed`, err);
      }
      r.notePerfSection(name, performance.now() - t0);
    };

    section("terreno/chunks", () => {
      const layer = r.terrainLayer(s, pal);
      if (layer?.backdrop && layer.backdrop !== this.backdropCanvas) {
        this.backdropCanvas = layer.backdrop;
        if (!this.backdropSprite) {
          this.backdropSprite = new Sprite(canvasTexture(layer.backdrop));
          this.terrainLayer.addChildAt(this.backdropSprite, 0);
        } else {
          const old = this.backdropSprite.texture;
          this.backdropSprite.texture = canvasTexture(layer.backdrop);
          old.destroy(true);
        }
      }
      if (this.backdropSprite) {
        this.backdropSprite.position.set(-WORLD_OX, -WORLD_OY);
        this.backdropSprite.width = WORLD_W;
        this.backdropSprite.height = WORLD_H;
      }
      this.syncChunks(this.terrainLayer, this.terrainChunks, layer?.chunks ?? []);
    });

    section("estradas/campos/água", () => {
      this.syncChunks(this.overlayLayer, this.overlayChunkMap, r.overlayChunks(s, selected));
      this.drawBuildGrid();
      this.drawWater(s);
      this.drawVale(s);
    });

    section("construções/objetos", () => {
      this.drawScenes(s, "under");
      this.drawEntities(s, pal, selected);
      this.drawScenes(s, "over");
    });

    section("efeitos/clima/luz", () => {
      this.drawLife(s);
      this.drawDynamic(s, selected);
      this.drawLabels(s);
      this.drawFloaters();
      this.drawWeather(s);
      this.drawParticles();
      this.drawDayNight(s);
    });

    // véu da estação + moldura: Graphics reutilizado, redesenha só
    // quando o véu muda (estação), não a cada quadro
    const veilCss = r.seasonOverlay(s);
    if (veilCss !== this.borderCacheKey) {
      this.borderCacheKey = veilCss;
      this.borderGfx.clear();
      const veil = cssColor(veilCss);
      this.borderGfx
        .rect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H)
        .fill({ color: veil.color, alpha: veil.alpha });
      this.borderGfx
        .rect(-WORLD_OX + 1.5, -WORLD_OY + 1.5, WORLD_W - 3, WORLD_H - 3)
        .stroke({ width: 3, color: 0x5a4026, alpha: 0.65 });
    }

    this.spritesDrawn =
      this.entityPool.active + this.shadowPool.active
      + this.particlePool.active + this.glowPool.active
      + this.cloudPool.active;
    // draw calls aproximados: sprites ativos (texturas distintas quebram
    // lote) + camadas Graphics/Text fixas. O Pixi não expõe o contador
    // real sem hack frágil nos internos do renderer — não fingimos.
    r.notePixiStats(this.spritesDrawn, this.spritesDrawn + 18);
    const label =
      `PixiJS 8 (WebGL, sprites em lote) · ${this.spritesDrawn} sprites · `
      + `${this.textureCache.size} texturas assadas`;
    if (label !== this.lastLabel) {
      this.lastLabel = label;
      r.rendererLabel = label;
    }
    this.app.render();
  }

  // Equivalente Pixi do perfInfo: mesmos contadores do Canvas (LOD,
  // desenhadas x total) + sprites/texturas residentes deste modo.
  perfInfo() {
    return {
      ...this.renderer.perfInfo(),
      spritesActive: this.spritesDrawn,
      spritesPooled: this.entityPool.total + this.shadowPool.total
        + this.particlePool.total + this.glowPool.total + this.cloudPool.total,
      texturesCached: this.textureCache.size,
      textureCap: PixiRenderer.TEXTURE_CAP,
      terrainChunksResident: this.terrainChunks.size,
      overlayChunksResident: this.overlayChunkMap.size,
      resolution: this.app.renderer.resolution,
    };
  }

  // Grade de construção no Pixi: Graphics reutilizado em coordenadas do
  // mundo, alinhado EXATAMENTE aos cruzamentos de snap (origem Casa
  // Central, passo BUILD_GRID_STEP — mesma conta do Canvas/App). Cobre
  // viewport + margem de 2 passos e só redesenha quando a câmera sai da
  // cobertura, o zoom muda de faixa (espessura) ou a grade liga/desliga:
  // arrastar dentro da cobertura custa zero (a GPU só compõe).
  private drawBuildGrid() {
    const r = this.renderer;
    const g = this.gridGfx;
    if (!r.buildGrid || r.hideLabels) {
      if (this.gridCacheKey !== "off") {
        this.gridCacheKey = "off";
        this.gridCover = null;
        g.clear();
        g.visible = false;
      }
      return;
    }
    g.visible = true;
    const view = r.viewportWorld();
    const vx0 = view.x - WORLD_OX, vy0 = view.y - WORLD_OY;
    const vx1 = vx0 + view.w, vy1 = vy0 + view.h;
    const scaleBucket = Math.round(r.scale * 20);
    const cover = this.gridCover;
    if (cover && this.gridCacheKey === `on:${scaleBucket}`
      && vx0 >= cover.x0 && vy0 >= cover.y0
      && vx1 <= cover.x1 && vy1 <= cover.y1) return;
    const pad = BUILD_GRID_STEP * 2;
    const x0 = vx0 - pad, y0 = vy0 - pad, x1 = vx1 + pad, y1 = vy1 + pad;
    this.gridCover = { x0, y0, x1, y1 };
    this.gridCacheKey = `on:${scaleBucket}`;
    const STEP = BUILD_GRID_STEP;
    const ox = CAPITAL.x, oy = CAPITAL.y;
    const xs = gridLinesInRange(ox, x0, x1, STEP);
    const ys = gridLinesInRange(oy, y0, y1, STEP);
    const inv = 1 / Math.max(0.45, r.scale);
    g.clear();
    // um traço em lote por classe: miúdas, mestras (200), eixos
    for (const [cls, color, alpha, width] of [
      [0, 0xfff4d2, 0.17, 1],
      [1, 0xfff0c8, 0.42, 1.7],
      [2, 0xe8b84a, 0.75, 1.7],
    ] as [number, number, number, number][]) {
      for (let i = 0; i < xs.count; i++) {
        const x = xs.first + i * STEP;
        const k = Math.round((x - ox) / STEP);
        if ((k === 0 ? 2 : k % 5 === 0 ? 1 : 0) !== cls) continue;
        g.moveTo(x, y0); g.lineTo(x, y1);
      }
      for (let i = 0; i < ys.count; i++) {
        const y = ys.first + i * STEP;
        const k = Math.round((y - oy) / STEP);
        if ((k === 0 ? 2 : k % 5 === 0 ? 1 : 0) !== cls) continue;
        g.moveTo(x0, y); g.lineTo(x1, y);
      }
      g.stroke({ width: width * inv, color, alpha });
    }
    // pontinhos nos cruzamentos mestres
    const MAJOR = STEP * 5;
    const mx = gridLinesInRange(ox, x0, x1, MAJOR);
    const my = gridLinesInRange(oy, y0, y1, MAJOR);
    const dotR = 2.2 * inv;
    for (let i = 0; i < mx.count; i++) {
      for (let j = 0; j < my.count; j++) {
        g.rect(mx.first + i * MAJOR - dotR / 2, my.first + j * MAJOR - dotR / 2, dotR, dotR);
      }
    }
    g.fill({ color: 0xfff0c8, alpha: 0.55 });
  }

  private drawEntities(s: GameState, pal: ReturnType<Renderer["paletteFor"]>, selected: string | null) {
    const r = this.renderer;
    const sun = r.sunVector();
    this.entityPool.begin();
    this.shadowPool.begin();
    const place = (ent: EntSprite) => {
      if (ent.shadowRx && ent.shadowRy) {
        const shadow = this.shadowPool.next(this.shadowTexture);
        const len = 0.55 + Math.abs(sun.dx) * 0.85;
        shadow.anchor.set(0.5);
        shadow.position.set(
          ent.x + sun.dx * ent.shadowRx * len,
          ent.y + ent.shadowRy * 1.6 + sun.dy * ent.shadowRy,
        );
        shadow.width = ent.shadowRx * 2.2;
        shadow.height = ent.shadowRy * 2.6;
        shadow.alpha = (ent.shadowAlpha ?? 0.24) * sun.k * 1.6;
        shadow.zIndex = ent.sortY - 0.5;
      }
      const sprite = this.entityPool.next(this.textureFor(ent));
      sprite.anchor.set(ent.anchorFx, ent.anchorFy);
      sprite.position.set(ent.x, ent.y);
      sprite.width = ent.w * (ent.flipX ? -1 : 1);
      sprite.height = ent.h;
      sprite.rotation = (ent.rotation ?? 0) + (ent.sway ?? 0);
      sprite.alpha = ent.alpha ?? 1;
      sprite.zIndex = ent.sortY;
    };
    for (const ent of r.herdSprites(s)) place(ent);
    for (const ent of r.ambientAnimalSprites()) place(ent);
    for (const ent of r.collectEntities(s, pal, selected)) place(ent);
    // sombras de chão da decoração
    for (const spot of r.groundShadowSpots()) {
      const shadow = this.shadowPool.next(this.shadowTexture);
      const len = 0.55 + Math.abs(sun.dx) * 0.85;
      shadow.anchor.set(0.5);
      shadow.position.set(spot.x + sun.dx * spot.rx * len, spot.y + sun.dy * spot.ry);
      shadow.width = spot.rx * 2.2;
      shadow.height = spot.ry * 2.6;
      shadow.alpha = spot.alpha * sun.k * 1.6;
      shadow.zIndex = spot.y - 0.5;
    }
    this.entityPool.end();
    this.shadowPool.end();
  }

  private drawScenes(s: GameState, which: "under" | "over") {
    const r = this.renderer;
    const allScenes = r.dynamicScenes(s);
    const layer = which === "under" ? this.scenesUnder : this.scenesOver;
    const view = r.viewportWorld();
    const region = {
      x: view.x - WORLD_OX - 60,
      y: view.y - WORLD_OY - 60,
      w: view.w + 120,
      h: view.h + 120,
    };
    const bucket = Math.floor(r.timeNow() * 6);
    const regionKey = `${Math.round(region.x / 40)},${Math.round(region.y / 40)},${Math.round(region.w)}`;
    const seen = this.scratchSeen;
    seen.clear();
    for (const scene of allScenes) {
      const under = scene.key === "caravans" || scene.key === "market-fair";
      if (which === "under" ? !under : under) continue;
      seen.add(scene.key);
      let sprite = this.sceneSprites.get(scene.key);
      if (!sprite) {
        sprite = new Sprite();
        this.sceneSprites.set(scene.key, sprite);
      }
      if (sprite.parent !== layer) layer.addChild(sprite);
      const cached = this.sceneCache.get(scene.key);
      if (!cached || cached.bucket !== bucket || cached.region !== regionKey) {
        const ss = clamp(1400 / region.w, 0.4, 1.2);
        const canvas = r.bakeRegion(region, ss, scene.draw);
        const texture = canvasTexture(canvas);
        if (cached) cached.texture.destroy(true);
        this.sceneCache.set(scene.key, { texture, bucket, region: regionKey });
        sprite.texture = texture;
      }
      sprite.visible = true;
      sprite.position.set(region.x, region.y);
      sprite.width = region.w;
      sprite.height = region.h;
    }
    for (const [key, sprite] of this.sceneSprites) {
      if (!seen.has(key) && sprite.parent === layer) sprite.visible = false;
    }
  }

  private drawWater(s: GameState) {
    const r = this.renderer;
    const g = this.waterGfx;
    g.clear();
    const view = r.viewportWorld();
    const vx0 = view.x - WORLD_OX - 80, vx1 = view.x - WORLD_OX + view.w + 80;
    const vy0 = view.y - WORLD_OY - 80, vy1 = view.y - WORLD_OY + view.h + 80;
    const time = r.timeNow();
    // rio que muda (fase 2): cheia alaga a margem, gelo cobre, e a
    // correnteza acelera/espuma conforme o nível. A cheia pula os
    // cruzamentos de ponte (tabuleiro assado no overlay, embaixo
    // desta camada) para nunca cobrir a ponte.
    const rv = r.riverVisual();
    const bridges = rv.flood > 0.04 ? r.bridgeCrossings(s) : [];
    const nearBridge = (x: number, y: number) =>
      bridges.some((b) => Math.abs(b.x - x) < 30 && Math.abs(b.y - y) < 30);
    for (const river of RIVERS) {
      if (river.length < 2) continue;
      if (!river.some(([x, y]) => x > vx0 && x < vx1 && y > vy0 && y < vy1)) continue;
      if (rv.flood > 0.04 && !rv.frozen) {
        for (let i = 0; i + 1 < river.length; i++) {
          const [x1, y1] = river[i]!;
          const [x2, y2] = river[i + 1]!;
          if (x1 < vx0 - 60 || x1 > vx1 + 60 || y1 < vy0 - 60 || y1 > vy1 + 60) continue;
          if (nearBridge((x1 + x2) / 2, (y1 + y2) / 2)) continue;
          g.moveTo(x1, y1);
          g.lineTo(x2, y2);
        }
        g.stroke({
          width: 36 + rv.flood * 22, color: 0x6ea5aa,
          alpha: 0.14 + rv.flood * 0.18, cap: "round", join: "round",
        });
      }
      if (rv.frozen) {
        for (let i = 0; i + 1 < river.length; i++) {
          const [x1, y1] = river[i]!;
          const [x2, y2] = river[i + 1]!;
          if (x1 < vx0 - 60 || x1 > vx1 + 60 || y1 < vy0 - 60 || y1 > vy1 + 60) continue;
          g.moveTo(x1, y1);
          g.lineTo(x2, y2);
        }
        g.stroke({
          width: 17, color: 0xe6f2f8, alpha: 0.5,
          cap: "round", join: "round",
        });
      }
      for (const [speed, alpha, width, dash] of WATER_PASSES) {
        // correnteza tracejada andando rio abaixo
        let dist = -((time * speed * rv.speedK) % (dash * 2 + 9));
        for (let i = 0; i + 1 < river.length; i++) {
          const [x1, y1] = river[i]!;
          const [x2, y2] = river[i + 1]!;
          const seg = Math.hypot(x2 - x1, y2 - y1);
          let d = dist;
          while (d < seg) {
            const a = Math.max(0, d);
            const b = Math.min(seg, d + dash);
            if (b > a) {
              g.moveTo(x1 + ((x2 - x1) * a) / seg, y1 + ((y2 - y1) * a) / seg);
              g.lineTo(x1 + ((x2 - x1) * b) / seg, y1 + ((y2 - y1) * b) / seg);
            }
            d += dash * 2 + 9;
          }
          dist = d - seg;
        }
        g.stroke({
          width: width * (0.85 + rv.foam * 0.45), color: 0xffffff,
          alpha: alpha * (rv.frozen ? 0.35 : 0.65 + rv.foam * 0.6),
          cap: "round",
        });
      }
    }
  }

  private drawVale(s: GameState) {
    const r = this.renderer;
    const g = this.waterGfx;
    const time = r.timeNow();
    const view = r.viewportWorld();
    const inView = (x: number, y: number, pad = 90) =>
      x + WORLD_OX > view.x - pad && x + WORLD_OX < view.x + view.w + pad
      && y + WORLD_OY > view.y - pad && y + WORLD_OY < view.y + view.h + pad;
    if (r.scale >= 0.34) {
      for (const spot of FISHING_SPOTS) {
        if (!inView(spot.x, spot.y)) continue;
        for (let i = 0; i < 3; i++) {
          const rr = ((time * 13 + i * 9) % 27) + 4;
          g.ellipse(spot.x, spot.y, rr, rr * 0.5)
            .stroke({ width: 2, color: 0xffffff, alpha: Math.max(0, 0.62 - rr / 44) });
        }
        const fa = time * 0.9 + spot.x;
        const fx = spot.x + Math.cos(fa) * 13;
        const fy = spot.y + Math.sin(fa) * 6.4;
        g.ellipse(fx, fy, 7.6, 3.2).fill({ color: 0x265466, alpha: 0.55 });
      }
    }
    for (const f of s.forage ?? []) {
      if (!inView(f.x, f.y, 70)) continue;
      const pulse = 0.5 + Math.sin(time * 3.2 + f.x) * 0.5;
      g.ellipse(f.x, f.y + 6, 15 + pulse * 3.4, 6.4 + pulse * 1.4)
        .stroke({ width: 2.2, color: 0xffd97a, alpha: 0.34 + pulse * 0.4 });
      const bob = Math.sin(time * 2.6 + f.x * 0.11 + f.y * 0.07) * 1.7;
      const colors: Record<string, number> = {
        cogumelos: 0xc94f3d, frutas: 0xd94f6a, ervas: 0x4c9436,
        conchas: 0xf2c8a8, castanhas: 0xa86a34,
      };
      g.circle(f.x, f.y - 4 + bob, 7)
        .fill({ color: colors[f.kind] ?? 0xffd97a, alpha: 0.95 });
      g.circle(f.x - 2.4, f.y - 6.4 + bob, 2)
        .fill({ color: 0xfff3d6, alpha: 0.9 });
    }
  }

  private drawLife(s: GameState) {
    const r = this.renderer;
    const t = r.timeNow();
    const g = this.lifeGfx;
    g.clear();
    const view = r.viewportWorld();
    const viewRect = {
      x0: view.x - WORLD_OX, y0: view.y - WORLD_OY,
      x1: view.x - WORLD_OX + view.w, y1: view.y - WORLD_OY + view.h,
    };
    const lod = r.lodNow();
    // sombras de nuvem deslizando
    this.cloudPool.begin();
    for (let i = 0; i < 5; i++) {
      const cx = ((t * (7 + i * 1.6) + i * 379) % (WORLD_W + 560)) - 280 - WORLD_OX;
      const cy = 90 + i * 168 + Math.sin(t * 0.07 + i * 2.1) * 34;
      const rx = 150 + i * 26;
      if (!pointInView(cx, cy, viewRect, rx)) continue;
      for (const [fx, k] of CLOUD_LOBES) {
        const cloud = this.cloudPool.next(this.shadowTexture);
        cloud.anchor.set(0.5);
        cloud.position.set(cx + fx * rx, cy + (fx === 0 ? 0 : fx < 0 ? 12 : 9));
        cloud.width = rx * k * 2;
        cloud.height = rx * 0.68 * k;
        cloud.tint = 0x2e3a28;
        cloud.alpha = 0.16;
      }
    }
    this.cloudPool.end();
    // borboletas (somem no LOD longe)
    if (lod > 0 && s.season <= 1 && !r.isNight()) {
      const cols = BUTTERFLY_COLORS;
      for (let i = 0; i < 12; i++) {
        const bx = 180 + ((i * 173) % 980) + Math.sin(t * 0.7 + i * 2.6) * 26;
        const by = 300 + ((i * 131) % 470) + Math.cos(t * 0.9 + i * 1.9) * 18;
        if (!pointInView(bx, by, viewRect, 20)) continue;
        const flap = Math.abs(Math.sin(t * 11 + i * 2)) * 0.8 + 0.25;
        g.ellipse(bx - 3 * flap, by, 3.4 * flap, 2.4)
          .fill({ color: cols[i % 4]!, alpha: 0.9 });
        g.ellipse(bx + 3 * flap, by, 3.4 * flap, 2.4)
          .fill({ color: cols[i % 4]!, alpha: 0.9 });
      }
    }
    // bandos de pássaros (com sombra no chão)
    for (let flock = 0; flock < 2; flock++) {
      const speed = flock === 0 ? 26 : 19;
      const fx = ((t * speed + flock * 820) % (WORLD_W + 420)) - 210 - WORLD_OX;
      const fy = (flock === 0 ? 150 : 620) + Math.sin(t * 0.3 + flock * 3) * 42;
      for (let i = 0; i < 7; i++) {
        const row = Math.ceil(i / 2);
        const side = i === 0 ? 0 : i % 2 ? 1 : -1;
        const bx = fx - row * 17;
        const by = fy + side * row * 11 + Math.sin(t * 2 + i) * 2;
        if (!pointInView(bx, by, viewRect, 60)) continue;
        const flap = Math.sin(t * 9 + i * 1.4) * 3.6;
        g.moveTo(bx + 20, by + 44 + flap * 0.4);
        g.quadraticCurveTo(bx + 26, by + 40, bx + 32, by + 44 + flap * 0.4);
        g.stroke({ width: 1.8, color: 0x3c3228, alpha: 0.28 });
        g.moveTo(bx - 6.4, by + flap);
        g.quadraticCurveTo(bx - 2, by - 2.4, bx, by);
        g.quadraticCurveTo(bx + 2, by - 2.4, bx + 6.4, by + flap);
        g.stroke({ width: 2.1, color: 0x2c2622, alpha: 0.85, cap: "round" });
      }
    }
    // vaga-lumes ao cair da noite (somem no LOD longe)
    if (lod > 0 && (r.isNight() || r.hour() > 17.8)) {
      for (let i = 0; i < 26; i++) {
        const x = CAPITAL.x - 330 + ((i * 211) % 660) + Math.sin(t * 0.8 + i * 2.7) * 20;
        const y = CAPITAL.y - 250 + ((i * 157) % 520) + Math.cos(t * 0.6 + i * 1.8) * 14;
        if (!pointInView(x, y, viewRect, 20)) continue;
        const pulse = Math.max(0, Math.sin(t * 2.2 + i * 2.9));
        if (pulse < 0.25) continue;
        g.circle(x, y, 1.9).fill({ color: 0xf0e68c, alpha: pulse * 0.9 });
      }
    }
  }

  private dashedEllipse(
    g: Graphics, x: number, y: number, rx: number, ry: number,
    color: number, width: number, dashPhase: number,
  ) {
    const steps = 40;
    for (let i = 0; i < steps; i++) {
      if ((i + Math.floor(dashPhase)) % 2 === 1) continue;
      const a0 = (i / steps) * Math.PI * 2;
      const a1 = ((i + 1) / steps) * Math.PI * 2;
      g.moveTo(x + Math.cos(a0) * rx, y + Math.sin(a0) * ry);
      g.lineTo(x + Math.cos(a1) * rx, y + Math.sin(a1) * ry);
    }
    const k = Math.min(1, 2.2 / Math.max(0.2, this.renderer.scale));
    g.stroke({ width: width * k, color, alpha: 0.95 });
  }

  private drawDynamic(s: GameState, selected: string | null) {
    const r = this.renderer;
    const g = this.dynamicGfx;
    const t = r.timeNow();
    g.clear();
    // prévia de desenho (estrada/cerca/campo/praça/zonas): retângulo
    // para campo/praça/zona (antes virava só uma linha no Pixi), traço
    // para estrada/cerca — cerca sobre a água vermelha (inválida ali,
    // igual ao Canvas), vértices com ponto de snap se a grade ligada.
    const pv = r.preview;
    if (pv && pv.points.length > 1) {
      const colors: Record<string, number> = {
        estrada: 0xd8bc8a, cerca: 0xa87e52, campo: 0x8fbf5a, praca: 0xc9a86a,
        desmatar: 0xe06a4a, reflorestar: 0x57a047,
      };
      const color = colors[pv.kind] ?? 0xe8b84a;
      const pts = pv.points;
      const isRect = pv.kind === "campo" || pv.kind === "praca"
        || pv.kind === "desmatar" || pv.kind === "reflorestar"
        || pv.kind.startsWith("zona-");
      if (isRect) {
        const a = pts[0]!, b = pts[pts.length - 1]!;
        const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
        const w = Math.abs(b[0] - a[0]), h = Math.abs(b[1] - a[1]);
        g.roundRect(x, y, w, h, 9)
          .fill({ color, alpha: 0.3 })
          .stroke({ width: 3, color, alpha: 0.95 });
      } else {
        // segmentos: cerca sobre água = inválida (vermelho), resto na cor
        for (let i = 0; i + 1 < pts.length; i++) {
          const [x1, y1] = pts[i]!, [x2, y2] = pts[i + 1]!;
          const invalid = pv.kind === "cerca"
            && isWaterAt((x1 + x2) / 2, (y1 + y2) / 2);
          g.moveTo(x1, y1); g.lineTo(x2, y2);
          g.stroke({
            width: pv.kind === "estrada" ? 13 : 5,
            color: invalid ? 0xe05a3c : color,
            alpha: invalid ? 0.9 : 0.55, cap: "round", join: "round",
          });
        }
        g.moveTo(pts[0]![0], pts[0]![1]);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]![0], pts[i]![1]);
        g.stroke({ width: 2.4, color: 0xfff3d6, alpha: 0.9, cap: "round", join: "round" });
      }
      for (const [x, y] of pts) {
        const px = r.buildGrid ? snapToBuildGrid(x, y, CAPITAL.x, CAPITAL.y).x : x;
        const py = r.buildGrid ? snapToBuildGrid(x, y, CAPITAL.x, CAPITAL.y).y : y;
        g.circle(px, py, 4).fill({ color: 0xfff3d6, alpha: 0.95 });
      }
    }
    // fantasma da obra + raios de abastecimento
    const ghost = r.ghost;
    if (ghost) {
      for (const src of supplySources(s)) {
        this.dashedEllipse(g, src.x, src.y, src.r, src.r, 0xf5d68c, 2.2, t * 2);
      }
      const depotR = ghost.type === "patio" ? 310 : ghost.type === "armazem" ? 280 : 0;
      if (depotR > 0) {
        g.circle(ghost.x, ghost.y, depotR)
          .fill({ color: ghost.valid ? 0x8fbf5a : 0xe06a4a, alpha: 0.13 });
        this.dashedEllipse(
          g, ghost.x, ghost.y, depotR, depotR,
          ghost.valid ? 0x8fbf5a : 0xe06a4a, 2.4, t * 2,
        );
      }
      const ent: EntSprite = {
        kind: `building:${ghost.type}`, x: ghost.x, y: ghost.y, sortY: ghost.y,
        w: 200, h: 200, anchorFx: 0.5, anchorFy: 0.7,
        key: `building|${ghost.type}|1|10|${s.season}|0|0|0|${Math.abs(Math.round(ghost.x + ghost.y)) % 3}`,
        draw: () => r.drawBuildingGhost(s, ghost.type, ghost.x, ghost.y),
      };
      const sprite = this.entityPool.next(this.textureFor(ent));
      sprite.anchor.set(ent.anchorFx, ent.anchorFy);
      sprite.position.set(ent.x, ent.y);
      sprite.width = ent.w;
      sprite.height = ent.h;
      sprite.alpha = 0.72;
      sprite.zIndex = 1e9;
      if (!ghost.valid) {
        g.moveTo(ghost.x - 10, ghost.y - 10);
        g.lineTo(ghost.x + 10, ghost.y + 10);
        g.moveTo(ghost.x + 10, ghost.y - 10);
        g.lineTo(ghost.x - 10, ghost.y + 10);
        g.stroke({ width: 4 * Math.min(1, 2.2 / Math.max(0.2, r.scale)), color: 0xe05a3c, alpha: 0.95, cap: "round" });
      }
      g.roundRect(ghost.x - 32, ghost.y - 26, 64, 55, 8)
        .fill({ color: ghost.valid ? 0x8fbf5a : 0xe06a4a, alpha: 0.16 })
        .stroke({ width: 3 * Math.min(1, 2.2 / Math.max(0.2, r.scale)), color: ghost.valid ? 0x8fbf5a : 0xe06a4a, alpha: 0.95 });
      // mira no cruzamento de snap (válido verde / inválido vermelho)
      if (r.buildGrid) {
        const snapped = snapToBuildGrid(ghost.x, ghost.y, CAPITAL.x, CAPITAL.y);
        g.moveTo(snapped.x - 11, snapped.y); g.lineTo(snapped.x + 11, snapped.y);
        g.moveTo(snapped.x, snapped.y - 11); g.lineTo(snapped.x, snapped.y + 11);
        g.stroke({ width: 2.2 * Math.min(1, 2.2 / Math.max(0.2, r.scale)), color: ghost.valid ? 0x8fbf5a : 0xe06a4a, alpha: 0.95, cap: "round" });
        g.circle(snapped.x, snapped.y, 3.4).fill({ color: 0xfff3d6, alpha: 0.95 });
      }
    }
    // seleção: pessoa, ponto de recurso, Casa Central, obra, região
    if (selected?.startsWith("npc:")) {
      const info = r.agentInfoById(selected.slice(4));
      if (info) {
        this.dashedEllipse(
          g, info.x, info.y + 3,
          15 + Math.sin(t * 4) * 1.6, 7.5, 0xe8b84a, 2.6, t * 5,
        );
        const bob = Math.sin(t * 4) * 2.4;
        g.poly([
          info.x - 5, info.y - 30 + bob,
          info.x + 5, info.y - 30 + bob,
          info.x, info.y - 21 + bob,
        ]).fill({ color: 0xe8b84a, alpha: 1 });
      }
    } else if (selected?.startsWith("node:")) {
      const node = resourceNodes().find((n) => n.id === selected.slice(5));
      if (node && (!node.caveId || (s.cavesFound ?? []).includes(node.caveId))) {
        this.dashedEllipse(
          g, node.x, node.y + 4,
          24 + Math.sin(t * 4) * 1.8, 13, 0xe8b84a, 2.8, t * 5,
        );
      }
    } else if (selected?.startsWith("cave:")) {
      const cave = caves().find((c) => c.id === selected.slice(5));
      if (cave && (s.cavesFound ?? []).includes(cave.id)) {
        this.dashedEllipse(
          g, cave.x, cave.y + 6,
          40 + Math.sin(t * 4) * 2, 20, 0xe8b84a, 3, t * 5,
        );
      }
    } else if (selected === "central") {
      const rr = [52, 59, 67, 77, 87, 96][s.tier ?? 0] ?? 67;
      this.dashedEllipse(
        g, CAPITAL.x, CAPITAL.y + 6, rr + 8, (rr + 8) * 0.9, 0xe8b84a, 3.4, t * 5,
      );
    } else if (selected && !selected.startsWith("region:")) {
      const b = s.buildings.find((x) => x.slotId === selected);
      if (b) {
        this.dashedEllipse(g, b.x, b.y + 8, 40, 22, 0xe8b84a, 3, t * 5);
      }
    }
  }

  private drawLabels(s: GameState) {
    const r = this.renderer;
    if (r.hideLabels) {
      for (const item of this.labelPool) {
        item.bg.visible = false;
        item.text.visible = false;
      }
      return;
    }
    const k = r.labelScale();
    const labels = r.labelsSnapshot(s);
    labels.forEach((label, i) => {
      let item = this.labelPool[i];
      if (!item) {
        const bg = new Graphics();
        const text = new Text({
          text: "",
          style: { fontFamily: "Cinzel, Georgia, serif", fontSize: 13, fill: 0x4a3826 },
        });
        text.anchor.set(0.5);
        this.labelLayer.addChild(bg, text);
        item = { bg, text, styleKey: "" };
        this.labelPool.push(item);
      }
      const fontSize = label.size * k;
      if (item.text.text !== label.text) item.text.text = label.text;
      // estilo de Text só quando muda: atribuir fontSize/fill/stroke a
      // cada quadro invalida a textura do rótulo e reassava o texto
      const styleKey = `${label.font}|${Math.round(fontSize * 4)}|${label.weight}`
        + `|${label.color}|${label.bg ? 1 : 0}|${Math.round(k * 20)}`;
      if (item.styleKey !== styleKey) {
        item.styleKey = styleKey;
        item.text.style.fontFamily = label.font;
        item.text.style.fontSize = fontSize;
        item.text.style.fontWeight = String(label.weight) as "700";
        item.text.style.fill = cssColor(label.color).color;
        if (label.bg) {
          item.text.style.stroke = { color: 0x000000, width: 0 };
        } else {
          item.text.style.stroke = { color: 0xf3e6c4, width: 4 * k, alpha: 0.85 };
        }
      }
      item.text.position.set(label.x, label.y);
      item.text.visible = true;
      item.bg.clear();
      if (label.bg) {
        const w = item.text.width + (label.padX ?? 14) * 2 * k;
        const h = fontSize + (label.padY ?? 7) * 2 * k;
        const bg = cssColor(label.bg);
        item.bg.roundRect(label.x - w / 2, label.y - h / 2, w, h, 8 * k)
          .fill({ color: bg.color, alpha: bg.alpha });
        if (label.border) {
          const border = cssColor(label.border);
          item.bg.roundRect(label.x - w / 2, label.y - h / 2, w, h, 8 * k)
            .stroke({ width: 1.8, color: border.color, alpha: border.alpha });
        }
        item.bg.visible = true;
      } else {
        item.bg.visible = false;
      }
    });
    for (let i = labels.length; i < this.labelPool.length; i++) {
      this.labelPool[i]!.bg.visible = false;
      this.labelPool[i]!.text.visible = false;
    }
  }

  private drawFloaters() {
    const r = this.renderer;
    if (r.lodNow() === 0) { // sem texto flutuante no LOD longe
      for (const item of this.floaterPool) item.text.visible = false;
      return;
    }
    const k = r.labelScale();
    const view = r.viewportWorld();
    const viewRect = {
      x0: view.x - WORLD_OX, y0: view.y - WORLD_OY,
      x1: view.x - WORLD_OX + view.w, y1: view.y - WORLD_OY + view.h,
    };
    let slot = 0;
    for (const f of r.floatersList()) {
      if (!pointInView(f.x, f.y, viewRect, 80)) continue;
      let item = this.floaterPool[slot];
      if (!item) {
        const text = new Text({
          text: "",
          style: {
            fontFamily: "Nunito, system-ui, sans-serif",
            fontSize: 15, fontWeight: "800", fill: 0xfff3d6,
            stroke: { color: 0x3a2614, width: 4.4, alpha: 0.85 },
          },
        });
        text.anchor.set(0.5);
        this.labelLayer.addChild(text);
        item = { text, styleKey: "" };
        this.floaterPool.push(item);
      }
      slot += 1;
      if (item.text.text !== f.text) item.text.text = f.text;
      const styleKey = `${Math.round(k * 20)}|${f.color}`;
      if (item.styleKey !== styleKey) {
        item.styleKey = styleKey;
        item.text.style.fontSize = 15 * k;
        item.text.style.fill = cssColor(f.color).color;
      }
      item.text.position.set(f.x, f.y);
      item.text.alpha = clamp(f.life / 0.7, 0, 1);
      item.text.visible = true;
    }
    for (let i = slot; i < this.floaterPool.length; i++) {
      this.floaterPool[i]!.text.visible = false;
    }
  }

  private drawWeather(s: GameState) {
    const r = this.renderer;
    const t = r.timeNow();
    const g = this.weatherGfx;
    g.clear();
    const view = r.viewportWorld();
    const viewRect = {
      x0: view.x - WORLD_OX, y0: view.y - WORLD_OY,
      x1: view.x - WORLD_OX + view.w, y1: view.y - WORLD_OY + view.h,
    };
    // solo molhado/seco (poças com brilho, rachaduras) — mesma lista
    // do Canvas, com culling/teto por LOD já aplicados na origem
    for (const spot of r.groundWeatherSpots(s)) {
      if (spot.kind === "poca") {
        g.ellipse(spot.x, spot.y, spot.rx, spot.ry)
          .fill({ color: 0x608ca5, alpha: 0.5 });
        g.ellipse(spot.x - spot.rx * 0.28, spot.y - spot.ry * 0.3,
          spot.rx * 0.42, spot.ry * 0.4)
          .fill({ color: 0xdcf0fa, alpha: 0.55 });
        if (r.weatherVisual() === "chuva") {
          const rr = ((t * 9 + spot.seed * 7) % 1) * spot.rx * 0.8 + 2;
          g.ellipse(spot.x, spot.y, rr, rr * 0.38)
            .stroke({ width: 1.3, color: 0xebf8ff, alpha: 0.6 });
        }
      } else {
        g.ellipse(spot.x, spot.y, spot.rx * 0.8, spot.ry * 0.7)
          .fill({ color: 0xd6b680, alpha: 0.35 });
        for (let branch = 0; branch < 3; branch++) {
          const baseAng = spot.seed * 1.7 + branch * 2.1;
          let x = spot.x, y = spot.y;
          g.moveTo(x, y);
          for (let seg = 1; seg <= 4; seg++) {
            const ang = baseAng + Math.sin(spot.seed * 9 + seg * 2.3) * 0.55;
            x += Math.cos(ang) * spot.rx * 0.34;
            y += Math.sin(ang) * spot.ry * 0.5;
            g.lineTo(x, y);
          }
        }
        g.stroke({ width: 1.7, color: 0x604428, alpha: 0.72, cap: "round" });
      }
    }
    // véu do clima sobre a viewport (no LOD longe conta a chuva/neve
    // sem partícula; perto só tinge) — mesmos valores do Canvas
    const lod = r.lodNow();
    const veils: Record<string, { color: number; alpha: number }> = {
      chuva: { color: 0x466078, alpha: lod === 0 ? 0.2 : 0.1 },
      neve: { color: 0xe2ecf4, alpha: lod === 0 ? 0.22 : 0.1 },
      nevasca: { color: 0xe8f0f8, alpha: lod === 0 ? 0.34 : 0.2 },
      neblina: { color: 0xdce4e0, alpha: 0.14 },
      areia: { color: 0xdeb268, alpha: 0.12 },
    };
    const veil = veils[r.weatherVisual()];
    if (veil) {
      g.rect(viewRect.x0, viewRect.y0, view.w, view.h)
        .fill({ color: veil.color, alpha: veil.alpha });
    }
    if (r.weatherVisual() === "nevasca") {
      const n = lod === 0 ? 26 : 16;
      for (let i = 0; i < n; i++) {
        const x = viewRect.x0
          + ((i * 173 + t * 520) % Math.max(60, view.w + 160)) - 80;
        const y = viewRect.y0 + ((i * 131) % Math.max(60, view.h));
        g.moveTo(x, y);
        g.lineTo(x - 34, y + 13);
      }
      g.stroke({ width: 2, color: 0xffffff, alpha: 0.55, cap: "round" });
    }
    if (r.weatherVisual() === "neblina") {
      for (let i = 0; i < 10; i++) {
        const fx = viewRect.x0
          + ((i * 211 + t * (9 + (i % 3) * 3)) % Math.max(80, view.w + 240)) - 120;
        const fy = viewRect.y0 + ((i * 97) % Math.max(60, view.h))
          + Math.sin(t * 0.22 + i * 1.9) * 12;
        for (const [ox, k] of FOG_LOBES) {
          g.ellipse(fx + ox * 1.08, fy, 82 * k, 18 * k)
            .fill({ color: 0xeef2ee, alpha: 0.15 });
        }
      }
    }
    if (s.weather === "neblina") {
      for (let i = 0; i < 14; i++) {
        const fx = 40 + ((i * 97 + t * (6 + (i % 3) * 2.4)) % 460);
        const fy = 210 + (i % 5) * 74 + Math.sin(t * 0.24 + i * 1.7) * 13;
        if (!pointInView(fx, fy, viewRect, 140)) continue;
        for (const [ox, k] of FOG_LOBES) {
          g.ellipse(fx + ox, fy, 74 * k, 17 * k)
            .fill({ color: 0xeef2ee, alpha: 0.16 });
        }
      }
    }
    if (s.weather === "tempestade-areia") {
      g.rect(880, 430, WORLD_W, 450).fill({ color: 0xdeb268, alpha: 0.2 });
      for (let i = 0; i < 34; i++) {
        const x = 920 + ((i * 137 + t * 330) % 520);
        const y = 470 + ((i * 89) % 380) + Math.sin(t * 3 + i) * 7;
        if (!pointInView(x, y, viewRect, 50)) continue;
        g.moveTo(x, y);
        g.lineTo(x + 34 + (i % 4) * 9, y - 3);
      }
      g.stroke({ width: 2.2, color: 0xecc882, alpha: 0.65, cap: "round" });
    }
    if (s.weather === "vento") {
      for (let i = 0; i < 16; i++) {
        const x = ((i * 211 + t * 190) % (WORLD_W + 160)) - 80 - WORLD_OX;
        const y = 70 + ((i * 149) % 720);
        if (!pointInView(x, y, viewRect, 70)) continue;
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 26, y - 6, x + 52, y);
      }
      g.stroke({ width: 2, color: 0xf6f2e2, alpha: 0.4, cap: "round" });
    }
  }

  private drawParticles() {
    const r = this.renderer;
    const pool = r.particlePool();
    const t = r.timeNow();
    const colors = PARTICLE_COLORS;
    this.particlePool.begin();
    // culling + LOD iguais ao Canvas: longe não desenha, médio metade,
    // fora da viewport+anel não vira sprite. Pool de sprites de uma
    // textura só já é um lote único — ParticleContainer não ganharia
    // nada com <=440 partículas e exigiria objetos Particle por quadro.
    const lod = r.lodNow();
    const view = r.viewportWorld();
    const viewRect = {
      x0: view.x - WORLD_OX, y0: view.y - WORLD_OY,
      x1: view.x - WORLD_OX + view.w, y1: view.y - WORLD_OY + view.h,
    };
    let drawn = 0;
    for (let i = 0; lod > 0 && i < pool.count; i++) {
      if (lod === 1 && i % 2 === 1) continue;
      const px = pool.x[i]!, py = pool.y[i]!;
      if (!pointInView(px, py, viewRect, 50)) continue;
      drawn += 1;
      const size = pool.size[i]!;
      const fade = clamp(pool.life[i]! / Math.min(1, pool.maxLife[i]!), 0, 1);
      const kind = pool.kind[i]!;
      const sprite = this.particlePool.next(this.dotTexture);
      sprite.anchor.set(0.5);
      sprite.position.set(px, py);
      sprite.tint = kind === 7 && pool.color[i] ? pool.color[i]! : (colors[kind] ?? 0xffffff);
      if (kind === 0) { // chuva: risco inclinado
        sprite.width = 2.4;
        sprite.height = 17;
        sprite.rotation = 0.28;
        sprite.alpha = 0.65;
      } else if (kind === 4) { // calor
        sprite.width = size * 4.8;
        sprite.height = size * 2;
        sprite.alpha = 0.17 * fade;
      } else if (kind === 6) { // poeira
        const d = size * (1.6 - fade * 0.6) * 2;
        sprite.width = d;
        sprite.height = d;
        sprite.alpha = 0.5 * fade;
      } else if (kind === 7) { // burst
        sprite.width = size * 3.4;
        sprite.height = size * 3.4;
        sprite.rotation = t * 6 + px;
        sprite.alpha = fade;
      } else if (kind === 1) { // folha
        sprite.width = size * 2;
        sprite.height = size * 1.1;
        sprite.rotation = t * 2.4 + px * 0.05;
        sprite.alpha = 0.85 * fade;
      } else {
        const d = size * 1.44;
        sprite.width = d;
        sprite.height = d;
        sprite.alpha = (kind === 2 ? 0.9 : 0.8) * fade;
      }
    }
    this.particlePool.end();
    r.noteParticlesDrawn(drawn, pool.count);
  }

  private drawDayNight(s: GameState) {
    const r = this.renderer;
    const g = this.nightGfx;
    const t = r.timeNow();
    const h = r.hour();
    const darkness = r.darknessNow();
    g.clear();
    const warm = Math.max(
      Math.exp(-((h - 6.6) ** 2) / 1.15),
      Math.exp(-((h - 18.6) ** 2) / 1.15),
    );
    if (warm > 0.03) {
      g.rect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H)
        .fill({ color: 0xee8a3e, alpha: warm * 0.17 });
    }
    if (darkness > 0.02) {
      g.rect(-WORLD_OX, -WORLD_OY, WORLD_W, WORLD_H)
        .fill({ color: 0x0e1636, alpha: darkness * 0.46 });
    }
    if (darkness > 0.45) {
      const view = r.viewportWorld();
      const vx0 = view.x - WORLD_OX, vy0 = view.y - WORLD_OY;
      const alpha = (darkness - 0.45) * 1.5;
      for (let i = 0; i < 90; i++) {
        const hx = ((Math.imul(i + 7, 374761393) >>> 8) % 1000) / 1000;
        const hy = ((Math.imul(i + 31, 668265263) >>> 8) % 1000) / 1000;
        const tw = 0.55 + 0.45 * Math.sin(t * 2.4 + i * 1.7);
        const sz = (i % 5 === 0 ? 3 : 2) / Math.max(0.5, r.scale);
        g.rect(vx0 + hx * view.w, vy0 + hy * view.h * 0.72, sz, sz)
          .fill({ color: 0xfff8dc, alpha: alpha * tw });
      }
    }
    this.glowPool.begin();
    if (darkness > 0.22) {
      const k = clamp((darkness - 0.22) / 0.6, 0, 1);
      r.torchPoints(s).forEach((pt, i) => {
        const flick = 0.86 + Math.sin(t * 11 + i * 2.39) * 0.09
          + Math.sin(t * 23 + i * 5.1) * 0.05;
        const glow = this.glowPool.next(this.glowTexture);
        glow.anchor.set(0.5);
        glow.position.set(pt.x, pt.y);
        glow.width = pt.r * flick * 2;
        glow.height = pt.r * flick * 2;
        glow.alpha = 0.75 * k;
        glow.blendMode = "add";
        g.moveTo(pt.x, pt.y + 12);
        g.lineTo(pt.x, pt.y + 1);
        g.stroke({ width: 2.4, color: 0x4a3826, alpha: 1 });
        const fw = 5.4 * flick;
        g.rect(pt.x - fw / 2, pt.y - 8 * flick, fw, 8.6 * flick)
          .fill({ color: 0xff9a3c, alpha: 1 });
        g.rect(pt.x - fw / 4, pt.y - 5.4 * flick, fw / 2, 5 * flick)
          .fill({ color: 0xffe9a8, alpha: 1 });
      });
      // janelas acesas (teto por LOD; fonte/portão não têm janela)
      const view = r.viewportWorld();
      let windows = 0;
      const windowCap = lightCapForLod(r.lodNow());
      for (const b of s.buildings) {
        if (windows >= windowCap) break;
        if (b.built < 1) continue;
        if (b.type === "praca-fonte" || b.type === "portao-muralha") continue;
        windows += 1;
        if (b.x + WORLD_OX < view.x - 70 || b.x + WORLD_OX > view.x + view.w + 70) continue;
        if (b.y + WORLD_OY < view.y - 70 || b.y + WORLD_OY > view.y + view.h + 70) continue;
        g.rect(b.x - 18, b.y + 1, 6.5, 6.5)
          .fill({ color: 0xffd678, alpha: 0.92 * k });
        g.rect(b.x + 12, b.y + 1, 6.5, 6.5)
          .fill({ color: 0xffd678, alpha: 0.92 * k });
      }
    }
    this.glowPool.end();
  }
}
