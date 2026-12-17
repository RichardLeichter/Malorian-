// UI Pixi da reescrita do Maloria: sistema visual limpo e
// confortável de jogo moderno — painéis escuros translúcidos
// arredondados, acento dourado/verde, tipografia clara do sistema,
// ícones + rótulos curtos. Sem madeira, sem vidro fosco e sem
// fonte pixelada.
//
// Contrato dos nós (bridge/Rust -> cliente):
//   { id, kind: "panel"|"button"|"label"|"bar", x, y, w, h,
//     label, action, args, enabled, style }
// Coordenadas em px CSS da viewport. style pode ser string
// ("primary" | "active" | "danger" | "tab" | "slot" | "field" |
// "title" | "small" | "muted" | "tooltip" | ...) ou objeto
// { bg, color, fontSize, align, alpha, value, max }.
// Barra lê value/max de args, style ou do próprio nó, ou "12/30"
// do label. O cliente garante por cima do layout do Rust:
//   - botão desenhado >= 48px quando a tela permite (cresce a
//     partir do centro) e alvo de toque >= 48px sempre;
//   - X de fechar fixo e sempre tocável em qualquer menu, fora da
//     área que rola, mesmo se o Rust esquecer de mandar;
//   - texto nunca cortado: fonte encolhe e quebra até caber;
//   - safe-area respeitada (notch/barra de gestos);
//   - state.nextStep vira objetivo curto e completo.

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

const INK = 0x1a1a1a;
const WHITE = 0xffffff;
const MC_YELLOW = 0xf2c14e;
const MC_GREEN = 0x7ed37e;
const MC_GRAY_TEXT = 0xb8c0b4;
const MC_DARK_TEXT = 0xf4f1e6;
const INV_BG = 0x1c2a20;
const INV_SLOT = 0x2a3a2e;
const PANEL_DARK = 0x142118;
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MIN_TOUCH = 48;

/** Ciclo dia/noite: 10 minutos reais em 1x (600s). */
export const DAY_LENGTH_SECONDS = 600;
export const DAY_START_HOUR = 7;
/** Fração do dia (0 = amanhecer 07:00) -> hora do relógio. */
export function hourForDayPhase(phase: number): number {
  return (DAY_START_HOUR + ((phase % 1) + 1) % 1 * 24) % 24;
}
export function dayPhaseForHour(hour: number): number {
  return (((hour - DAY_START_HOUR) % 24) + 24) % 24 / 24;
}
export function clockLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  const phase = h < 5 ? "madrugada" : h < 7.5 ? "amanhecer"
    : h < 11.5 ? "manhã" : h < 14 ? "meio-dia" : h < 17.5 ? "tarde"
      : h < 19.5 ? "entardecer" : "noite";
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")} · ${phase}`;
}
/** Segundos reais de um dia inteiro nesta velocidade. */
export function secondsPerDay(speed: number): number {
  return speed > 0 ? DAY_LENGTH_SECONDS / speed : Infinity;
}
/**
 * Grade/ghost de construção só aparece durante a interação:
 * arrastando (stroke), com prévia pendente de confirmação, tocando
 * no mapa, ou com mouse pairando há pouco. Fora disso é bug visual
 * (quadrados vermelhos vazando no mapa, print 2026-12-17).
 */
export function ghostVisible(opts: {
  screen: string; tool: string; stroke: boolean; pending: boolean;
  pointerActive: boolean; pointerType: string; msSinceMove: number;
}): boolean {
  if (opts.screen !== "game") return false;
  if (opts.pending || opts.stroke) return true;
  const buildTool = opts.tool !== "select";
  if (!buildTool) return false;
  if (opts.pointerActive) return true;
  return opts.pointerType === "mouse" && opts.msSinceMove < 2500;
}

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

// ------------------------------------------------ sistema visual
// Painel escuro translúcido arredondado, borda fina dourada/verde,
// sombra suave. Botões confortáveis com estados claros.

type McState = "normal" | "primary" | "active" | "danger" | "disabled";
const GOLD = 0xe8b84a;
const GREEN = 0x4e9a51;

function shade(color: number, f: number): number {
  const r = clamp(Math.round(((color >> 16) & 0xff) * f), 0, 255);
  const g = clamp(Math.round(((color >> 8) & 0xff) * f), 0, 255);
  const b = clamp(Math.round((color & 0xff) * f), 0, 255);
  return (r << 16) | (g << 8) | b;
}

function panelShape(g: Graphics, w: number, h: number, fill: number,
  alpha: number, border: number, borderAlpha = 0.55, radius = 14): void {
  const r = Math.min(radius, w / 2, h / 2);
  g.roundRect(0, 3, w, h, r).fill({ color: 0x000000, alpha: 0.28 });
  g.roundRect(0, 0, w, h, r).fill({ color: fill, alpha });
  g.roundRect(0.75, 0.75, Math.max(2, w - 1.5), Math.max(2, h - 1.5), r)
    .stroke({ width: 1.5, color: border, alpha: borderAlpha });
  g.roundRect(2, 2, Math.max(2, w - 4), Math.max(6, h * 0.42), r)
    .fill({ color: 0xffffff, alpha: 0.06 });
  g.roundRect(3, Math.max(3, h - 7), Math.max(2, w - 6), 4, 2)
    .fill({ color: 0x000000, alpha: 0.18 });
}

function drawDarkPanel(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, PANEL_DARK, 0.88, GOLD, 0.38);
}

function drawInventoryPanel(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, INV_BG, 0.96, GOLD, 0.55, 18);
}

function drawSlot(g: Graphics, w: number, h: number,
  opts: { selected?: boolean; hover?: boolean; dark?: boolean; info?: boolean } = {}): void {
  g.clear();
  panelShape(g, w, h,
    opts.info ? 0x16241a : opts.selected ? 0x2f5d3a : opts.dark ? 0x1a2a1f : INV_SLOT,
    opts.info ? 0.82 : 0.96, opts.selected ? GOLD : 0xffffff,
    opts.selected ? 0.95 : opts.info ? 0.1 : 0.16, 14);
  if (opts.selected) {
    g.roundRect(5, 5, Math.max(2, w - 10), 3, 2)
      .fill({ color: GOLD, alpha: 0.9 });
  }
  if (opts.hover) {
    g.roundRect(2, 2, Math.max(2, w - 4), Math.max(2, h - 4), 10)
      .fill({ color: 0xffffff, alpha: 0.08 });
  }
}

function drawMinecraftButton(g: Graphics, w: number, h: number, state: McState,
  opts: { hover?: boolean; pressed?: boolean } = {}): void {
  g.clear();
  const fill = state === "disabled" ? 0x2c332d
    : state === "danger" ? (opts.hover ? 0xa84a3c : 0x8f3a30)
      : state === "primary" || state === "active"
        ? (opts.hover ? 0x5cab60 : GREEN)
        : opts.hover ? 0x3a4f3e : 0x2e4234;
  panelShape(g, w, h, shade(fill, opts.pressed ? 0.86 : 1),
    state === "disabled" ? 0.72 : 0.96,
    state === "primary" || state === "active" ? GOLD : 0xffffff,
    state === "primary" || state === "active" ? 0.75 : 0.18, 12);
}

function drawTooltip(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, 0x101a12, 0.94, GOLD, 0.35, 12);
}

function drawTextField(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, 0x0f1a12, 0.96, GOLD, 0.45, 12);
}

// ------------------------------------------------------------- item
interface UiItem {
  root: Container;
  bg: Graphics;
  text: Text;
  sig: string;
  node: UiNode;
  hit: Rectangle; // área tocável (>=48) em coords de tela
  hover: boolean;
  pressed: boolean;
  lastIndex: number;
}

function makeText(): Text {
  const t = new Text({
    text: "",
    resolution: 2,
    style: {
      fontFamily: FONT,
      fontSize: 15,
      fontWeight: "700",
      fill: WHITE,
      align: "center",
      wordWrap: true,
      breakWords: false,
      dropShadow: {
        color: 0x000000, alpha: 0.55, blur: 2, distance: 1,
        angle: Math.PI / 4,
      },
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
  while (size > 9.5 && (t.width > maxW + 1 || t.height > maxH + 1)) {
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
      hover: false, pressed: false, lastIndex: 0,
    };
    this.items.set(id, item);
    const redraw = () => {
      item!.sig = "";
      this.layout(item!, item!.node, item!.lastIndex);
    };
    root.on("pointerover", () => {
      if (!item!.hover) { item!.hover = true; redraw(); }
    });
    root.on("pointerout", () => {
      if (item!.hover || item!.pressed) {
        item!.hover = false; item!.pressed = false; redraw();
      }
    });
    root.on("pointerdown", () => {
      if (item!.node.kind === "button" && item!.node.enabled !== false) {
        item!.pressed = true; redraw();
      }
    });
    const release = () => {
      if (item!.pressed) { item!.pressed = false; redraw(); }
    };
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

    item.lastIndex = index;
    const sig = JSON.stringify([
      node.kind, node.label ?? "", name, obj, enabled,
      item.hover, item.pressed,
      Math.round(x), Math.round(y), Math.round(w), Math.round(h),
      node.value ?? null, node.max ?? null,
    ]);
    item.root.position.set(x, y);
    item.root.visible = true;
    item.root.zIndex = layerOf(node, index);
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

    if (node.kind === "panel") {
      const id = String(node.id);
      if (id === "modal-backdrop") {
        item.bg.clear();
        item.bg.rect(0, 0, w, h).fill({ color: 0x000000, alpha: 0.55 });
        item.text.visible = false;
        return;
      }
      // Inventário (menu/home/criação/seleção/confirmação): cinza
      // claro. HUD/hotbar/velocidades/banner: escuro translúcido.
      const inventory = id === "menu" || id === "home-card"
        || id === "create-panel" || id === "selection"
        || id === "selection-confirm" || name.includes("inventory");
      if (inventory) drawInventoryPanel(item.bg, w, h);
      else drawDarkPanel(item.bg, w, h);
      item.text.visible = label.length > 0;
      if (label) {
        item.text.anchor.set(0.5);
        item.text.style.align = "center";
        item.text.style.fill = parseColor(obj.color,
          inventory ? MC_DARK_TEXT : WHITE);
        item.text.style.fontFamily = FONT;
        item.text.style.fontWeight = "700";
        item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
        item.text.style.dropShadow = inventory ? false : {
          color: 0x202020, alpha: 0.9, blur: 0, distance: 2,
          angle: Math.PI / 4,
        };
        item.text.style.letterSpacing = 0;
        fitText(item.text, label, w - 20, 40, num(obj.fontSize, 16));
        item.text.position.set(w / 2, 24);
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
        item.bg.clear();
        item.bg.roundRect(0, 0, w, 2, 1).fill({ color: GOLD, alpha: 0.45 });
        item.text.visible = false;
        return;
      }
      // progresso limpo: trilho escuro e preenchimento verde/dourado
      const frac = Number.isFinite(value) && Number.isFinite(max) && max > 0
        ? clamp(value / max, 0, 1) : 0;
      const g = item.bg;
      g.clear();
      g.roundRect(0, 0, w, h, h/2).fill({ color: 0x000000, alpha: 0.55 });
      g.roundRect(1, 1, Math.max(2, w - 2), Math.max(2, h - 2), h/2)
        .fill({ color: 0x223528 });
      if (frac > 0) {
        const color = !enabled ? 0x666666
          : frac < 0.22 ? 0xe07a5f : 0x7ed37e;
        const fw = Math.max(3, (w - 2) * frac);
        g.rect(1, 1, fw, Math.max(2, h - 2))
          .fill({ color: parseColor(obj.bg, color) });
        g.rect(1, 1, fw, 2)
          .fill({ color: WHITE, alpha: 0.35 });
      }
      item.text.visible = label.length > 0;
      if (label) {
        item.text.style.fill = parseColor(obj.color, MC_GREEN);
        item.text.style.fontFamily = FONT;
        item.text.style.fontWeight = "700";
        item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
        item.text.style.dropShadow = {
          color: 0x202020, alpha: 0.9, blur: 0, distance: 2,
          angle: Math.PI / 4,
        };
        item.text.style.letterSpacing = 0;
        fitText(item.text, label, w, h, num(obj.fontSize, 12));
        item.text.position.set(w / 2, h / 2);
      }
      return;
    }

    if (node.kind === "label") {
      const id = String(node.id);
      const isFieldAnchor = id.startsWith("field-")
        && !id.endsWith("-dice");
      const tooltip = name.includes("tooltip") || id === "menu-footer";
      const onInventory = id === "menu-title" || id === "page-info"
        || id.startsWith("selection-") || id.startsWith("caption-")
        || id === "create-title" || id === "create-hint"
        || id.startsWith("home-card") || id === "home-objective";
      const hasBg = isFieldAnchor || tooltip
        || name.includes("pill") || name.includes("chip")
        || obj.bg !== undefined;
      if (isFieldAnchor) drawTextField(item.bg, w, h);
      else if (tooltip) drawTooltip(item.bg, w, h);
      else if (hasBg) drawDarkPanel(item.bg, w, h);
      else item.bg.clear();
      item.text.visible = label.length > 0 && !isFieldAnchor;
      if (label && !isFieldAnchor) {
        const title = name.includes("title");
        item.text.style.fill = parseColor(
          obj.color,
          !enabled ? MC_GRAY_TEXT
            : id === "title" ? MC_YELLOW
              : tooltip ? 0xf4f1e6
                : onInventory ? MC_DARK_TEXT
                  : title ? WHITE
                    : name.includes("muted") ? MC_GRAY_TEXT : WHITE,
        );
        item.text.style.fontFamily = FONT;
        item.text.style.fontWeight = "700";
        const leftIds = ["hud-title", "hud-resources", "menu-title",
          "menu-footer", "selection-title", "selection-desc",
          "selection-detail", "home-card-title", "home-card-detail",
          "home-objective"];
        const align = obj.align
          ?? (leftIds.includes(id) || id.startsWith("caption-")
            ? "left" : "center");
        item.text.style.align = (align === "left" ? "left"
          : align === "right" ? "right" : "center") as "center";
        item.text.anchor.set(
          align === "left" ? 0 : align === "right" ? 1 : 0.5, 0.5,
        );
        const idBase = id === "hud-title" ? 14
          : id === "hud-resources" ? 13
            : id === "menu-title" ? 18
              : id === "selection-title" ? 16
                : id === "menu-footer" ? 12.5
                  : id === "page-info" ? 14
                    : null;
        const base = num(obj.fontSize,
          idBase ?? (title ? 28 : name.includes("small") ? 12.5 : 14));
        fitText(item.text, label, hasBg ? w - 14 : w - 4, h, base);
        item.text.position.set(
          align === "left" ? (hasBg ? 10 : 2)
            : align === "right" ? w - (hasBg ? 10 : 2) : w / 2,
          h / 2,
        );
        if (id === "title") {
          item.text.style.stroke = { color: 0x4a3208, width: 3, alpha: 0.75 };
          item.text.style.dropShadow = {
            color: 0x000000, alpha: 0.65, blur: 4, distance: 3,
            angle: Math.PI / 4,
          };
          item.text.style.letterSpacing = 4;
        } else if (onInventory && !tooltip) {
          item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
          item.text.style.dropShadow = false;
          item.text.style.letterSpacing = 0;
        } else {
          item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
          item.text.style.dropShadow = {
            color: 0x202020, alpha: 0.9, blur: 0, distance: 2,
            angle: Math.PI / 4,
          };
          item.text.style.letterSpacing = 0;
        }
      }
      return;
    }

    // Botão: cinza chanfrado; linha de menu = slot de inventário;
    // aba = slot da hotbar (selecionado com moldura branca);
    // próximo passo = advancement escuro com quadrado verde.
    const id = String(node.id);
    const active = name.includes("active") || name.includes("selected");
    const primary = name.includes("primary") || name.includes("play");
    const danger = name.includes("danger") || name.includes("red");
    const isRow = id.startsWith("row-") || name.includes("slot");
    const isTab = id.startsWith("tab-") || id.startsWith("tool-");
    const isNext = id === "next-step";
    const state: McState = !enabled ? "disabled"
      : danger ? "danger"
        : active ? "active"
          : primary ? "primary" : "normal";
    if (isRow) {
      drawSlot(item.bg, w, h, {
        hover: enabled && item.hover,
        selected: active || primary,
        info: name.includes("info"),
      });
    } else if (isTab) {
      drawSlot(item.bg, w, h, {
        dark: true, selected: active,
        hover: enabled && item.hover && !active,
      });
    } else if (isNext) {
      drawDarkPanel(item.bg, w, h);
      const sq = Math.min(34, h - 12);
      item.bg.roundRect(8, (h - sq) / 2, sq, sq, 10)
        .fill({ color: GREEN, alpha: 0.95 });
      item.bg.circle(8 + sq / 2, h / 2, 5).fill({ color: 0xffffff, alpha: 0.95 });
    } else {
      drawMinecraftButton(item.bg, w, h, state, {
        hover: item.hover, pressed: item.pressed,
      });
    }
    item.text.visible = label.length > 0;
    if (label) {
      const leftAlign = isRow || isNext;
      item.text.anchor.set(leftAlign ? 0 : 0.5, 0.5);
      item.text.style.align = leftAlign ? "left" : "center";
      item.text.style.fill = parseColor(obj.color,
        isRow
          ? (name.includes("info") ? 0xcfe3c8
            : enabled ? MC_DARK_TEXT : 0x8a958a)
          : !enabled ? MC_GRAY_TEXT
            : primary || active ? WHITE : 0xe8e8e8);
      item.text.style.fontFamily = FONT;
      item.text.style.fontWeight = "700";
      item.text.style.letterSpacing = 0;
      item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
      item.text.style.dropShadow = isRow ? false : {
        color: 0x202020, alpha: 0.9, blur: 0, distance: 2,
        angle: Math.PI / 4,
      };
      const reserve = isNext ? 52 : isRow ? 18 : w < 90 ? 4 : 14;
      fitText(item.text, label, w - reserve, h,
        num(obj.fontSize, isTab ? 12 : isRow ? 13.5 : h >= 56 ? 16 : 14));
      item.text.position.set(
        isNext ? 50 : isRow ? 12 : w / 2 + (item.pressed ? 1 : 0),
        h / 2 + (item.pressed ? 1 : 0),
      );
    }
  }

  private layoutNextStep(nextStep: unknown): void {
    const text = nextStepText(nextStep);
    const show = text.length > 0 && GAME_SCREENS.has(this.screen);
    this.nextStepBox.visible = show;
    if (!show) { this.nextStepSig = ""; return; }
    const vp = this.viewport;
    // objetivo curto e completo, canto superior esquerdo
    // abaixo da HUD compacta — não cobre o mapa
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 16, 340);
    const y = vp.safe.top + (vp.w < 600 ? 58 : 54);
    const sig = [text, Math.round(w), Math.round(vp.w), Math.round(y),
      vp.safe.left].join("|");
    if (sig === this.nextStepSig) return;
    this.nextStepSig = sig;
    this.nextStepText.anchor.set(0, 0.5);
    this.nextStepText.style.align = "left";
    this.nextStepText.style.fill = WHITE;
    this.nextStepText.style.stroke = { color: INK, width: 0, alpha: 0 };
    this.nextStepText.style.dropShadow = {
      color: 0x202020, alpha: 0.9, blur: 0, distance: 2,
      angle: Math.PI / 4,
    };
    fitText(this.nextStepText, text, w - 52, 44, 12.5);
    const h = clamp(this.nextStepText.height + 12, 36, 52);
    drawDarkPanel(this.nextStepBg, w, h);
    const sq = Math.min(28, h - 12);
    this.nextStepBg.roundRect(8, (h - sq) / 2, sq, sq, 9)
      .fill({ color: GREEN, alpha: 0.95 });
    this.nextStepBg.circle(8 + sq / 2, h / 2, 4).fill({ color: 0xffffff });
    this.nextStepText.position.set(44, h / 2);
    this.nextStepBox.position.set(vp.safe.left + 8, y);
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
   * Topo da zona inferior reservada (hotbar/abas/velocidade/ferramentas,
   * seleção e qualquer confirmação visível na metade de baixo).
   * null = nada detectado; o toast usa a reserva padrão da hotbar.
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
    // toast humano, curto e legível
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 24, 320);
    this.toastText.anchor.set(0, 0.5);
    this.toastText.style.align = "left";
    this.toastText.style.fill = WHITE;
    this.toastText.style.fontWeight = "700";
    this.toastText.style.stroke = { color: INK, width: 0, alpha: 0 };
    this.toastText.style.dropShadow = {
      color: 0x202020, alpha: 0.9, blur: 0, distance: 2,
      angle: Math.PI / 4,
    };
    fitText(this.toastText, msg, w - 48, 52, 12.5);
    const h = clamp(this.toastText.height + 14, 38, 64);
    drawDarkPanel(this.toastBg, w, h);
    const sq = Math.min(26, h - 12);
    this.toastBg.roundRect(8, (h - sq) / 2, sq, sq, 9)
      .fill({ color: GOLD, alpha: 0.95 });
    this.toastBg.circle(8 + sq / 2, h / 2, 4).fill({ color: 0x243020 });
    this.toastText.position.set(42, h / 2);
    // acima da hotbar/confirmação, alinhado à direita como no jogo
    const y = reservedTop !== null
      ? reservedTop - h - 8
      : vp.h - vp.safe.bottom - h - 92;
    this.toastBox.position.set(
      vp.w - vp.safe.right - w - 8,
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
    // reposiciona/redesenha no resize ou quando a hotbar/confirmação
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
// menu de botões confortáveis. Tela grande: painel do nome no topo e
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
    // painel escuro atrás do nome, no topo da tela grande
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
      style: { name: "bold", fontSize: 17, align: "left", color: "#f4f1e6" },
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
      style: { name: "small", fontSize: 13, align: "left", color: "#f4f1e6" },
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
      label: "👑  Criar novo reino", action: "screen:create", style: "mc",
    });
    y += btnH + gap;
    nodes.push({
      id: "load", kind: "button", x, y, w: bw, h: btnH,
      label: "💾  Carregar save", action: "load", style: "mc",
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
// Painel escuro arredondado Pixi; os campos field-* são âncoras p/ os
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
      style: { name: "small bold", fontSize: 13, align: "left", color: "#f4f1e6" },
    });
    nodes.push({
      id, kind: "label",
      x: fx, y: fy + 26, w: fw - diceW - 8, h: fieldH,
      label: "", style: "field",
    });
    nodes.push({
      id: `${id}-dice`, kind: "button",
      x: fx + fw - diceW, y: fy + 26, w: diceW, h: fieldH,
      label: "🎲", action: diceAction, style: "mc",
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
      label: "Salvar", action: "save", style: "mc",
    },
    {
      id: "hud-home", kind: "button",
      x: vp.w - safe.right - 60, y: safe.top + 8, w: 52, h: 48,
      label: "⌂", action: "screen:home", style: "mc",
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
      style: tool === id ? "active" : "mc",
    });
    tx += tw + 6;
  }
  return nodes;
}
