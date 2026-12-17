// UI Pixi da reescrita do Maloria: desenha os nós que o Rust manda
// (op4) como vidro fosco — painel translúcido + brilho diagonal +
// borda clara, sem backdrop-filter (custo zero de GPU extra).
//
// Contrato dos nós (bridge/Rust -> cliente):
//   { id, kind: "panel"|"button"|"label"|"bar", x, y, w, h,
//     label, action, args, enabled, style }
// Coordenadas em px CSS da viewport. style pode ser string
// ("primary" | "gold" | "wood" | "danger" | "dock" | "active" |
// "title" | "small" | "muted" | "glass" | ...) ou objeto
// { bg, color, fontSize, align, alpha, radius, value, max }.
// Barra lê value/max de args, style ou do próprio nó, ou "12/30"
// do label. O cliente garante por cima do layout do Rust:
//   - alvo de toque >= 48px em todo botão (área tocável cresce
//     mesmo se o desenho vier menor);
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

// ------------------------------------------------------------ vidro
/**
 * Vidro fosco desenhado: fundo translúcido escuro-quente, brilho
 * diagonal claro, linha de luz no topo e borda dourada fina.
 * Sem backdrop-filter: o "fosco" vem do alpha + brilho.
 */
function drawGlass(
  g: Graphics, w: number, h: number,
  opts: { fill: number; alpha: number; radius: number; border: number; borderAlpha: number },
): void {
  g.clear();
  const r = Math.min(opts.radius, w / 2, h / 2);
  // sombra suave deslocada
  g.roundRect(0, 3, w, h, r).fill({ color: 0x140e08, alpha: 0.35 });
  g.roundRect(0, 0, w, h, r).fill({ color: opts.fill, alpha: opts.alpha });
  // brilho diagonal (clipe aproximado por polígono interno)
  const inset = 2;
  g.poly([
    inset + r * 0.4, inset,
    w * 0.62, inset,
    w * 0.34, h - inset,
    inset, h - inset,
    inset, inset + r * 0.4,
  ]).fill({ color: 0xffffff, alpha: 0.10 });
  g.poly([
    w * 0.66, inset, w - inset - r * 0.4, inset,
    w - inset, inset + r * 0.4, w * 0.46, h - inset, w * 0.38, h - inset,
  ]).fill({ color: 0xffffff, alpha: 0.05 });
  // luz no topo
  g.roundRect(inset + r * 0.5, inset, w - inset * 2 - r, 2, 1)
    .fill({ color: 0xffffff, alpha: 0.28 });
  g.roundRect(0, 0, w, h, r)
    .stroke({ width: 1.4, color: opts.border, alpha: opts.borderAlpha });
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
  // mede de verdade: encolhe em passos até caber (mín. legível 11)
  while (size > 11 && (t.width > maxW + 1 || t.height > maxH + 1)) {
    size -= size > 18 ? 2 : 1;
    t.style.fontSize = size;
  }
  if (t.height > maxH + 2 && label.length > 4) {
    // último recurso: corta com reticências (nunca vaza do botão)
    let s = label;
    while (s.length > 4 && t.height > maxH + 2) {
      s = s.slice(0, Math.max(4, Math.floor(s.length * 0.85)));
      t.text = `${s.trimEnd()}…`;
    }
  }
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
    // botão desenha com pelo menos 44 e toca com pelo menos 48.
    let { x, y, w, h } = node;
    if (isButton) {
      w = Math.max(w, 44);
      h = Math.max(h, 44);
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
    item.root.zIndex = node.kind === "panel" ? 10 + index : 100 + index;
    item.root.alpha = enabled ? 1 : 0.45;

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
    const radius = num(obj.radius, isButton ? 14 : 18);

    if (node.kind === "panel") {
      drawGlass(item.bg, w, h, {
        fill: parseColor(obj.bg, 0x2a1f16),
        alpha: num(obj.alpha, 0.78),
        radius,
        border: GOLD, borderAlpha: 0.45,
      });
      item.text.visible = label.length > 0;
      if (label) {
        item.text.style.fill = parseColor(obj.color, 0xf3d9a0);
        item.text.style.fontFamily = "Cinzel, Georgia, serif";
        item.text.style.fontWeight = "700";
        fitText(item.text, label, w, 44, num(obj.fontSize, 19));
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
      const frac = Number.isFinite(value) && Number.isFinite(max) && max > 0
        ? clamp(value / max, 0, 1) : 0;
      const g = item.bg;
      g.clear();
      g.roundRect(0, 0, w, h, Math.min(10, h / 2))
        .fill({ color: 0x1c140e, alpha: 0.72 });
      if (frac > 0) {
        const color = frac < 0.22 ? 0xe05a3c : frac < 0.5 ? 0xe8b84a : 0x8cc868;
        g.roundRect(2, 2, Math.max(6, (w - 4) * frac), h - 4, Math.min(8, h / 2))
          .fill({ color: parseColor(obj.bg, color), alpha: 0.92 });
        g.roundRect(2, 2, Math.max(6, (w - 4) * frac), (h - 4) / 2, 6)
          .fill({ color: 0xffffff, alpha: 0.18 });
      }
      g.roundRect(0, 0, w, h, Math.min(10, h / 2))
        .stroke({ width: 1.2, color: 0xffffff, alpha: 0.3 });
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
      const hasBg = name.includes("pill") || name.includes("chip")
        || name.includes("hud") || obj.bg !== undefined;
      if (hasBg) {
        drawGlass(item.bg, w, h, {
          fill: parseColor(obj.bg, 0x241a12),
          alpha: num(obj.alpha, 0.62),
          radius: Math.min(radius, h / 2),
          border: 0xffffff, borderAlpha: 0.22,
        });
      } else {
        item.bg.clear();
      }
      item.text.visible = label.length > 0;
      if (label) {
        const title = name.includes("title");
        item.text.style.fill = parseColor(
          obj.color, title ? 0xf3d9a0 : name.includes("muted") ? 0xd8c9ae : CREAM,
        );
        item.text.style.fontFamily = title
          ? "Cinzel, Georgia, serif"
          : "Nunito, system-ui, sans-serif";
        item.text.style.fontWeight = title || name.includes("bold") ? "800" : "700";
        item.text.style.align = (obj.align === "left" ? "left"
          : obj.align === "right" ? "right" : "center") as "center";
        item.text.anchor.set(
          obj.align === "left" ? 0 : obj.align === "right" ? 1 : 0.5, 0.5,
        );
        const base = num(obj.fontSize, title ? 30 : name.includes("small") ? 13 : 15);
        fitText(item.text, label, w, h, base);
        item.text.position.set(
          obj.align === "left" ? 8 : obj.align === "right" ? w - 8 : w / 2,
          h / 2,
        );
        if (!hasBg) {
          item.text.style.stroke = { color: INK, width: 3, alpha: 0.55 };
        } else {
          item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
        }
      }
      return;
    }

    // Botão (e qualquer kind desconhecido com ação vira botão).
    const active = name.includes("active") || name.includes("selected");
    const primary = name.includes("primary") || name.includes("gold")
      || name.includes("play");
    const danger = name.includes("danger") || name.includes("red");
    const wood = name.includes("wood") || name.includes("tab");
    const fill = parseColor(obj.bg,
      danger ? 0x7a3226
        : primary ? 0x8a6420
          : wood ? 0x6e5233
            : active ? 0x4e6a38
              : 0x2e3a34);
    drawGlass(item.bg, w, h, {
      fill,
      alpha: num(obj.alpha, primary || active ? 0.92 : 0.82),
      radius,
      border: active || primary ? GOLD : 0xffffff,
      borderAlpha: active || primary ? 0.9 : 0.32,
    });
    if (active) {
      item.bg.roundRect(3, 3, w - 6, h - 6, Math.max(6, radius - 3))
        .stroke({ width: 2, color: GOLD, alpha: 0.55 });
    }
    item.text.visible = label.length > 0;
    if (label) {
      item.text.anchor.set(0.5);
      item.text.style.align = "center";
      item.text.style.fill = parseColor(obj.color, primary ? 0xfff2cf : CREAM);
      item.text.style.fontFamily = "Nunito, system-ui, sans-serif";
      item.text.style.fontWeight = "800";
      item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
      fitText(item.text, label, w, h, num(obj.fontSize, h >= 56 ? 17 : 15));
      item.text.position.set(w / 2, h / 2);
    }
  }

  private layoutNextStep(nextStep: unknown): void {
    const text = nextStepText(nextStep);
    const show = text.length > 0 && !HOME_SCREENS.has(this.screen);
    this.nextStepBox.visible = show;
    if (!show) return;
    const vp = this.viewport;
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 20, 560);
    const sig = `${text}|${Math.round(w)}|${vp.safe.top}`;
    if (sig === this.nextStepSig) return;
    this.nextStepSig = sig;
    const label = `Próximo passo: ${text}`;
    this.nextStepText.style.fill = 0xfff2cf;
    this.nextStepText.style.stroke = { color: INK, width: 0, alpha: 0 };
    fitText(this.nextStepText, label, w, 56, 14.5);
    const h = clamp(this.nextStepText.height + 16, 40, 64);
    drawGlass(this.nextStepBg, w, h, {
      fill: 0x3a2c14, alpha: 0.82, radius: h / 2,
      border: GOLD, borderAlpha: 0.65,
    });
    // marcador dourado à esquerda
    this.nextStepBg.circle(18, h / 2, 5).fill({ color: GOLD, alpha: 0.95 });
    this.nextStepText.position.set(w / 2 + 8, h / 2);
    this.nextStepBox.position.set(
      vp.safe.left + (vp.w - vp.safe.left - vp.safe.right - w) / 2,
      vp.safe.top + 58,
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

  private showToast(msg: string): void {
    const vp = this.viewport;
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 32, 480);
    this.toastText.style.fill = CREAM;
    this.toastText.style.fontWeight = "700";
    fitText(this.toastText, msg, w, 64, 14.5);
    const h = clamp(this.toastText.height + 18, 44, 76);
    drawGlass(this.toastBg, w, h, {
      fill: 0x241a12, alpha: 0.88, radius: 16,
      border: GOLD, borderAlpha: 0.4,
    });
    this.toastText.position.set(w / 2, h / 2);
    this.toastBox.position.set(
      vp.safe.left + (vp.w - vp.safe.left - vp.safe.right - w) / 2,
      vp.h - vp.safe.bottom - h - 92,
    );
    this.toastBox.visible = true;
    this.toastBox.alpha = 1;
    this.toastUntil = performance.now() + 3400;
  }

  private layoutToast(): void {
    // reposiciona no resize sem reiniciar o relógio
    if (this.toastBox.visible) {
      const vp = this.viewport;
      this.toastBox.position.y = Math.min(
        this.toastBox.position.y,
        vp.h - vp.safe.bottom - 140,
      );
    }
  }

  /** Chamado a cada quadro pelo renderer (fade do toast). */
  update(now: number): void {
    if (!this.toastBox.visible) return;
    const left = this.toastUntil - now;
    if (left <= 0) {
      const next = this.toastQueue.shift();
      if (next) this.showToast(next);
      else this.toastBox.visible = false;
    } else if (left < 450) {
      this.toastBox.alpha = left / 450;
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
    this.items.clear();
  }
}

// -------------------------------------------------- UI de emergência
// Se op4 falhar (Rust ainda subindo, tela desconhecida), nunca tela
// preta: home jogável e HUD mínimo locais, mesmos contratos de ação.

export function emergencyHomeNodes(
  vp: ViewportInfo, hasSave: boolean,
): UiNode[] {
  const cx = vp.w / 2;
  const bw = Math.min(vp.w - 48, 340);
  const nodes: UiNode[] = [
    {
      id: "title", kind: "label",
      x: cx - bw / 2, y: vp.safe.top + vp.h * 0.16, w: bw, h: 64,
      label: "MALORIA", style: { name: "title", fontSize: 44 },
    },
    {
      id: "subtitle", kind: "label",
      x: cx - bw / 2, y: vp.safe.top + vp.h * 0.16 + 66, w: bw, h: 30,
      label: "Governe seu reino, estação após estação",
      style: "muted",
    },
  ];
  let y = vp.safe.top + vp.h * 0.16 + 130;
  if (hasSave) {
    nodes.push({
      id: "continue", kind: "button",
      x: cx - bw / 2, y, w: bw, h: 58,
      label: "▶  Continuar reino", action: "load", style: "primary",
    });
    y += 72;
  }
  nodes.push({
    id: "new", kind: "button",
    x: cx - bw / 2, y, w: bw, h: 58,
    label: hasSave ? "Novo reino" : "▶  Jogar — fundar reino",
    action: "new_game", style: hasSave ? "wood" : "primary",
  });
  return nodes;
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
