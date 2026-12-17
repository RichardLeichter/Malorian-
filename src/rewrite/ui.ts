// UI Pixi da reescrita do Maloria: idioma visual inspirado no
// Minecraft Dungeons (sem copiar assets) — painéis quase pretos
// translúcidos com borda clara fina, botões retangulares chanfrados
// escuros com texto branco maiúsculo espaçado, laranja no
// selecionado/primário, verde para confirmar, vermelho para perigo,
// slots quadrados de inventário e hotbar de artefatos. Ícones
// vetoriais desenhados por código (emoji/símbolo que chega no
// rótulo vira ícone, nunca texto solto).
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
const MC_GREEN = 0x7ed37e;
const MC_GRAY_TEXT = 0xaeb6bd;
const MC_DARK_TEXT = 0xffffff;
const INV_BG = 0x0d0f11;
const INV_SLOT = 0x191d20;
const PANEL_DARK = 0x0b0d0f;
const BORDER_LIGHT = 0xd8dde2;
const ORANGE = 0xf07d1a;
const CONFIRM_GREEN = 0x43a832;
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
const BUILD_TOOLS = new Set([
  "field", "road", "fence", "fence-gate", "wall", "demolish",
  "found_daughter", "border_post",
]);

/** Ferramenta que realmente desenha ghost/grade de construção. */
export function isBuildToolName(tool: string): boolean {
  return tool.startsWith("build:") || BUILD_TOOLS.has(tool);
}

/**
 * Grade/ghost de construção só aparece durante a interação ativa:
 * prévia pendente de confirmação, traço sendo arrastado, ponteiro
 * pressionado no mapa com ferramenta de obra, ou mouse pairando há
 * pouco. Ferramenta desconhecida/selecionar, menu aberto, tempo
 * inválido ou ponteiro fora/sobre a UI nunca vazam grade no mapa
 * (quadrados vermelhos vazando, print 2026-12-17). Os campos
 * opcionais permitem ao renderer informar ponteiro sobre a UI sem
 * quebrar a chamada atual.
 */
export function ghostVisible(opts: {
  screen: string; tool: string; stroke: boolean; pending: boolean;
  pointerActive: boolean; pointerType: string; msSinceMove: number;
  pointerOverUi?: boolean; pointerInside?: boolean;
}): boolean {
  if (opts.screen !== "game") return false;
  // Confirmação pendente é a própria interação de construção, mesmo
  // que a ferramenta já tenha voltado para selecionar.
  if (opts.pending) return true;
  if (!isBuildToolName(opts.tool)) return false;
  if (opts.stroke) return true;
  if (opts.pointerOverUi === true || opts.pointerInside === false) {
    return false;
  }
  if (opts.pointerActive) return true;
  return opts.pointerType === "mouse"
    && Number.isFinite(opts.msSinceMove)
    && opts.msSinceMove >= 0
    && opts.msSinceMove < 2500;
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
// Dungeons: quase preto translúcido, borda clara fina, cantos
// chanfrados (corte reto, não arredondado), laranja selecionado.

type McState = "normal" | "primary" | "active" | "confirm" | "danger" | "disabled";
const GOLD = ORANGE;

function shade(color: number, f: number): number {
  const r = clamp(Math.round(((color >> 16) & 0xff) * f), 0, 255);
  const g = clamp(Math.round(((color >> 8) & 0xff) * f), 0, 255);
  const b = clamp(Math.round((color & 0xff) * f), 0, 255);
  return (r << 16) | (g << 8) | b;
}

/** Retângulo chanfrado (cantos cortados) — assinatura do Dungeons. */
function chamfer(g: Graphics, x: number, y: number, w: number, h: number,
  cut = 9): Graphics {
  const c = Math.max(2, Math.min(cut, w / 3, h / 3));
  return g.poly([
    x + c, y, x + w - c, y, x + w, y + c, x + w, y + h - c,
    x + w - c, y + h, x + c, y + h, x, y + h - c, x, y + c,
  ]);
}

function panelShape(g: Graphics, w: number, h: number, fill: number,
  alpha: number, border: number, borderAlpha = 0.55, _radius = 14,
  opts: { pressed?: boolean; accentTop?: boolean; borderWidth?: number } = {}): void {
  const dy = opts.pressed ? 1.5 : 0;
  if (!opts.pressed) {
    chamfer(g, 0, 3, w, h).fill({ color: 0x000000, alpha: 0.42 });
  }
  chamfer(g, 0, dy, w, h).fill({ color: fill, alpha });
  chamfer(g, 0.75, dy + 0.75, Math.max(2, w - 1.5), Math.max(2, h - 1.5))
    .stroke({ width: opts.borderWidth ?? 1.6, color: border, alpha: borderAlpha });
  // Luz fina na aresta superior, sombra na inferior: relevo seco.
  g.rect(10, dy + 2, Math.max(2, w - 20), 2)
    .fill({ color: 0xffffff, alpha: opts.pressed ? 0.04 : 0.14 });
  g.rect(10, dy + Math.max(4, h - 4), Math.max(2, w - 20), 2)
    .fill({ color: 0x000000, alpha: opts.pressed ? 0.35 : 0.28 });
  if (opts.accentTop && w > 44) {
    g.rect(14, dy + 2, Math.max(12, w - 28), 3)
      .fill({ color: ORANGE, alpha: 0.95 });
  }
}

function drawDarkPanel(g: Graphics, w: number, h: number,
  opts: { accentTop?: boolean; alpha?: number } = {}): void {
  g.clear();
  panelShape(g, w, h, PANEL_DARK, opts.alpha ?? 0.88, BORDER_LIGHT, 0.5, 14,
    { accentTop: opts.accentTop });
}

function drawInventoryPanel(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, INV_BG, 0.94, BORDER_LIGHT, 0.72, 18,
    { accentTop: true, borderWidth: 2 });
  // Cantoneiras laranja discretas nos painéis grandes.
  if (w > 180 && h > 120) {
    for (const [cx, cy, sx, sy] of [
      [6, 6, 1, 1], [w - 6, 6, -1, 1], [6, h - 6, 1, -1], [w - 6, h - 6, -1, -1],
    ] as const) {
      g.moveTo(cx + sx * 16, cy).lineTo(cx, cy).lineTo(cx, cy + sy * 16)
        .stroke({ width: 2.4, color: ORANGE, alpha: 0.75 });
    }
  }
}

function drawSlot(g: Graphics, w: number, h: number,
  opts: {
    selected?: boolean; hover?: boolean; pressed?: boolean;
    dark?: boolean; info?: boolean; primary?: boolean;
    danger?: boolean; disabled?: boolean;
  } = {}): void {
  g.clear();
  const hover = !!opts.hover && !opts.disabled && !opts.info;
  const pressed = !!opts.pressed && !opts.disabled && !opts.info;
  const fill = opts.danger && opts.info ? 0x2c1714
    : opts.info ? 0x111417
    : opts.disabled ? 0x14171a
      : opts.danger ? (hover ? 0x7e2d24 : 0x66231c)
        : opts.selected ? (hover ? 0x4a2c12 : 0x3d240e)
          : opts.primary ? (hover ? 0x4a2c12 : 0x38220f)
            : opts.dark ? (hover ? 0x23282c : 0x14181b)
              : hover ? 0x262c30 : INV_SLOT;
  panelShape(g, w, h, shade(fill, pressed ? 0.82 : 1),
    opts.info ? 0.82 : opts.disabled ? 0.74 : 0.94,
    opts.selected || opts.primary ? ORANGE
      : opts.danger ? 0xe07a5f : BORDER_LIGHT,
    opts.selected ? 1 : opts.primary ? 0.9
      : opts.danger ? 0.75 : opts.info ? 0.22 : hover ? 0.75 : 0.42,
    14, { pressed, borderWidth: opts.selected ? 2.6 : 1.6 });
  if (opts.selected) {
    // Selecionado: faixa laranja no topo + tique, legível sem cor só.
    g.rect(10, pressed ? 5.5 : 4, Math.max(2, w - 20), 3.5)
      .fill({ color: ORANGE, alpha: 1 });
  } else if (opts.primary && !opts.disabled) {
    g.rect(10, pressed ? 5.5 : 4, 40, 3.5)
      .fill({ color: ORANGE, alpha: 0.95 });
  }
  if (hover && !pressed) {
    chamfer(g, 2.5, 2.5, Math.max(2, w - 5), Math.max(2, h - 5), 7)
      .stroke({ width: 1.4, color: 0xffffff, alpha: 0.35 });
  }
}

function drawDungeonsButton(g: Graphics, w: number, h: number, state: McState,
  opts: { hover?: boolean; pressed?: boolean } = {}): void {
  g.clear();
  const disabled = state === "disabled";
  const hover = !!opts.hover && !disabled;
  const pressed = !!opts.pressed && !disabled;
  const fill = disabled ? 0x171a1d
    : state === "danger" ? (hover ? 0x8c352a : 0x732a21)
      : state === "confirm" ? (hover ? 0x53bd3f : CONFIRM_GREEN)
        : state === "primary" || state === "active"
          ? (hover ? 0x5a3413 : 0x472a10)
          : hover ? 0x2a3034 : 0x1b1f22;
  panelShape(g, w, h, shade(fill, pressed ? 0.82 : 1),
    disabled ? 0.72 : 0.95,
    state === "primary" || state === "active" ? ORANGE
      : state === "confirm" ? 0xbff0ae
        : state === "danger" ? 0xe07a5f : BORDER_LIGHT,
    state === "active" ? 1
      : state === "primary" ? 0.92
        : state === "confirm" ? 0.8
          : state === "danger" ? 0.78 : hover ? 0.8 : 0.5,
    12, { pressed, borderWidth: state === "active" ? 2.6 : 1.7 });
  if (state === "active") {
    g.rect(10, pressed ? 5.5 : 4, Math.max(2, w - 20), 3.5)
      .fill({ color: ORANGE, alpha: 1 });
  }
  if (hover && !pressed) {
    chamfer(g, 2.5, 2.5, Math.max(2, w - 5), Math.max(2, h - 5), 7)
      .stroke({ width: 1.4, color: 0xffffff, alpha: 0.38 });
  }
}

function drawTooltip(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, 0x0a0c0e, 0.92, BORDER_LIGHT, 0.4, 12);
}

function drawTextField(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, 0x050607, 0.96, BORDER_LIGHT, 0.65, 12);
}

// ------------------------------------------------------------ ícones
// Ícones vetoriais desenhados por código (Graphics), num espaço
// normalizado centrado em (x, y). O Rust/renderer podem continuar
// mandando emoji no rótulo: a UI troca por ícone e limpa o texto.
// Exportado p/ reuso sem quebrar a API existente.

export type UiIconName =
  | "crown" | "play" | "pause" | "close" | "check" | "save" | "load"
  | "home" | "dice" | "globe" | "person" | "people" | "target"
  | "sunrise" | "hammer" | "map" | "cards" | "menu" | "field"
  | "wall" | "demolish" | "select" | "road" | "fence" | "gate"
  | "lock" | "coin" | "food" | "wood" | "stone" | "iron" | "seed"
  | "heart" | "scroll" | "gear" | "camera" | "compass" | "download"
  | "upload" | "sword" | "shield" | "book" | "star" | "plus"
  | "arrow-left" | "arrow-right" | "info" | "warning" | "house"
  | "market" | "tree" | "fish" | "cow" | "sun" | "sparkle"
  | "sound" | "handshake" | "gift" | "dove" | "flask" | "scale"
  | "candle" | "axe" | "pick" | "anvil" | "cap" | "building"
  | "flag" | "clock" | "weather" | "basket" | "wheat";

export interface UiIconOptions {
  color?: number;
  accent?: number;
  alpha?: number;
}

/**
 * Desenha um ícone centrado em (x, y), ocupando `size` px.
 * Não limpa o Graphics: quem chama decide compor ou limpar.
 */
export function drawUiIcon(
  g: Graphics, name: UiIconName, x: number, y: number, size: number,
  opts: UiIconOptions = {},
): void {
  const s = Math.max(8, size);
  const u = s / 24; // unidade da grade 24x24
  const c = opts.color ?? 0xf4f1e6;
  const a = opts.accent ?? GOLD;
  const alpha = opts.alpha ?? 1;
  const X = (v: number) => x + (v - 12) * u;
  const Y = (v: number) => y + (v - 12) * u;
  const line = (pts: [number, number][], color = c, width = 2.2) => {
    g.moveTo(X(pts[0]![0]), Y(pts[0]![1]));
    for (const [px, py] of pts.slice(1)) g.lineTo(X(px), Y(py));
    g.stroke({ width: Math.max(1.2, width * u), color, alpha, cap: "round", join: "round" });
  };
  const poly = (pts: [number, number][], color = c, fillAlpha = alpha) => {
    g.poly(pts.flatMap(([px, py]) => [X(px), Y(py)]))
      .fill({ color, alpha: fillAlpha });
  };
  const circ = (cx: number, cy: number, r: number, color = c, fillAlpha = alpha) => {
    g.circle(X(cx), Y(cy), Math.max(1, r * u)).fill({ color, alpha: fillAlpha });
  };
  const ring = (cx: number, cy: number, r: number, color = c, width = 2.2) => {
    g.circle(X(cx), Y(cy), Math.max(1.5, r * u))
      .stroke({ width: Math.max(1.2, width * u), color, alpha });
  };
  const box = (bx: number, by: number, bw: number, bh: number,
    color = c, fillAlpha = alpha, radius = 1.5) => {
    g.roundRect(X(bx), Y(by), bw * u, bh * u, radius * u)
      .fill({ color, alpha: fillAlpha });
  };
  const boxLine = (bx: number, by: number, bw: number, bh: number,
    color = c, width = 2.2, radius = 1.5) => {
    g.roundRect(X(bx), Y(by), bw * u, bh * u, radius * u)
      .stroke({ width: Math.max(1.2, width * u), color, alpha });
  };

  switch (name) {
    case "crown":
      poly([[3, 18], [4.5, 8], [9, 13], [12, 5.5], [15, 13], [19.5, 8], [21, 18]], a);
      box(4, 18.6, 16, 2.2, a); circ(4.5, 7, 1.5, a); circ(12, 4.6, 1.6, a); circ(19.5, 7, 1.5, a);
      break;
    case "play": poly([[8, 5], [19, 12], [8, 19]], c); break;
    case "pause": box(6.5, 5, 4, 14, c); box(13.5, 5, 4, 14, c); break;
    case "close": line([[6, 6], [18, 18]], c, 3); line([[18, 6], [6, 18]], c, 3); break;
    case "check": line([[4.5, 12.5], [10, 18], [19.5, 6]], c, 3.2); break;
    case "save":
      boxLine(5, 4, 14, 16, c, 2.2, 2); box(8, 4, 8, 6, c, alpha * 0.9, 1);
      box(8.5, 14, 7, 5, a, alpha, 1); break;
    case "load":
      boxLine(4, 7, 16, 12, c, 2.2, 2); line([[4, 10], [9, 10], [11, 7.5]], c);
      box(7, 13, 10, 3, a, alpha, 1); break;
    case "home":
      poly([[12, 4], [21, 12], [18.5, 12], [18.5, 20], [5.5, 20], [5.5, 12], [3, 12]], c);
      box(10, 14.5, 4, 5.5, 0x243020, alpha, 0.8); break;
    case "house": case "building":
      poly([[12, 3.5], [21, 11], [18.8, 11], [18.8, 20.5], [5.2, 20.5], [5.2, 11], [3, 11]], c);
      box(10.2, 15, 3.6, 5.5, a, alpha, 0.7); box(7, 12, 2.6, 2.6, a); box(14.4, 12, 2.6, 2.6, a);
      break;
    case "dice":
      boxLine(4.5, 4.5, 15, 15, c, 2.4, 3.5);
      circ(8.5, 8.5, 1.7, a); circ(15.5, 8.5, 1.7, c); circ(12, 12, 1.7, c);
      circ(8.5, 15.5, 1.7, c); circ(15.5, 15.5, 1.7, a); break;
    case "globe":
      ring(12, 12, 8.5); line([[3.5, 12], [20.5, 12]], c, 1.8);
      g.ellipse(X(12), Y(12), 4 * u, 8.5 * u)
        .stroke({ width: Math.max(1.1, 1.8 * u), color: c, alpha });
      break;
    case "person":
      circ(12, 8, 4, c); poly([[5, 20.5], [6.5, 15], [17.5, 15], [19, 20.5]], c); break;
    case "people":
      circ(9, 9, 3.4, c); circ(16.5, 10, 2.8, a);
      poly([[3.5, 20], [5, 15.2], [13, 15.2], [14.5, 20]], c);
      poly([[13.5, 20], [15, 15.8], [19.5, 15.8], [20.8, 20]], a); break;
    case "target":
      ring(12, 12, 8.5, c, 2.4); ring(12, 12, 5, a, 2.4); circ(12, 12, 2.2, a); break;
    case "sunrise":
      line([[4, 19], [20, 19]], a, 2.6);
      g.arc(X(12), Y(19), 6.5 * u, Math.PI, 0)
        .stroke({ width: Math.max(1.4, 2.6 * u), color: a, alpha });
      line([[12, 4], [12, 7]], a, 2.4); line([[4.5, 8], [6.5, 10]], a, 2.4);
      line([[19.5, 8], [17.5, 10]], a, 2.4); break;
    case "sun": case "weather":
      circ(12, 12, 4.6, a);
      for (const [x1, y1, x2, y2] of [[12, 2.5, 12, 5.5], [12, 18.5, 12, 21.5],
        [2.5, 12, 5.5, 12], [18.5, 12, 21.5, 12], [5, 5, 7, 7], [17, 17, 19, 19],
        [19, 5, 17, 7], [7, 17, 5, 19]] as const) line([[x1, y1], [x2, y2]], a, 2.2);
      break;
    case "hammer":
      poly([[13, 3], [20, 6], [17.5, 11], [11, 8]], c);
      line([[12.5, 9], [5, 20]], a, 3.4); break;
    case "axe":
      poly([[13, 3], [20, 5], [18, 12], [12, 10]], c);
      line([[13, 8], [6, 21]], a, 3.2); break;
    case "pick":
      line([[4, 7], [9, 4.5], [15, 4.5], [20, 8]], c, 3);
      line([[12, 6], [7, 21]], a, 3.2); break;
    case "anvil":
      poly([[4, 8], [16, 8], [20, 11], [15, 12.5], [15, 16], [18, 19], [6, 19], [9, 16], [9, 12.5], [5, 11]], c);
      break;
    case "map":
      poly([[4, 6], [9, 4], [15, 6], [20, 4], [20, 18], [15, 20], [9, 18], [4, 20]], c, alpha * 0.92);
      line([[9, 4], [9, 18]], 0x243020, 1.7); line([[15, 6], [15, 20]], 0x243020, 1.7);
      circ(12, 11, 1.8, 0xc2503c); break;
    case "cards":
      boxLine(7, 4, 11, 16, c, 2.2, 2); boxLine(4.5, 6.5, 11, 14, a, 2, 2);
      circ(12.5, 12, 2.4, a); break;
    case "menu":
      line([[5, 7], [19, 7]], c, 2.8); line([[5, 12], [19, 12]], c, 2.8);
      line([[5, 17], [19, 17]], c, 2.8); break;
    case "field": case "wheat":
      line([[12, 21], [12, 9]], a, 2.6);
      for (const dy of [0, 3.5, 7]) {
        poly([[12, 12 + dy], [6.5, 8 + dy], [7.5, 13.5 + dy]], a);
        poly([[12, 12 + dy], [17.5, 8 + dy], [16.5, 13.5 + dy]], a);
      }
      line([[4, 21], [20, 21]], c, 2.2); break;
    case "seed":
      line([[12, 21], [12, 12]], 0x7ed37e, 2.6);
      poly([[12, 13], [5, 13], [6, 6], [12, 7]], 0x7ed37e);
      poly([[12, 11], [19, 11], [18, 4.5], [12, 5.5]], 0xa8e6a1);
      line([[5, 21], [19, 21]], a, 2.4); break;
    case "wall":
      boxLine(4, 6, 16, 13, c, 2.2, 1);
      line([[4, 10.5], [20, 10.5]], c, 1.8); line([[4, 15], [20, 15]], c, 1.8);
      line([[9, 6], [9, 10.5]], c, 1.8); line([[15, 10.5], [15, 15]], c, 1.8);
      line([[9, 15], [9, 19]], c, 1.8); break;
    case "demolish":
      circ(11, 14, 6.5, c); box(14.5, 5.5, 4, 3, a, alpha, 1);
      line([[17, 5], [19.5, 3]], a, 2.4); circ(20, 3.5, 1.4, 0xe07a5f);
      circ(9, 11.5, 1.8, 0xffffff, alpha * 0.75); break;
    case "select":
      poly([[7, 3.5], [18, 12], [12.5, 13.5], [15, 20], [11.5, 21.5], [9, 15], [5.5, 18]], c);
      break;
    case "road":
      poly([[9, 21], [11, 4], [14.5, 4], [17, 21]], c, alpha * 0.9);
      line([[12.7, 7], [13, 10]], a, 2); line([[13.2, 13], [13.6, 17]], a, 2); break;
    case "fence": case "gate":
      for (const fx of [5, 10.5, 16]) {
        poly([[fx, 20], [fx, 7], [fx + 1.5, 4.5], [fx + 3, 7], [fx + 3, 20]], c);
      }
      box(3.5, 10, 17, 2.4, a, alpha, 0.8); box(3.5, 15.5, 17, 2.4, a, alpha, 0.8);
      if (name === "gate") circ(14.2, 13.8, 1.3, 0x243020);
      break;
    case "lock":
      box(6, 11, 12, 9, a, alpha, 2);
      g.arc(X(12), Y(11), 4.2 * u, Math.PI, 0)
        .stroke({ width: Math.max(1.4, 2.6 * u), color: c, alpha });
      circ(12, 15.5, 1.7, 0x243020); break;
    case "coin":
      circ(12, 12, 8, a); ring(12, 12, 5.6, 0x8a5a12, 1.8);
      line([[12, 8.5], [12, 15.5]], 0x8a5a12, 2.2); break;
    case "food":
      poly([[5, 15], [6, 10], [10, 7], [15, 7], [19, 10], [19.5, 15], [17, 18], [7, 18]], a);
      line([[9, 10.5], [11, 13]], 0x8a5a12, 1.8); line([[13.5, 10], [15.5, 12.5]], 0x8a5a12, 1.8);
      break;
    case "wood":
      box(4, 14, 16, 5, 0xb07a45, alpha, 2.5); box(6, 8.5, 14, 5, 0xc98d55, alpha, 2.5);
      circ(7, 16.5, 1.8, 0xe8c493); circ(9, 11, 1.7, 0xe8c493); break;
    case "stone":
      poly([[5, 18], [7, 9], [12, 5], [18, 8], [20, 18]], c);
      line([[7, 9], [13, 12], [20, 18]], 0x5a665e, 1.7); break;
    case "iron":
      poly([[6, 18], [8, 8], [14, 5], [19, 10], [17, 18]], 0xc9d4dc);
      poly([[8, 8], [13, 12], [10, 18], [6, 18]], 0x8fa3b0); break;
    case "heart":
      poly([[12, 20], [5, 13.5], [4, 8.5], [7, 5.5], [12, 8], [17, 5.5], [20, 8.5], [19, 13.5]], 0xe06a7a);
      break;
    case "scroll":
      boxLine(7, 4, 11, 16, c, 2.2, 2);
      line([[10, 9], [15, 9]], a, 2); line([[10, 12.5], [15, 12.5]], c, 2);
      line([[10, 16], [13.5, 16]], c, 2); circ(7, 4.5, 2, a); circ(18, 19.5, 2, a); break;
    case "gear":
      ring(12, 12, 4.2, c, 2.6);
      for (let i = 0; i < 8; i++) {
        const t = i * Math.PI / 4;
        line([[12 + Math.cos(t) * 6.4, 12 + Math.sin(t) * 6.4],
          [12 + Math.cos(t) * 9.2, 12 + Math.sin(t) * 9.2]], c, 3);
      }
      break;
    case "camera":
      boxLine(4, 8, 16, 11, c, 2.2, 2); box(9, 5, 6, 3.5, c, alpha, 1);
      ring(12, 13.5, 3.6, a, 2.4); circ(17.5, 10.5, 1, a); break;
    case "compass":
      ring(12, 12, 8.5, c, 2.3);
      poly([[16, 8], [13.5, 13.5], [8, 16], [10.5, 10.5]], a); circ(12, 12, 1.5, c); break;
    case "download":
      line([[12, 4], [12, 15]], c, 3); line([[7, 11], [12, 16], [17, 11]], c, 3);
      line([[5, 20], [19, 20]], a, 2.6); break;
    case "upload":
      line([[12, 16], [12, 5]], c, 3); line([[7, 10], [12, 5], [17, 10]], c, 3);
      line([[5, 20], [19, 20]], a, 2.6); break;
    case "sword":
      line([[6, 18], [16.5, 7.5]], c, 3.2); poly([[15, 4], [20, 4], [20, 9]], c);
      line([[5, 14], [10, 19]], a, 3); line([[5, 19], [7.5, 16.5]], a, 3); break;
    case "shield":
      poly([[12, 3.5], [19, 6], [18.5, 13], [12, 20.5], [5.5, 13], [5, 6]], c);
      poly([[12, 6.5], [16.5, 8], [16, 12.5], [12, 17.5], [8, 12.5], [7.5, 8]], a); break;
    case "book":
      poly([[12, 6], [8, 4.5], [4.5, 5], [4.5, 19], [8, 18.5], [12, 20]], c);
      poly([[12, 6], [16, 4.5], [19.5, 5], [19.5, 19], [16, 18.5], [12, 20]], a);
      line([[12, 6], [12, 20]], 0x243020, 1.8); break;
    case "star":
      g.star(X(12), Y(12), 5, 9 * u, 4.2 * u, -Math.PI / 2).fill({ color: a, alpha });
      break;
    case "plus":
      line([[12, 5], [12, 19]], c, 3.2); line([[5, 12], [19, 12]], c, 3.2); break;
    case "arrow-left":
      line([[19, 12], [6, 12]], c, 3); line([[11, 6], [5, 12], [11, 18]], c, 3); break;
    case "arrow-right":
      line([[5, 12], [18, 12]], c, 3); line([[13, 6], [19, 12], [13, 18]], c, 3); break;
    case "info":
      ring(12, 12, 8.5, c, 2.3); circ(12, 8, 1.7, a);
      line([[12, 11.5], [12, 17]], c, 2.8); break;
    case "warning":
      poly([[12, 4], [21, 20], [3, 20]], 0xe0a33c);
      line([[12, 10], [12, 15.5]], 0x243020, 2.8); circ(12, 17.8, 1.4, 0x243020); break;
    case "market": case "basket":
      poly([[5, 10], [19, 10], [17.5, 20], [6.5, 20]], a);
      line([[8, 10], [10, 5], [14, 5], [16, 10]], c, 2.4);
      line([[8.5, 14], [15.5, 14]], 0x8a5a12, 1.8); break;
    case "tree":
      poly([[12, 3], [18, 11], [15, 11], [19.5, 17], [4.5, 17], [9, 11], [6, 11]], 0x5cab60);
      box(10.8, 17, 2.4, 4, 0x8a5a2b, alpha, 0.6); break;
    case "fish":
      poly([[3, 12], [9, 6.5], [16, 7], [21, 12], [16, 17], [9, 17.5]], 0x7fc4d8);
      circ(8, 11, 1.4, 0x243020); poly([[16, 7], [20, 4.5], [19.5, 12], [20, 19.5], [16, 17]], a);
      break;
    case "cow":
      box(6, 8, 12, 10, c, alpha, 3); circ(9, 12, 1.3, 0x243020); circ(15, 12, 1.3, 0x243020);
      box(9, 15, 6, 3.5, 0xe8a7b8, alpha, 1.5);
      poly([[6, 8], [3.5, 5], [8, 6]], a); poly([[18, 8], [20.5, 5], [16, 6]], a); break;
    case "sparkle":
      poly([[12, 3], [14, 10], [21, 12], [14, 14], [12, 21], [10, 14], [3, 12], [10, 10]], a);
      break;
    case "sound":
      poly([[4, 10], [8, 10], [14, 5.5], [14, 18.5], [8, 14], [4, 14]], c);
      g.arc(X(15), Y(12), 4.5 * u, -0.9, 0.9)
        .stroke({ width: Math.max(1.2, 2.2 * u), color: a, alpha });
      g.arc(X(15), Y(12), 7.5 * u, -0.9, 0.9)
        .stroke({ width: Math.max(1.2, 2.2 * u), color: a, alpha });
      break;
    case "handshake":
      poly([[3, 9], [8, 6], [12, 10], [16, 6], [21, 9], [17, 16], [12, 19], [7, 16]], c);
      line([[8, 13], [12, 16.5], [16, 13]], a, 2.2); break;
    case "gift":
      box(5, 10, 14, 10, a, alpha, 1.5); box(4, 7, 16, 4, c, alpha, 1.2);
      line([[12, 7], [12, 20]], c, 2.4); ring(9, 5.5, 2.2, c, 2); ring(15, 5.5, 2.2, c, 2);
      break;
    case "dove":
      poly([[5, 15], [10, 8], [16, 6], [19, 9], [16, 11], [17, 16], [11, 19], [6, 18]], c);
      circ(16.5, 8.5, 1.2, 0x243020); line([[8, 13], [13, 11]], a, 2); break;
    case "flask":
      line([[10, 4], [14, 4]], c, 2.6); line([[11, 4], [11, 9], [6, 19], [18, 19], [13, 9], [13, 4]], c, 2.4);
      poly([[8.5, 15], [15.5, 15], [17.5, 19], [6.5, 19]], 0x7ed37e); break;
    case "scale":
      line([[12, 4], [12, 19]], c, 2.6); line([[5, 7], [19, 7]], c, 2.4);
      poly([[5, 7], [2.5, 13], [7.5, 13]], a); poly([[19, 7], [16.5, 13], [21.5, 13]], a);
      line([[8, 20], [16, 20]], c, 2.6); break;
    case "candle":
      box(9, 11, 6, 9, c, alpha, 1.2);
      poly([[12, 3], [14.5, 7], [12, 10], [9.5, 7]], 0xf2c14e); break;
    case "cap":
      poly([[12, 6], [21, 10], [12, 14], [3, 10]], c);
      poly([[7, 12], [17, 12], [17, 17], [7, 17]], a); line([[19, 11], [19, 16]], a, 2.2); break;
    case "flag":
      line([[6, 21], [6, 4]], c, 2.8);
      poly([[6, 4.5], [18, 7], [6, 11]], a); break;
    case "clock":
      ring(12, 12, 8.5, c, 2.4); line([[12, 7], [12, 12], [16, 14.5]], a, 2.6); break;
  }
}

const EMOJI_ICON: Record<string, UiIconName> = {
  "👑": "crown", "🤴": "crown", "👸": "crown", "▶": "play", "⏸": "pause",
  "✕": "close", "✖": "close", "✓": "check", "✅": "check", "💾": "save",
  "📂": "load", "🏠": "home", "🏘": "building", "⌂": "home", "🎲": "dice",
  "🌍": "globe", "🗺": "map", "👤": "person", "👥": "people", "🎯": "target",
  "🌅": "sunrise", "🔨": "hammer", "🃏": "cards", "☰": "menu", "🌾": "field",
  "🧱": "wall", "🧨": "demolish", "👆": "select", "🛤": "road", "🚧": "fence",
  "🚪": "gate", "🔒": "lock", "🪙": "coin", "🍞": "food", "🪵": "wood",
  "🪨": "stone", "⛏": "iron", "🌱": "seed", "❤": "heart", "📜": "scroll",
  "⚙": "gear", "🎛": "gear", "📷": "camera", "🧭": "compass", "⬇": "download",
  "⬆": "upload", "⚔": "sword", "🛡": "shield", "📖": "book", "★": "star",
  "➕": "plus", "◀": "arrow-left", "▶️": "play", "➜": "arrow-right",
  "⚠": "warning", "🌻": "sun", "✨": "sparkle", "🔊": "sound",
  "🤝": "handshake", "🎁": "gift", "🕊": "dove", "🔬": "flask",
  "⚖": "scale", "🕯": "candle", "🪓": "axe", "⚒": "anvil", "🎓": "cap",
  "🐄": "cow", "🎣": "fish", "🛂": "flag", "🎉": "sparkle", "🤒": "heart",
  "💰": "coin", "📒": "book",
  "↔": "arrow-right", "↩": "arrow-left", "⬜": "info",
};

const PICTOGRAPH_RE =
  /[\p{Extended_Pictographic}\uFE0F\u200D\u2600-\u27BF\u2300-\u23FF\u2B00-\u2BFF]/gu;

/** Remove emoji/símbolos do texto exibido (viram ícone desenhado). */
export function cleanUiLabel(label: string): string {
  return label
    .replace(/🔒/g, " · ")
    .replace(PICTOGRAPH_RE, " ")
    .replace(/[●•]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/^[\s·—–]+|[\s·—–]+$/g, "")
    .trim();
}

function iconFromText(text: string): UiIconName | null {
  for (const ch of text) {
    const icon = EMOJI_ICON[ch];
    if (icon) return icon;
  }
  return null;
}

/** Ícone semântico de um nó (emoji do rótulo, id, ação ou palavras). */
export function iconForUiNode(node: UiNode): UiIconName | null {
  const label = typeof node.label === "string" ? node.label : "";
  const fromEmoji = iconFromText(label);
  // Cadeado é badge de estado, não identidade da linha: prédio
  // travado continua com ícone de prédio + cadeado à direita.
  if (fromEmoji && fromEmoji !== "lock") return fromEmoji;
  const id = String(node.id ?? "");
  const action = String(node.action ?? "");
  const args = node.args && typeof node.args === "object"
    ? node.args as Record<string, unknown> : {};
  const tool = typeof args.tool === "string" ? args.tool : "";
  const screen = typeof args.screen === "string" ? args.screen : "";
  const key = `${id} ${action} ${tool} ${screen}`.toLowerCase();
  const byKey: [RegExp, UiIconName][] = [
    [/close|fechar|cancel/, "close"],
    [/continue|continuar/, "play"],
    [/create|fundar|novo reino/, "crown"],
    [/load|carregar/, "load"],
    [/save|salvar|export/, "save"],
    [/import/, "upload"],
    [/home|inicio|início/, "home"],
    [/dice|random/, "dice"],
    [/tab-build|hammer|construir/, "hammer"],
    [/tab-kingdom|kingdom|reino/, "crown"],
    [/tab-world|world|mundo|map/, "map"],
    [/tab-cards|cards|cartas/, "cards"],
    [/tab-more|more|mais|settings|config/, "menu"],
    [/next-step|objective|objetivo/, "target"],
    [/field|campo/, "field"],
    [/wall|muro|muralha/, "wall"],
    [/demolish|demolir/, "demolish"],
    [/road|estrada/, "road"],
    [/fence-gate|gate|portão/, "gate"],
    [/fence|cerca|curral/, "fence"],
    [/select|selecionar/, "select"],
    [/found_daughter|daughter|cidade-filha/, "building"],
    [/border_post|posto/, "flag"],
    [/caption-kingdom/, "crown"],
    [/caption-king/, "person"],
    [/caption-seed/, "globe"],
    [/home-card/, "crown"],
    [/home-objective/, "target"],
    [/photo|foto/, "camera"],
    [/subtitle/, "sunrise"],
    [/speed-0|pause|paus/, "pause"],
  ];
  for (const [re, icon] of byKey) if (re.test(key)) return icon;
  const text = cleanUiLabel(label).toLowerCase();
  const byText: [RegExp, UiIconName][] = [
    [/^muralha|muro/, "wall"],
    [/^curral|cercado/, "fence"],
    [/^(casa|poço|barril|cisterna|pátio|cabana|pedreira|serraria|taverna|celeiro|armazém|mercado|quartel|templo|oficina|canais|aqueduto|estufa|hospital|moinho|biblioteca|porto|queijaria|torre|forja|ferraria|padaria|cervejaria|tecelagem|farol|espantalho|composteira|colmeia)/, "house"],
    [/mercado|comerciar|vender|comprar/, "market"],
    [/soldado|recrutar|quartel/, "sword"],
    [/pesquisa|biblioteca|escola/, "book"],
    [/lei|resumo|crônica|objetivo/, "scroll"],
    [/imposto|ouro|moeda/, "coin"],
    [/população|morador|contratar|povo/, "people"],
    [/esperança|aprovação/, "heart"],
    [/território|mapa|minimapa|batedor/, "compass"],
    [/clima|estação|chuva|sol/, "weather"],
    [/rebanho|animal|cercado/, "cow"],
    [/foto/, "camera"],
    [/salvar/, "save"],
    [/carregar/, "load"],
  ];
  for (const [re, icon] of byText) if (re.test(text)) return icon;
  return fromEmoji;
}

function drawIconChip(g: Graphics, icon: UiIconName, cx: number, cy: number,
  chip: number, opts: { active?: boolean; danger?: boolean; disabled?: boolean } = {}): void {
  const r = chip / 2;
  chamfer(g, cx - r, cy - r, chip, chip, 6)
    .fill({
      color: opts.danger ? 0x4a2019 : opts.active ? 0x3d240e : 0x0d0f11,
      alpha: opts.disabled ? 0.55 : 0.92,
    });
  chamfer(g, cx - r + 0.75, cy - r + 0.75, chip - 1.5, chip - 1.5, 5)
    .stroke({
      width: opts.active ? 2.2 : 1.3,
      color: opts.active ? ORANGE : BORDER_LIGHT,
      alpha: opts.active ? 1 : 0.5,
    });
  drawUiIcon(g, icon, cx, cy, chip * 0.72, {
    color: opts.disabled ? 0x8b949b : 0xffffff,
    accent: opts.disabled ? 0x9a7a52 : ORANGE,
    alpha: opts.disabled ? 0.75 : 1,
  });
}

// ------------------------------------------------------------- item
interface UiItem {
  root: Container;
  bg: Graphics;
  icon: Graphics;
  extra: Container;
  text: Text;
  subText: Text;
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

/**
 * Encolhe a fonte (e quebra entre palavras) até caber em w x h.
 * Nunca quebra no meio da palavra e nunca corta: se mesmo na fonte
 * mínima uma palavra/linha não couber, escala o texto inteiro para
 * dentro da caixa (caso patológico; nos tamanhos reais a fonte
 * encolhe antes e continua legível).
 */
function fitText(
  t: Text, label: string, w: number, h: number, baseSize: number,
): void {
  const maxW = Math.max(18, w);
  const maxH = Math.max(14, h);
  t.scale.set(1);
  t.style.wordWrap = true;
  t.style.breakWords = false;
  t.style.wordWrapWidth = maxW;
  let size = Math.max(9, baseSize);
  t.text = label;
  t.style.fontSize = size;
  t.style.lineHeight = Math.round(size * 1.18);
  while (size > 9.5 && (t.width > maxW + 1 || t.height > maxH + 1)) {
    size -= size > 18 ? 2 : 0.5;
    t.style.fontSize = size;
    t.style.lineHeight = Math.round(size * 1.18);
  }
  if (t.width > maxW || t.height > maxH) {
    const scale = Math.min(maxW / Math.max(1, t.width),
      maxH / Math.max(1, t.height), 1);
    t.scale.set(Math.max(0.45, scale));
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
          label: "Fechar", action: "close_menu", style: "danger",
        });
        this.items.set("__close", this.closeBtn);
      }
      const { w, safe } = viewport;
      this.layout(this.closeBtn, {
        id: "__close", kind: "button",
        x: w - safe.right - 64, y: safe.top + 10, w: 52, h: 52,
        label: "Fechar", action: "close_menu", style: "danger",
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
    const icon = new Graphics();
    const extra = new Container();
    const text = makeText();
    const subText = makeText();
    root.addChild(bg, icon, extra, text, subText);
    this.container.addChild(root);
    item = {
      root, bg, icon, extra, text, subText, sig: "", node,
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
      const n = item!.node;
      if (n.enabled !== false
        && (n.kind === "button" || String(n.id).startsWith("field-"))) {
        item!.pressed = true; redraw();
      }
    });
    const release = () => {
      if (item!.pressed) { item!.pressed = false; redraw(); }
    };
    root.on("pointerup", () => {
      // Só dispara se o toque começou neste botão: arrastar da
      // câmera/mapa e soltar sobre um botão não aciona sem querer.
      const wasPressed = item!.pressed;
      release();
      const n = item!.node;
      if (!wasPressed || n.enabled === false) return;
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
    if (String(node.id) === "modal-backdrop") {
      // Véu modal cobre a viewport inteira (sem margem/safe-area).
      x = 0; y = 0; w = vp.w; h = vp.h;
    } else if (isButton) {
      if (w < MIN_TOUCH) { x -= (MIN_TOUCH - w) / 2; w = MIN_TOUCH; }
      if (h < MIN_TOUCH) { y -= (MIN_TOUCH - h) / 2; h = MIN_TOUCH; }
    }
    if (String(node.id) !== "modal-backdrop") {
      w = Math.max(8, Math.min(w, vp.w - vp.safe.left - vp.safe.right - 8));
      h = Math.max(8, Math.min(h, vp.h - vp.safe.top - vp.safe.bottom - 8));
      x = clamp(x, vp.safe.left + 4, Math.max(vp.safe.left + 4, vp.w - vp.safe.right - w - 4));
      y = clamp(y, vp.safe.top + 4, Math.max(vp.safe.top + 4, vp.h - vp.safe.bottom - h - 4));
    }

    item.lastIndex = index;
    if (!enabled) { item.hover = false; item.pressed = false; }
    const sig = JSON.stringify([
      node.kind, node.label ?? "", node.action ?? "", node.args ?? null,
      name, obj, enabled, item.hover, item.pressed,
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
      item.root.cursor = "default";
      item.root.hitArea = null;
    }
    if (sig === item.sig) return;
    item.sig = sig;
    item.icon.clear();
    item.extra.visible = false;
    item.subText.visible = false;
    item.text.scale.set(1);
    item.subText.scale.set(1);

    const rawLabel = typeof node.label === "string" ? node.label : "";
    const label = cleanUiLabel(rawLabel);
    const icon = iconForUiNode(node);

    if (node.kind === "panel") {
      const id = String(node.id);
      if (id === "modal-backdrop") {
        item.bg.clear();
        item.bg.rect(0, 0, w, h).fill({ color: 0x000000, alpha: 0.55 });
        item.text.visible = false;
        return;
      }
      // Menu/home/criação/seleção: painel principal com moldura.
      // HUD/doca/velocidade/banner: escuro translúcido, mais leve
      // sobre o mapa. Mesma família visual, hierarquia distinta.
      const inventory = id === "menu" || id === "home-card"
        || id === "create-panel" || id === "selection"
        || id === "selection-confirm" || name.includes("inventory");
      if (inventory) drawInventoryPanel(item.bg, w, h);
      else {
        drawDarkPanel(item.bg, w, h, {
          accentTop: id === "dock" || id === "home-banner",
          alpha: id === "hud-top" || id === "speed-panel" ? 0.86 : 0.92,
        });
      }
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
        fitText(item.text, label, w - 36, 36, num(obj.fontSize, 16));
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
        item.bg.rect(0, 0, w, 2).fill({ color: ORANGE, alpha: 0.8 });
        item.text.visible = false;
        return;
      }
      // progresso estilo Dungeons: trilho preto, preenchimento
      // laranja (verde cheio, vermelho baixo), cantos retos.
      const frac = Number.isFinite(value) && Number.isFinite(max) && max > 0
        ? clamp(value / max, 0, 1) : 0;
      const g = item.bg;
      g.clear();
      chamfer(g, 0, 0, w, h, 4).fill({ color: 0x050607, alpha: 0.9 });
      if (frac > 0) {
        const color = !enabled ? 0x666666
          : frac < 0.22 ? 0xd94f30 : frac >= 0.999 ? CONFIRM_GREEN : ORANGE;
        const fw = Math.max(Math.min(8, w - 2), (w - 2) * frac);
        g.rect(1, 1, fw, Math.max(2, h - 2))
          .fill({ color: parseColor(obj.bg, color) });
        g.rect(1, 1, fw, 2).fill({ color: WHITE, alpha: 0.35 });
        for (let sx = 14; sx < fw - 2; sx += 14) {
          g.rect(sx, 1, 2, Math.max(2, h - 2))
            .fill({ color: 0x000000, alpha: 0.35 });
        }
      }
      chamfer(g, 0.75, 0.75, Math.max(2, w - 1.5), Math.max(2, h - 1.5), 4)
        .stroke({ width: 1.2, color: BORDER_LIGHT, alpha: 0.55 });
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
        fitText(item.text, label, w - 16, h - 4, num(obj.fontSize, 12));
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
      if (id === "hud-resources") {
        // Linha de recursos do Rust ("🪙120 🍞80 ..."): cada valor
        // ganha seu ícone desenhado, em grade fixa que não estoura
        // no celular nem depende da fonte de emoji do aparelho.
        const values = rawLabel.split(/\s+/)
          .map((token) => cleanUiLabel(token)).filter(Boolean);
        const icons: UiIconName[] = [
          "coin", "food", "wood", "stone", "iron", "seed", "people", "heart",
        ];
        if (values.length >= 4) {
          item.text.visible = false;
          item.extra.visible = true;
          const count = Math.min(values.length, icons.length);
          const groupW = w / count;
          for (let i = 0; i < count; i++) {
            drawUiIcon(item.icon, icons[i]!, i * groupW + 9, h / 2, 16);
            let valueText = item.extra.children[i] as Text | undefined;
            if (!valueText) {
              valueText = makeText();
              item.extra.addChild(valueText);
            }
            valueText.visible = true;
            valueText.anchor.set(0, 0.5);
            valueText.style.align = "left";
            valueText.style.fill = 0xf4f1e6;
            valueText.style.fontWeight = "800";
            valueText.style.letterSpacing = 0;
            valueText.style.stroke = { color: INK, width: 0, alpha: 0 };
            valueText.style.dropShadow = {
              color: 0x000000, alpha: 0.55, blur: 1, distance: 1,
              angle: Math.PI / 4,
            };
            fitText(valueText, values[i]!, groupW - 20, h - 2, 12.5);
            valueText.position.set(i * groupW + 19, h / 2);
          }
          for (let i = count; i < item.extra.children.length; i++) {
            item.extra.children[i]!.visible = false;
          }
          return;
        }
      }
      item.text.visible = label.length > 0 && !isFieldAnchor;
      if (label && !isFieldAnchor) {
        const title = name.includes("title");
        item.text.style.fill = parseColor(
          obj.color,
          !enabled ? MC_GRAY_TEXT
            : id === "title" ? WHITE
              : tooltip ? 0xffffff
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
        const showIcon = !!icon && id !== "title" && id !== "hud-title"
          && (iconFromText(rawLabel) !== null
            || id.startsWith("caption-") || id === "home-card-title"
            || id === "home-objective" || id === "subtitle"
            || id === "selection-confirm-reason");
        const upper = id === "title" || id === "menu-title"
          || id === "create-title" || id === "hud-title"
          || id.startsWith("caption-") || id === "selection-title";
        item.text.style.letterSpacing = id === "title" ? 6 : upper ? 1.6 : 0;
        const chip = showIcon ? clamp(h - 4, 20, 30) : 0;
        const reserve = showIcon ? chip + 8 : 0;
        if (showIcon && icon) {
          drawIconChip(item.icon, icon, chip / 2 + 1, h / 2, chip, {
            active: id === "home-objective",
            danger: icon === "close",
            disabled: !enabled,
          });
        }
        fitText(item.text, upper ? label.toUpperCase() : label,
          w - reserve - (hasBg ? 18 : 4), h - 4, base);
        item.text.position.set(
          align === "left" ? reserve + (hasBg ? 9 : 1)
            : align === "right" ? w - (hasBg ? 9 : 1)
              : reserve + (w - reserve) / 2,
          h / 2,
        );
        if (id === "title") {
          item.text.style.stroke = { color: 0x000000, width: 4, alpha: 0.85 };
          item.text.style.dropShadow = {
            color: 0x000000, alpha: 0.65, blur: 4, distance: 3,
            angle: Math.PI / 4,
          };
          item.text.style.letterSpacing = 6;
        } else if (onInventory && !tooltip) {
          item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
          item.text.style.dropShadow = {
            color: 0x000000, alpha: 0.7, blur: 1, distance: 1,
            angle: Math.PI / 4,
          };
        } else {
          item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
          item.text.style.dropShadow = {
            color: 0x000000, alpha: 0.85, blur: 1, distance: 2,
            angle: Math.PI / 4,
          };
        }
      }
      return;
    }

    // Botão Dungeons: linha de menu vira slot de inventário com
    // ícone grande + título + descrição; aba da doca/abas superiores
    // viram slot de artefato; próximo passo é missão. Estados:
    // normal escuro, hover borda clara, pressionado desce, ativo/
    // primário laranja, confirmar verde, perigo vermelho, desativado
    // apagado. Linha "info" é inset informativo legível.
    const id = String(node.id);
    const active = name.includes("active") || name.includes("selected");
    const primary = name.includes("primary") || name.includes("play");
    const danger = name.includes("danger") || name.includes("red");
    const section = /^\s*—.*—\s*$/.test(rawLabel);
    const completed = icon === "check" && !enabled;
    const info = name.includes("info") || section || completed
      || node.action === "noop";
    const isRow = id.startsWith("row-") || name.includes("slot") || info;
    const isTab = id.startsWith("tab-") || id.startsWith("menu-tab-")
      || id.startsWith("tool-");
    const confirm = name.includes("confirm")
      || node.action === "build_confirm" || node.action === "create_confirm"
      || /confirmar|fundar reino/i.test(label);
    const isNext = id === "next-step";
    const pressed = enabled && item.pressed;
    const hover = enabled && item.hover;
    const dy = pressed ? 1.5 : 0;
    const state: McState = !enabled ? "disabled"
      : danger ? "danger"
        : confirm ? "confirm"
          : active ? "active"
            : primary ? "primary" : "normal";
    if (isRow) {
      drawSlot(item.bg, w, h, {
        hover, pressed, selected: active, primary, danger,
        info, disabled: !enabled && !info,
      });
    } else if (isTab) {
      drawSlot(item.bg, w, h, {
        dark: true, selected: active, hover, pressed,
        disabled: !enabled,
      });
    } else if (isNext) {
      drawDarkPanel(item.bg, w, h, { accentTop: true });
      if (hover) {
        chamfer(item.bg, 2.5, 2.5, Math.max(2, w - 5), Math.max(2, h - 5), 7)
          .stroke({ width: 1.4, color: 0xffffff, alpha: 0.38 });
      }
    } else {
      drawDungeonsButton(item.bg, w, h, state, { hover, pressed });
    }

    const pendingBadge = rawLabel.includes("●");
    const locked = rawLabel.includes("🔒");
    // Ícone só onde ajuda a escanear: linhas, abas, objetivo e
    // botões largos/semânticos. Velocidade x4/x12 fica só número.
    const showIcon = !!icon
      && (!id.startsWith("speed-") || icon === "pause" || icon === "play")
      && (isRow || isTab || isNext || w >= 92
        || ["close", "check", "play", "pause", "home", "dice"].includes(icon));
    const iconOnly = showIcon && (label.length === 0 || w < 72 && !isTab
      || id === "hud-home" || id.endsWith("-dice")
      || id.includes("close"));
    let textX = w / 2;
    let textW = w - 20;
    let textY = h / 2 + dy;
    if (isTab) {
      if (showIcon && icon) {
        drawUiIcon(item.icon, icon, w / 2, h * 0.36 + dy,
          clamp(h * 0.42, 20, 30), {
            color: !enabled ? 0x8b949b : active ? ORANGE : 0xffffff,
            accent: active ? ORANGE : 0xf5a623,
            alpha: !enabled ? 0.7 : 1,
          });
      }
      textY = h * 0.76 + dy;
      textW = w - 8;
    } else if (showIcon && icon) {
      if (iconOnly) {
        drawUiIcon(item.icon, icon, w / 2, h / 2 + dy,
          clamp(Math.min(w, h) * 0.52, 20, 30), {
            color: !enabled ? 0x8b949b : 0xffffff,
            accent: danger ? 0xffd9d0 : GOLD,
            alpha: !enabled ? 0.7 : 1,
          });
      } else {
        const chip = clamp(h - 14, 34, 42);
        drawIconChip(item.icon, icon, 10 + chip / 2, h / 2 + dy, chip, {
          active: active || primary, danger, disabled: !enabled && !info,
        });
        textX = 10 + chip + 10;
        textW = w - textX - 12 - (locked ? 24 : 0);
      }
    } else if (isRow || isNext) {
      textX = 14;
      textW = w - 26 - (locked ? 24 : 0);
    }
    if (pendingBadge) {
      item.icon.circle(w - 11, 11 + dy, 6)
        .fill({ color: 0xe05a3c, alpha: 1 });
      item.icon.circle(w - 11, 11 + dy, 6)
        .stroke({ width: 2, color: 0xffffff, alpha: 0.9 });
    }
    if (locked && !isTab) {
      drawUiIcon(item.icon, "lock", w - 17, h / 2 + dy, 20, {
        color: 0xd8dde2, accent: ORANGE, alpha: 0.95,
      });
    }

    // Hierarquia da linha: "Título — descrição · custo" vira título
    // forte + descrição menor, sem perder nenhuma palavra.
    let title = label;
    let subtitle = "";
    if ((isRow || isNext) && !iconOnly) {
      const split = /^(.{2,42}?)(?:\s+—\s+|\s+·\s+|\s+:\s+)(.+)$/.exec(label);
      if (split && split[2]!.length >= 8) {
        title = split[1]!;
        subtitle = split[2]!;
      }
    }
    const leftAlign = isRow || isNext || (showIcon && !iconOnly && w >= 150);
    item.text.visible = title.length > 0 && !iconOnly;
    if (item.text.visible) {
      item.text.anchor.set(leftAlign ? 0 : 0.5, 0.5);
      item.text.style.align = leftAlign ? "left" : "center";
      item.text.style.fill = parseColor(obj.color,
        section ? GOLD : completed ? 0xa8e6a1
          : danger && info ? 0xffd9d0 : info ? 0xe8ecef
          : !enabled ? 0x8b949b
            : WHITE);
      item.text.style.fontFamily = FONT;
      item.text.style.fontWeight = isRow || primary || active ? "800" : "700";
      item.text.style.letterSpacing = isTab ? 0.8 : isRow ? 0.5 : 1.4;
      item.text.style.stroke = { color: INK, width: 0, alpha: 0 };
      item.text.style.dropShadow = {
        color: 0x000000, alpha: 0.75, blur: 1, distance: 1,
        angle: Math.PI / 4,
      };
      const titleH = subtitle ? h * 0.48 : h - 10;
      fitText(item.text, info ? title : title.toUpperCase(), textW, titleH,
        num(obj.fontSize, isTab ? 11.5 : isRow ? 14.5 : h >= 56 ? 16.5 : 14.5));
      item.text.position.set(
        leftAlign ? textX : textX + (showIcon && !isTab ? textW / 2 : 0),
        subtitle ? h * 0.3 + dy : textY,
      );
    }
    item.subText.visible = subtitle.length > 0 && !iconOnly;
    if (item.subText.visible) {
      item.subText.anchor.set(0, 0.5);
      item.subText.style.align = "left";
      item.subText.style.fill = info ? 0xb9c2c9
        : !enabled ? 0x7d868e : 0xc3ccd3;
      item.subText.style.fontFamily = FONT;
      item.subText.style.fontWeight = "600";
      item.subText.style.letterSpacing = 0;
      item.subText.style.stroke = { color: INK, width: 0, alpha: 0 };
      item.subText.style.dropShadow = false;
      fitText(item.subText, subtitle, textW, h * 0.42, 12);
      item.subText.position.set(textX, h * 0.72 + dy);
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
    fitText(this.nextStepText, cleanUiLabel(text), w - 58, 44, 12.5);
    const h = clamp(this.nextStepText.height * this.nextStepText.scale.y + 14, 40, 56);
    drawDarkPanel(this.nextStepBg, w, h, { accentTop: true });
    this.nextStepBg.rect(0, 6, 5, h - 12).fill({ color: ORANGE, alpha: 1 });
    drawIconChip(this.nextStepBg, "target", 27, h / 2, 34, { active: true });
    this.nextStepText.position.set(52, h / 2);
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
    fitText(this.toastText, cleanUiLabel(msg), w - 58, 52, 12.5);
    const h = clamp(this.toastText.height * this.toastText.scale.y + 14, 42, 66);
    drawDarkPanel(this.toastBg, w, h, { accentTop: true });
    this.toastBg.rect(0, 6, 5, h - 12).fill({ color: ORANGE, alpha: 1 });
    drawIconChip(this.toastBg, iconFromText(msg) ?? "info", 27, h / 2, 34);
    this.toastText.position.set(52, h / 2);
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
// renderer): título grande branco estilo Dungeons, card do mundo
// salvo, próximo objetivo e menu vertical de botões chanfrados.
// Tela grande: painel do nome no topo e menu centralizado embaixo;
// celular: título no topo, menu embaixo.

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
      style: { name: "title", fontSize: titleSize, color: "#ffffff" },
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
    ? info.kingdom
    : info.hasSave ? "Reino salvo neste aparelho" : "Nenhum reino fundado ainda";
  const cardDetail = info.detail
    || (info.hasSave
      ? "Continue de onde parou."
      : "Funde o primeiro reino e abra caminho na névoa.");
  nodes.push(
    {
      id: "home-card-title", kind: "label",
      x: x + 18, y: y + 7, w: bw - 36, h: 28,
      label: cardTitle,
      style: { name: "bold", fontSize: 17, align: "left", color: "#ffffff" },
    },
    {
      id: "home-card-detail", kind: "label",
      x: x + 54, y: y + 37, w: bw - 72, h: 24,
      label: cardDetail,
      style: { name: "small", fontSize: 13, align: "left" },
    },
    {
      id: "home-objective", kind: "label",
      x: x + 18, y: y + cardH - 32, w: bw - 36, h: 28,
      label: info.objective || "Funde seu reino para começar.",
      style: { name: "small", fontSize: 13, align: "left", color: "#ffffff" },
    },
  );
  y += cardH + gap;
  if (info.hasSave) {
    nodes.push({
      id: "continue", kind: "button", x, y, w: bw, h: btnH,
      label: "Continuar reino", action: "continue", style: "primary",
    });
    y += btnH + gap;
    nodes.push({
      id: "create", kind: "button", x, y, w: bw, h: btnH,
      label: "Criar novo reino", action: "screen:create", style: "mc",
    });
    y += btnH + gap;
    nodes.push({
      id: "load", kind: "button", x, y, w: bw, h: btnH,
      label: "Carregar save", action: "load", style: "mc",
    });
  } else {
    nodes.push({
      id: "create", kind: "button", x, y, w: bw, h: btnH,
      label: "Criar reino", action: "screen:create", style: "primary",
    });
  }
  return nodes;
}

// ------------------------------------------- tela de criação própria
// Painel quase preto chanfrado Pixi; os campos field-* são âncoras p/ os
// inputs HTML sobrepostos do renderer (teclado virtual do celular,
// sem window.prompt). Botão de dado ao lado de cada nome e da seed.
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
      style: { name: "small bold", fontSize: 13, align: "left", color: "#ffffff" },
    });
    nodes.push({
      id, kind: "label",
      x: fx, y: fy + 26, w: fw - diceW - 8, h: fieldH,
      label: "", style: "field",
    });
    nodes.push({
      id: `${id}-dice`, kind: "button",
      x: fx + fw - diceW, y: fy + 26, w: diceW, h: fieldH,
      label: "Sortear", action: diceAction, style: "mc",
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
      label: "Fechar", action: "screen:home", style: "danger",
    });
    field("field-kingdom", "Nome do reino", draft.kingdom,
      x + 16, top + 68, colW, "random_name:kingdom");
    field("field-king", "Nome do rei/rainha", draft.king,
      x + 32 + colW, top + 68, colW, "random_name:king");
    field("field-seed", "Seed do mundo", draft.seed,
      x + 16, top + 160, colW, "random_seed");
    nodes.push({
      id: "create-confirm", kind: "button",
      x: x + 32 + colW, y: top + 186, w: colW, h: 56,
      label: "Fundar reino", action: "create_confirm", style: "primary",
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
    label: "Fechar", action: "screen:home", style: "danger",
  });
  const fw = bw - 32;
  field("field-kingdom", "Nome do reino", draft.kingdom,
    x + 16, top + 70, fw, "random_name:kingdom");
  field("field-king", "Nome do rei/rainha", draft.king,
    x + 16, top + 162, fw, "random_name:king");
  field("field-seed", "Seed do mundo", draft.seed,
    x + 16, top + 254, fw, "random_seed");
  nodes.push({
    id: "create-hint", kind: "label",
    x: x + 16, y: top + 344, w: fw, h: 26,
    label: "Mesma seed, mesmo mundo · toque para digitar · dado sorteia",
    style: { name: "small muted", fontSize: 13 },
  });
  nodes.push({
    id: "create-confirm", kind: "button",
    x: x + 16, y: top + 382, w: fw, h: 62,
    label: "Fundar reino", action: "create_confirm", style: "primary",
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
      label: "Início", action: "screen:home", style: "mc",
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
      label: s === 0 ? "Pausar" : `×${s}`,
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
