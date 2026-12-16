// Contrato de menus/gavetas/diálogos no celular (print do Richard:
// gaveta Reino/Trilha ocupando a tela, sem botão de fechar visível).
//
// Causa raiz: o X morava DENTRO da área rolável — na gaveta de governo,
// depois das 9 abas numa nav overflow-x-auto (nascia fora da tela);
// em Construir/seleção/popovers/caverna/resumo/recuperar, no cabeçalho
// dentro do overflow-y-auto (rolava para fora). Regra travada aqui para
// CADA menu: X ≥44px fixo no topo, irmão da área que rola; fecha por
// toque fora/Esc/X/escolher; um menu por vez; altura máxima com
// rolagem interna; nunca cobre a doca sem saída; safe-area; texto sem
// cortar. E os botões: textura madeira/dourado, estados claros, ≥44px.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clampPopoverPosition, popoverWidth } from "../src/ui-menus";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/theme.css", import.meta.url), "utf8");

function slice(from: string, to: string): string {
  const a = app.indexOf(from);
  const b = app.indexOf(to, a + from.length);
  expect(a, from).toBeGreaterThanOrEqual(0);
  expect(b, to).toBeGreaterThan(a);
  return app.slice(a, b);
}
function rule(selector: string): string {
  const blocks: string[] = [];
  let i = css.indexOf(`${selector} {`);
  while (i >= 0) {
    blocks.push(css.slice(i, css.indexOf("}", i)));
    i = css.indexOf(`${selector} {`, i + selector.length);
  }
  expect(blocks.length, `regra ${selector}`).toBeGreaterThan(0);
  return blocks.join("\n");
}
// o X de fechar é sempre alvo de 44px (h-11 w-11), nunca menor
const X44 = "grid h-11 w-11 shrink-0 place-items-center";

describe("gaveta de governo (Reino/Terra/Mundo/Mais) — a do print", () => {
  const nav = slice("function GovTabNav", "function ProgressionTrail");
  it("X fora da fileira rolável das abas, fixo e ≥44px", () => {
    const navClose = nav.indexOf("</nav>");
    const x = nav.indexOf('aria-label="Fechar painel de governo"');
    expect(x).toBeGreaterThan(navClose); // irmão da nav, não o 10º item dela
    expect(nav).toContain(`className="btn-ghost ${X44} rounded-full"`);
    expect(nav).toContain('className="tab-nav gov-tabs scroll-thin flex min-w-0 flex-1 gap-1 overflow-x-auto"');
    expect(nav).not.toContain("ml-auto"); // nada de empurrar o X para fora
  });
  it("aba ativa é trazida para a vista ao abrir/trocar (Mais ≠ Reino parado)", () => {
    expect(nav).toContain("scrollIntoView({ block: \"nearest\", inline: \"center\" })");
  });
  it("celular: altura máxima, rolagem interna, acima da doca, toque fora fecha", () => {
    expect(app).toContain("max-h-[min(60dvh,calc(100dvh-176px))]");
    expect(app).toContain("bottom-[calc(62px+env(safe-area-inset-bottom))]");
    // backdrop só até a doca: a doca continua tocável (saída sempre à vista)
    expect(app).toContain('className="absolute inset-x-0 top-0 bottom-[calc(62px+env(safe-area-inset-bottom))] z-40 cursor-default md:hidden"');
    expect(app).toContain("left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))]");
  });
  it("desktop: gaveta lateral com a mesma barra (X fixo) e rolagem interna", () => {
    expect(app).toContain('className="gov-drawer panel-leather modal-in absolute bottom-2 right-2 top-2 z-50 hidden');
    expect(app).toContain('<div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-3 pb-4 pt-1">{panel}</div>');
  });
});

describe("popovers ancorados (Ritmo, Previsão, Despensa, Mapa)", () => {
  const pop = slice("function AnchoredPopover", "function GovTabNav");
  it("cartão flex-col overflow-hidden: cabeçalho fixo, corpo rola", () => {
    expect(pop).toContain("fixed z-40 flex flex-col overflow-hidden");
    expect(pop).not.toContain("overflow-y-auto");
    expect(pop).toContain("maxHeight: \"calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))\"");
  });
  it("fecha por toque fora e Esc; clamp respeita safe-area", () => {
    expect(pop).toContain('aria-label={`Fechar: ${props.label}`} onClick={props.onClose}');
    expect(pop).toContain('if (e.key === "Escape") props.onClose();');
    expect(pop).toContain("readSafeInsets()");
    expect(css).toContain("--safe-top: env(safe-area-inset-top, 0px);");
  });
  it("cada popover tem cabeçalho shrink-0 com X 44px + corpo rolável irmão", () => {
    for (const label of [
      "Fechar o menu de velocidade", "Fechar menu do mapa",
    ]) {
      expect(app, label).toContain(`aria-label="${label}"`);
    }
    expect(app).toContain('<div className="mb-2 flex shrink-0 items-center justify-between gap-2">');
    const forecast = slice("function ForecastDetail", "function runFase2Action");
    expect(forecast).toContain('className="flex min-h-0 flex-1 flex-col"');
    expect(forecast).toContain('className="mb-2 flex shrink-0 items-center justify-between gap-2"');
    expect(forecast.indexOf('aria-label="Fechar a previsão"'))
      .toBeLessThan(forecast.indexOf("overflow-y-auto"));
    const stock = slice("function StockPanel", "function GameScreen");
    expect(stock.indexOf('aria-label="Fechar o estoque"'))
      .toBeLessThan(stock.indexOf("overflow-y-auto"));
    expect(stock).toContain(`className="btn-ghost ${X44} rounded-full"`);
  });
  it("clamp com safe-area: notch em paisagem não cobre o popover", () => {
    const phone = { width: 740, height: 360 }; // paisagem, notch à esquerda
    const insets = { top: 0, right: 0, bottom: 21, left: 47 };
    const pos = clampPopoverPosition(
      { left: 60, right: 104, top: 8, bottom: 52 },
      { width: 300, height: 200 }, phone, 8, 8, insets);
    expect(pos.left).toBeGreaterThanOrEqual(47 + 8);
    expect(pos.top + 200).toBeLessThanOrEqual(360 - 21 - 8);
    expect(popoverWidth(460, 360, 8, { top: 0, right: 0, bottom: 0, left: 47 }))
      .toBe(360 - 16 - 47);
  });
});

describe("Construir e seleção (folhas sobre o mapa)", () => {
  it("Construir: cabeçalho fixo com X, corpo rola, não cobre a doca", () => {
    const build = slice("function BuildMenu", "function ResourceChip");
    expect(build).toContain("flex max-h-[min(76%,calc(100dvh-190px))] flex-col overflow-hidden");
    expect(build.indexOf('aria-label="Fechar menu de construção"'))
      .toBeLessThan(build.indexOf("overflow-y-auto"));
    expect(build).toContain(`className="btn-ghost ${X44} rounded-lg"`);
    expect(build).toContain("left-[max(0.5rem,env(safe-area-inset-left))]");
    // toque no mapa fecha (handlePointerDown) e Esc fecha (cadeia do GameScreen)
    expect(app).toContain("setBuildMenuOpen(false);\n    setMapMenuOpen(false);");
  });
  it("seleção: X absoluto irmão da área rolável, altura máxima", () => {
    const sel = slice("function SelectionPanel", "function PanelContent");
    expect(sel).toContain("flex max-h-[min(60%,calc(100dvh-220px))] flex-col overflow-hidden");
    expect(sel.indexOf('aria-label="Fechar detalhes"'))
      .toBeLessThan(sel.indexOf("overflow-y-auto"));
    expect(sel).toContain('className="btn-ghost absolute right-2 top-2 z-10 grid h-11 w-11 place-items-center rounded-lg"');
  });
});

describe("Central de Cartas, mapa do mundo, caverna, resumo, recuperar, decisão", () => {
  it("Cartas: cabeçalho fixo com X 44px, Esc só fecha ela, safe-area", () => {
    const inbox = slice("function InboxPanel", "const MAP_OUTLINE");
    expect(inbox).toContain('<header className="inbox-head shrink-0');
    expect(inbox).toContain("env(safe-area-inset-top)");
    expect(inbox).toContain("env(safe-area-inset-right)");
    expect(inbox).toContain(`className="btn-ghost ${X44} rounded-xl"`);
    expect(inbox).toContain("e.stopPropagation();");
    expect(inbox).toContain('window.addEventListener("keydown", onKey, true);');
    expect(inbox.indexOf('aria-label="Fechar central de cartas"'))
      .toBeLessThan(inbox.indexOf("overflow-y-auto"));
  });
  it("mapa do mundo: X na linha do título, ferramentas quebram embaixo, 44px", () => {
    const journey = slice("function JourneyMap", "function StockPanel");
    const x = journey.indexOf('aria-label="Fechar o mapa (Esc)"');
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThan(journey.indexOf('role="toolbar"'));
    expect(journey).toContain('className="journey-tool shrink-0"');
    expect(rule(".journey-tool")).toContain("width: 2.75rem");
    expect(rule(".journey-tool")).toContain("height: 2.75rem");
    expect(journey).toContain("pt-safe pb-safe");
  });
  it("caverna e resumo: X absoluto fora da rolagem, modal-safe, toque fora/Esc", () => {
    const cave = slice("function CaveInterior", "function SeasonSummaryCard");
    expect(cave).toContain('className="modal-safe fixed inset-0 z-[58]');
    expect(cave).toContain("flex max-h-full w-full max-w-[560px] flex-col overflow-hidden");
    expect(cave.indexOf('aria-label="Sair da caverna" onClick={props.onClose}\n          className="btn-ghost absolute'))
      .toBeGreaterThanOrEqual(0);
    expect(cave.indexOf("btn-ghost absolute right-3 top-3"))
      .toBeLessThan(cave.indexOf("overflow-y-auto"));
    const season = slice("function SeasonSummaryCard", "function TrainingPanel");
    expect(season).toContain('className="modal-safe fixed inset-0 z-[58]');
    expect(season).toContain("flex max-h-full w-full max-w-[520px] flex-col overflow-hidden");
    expect(season.indexOf("btn-ghost absolute right-3 top-3"))
      .toBeLessThan(season.indexOf("overflow-y-auto"));
    expect(season).toContain("e.stopPropagation();");
  });
  it("recuperar mundo: X fixo, toque fora e Esc fecham", () => {
    const err = slice("function OpenErrorPanel", "function AboutMaloriaCard");
    expect(err).toContain('if (e.key === "Escape") props.onClose();');
    expect(err).toContain('className="absolute inset-0 cursor-default"');
    expect(err.indexOf("btn-ghost absolute right-3 top-3"))
      .toBeLessThan(err.indexOf("overflow-y-auto"));
    expect(err).toContain("flex max-h-full w-full max-w-lg flex-col overflow-hidden");
  });
  it("evento/fim de jogo: decisão é a saída — escolhas ≥44px, rolagem interna", () => {
    const shell = slice("function ModalShell", "function EventModal");
    expect(shell).toContain("modal-safe fixed inset-0 z-[60]");
    expect(shell).toContain("flex max-h-full w-full max-w-lg flex-col overflow-hidden");
    expect(app).toContain('className="btn-ghost min-h-11 w-full rounded-xl p-3 text-left"');
  });
  it("modal-safe respeita safe-area nos 4 lados", () => {
    const r = rule(".modal-safe");
    for (const side of ["top", "right", "bottom", "left"]) {
      expect(r, side).toContain(`env(safe-area-inset-${side})`);
    }
  });
});

describe("um menu por vez e saídas das barras do mapa", () => {
  it("resumo automático espera qualquer menu fechar; manual abre na hora", () => {
    expect(app).toContain("const menuAberto = props.panelOpen || buildMenuOpen || mapMenuOpen");
    expect(app).toContain("!caveOpenId && !menuAberto");
  });
  it("pesca, confirmação, foto, dica e próximo passo têm X/saída ≥44px", () => {
    expect(app).toContain('aria-label="Guardar a vara e fechar a pesca"');
    expect(app).toContain('aria-label="Cancelar o desenho e apagar a prévia"');
    expect(app).toContain('className="btn-royal flex min-h-11 items-center gap-2 rounded-xl px-4 py-2.5 font-bold"');
    expect(app).toContain('aria-label="Sair do modo foto (Esc)"');
    expect(app).toContain('className="map-chip-close grid h-11 w-11 shrink-0 place-items-center"');
    // pesca/confirmação moram dentro da área do mapa: nunca sobre a doca
    expect(app).toContain('className="glass-panel modal-in absolute bottom-16 left-1/2 z-20');
    expect(app).toContain('className="confirm-bar glass-panel modal-in absolute bottom-2 left-2 right-[68px] z-20');
  });
  it("ícones do HUD e ritmo ≥44px também no celular", () => {
    expect(app).not.toContain("grid h-10 w-10 shrink-0 place-items-center rounded-full");
    expect(app).toContain("speed-btn btn-iron-round grid h-11 min-w-11");
    expect(app).toContain("speed-btn btn-speed-plate flex h-11 min-w-12");
  });
});

describe("botões: textura madeira/dourado, estados claros, ≥44px", () => {
  it("principal dourado com veio, bevel e alvo mínimo", () => {
    const r = rule(".btn-royal");
    expect(r).toContain("repeating-linear-gradient(90deg");
    expect(r).toContain("min-height: 44px");
    expect(r).toContain("inset 0 1px 0 rgba(255, 248, 220, 0.8)");
    expect(css).toContain(".btn-royal:active");
    expect(css).toContain(".btn-royal:disabled");
  });
  it("secundário madeira fosca legível; ativo dourado com anel interno", () => {
    const r = rule(".btn-ghost");
    expect(r).toContain("repeating-linear-gradient(90deg");
    expect(r).toContain("min-height: 44px");
    expect(r).toContain("text-shadow: 0 1px 1px rgba(30, 20, 10, 0.55)");
    const pressed = rule('.btn-ghost[aria-pressed="true"], .btn-ghost[aria-expanded="true"]');
    expect(pressed).toContain("inset 0 0 0 1px rgba(255, 248, 220, 0.55)");
    expect(css).toContain(".btn-ghost:active");
    expect(css).toContain(".btn-ghost:disabled");
  });
  it("tábuas, perigo, chips, construir e vidro: mesma família, ≥44px", () => {
    expect(rule(".btn-block, .btn-block-ghost")).toContain("min-height: 44px");
    expect(rule(".btn-block, .btn-block-ghost")).toContain("border-radius: 6px"); // tábua, sem oval
    expect(rule(".btn-danger")).toContain("min-height: 44px");
    expect(rule(".chip-filter")).toContain("min-height: 44px");
    expect(rule(".chip-filter")).toContain("repeating-linear-gradient(90deg");
    expect(rule(".btn-build-plate")).toContain("min-height: 48px");
    expect(rule(".btn-build-plate")).toContain("border-radius: 999px");
    expect(rule("button.glass")).toContain("min-height: 44px");
    expect(rule("button.glass")).toContain("min-width: 44px");
    expect(css).toContain(".btn-block:disabled, .btn-block-ghost:disabled");
    expect(css).toContain(".chip-filter:disabled");
    expect(css).toContain(".journey-tool:disabled");
  });
  it("hover só onde há mouse (sem hover grudado no toque) e foco visível", () => {
    expect(css).toContain("@media (hover: hover) { .btn-royal:hover");
    expect(css).toContain("@media (hover: hover) { .btn-danger:hover");
    expect(css).toContain("button:focus-visible");
    expect(css).toContain("outline: 3px solid var(--accent-bright)");
  });
  it("doca/abas: ativo inconfundível sem deformar (raios como estavam)", () => {
    expect(rule(".tab-nav button")).toContain("border-radius: 999px");
    expect(rule(".dock-nav button")).toContain("border-radius: 12px");
    expect(rule('.dock-nav button[aria-pressed="true"]'))
      .toContain("inset 0 3px 0 var(--accent-bright)");
  });
});
