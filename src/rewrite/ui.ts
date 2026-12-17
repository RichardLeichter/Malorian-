// UI Pixi da reescrita do Maloria: desenha os nós que o Rust manda
// (op4) — e os nós locais da tela inicial "Amanhecer no reino" e da
// criação de reino — em medieval opaco madeira/dourado/pergaminho:
// painel de tábuas com veio, moldura dourada, cantoneiras, pregos e
// brasão simples onde couber (custo controlado: só Graphics em lote,
// redesenho apenas quando a assinatura do nó muda).
//
// Contrato dos nós (bridge/Rust -> cliente):
//   { id, kind: "panel"|"button"|"label"|"bar", x, y, w, h,
//     label, action, args, enabled, style }
// Coordenadas em px CSS da viewport. style pode ser string
// ("primary" | "gold" | "wood" | "parchment" | "danger" | "dock" |
// "active" | "field" | "title" | "small" | "muted" | ...) ou objeto
// { bg, color, fontSize, align, alpha, radius, value, max }.
// O desenho é sempre opaco: alpha do estilo não clareia painel nem
// botão (só sombra/veio usam alpha, sobre a base sólida).
// Barra lê value/max de args, style ou do próprio nó, ou "12/30"
// do label. O cliente garante por cima do layout do Rust:
//   - botão desenhado >= 48px quando a tela permite (cresce a
//     partir do centro) e alvo de toque >= 48px sempre;
//   - X de fechar fixo e sempre tocável em qualquer menu, fora da
//     área que rola, mesmo se o Rust esquecer de mandar;
//   - texto nunca cortado: fonte encolhe e quebra até caber;
//   - safe-area respeitada (notch/barra de gestos);
//   - state.nextStep vira faixa "Próximo passo" no HUD.

import {
  Container, Graphics, Rectangle, Text,
} from "pixi.js";

export interface UiNode {
  id: string;
  kind: "panel" | "button" | "label" | "bar" | string;
  x: number; y: number; w: number; h: number;
  label?: string;
  action?: string;
  args?: unknown;
  enabled?: boolean;
  style?: unknown;
  // campos tolerados além do contrato (barra/valor direto no nó)
  value?: number;
  max?: number;
}

export interface SafeArea { top: number; right: number; bottom: number; left: number }
export interface ViewportInfo {
  w: number; h: number; dpr: number;
  mobile: boolean; tablet: boolean; safe: SafeArea;
}

export interface UiMeta {
  screen: string;
  /** state.nextStep do Rust: string ou {title/text/label/hint}. */
  nextStep?: unknown;
  /** true quando há save local (botão Continuar na emergência). */
  hasSave?: boolean;
}

type StyleObj = {
  bg?: string; color?: string; fontSize?: number; align?: string;
  alpha?: number; radius?: number; value?: number; max?: number;
  bold?: boolean;
};

const INK = 0x2e2118;
const CREAM = 0xfff6e0;
const GOLD = 0xe8b84a;
const GOLD_DARK = 0xa87c2a;
const GOLD_LIGHT = 0xf3d9a0;
const WOOD_DARK = 0x3b2817;
const WOOD = 0x6f4a26;
const PARCHMENT = 0xd9bc7f;
const PARCHMENT_DARK = 0xb08d4f;
const MIN_TOUCH = 48;

const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const num = (v: unknown, fb: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fb;

function parseColor(v: unknown, fb: number): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const hex = /^#?([0-9a-f]{6})$/i.exec(v.trim());
    if (hex) return parseInt(hex[1]!, 16);
    const rgb = /rgba?\(([^)]+)\)/.exec(v);
    if (rgb) {
      const p = rgb[1]!.split(",").map((s) => parseFloat(s));
      return ((p[0] ?? 0) << 16) | ((p[1] ?? 0) << 8) | (p[2] ?? 0);
    }
  }
  return fb;
}

function styleOf(node: UiNode): { name: string; obj: StyleObj } {
  if (typeof node.style === "string") return { name: node.style, obj: {} };
  if (node.style && typeof node.style === "object") {
    const o = node.style as StyleObj & { name?: string; kind?: string };
    return { name: o.name ?? o.kind ?? "", obj: o };
  }
  return { name: "", obj: {} };
}

export function nextStepText(nextStep: unknown): string {
  if (typeof nextStep === "string") return nextStep.trim();
  if (nextStep && typeof nextStep === "object") {
    const o = nextStep as Record<string, unknown>;
    const title = [o.title, o.text, o.label, o.name]
      .find((v) => typeof v === "string" && v.trim()) as string | undefined;
    const hint = [o.hint, o.desc]
      .find((v) => typeof v === "string" && v.trim()) as string | undefined;
    if (title && hint && hint !== title) return `${title} — ${hint}`;
    return (title ?? hint ?? "").trim();
  }
  return "";
}

const GAME_SCREENS = new Set([
  "game", "hud", "map", "play", "jogar", "reino", "world", "main-game",
]);
const HOME_SCREENS = new Set(["home", "title", "inicio", "menu-inicial", "start"]);

/** Tela de menu (precisa de X fixo) vs HUD do jogo / tela inicial. */
export function isMenuScreen(screen: string): boolean {
  return !GAME_SCREENS.has(screen) && !HOME_SCREENS.has(screen);
}

// --------------------------------------------------------- medieval
// Madeira/dourado/pergaminho opaco: tábuas com veio determinístico,
// moldura dourada dupla, cantoneiras, pregos e brasão simples.
// Estados: normal (madeira), primary (latão/madeira clara + brasão),
// active (verde-musgo, moldura dourada reforçada), danger (vermelho
// escuro), disabled (cinza-marrom apagado, sem brilho) — sempre
// opaco, inclusive desativado (nada de clarear com alpha).

type MedievalVariant = "panel" | "button" | "plaque" | "field";
type MedievalState = "normal" | "primary" | "active" | "danger" | "disabled";

/** Clareia (f>1) ou escurece (f<1) uma cor 0xRRGGBB. */
function shade(color: number, f: number): number {
  const r = clamp(Math.round(((color >> 16) & 0xff) * f), 0, 255);
  const g = clamp(Math.round(((color >> 8) & 0xff) * f), 0, 255);
  const b = clamp(Math.round((color & 0xff) * f), 0, 255);
  return (r << 16) | (g << 8) | b;
}

/** Brasão simples: escudo com faixa dourada no topo e cruz. */
function drawCrest(
  g: Graphics, cx: number, cy: number, size: number, state: MedievalState,
): void {
  const half = size / 2;
  const top = cy - half;
  const shield = [
    cx - half, top, cx + half, top,
    cx + half, cy + size * 0.08, cx, cy + half,
    cx - half, cy + size * 0.08,
  ];
  const fill = state === "active" ? 0x4f6b2f
    : state === "disabled" ? 0x6b6257 : 0x8a3324;
  const metal = state === "disabled" ? 0x9a8a72 : GOLD;
  g.poly(shield).fill({ color: fill });
  g.rect(cx - half + 2, top + 2, size - 4, size * 0.2)
    .fill({ color: metal });
  const cross = state === "disabled" ? 0xb8a888 : GOLD_LIGHT;
  g.rect(cx - 1.5, top + size * 0.3, 3, size * 0.46).fill({ color: cross });
  g.rect(cx - size * 0.26, cy - 1, size * 0.52, 3).fill({ color: cross });
  g.poly(shield).stroke({ width: 1.6, color: metal });
}

/** Prego de ferro/dourado com pontinho de luz. */
function drawNail(g: Graphics, x: number, y: number, bright: boolean): void {
  g.circle(x, y, 2.4).fill({ color: 0x241708 });
  g.circle(x - 0.7, y - 0.7, 0.9)
    .fill({ color: bright ? GOLD_LIGHT : 0x9a8a72, alpha: 0.9 });
}

/** Cantoneiras em L nos quatro cantos (ferragem da moldura). */
function drawCornerBrackets(
  g: Graphics, w: number, h: number, color: number,
): void {
  const len = clamp(Math.min(w, h) * 0.28, 14, 26);
  const t = 4;
  const i = 3;
  const bars: [number, number, number, number][] = [
    [i, i, len, t], [i, i, t, len],
    [w - i - len, i, len, t], [w - i - t, i, t, len],
    [i, h - i - t, len, t], [i, h - i - len, t, len],
    [w - i - len, h - i - t, len, t], [w - i - t, h - i - len, t, len],
  ];
  for (const [x, y, bw, bh] of bars) {
    g.rect(x, y, bw, bh).fill({ color, alpha: 0.95 });
  }
}

/**
 * Peça medieval opaca (painel/botão/plaqueta/campo): base sólida de
 * tábuas, veio, moldura dourada, cantoneiras/pregos quando couber e
 * brasão opcional à esquerda (botão largo) ou sobre a moldura
 * superior (painel grande). Cantos quase retos (raio <= 12).
 */
function drawMedieval(
  g: Graphics, w: number, h: number,
  opts: {
    fill: number; radius: number; border: number;
    variant: MedievalVariant; state?: MedievalState;
    crest?: "none" | "left" | "top";
  },
): void {
  g.clear();
  const state = opts.state ?? "normal";
  const r = clamp(Math.min(opts.radius, 12), 3, Math.min(w, h) / 2);
  // sombra deslocada + base opaca de madeira/pergaminho
  g.roundRect(0, 3, w, h, r).fill({ color: 0x140e08, alpha: 0.35 });
  g.roundRect(0, 0, w, h, r).fill({ color: opts.fill });
  g.roundRect(3, 3, Math.max(4, w - 6), Math.max(4, h - 6), Math.max(2, r - 2))
    .fill({ color: shade(opts.fill, 1.08) });
  g.roundRect(3, h * 0.58, Math.max(4, w - 6), Math.max(3, h * 0.42 - 3),
    Math.max(2, r - 2)).fill({ color: shade(opts.fill, 0.86), alpha: 0.5 });

  if (opts.variant === "field") {
    // campo de escrita escavado: miolo escuro rebaixado p/ o input
    g.roundRect(5, 5, Math.max(4, w - 10), Math.max(4, h - 10), 6)
      .fill({ color: shade(opts.fill, 0.66) });
    g.roundRect(5, 5, Math.max(4, w - 10), 3, 1)
      .fill({ color: 0x140e08, alpha: 0.45 });
    g.roundRect(5, h - 8, Math.max(4, w - 10), 3, 1)
      .fill({ color: GOLD_LIGHT, alpha: 0.22 });
  } else if (opts.variant === "panel") {
    // tábuas verticais: juntas + veio vertical ondulado
    for (let x = 58; x < w - 12; x += 58) {
      g.moveTo(x, 7).lineTo(x, h - 7)
        .stroke({ width: 2, color: 0x1c1108, alpha: 0.35 });
      g.moveTo(x + 1.5, 7).lineTo(x + 1.5, h - 7)
        .stroke({ width: 1, color: CREAM, alpha: 0.07 });
    }
    const lines = clamp(Math.floor(w / 42), 3, 12);
    for (let i = 0; i < lines; i++) {
      const gx = ((i + 0.5) * w) / lines + ((i * 29) % 9) - 4;
      g.moveTo(gx, 10);
      for (let s = 1; s <= 6; s++) {
        g.lineTo(gx + Math.sin((s + i) * 1.7) * 1.4, 10 + ((h - 20) * s) / 6);
      }
      g.stroke({
        width: 1,
        color: i % 2 ? shade(opts.fill, 1.4) : shade(opts.fill, 0.6),
        alpha: i % 2 ? 0.14 : 0.26,
      });
    }
  } else {
    // tábuas horizontais do botão/plaqueta: juntas + veio ondulado
    const rows = h >= 54 ? 3 : 2;
    for (let i = 1; i < rows; i++) {
      const y = (h * i) / rows;
      g.moveTo(7, y).lineTo(w - 7, y)
        .stroke({ width: 2, color: 0x1c1108, alpha: 0.32 });
      g.moveTo(7, y + 1.5).lineTo(w - 7, y + 1.5)
        .stroke({ width: 1, color: CREAM, alpha: 0.08 });
    }
    const lines = clamp(Math.floor(h / 14), 2, 6);
    for (let i = 0; i < lines; i++) {
      const gy = ((i + 0.5) * h) / lines + ((i * 37) % 7) - 3;
      g.moveTo(10, gy);
      for (let s = 1; s <= 6; s++) {
        g.lineTo(10 + ((w - 20) * s) / 6, gy + Math.sin((s + i) * 1.7) * 1.2);
      }
      g.stroke({
        width: 1,
        color: i % 2 ? shade(opts.fill, 1.4) : shade(opts.fill, 0.6),
        alpha: i % 2 ? 0.15 : 0.27,
      });
    }
    if (w >= 150 && h >= 48) {
      // nó da madeira, discreto, longe do centro do texto
      g.circle(w - 30, h * 0.3, 3.2)
        .stroke({ width: 1.2, color: shade(opts.fill, 0.55), alpha: 0.4 });
      g.circle(w - 30, h * 0.3, 1.4)
        .fill({ color: shade(opts.fill, 0.5), alpha: 0.45 });
    }
  }

  // moldura: filete escuro externo, dourado, filete de pergaminho
  g.roundRect(0, 0, w, h, r)
    .stroke({ width: opts.variant === "panel" ? 3 : 2.5, color: shade(opts.border, 0.5) });
  g.roundRect(2, 2, Math.max(4, w - 4), Math.max(4, h - 4), Math.max(2, r - 1))
    .stroke({ width: 1.8, color: opts.border });
  if (w >= 40 && h >= 34) {
    g.roundRect(5.5, 5.5, w - 11, h - 11, Math.max(2, r - 3))
      .stroke({
        width: 1,
        color: opts.variant === "field" ? PARCHMENT_DARK : GOLD_LIGHT,
        alpha: state === "disabled" ? 0.3 : 0.45,
      });
  }
  if (state === "active" && w >= 40 && h >= 40) {
    g.roundRect(8, 8, w - 16, h - 16, Math.max(2, r - 4))
      .stroke({ width: 2, color: GOLD, alpha: 0.75 });
  }
  if (w >= 64 && h >= 44) {
    drawCornerBrackets(g, w, h,
      state === "disabled" ? 0x7a6f5e : shade(opts.border, 0.82));
  }
  if (w >= 44 && h >= 36) {
    const bright = state === "primary" || state === "active";
    drawNail(g, 10, 10, bright);
    drawNail(g, w - 10, 10, bright);
    drawNail(g, 10, h - 10, bright);
    drawNail(g, w - 10, h - 10, bright);
  }
  if (opts.crest === "left" && w >= 120 && h >= 44) {
    drawCrest(g, 24, h / 2, 26, state);
  } else if (opts.crest === "top" && w >= 240 && h >= 90) {
    drawCrest(g, w / 2, 3, 26, state);
  }
}

// ------------------------------------------------------------- item
interface UiItem {
  root: Container;
  bg: Graphics;
  text: Text;
  sig: string;
  node: UiNode;
  hit: Rectangle; // área tocável (>=48) em coords de tela
}

function makeText(): Text {
  const t = new Text({
    text: "",
    resolution: 2,
    style: {
      fontFamily: "Nunito, system-ui, -apple-system, sans-serif",
      fontSize: 15,
      fontWeight: "700",
      fill: CREAM,
      align: "center",
      wordWrap: true,
      breakWords: true,
    },
  });
  t.anchor.set(0.5);
  return t;
}

/** Encolhe a fonte (e quebra) até o texto caber em w x h. */
function fitText(
  t: Text, label: string, w: number, h: number, baseSize: number,
): void {
  const maxW = Math.max(24, w - 14);
  const maxH = Math.max(16, h - 8);
  t.style.wordWrapWidth = maxW;
  let size = baseSize;
  t.text = label;
  t.style.fontSize = size;
  t.style.lineHeight = Math.round(size * 1.18);
  // mede de verdade: encolhe em passos até caber. Sem reticências:
  // texto de menu quebra/encolhe, nunca corta nem vaza do botão.
  while (size > 10.5 && (t.width > maxW + 1 || t.height > maxH + 1)) {
    size -= size > 18 ? 2 : 0.5;
    t.style.fontSize = size;
    t.style.lineHeight = Math.round(size * 1.18);
  }
}

/**
 * Camadas de desenho (z): HUD embaixo, doca, véu modal por cima
 * do HUD/mapa, menu e seus filhos por cima do véu. Sem isso o
 * título/próximo passo vazavam por cima do painel do menu
 * (print do Richard, 2026-12-17).
 */
export function layerOf(node: UiNode, index: number): number {
  const id = String(node.id ?? "");
  if (id === "modal-backdrop") return 400;
  if (id === "menu" || id.startsWith("menu-") || id.startsWith("row-")
    || id.startsWith("page-")) return 500 + index;
  if (id === "dock" || id.startsWith("tab-")) return 300 + index;
  if (id === "selection" || id.startsWith("selection-")) return 350 + index;
  if (node.kind === "panel") return 10 + index;
  return 100 + index;
}

// -------------------------------------------------------------- UI
export class RewriteUi {
  readonly container = new Container();
  private items = new Map<string, UiItem>();
  private closeBtn: UiItem | null = null;
  private nextStepBox: Container;
  private nextStepBg = new Graphics();
  private nextStepText: Text;
  private nextStepSig = "";
  private toastBox: Container;
  private toastBg = new Graphics();
  private toastText: Text;
  private toastUntil = 0;
  private toastQueue: string[] = [];
  private toastMsg = "";
  private toastSig = "";
  private viewport: ViewportInfo = {
    w: 390, h: 844, dpr: 2, mobile: true, tablet: false,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  private screen = "home";

  constructor(private onAction: (action: string, args: unknown) => void) {
    this.container.sortableChildren = true;
    this.nextStepBox = new Container();
    this.nextStepBox.zIndex = 900;
    this.nextStepText = makeText();
    this.nextStepText.style.fontWeight = "800";
    this.nextStepBox.addChild(this.nextStepBg, this.nextStepText);
    this.nextStepBox.visible = false;
    this.nextStepBox.eventMode = "none";

    this.toastBox = new Container();
    this.toastBox.zIndex = 1000;
    this.toastText = makeText();
    this.toastBox.addChild(this.toastBg, this.toastText);
    this.toastBox.visible = false;
    this.toastBox.eventMode = "none";

    this.container.addChild(this.nextStepBox, this.toastBox);
  }

  /** true se o ponto cai num botão (câmera não arrasta por cima). */
  hitTest(x: number, y: number): boolean {
    for (const item of this.items.values()) {
      if ((item.node.kind === "button"
        || String(item.node.id).startsWith("field-"))
        && item.root.visible && item.hit.contains(x, y)) return true;
    }
    if (this.closeBtn?.root.visible && this.closeBtn.hit.contains(x, y)) {
      return true;
    }
    return false;
  }

  setNodes(nodes: UiNode[], viewport: ViewportInfo, meta: UiMeta): void {
    this.viewport = viewport;
    this.screen = meta.screen;
    const seen = new Set<string>();
    let hasClose = false;
    nodes.forEach((node, i) => {
      if (!node || typeof node !== "object") return;
      const id = String(node.id ?? `node-${i}`);
      seen.add(id);
      const a = node.args && typeof node.args === "object"
        ? node.args as Record<string, unknown> : {};
      if (node.action === "close_menu" || node.action === "close"
        || id.includes("close") || id === "fechar"
        || (node.action === "screen" && (a.screen === "home" || a.screen === "game"))) {
        hasClose = true;
      }
      const item = this.obtain(id, node);
      this.layout(item, node, i);
    });
    for (const [id, item] of this.items) {
      if (!seen.has(id)) {
        item.root.destroy({ children: true });
        this.items.delete(id);
      }
    }
    // X fixo: menu aberto sempre fecha, mesmo se o Rust esquecer.
    const needClose = isMenuScreen(meta.screen) && !hasClose;
    if (needClose) {
      if (!this.closeBtn) {
        this.closeBtn = this.obtain("__close", {
          id: "__close", kind: "button", x: 0, y: 0, w: 52, h: 52,
          label: "✕", action: "close_menu", style: "danger",
        });
        this.items.set("__close", this.closeBtn);
      }
      const { w, safe } = viewport;
      this.layout(this.closeBtn, {
        id: "__close", kind: "button",
        x: w - safe.right - 64, y: safe.top + 10, w: 52, h: 52,
        label: "✕", action: "close_menu", style: "danger",
      }, 9999);
      this.closeBtn.root.zIndex = 950;
    } else if (this.closeBtn) {
      this.closeBtn.root.visible = false;
      this.closeBtn.hit.width = 0;
      this.closeBtn.hit.height = 0;
    }
    // Rust já manda nó next-step na HUD: não duplicar com a faixa.
    const hasNextNode = nodes.some((n) => n && n.id === "next-step");
    this.layoutNextStep(hasNextNode ? null : meta.nextStep);
    this.layoutToast();
  }

  private obtain(id: string, node: UiNode): UiItem {
    let item = this.items.get(id);
    if (item) return item;
    const root = new Container();
    const bg = new Graphics();
    const text = makeText();
    root.addChild(bg, text);
    this.container.addChild(root);
    item = {
      root, bg, text, sig: "", node,
      hit: new Rectangle(0, 0, 0, 0),
    };
    this.items.set(id, item);
    root.on("pointerdown", () => {
      if (item!.node.kind === "button" && item!.node.enabled !== false) {
        root.scale.set(0.965);
      }
    });
    const release = () => root.scale.set(1);
    root.on("pointerup", () => {
      release();
      const n = item!.node;
      if (n.enabled === false) return;
      if (n.kind === "button" && n.action) {
        this.onAction(n.action, n.args);
      } else if (n.kind === "label" && String(n.id).startsWith("field-")) {
        this.onAction(`field:${n.id}`, n.args);
      }
    });
    root.on("pointerupoutside", release);
    root.on("pointercancel", release);
    void node;
    return item;
  }

  private layout(item: UiItem, raw: UiNode, index: number): void {
    const vp = this.viewport;
    const node: UiNode = {
      ...raw,
      x: num(raw.x, 0), y: num(raw.y, 0),
      w: Math.max(8, num(raw.w, 80)), h: Math.max(8, num(raw.h, 40)),
    };
    item.node = node;
    const { name, obj } = styleOf(node);
    const isButton = node.kind === "button";
    const enabled = node.enabled !== false;

    // Desenho respeita o Rust, mas nunca vaza da tela/safe-area;
    // botão desenha com pelo menos 48 (crescendo do centro, p/ não
    // empurrar o vizinho) quando a tela permite, e toca com >= 48.
    let { x, y, w, h } = node;
    if (isButton) {
      if (w < MIN_TOUCH) { x -= (MIN_TOUCH - w) / 2; w = MIN_TOUCH; }
      if (h < MIN_TOUCH) { y -= (MIN_TOUCH - h) / 2; h = MIN_TOUCH; }
    }
    w = Math.min(w, vp.w - vp.safe.left - vp.safe.right - 8);
    h = Math.min(h, vp.h - vp.safe.top - vp.safe.bottom - 8);
    x = clamp(x, vp.safe.left + 4, Math.max(vp.safe.left + 4, vp.w - vp.safe.right - w - 4));
    y = clamp(y, vp.safe.top + 4, Math.max(vp.safe.top + 4, vp.h - vp.safe.bottom - h - 4));

    const sig = JSON.stringify([
      node.kind, node.label ?? "", name, obj, enabled,
      Math.round(x), Math.round(y), Math.round(w), Math.round(h),
      node.value ?? null, node.max ?? null,
    ]);
    item.root.position.set(x, y);
    item.root.visible = true;
    item.root.zIndex = layerOf(node, index);
    // Desativado continua opaco: quem apaga é a cor (cinza-marrom).
    item.root.alpha = 1;

    // Área tocável >= 48, centrada no desenho.
    const hitW = Math.max(w, MIN_TOUCH);
    const hitH = Math.max(h, MIN_TOUCH);
    item.hit.set(x - (hitW - w) / 2, y - (hitH - h) / 2, hitW, hitH);
    if ((isButton || String(node.id).startsWith("field-")) && enabled) {
      item.root.eventMode = "static";
      item.root.cursor = "pointer";
      item.root.hitArea = new Rectangle(
        -(hitW - w) / 2, -(hitH - h) / 2, hitW, hitH,
      );
    } else {
      item.root.eventMode = "none";
      item.root.hitArea = null;
    }
    if (sig === item.sig) return;
    item.sig = sig;

    const label = typeof node.label === "string" ? node.label : "";
    const radius = num(obj.radius, isButton ? 10 : 12);

    if (node.kind === "panel") {
      if (String(node.id) === "modal-backdrop") {
        // Véu modal: escurece HUD/mapa/doca atrás do menu (1 retângulo).
        item.bg.clear();
        item.bg.rect(0, 0, w, h).fill({ color: 0x120d08, alpha: 0.58 });
        item.text.visible = false;
        return;
      }
      const id = String(node.id);
      // Painel opaco de tábuas verticais: menu/cartões em madeira
      // média, HUD/doca mais escuros p/ recuar atrás dos botões.
      // Brasão sobre a moldura só no estandarte da home (nos outros
      // painéis o título/rodapé ocuparia o mesmo lugar — sem sobrepor).
      const bigPanel = id === "menu" || id === "home-card"
        || id === "create-panel" || id === "home-banner";
      drawMedieval(item.bg, w, h, {
        fill: parseColor(obj.bg,
          id === "hud-top" || id === "dock" ? WOOD_DARK
            : bigPanel ? 0x4a3018 : 0x44301c),
        radius,
        border: GOLD_DARK,
        variant: "panel",
        state: enabled ? "normal" : "disabled",
        crest: id === "home-banner" && y > vp.safe.top + 16 ? "top" : "none",
      });
      item.text.visible = label.length > 0;
      if (label) {
        item.text.anchor.set(0.5);
        item.text.style.align = "center";
        item.text.style.fill = parseColor(obj.color, GOLD_LIGHT);
        item.text.style.fontFamily = "Cinzel, Georgia, serif";
        item.text.style.fontWeight = "700";
        item.text.style.stroke = { color: INK, width: 3, alpha: 0.4 };
        fitText(item.text, label, w - 24, 44, num(obj.fontSize, 19));
        item.text.position.set(w / 2, 26);
      }
      return;
    }

    if (node.kind === "bar") {
      const args = (node.args && typeof node.args === "object")
        ? node.args as Record<string, unknown> : {};
      let value = num(node.value ?? obj.value ?? args.value, NaN);
      let max = num(node.max ?? obj.max ?? args.max, NaN);
      if (!Number.isFinite(value) && typeof args.progress === "number") {
        value = args.progress; max = 1;
      }
      if (!Number.isFinite(value) || !Number.isFinite(max)) {
        const m = /(-?\d+(?:[.,]\d+)?)\s*\/\s*(-?\d+(?:[.,]\d+)?)/.exec(label);
        if (m) {
          value = parseFloat(m[1]!.replace(",", "."));
          max = parseFloat(m[2]!.replace(",", "."));
        }
      }
      if (String(node.id).endsWith("-rule")) {
        // filete dourado com losango central (divisória medieval)
        item.bg.clear();
        item.bg.roundRect(0, 0, w, Math.max(2, h), 1)
          .fill({ color: GOLD_DARK });
        const cy = Math.max(2, h) / 2;
        item.bg.poly([w / 2, cy - 5, w / 2 + 5, cy, w / 2, cy + 5, w / 2 - 5, cy])
          .fill({ color: GOLD });
        item.text.visible = false;
        return;
      }
      const frac = Number.isFinite(value) && Number.isFinite(max) && max > 0
        ? clamp(value / max, 0, 1) : 0;
      const g = item.bg;
      g.clear();
      // sulco escavado opaco + enchimento sólido + marcas de quartos
      g.roundRect(0, 0, w, h, Math.min(8, h / 2))
        .fill({ color: 0x241708 });
      g.roundRect(2, 2, Math.max(4, w - 4), Math.max(3, h - 4), Math.min(6, h / 2))
        .fill({ color: 0x33220f });
      if (frac > 0) {
        const color = !enabled ? 0x6b6257
          : frac < 0.22 ? 0xc44a2e : frac < 0.5 ? GOLD : 0x7da653;
        const fw = Math.max(6, (w - 4) * frac);
        g.roundRect(2, 2, fw, Math.max(3, h - 4), Math.min(6, h / 2))
          .fill({ color: parseColor(obj.bg, color) });
        g.roundRect(2, 2, fw, Math.max(2, (h - 4) / 2), 4)
          .fill({ color: shade(parseColor(obj.bg, color), 1.25), alpha: 0.55 });
      }
      for (let i = 1; i < 4; i++) {
        const tx = (w * i) / 4;
        g.moveTo(tx, 3).lineTo(tx, h - 3)
          .stroke({ width: 1.2, color: 0x1c1108, alpha: 0.5 });
      }
      g.roundRect(0, 0, w, h, Math.min(8, h / 2))
        .stroke({ width: 1.4, color: enabled ? GOLD_DARK : 0x7a6f5e });
      item.text.visible = label.length > 0;
      if (label) {
        item.text.style.fill = parseColor(obj.color, CREAM);
        item.text.style.fontFamily = "Nunito, system-ui, sans-serif";
        item.text.style.fontWeight = "800";
        fitText(item.text, label, w, h, num(obj.fontSize, 13));
        item.text.position.set(w / 2, h / 2);
      }
      return;
    }

    if (node.kind === "label") {
      const isFieldAnchor = String(node.id).startsWith("field-")
        && !String(node.id).endsWith("-dice");
      const parchmentLabel = name.includes("parchment");
      const hasBg = isFieldAnchor || parchmentLabel
        || name.includes("pill") || name.includes("chip")
        || name.includes("hud") || name.includes("field")
        || obj.bg !== undefined;
      if (hasBg) {
        // plaqueta de madeira opaca; campo = miolo escavado p/ input
        drawMedieval(item.bg, w, h, {
          fill: parseColor(obj.bg,
            parchmentLabel ? PARCHMENT : isFieldAnchor ? 0x4a3018 : WOOD_DARK),
          radius: Math.min(radius, 10),
          border: enabled ? GOLD_DARK : 0x7a6f5e,
          variant: isFieldAnchor || name.includes("field") ? "field" : "plaque",
          state: enabled ? "normal" : "disabled",
        });
      } else {
        item.bg.clear();
      }
      item.text.visible = label.length > 0 && !isFieldAnchor;
      if (label && !isFieldAnchor) {
        const title = name.includes("title");
        item.text.style.fill = parseColor(
          obj.color,
          !enabled ? 0xcfc4ae
            : parchmentLabel ? INK
              : title ? GOLD_LIGHT : name.includes("muted") ? 0xd8c9ae : CREAM,
        );
        item.text.style.fontFamily = title
          ? "Cinzel, Georgia, serif"
          : "Nunito, system-ui, sans-serif";
        item.text.style.fontWeight = title || name.includes("bold") ? "800" : "700";
        const leftIds = ["hud-title", "hud-resources", "menu-title",
          "menu-footer", "selection-title", "selection-desc"];
        const align = obj.align
          ?? (leftIds.includes(String(node.id)) ? "left" : "center");
        item.text.style.align = (align === "left" ? "left"
          : align === "right" ? "right" : "center") as "center";
        item.text.anchor.set(
          align === "left" ? 0 : align === "right" ? 1 : 0.5, 0.5,
        );
        const idBase = node.id === "hud-title" ? 17
          : node.id === "hud-resources" ? 14
            : node.id === "menu-title" ? 24
              : node.id === "selection-title" ? 19
                : node.id === "menu-footer" ? 13.5
                  : node.id === "page-info" ? 15
                    : null;
        const base = num(obj.fontSize,
          idBase ?? (title ? 30 : name.includes("small") ? 13 : 15));
        // respiro da moldura/pregos quando há plaqueta atrás
        fitText(item.text, label, hasBg ? w - 16 : w, h, base);
        item.text.position.set(
          align === "left" ? (hasBg ? 14 : 2)
            : align === "right" ? w - (hasBg ? 14 : 2) : w / 2,
          h / 2,
        );
        if (node.id === "title") {
          // MALORIA dourado com relevo: contorno escuro + sombra macia.
          item.text.style.stroke = { color: 0x3a2408, width: 5, alpha: 0.85 };
          item.text.style.dropShadow = {
            color: 0x140e08, alpha: 0.55, blur: 3, distance: 3, angle: Math.PI / 2,
          };
          item.text.style.letterSpacing = 3;
        } else if (!hasBg) {
          item.text.style.dropShadow = false;
          item.text.style.letterSpacing = 0;
          item.text.style.stroke = { color: INK, width: 3, alpha: 0.55 };
        } else {
          item.text.style.dropShadow = false;
          item.text.style.letterSpacing = 0;
          item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
        }
      }
      return;
    }

    // Botão (e qualquer kind desconhecido com ação vira botão):
    // tábuas opacas por estado — normal madeira, primary latão com
    // brasão (se largo), active verde-musgo c/ moldura reforçada,
    // danger vermelho escuro, disabled cinza-marrom apagado,
    // parchment claro c/ tinta escura, dock/tab madeira escura.
    const active = name.includes("active") || name.includes("selected");
    const primary = name.includes("primary") || name.includes("gold")
      || name.includes("play");
    const danger = name.includes("danger") || name.includes("red");
    const parchmentBtn = name.includes("parchment");
    const wood = name.includes("wood") || name.includes("tab")
      || name.includes("dock");
    const state: MedievalState = !enabled ? "disabled"
      : danger ? "danger"
        : active ? "active"
          : primary ? "primary" : "normal";
    const fill = !enabled ? 0x5a5248
      : parseColor(obj.bg,
        danger ? 0x7a2e22
          : active ? 0x4f6b2f
            : primary ? 0x9a6b1f
              : parchmentBtn ? PARCHMENT
                : wood ? WOOD
                  : 0x54402a);
    const hasCrest = primary && !active && enabled && w >= 200;
    drawMedieval(item.bg, w, h, {
      fill,
      radius,
      border: !enabled ? 0x7a6f5e
        : danger ? 0xd08a4a
          : active || primary ? GOLD : GOLD_DARK,
      variant: "button",
      state,
      crest: hasCrest ? "left" : "none",
    });
    item.text.visible = label.length > 0;
    if (label) {
      item.text.anchor.set(0.5);
      item.text.style.align = "center";
      item.text.style.fill = parseColor(obj.color,
        !enabled ? 0xcfc4ae
          : parchmentBtn && !primary && !active && !danger ? INK
            : primary ? 0xfff2cf : CREAM);
      item.text.style.fontFamily = "Nunito, system-ui, sans-serif";
      item.text.style.fontWeight = "800";
      item.text.style.dropShadow = false;
      item.text.style.letterSpacing = 0;
      item.text.style.stroke = {
        color: INK, width: 3,
        alpha: parchmentBtn && enabled ? 0 : 0.32,
      };
      // texto fora do brasão/pregos: encolhe/quebra, nunca corta
      // (botão estreito reserva menos p/ não espremer o rótulo)
      fitText(item.text, label,
        w - (hasCrest ? 52 : w < 90 ? 4 : 16), h,
        num(obj.fontSize, h >= 56 ? 17 : 15));
      item.text.position.set(w / 2 + (hasCrest ? 18 : 0), h / 2);
    }
  }

  private layoutNextStep(nextStep: unknown): void {
    const text = nextStepText(nextStep);
    const show = text.length > 0 && GAME_SCREENS.has(this.screen);
    this.nextStepBox.visible = show;
    if (!show) { this.nextStepSig = ""; return; }
    const vp = this.viewport;
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 20, 540);
    // faixa discreta logo abaixo da HUD compacta: celular y~72,
    // tela grande y~64 (sempre + safe-area do topo)
    const y = vp.safe.top + (vp.w < 600 ? 72 : 64);
    const sig = [text, Math.round(w), Math.round(vp.w), Math.round(y),
      vp.safe.left, vp.safe.right].join("|");
    if (sig === this.nextStepSig) return;
    this.nextStepSig = sig;
    const label = `Próximo passo: ${text}`;
    this.nextStepText.anchor.set(0.5);
    this.nextStepText.style.align = "center";
    this.nextStepText.style.fill = 0xfff2cf;
    this.nextStepText.style.stroke = { color: INK, width: 0, alpha: 0 };
    // respiro p/ o brasãozinho à esquerda e p/ os pregos
    fitText(this.nextStepText, label, w - 36, 52, 14);
    const h = clamp(this.nextStepText.height + 14, 38, 54);
    drawMedieval(this.nextStepBg, w, h, {
      fill: 0x3a2c14, radius: 10, border: GOLD_DARK, variant: "plaque",
    });
    drawCrest(this.nextStepBg, 20, h / 2, 20, "primary");
    this.nextStepText.position.set(w / 2 + 12, h / 2);
    this.nextStepBox.position.set(
      vp.safe.left + (vp.w - vp.safe.left - vp.safe.right - w) / 2,
      y,
    );
  }

  /** Toast discreto: um por vez, fila curta, some sozinho. */
  toast(message: string): void {
    const msg = message.trim();
    if (!msg) return;
    if (this.toastBox.visible) {
      if (this.toastQueue.length < 3
        && !this.toastQueue.includes(msg)) this.toastQueue.push(msg);
      return;
    }
    this.showToast(msg);
  }

  /**
   * Topo da zona inferior reservada (doca/abas/velocidade/ferramentas,
   * seleção e qualquer confirmação visível na metade de baixo).
   * null = nada detectado; o toast usa a reserva padrão da doca.
   */
  private reservedBottomTop(): number | null {
    const vp = this.viewport;
    let top: number | null = null;
    for (const item of this.items.values()) {
      if (!item.root.visible) continue;
      const id = String(item.node.id ?? "");
      const action = String(item.node.action ?? "");
      const reserved = id === "dock" || id.startsWith("tab-")
        || id.startsWith("speed-") || id.startsWith("tool-")
        || id === "selection" || id.startsWith("selection-")
        || id.includes("confirm") || action.includes("confirm");
      if (!reserved) continue;
      const y = item.root.position.y;
      if (y > vp.h * 0.4 && y < vp.h - vp.safe.bottom) {
        top = top === null ? y : Math.min(top, y);
      }
    }
    return top;
  }

  private renderToast(msg: string): void {
    const vp = this.viewport;
    const reservedTop = this.reservedBottomTop();
    const sig = [msg, Math.round(vp.w), Math.round(vp.h),
      vp.safe.top, vp.safe.bottom, vp.safe.left, vp.safe.right,
      reservedTop === null ? "-" : Math.round(reservedTop)].join("|");
    if (sig === this.toastSig && this.toastBox.visible) return;
    this.toastSig = sig;
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 32, 480);
    const hasCrest = w >= 240;
    this.toastText.anchor.set(0.5);
    this.toastText.style.align = "center";
    this.toastText.style.fill = CREAM;
    this.toastText.style.fontWeight = "700";
    this.toastText.style.stroke = { color: INK, width: 0, alpha: 0 };
    fitText(this.toastText, msg, w - (hasCrest ? 44 : 16), 64, 14.5);
    const h = clamp(this.toastText.height + 18, 44, 76);
    drawMedieval(this.toastBg, w, h, {
      fill: WOOD_DARK, radius: 10, border: GOLD_DARK, variant: "plaque",
    });
    if (hasCrest) drawCrest(this.toastBg, 22, h / 2, 22, "normal");
    this.toastText.position.set(w / 2 + (hasCrest ? 14 : 0), h / 2);
    // acima da doca e sem cobrir a confirmação: y calculado do topo
    // reservado; sem nó detectado, reserva padrão da doca.
    const y = reservedTop !== null
      ? reservedTop - h - 10
      : vp.h - vp.safe.bottom - h - (vp.w < 600 ? 96 : 88);
    this.toastBox.position.set(
      vp.safe.left + (vp.w - vp.safe.left - vp.safe.right - w) / 2,
      clamp(y, vp.safe.top + 8,
        Math.max(vp.safe.top + 8, vp.h - vp.safe.bottom - h - 8)),
    );
  }

  private showToast(msg: string): void {
    this.toastMsg = msg;
    this.toastSig = "";
    this.renderToast(msg);
    this.toastBox.visible = true;
    this.toastBox.alpha = 1;
    this.toastUntil = performance.now() + 3400;
  }

  private layoutToast(): void {
    // reposiciona/redesenha no resize ou quando a doca/confirmação
    // muda de lugar, sem reiniciar o relógio (assinatura evita custo)
    if (this.toastBox.visible && this.toastMsg) {
      this.renderToast(this.toastMsg);
    }
  }

  /** Chamado a cada quadro pelo renderer (fade do toast). */
  update(now: number): void {
    if (!this.toastBox.visible) return;
    const left = this.toastUntil - now;
    if (left <= 0) {
      const next = this.toastQueue.shift();
      if (next) this.showToast(next);
      else {
        this.toastBox.visible = false;
        this.toastMsg = "";
        this.toastSig = "";
      }
    } else if (left < 450) {
      this.toastBox.alpha = left / 450;
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
    this.items.clear();
  }
}

// ------------------------------------------- nomes sorteados (dado)
// Sorteio local de nomes p/ a tela de criação (sem prompt nativo).
// rng injetável p/ teste; nunca repete o nome atual do campo.

const KINGDOM_START = [
  "Al", "Bran", "Cor", "Dun", "El", "Fer", "Gal", "Har", "Kel", "Lor",
  "Mar", "Nor", "Ost", "Pel", "Rav", "Sel", "Tor", "Ver", "Wil", "Yar",
  "Bel", "Cas", "Dor", "Fal", "Gra", "Hel", "Mir", "Aur", "Fen", "Sol",
];
const KINGDOM_MID = ["a", "e", "i", "o", "an", "ar", "en", "er", "ia", "il", "on", "or", "ur", "al", "am"];
const KINGDOM_END = [
  "burgo", "campo", "fonte", "porto", "serra", "vale", "ford", "gard",
  "helm", "mar", "mont", "ria", "stad", "terra", "vik", "lândia",
];
const KING_NAMES = [
  "Aldric", "Beatriz", "Cedric", "Dália", "Eduardo", "Frederico",
  "Guiomar", "Henrique", "Isabela", "João", "Leonor", "Martim",
  "Odete", "Ramiro", "Sancha", "Tomás", "Urraca", "Vasco",
  "Afonso", "Branca", "Dinamene", "Estêvão", "Fernanda", "Gonçalo",
];
const KING_EPITHETS = [
  "o Fundador", "a Sábia", "o Justo", "a Corajosa", "o Sereno",
  "a Generosa", "o Construtor", "a Paciente", "o Vigilante", "a Justa",
];

function pick<T>(list: readonly T[], rng: () => number): T {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))]!;
}

export function randomKingdomName(
  current = "", rng: () => number = Math.random,
): string {
  for (let i = 0; i < 24; i++) {
    const name = pick(KINGDOM_START, rng) + pick(KINGDOM_MID, rng)
      + pick(KINGDOM_END, rng);
    if (name.toLowerCase() !== current.trim().toLowerCase()) return name;
  }
  return "Aurora Vale";
}

export function randomKingName(
  current = "", rng: () => number = Math.random,
): string {
  for (let i = 0; i < 24; i++) {
    const base = pick(KING_NAMES, rng);
    const name = rng() < 0.45 ? `${base} ${pick(KING_EPITHETS, rng)}` : base;
    if (name.toLowerCase() !== current.trim().toLowerCase()) return name;
  }
  return "Aldric";
}

export function randomSeedText(rng: () => number = Math.random): string {
  return `maloria-${Math.floor(rng() * 90000 + 10000)}`;
}

// ------------------------------------------ validação local do ghost
// Espelha as regras óbvias (o Rust continua sendo a autoridade no
// toque): chunk reivindicado p/ obra/campo, sem sobrepor construção
// ou campo, sem água (oceano/rio do worldgen). Estrada/cerca podem
// cruzar o mapa — só o traço curto demais é inválido.

export interface PlacementCheck {
  kind: "build" | "field" | "road" | "fence" | "demolish";
  /** Retângulo do ghost (mundo): x,y = canto superior-esquerdo. */
  x: number; y: number; w: number; h: number;
  /** Chunk do centro é do jogador? null = desconhecido (não bloqueia). */
  claimed: boolean | null;
  /** Água no local (bioma oceano ou rio do worldgen fino). */
  water: boolean;
  /** Pegadas existentes (construções/campos) p/ sobreposição. */
  obstacles: { x: number; y: number; w: number; h: number }[];
  /** Demolir: há construção ao alcance? */
  hasTarget?: boolean;
}

export interface PlacementValidity { ok: boolean; reason: string }

export function placementValidity(c: PlacementCheck): PlacementValidity {
  if (c.kind === "demolish") {
    return c.hasTarget
      ? { ok: true, reason: "" }
      : { ok: false, reason: "Nada para demolir aqui." };
  }
  if (c.kind === "road" || c.kind === "fence") {
    return Math.max(c.w, c.h) >= 24
      ? { ok: true, reason: "" }
      : { ok: false, reason: "Arraste um trecho maior." };
  }
  if (c.kind === "field" && (c.w < 36 || c.h < 36)) {
    return { ok: false, reason: "Campo pequeno demais — arraste mais." };
  }
  if (c.claimed === false) {
    return {
      ok: false,
      reason: "Só constrói em chunk reivindicado — abra estrada até lá.",
    };
  }
  if (c.water) {
    return { ok: false, reason: "Água aqui — escolha terra firme." };
  }
  const overlap = c.obstacles.some((o) =>
    c.x < o.x + o.w && c.x + c.w > o.x && c.y < o.y + o.h && c.y + c.h > o.y);
  if (overlap) {
    return { ok: false, reason: "Já há uma construção ou campo aí." };
  }
  return { ok: true, reason: "" };
}

// --------------------------------- tela inicial "Amanhecer no reino"
// Nós locais (o fundo — céu/castelo/árvores/tochas — é Pixi no
// renderer): nome dourado, card do mundo salvo, próximo objetivo e
// menu de tábuas/pergaminho. Tela grande: estandarte do nome no topo e
// menu centralizado embaixo; celular: título no topo, menu embaixo.

export interface HomeInfo {
  hasSave: boolean;
  /** Reino salvo/carregado (card); vazio se ainda não sabemos. */
  kingdom: string;
  /** Linha de detalhe do card (era/estação/dia/população). */
  detail: string;
  /** Próximo objetivo (state.nextStep) já em texto. */
  objective: string;
}

export function homeNodes(vp: ViewportInfo, info: HomeInfo): UiNode[] {
  const { w, h, safe } = vp;
  const large = w >= 760;
  const compact = h < 560;
  const cx = w / 2;
  const bw = Math.min(w - safe.left - safe.right - 40, large ? 430 : 360);
  const x = cx - bw / 2;
  const titleSize = compact ? 40 : large ? 72 : 56;
  const titleY = safe.top + (compact ? 10 : large ? h * 0.07 : h * 0.1);
  const nodes: UiNode[] = [];
  if (large && !compact) {
    // estandarte de madeira atrás do nome, no topo da tela grande
    const bannerW = Math.min(w - safe.left - safe.right - 80, 680);
    nodes.push({
      id: "home-banner", kind: "panel",
      x: cx - bannerW / 2, y: titleY - 14, w: bannerW, h: 132, label: "",
    });
  }
  nodes.push({
    id: "home-rule", kind: "bar",
    x: cx - Math.min(bw * 0.42, 170), y: titleY + titleSize + 16,
    w: Math.min(bw * 0.84, 340), h: 3, label: "",
    style: { name: "menu-rule" },
  });
  nodes.push(
    {
      id: "title", kind: "label",
      x: cx - Math.min(w - safe.left - safe.right - 16, bw + 120) / 2,
      y: titleY,
      w: Math.min(w - safe.left - safe.right - 16, bw + 120),
      h: titleSize + 14,
      label: "MALORIA",
      style: { name: "title", fontSize: titleSize, color: "#f2c14e" },
    },
    {
      id: "subtitle", kind: "label",
      x, y: titleY + titleSize + 26, w: bw, h: 30,
      label: "Governe um reino. A névoa guarda o mundo.",
      style: { name: "pill", fontSize: 14 },
    },
  );
  // Menu centralizado embaixo: card do salvo + objetivo + botões.
  const btnH = compact ? 50 : 58;
  const gap = compact ? 8 : 12;
  const cardH = compact ? 96 : 104;
  const buttons = info.hasSave ? 3 : 1;
  const menuH = cardH + gap + buttons * btnH + (buttons - 1) * gap;
  let y = h - safe.bottom - (compact ? 12 : 28) - menuH;
  nodes.push({
    id: "home-card", kind: "panel", x, y, w: bw, h: cardH, label: "",
  });
  const cardTitle = info.kingdom
    ? `👑 ${info.kingdom}`
    : info.hasSave ? "👑 Reino salvo neste aparelho" : "🌅 Nenhum reino fundado ainda";
  const cardDetail = info.detail
    || (info.hasSave
      ? "Continue de onde parou."
      : "Funde o primeiro reino e abra caminho na névoa.");
  nodes.push(
    {
      id: "home-card-title", kind: "label",
      x: x + 18, y: y + 7, w: bw - 36, h: 28,
      label: cardTitle,
      style: { name: "bold", fontSize: 17, align: "left", color: "#fff2cf" },
    },
    {
      id: "home-card-detail", kind: "label",
      x: x + 18, y: y + 37, w: bw - 36, h: 24,
      label: cardDetail,
      style: { name: "small", fontSize: 13, align: "left" },
    },
    {
      id: "home-objective", kind: "label",
      x: x + 18, y: y + cardH - 32, w: bw - 36, h: 28,
      label: `🎯 ${info.objective || "Funde seu reino para começar."}`,
      style: { name: "small", fontSize: 13, align: "left", color: "#f3d9a0" },
    },
  );
  y += cardH + gap;
  if (info.hasSave) {
    nodes.push({
      id: "continue", kind: "button", x, y, w: bw, h: btnH,
      label: "▶  Continuar reino", action: "continue", style: "primary",
    });
    y += btnH + gap;
    nodes.push({
      id: "create", kind: "button", x, y, w: bw, h: btnH,
      label: "👑  Criar novo reino", action: "screen:create", style: "wood",
    });
    y += btnH + gap;
    nodes.push({
      id: "load", kind: "button", x, y, w: bw, h: btnH,
      label: "💾  Carregar save", action: "load", style: "parchment",
    });
  } else {
    nodes.push({
      id: "create", kind: "button", x, y, w: bw, h: btnH,
      label: "👑  Criar reino", action: "screen:create", style: "primary",
    });
  }
  return nodes;
}

// ------------------------------------------- tela de criação própria
// Painel Pixi de madeira/pergaminho; os campos field-* são âncoras p/ os
// inputs HTML sobrepostos do renderer (teclado virtual do celular,
// sem window.prompt). Dado 🎲 ao lado de cada nome e da seed.
// O Rust (op1) só aceita seed/kingdom/king — sem tamanho/dificuldade.

export interface CreateDraft { kingdom: string; king: string; seed: string }

export function createNodes(vp: ViewportInfo, draft: CreateDraft): UiNode[] {
  const { w, h, safe } = vp;
  const compact = h < 560;
  const bw = Math.min(
    w - safe.left - safe.right - 24, compact ? 760 : 460,
  );
  const x = (w - bw) / 2;
  const fieldH = 52;
  const diceW = 56;
  const nodes: UiNode[] = [];
  const field = (
    id: string, caption: string, _value: string,
    fx: number, fy: number, fw: number, diceAction: string,
  ) => {
    nodes.push({
      id: `caption-${id.replace("field-", "")}`, kind: "label",
      x: fx, y: fy, w: fw, h: 24, label: caption,
      style: { name: "small bold", fontSize: 13, align: "left", color: "#f3d9a0" },
    });
    nodes.push({
      id, kind: "label",
      x: fx, y: fy + 26, w: fw - diceW - 8, h: fieldH,
      label: "", style: "field",
    });
    nodes.push({
      id: `${id}-dice`, kind: "button",
      x: fx + fw - diceW, y: fy + 26, w: diceW, h: fieldH,
      label: "🎲", action: diceAction, style: "wood",
    });
  };
  if (compact) {
    // paisagem/celular deitado: duas colunas, tudo tocável >= 48
    const panelH = 252;
    const top = Math.max(safe.top + 8, (h - panelH) / 2);
    const colW = (bw - 48) / 2;
    nodes.push({ id: "create-panel", kind: "panel", x, y: top, w: bw, h: panelH, label: "" });
    nodes.push({
      id: "create-title", kind: "label",
      x: x + 16, y: top + 8, w: bw - 90, h: 38, label: "Criar reino",
      style: { name: "title", fontSize: 26, align: "left" },
    });
    nodes.push({
      id: "create-close", kind: "button",
      x: x + bw - 64, y: top + 8, w: 52, h: 52,
      label: "✕", action: "screen:home", style: "danger",
    });
    field("field-kingdom", "👑 Nome do reino", draft.kingdom,
      x + 16, top + 68, colW, "random_name:kingdom");
    field("field-king", "🤴 Nome do rei/rainha", draft.king,
      x + 32 + colW, top + 68, colW, "random_name:king");
    field("field-seed", "🌍 Seed do mundo", draft.seed,
      x + 16, top + 160, colW, "random_seed");
    nodes.push({
      id: "create-confirm", kind: "button",
      x: x + 32 + colW, y: top + 186, w: colW, h: 56,
      label: "👑 Fundar reino", action: "create_confirm", style: "primary",
    });
    return nodes;
  }
  const panelH = 472;
  const top = clamp(safe.top + h * 0.06, safe.top + 10,
    Math.max(safe.top + 10, h - safe.bottom - panelH - 10));
  nodes.push({ id: "create-panel", kind: "panel", x, y: top, w: bw, h: panelH, label: "" });
  nodes.push({
    id: "create-title", kind: "label",
    x: x + 16, y: top + 12, w: bw - 90, h: 42, label: "Criar reino",
    style: { name: "title", fontSize: 30, align: "left" },
  });
  nodes.push({
    id: "create-close", kind: "button",
    x: x + bw - 64, y: top + 10, w: 52, h: 52,
    label: "✕", action: "screen:home", style: "danger",
  });
  const fw = bw - 32;
  field("field-kingdom", "👑 Nome do reino", draft.kingdom,
    x + 16, top + 70, fw, "random_name:kingdom");
  field("field-king", "🤴 Nome do rei/rainha", draft.king,
    x + 16, top + 162, fw, "random_name:king");
  field("field-seed", "🌍 Seed do mundo", draft.seed,
    x + 16, top + 254, fw, "random_seed");
  nodes.push({
    id: "create-hint", kind: "label",
    x: x + 16, y: top + 344, w: fw, h: 26,
    label: "Mesma seed, mesmo mundo · toque p/ digitar · 🎲 sorteia",
    style: { name: "small muted", fontSize: 13 },
  });
  nodes.push({
    id: "create-confirm", kind: "button",
    x: x + 16, y: top + 382, w: fw, h: 62,
    label: "👑 Fundar reino", action: "create_confirm", style: "primary",
  });
  return nodes;
}

// -------------------------------------------------- UI de emergência
// Se op4 falhar (Rust ainda subindo, tela desconhecida), nunca tela
// preta: home jogável e HUD mínimo locais, mesmos contratos de ação.

export function emergencyHomeNodes(
  vp: ViewportInfo, hasSave: boolean,
): UiNode[] {
  return homeNodes(vp, {
    hasSave, kingdom: "", detail: "",
    objective: hasSave
      ? "Continue o reino salvo."
      : "Funde seu primeiro reino.",
  });
}

export function emergencyHudNodes(
  vp: ViewportInfo, speed: number, tool: string,
): UiNode[] {
  const safe = vp.safe;
  const nodes: UiNode[] = [
    {
      id: "hud-title", kind: "label",
      x: safe.left + 10, y: safe.top + 8, w: 150, h: 40,
      label: "Maloria", style: "pill",
    },
    {
      id: "hud-save", kind: "button",
      x: vp.w - safe.right - 118, y: safe.top + 8, w: 52, h: 48,
      label: "Salvar", action: "save", style: "dock",
    },
    {
      id: "hud-home", kind: "button",
      x: vp.w - safe.right - 60, y: safe.top + 8, w: 52, h: 48,
      label: "⌂", action: "screen:home", style: "dock",
    },
  ];
  const speeds = [0, 1, 2, 4, 12, 30];
  const bw = 52;
  const total = speeds.length * (bw + 6) - 6;
  let x = (vp.w - total) / 2;
  const y = vp.h - safe.bottom - 64;
  for (const s of speeds) {
    nodes.push({
      id: `speed-${s}`, kind: "button",
      x, y, w: bw, h: 52,
      label: s === 0 ? "⏸" : `×${s}`,
      action: `speed:${s}`,
      style: speed === s ? "active" : "dock",
    });
    x += bw + 6;
  }
  const tools: [string, string][] = [
    ["select", "Selecionar"], ["build:casa", "Casa"],
    ["road", "Estrada"], ["field", "Campo"],
    ["fence", "Cerca"], ["demolish", "Demolir"],
  ];
  const tw = Math.min(96, (vp.w - safe.left - safe.right - 20) / tools.length - 6);
  let tx = (vp.w - (tools.length * (tw + 6) - 6)) / 2;
  const ty = y - 60;
  for (const [id, label] of tools) {
    nodes.push({
      id: `tool-${id}`, kind: "button",
      x: tx, y: ty, w: tw, h: 52,
      label, action: `tool:${id}`,
      style: tool === id ? "active" : "wood",
    });
    tx += tw + 6;
  }
  return nodes;
}
