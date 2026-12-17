// Interface do Maloria, refeita do zero (2026-12-17).
//
// Idioma visual próprio, inspirado na leitura de tela do Minecraft
// Dungeons sem copiar nenhum asset: placas de ardósia forjada com
// entalhe assimétrico (corta só o canto superior-direito e o
// inferior-esquerdo), moldura dupla com rebites em losango, medalhão
// circular recessado para o ícone, selecionado/primário em âmbar
// sólido com texto escuro, confirmar verde sólido, perigo âmbar queimado
// sólido, slots de inventário como poços recessados e hotbar de
// artefatos com aba ativa âmbar. Nada do visual anterior foi mantido:
// nem paleta, nem forma, nem hierarquia de texto.
//
// Contrato dos nós (Rust/renderer -> cliente), inalterado:
//   { id, kind: "panel"|"button"|"label"|"bar", x, y, w, h,
//     label, action, args, enabled, style }
// Coordenadas em px CSS da viewport. style é string ("primary",
// "active", "danger", "tab", "slot", "field", "title", "small",
// "muted", "tooltip", "build-card", "resource-chip", "side-panel",
// "build-dock", ...) ou objeto { bg, color, fontSize, align,
// alpha, value, max }. Barra lê value/max de args, style ou do nó,
// ou "12/30" do rótulo, ou args.progress (0..1).
//
// args opcionais lidos pelo cliente (só apresentação):
//   tooltip: string | { title, body }  (hover do mouse / toque longo;
//     toque longo mostra a dica e NÃO dispara a ação ao soltar)
//   badge: número > 0 (círculo âmbar/ardósia no canto; substitui
//     o ponto "●" do rótulo)
//   resource/value/rate/cap/full: chip de recurso (resource-* ou
//     hud-resources com args.resources[]) — tooltip de taxa/estoque
//   cost/subtitle/affordable: card de construção (build-card-*),
//     custo em string, número, mapa {madeira: 30} ou lista
//   alpha: opacidade do modal-backdrop/painel (painel lateral não
//     escurece a tela toda por padrão)
//
// Garantias do cliente sobre o layout que chega:
//   - todo alvo tocável tem >= 48px (desenho cresce do centro quando
//     a tela permite; a área de toque é sempre >= 48px);
//   - menu sempre fecha: X fixo próprio se o nó de fechar não vier;
//   - texto nunca é cortado: fonte encolhe e quebra entre palavras;
//   - safe-area respeitada; nada vaza da viewport;
//   - objetivo/era concluídos viram banner de recompensa (loot)
//     quando o nó/toast indica conclusão — só apresentação, nenhuma
//     mecânica muda.

import { Container, Graphics, Rectangle, Text } from "pixi.js";

export interface UiNode {
  id: string;
  kind: "panel" | "button" | "label" | "bar" | string;
  x: number; y: number; w: number; h: number;
  label?: string;
  action?: string;
  args?: unknown;
  enabled?: boolean;
  style?: unknown;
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
  /** true quando há save local. */
  hasSave?: boolean;
}

type StyleObj = {
  bg?: string; color?: string; fontSize?: number; align?: string;
  alpha?: number; radius?: number; value?: number; max?: number;
  bold?: boolean;
};

// ------------------------------------------------------------ tempo
/** Ciclo dia/noite: 10 minutos reais em 1x (600s), amanhecer 07:00. */
export const BUILD_VERSION = "v17.12-blocos";
export const DAY_LENGTH_SECONDS = 600;
export const DAY_START_HOUR = 7;

export function hourForDayPhase(phase: number): number {
  const frac = ((phase % 1) + 1) % 1;
  return (DAY_START_HOUR + frac * 24) % 24;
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
export function secondsPerDay(speed: number): number {
  return speed > 0 ? DAY_LENGTH_SECONDS / speed : Infinity;
}

// ------------------------------------------------- ferramentas/ghost
const BUILD_TOOLS = new Set([
  "field", "road", "fence", "fence-gate", "wall", "demolish",
  "found_daughter", "border_post",
]);

export function isBuildToolName(tool: string): boolean {
  return tool.startsWith("build:") || BUILD_TOOLS.has(tool);
}

/**
 * Grade/ghost de construção só durante a interação ativa: prévia
 * pendente, traço arrastando, ponteiro pressionado no mapa com
 * ferramenta de obra, ou mouse pairando há pouco. Menu aberto,
 * ferramenta de selecionar/desconhecida, ponteiro sobre a UI ou
 * fora da tela nunca vazam grade no mapa.
 */
export function ghostVisible(opts: {
  screen: string; tool: string; stroke: boolean; pending: boolean;
  pointerActive: boolean; pointerType: string; msSinceMove: number;
  pointerOverUi?: boolean; pointerInside?: boolean;
}): boolean {
  if (opts.screen !== "game") return false;
  if (!isBuildToolName(opts.tool)) return false;
  // Prévia pendente é a única exceção ao ponteiro: ela já é a
  // confirmação ativa da obra. Traço/hover/toque sobre UI, fora da
  // tela ou sem ferramenta de obra nunca desenham grade/ghost.
  if (opts.pending) return true;
  if (opts.pointerOverUi === true || opts.pointerInside === false) return false;
  if (opts.stroke) return true;
  if (opts.pointerActive) return true;
  return opts.pointerType === "mouse"
    && Number.isFinite(opts.msSinceMove)
    && opts.msSinceMove >= 0
    && opts.msSinceMove < 2500;
}

// ------------------------------------------------------------ utils
const clamp = (v: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, v));
const num = (v: unknown, fb: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fb;
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown> : {};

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
  const o = rec(nextStep);
  const pick = (keys: string[]) => keys
    .map((k) => o[k])
    .find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const title = pick(["title", "text", "label", "name"]);
  const hint = pick(["hint", "desc"]);
  if (title && hint && hint !== title) return `${title} — ${hint}`;
  return (title ?? hint ?? "").trim();
}

const GAME_SCREENS = new Set([
  "game", "hud", "map", "play", "jogar", "reino", "world", "main-game",
]);
const HOME_SCREENS = new Set(["home", "title", "inicio", "menu-inicial", "start"]);

/** Tela de menu (precisa de X fixo) vs HUD do jogo / tela inicial. */
export function isMenuScreen(screen: string): boolean {
  return !GAME_SCREENS.has(screen) && !HOME_SCREENS.has(screen);
}

// ------------------------------------------------- sistema visual
// Placa forjada: ardósia azul-acinzentada, moldura dupla, rebites
// em losango, âmbar sólido no selecionado/primário.

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MIN_TOUCH = 48;

const CREAM = 0xf6f1e3;
const MUTED = 0xa9b4c6;
const FAINT = 0x7e8aa0;
const INK_ON_AMBER = 0x2b1a04;
const ORANGE = 0xf59a23;
const ORANGE_HI = 0xffb84d;
const ORANGE_LO = 0xc46a0a;
const CONFIRM_GREEN = 0x4da653;
const GREEN_HI = 0x6cc474;
const GREEN_LO = 0x35793d;
const DANGER = 0x9a4a12;
const DANGER_HI = 0xc46a0a;
const DANGER_LO = 0x6e3408;
const FRAME = 0x39415a;
const FRAME_HI = 0x55617e;
const FIELD = 0x171c28;
const FIELD_DEEP = 0x10141e;
const WELL = 0x0d1017;
const SLAB = 0x232a3c;
const SLAB_HI = 0x303a52;
const SLAB_LO = 0x1a2030;
const DISABLED = 0x272c38;

function shade(color: number, f: number): number {
  const r = clamp(Math.round(((color >> 16) & 0xff) * f), 0, 255);
  const g = clamp(Math.round(((color >> 8) & 0xff) * f), 0, 255);
  const b = clamp(Math.round((color & 0xff) * f), 0, 255);
  return (r << 16) | (g << 8) | b;
}

/**
 * Placa com entalhe assimétrico: corta só o canto superior-direito
 * e o inferior-esquerdo. É a silhueta de toda a interface nova.
 */
function chamfer(g: Graphics, x: number, y: number, w: number, h: number,
  cut = 10): Graphics {
  const c = Math.max(2, Math.min(cut, w / 3, h / 3));
  return g.poly([
    x, y, x + w - c, y, x + w, y + c, x + w, y + h,
    x + c, y + h, x, y + h - c,
  ]);
}

/** Losango (rebite/marcador) centrado em (cx, cy). */
function diamond(g: Graphics, cx: number, cy: number, r: number,
  color: number, alpha = 1): void {
  g.poly([cx, cy - r, cx + r, cy, cx, cy + r, cx - r, cy])
    .fill({ color, alpha });
}

/**
 * Placa completa: sombra deslocada, moldura, campo interno
 * recessado, faixa de luz no topo e rebites nos cantos retos.
 */
function panelShape(g: Graphics, w: number, h: number, fill: number,
  alpha: number, border: number,
  opts: { pressed?: boolean; accentTop?: boolean; borderWidth?: number } = {}): void {
  const dy = opts.pressed ? 2 : 0;
  if (!opts.pressed) {
    chamfer(g, 3, 5, w, h).fill({ color: 0x000000, alpha: 0.45 });
  }
  chamfer(g, 0, dy, w, h).fill({ color: border, alpha: Math.min(1, alpha + 0.05) });
  const inset = Math.max(2, (opts.borderWidth ?? 2) + 1);
  chamfer(g, inset, dy + inset, Math.max(2, w - inset * 2),
    Math.max(2, h - inset * 2), 8)
    .fill({ color: fill, alpha });
  // Luz na aresta superior do campo, sombra na inferior: relevo.
  g.rect(inset + 6, dy + inset + 1, Math.max(2, w - inset * 2 - 12), 2)
    .fill({ color: 0xffffff, alpha: opts.pressed ? 0.05 : 0.13 });
  g.rect(inset + 6, dy + h - inset - 3, Math.max(2, w - inset * 2 - 12), 2)
    .fill({ color: 0x000000, alpha: 0.35 });
  if (opts.accentTop && w > 60) {
    // Trilha de losangos âmbar no topo (assinatura, não faixa reta).
    const n = Math.max(3, Math.floor(w / 46));
    for (let i = 0; i < n; i++) {
      diamond(g, w / 2 + (i - (n - 1) / 2) * 22, dy + inset + 5, 3.2,
        ORANGE, 0.9);
    }
  }
}

/** Painel grande de menu/inventário: moldura dupla + cantoneiras. */
function drawInventoryPanel(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, FIELD, 0.97, FRAME, { borderWidth: 2.4 });
  // Segunda moldura interna fina.
  chamfer(g, 7, 7, Math.max(2, w - 14), Math.max(2, h - 14), 7)
    .stroke({ width: 1.2, color: FRAME_HI, alpha: 0.55 });
  // Cantoneiras forjadas + rebite âmbar em cada canto reto.
  if (w > 150 && h > 110) {
    for (const [cx, cy, sx, sy] of [
      [10, 10, 1, 1], [w - 10, 10, -1, 1],
      [10, h - 10, 1, -1], [w - 10, h - 10, -1, -1],
    ] as const) {
      g.moveTo(cx + sx * 20, cy).lineTo(cx, cy).lineTo(cx, cy + sy * 20)
        .stroke({ width: 3, color: FRAME_HI, alpha: 0.85, cap: "square" });
      diamond(g, cx, cy, 3.6, ORANGE, 0.9);
    }
  }
}

/** Painel leve sobre o mapa (HUD, doca, banner, missão). */
function drawDarkPanel(g: Graphics, w: number, h: number,
  opts: { accentTop?: boolean; alpha?: number } = {}): void {
  g.clear();
  panelShape(g, w, h, FIELD_DEEP, opts.alpha ?? 0.9, FRAME,
    { accentTop: opts.accentTop, borderWidth: 1.8 });
}

/**
 * Slot de inventário/hotbar: poço recessado dentro da moldura.
 * Selecionado ganha moldura âmbar grossa + losangos nos cantos;
 * info é placa plana com barra de acento à esquerda.
 */
function drawSlot(g: Graphics, w: number, h: number,
  opts: {
    selected?: boolean; hover?: boolean; pressed?: boolean;
    dark?: boolean; info?: boolean; primary?: boolean;
    danger?: boolean; disabled?: boolean; completed?: boolean;
  } = {}): void {
  g.clear();
  const hover = !!opts.hover && !opts.disabled && !opts.info;
  const pressed = !!opts.pressed && !opts.disabled && !opts.info;
  const dy = pressed ? 2 : 0;
  if (!pressed && !opts.info) {
    chamfer(g, 2.5, 4, w, h, 9).fill({ color: 0x000000, alpha: 0.4 });
  }
  const frame = opts.completed ? CONFIRM_GREEN
    : opts.selected || opts.primary ? ORANGE
      : opts.danger ? DANGER_HI
        : hover ? FRAME_HI : FRAME;
  const frameAlpha = opts.disabled && !opts.info ? 0.55
    : opts.info ? 0.7 : 1;
  chamfer(g, 0, dy, w, h, 9).fill({ color: frame, alpha: frameAlpha });
  const well = opts.completed ? 0x14251a
    : opts.info ? (opts.danger ? 0x2a1712 : 0x141926)
      : opts.disabled ? 0x161a24
        : opts.selected ? 0x2e2110
          : hover ? 0x1d2436 : WELL;
  chamfer(g, 3, dy + 3, Math.max(2, w - 6), Math.max(2, h - 6), 7)
    .fill({ color: shade(well, pressed ? 0.85 : 1), alpha: opts.info ? 0.92 : 0.97 });
  // Sombra interna no topo do poço (recesso) + luz embaixo.
  g.rect(9, dy + 4, Math.max(2, w - 18), 3)
    .fill({ color: 0x000000, alpha: 0.45 });
  g.rect(9, dy + h - 6, Math.max(2, w - 18), 2)
    .fill({ color: 0xffffff, alpha: hover ? 0.14 : 0.07 });
  if (opts.selected || opts.completed) {
    const c = opts.completed ? GREEN_HI : ORANGE_HI;
    diamond(g, 8, dy + 8, 3.4, c);
    diamond(g, w - 8, dy + h - 8, 3.4, c);
  }
  if (opts.info) {
    g.rect(3, dy + 8, 4, Math.max(4, h - 16))
      .fill({ color: opts.completed ? CONFIRM_GREEN : opts.danger ? DANGER : ORANGE, alpha: 0.9 });
  }
  if (hover && !pressed) {
    chamfer(g, 1.5, 1.5, Math.max(2, w - 3), Math.max(2, h - 3), 8)
      .stroke({ width: 1.6, color: 0xffffff, alpha: 0.4 });
  }
}

type SlabState = "normal" | "primary" | "active" | "confirm" | "danger" | "disabled";

/**
 * Botão-placa sólido em três faixas (luz/base/sombra). Primário e
 * ativo são âmbar sólido com chevrons laterais; confirmar verde;
 * perigo vermelho; normal ardósia. Hover clareia e levanta,
 * pressionado afunda e escurece.
 */
function drawDungeonsButton(g: Graphics, w: number, h: number, state: SlabState,
  opts: { hover?: boolean; pressed?: boolean } = {}): void {
  g.clear();
  const disabled = state === "disabled";
  const hover = !!opts.hover && !disabled;
  const pressed = !!opts.pressed && !disabled;
  const dy = pressed ? 2 : hover ? -1 : 0;
  const [hi, base, lo] = disabled ? [0x2e3342, DISABLED, 0x1e222d]
    : state === "danger" ? [DANGER_HI, DANGER, DANGER_LO]
      : state === "confirm" ? [GREEN_HI, CONFIRM_GREEN, GREEN_LO]
        : state === "primary" || state === "active"
          ? [ORANGE_HI, ORANGE, ORANGE_LO]
          : [SLAB_HI, SLAB, SLAB_LO];
  const f = pressed ? 0.85 : hover ? 1.12 : 1;
  if (!pressed) {
    chamfer(g, 3, 5, w, h, 10).fill({ color: 0x000000, alpha: 0.45 });
  }
  chamfer(g, 0, dy, w, h, 10)
    .fill({ color: shade(lo, f), alpha: disabled ? 0.8 : 1 });
  chamfer(g, 0, dy, w, Math.max(4, h - 5), 10)
    .fill({ color: shade(base, f), alpha: disabled ? 0.8 : 1 });
  chamfer(g, 0, dy, w, Math.max(3, h * 0.42), 10)
    .fill({ color: shade(hi, f), alpha: disabled ? 0.55 : 0.85 });
  // Moldura interna fina + rebite nos cantos retos.
  chamfer(g, 3.5, dy + 3.5, Math.max(2, w - 7), Math.max(2, h - 7), 8)
    .stroke({
      width: 1.4,
      color: state === "primary" || state === "active" ? 0x7a4a08 : 0xffffff,
      alpha: disabled ? 0.12 : state === "normal" ? 0.22 : 0.35,
    });
  diamond(g, 9, dy + 9, 2.8,
    state === "primary" || state === "active" ? INK_ON_AMBER : CREAM,
    disabled ? 0.25 : 0.55);
  diamond(g, w - 9, dy + h - 9, 2.8,
    state === "primary" || state === "active" ? INK_ON_AMBER : CREAM,
    disabled ? 0.25 : 0.55);
  if ((state === "primary" || state === "active") && w > 130) {
    // Chevrons apontando para o centro: "aperte aqui".
    for (const sx of [1, -1] as const) {
      const cx = sx === 1 ? 20 : w - 20;
      g.moveTo(cx - sx * 5, dy + h / 2 - 8)
        .lineTo(cx + sx * 4, dy + h / 2)
        .lineTo(cx - sx * 5, dy + h / 2 + 8)
        .stroke({ width: 3.4, color: INK_ON_AMBER, alpha: 0.75, cap: "round", join: "round" });
    }
  }
  if (hover && !pressed) {
    chamfer(g, 1.5, dy + 1.5, Math.max(2, w - 3), Math.max(2, h - 3), 9)
      .stroke({ width: 1.8, color: 0xffffff, alpha: 0.45 });
  }
}

function drawTooltip(g: Graphics, w: number, h: number): void {
  g.clear();
  panelShape(g, w, h, FIELD_DEEP, 0.94, FRAME, { borderWidth: 1.6 });
  g.rect(3, 8, 4, Math.max(4, h - 16)).fill({ color: ORANGE, alpha: 0.95 });
  diamond(g, w - 11, 11, 3, ORANGE, 0.9);
}

/** Campo de texto: poço recessado com sublinhado âmbar grosso. */
function drawTextField(g: Graphics, w: number, h: number): void {
  g.clear();
  chamfer(g, 0, 0, w, h, 9).fill({ color: FRAME, alpha: 1 });
  chamfer(g, 3, 3, Math.max(2, w - 6), Math.max(2, h - 6), 7)
    .fill({ color: 0x0a0d13, alpha: 0.98 });
  g.rect(9, 4, Math.max(2, w - 18), 3).fill({ color: 0x000000, alpha: 0.5 });
  g.rect(10, h - 8, Math.max(2, w - 20), 3.5).fill({ color: ORANGE, alpha: 0.95 });
  diamond(g, 10, 10, 2.8, ORANGE, 0.8);
}

// ------------------------------------------------------------ ícones
// Glifos vetoriais desenhados por código, silhueta cheia em dois
// tons (cor + acento), grade 24x24 centrada em (x, y). Emoji que
// chega no rótulo vira ícone; nunca aparece como texto solto.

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

/** Desenha o ícone centrado em (x, y) ocupando `size` px. Não limpa. */
export function drawUiIcon(
  g: Graphics, name: UiIconName, x: number, y: number, size: number,
  opts: UiIconOptions = {},
): void {
  const u = Math.max(8, size) / 24;
  const c = opts.color ?? CREAM;
  const a = opts.accent ?? ORANGE;
  const alpha = opts.alpha ?? 1;
  const X = (v: number) => x + (v - 12) * u;
  const Y = (v: number) => y + (v - 12) * u;
  const poly = (pts: [number, number][], color = c, fa = alpha) => {
    g.poly(pts.flatMap(([px, py]) => [X(px), Y(py)])).fill({ color, alpha: fa });
  };
  const line = (pts: [number, number][], color = c, width = 2.6) => {
    g.moveTo(X(pts[0]![0]), Y(pts[0]![1]));
    for (const [px, py] of pts.slice(1)) g.lineTo(X(px), Y(py));
    g.stroke({
      width: Math.max(1.3, width * u), color, alpha,
      cap: "round", join: "round",
    });
  };
  const circ = (cx: number, cy: number, r: number, color = c, fa = alpha) => {
    g.circle(X(cx), Y(cy), Math.max(1, r * u)).fill({ color, alpha: fa });
  };
  const ring = (cx: number, cy: number, r: number, color = c, width = 2.6) => {
    g.circle(X(cx), Y(cy), Math.max(1.5, r * u))
      .stroke({ width: Math.max(1.3, width * u), color, alpha });
  };
  const box = (bx: number, by: number, bw: number, bh: number,
    color = c, fa = alpha, radius = 1.2) => {
    g.roundRect(X(bx), Y(by), bw * u, bh * u, radius * u)
      .fill({ color, alpha: fa });
  };

  switch (name) {
    case "crown":
      poly([[2.5, 19], [3.5, 7], [8.5, 12], [12, 4.5], [15.5, 12], [20.5, 7], [21.5, 19]], a);
      box(2.5, 19, 19, 2.6, a, alpha, 0.8);
      circ(12, 15.8, 1.9, c); circ(6.4, 16.4, 1.3, c); circ(17.6, 16.4, 1.3, c);
      break;
    case "play": poly([[7.5, 4.5], [20, 12], [7.5, 19.5]], c); break;
    case "pause": box(6, 4.5, 4.4, 15, c); box(13.6, 4.5, 4.4, 15, c); break;
    case "close":
      line([[5.5, 5.5], [18.5, 18.5]], c, 3.6);
      line([[18.5, 5.5], [5.5, 18.5]], c, 3.6); break;
    case "check": line([[4, 13], [9.5, 18.5], [20, 5.5]], c, 3.8); break;
    case "save":
      box(4.5, 3.5, 15, 17, c, alpha, 2);
      box(8, 3.5, 8, 6.5, a, alpha, 1); box(8, 13.5, 8, 7, a, alpha, 1);
      break;
    case "load":
      poly([[3.5, 20], [3.5, 8], [10, 8], [12.5, 5.5], [20.5, 5.5], [20.5, 20]], c);
      box(6.5, 12.5, 11, 5, a, alpha, 1); break;
    case "home": case "house": case "building":
      poly([[12, 3], [22, 11.5], [19, 11.5], [19, 21], [5, 21], [5, 11.5], [2, 11.5]], c);
      box(10, 14.5, 4.2, 6.5, a, alpha, 0.8);
      box(6.8, 12.6, 2.6, 2.6, a); box(14.6, 12.6, 2.6, 2.6, a);
      break;
    case "dice":
      box(4, 4, 16, 16, c, alpha, 3.6);
      circ(8.4, 8.4, 1.9, a); circ(15.6, 8.4, 1.9, a); circ(12, 12, 1.9, a);
      circ(8.4, 15.6, 1.9, a); circ(15.6, 15.6, 1.9, a); break;
    case "globe":
      circ(12, 12, 9, a);
      g.ellipse(X(12), Y(12), 4.2 * u, 9 * u)
        .stroke({ width: Math.max(1.2, 2 * u), color: c, alpha });
      line([[3.2, 12], [20.8, 12]], c, 2);
      line([[5, 6.8], [19, 6.8]], c, 1.7); line([[5, 17.2], [19, 17.2]], c, 1.7);
      break;
    case "person":
      circ(12, 7.6, 4.2, c);
      poly([[4.5, 21], [6, 14.8], [18, 14.8], [19.5, 21]], c);
      poly([[10.6, 14.8], [13.4, 14.8], [12, 18.4]], a); break;
    case "people":
      circ(8.6, 8.8, 3.6, c); circ(16.8, 9.8, 3, a);
      poly([[2.8, 20.5], [4.4, 15], [12.8, 15], [14.4, 20.5]], c);
      poly([[13.4, 20.5], [15, 15.8], [20, 15.8], [21.4, 20.5]], a); break;
    case "target":
      circ(12, 12, 9, c); circ(12, 12, 6, a); circ(12, 12, 3, c);
      circ(12, 12, 1.4, a); break;
    case "sunrise":
      poly([[5, 19], [7, 12.5], [17, 12.5], [19, 19]], a);
      line([[2.5, 19.5], [21.5, 19.5]], c, 2.8);
      line([[12, 3.5], [12, 7]], a, 2.8); line([[4, 6.5], [6.4, 9]], a, 2.8);
      line([[20, 6.5], [17.6, 9]], a, 2.8);
      line([[5.5, 22], [9, 22]], c, 2.2); line([[15, 22], [18.5, 22]], c, 2.2);
      break;
    case "sun": case "weather":
      circ(12, 12, 5, a);
      for (let i = 0; i < 8; i++) {
        const t = i * Math.PI / 4;
        line([[12 + Math.cos(t) * 7.2, 12 + Math.sin(t) * 7.2],
          [12 + Math.cos(t) * 10, 12 + Math.sin(t) * 10]], a, 2.8);
      }
      break;
    case "hammer":
      poly([[12.5, 2.8], [21, 6.4], [18.2, 12], [10, 8.4]], c);
      line([[12.6, 9.4], [4.6, 20.6]], a, 3.8); break;
    case "axe":
      poly([[13, 2.8], [21, 5.4], [18.6, 13], [11.6, 10.4]], c);
      line([[13.2, 8.4], [5.4, 21]], a, 3.6); break;
    case "pick":
      line([[3.5, 8], [9, 4.2], [15.5, 4.2], [20.5, 8.6]], c, 3.4);
      line([[12.2, 6], [6.8, 21]], a, 3.6); break;
    case "anvil":
      poly([[3, 7.5], [15.5, 7.5], [21, 11], [15, 13], [15, 16.5],
        [18.5, 20], [5.5, 20], [9, 16.5], [9, 13], [4.5, 11]], c);
      box(5.5, 20, 13, 1.8, a); break;
    case "map":
      poly([[3.5, 5.5], [9, 3.5], [15, 5.5], [20.5, 3.5], [20.5, 18.5],
        [15, 20.5], [9, 18.5], [3.5, 20.5]], c);
      line([[9, 3.5], [9, 18.5]], a, 2); line([[15, 5.5], [15, 20.5]], a, 2);
      circ(12, 11, 2.1, 0xc0453a); circ(12, 11, 0.9, CREAM); break;
    case "cards":
      box(8, 3.5, 11.5, 16, a, alpha, 2);
      box(4.5, 6, 11.5, 15, c, alpha, 2);
      poly([[10.2, 9], [13.4, 13.5], [10.2, 18], [7, 13.5]], a); break;
    case "menu":
      box(4, 5.6, 16, 3, c, alpha, 1.4); box(4, 10.6, 16, 3, a, alpha, 1.4);
      box(4, 15.6, 16, 3, c, alpha, 1.4); break;
    case "field": case "wheat":
      line([[12, 21.5], [12, 10]], a, 3);
      for (const dy of [0, 3.6, 7.2]) {
        poly([[12, 12.4 + dy], [5.8, 8.2 + dy], [7.2, 14 + dy]], a);
        poly([[12, 12.4 + dy], [18.2, 8.2 + dy], [16.8, 14 + dy]], a);
      }
      line([[3.5, 21.5], [20.5, 21.5]], c, 2.6); break;
    case "seed":
      line([[12, 21.5], [12, 12.5]], 0x58b368, 3);
      poly([[12, 13.5], [4.5, 13.5], [5.5, 5.5], [12, 7]], 0x58b368);
      poly([[12, 11.5], [19.5, 11.5], [18.5, 4], [12, 5.5]], 0x8fd694);
      line([[4.5, 21.5], [19.5, 21.5]], a, 2.8); break;
    case "wall":
      box(3.5, 5.5, 17, 13.5, c, alpha, 1);
      line([[3.5, 10], [20.5, 10]], a, 2); line([[3.5, 14.5], [20.5, 14.5]], a, 2);
      line([[9, 5.5], [9, 10]], a, 2); line([[15, 10], [15, 14.5]], a, 2);
      line([[9, 14.5], [9, 19]], a, 2);
      box(3.5, 19.8, 17, 1.8, a); break;
    case "demolish":
      circ(10.5, 14.5, 7, c); box(14.8, 5.8, 4.4, 3.4, a, alpha, 1);
      line([[17.4, 5.6], [19.8, 3.2]], a, 2.6);
      poly([[20.6, 1.8], [21.6, 4.6], [18.8, 4.4]], 0xf59a23);
      circ(8, 11.6, 2, 0xffffff, alpha * 0.8); break;
    case "select":
      poly([[6.5, 3], [19, 12.4], [12.8, 14], [15.6, 20.6], [11.8, 22],
        [9.2, 15.4], [5, 19]], c);
      break;
    case "road":
      poly([[8.4, 21.5], [10.8, 3.5], [14.6, 3.5], [17.6, 21.5]], c);
      line([[12.6, 6.5], [12.9, 10]], a, 2.4);
      line([[13.1, 13.5], [13.5, 17.5]], a, 2.4); break;
    case "fence": case "gate":
      for (const fx of [4.6, 10.2, 15.8]) {
        poly([[fx, 20.5], [fx, 7.4], [fx + 1.7, 4.4], [fx + 3.4, 7.4],
          [fx + 3.4, 20.5]], c);
      }
      box(3.2, 10.2, 17.6, 2.8, a, alpha, 0.8);
      box(3.2, 15.8, 17.6, 2.8, a, alpha, 0.8);
      if (name === "gate") circ(15.2, 14, 1.5, FIELD_DEEP);
      break;
    case "lock":
      box(5.5, 11, 13, 9.5, a, alpha, 2);
      g.arc(X(12), Y(11), 4.4 * u, Math.PI, 0)
        .stroke({ width: Math.max(1.5, 3 * u), color: c, alpha });
      circ(12, 15.2, 1.9, FIELD_DEEP);
      box(11.2, 15.2, 1.6, 3, FIELD_DEEP); break;
    case "coin":
      circ(12, 12, 8.6, a);
      ring(12, 12, 6, shade(a, 0.55), 2);
      poly([[12, 7.6], [14.6, 12], [12, 16.4], [9.4, 12]], shade(a, 0.62));
      break;
    case "food":
      poly([[4.5, 15.5], [5.5, 10], [10, 6.8], [15, 6.8], [19, 10],
        [19.8, 15.5], [17, 18.6], [7, 18.6]], a);
      line([[8.8, 10.6], [11, 13.4]], shade(a, 0.55), 2.2);
      line([[13.4, 10.2], [15.6, 13]], shade(a, 0.55), 2.2); break;
    case "wood":
      box(3.5, 14.2, 17, 5.4, 0xa06a38, alpha, 2.6);
      box(5.5, 8.4, 15, 5.4, 0xc98d55, alpha, 2.6);
      circ(6.8, 16.9, 2, 0xe8c493); circ(8.8, 11.1, 1.9, 0xe8c493);
      circ(6.8, 16.9, 0.9, 0xa06a38); circ(8.8, 11.1, 0.85, 0xa06a38); break;
    case "stone":
      poly([[4.5, 18.5], [6.6, 9], [12, 4.8], [18, 7.6], [20, 18.5]], c);
      poly([[6.6, 9], [12.6, 12.4], [10, 18.5], [4.5, 18.5]], shade(c, 0.72));
      break;
    case "iron":
      poly([[5.5, 18.5], [7.6, 8], [14, 4.8], [19.2, 10], [17.4, 18.5]], 0xc9d4dc);
      poly([[7.6, 8], [13, 12.4], [10, 18.5], [5.5, 18.5]], 0x8fa3b0);
      circ(14.6, 13.4, 1.5, a); break;
    case "heart":
      poly([[12, 20.6], [4.8, 13.8], [3.8, 8.6], [6.8, 5.2], [12, 7.8],
        [17.2, 5.2], [20.2, 8.6], [19.2, 13.8]], 0xe06a7a);
      circ(8.4, 9.6, 1.7, 0xffffff, alpha * 0.55); break;
    case "scroll":
      box(7, 3.8, 11, 16.4, c, alpha, 2);
      circ(7, 4.2, 2.2, a); circ(18, 19.8, 2.2, a);
      line([[10, 8.8], [15, 8.8]], a, 2.2); line([[10, 12.2], [15, 12.2]], a, 2.2);
      line([[10, 15.6], [13.4, 15.6]], a, 2.2); break;
    case "gear":
      for (let i = 0; i < 8; i++) {
        const t = i * Math.PI / 4;
        line([[12 + Math.cos(t) * 5.6, 12 + Math.sin(t) * 5.6],
          [12 + Math.cos(t) * 9.4, 12 + Math.sin(t) * 9.4]], c, 3.6);
      }
      circ(12, 12, 5.4, c); circ(12, 12, 2.6, a); break;
    case "camera":
      box(3.5, 8, 17, 11.5, c, alpha, 2.2);
      box(8.8, 5, 6.4, 3.6, c, alpha, 1.2);
      circ(12, 13.8, 3.9, a); circ(12, 13.8, 2, FIELD_DEEP);
      circ(17.8, 10.6, 1.1, a); break;
    case "compass":
      circ(12, 12, 9, c);
      poly([[16.4, 7.6], [13.6, 13.6], [7.6, 16.4], [10.4, 10.4]], a);
      circ(12, 12, 1.6, c); break;
    case "download":
      line([[12, 3.5], [12, 15]], c, 3.6);
      line([[6.6, 10.4], [12, 16.2], [17.4, 10.4]], c, 3.6);
      box(4.5, 19.4, 15, 2.6, a); break;
    case "upload":
      line([[12, 16.5], [12, 5]], c, 3.6);
      line([[6.6, 9.6], [12, 3.8], [17.4, 9.6]], c, 3.6);
      box(4.5, 19.4, 15, 2.6, a); break;
    case "sword":
      line([[5.6, 18.4], [16.8, 7.2]], c, 3.8);
      poly([[15.2, 3.6], [20.6, 3.6], [20.6, 9]], c);
      line([[4.6, 13.8], [10.2, 19.4]], a, 3.4);
      circ(4.8, 19.6, 1.8, a); break;
    case "shield":
      poly([[12, 3], [19.6, 5.8], [19, 13], [12, 21], [5, 13], [4.4, 5.8]], c);
      poly([[12, 6.2], [16.6, 7.9], [16.2, 12.6], [12, 17.8], [7.8, 12.6],
        [7.4, 7.9]], a);
      poly([[12, 9], [13.8, 12], [12, 15], [10.2, 12]], c); break;
    case "book":
      poly([[12, 6.2], [8, 4.6], [4.2, 5.2], [4.2, 19.4], [8, 18.8], [12, 20.4]], c);
      poly([[12, 6.2], [16, 4.6], [19.8, 5.2], [19.8, 19.4], [16, 18.8],
        [12, 20.4]], a);
      line([[12, 6.2], [12, 20.4]], FIELD_DEEP, 2); break;
    case "star":
      g.star(X(12), Y(12), 5, 9.6 * u, 4.4 * u, -Math.PI / 2)
        .fill({ color: a, alpha });
      break;
    case "plus":
      box(10.2, 4.5, 3.6, 15, c, alpha, 1.4);
      box(4.5, 10.2, 15, 3.6, c, alpha, 1.4); break;
    case "arrow-left":
      line([[20, 12], [6.5, 12]], c, 3.6);
      line([[11.4, 5.6], [5, 12], [11.4, 18.4]], c, 3.6); break;
    case "arrow-right":
      line([[4, 12], [17.5, 12]], c, 3.6);
      line([[12.6, 5.6], [19, 12], [12.6, 18.4]], c, 3.6); break;
    case "info":
      circ(12, 12, 9, c); circ(12, 7.8, 1.9, a);
      box(10.6, 11, 2.8, 6.4, a, alpha, 1.2); break;
    case "warning":
      poly([[12, 3.4], [21.6, 20.4], [2.4, 20.4]], 0xe8a33c);
      box(10.8, 9.6, 2.4, 6, FIELD_DEEP, alpha, 1);
      circ(12, 18, 1.5, FIELD_DEEP); break;
    case "market": case "basket":
      poly([[4.6, 10], [19.4, 10], [17.8, 20.6], [6.2, 20.6]], a);
      line([[8, 10], [10.2, 4.6], [13.8, 4.6], [16, 10]], c, 2.8);
      line([[7.6, 14.2], [16.4, 14.2]], shade(a, 0.55), 2.2);
      line([[8.4, 17.6], [15.6, 17.6]], shade(a, 0.55), 2.2); break;
    case "tree":
      poly([[12, 2.6], [18.4, 11], [15.2, 11], [20, 17.4], [4, 17.4],
        [8.8, 11], [5.6, 11]], 0x4da653);
      box(10.7, 17.4, 2.6, 4.2, 0x8a5a2b, alpha, 0.7); break;
    case "fish":
      poly([[2.8, 12], [9, 6.2], [15.6, 6.8], [19, 12], [15.6, 17.2],
        [9, 17.8]], 0x7fc4d8);
      poly([[15.6, 6.8], [20.6, 4.2], [20, 12], [20.6, 19.8], [15.6, 17.2]], a);
      circ(7.8, 11, 1.5, FIELD_DEEP); break;
    case "cow":
      box(5.6, 7.6, 12.8, 10.6, c, alpha, 3.2);
      poly([[5.8, 8], [2.8, 4.6], [8.4, 5.8]], a);
      poly([[18.2, 8], [21.2, 4.6], [15.6, 5.8]], a);
      circ(9, 11.8, 1.4, FIELD_DEEP); circ(15, 11.8, 1.4, FIELD_DEEP);
      box(8.8, 14.8, 6.4, 3.8, 0xe8a7b8, alpha, 1.8);
      circ(10.6, 16.7, 0.9, FIELD_DEEP); circ(13.4, 16.7, 0.9, FIELD_DEEP);
      break;
    case "sparkle":
      poly([[12, 2.4], [14.2, 9.8], [21.6, 12], [14.2, 14.2], [12, 21.6],
        [9.8, 14.2], [2.4, 12], [9.8, 9.8]], a);
      circ(12, 12, 1.8, c); break;
    case "sound":
      poly([[3.6, 9.8], [8, 9.8], [14.4, 5], [14.4, 19], [8, 14.2], [3.6, 14.2]], c);
      g.arc(X(15.4), Y(12), 4.4 * u, -0.95, 0.95)
        .stroke({ width: Math.max(1.3, 2.6 * u), color: a, alpha });
      g.arc(X(15.4), Y(12), 7.4 * u, -0.95, 0.95)
        .stroke({ width: Math.max(1.3, 2.6 * u), color: a, alpha });
      break;
    case "handshake":
      poly([[2.6, 8.6], [8, 5.4], [12, 9.6], [16, 5.4], [21.4, 8.6],
        [17.2, 16.4], [12, 19.6], [6.8, 16.4]], c);
      line([[7.8, 13.2], [12, 16.8], [16.2, 13.2]], a, 2.6); break;
    case "gift":
      box(4.6, 10.4, 14.8, 10, a, alpha, 1.4);
      box(3.6, 6.8, 16.8, 4.2, c, alpha, 1.2);
      box(10.8, 6.8, 2.4, 13.6, c);
      ring(8.8, 5, 2.4, c, 2.2); ring(15.2, 5, 2.4, c, 2.2); break;
    case "dove":
      poly([[4.6, 15.4], [9.8, 7.8], [15.8, 5.6], [19.4, 8.8], [16, 11],
        [17.2, 16.4], [11, 19.4], [5.8, 18.4]], c);
      circ(16.6, 8.4, 1.3, FIELD_DEEP);
      line([[7.8, 13.4], [13.2, 11.2]], a, 2.4); break;
    case "flask":
      box(9.4, 3.4, 5.2, 2.4, c, alpha, 1);
      line([[10.8, 5.8], [10.8, 9.4], [5.8, 19.6], [18.2, 19.6],
        [13.2, 9.4], [13.2, 5.8]], c, 2.8);
      poly([[8.2, 15.2], [15.8, 15.2], [17.8, 19.6], [6.2, 19.6]], 0x58b368);
      circ(11, 17.2, 1.2, CREAM, alpha * 0.8); break;
    case "scale":
      line([[12, 4], [12, 19]], c, 3); line([[4.6, 7], [19.4, 7]], c, 2.8);
      circ(12, 4.4, 1.9, a);
      poly([[4.6, 7], [1.8, 13.4], [7.4, 13.4]], a);
      poly([[19.4, 7], [16.6, 13.4], [22.2, 13.4]], a);
      box(7.6, 19.6, 8.8, 2.2, c); break;
    case "candle":
      box(8.8, 11.4, 6.4, 9.2, c, alpha, 1.4);
      poly([[12, 2.6], [14.8, 7], [12, 10.6], [9.2, 7]], 0xf2c14e);
      box(7, 20.6, 10, 1.8, a); break;
    case "cap":
      poly([[12, 5.6], [21.6, 10.2], [12, 14.8], [2.4, 10.2]], c);
      poly([[7, 12.6], [17, 12.6], [17, 17.8], [7, 17.8]], a);
      line([[19.4, 11.4], [19.4, 16.6]], a, 2.6);
      circ(19.4, 17.8, 1.5, a); break;
    case "flag":
      box(5.2, 3.4, 2.6, 17.6, c, alpha, 1);
      poly([[7.8, 4.2], [19.6, 7.2], [7.8, 11.4]], a); break;
    case "clock":
      circ(12, 12, 9, c);
      line([[12, 7], [12, 12], [16.2, 14.6]], a, 3);
      circ(12, 12, 1.6, a); break;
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
  "💰": "coin", "📒": "book", "↔": "arrow-right", "↩": "arrow-left",
  "⬜": "info",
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

const ICON_NAMES = new Set<string>([
  "crown", "play", "pause", "close", "check", "save", "load", "home",
  "dice", "globe", "person", "people", "target", "sunrise", "hammer",
  "map", "cards", "menu", "field", "wall", "demolish", "select",
  "road", "fence", "gate", "lock", "coin", "food", "wood", "stone",
  "iron", "seed", "heart", "scroll", "gear", "camera", "compass",
  "download", "upload", "sword", "shield", "book", "star", "plus",
  "arrow-left", "arrow-right", "info", "warning", "house", "market",
  "tree", "fish", "cow", "sun", "sparkle", "sound", "handshake",
  "gift", "dove", "flask", "scale", "candle", "axe", "pick", "anvil",
  "cap", "building", "flag", "clock", "weather", "basket", "wheat",
]);

/** Ícone de um recurso pelo nome (pt/en), ou null se desconhecido. */
export function resourceIconName(resource: unknown): UiIconName | null {
  if (typeof resource !== "string") return null;
  const key = resource.toLowerCase();
  const map: [RegExp, UiIconName][] = [
    [/ouro|gold|moeda|coin|dinheiro/, "coin"],
    [/comida|alimento|food|pão|pao|trigo/, "food"],
    [/madeira|wood|lenha|tábua|tabua/, "wood"],
    [/pedra|stone|rocha/, "stone"],
    [/ferro|iron|minério|minerio|aço|aco/, "iron"],
    [/semente|seed|muda/, "seed"],
    [/popula|people|morador|habitante|povo/, "people"],
    [/esperança|esperanca|hope|aprovação|aprovacao|saúde|saude/, "heart"],
    [/peixe|fish/, "fish"],
    [/gado|rebanho|cow|animal/, "cow"],
    [/árvore|arvore|tree|floresta/, "tree"],
  ];
  for (const [re, icon] of map) if (re.test(key)) return icon;
  return null;
}

/** Ícone semântico de um nó (emoji do rótulo, id, ação ou palavras). */
export function iconForUiNode(node: UiNode): UiIconName | null {
  const label = typeof node.label === "string" ? node.label : "";
  const args = rec(node.args);
  if (typeof args.icon === "string" && ICON_NAMES.has(args.icon)) {
    return args.icon as UiIconName;
  }
  const fromEmoji = iconFromText(label);
  // Cadeado é selo de estado, não identidade: prédio travado mantém
  // o ícone de prédio e ganha o cadeado como selo à direita.
  if (fromEmoji && fromEmoji !== "lock") return fromEmoji;
  const resourceIcon = resourceIconName(args.resource)
    ?? (String(node.id ?? "").startsWith("resource-")
      ? resourceIconName(String(node.id).slice("resource-".length))
      : null);
  if (resourceIcon) return resourceIcon;
  const key = [
    node.id ?? "", node.action ?? "",
    typeof args.tool === "string" ? args.tool : "",
    typeof args.type === "string" ? args.type : "",
    typeof args.screen === "string" ? args.screen : "",
  ].join(" ").toLowerCase();
  const byKey: [RegExp, UiIconName][] = [
    [/close|fechar|cancel/, "close"],
    [/continue|continuar/, "play"],
    [/create|fundar/, "crown"],
    [/load|carregar/, "load"],
    [/export/, "download"],
    [/import/, "upload"],
    [/save|salvar/, "save"],
    [/home|inicio|início/, "home"],
    [/dice|random/, "dice"],
    [/tab-build|menu-tab-build|hammer/, "hammer"],
    [/tab-kingdom|menu-tab-kingdom/, "crown"],
    [/tab-world|menu-tab-world/, "map"],
    [/tab-cards|menu-tab-cards/, "cards"],
    [/hud-settings|settings|config/, "gear"],
    [/tab-more|menu-tab-more/, "menu"],
    [/next-step|objective|objetivo/, "target"],
    [/found_daughter|daughter/, "building"],
    [/border_post|posto/, "flag"],
    [/fence-gate|gate/, "gate"],
    [/field/, "field"],
    [/wall/, "wall"],
    [/demolish/, "demolish"],
    [/road/, "road"],
    [/fence/, "fence"],
    [/select/, "select"],
    [/build-card-(campo|field|plantacao|plantação)/, "field"],
    [/build-card-(cerca|fence|curral)/, "fence"],
    [/build-card-(muralha|wall|torre)/, "wall"],
    [/build-card-(mercado|market|armazem|armazém)/, "market"],
    [/build-card-(forja|ferraria|oficina)/, "anvil"],
    [/build-card-(quartel|treinamento)/, "sword"],
    [/build-card-(templo)/, "candle"],
    [/build-card-(escola|biblioteca)/, "book"],
    [/build-card-(celeiro)/, "basket"],
    [/build-card-(estrada|road)/, "road"],
    [/caption-kingdom/, "crown"],
    [/caption-king/, "person"],
    [/caption-seed/, "globe"],
    [/home-card/, "crown"],
    [/home-objective/, "target"],
    [/photo|foto/, "camera"],
    [/subtitle/, "sunrise"],
    [/speed-0|pause/, "pause"],
    [/build/, "house"],
  ];
  for (const [re, icon] of byKey) if (re.test(key)) return icon;
  const text = cleanUiLabel(label).toLowerCase();
  const byText: [RegExp, UiIconName][] = [
    [/muralha|muro/, "wall"],
    [/curral|cercado|rebanho|animal/, "cow"],
    [/mercado|comerciar|vender|comprar|economia/, "market"],
    [/soldado|recrutar|quartel|treinamento/, "sword"],
    [/pesquisa|biblioteca|escola/, "book"],
    [/lei|resumo|crônica|objetivo/, "scroll"],
    [/imposto|ouro|moeda|empréstimo|dívida/, "coin"],
    [/população|morador|contratar|povo|família/, "people"],
    [/esperança|aprovação|saúde|hospital/, "heart"],
    [/território|mapa|minimapa|batedor/, "compass"],
    [/clima|estação|chuva|sol/, "weather"],
    [/foto/, "camera"],
    [/configura|ajustes|opções|opcoes/, "gear"],
    [/salvar/, "save"],
    [/carregar/, "load"],
    [/^(casa|poço|barril|cisterna|pátio|cabana|pedreira|serraria|taverna|celeiro|armazém|templo|oficina|canais|aqueduto|estufa|moinho|porto|queijaria|torre|forja|ferraria|padaria|cervejaria|tecelagem|farol|espantalho|composteira|colmeia|praça|posto|centro)/, "house"],
  ];
  for (const [re, icon] of byText) if (re.test(text)) return icon;
  return fromEmoji;
}

/**
 * Medalão circular recessado com anel: onde o ícone mora nas
 * linhas, na missão, no toast e no card do save.
 */
function drawMedallion(g: Graphics, icon: UiIconName, cx: number, cy: number,
  d: number, opts: {
    active?: boolean; danger?: boolean; disabled?: boolean;
    completed?: boolean; onAmber?: boolean;
  } = {}): void {
  const r = d / 2;
  g.circle(cx, cy + 1.5, r).fill({ color: 0x000000, alpha: 0.4 });
  g.circle(cx, cy, r).fill({
    color: opts.onAmber ? 0x8a5208
      : opts.completed ? 0x1d3a24
        : opts.danger ? 0x3d1a14
          : opts.active ? 0x3a2a10 : 0x141926,
    alpha: opts.disabled ? 0.7 : 0.97,
  });
  g.circle(cx, cy, r - 1).stroke({
    width: opts.active || opts.completed ? 2.6 : 1.8,
    color: opts.completed ? GREEN_HI
      : opts.active ? ORANGE : opts.danger ? DANGER_HI : FRAME_HI,
    alpha: opts.disabled ? 0.5 : 0.95,
  });
  g.circle(cx, cy, r - 4.5).stroke({
    width: 1, color: 0xffffff, alpha: opts.disabled ? 0.05 : 0.12,
  });
  drawUiIcon(g, icon, cx, cy, d * 0.68, {
    color: opts.disabled ? FAINT : opts.onAmber ? 0xffe9c4 : CREAM,
    accent: opts.disabled ? 0x8a6a3a : opts.completed ? GREEN_HI : ORANGE,
    alpha: opts.disabled ? 0.75 : 1,
  });
}

// ------------------------------------------------------------- texto
function makeText(): Text {
  const t = new Text({
    text: "",
    resolution: 2,
    style: {
      fontFamily: FONT,
      fontSize: 15,
      fontWeight: "700",
      fill: CREAM,
      align: "center",
      wordWrap: true,
      breakWords: false,
      dropShadow: {
        color: 0x000000, alpha: 0.6, blur: 2, distance: 1,
        angle: Math.PI / 4,
      },
    },
  });
  t.anchor.set(0.5);
  return t;
}

/**
 * Encolhe a fonte e quebra entre palavras até caber em w x h.
 * Nunca quebra no meio da palavra e nunca corta: no caso extremo
 * escala o texto inteiro para dentro da caixa.
 */
function fitText(t: Text, label: string, w: number, h: number,
  baseSize: number): void {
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

function setTextStyle(t: Text, fill: number, weight: string,
  align: "left" | "center" | "right", letterSpacing = 0): void {
  t.style.fill = fill;
  t.style.fontFamily = FONT;
  t.style.fontWeight = weight as "700";
  t.style.align = align;
  t.style.letterSpacing = letterSpacing;
  t.style.stroke = { color: 0x000000, width: 0, alpha: 0 };
  t.style.dropShadow = {
    color: 0x000000, alpha: 0.65, blur: 1, distance: 1,
    angle: Math.PI / 4,
  };
  t.anchor.set(align === "left" ? 0 : align === "right" ? 1 : 0.5, 0.5);
}

// ------------------------------------------- classificação dos nós
// Convenções de id/style/args que o Rust pode usar; tudo opcional,
// nó sem nenhuma delas desenha como antes.

function styleNameOf(node: UiNode): string {
  return styleOf(node).name.toLowerCase();
}

/** Card de construção da doca inferior (build-card-*). */
export function isBuildCardNode(node: UiNode): boolean {
  const id = String(node.id ?? "");
  const args = rec(node.args);
  return id === "build-card" || id.startsWith("build-card-")
    || styleNameOf(node).includes("build-card")
    || args.kind === "build-card" || args.type === "build-card";
}

/** Chip individual de recurso da barra de recursos (resource-*). */
export function isResourceChipNode(node: UiNode): boolean {
  const id = String(node.id ?? "");
  const args = rec(node.args);
  if (id === "hud-resources" || id === "resource-bar") return false;
  return id.startsWith("resource-") || id.startsWith("hud-resource-")
    || styleNameOf(node).includes("resource-chip")
    || styleNameOf(node).includes("resource")
    || (typeof args.resource === "string" && args.value !== undefined);
}

/** Painel lateral (não é modal de tela cheia). */
export function isSidePanelNode(node: UiNode): boolean {
  const id = String(node.id ?? "");
  const args = rec(node.args);
  return id === "side-panel" || id.startsWith("side-panel-")
    || id.endsWith("-side-panel")
    || styleNameOf(node).includes("side-panel")
    || args.panel === "side" || args.side !== undefined;
}

/** Doca inferior de construção. */
export function isBuildDockNode(node: UiNode): boolean {
  const id = String(node.id ?? "");
  return id === "build-dock" || id.startsWith("build-dock-")
    || id === "dock-build" || styleNameOf(node).includes("build-dock");
}

/** Barra de recursos em uma linha. */
export function isResourceBarNode(node: UiNode): boolean {
  const id = String(node.id ?? "");
  return id === "hud-resources" || id === "resource-bar"
    || id === "hud-resource-bar"
    || styleNameOf(node).includes("resource-bar");
}

/**
 * Camadas (z): painéis/HUD embaixo, barra de recursos acima do HUD,
 * hotbar, doca de construção e cards, seleção, véu modal cobrindo
 * HUD/mapa, fundo do painel lateral sobre o véu mas sob os filhos,
 * menu/filhos, tooltip flutuante por cima de tudo. O índice só
 * desempata dentro da camada (nunca invade a camada seguinte).
 */
export function layerOf(node: UiNode, index: number): number {
  const id = String(node.id ?? "");
  const tie = Math.min(Math.max(index, 0), 99) / 100;
  if (id === "modal-backdrop") return 400;
  if (id === "tooltip" || id.startsWith("tooltip-")
    || styleNameOf(node).includes("tooltip")) return 1200 + tie;
  if (isSidePanelNode(node)) {
    // Fundo do painel sob os filhos; filhos sobre o menu comum.
    return node.kind === "panel" ? 470 + tie : 560 + tie;
  }
  if (id === "menu" || id.startsWith("menu-") || id.startsWith("row-")
    || id.startsWith("page-")) return 500 + tie;
  if (id === "selection" || id.startsWith("selection-")) return 360 + tie;
  if (isBuildCardNode(node)) return 345 + tie;
  if (isBuildDockNode(node)) return node.kind === "panel" ? 330 + tie : 345 + tie;
  if (id === "dock" || id.startsWith("tab-")) return 300 + tie;
  if (isResourceChipNode(node)) return 190 + tie;
  if (isResourceBarNode(node)) return node.kind === "panel" ? 175 + tie : 185 + tie;
  if (node.kind === "panel") return 10 + tie;
  return 100 + tie;
}

// ------------------------------------------------- tooltip / badge
export interface TooltipText { title: string; body: string }

const RESOURCE_NAMES: Record<string, string> = {
  gold: "Ouro", ouro: "Ouro", coin: "Ouro", coins: "Ouro",
  food: "Comida", comida: "Comida", alimento: "Comida",
  wood: "Madeira", madeira: "Madeira",
  stone: "Pedra", pedra: "Pedra",
  iron: "Ferro", ferro: "Ferro",
  seed: "Sementes", seeds: "Sementes", sementes: "Sementes",
  population: "População", populacao: "População",
  "população": "População", people: "População",
  hope: "Esperança", esperanca: "Esperança", "esperança": "Esperança",
  approval: "Aprovação", "aprovação": "Aprovação",
};

/** Nome exibível de um recurso ("gold" -> "Ouro"). */
export function resourceDisplayName(resource: unknown): string {
  if (typeof resource !== "string" || !resource.trim()) return "Recurso";
  const key = resource.trim().toLowerCase();
  return RESOURCE_NAMES[key]
    ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/** Número curto pt-BR: 1200 -> "1.200", 3.5 -> "3,5". */
export function formatUiNumber(v: unknown): string {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return "";
  const rounded = Math.abs(n) >= 100 ? Math.round(n)
    : Math.round(n * 10) / 10;
  return rounded.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

function signedRate(rate: unknown): string {
  const n = typeof rate === "number" ? rate : Number(rate);
  if (!Number.isFinite(n) || n === 0) return "0";
  return `${n > 0 ? "+" : "−"}${formatUiNumber(Math.abs(n))}`;
}

/**
 * Custo legível de args.cost: string pronta, número (ouro), mapa
 * {madeira: 30, pedra: 5} ou lista [{resource, amount}] / pares.
 * "" quando não há custo.
 */
export function costTextForNode(node: UiNode): string {
  return costText(rec(node.args).cost);
}

export function costText(cost: unknown): string {
  if (typeof cost === "string") return cleanUiLabel(cost);
  if (typeof cost === "number" && cost > 0) {
    return `${formatUiNumber(cost)} ouro`;
  }
  const parts: string[] = [];
  const push = (resource: unknown, amount: unknown) => {
    const n = typeof amount === "number" ? amount : Number(amount);
    if (Number.isFinite(n) && n > 0) {
      parts.push(`${formatUiNumber(n)} ${resourceDisplayName(resource).toLowerCase()}`);
    }
  };
  if (Array.isArray(cost)) {
    for (const entry of cost) {
      if (Array.isArray(entry)) push(entry[0], entry[1]);
      else {
        const e = rec(entry);
        push(e.resource ?? e.name ?? e.id, e.amount ?? e.value ?? e.qty);
      }
    }
  } else if (cost && typeof cost === "object") {
    for (const [k, v] of Object.entries(cost as Record<string, unknown>)) {
      push(k, v);
    }
  }
  return parts.join(" · ");
}

/** Badge numérico de args.badge (> 0); 0 = sem badge. */
export function badgeCountForNode(node: UiNode): number {
  const badge = rec(node.args).badge;
  const n = typeof badge === "number" ? badge
    : typeof badge === "string" ? Number(badge) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function tooltipParts(raw: unknown): TooltipText | null {
  if (typeof raw === "string" && raw.trim()) {
    const text = cleanUiLabel(raw);
    const nl = text.indexOf("\n");
    if (nl > 0) {
      return {
        title: text.slice(0, nl).trim(),
        body: text.slice(nl + 1).trim(),
      };
    }
    return { title: "", body: text };
  }
  const o = rec(raw);
  const pick = (keys: string[]) => keys
    .map((k) => o[k])
    .find((v) => typeof v === "string" && v.trim()) as string | undefined;
  const title = pick(["title", "name", "label"]) ?? "";
  const body = pick(["body", "text", "desc", "description", "hint"]) ?? "";
  if (!title && !body) return null;
  return { title: cleanUiLabel(title), body: cleanUiLabel(body) };
}

/**
 * Tooltip de um nó, ou null. Fontes, nesta ordem: args.tooltip
 * (string ou {title, body}); chip de recurso (args.resource/value/
 * rate/cap/full vira taxa/estoque); card de construção (subtitle/
 * desc + custo). Título cai para o rótulo limpo do nó.
 */
export function tooltipTextForNode(node: UiNode): TooltipText | null {
  const args = rec(node.args);
  const label = cleanUiLabel(typeof node.label === "string" ? node.label : "");
  const explicit = tooltipParts(args.tooltip);
  let title = explicit?.title ?? "";
  let body = explicit?.body ?? "";

  if (isResourceChipNode(node) || typeof args.resource === "string") {
    title = title || resourceDisplayName(args.resource);
    if (!body) {
      const lines: string[] = [];
      const value = formatUiNumber(args.value)
        || (/\d/.test(label) ? label : "");
      const cap = formatUiNumber(args.cap);
      if (value) lines.push(`Estoque: ${value}${cap ? `/${cap}` : ""}`);
      if (args.rate !== undefined) lines.push(`Taxa: ${signedRate(args.rate)}`);
      if (args.full === true) lines.push("Estoque cheio");
      body = lines.join("\n");
    }
  }

  if (isBuildCardNode(node) || args.cost !== undefined) {
    title = title || label;
    const desc = typeof args.subtitle === "string" ? cleanUiLabel(args.subtitle)
      : typeof args.desc === "string" ? cleanUiLabel(args.desc)
        : typeof args.description === "string"
          ? cleanUiLabel(args.description) : "";
    const cost = costText(args.cost);
    const extra: string[] = [];
    if (desc && desc !== body && !body.includes(desc)) extra.push(desc);
    if (cost && !body.includes(cost)) extra.push(`Custo: ${cost}`);
    if (args.affordable === false || args.canAfford === false) {
      extra.push("Recursos insuficientes");
    }
    if (extra.length) body = [body, ...extra].filter(Boolean).join("\n");
  }

  if (!title && !body) return null;
  if (!title) title = label;
  if (title && body === title) body = "";
  return { title, body };
}

// ---------------------------------------------------------- recompensa

function isCompletedNode(node: UiNode, styleName: string): boolean {
  const args = rec(node.args);
  if (args.completed === true || args.done === true
    || args.reward !== undefined || args.loot !== undefined) return true;
  if (/completed|done|reward|loot|conclu/.test(styleName)) return true;
  const label = typeof node.label === "string" ? node.label : "";
  return label.includes("✓") && node.enabled === false
    && (node.action === "noop" || node.action === undefined);
}

function barFraction(node: UiNode, obj: StyleObj, label: string): number {
  const args = rec(node.args);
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
  return Number.isFinite(value) && Number.isFinite(max) && max > 0
    ? clamp(value / max, 0, 1) : 0;
}

// --------------------------------------------------------------- item
interface ResourceSegment {
  x: number; w: number; tip: TooltipText;
}

interface UiItem {
  root: Container;
  bg: Graphics;
  icon: Graphics;
  extra: Container;
  text: Text;
  subText: Text;
  badgeText: Text;
  sig: string;
  node: UiNode;
  hit: Rectangle;
  hover: boolean;
  pressed: boolean;
  lastIndex: number;
  /** Retângulo desenhado (px da viewport), p/ ancorar o tooltip. */
  x: number; y: number; w: number; h: number;
  /** Segmentos da barra de recursos (tooltip por recurso). */
  segments: ResourceSegment[];
  pointerType: string;
  pressAt: number;
  pressX: number;
  pressY: number;
  /** Toque longo mostrou tooltip: soltar não dispara a ação. */
  longPressConsumed: boolean;
}

interface ToastMsg { msg: string; loot: boolean; icon: UiIconName }

export interface FloatTextOptions {
  /** Tamanho da fonte (px). Padrão 20. */
  size?: number;
  /** Duração total (ms), 600–3000. Padrão 1400. */
  duration?: number;
}

interface FloatMsg {
  text: Text;
  start: number;
  x: number;
  y: number;
  drift: number;
  duration: number;
}

export class RewriteUi {
  readonly container = new Container();
  private items = new Map<string, UiItem>();
  private closeBtn: UiItem | null = null;
  private missionBox = new Container();
  private missionBg = new Graphics();
  private missionText = makeText();
  private missionSub = makeText();
  private missionSig = "";
  private toastBox = new Container();
  private toastBg = new Graphics();
  private toastFx = new Graphics();
  private toastText = makeText();
  private toastQueue: ToastMsg[] = [];
  private toastCurrent: ToastMsg | null = null;
  private toastUntil = 0;
  private toastStart = 0;
  private toastBaseX = 0;
  private toastSig = "";
  private tooltipBox = new Container();
  private tooltipBg = new Graphics();
  private tooltipTitle = makeText();
  private tooltipBody = makeText();
  private tooltipItem: UiItem | null = null;
  private tooltipSegment: ResourceSegment | null = null;
  private tooltipShowAt = 0;
  private tooltipTrigger: "hover" | "longpress" = "hover";
  private tooltipShownAt = 0;
  private tooltipBaseY = 0;
  private tooltipSig = "";
  private floatsBox = new Container();
  private floats: FloatMsg[] = [];
  private floatSeq = 0;
  private hasSidePanel = false;
  private viewport: ViewportInfo = {
    w: 390, h: 844, dpr: 2, mobile: true, tablet: false,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  private screen = "home";

  constructor(private onAction: (action: string, args: unknown) => void) {
    this.container.sortableChildren = true;
    this.missionBox.zIndex = 900;
    this.missionBox.visible = false;
    this.missionBox.eventMode = "none";
    this.missionBox.addChild(this.missionBg, this.missionText, this.missionSub);
    this.toastBox.zIndex = 1000;
    this.toastBox.visible = false;
    this.toastBox.eventMode = "none";
    this.toastBox.addChild(this.toastBg, this.toastFx, this.toastText);
    this.floatsBox.zIndex = 1100;
    this.floatsBox.eventMode = "none";
    this.tooltipBox.zIndex = 1200;
    this.tooltipBox.visible = false;
    this.tooltipBox.eventMode = "none";
    this.tooltipBox.addChild(
      this.tooltipBg, this.tooltipTitle, this.tooltipBody);
    this.container.addChild(
      this.missionBox, this.toastBox, this.floatsBox, this.tooltipBox);
  }

  /** true se o ponto cai num botão/campo (câmera não arrasta por cima). */
  hitTest(x: number, y: number): boolean {
    for (const item of this.items.values()) {
      if ((item.node.kind === "button"
        || String(item.node.id).startsWith("field-")
        || isResourceChipNode(item.node) || isResourceBarNode(item.node))
        && item.root.visible && item.hit.contains(x, y)) return true;
    }
    return !!(this.closeBtn?.root.visible
      && this.closeBtn.hit.contains(x, y));
  }

  setNodes(nodes: UiNode[], viewport: ViewportInfo, meta: UiMeta): void {
    this.viewport = viewport;
    this.screen = meta.screen;
    this.hasSidePanel = nodes.some(
      (n) => n && typeof n === "object" && isSidePanelNode(n));
    const seen = new Set<string>();
    let hasClose = false;
    nodes.forEach((node, i) => {
      if (!node || typeof node !== "object") return;
      const id = String(node.id ?? `node-${i}`);
      seen.add(id);
      const args = rec(node.args);
      if (node.action === "close_menu" || node.action === "close"
        || id.includes("close") || id === "fechar"
        || (node.action === "screen"
          && (args.screen === "home" || args.screen === "game"))) {
        hasClose = true;
      }
      this.layout(this.obtain(id), node, i);
    });
    for (const [id, item] of this.items) {
      if (!seen.has(id) && id !== "__close" && id !== "__version") {
        item.root.destroy({ children: true });
        this.items.delete(id);
      }
    }
    // X fixo: menu aberto sempre fecha, mesmo se o Rust esquecer.
    if (isMenuScreen(meta.screen) && !hasClose) {
      if (!this.closeBtn) this.closeBtn = this.obtain("__close");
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
    // Carimbo discreto só dentro do jogo/menus: confirma no aparelho
    // qual bundle abriu, sem tocar na tela inicial aprovada.
    if (!HOME_SCREENS.has(meta.screen) && meta.screen !== "create") {
      const stamp = this.obtain("__version");
      seen.add("__version");
      this.layout(stamp, {
        id: "__version", kind: "label",
        x: viewport.safe.left + 8,
        y: viewport.h - viewport.safe.bottom - 92,
        w: 92, h: 18, label: BUILD_VERSION,
        style: { name: "small muted", fontSize: 10.5, align: "left" },
      }, 9998);
      stamp.root.zIndex = 1300;
      stamp.root.alpha = 0.62;
      stamp.root.eventMode = "none";
    } else {
      const stamp = this.items.get("__version");
      if (stamp) stamp.root.visible = false;
    }
    // Nó next-step do Rust já é a missão: não duplicar com a faixa.
    const hasNextNode = nodes.some((n) => n && n.id === "next-step");
    this.layoutMission(hasNextNode ? null : meta.nextStep);
    if (this.toastCurrent) this.renderToast(this.toastCurrent);
    // Tooltip acompanha o nó (âncora pode ter mudado) ou some com ele.
    if (this.tooltipItem) {
      if (!seen.has(String(this.tooltipItem.node.id))
        || !this.items.has(String(this.tooltipItem.node.id))) {
        this.hideTooltip();
      } else if (this.tooltipBox.visible) {
        this.renderTooltip();
      }
    }
  }

  private obtain(id: string): UiItem {
    const existing = this.items.get(id);
    if (existing) return existing;
    const root = new Container();
    const bg = new Graphics();
    const icon = new Graphics();
    const extra = new Container();
    const text = makeText();
    const subText = makeText();
    const badgeText = makeText();
    badgeText.visible = false;
    root.addChild(bg, icon, extra, text, subText, badgeText);
    this.container.addChild(root);
    const item: UiItem = {
      root, bg, icon, extra, text, subText, badgeText, sig: "",
      node: { id, kind: "label", x: 0, y: 0, w: 8, h: 8 },
      hit: new Rectangle(0, 0, 0, 0),
      hover: false, pressed: false, lastIndex: 0,
      x: 0, y: 0, w: 8, h: 8, segments: [],
      pointerType: "mouse", pressAt: 0, pressX: 0, pressY: 0,
      longPressConsumed: false,
    };
    this.items.set(id, item);
    const redraw = () => {
      item.sig = "";
      this.layout(item, item.node, item.lastIndex);
    };
    const tappable = () => item.node.kind === "button"
      || String(item.node.id).startsWith("field-");
    const segmentAt = (globalX: number): ResourceSegment | null => {
      if (!item.segments.length) return null;
      const localX = globalX - item.x;
      return item.segments.find(
        (s) => localX >= s.x && localX < s.x + s.w)
        ?? item.segments[item.segments.length - 1]!;
    };
    root.on("pointerover", (e) => {
      item.pointerType = e.pointerType || "mouse";
      if (!item.hover) { item.hover = true; redraw(); }
      // Hover de mouse agenda o tooltip; toque não (é toque longo).
      if (item.pointerType === "mouse") {
        this.scheduleTooltip(item, segmentAt(e.global.x), "hover", 320);
      }
    });
    root.on("pointermove", (e) => {
      if (item.pointerType === "mouse" && item.segments.length) {
        const seg = segmentAt(e.global.x);
        if (seg && seg !== this.tooltipSegment
          && this.tooltipItem === item) {
          this.tooltipSegment = seg;
          if (this.tooltipBox.visible) this.renderTooltip();
          else this.scheduleTooltip(item, seg, "hover", 180);
        }
      }
      // Arrastar cancela o toque longo (e a dica que ele abriu).
      if (item.pressAt > 0
        && Math.hypot(e.global.x - item.pressX, e.global.y - item.pressY) > 14) {
        item.pressAt = 0;
        if (item.pointerType !== "mouse") this.hideTooltip(item);
      }
    });
    root.on("pointerout", () => {
      this.hideTooltip(item);
      item.pressAt = 0;
      if (item.hover || item.pressed) {
        item.hover = false; item.pressed = false; redraw();
      }
    });
    root.on("pointerdown", (e) => {
      item.pointerType = e.pointerType || "touch";
      item.pressAt = performance.now();
      item.pressX = e.global.x;
      item.pressY = e.global.y;
      item.longPressConsumed = false;
      if (item.node.enabled !== false && tappable()) {
        item.pressed = true; redraw();
      }
      // Toque longo (toque/caneta) mostra a dica sem disparar.
      if (item.pointerType !== "mouse") {
        this.scheduleTooltip(item, segmentAt(e.global.x), "longpress", 480);
      }
    });
    const release = () => {
      item.pressAt = 0;
      if (item.pressed) { item.pressed = false; redraw(); }
    };
    root.on("pointerup", () => {
      // Só dispara se o toque começou neste botão: arrastar o mapa
      // e soltar sobre um botão não aciona sem querer.
      const wasPressed = item.pressed;
      const consumed = item.longPressConsumed;
      item.longPressConsumed = false;
      release();
      if (item.pointerType !== "mouse") this.hideTooltip(item);
      const n = item.node;
      if (consumed || !wasPressed || n.enabled === false) return;
      if (n.kind === "button" && n.action) this.onAction(n.action, n.args);
      else if (n.kind === "label" && String(n.id).startsWith("field-")) {
        this.onAction(`field:${n.id}`, n.args);
      }
    });
    root.on("pointerupoutside", () => {
      item.longPressConsumed = false;
      release();
      this.hideTooltip(item);
    });
    root.on("pointercancel", () => {
      item.longPressConsumed = false;
      release();
      this.hideTooltip(item);
    });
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
    item.lastIndex = index;
    const id = String(node.id);
    const isButton = node.kind === "button";
    const enabled = node.enabled !== false;
    // Hover sobrevive ao desabilitado: card travado ainda mostra
    // tooltip (custo/motivo) no hover e no toque longo.
    if (!enabled) item.pressed = false;
    const buildCard = isBuildCardNode(node);
    const resourceChip = isResourceChipNode(node);
    const tip = tooltipTextForNode(node);

    let { x, y, w, h } = node;
    if (id === "modal-backdrop") {
      x = 0; y = 0; w = vp.w; h = vp.h;
    } else {
      if (isButton) {
        if (w < MIN_TOUCH) { x -= (MIN_TOUCH - w) / 2; w = MIN_TOUCH; }
        if (h < MIN_TOUCH) { y -= (MIN_TOUCH - h) / 2; h = MIN_TOUCH; }
      }
      w = Math.max(8, Math.min(w, vp.w - vp.safe.left - vp.safe.right - 8));
      h = Math.max(8, Math.min(h, vp.h - vp.safe.top - vp.safe.bottom - 8));
      x = clamp(x, vp.safe.left + 4,
        Math.max(vp.safe.left + 4, vp.w - vp.safe.right - w - 4));
      y = clamp(y, vp.safe.top + 4,
        Math.max(vp.safe.top + 4, vp.h - vp.safe.bottom - h - 4));
    }

    // Card de construção sobe mais no hover (destaque na doca).
    const lift = item.hover && !item.pressed
      ? buildCard && enabled ? 6 : resourceChip ? 2 : isButton && enabled ? 1 : 0
      : 0;
    item.root.position.set(x, y - lift);
    item.root.visible = true;
    item.root.zIndex = layerOf(node, index)
      + (buildCard && item.hover ? 4 : 0);
    item.root.alpha = 1;
    item.x = x; item.y = y - lift; item.w = w; item.h = h;

    const hitW = Math.max(w, MIN_TOUCH);
    const hitH = Math.max(h, MIN_TOUCH);
    item.hit.set(x - (hitW - w) / 2, y - (hitH - h) / 2, hitW, hitH);
    const interactive = node.kind !== "panel" && ((isButton || id.startsWith("field-")
      || resourceChip || isResourceBarNode(node))
      && (enabled || tip !== null || isResourceBarNode(node)))
      || (tip !== null && rec(node.args).tooltip !== undefined);
    if (interactive) {
      item.root.eventMode = "static";
      item.root.cursor = enabled && isButton ? "pointer" : "default";
      // +lift embaixo: card que sobe não escapa do cursor (flicker).
      item.root.hitArea = new Rectangle(
        -(hitW - w) / 2, -(hitH - h) / 2, hitW, hitH + lift);
    } else {
      item.root.eventMode = "none";
      item.root.cursor = "default";
      item.root.hitArea = null;
    }

    const { name, obj } = styleOf(node);
    const sig = JSON.stringify([
      node.kind, node.label ?? "", node.action ?? "", node.args ?? null,
      name, obj, enabled, item.hover, item.pressed,
      Math.round(x), Math.round(y), Math.round(w), Math.round(h),
      node.value ?? null, node.max ?? null,
    ]);
    if (sig === item.sig) return;
    item.sig = sig;
    item.icon.clear();
    item.extra.visible = false;
    item.subText.visible = false;
    item.badgeText.visible = false;
    item.segments = [];
    item.text.scale.set(1);
    item.subText.scale.set(1);

    const rawLabel = typeof node.label === "string" ? node.label : "";
    const label = cleanUiLabel(rawLabel);
    const icon = iconForUiNode(node);

    if (node.kind === "panel") this.drawPanel(item, node, w, h, label, name, obj);
    else if (node.kind === "bar") this.drawBar(item, node, w, h, label, name, obj);
    else if (node.kind === "label") {
      this.drawLabel(item, node, w, h, rawLabel, label, icon, name, obj, enabled);
    } else {
      this.drawButton(item, node, w, h, rawLabel, label, icon, name, obj, enabled);
    }
  }

  private drawPanel(item: UiItem, node: UiNode, w: number, h: number,
    label: string, name: string, obj: StyleObj): void {
    const id = String(node.id);
    const args = rec(node.args);
    const alphaArg = typeof args.alpha === "number" ? args.alpha
      : typeof obj.alpha === "number" ? obj.alpha : undefined;
    if (id === "modal-backdrop") {
      // Painel lateral não escurece a tela toda: véu leve por
      // padrão; args.alpha/style.alpha sempre manda.
      const alpha = clamp(alphaArg ?? (this.hasSidePanel ? 0.16 : 0.62), 0, 0.85);
      item.bg.clear();
      if (alpha > 0.01) {
        item.bg.rect(0, 0, w, h).fill({ color: 0x05070c, alpha });
      }
      item.text.visible = false;
      return;
    }
    const inventory = id === "menu" || id === "home-card"
      || id === "create-panel" || id === "selection"
      || id === "selection-confirm" || name.includes("inventory")
      || isSidePanelNode(node);
    if (inventory) drawInventoryPanel(item.bg, w, h);
    else {
      drawDarkPanel(item.bg, w, h, {
        accentTop: id === "dock" || id === "home-banner"
          || isBuildDockNode(node),
        alpha: clamp(alphaArg
          ?? (id === "hud-top" || id === "speed-panel" ? 0.88 : 0.93), 0, 1),
      });
    }
    item.text.visible = label.length > 0;
    if (label) {
      setTextStyle(item.text, parseColor(obj.color, CREAM), "800", "center", 1.2);
      fitText(item.text, label.toUpperCase(), w - 40, 36,
        num(obj.fontSize, 16));
      item.text.position.set(w / 2, 24);
      diamond(item.icon, 18, 24, 4, ORANGE);
      diamond(item.icon, w - 18, 24, 4, ORANGE);
    }
  }

  private drawBar(item: UiItem, node: UiNode, w: number, h: number,
    label: string, name: string, obj: StyleObj): void {
    const id = String(node.id);
    const g = item.bg;
    g.clear();
    if (id.endsWith("-rule") || name.includes("rule")) {
      // Divisória: linha fina com losango central e pontas.
      const cy = Math.max(2, h / 2);
      g.rect(0, cy - 1, w, 2).fill({ color: FRAME_HI, alpha: 0.8 });
      g.rect(w * 0.18, cy - 1, w * 0.64, 2).fill({ color: ORANGE, alpha: 0.95 });
      diamond(g, w / 2, cy, 5, ORANGE);
      diamond(g, 6, cy, 3, ORANGE, 0.8);
      diamond(g, w - 6, cy, 3, ORANGE, 0.8);
      item.text.visible = false;
      return;
    }
    // Progresso em segmentos (pips), como barra de nível.
    const frac = barFraction(node, obj, label);
    const done = frac >= 0.999;
    chamfer(g, 0, 0, w, h, 4).fill({ color: FRAME, alpha: 0.95 });
    chamfer(g, 2, 2, Math.max(2, w - 4), Math.max(2, h - 4), 3)
      .fill({ color: WELL, alpha: 0.97 });
    const innerW = Math.max(4, w - 8);
    const segs = clamp(Math.round(innerW / 16), 4, 28);
    const filled = Math.round(frac * segs);
    const segW = innerW / segs;
    // Dourado enquanto enche, verde ao completar (perigo/saúde
    // baixa segue vermelho). Cor explícita do Rust manda.
    const dangerBar = name.includes("danger") || name.includes("health")
      || id.includes("health") || id.includes("hp");
    const explicit = obj.bg !== undefined ? parseColor(obj.bg, ORANGE) : null;
    const lerp = (a: number, b: number, t: number) => {
      const ch = (c: number, s: number) => (c >> s) & 0xff;
      return (Math.round(ch(a, 16) + (ch(b, 16) - ch(a, 16)) * t) << 16)
        | (Math.round(ch(a, 8) + (ch(b, 8) - ch(a, 8)) * t) << 8)
        | Math.round(ch(a, 0) + (ch(b, 0) - ch(a, 0)) * t);
    };
    for (let i = 0; i < segs; i++) {
      const sx = 4 + i * segW;
      if (i < filled) {
        const t = segs > 1 ? i / (segs - 1) : 1;
        const color = explicit ?? (done ? CONFIRM_GREEN
          : dangerBar && frac < 0.25 ? DANGER_HI
            : lerp(ORANGE_LO, GREEN_HI, clamp(frac * 0.65 + t * 0.35, 0, 1)));
        const lead = i === filled - 1 && !done;
        g.rect(sx + 1, 3.5, Math.max(2, segW - 2.5), Math.max(2, h - 7))
          .fill({ color: lead ? shade(color, 1.35) : color });
        g.rect(sx + 1, 3.5, Math.max(2, segW - 2.5), 2)
          .fill({ color: 0xffffff, alpha: lead ? 0.55 : 0.35 });
        g.rect(sx + 1, Math.max(4, h - 5.5), Math.max(2, segW - 2.5), 2)
          .fill({ color: 0x000000, alpha: 0.28 });
      } else {
        g.rect(sx + 1, 3.5, Math.max(2, segW - 2.5), Math.max(2, h - 7))
          .fill({ color: 0xffffff, alpha: 0.06 });
      }
    }
    if (filled > 0 && !done) {
      diamond(g, 4 + filled * segW - segW / 2, h / 2,
        Math.min(4, h / 3), 0xffe9c4, 0.95);
    }
    if (done && w > 64) {
      drawUiIcon(item.icon, "check", w - 13, h / 2, Math.min(18, h + 4), {
        color: GREEN_HI, accent: GREEN_HI,
      });
    }
    item.text.visible = label.length > 0;
    if (label) {
      setTextStyle(item.text, parseColor(obj.color, CREAM), "800", "center");
      fitText(item.text, label, w - 36, h - 2, num(obj.fontSize, 12));
      item.text.position.set(w / 2, h / 2);
    }
  }

  /** Badge args.badge>0: círculo ardósia, anel âmbar, número. */
  private drawBadge(item: UiItem, node: UiNode, w: number, dy = 0): void {
    const count = badgeCountForNode(node);
    if (count <= 0) return;
    const label = count > 99 ? "99+" : String(count);
    const r = label.length > 2 ? 13 : label.length > 1 ? 12 : 11;
    const cx = w - r + 1;
    const cy = r - 1 + dy;
    item.icon.circle(cx, cy + 1.5, r).fill({ color: 0x000000, alpha: 0.45 });
    item.icon.circle(cx, cy, r).fill({ color: ORANGE, alpha: 1 });
    item.icon.circle(cx, cy, r - 2.2).fill({ color: 0x232a3c, alpha: 1 });
    item.icon.circle(cx - r * 0.32, cy - r * 0.36, r * 0.3)
      .fill({ color: 0xffffff, alpha: 0.35 });
    setTextStyle(item.badgeText, 0xffffff, "900", "center");
    item.badgeText.style.dropShadow = false;
    fitText(item.badgeText, label, r * 2 - 4, r * 2 - 4, 12.5);
    item.badgeText.position.set(cx, cy);
    item.badgeText.visible = true;
  }

  /** Chip de recurso: ícone claro, valor, taxa e selo de cheio. */
  private drawResourceChip(item: UiItem, node: UiNode, w: number,
    h: number, label: string, enabled: boolean): void {
    const args = rec(node.args);
    const full = args.full === true;
    const hover = item.hover;
    drawSlot(item.bg, w, h, {
      hover, pressed: item.pressed, selected: full,
      disabled: !enabled,
    });
    const icon = iconForUiNode(node) ?? "coin";
    const iconSize = clamp(h * 0.62, 18, 30);
    drawUiIcon(item.icon, icon, 8 + iconSize / 2, h / 2, iconSize, {
      alpha: enabled ? 1 : 0.7,
    });
    const value = label && /\d/.test(label) ? label
      : formatUiNumber(args.value) || label;
    const rate = args.rate !== undefined ? signedRate(args.rate) : "";
    const rateW = rate && w >= 92 ? 44 : 0;
    item.text.visible = value.length > 0;
    if (item.text.visible) {
      setTextStyle(item.text, full ? ORANGE_HI : enabled ? CREAM : FAINT,
        "800", "left");
      fitText(item.text, value, w - iconSize - 22 - rateW, h - 6, 14);
      item.text.position.set(14 + iconSize, h / 2);
    }
    item.subText.visible = rateW > 0;
    if (item.subText.visible) {
      const rateNum = typeof args.rate === "number" ? args.rate : 0;
      setTextStyle(item.subText,
        rateNum > 0 ? GREEN_HI : rateNum < 0 ? 0xffb84d : MUTED,
        "700", "right");
      item.subText.style.dropShadow = false;
      fitText(item.subText, rate, rateW - 4, h - 8, 11.5);
      item.subText.position.set(w - 9, h / 2);
    }
    if (full) diamond(item.icon, w - 9, 9, 3.4, ORANGE_HI);
    this.drawBadge(item, node, w);
  }

  private drawLabel(item: UiItem, node: UiNode, w: number, h: number,
    rawLabel: string, label: string, icon: UiIconName | null,
    name: string, obj: StyleObj, enabled: boolean): void {
    const id = String(node.id);
    if (isResourceChipNode(node)) {
      this.drawResourceChip(item, node, w, h, label, enabled);
      return;
    }
    if (isBuildCardNode(node)) {
      this.drawButton(item, node, w, h, rawLabel, label, icon, name, obj, enabled);
      return;
    }
    const isField = id.startsWith("field-") && !id.endsWith("-dice");
    const tooltip = name.includes("tooltip") || id === "menu-footer";
    const pill = name.includes("pill") || name.includes("chip")
      || id === "subtitle" || id === "hud-title";
    if (isField) drawTextField(item.bg, w, h);
    else if (tooltip) drawTooltip(item.bg, w, h);
    else if (pill || obj.bg !== undefined) {
      drawDarkPanel(item.bg, w, h, { alpha: 0.9 });
    } else item.bg.clear();

    if (isResourceBarNode(node)) {
      this.drawResources(item, node, rawLabel, w, h);
      this.drawBadge(item, node, w);
      return;
    }
    item.text.visible = label.length > 0 && !isField;
    if (!item.text.visible) { this.drawBadge(item, node, w); return; }

    const title = name.includes("title") || id === "title";
    const caption = id.startsWith("caption-");
    const leftIds = ["hud-title", "menu-title", "menu-footer",
      "selection-title", "selection-desc", "selection-detail",
      "selection-confirm-title", "selection-confirm-reason",
      "home-card-title", "home-card-detail", "home-objective",
      "create-title", "create-hint"];
    const alignRaw = obj.align
      ?? (leftIds.includes(id) || caption ? "left" : "center");
    const align = alignRaw === "left" ? "left"
      : alignRaw === "right" ? "right" : "center";
    const upper = id === "title" || id === "menu-title"
      || id === "create-title" || caption || id === "page-info";
    const fill = parseColor(obj.color,
      !enabled ? FAINT
        : caption ? ORANGE_HI
          : name.includes("muted") ? MUTED
            : id === "home-objective" ? 0xffd9a0 : CREAM);
    setTextStyle(item.text, fill,
      title || id === "hud-title" || id === "home-card-title" ? "800" : "700",
      align, id === "title" ? 7 : upper ? 1.8 : 0);

    const showIcon = !!icon && id !== "title" && id !== "hud-title"
      && (iconFromText(rawLabel) !== null || caption
        || id === "menu-title" || id === "home-card-title"
        || id === "home-objective" || id === "subtitle"
        || id === "selection-confirm-reason" || id === "create-title");
    const medallion = showIcon ? clamp(h - 6, 22, 38) : 0;
    const reserve = showIcon ? medallion + 10 : 0;
    const pad = tooltip ? 18 : pill ? 12 : 2;
    if (showIcon && icon) {
      drawMedallion(item.icon, icon, pad + medallion / 2, h / 2, medallion, {
        active: id === "home-objective" || id === "menu-title",
        danger: icon === "close",
        completed: icon === "check",
        disabled: !enabled,
      });
    }
    if (id === "hud-title") diamond(item.icon, 12, h / 2, 4, ORANGE);
    if (id === "title") {
      // Nome do jogo com réguas e losangos flanqueando.
      const cy = h / 2;
      for (const sx of [1, -1] as const) {
        const cx = sx === 1 ? 26 : w - 26;
        item.icon.rect(sx === 1 ? 8 : w - 44, cy - 1, 36, 2.5)
          .fill({ color: ORANGE, alpha: 0.9 });
        diamond(item.icon, cx, cy, 5, ORANGE);
      }
      item.text.style.stroke = { color: 0x05070c, width: 5, alpha: 0.9 };
      item.text.style.dropShadow = {
        color: 0x000000, alpha: 0.7, blur: 5, distance: 4,
        angle: Math.PI / 4,
      };
    }
    const base = num(obj.fontSize,
      id === "hud-title" ? 14.5
        : id === "menu-title" ? 19
          : id === "selection-title" ? 16.5
            : id === "menu-footer" ? 13.5
              : id === "page-info" ? 14
                : title ? 28 : name.includes("small") ? 12.5 : 14);
    const bullet = id === "hud-title" ? 14 : 0;
    fitText(item.text, upper ? label.toUpperCase() : label,
      w - reserve - pad * 2 - bullet - (id === "title" ? 96 : 0), h - 4, base);
    item.text.position.set(
      align === "left" ? pad + reserve + bullet
        : align === "right" ? w - pad
          : reserve + (w - reserve) / 2,
      h / 2,
    );
    this.drawBadge(item, node, w);
  }

  /**
   * Barra de recursos em uma linha: cápsula por recurso com ícone
   * claro, valor, taxa (quando cabe) e selo de estoque cheio.
   * Fonte estruturada: args.resources[] {resource,value,rate,cap,
   * full}; sem ela, os tokens do rótulo na ordem conhecida. Cada
   * cápsula vira segmento de tooltip (taxa/estoque no hover).
   */
  private drawResources(item: UiItem, node: UiNode, rawLabel: string,
    w: number, h: number): void {
    const args = rec(node.args);
    const rawList = Array.isArray(args.resources) ? args.resources
      : Array.isArray(args.chips) ? args.chips
        : Array.isArray(args.items) ? args.items
          : Array.isArray(node.args) ? node.args : null;
    const order = [
      "ouro", "comida", "madeira", "pedra", "ferro", "sementes",
      "população", "esperança",
    ];
    interface Entry {
      resource: string; value: string; rate: number | null;
      full: boolean; tip: TooltipText;
    }
    let entries: Entry[] = [];
    if (rawList && rawList.length) {
      entries = rawList.slice(0, 8).map((raw, i) => {
        const e = rec(raw);
        const resource = typeof e.resource === "string" ? e.resource
          : typeof e.name === "string" ? e.name
            : typeof e.id === "string" ? e.id : order[i] ?? "recurso";
        const chipNode: UiNode = {
          ...node, id: `resource-${resource}`, label: "",
          args: { resource, value: e.value, rate: e.rate, cap: e.cap, full: e.full },
        };
        return {
          resource,
          value: typeof e.label === "string" && e.label
            ? cleanUiLabel(e.label)
            : formatUiNumber(e.value),
          rate: typeof e.rate === "number" ? e.rate : null,
          full: e.full === true,
          tip: tooltipTextForNode(chipNode)
            ?? { title: resourceDisplayName(resource), body: "" },
        };
      });
    } else {
      const values = rawLabel.split(/\s+/)
        .map((token) => cleanUiLabel(token)).filter(Boolean);
      entries = values.slice(0, 8).map((value, i) => ({
        resource: order[i] ?? "recurso",
        value, rate: null, full: false,
        tip: {
          title: resourceDisplayName(order[i] ?? "recurso"),
          body: `Estoque: ${value}`,
        },
      }));
    }
    item.text.visible = false;
    if (entries.length < 2) {
      item.text.visible = entries.length > 0;
      if (item.text.visible) {
        setTextStyle(item.text, CREAM, "700", "left");
        fitText(item.text, entries.map((e) => e.value).join("  "),
          w - 12, h - 4, 13);
        item.text.position.set(6, h / 2);
      }
      return;
    }
    item.extra.visible = true;
    const count = entries.length;
    const groupW = w / count;
    const iconSize = clamp(h * 0.58, 15, 24);
    item.segments = entries.map((e, i) => ({
      x: i * groupW, w: groupW, tip: e.tip,
    }));
    const ensureText = (idx: number): Text => {
      let t = item.extra.children[idx] as Text | undefined;
      if (!t) {
        t = makeText();
        item.extra.addChild(t);
      }
      return t;
    };
    for (let i = 0; i < count; i++) {
      const e = entries[i]!;
      const gx = i * groupW;
      // Cápsula recessada por recurso; cheia ganha moldura âmbar.
      chamfer(item.icon, gx + 1.5, 2, groupW - 3, h - 4, 6)
        .fill({ color: e.full ? 0x2e2110 : 0xffffff, alpha: e.full ? 0.9 : 0.055 });
      chamfer(item.icon, gx + 1.5, 2, groupW - 3, h - 4, 6)
        .stroke({
          width: e.full ? 1.6 : 1,
          color: e.full ? ORANGE : FRAME_HI,
          alpha: e.full ? 0.95 : 0.4,
        });
      drawUiIcon(item.icon, resourceIconName(e.resource) ?? "coin",
        gx + 6 + iconSize / 2, h / 2, iconSize);
      const showRate = e.rate !== null && e.rate !== 0 && groupW >= 76;
      const rateW = showRate ? 40 : 0;
      const valueText = ensureText(i);
      valueText.visible = true;
      setTextStyle(valueText, e.full ? ORANGE_HI : CREAM, "800", "left");
      fitText(valueText, e.value,
        groupW - iconSize - 14 - rateW, h - 4, 13.5);
      valueText.position.set(gx + 10 + iconSize, h / 2);
      const rateText = ensureText(count + i);
      rateText.visible = showRate;
      if (showRate) {
        setTextStyle(rateText,
          e.rate! > 0 ? GREEN_HI : 0xffb84d, "700", "right");
        rateText.style.dropShadow = false;
        fitText(rateText, signedRate(e.rate), rateW - 4, h - 8, 10.5);
        rateText.position.set(gx + groupW - 6, h / 2);
      }
      if (e.full) diamond(item.icon, gx + groupW - 8, 8, 3, ORANGE_HI);
    }
    for (let i = count * 2; i < item.extra.children.length; i++) {
      item.extra.children[i]!.visible = false;
    }
  }

  private drawButton(item: UiItem, node: UiNode, w: number, h: number,
    rawLabel: string, label: string, icon: UiIconName | null,
    name: string, obj: StyleObj, enabled: boolean): void {
    const id = String(node.id);
    if (isResourceChipNode(node)) {
      this.drawResourceChip(item, node, w, h, label, enabled);
      return;
    }
    const args = rec(node.args);
    const buildCard = isBuildCardNode(node);
    const affordable = args.affordable !== false && args.canAfford !== false;
    const active = name.includes("active") || name.includes("selected");
    const primary = name.includes("primary") || name.includes("play");
    const danger = name.includes("danger") || name.includes("red");
    const section = /^\s*—.*—\s*$/.test(rawLabel);
    const completed = isCompletedNode(node, name);
    const info = name.includes("info") || section || node.action === "noop";
    const isRow = id.startsWith("row-") || name.includes("slot") || info
      || completed || buildCard;
    const isTab = !buildCard && (id.startsWith("tab-")
      || id.startsWith("menu-tab-") || id.startsWith("tool-"));
    const isNext = id === "next-step";
    const confirm = name.includes("confirm")
      || node.action === "build_confirm" || node.action === "create_confirm"
      || /confirmar|fundar reino/i.test(label);
    // Card travado/sem recurso ainda reage ao hover (tooltip/custo).
    const hover = item.hover && (enabled || buildCard);
    const pressed = enabled && item.pressed;
    const dy = pressed ? 2 : 0;
    const state: SlabState = !enabled ? "disabled"
      : danger ? "danger"
        : confirm ? "confirm"
          : active ? "active"
            : primary ? "primary" : "normal";
    const onAmber = enabled && (active || primary) && !confirm && !danger;

    if (isNext) {
      drawDarkPanel(item.bg, w, h, { alpha: 0.94 });
      // Estandarte âmbar à esquerda da missão.
      item.bg.poly([3, 6, 20, 6, 14, h / 2, 20, h - 6, 3, h - 6])
        .fill({ color: ORANGE, alpha: 0.95 });
      if (hover) {
        chamfer(item.bg, 1.5, 1.5, Math.max(2, w - 3), Math.max(2, h - 3), 9)
          .stroke({ width: 1.8, color: ORANGE_HI, alpha: 0.8 });
      }
    } else if (isTab && active && enabled) {
      drawDungeonsButton(item.bg, w, h, "active", { hover, pressed });
    } else if (isRow || isTab) {
      drawSlot(item.bg, w, h, {
        hover, pressed, selected: active,
        primary: primary || (buildCard && hover),
        danger: danger || (buildCard && !affordable),
        info: info && !completed, completed,
        disabled: !enabled && !info && !completed && !(buildCard && hover),
      });
    } else {
      drawDungeonsButton(item.bg, w, h, state, { hover, pressed });
    }

    const locked = rawLabel.includes("🔒") || args.locked === true;
    const badge = badgeCountForNode(node);
    const pending = rawLabel.includes("●") && badge === 0;
    const cardIcon = icon ?? (buildCard ? "house" : null);
    const showIcon = !!cardIcon
      && (!id.startsWith("speed-") || cardIcon === "pause" || cardIcon === "play")
      && (isRow || isTab || isNext || w >= 92
        || ["close", "check", "play", "pause", "home", "dice", "gear"]
          .includes(cardIcon));
    const iconOnly = showIcon && !buildCard && (label.length === 0
      || (w < 72 && !isTab) || id === "hud-home" || id === "hud-settings"
      || id.endsWith("-dice") || id.includes("close"));
    // Card da doca: alto e estreito vira card vertical (ícone no
    // topo, nome no meio, custo embaixo); largo vira linha.
    const verticalCard = buildCard && h >= 72 && w <= 140;

    let textX = w / 2;
    let textW = w - 24;
    let textY = h / 2 + dy;
    let leftAlign = false;
    let titleY: number | null = null;
    let subY: number | null = null;

    if (verticalCard && cardIcon) {
      const d = clamp(Math.min(w * 0.44, h * 0.36), 28, 52);
      const cy = 6 + d / 2 + dy;
      drawMedallion(item.icon, cardIcon, w / 2, cy, d, {
        active: active || hover, danger: !affordable,
        disabled: !enabled && !hover,
      });
      textX = w / 2;
      textW = w - 12;
      titleY = cy + d / 2 + 12;
      subY = h - 14 + dy;
      textY = titleY;
    } else if (isTab) {
      if (showIcon && cardIcon) {
        if (active && enabled) {
          drawUiIcon(item.icon, cardIcon, w / 2, h * 0.36 + dy,
            clamp(h * 0.44, 20, 32), {
              color: INK_ON_AMBER, accent: 0x7a4a08,
            });
        } else {
          drawMedallion(item.icon, cardIcon, w / 2, h * 0.37 + dy,
            clamp(h * 0.52, 26, 38), { disabled: !enabled });
        }
      }
      textY = h * 0.79 + dy;
      textW = w - 8;
    } else if (iconOnly && cardIcon) {
      drawUiIcon(item.icon, cardIcon, w / 2, h / 2 + dy,
        clamp(Math.min(w, h) * 0.54, 20, 32), {
          color: !enabled ? FAINT : onAmber ? INK_ON_AMBER : CREAM,
          accent: danger ? 0xffd9d0 : onAmber ? 0x7a4a08 : ORANGE,
          alpha: !enabled ? 0.75 : 1,
        });
    } else if (showIcon && cardIcon) {
      const d = clamp(h - 14, 34, 44);
      const cx = (isNext ? 34 : 12) + d / 2;
      drawMedallion(item.icon, cardIcon, cx, h / 2 + dy, d, {
        active: active || primary || isNext, danger, completed,
        disabled: !enabled && !info && !completed,
        onAmber: onAmber && !isRow,
      });
      textX = cx + d / 2 + 10;
      textW = w - textX - 12 - (locked ? 26 : 0) - (isNext ? 16 : 0);
      leftAlign = isRow || isNext || w >= 150;
      if (!leftAlign) textW = w - textX - 12;
    } else if (isRow || isNext || section) {
      textX = section ? w / 2 : 16;
      textW = w - 28 - (locked ? 26 : 0);
      leftAlign = !section;
    }
    if (isNext) {
      // Chevron de "ir para o objetivo".
      item.icon.moveTo(w - 20, h / 2 - 8 + dy)
        .lineTo(w - 12, h / 2 + dy).lineTo(w - 20, h / 2 + 8 + dy)
        .stroke({ width: 3.4, color: ORANGE, alpha: 0.95, cap: "round", join: "round" });
    }
    if (section) {
      diamond(item.icon, 16, h / 2 + dy, 4, ORANGE);
      diamond(item.icon, w - 16, h / 2 + dy, 4, ORANGE);
    }
    if (pending) {
      item.icon.circle(w - 12, 12 + dy, 6.5)
        .fill({ color: 0xf59a23, alpha: 1 });
      item.icon.circle(w - 12, 12 + dy, 6.5)
        .stroke({ width: 2.2, color: CREAM, alpha: 0.95 });
      diamond(item.icon, w - 12, 12 + dy, 2.4, CREAM);
    }
    if (locked && !isTab && badge === 0) {
      if (verticalCard) {
        drawMedallion(item.icon, "lock", w - 17, 17 + dy, 26, {
          danger: true, disabled: !enabled,
        });
      } else {
        drawMedallion(item.icon, "lock", w - 20, h / 2 + dy, 30, {
          danger: true, disabled: !enabled,
        });
      }
    }

    // Linha/missão: "Título — descrição · custo" vira título forte
    // + descrição menor, sem perder nenhuma palavra.
    let title = label;
    let subtitle = "";
    if ((isRow || isNext) && !iconOnly && !section) {
      const split = /^(.{2,42}?)(?:\s+—\s+|\s+·\s+|\s+:\s+)(.+)$/.exec(label);
      if (split && split[2]!.length >= 8) {
        title = split[1]!;
        subtitle = split[2]!;
      }
    }
    // args.subtitle/desc e args.cost: custo sempre visível no card
    // (hover/tooltip traz descrição + custo completos).
    const argSubtitle = typeof args.subtitle === "string"
      ? cleanUiLabel(args.subtitle)
      : typeof args.desc === "string" ? cleanUiLabel(args.desc) : "";
    const cost = costText(args.cost);
    if (buildCard) {
      if (cost && argSubtitle && !argSubtitle.includes(cost)
        && argSubtitle.length + cost.length <= 40 && !verticalCard) {
        subtitle = `${argSubtitle} · ${cost}`;
      } else if (cost) subtitle = cost;
      else if (argSubtitle) subtitle = argSubtitle;
    } else {
      if (!subtitle && argSubtitle) subtitle = argSubtitle;
      if (cost && !subtitle.includes(cost)) {
        subtitle = subtitle ? `${subtitle} · ${cost}` : cost;
      }
    }
    if (verticalCard && !subtitle) {
      titleY = h - 24 + dy;
      textY = titleY;
    }
    const titleFill = parseColor(obj.color,
      section ? ORANGE_HI
        : completed ? 0xa8e6a1
          : danger && info ? 0xffc4b8
            : info ? 0xdfe6f2
              : !enabled ? FAINT
                : onAmber && !isRow ? INK_ON_AMBER
                  : CREAM);
    item.text.visible = title.length > 0 && !iconOnly;
    if (item.text.visible) {
      setTextStyle(item.text, titleFill,
        isRow || primary || active || isNext ? "800" : "700",
        leftAlign ? "left" : "center",
        isTab ? 0.8 : isRow || isNext ? 0.2 : 1.6);
      if (onAmber && !isRow) item.text.style.dropShadow = false;
      const shown = isRow || isNext || info ? title : title.toUpperCase();
      fitText(item.text, shown, textW,
        verticalCard ? 30 : subtitle ? h * 0.48 : h - 10,
        num(obj.fontSize,
          isTab ? 12 : buildCard ? 14 : isRow ? 15.5 : h >= 56 ? 16.5 : 14.5));
      item.text.position.set(
        leftAlign ? textX
          : verticalCard ? textX
            : textX + (showIcon && !isTab ? textW / 2 : 0),
        titleY ?? (subtitle ? h * 0.3 + dy : textY),
      );
    }
    item.subText.visible = subtitle.length > 0 && !iconOnly;
    if (item.subText.visible) {
      setTextStyle(item.subText,
        buildCard && cost
          ? affordable ? ORANGE_HI : 0xffb84d
          : completed ? 0x8fd694 : info ? MUTED : !enabled ? FAINT : 0xc3ccd9,
        buildCard ? "700" : "600",
        verticalCard ? "center" : "left");
      item.subText.style.dropShadow = false;
      fitText(item.subText, subtitle, textW,
        verticalCard ? 24 : h * 0.42, verticalCard ? 12 : 13);
      item.subText.position.set(
        verticalCard ? w / 2 : textX,
        subY ?? h * 0.72 + dy);
    }
    this.drawBadge(item, node, w, dy);
  }

  /** Faixa de missão quando o Rust não manda o nó next-step. */
  private layoutMission(nextStep: unknown): void {
    const text = nextStepText(nextStep);
    const show = text.length > 0 && GAME_SCREENS.has(this.screen);
    this.missionBox.visible = show;
    if (!show) { this.missionSig = ""; return; }
    const vp = this.viewport;
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 16, 360);
    const y = vp.safe.top + (vp.w < 600 ? 66 : 72);
    const sig = [text, Math.round(w), Math.round(y), vp.safe.left].join("|");
    if (sig === this.missionSig) return;
    this.missionSig = sig;
    const clean = cleanUiLabel(text);
    const split = /^(.{2,42}?)(?:\s+—\s+)(.+)$/.exec(clean);
    const title = split ? split[1]! : clean;
    const hint = split ? split[2]! : "";
    const h = hint ? 58 : 50;
    drawDarkPanel(this.missionBg, w, h, { alpha: 0.94 });
    this.missionBg.poly([3, 6, 20, 6, 14, h / 2, 20, h - 6, 3, h - 6])
      .fill({ color: ORANGE, alpha: 0.95 });
    drawMedallion(this.missionBg, "target", 44, h / 2, 38, { active: true });
    setTextStyle(this.missionText, CREAM, "800", "left", 0.2);
    fitText(this.missionText, title, w - 86, hint ? 26 : h - 12, 15);
    this.missionText.position.set(70, hint ? h * 0.3 : h / 2);
    this.missionSub.visible = hint.length > 0;
    if (hint) {
      setTextStyle(this.missionSub, MUTED, "600", "left");
      this.missionSub.style.dropShadow = false;
      fitText(this.missionSub, hint, w - 86, 24, 12);
      this.missionSub.position.set(70, h * 0.72);
    }
    this.missionBox.position.set(vp.safe.left + 8, y);
  }

  /** Toast discreto: um por vez, fila curta, entra deslizando. */
  toast(message: string): void {
    const msg = message.trim();
    if (!msg) return;
    const loot = false;
    this.enqueue({
      msg, loot,
      icon: iconFromText(msg) ?? (loot ? "gift" : "info"),
    });
  }


  private enqueue(t: ToastMsg): void {
    if (this.toastCurrent) {
      if (this.toastQueue.length < 3
        && !this.toastQueue.some((q) => q.msg === t.msg)
        && this.toastCurrent.msg !== t.msg) {
        // Recompensa fura a fila: é o momento de celebrar.
        if (t.loot) this.toastQueue.unshift(t);
        else this.toastQueue.push(t);
      }
      return;
    }
    this.showToast(t);
  }

  // ------------------------------------------------------ tooltip
  private scheduleTooltip(item: UiItem, segment: ResourceSegment | null,
    trigger: "hover" | "longpress", delayMs: number): void {
    const tip = segment?.tip ?? tooltipTextForNode(item.node);
    if (!tip) return;
    if (this.tooltipItem === item && this.tooltipBox.visible
      && segment === this.tooltipSegment) return;
    if (this.tooltipItem !== item || segment !== this.tooltipSegment) {
      this.tooltipBox.visible = false;
      this.tooltipSig = "";
    }
    this.tooltipItem = item;
    this.tooltipSegment = segment;
    this.tooltipTrigger = trigger;
    this.tooltipShowAt = performance.now() + delayMs;
  }

  private hideTooltip(item?: UiItem): void {
    if (item && this.tooltipItem !== item) return;
    this.tooltipItem = null;
    this.tooltipSegment = null;
    this.tooltipShowAt = 0;
    this.tooltipSig = "";
    this.tooltipBox.visible = false;
  }

  /**
   * Desenha o tooltip ancorado no nó: acima dele (doca inferior),
   * abaixo se não couber (barra de recursos no topo), alinhado à
   * borda mais próxima e sempre dentro da safe-area.
   */
  private renderTooltip(): void {
    const item = this.tooltipItem;
    if (!item) return;
    const tip = this.tooltipSegment?.tip ?? tooltipTextForNode(item.node);
    if (!tip) { this.hideTooltip(); return; }
    const vp = this.viewport;
    const anchorX = item.x + (this.tooltipSegment?.x ?? 0);
    const anchorW = this.tooltipSegment?.w ?? item.w;
    const anchorY = item.y;
    const anchorH = item.h;
    const sig = [item.node.id, tip.title, tip.body,
      Math.round(anchorX), Math.round(anchorY), Math.round(anchorW),
      Math.round(vp.w), Math.round(vp.h)].join("|");
    if (sig === this.tooltipSig && this.tooltipBox.visible) return;
    this.tooltipSig = sig;
    const maxW = Math.max(140,
      Math.min(320, vp.w - vp.safe.left - vp.safe.right - 16));
    const pad = 16;
    setTextStyle(this.tooltipTitle, ORANGE_HI, "800", "left", 0.2);
    this.tooltipTitle.visible = tip.title.length > 0;
    if (tip.title) {
      fitText(this.tooltipTitle, tip.title, maxW - pad * 2 - 8, 44, 15);
    }
    setTextStyle(this.tooltipBody, 0xdfe6f2, "600", "left");
    this.tooltipBody.style.dropShadow = false;
    this.tooltipBody.visible = tip.body.length > 0;
    if (tip.body) {
      fitText(this.tooltipBody, tip.body, maxW - pad * 2 - 8, 160, 14);
    }
    const titleH = tip.title
      ? this.tooltipTitle.height * this.tooltipTitle.scale.y : 0;
    const bodyH = tip.body
      ? this.tooltipBody.height * this.tooltipBody.scale.y : 0;
    const contentW = Math.max(
      tip.title ? this.tooltipTitle.width * this.tooltipTitle.scale.x : 0,
      tip.body ? this.tooltipBody.width * this.tooltipBody.scale.x : 0);
    const w = clamp(contentW + pad * 2 + 10, 140, maxW);
    const h = clamp(titleH + bodyH + (titleH && bodyH ? 6 : 0) + 24, 44, 220);
    const above = anchorY - h - 10 >= vp.safe.top + 6;
    const y = above ? anchorY - h - 10 : anchorY + anchorH + 10;
    const centerX = anchorX + anchorW / 2;
    let x = centerX - w / 2;
    if (centerX < vp.w / 3) x = Math.min(x, anchorX);
    if (centerX > vp.w * 2 / 3) x = Math.max(x, anchorX + anchorW - w);
    x = clamp(x, vp.safe.left + 8,
      Math.max(vp.safe.left + 8, vp.w - vp.safe.right - w - 8));
    const clampedY = clamp(y, vp.safe.top + 6,
      Math.max(vp.safe.top + 6, vp.h - vp.safe.bottom - h - 6));
    drawTooltip(this.tooltipBg, w, h);
    // Losango apontando para o nó ancorado.
    const arrowX = clamp(centerX - x, 18, w - 18);
    diamond(this.tooltipBg, arrowX, above ? h - 1 : 1, 5, ORANGE, 0.95);
    let ty = 12;
    if (tip.title) {
      this.tooltipTitle.position.set(pad + 6, ty + titleH / 2);
      ty += titleH + (bodyH ? 6 : 0);
    }
    if (tip.body) {
      this.tooltipBody.position.set(pad + 6, ty + bodyH / 2);
    }
    this.tooltipBaseY = clampedY;
    this.tooltipBox.position.set(x, clampedY);
  }

  private updateTooltip(now: number): void {
    const item = this.tooltipItem;
    if (!item) return;
    if (!this.items.has(String(item.node.id))) {
      this.hideTooltip();
      return;
    }
    if (!this.tooltipBox.visible) {
      if (!this.tooltipShowAt || now < this.tooltipShowAt) return;
      // Hover precisa continuar sobre o nó; toque longo, pressionado.
      const still = this.tooltipTrigger === "hover"
        ? item.hover : item.pressAt > 0;
      if (!still) { this.hideTooltip(); return; }
      if (this.tooltipTrigger === "longpress") {
        item.longPressConsumed = true;
      }
      this.tooltipSig = "";
      this.renderTooltip();
      if (!this.tooltipItem) return;
      this.tooltipBox.visible = true;
      this.tooltipShownAt = now;
      this.tooltipBox.alpha = 0;
    }
    const age = now - this.tooltipShownAt;
    const t = clamp(age / 150, 0, 1);
    this.tooltipBox.alpha = t;
    this.tooltipBox.position.y = this.tooltipBaseY + (1 - t) * 5;
  }

  /**
   * Número/texto flutuante "juicy" em px da viewport (mesmas
   * coordenadas dos nós): nasce com pop, sobe e desaparece.
   * Ex.: ui.floatText("+12 madeira", x, y, 0x8fd694).
   */
  floatText(text: string, x: number, y: number,
    color?: number | string, opts: FloatTextOptions = {}): void {
    const clean = cleanUiLabel(String(text ?? ""));
    if (!clean || !Number.isFinite(x) || !Number.isFinite(y)) return;
    while (this.floats.length >= 28) {
      const old = this.floats.shift()!;
      old.text.destroy();
    }
    const t = makeText();
    setTextStyle(t, parseColor(color, ORANGE_HI), "900", "center", 0.4);
    t.style.fontSize = clamp(opts.size ?? 20, 12, 40);
    t.style.stroke = { color: 0x05070c, width: 4, alpha: 0.9 };
    t.text = clean;
    t.position.set(x, y);
    t.scale.set(0.55);
    this.floatsBox.addChild(t);
    this.floatSeq += 1;
    this.floats.push({
      text: t,
      start: performance.now(),
      x, y,
      drift: ((this.floatSeq % 5) - 2) * 7,
      duration: clamp(opts.duration ?? 1400, 600, 3000),
    });
  }

  private updateFloats(now: number): void {
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i]!;
      const t = (now - f.start) / f.duration;
      if (t >= 1) {
        f.text.destroy();
        this.floats.splice(i, 1);
        continue;
      }
      const rise = 1 - Math.pow(1 - t, 3);
      f.text.position.set(f.x + f.drift * t, f.y - 58 * rise);
      // Pop inicial, depois assenta.
      const pop = t < 0.18 ? 0.55 + (t / 0.18) * 0.63
        : t < 0.34 ? 1.18 - ((t - 0.18) / 0.16) * 0.18 : 1;
      f.text.scale.set(pop);
      f.text.alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;
    }
  }

  /** Topo da zona inferior reservada (hotbar/abas/seleção/confirmação). */
  private reservedBottomTop(): number | null {
    const vp = this.viewport;
    let top: number | null = null;
    for (const item of this.items.values()) {
      if (!item.root.visible) continue;
      const id = String(item.node.id ?? "");
      const action = String(item.node.action ?? "");
      const reserved = id === "dock" || id.startsWith("tab-")
        || isBuildDockNode(item.node) || isBuildCardNode(item.node)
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

  private renderToast(t: ToastMsg): void {
    const vp = this.viewport;
    const reservedTop = this.reservedBottomTop();
    const sig = [t.msg, t.loot, Math.round(vp.w), Math.round(vp.h),
      vp.safe.top, vp.safe.bottom, vp.safe.left, vp.safe.right,
      reservedTop === null ? "-" : Math.round(reservedTop)].join("|");
    if (sig === this.toastSig && this.toastBox.visible) return;
    this.toastSig = sig;
    const w = Math.min(vp.w - vp.safe.left - vp.safe.right - 24, 340);
    setTextStyle(this.toastText, t.loot ? 0xffe9c4 : CREAM,
      t.loot ? "800" : "700", "left");
    fitText(this.toastText, cleanUiLabel(t.msg), w - 74, 54, 13);
    const h = clamp(
      this.toastText.height * this.toastText.scale.y + 18, 50, 72);
    this.toastBg.clear();
    if (t.loot) {
      // Banner de recompensa: moldura âmbar, losangos, medalhão.
      panelShape(this.toastBg, w, h, 0x241a0c, 0.97, ORANGE,
        { borderWidth: 2.2 });
      diamond(this.toastBg, w - 14, 14, 4, ORANGE_HI);
      diamond(this.toastBg, w - 14, h - 14, 4, ORANGE_HI);
    } else {
      drawDarkPanel(this.toastBg, w, h, { alpha: 0.94 });
      this.toastBg.rect(3, 8, 4, Math.max(4, h - 16))
        .fill({ color: ORANGE, alpha: 0.95 });
    }
    drawMedallion(this.toastBg, t.icon, 34, h / 2, 42, {
      active: t.loot, completed: t.loot && t.icon === "check",
    });
    this.toastText.position.set(64, h / 2);
    const y = reservedTop !== null
      ? reservedTop - h - 10
      : vp.h - vp.safe.bottom - h - 96;
    this.toastBaseX = vp.w - vp.safe.right - w - 8;
    this.toastBox.position.set(
      this.toastBaseX,
      clamp(y, vp.safe.top + 8,
        Math.max(vp.safe.top + 8, vp.h - vp.safe.bottom - h - 8)),
    );
    this.toastFx.clear();
  }

  private showToast(t: ToastMsg): void {
    this.toastCurrent = t;
    this.toastSig = "";
    this.renderToast(t);
    this.toastBox.visible = true;
    this.toastBox.alpha = 0;
    this.toastStart = performance.now();
    this.toastUntil = this.toastStart + (t.loot ? 4600 : 3400);
  }

  /**
   * Chamado a cada quadro (performance.now): tooltip agendado,
   * textos flutuantes e toast (desliza, celebra, some).
   */
  update(now: number): void {
    this.updateTooltip(now);
    this.updateFloats(now);
    if (!this.toastBox.visible || !this.toastCurrent) return;
    const age = now - this.toastStart;
    const left = this.toastUntil - now;
    if (left <= 0) {
      const next = this.toastQueue.shift();
      if (next) this.showToast(next);
      else {
        this.toastBox.visible = false;
        this.toastCurrent = null;
        this.toastSig = "";
        this.toastFx.clear();
      }
      return;
    }
    const enter = clamp(age / 260, 0, 1);
    const ease = 1 - (1 - enter) * (1 - enter);
    this.toastBox.position.x = this.toastBaseX + (1 - ease) * 56;
    this.toastBox.alpha = Math.min(ease, left < 450 ? left / 450 : 1);
    if (this.toastCurrent.loot) {
      // Faíscas determinísticas cintilando sobre o banner.
      const fx = this.toastFx;
      fx.clear();
      const w = Math.min(
        this.viewport.w - this.viewport.safe.left
        - this.viewport.safe.right - 24, 340);
      for (let i = 0; i < 14; i++) {
        const px = 58 + ((i * 67) % Math.max(40, w - 76));
        const py = 8 + ((i * 29) % 44);
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(now / 240 + i * 1.7));
        diamond(fx, px, py, 2.6 * tw + 0.8,
          i % 3 === 0 ? GREEN_HI : ORANGE_HI, tw);
      }
    }
  }

  destroy(): void {
    this.container.destroy({ children: true });
    this.items.clear();
    this.closeBtn = null;
    this.toastQueue = [];
    this.toastCurrent = null;
    this.tooltipItem = null;
    this.tooltipSegment = null;
    this.floats = [];
  }
}

// ------------------------------------------------- nomes sorteados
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
// Espelha as regras óbvias (o Rust continua sendo a autoridade):
// chunk reivindicado p/ obra/campo, sem sobrepor construção/campo,
// sem água. Estrada/cerca cruzam o mapa — só trecho curto é inválido.

export interface PlacementCheck {
  kind: "build" | "field" | "road" | "fence" | "demolish";
  x: number; y: number; w: number; h: number;
  claimed: boolean | null;
  water: boolean;
  obstacles: { x: number; y: number; w: number; h: number }[];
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

// ------------------------------------------------------ tela inicial
// Título com réguas, card de save como slot de inventário com
// medalhão, objetivo em destaque e menu de placas embaixo.
// Tela grande: banner do nome no topo, menu centralizado embaixo.

export interface HomeInfo {
  hasSave: boolean;
  kingdom: string;
  detail: string;
  objective: string;
}

export function homeNodes(vp: ViewportInfo, info: HomeInfo): UiNode[] {
  const { w, h, safe } = vp;
  const large = w >= 760;
  const compact = h < 560;
  const cx = w / 2;
  const bw = Math.min(w - safe.left - safe.right - 40, large ? 440 : 364);
  const x = cx - bw / 2;
  const titleSize = compact ? 38 : large ? 70 : 54;
  const titleY = safe.top + (compact ? 8 : large ? h * 0.06 : h * 0.09);
  const nodes: UiNode[] = [];
  if (large && !compact) {
    const bannerW = Math.min(w - safe.left - safe.right - 80, 700);
    nodes.push({
      id: "home-banner", kind: "panel",
      x: cx - bannerW / 2, y: titleY - 16, w: bannerW, h: 138, label: "",
    });
  }
  const titleW = Math.min(w - safe.left - safe.right - 16, bw + 140);
  nodes.push(
    {
      id: "title", kind: "label",
      x: cx - titleW / 2, y: titleY, w: titleW, h: titleSize + 16,
      label: "MALORIA",
      style: { name: "title", fontSize: titleSize, color: "#f6f1e3" },
    },
    {
      id: "home-rule", kind: "bar",
      x: cx - Math.min(bw * 0.44, 180), y: titleY + titleSize + 22,
      w: Math.min(bw * 0.88, 360), h: 10, label: "",
      style: { name: "menu-rule" },
    },
    {
      id: "subtitle", kind: "label",
      x, y: titleY + titleSize + 40, w: bw, h: 34,
      label: "Governe um reino. A névoa guarda o mundo.",
      style: { name: "pill", fontSize: 14 },
    },
  );
  const btnH = compact ? 50 : 60;
  const gap = compact ? 8 : 12;
  const cardH = compact ? 92 : 106;
  const buttons = info.hasSave ? 3 : 1;
  const menuH = cardH + gap + buttons * btnH + (buttons - 1) * gap;
  let y = h - safe.bottom - (compact ? 10 : 26) - menuH;
  nodes.push({
    id: "home-card", kind: "panel", x, y, w: bw, h: cardH, label: "",
  });
  nodes.push(
    {
      id: "home-card-title", kind: "label",
      x: x + 16, y: y + 7, w: bw - 32, h: 28,
      label: info.kingdom
        || (info.hasSave ? "Reino salvo neste aparelho" : "Nenhum reino fundado ainda"),
      style: { name: "bold", fontSize: 17, align: "left", color: "#f6f1e3" },
    },
    {
      id: "home-card-detail", kind: "label",
      x: x + 60, y: y + 37, w: bw - 76, h: 20,
      label: info.detail
        || (info.hasSave
          ? "Continue de onde parou."
          : "Funde o primeiro reino e abra caminho na névoa."),
      style: { name: "small muted", fontSize: 13, align: "left" },
    },
    {
      id: "home-objective", kind: "label",
      x: x + 16, y: y + cardH - 34, w: bw - 32, h: 28,
      label: info.objective || "Funde seu reino para começar.",
      style: { name: "small", fontSize: 13, align: "left", color: "#ffd9a0" },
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

// --------------------------------------------------- tela de criação
// Painel de inventário com campos-poço (âncoras p/ os inputs HTML
// do renderer, teclado virtual sem prompt) e dado ao lado de cada
// campo. Paisagem: duas colunas. Tudo tocável >= 48px.

export interface CreateDraft { kingdom: string; king: string; seed: string }

export function createNodes(vp: ViewportInfo, _draft: CreateDraft): UiNode[] {
  const { w, h, safe } = vp;
  const compact = h < 560;
  const bw = Math.min(w - safe.left - safe.right - 24, compact ? 780 : 468);
  const x = (w - bw) / 2;
  const fieldH = 52;
  const diceW = 56;
  const nodes: UiNode[] = [];
  const field = (
    id: string, caption: string,
    fx: number, fy: number, fw: number, diceAction: string,
  ) => {
    nodes.push({
      id: `caption-${id.replace("field-", "")}`, kind: "label",
      x: fx, y: fy, w: fw, h: 24, label: caption,
      style: { name: "small bold", fontSize: 13, align: "left", color: "#ffb84d" },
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
    const panelH = 254;
    const top = Math.max(safe.top + 6, (h - panelH) / 2);
    const colW = (bw - 48) / 2;
    nodes.push({
      id: "create-panel", kind: "panel", x, y: top, w: bw, h: panelH, label: "",
    });
    nodes.push({
      id: "create-title", kind: "label",
      x: x + 16, y: top + 8, w: bw - 92, h: 40, label: "Criar reino",
      style: { name: "title", fontSize: 26, align: "left" },
    });
    nodes.push({
      id: "create-close", kind: "button",
      x: x + bw - 66, y: top + 8, w: 52, h: 52,
      label: "Fechar", action: "screen:home", style: "danger",
    });
    field("field-kingdom", "Nome do reino",
      x + 16, top + 68, colW, "random_name:kingdom");
    field("field-king", "Nome do rei/rainha",
      x + 32 + colW, top + 68, colW, "random_name:king");
    field("field-seed", "Seed do mundo",
      x + 16, top + 162, colW, "random_seed");
    nodes.push({
      id: "create-confirm", kind: "button",
      x: x + 32 + colW, y: top + 188, w: colW, h: 56,
      label: "Fundar reino", action: "create_confirm", style: "primary",
    });
    return nodes;
  }
  const panelH = 478;
  const top = clamp(safe.top + h * 0.05, safe.top + 10,
    Math.max(safe.top + 10, h - safe.bottom - panelH - 10));
  nodes.push({
    id: "create-panel", kind: "panel", x, y: top, w: bw, h: panelH, label: "",
  });
  nodes.push({
    id: "create-title", kind: "label",
    x: x + 16, y: top + 12, w: bw - 92, h: 44, label: "Criar reino",
    style: { name: "title", fontSize: 30, align: "left" },
  });
  nodes.push({
    id: "create-close", kind: "button",
    x: x + bw - 66, y: top + 10, w: 52, h: 52,
    label: "Fechar", action: "screen:home", style: "danger",
  });
  const fw = bw - 32;
  field("field-kingdom", "Nome do reino",
    x + 16, top + 72, fw, "random_name:kingdom");
  field("field-king", "Nome do rei/rainha",
    x + 16, top + 164, fw, "random_name:king");
  field("field-seed", "Seed do mundo",
    x + 16, top + 256, fw, "random_seed");
  nodes.push({
    id: "create-hint", kind: "label",
    x: x + 16, y: top + 348, w: fw, h: 28,
    label: "Mesma seed, mesmo mundo · toque para digitar · dado sorteia",
    style: { name: "small muted", fontSize: 13 },
  });
  nodes.push({
    id: "create-confirm", kind: "button",
    x: x + 16, y: top + 388, w: fw, h: 64,
    label: "Fundar reino", action: "create_confirm", style: "primary",
  });
  return nodes;
}

// -------------------------------------------------- UI de emergência
// Se o Rust ainda não respondeu, nunca tela preta: home jogável e
// HUD mínimo locais, mesmos contratos de ação, mesmo visual novo.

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
      x: safe.left + 10, y: safe.top + 8, w: 156, h: 42,
      label: "Maloria", style: "pill",
    },
    {
      id: "hud-save", kind: "button",
      x: vp.w - safe.right - 120, y: safe.top + 8, w: 54, h: 50,
      label: "Salvar", action: "save", style: "mc",
    },
    {
      id: "hud-home", kind: "button",
      x: vp.w - safe.right - 62, y: safe.top + 8, w: 54, h: 50,
      label: "Início", action: "screen:home", style: "mc",
    },
  ];
  const speeds = [0, 1, 2, 4, 12, 30];
  const bw = 52;
  const total = speeds.length * (bw + 6) - 6;
  let x = (vp.w - total) / 2;
  const y = vp.h - safe.bottom - 66;
  for (const s of speeds) {
    nodes.push({
      id: `speed-${s}`, kind: "button",
      x, y, w: bw, h: 54,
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
  const tw = Math.min(98,
    (vp.w - safe.left - safe.right - 20) / tools.length - 6);
  let tx = (vp.w - (tools.length * (tw + 6) - 6)) / 2;
  const ty = y - 62;
  for (const [id, label] of tools) {
    nodes.push({
      id: `tool-${id}`, kind: "button",
      x: tx, y: ty, w: tw, h: 54,
      label, action: `tool:${id}`,
      style: tool === id ? "active" : "mc",
    });
    tx += tw + 6;
  }
  return nodes;
}
