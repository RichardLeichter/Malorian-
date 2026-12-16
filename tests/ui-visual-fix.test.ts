// Correção visual profunda (frente C, prints de 2026-12-16):
// regressão dos defeitos de UI — oval preto do Construir/chips,
// ponta de seta do Entregar, HUD truncando Primavera/Previsão,
// Próximo passo cortado, minimapa vazio, fivela do Importar e
// cartas roxas. Lê App.tsx/theme.css (estrutura e classes), sem DOM.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HOME_BG_MOBILE, HOME_BG_WIDE } from "../src/home-bg";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/theme.css", import.meta.url), "utf8");

// bloco CSS de uma classe (última regra: a correção vence a cascata)
function rule(selector: string): string {
  const i = css.lastIndexOf(`${selector} {`);
  expect(i, `regra ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(i, css.indexOf("}", i));
}

describe("placas retangulares — nunca oval preto", () => {
  it("Construir usa btn-build-plate, sem glass/rounded-full", () => {
    expect(app).toContain('className="btn-build-plate flex min-h-12');
    expect(app).not.toContain("glass flex min-h-11 items-center gap-2 rounded-full");
  });

  it("btn-build-plate e chip-filter têm raio moderado (não 50%/999px)", () => {
    for (const sel of [".btn-build-plate", ".chip-filter"]) {
      const r = rule(sel);
      const m = r.match(/border-radius:\s*([\d.]+)px/);
      expect(m, sel).not.toBeNull();
      expect(Number(m?.[1])).toBeGreaterThanOrEqual(6);
      expect(Number(m?.[1])).toBeLessThanOrEqual(14);
      expect(r).not.toMatch(/border-radius:[^;]*(50%|999)/);
    }
  });

  it("chip de filtro ativo é verde-musgo e alvo >= 44px", () => {
    expect(rule(".chip-filter")).toContain("min-height: 44px");
    expect(rule('.chip-filter[aria-pressed="true"]')).toContain("--moss-matte");
  });

  it("filtros das Cartas e categorias de obra usam chip-filter", () => {
    expect(app).toContain('className="chip-filter px-3.5');
    expect(app).toContain('className="chip-filter flex items-center');
    expect(app).toContain('className="chip-filter min-h-11');
    // nenhum filtro largo volta a ser btn-ghost rounded-full (oval de ferro)
    expect(app).not.toContain("btn-ghost rounded-full px-3.5");
    expect(app).not.toContain("btn-ghost flex items-center gap-1 rounded-full px-3.5");
  });

  it("abas de governo retangulares", () => {
    expect(rule(".tab-nav button.btn-ghost")).toContain("border-radius: 9px");
  });
});

describe("Entregar sem ponta de seta", () => {
  it("cantoneiras do btn-play/btn-block são pequenas (pernas curtas)", () => {
    // triângulos de 13-17px se encontravam em botão de ~48px e viravam seta
    expect(css).not.toContain("var(--iron-3) 14px 17px");
    expect(css).not.toContain("var(--iron-3) 12px 15px");
    expect(css).toContain("var(--iron-2) 0 7px, var(--iron-3) 8px 10px, transparent 11px");
  });

  it("Entregar é placa verde retangular com alvo >= 48px", () => {
    expect(app).toContain('className="btn-play flex min-h-12 flex-1');
  });
});

describe("HUD sem truncar em 360px", () => {
  it("estação inteira, sem truncate, ano/era em sublinha", () => {
    expect(app).toContain('className="hud-season font-display font-bold"');
    expect(app).toContain('className="hud-season-sub"');
    expect(app).not.toContain("truncate font-display");
    expect(rule(".hud-season")).toContain("white-space: nowrap");
  });

  it("previsão em 4 células Hoje/Amanhã/+2/Rio, sem reticências", () => {
    expect(app).toContain('className="forecast-strip"');
    expect(app).toContain('className="forecast-when">{d.when}');
    expect(app).toContain('"Cheia"');
    const strip = app.slice(app.indexOf("function ForecastStrip"), app.indexOf("function ForecastDetail"));
    expect(strip).not.toContain("truncate");
    expect(strip).not.toContain("Previsão</span>");
    expect(rule(".forecast-strip")).toContain("grid-template-columns: repeat(4, minmax(0, 1fr))");
    expect(rule(".forecast-what")).toContain("white-space: nowrap");
  });

  it("Estoque mora na linha da previsão (linha 1 respira)", () => {
    expect(app).toContain("hud-stock-btn");
    expect(app.indexOf("hud-stock-btn")).toBeGreaterThan(app.indexOf('variant="row"'));
  });
});

describe("Próximo passo com texto inteiro", () => {
  it("sem truncate, quebra bonita, X em alvo de 44px", () => {
    expect(app).toContain('className="next-step-card flex w-full');
    expect(app).toContain("min-h-11 min-w-0 flex-1 break-words");
    expect(app).not.toContain('className="min-w-0 truncate text-left"');
    expect(app).toContain('className="map-chip-close grid h-11 w-11');
    const r = rule(".map-chip, .next-step-card");
    expect(r).toContain("border-radius: 12px");
  });
});

describe("minimapa legível e com conteúdo", () => {
  it("névoa do minimapa é véu translúcido sobre o terreno pintado", () => {
    expect(app).toContain('const MINIMAP_FOG_A = "rgba(226,204,158,0.52)"');
    expect(app).toContain("? MINIMAP_FOG_A : MINIMAP_FOG_B");
  });

  it("container maior, moldura de madeira, rótulo Mapa, contraste", () => {
    expect(app).toContain('className="minimap-btn relative overflow-hidden"');
    expect(app).toContain("h-[74px] w-[108px]");
    expect(app).toContain('className="minimap-label"');
    expect(rule(".minimap-btn")).toContain("border: 3px solid");
    expect(rule(".minimap-canvas")).toContain("saturate(1.22)");
  });

  it("capital e janela da câmera bem visíveis", () => {
    expect(app).toContain("arc(ox + CAPITAL.x * sx, oy + CAPITAL.y * sy, 6.4");
    expect(app).toContain("ctx.lineWidth = 3.6;");
  });
});

describe("tela inicial fiel às prévias aprovadas (frente D)", () => {
  it("hero é a arte aprovada recortada, sem botão falso embutido", () => {
    expect(app).toContain("srcSet={HOME_BG_WIDE}");
    expect(app).toContain("src={HOME_BG_MOBILE}");
    expect(app).toContain('media="(min-width: 680px)"');
    expect(app).toContain("MALORIA — um reino, quatro estações");
    // fundo SVG chapado aposentado
    expect(app).not.toContain("IllustratedMapBackdrop");
    expect(app).not.toContain("MaloriaLogo");
  });

  it("assets embutidos como data URI (publicação rejeita binário)", () => {
    // bytes reais por trás do base64, sem arquivo .webp em public/
    const bytes = (uri: string) =>
      Buffer.from(uri.replace("data:image/webp;base64,", ""), "base64").length;
    expect(HOME_BG_MOBILE.startsWith("data:image/webp;base64,UklGR")).toBe(true);
    expect(HOME_BG_WIDE.startsWith("data:image/webp;base64,UklGR")).toBe(true);
    expect(bytes(HOME_BG_MOBILE)).toBeGreaterThan(40_000);
    expect(bytes(HOME_BG_WIDE)).toBeGreaterThan(40_000);
    expect(bytes(HOME_BG_MOBILE) + bytes(HOME_BG_WIDE)).toBeLessThan(350_000);
    expect(existsSync(new URL("../public/home-bg-mobile.webp", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../public/home-bg-wide.webp", import.meta.url))).toBe(false);
  });

  it("ícone integrado sem caixa escura, dourado esculpido", () => {
    const r = rule(".btn-block-icon");
    expect(r).toContain("background: none");
    expect(r).toContain("border: none");
    expect(r).toContain("drop-shadow");
  });

  it("Continuar quebra título e nome em linhas próprias", () => {
    expect(app).toContain('className="home-continue-title"');
    expect(app).toContain('className="home-continue-name">{latest.name}');
    expect(app).not.toContain("`Continuar · ${latest.name}`}</span>");
  });

  it("Criar é tábua com martelos cruzados; Importar couro com fivela GRANDE", () => {
    expect(app).toContain("btn-crossed-tools");
    expect(app).toContain("btn-leather home-import home-main-btn");
    expect(css).toContain(".home-import::after {");
    expect(css).toContain("width: 44px");
    expect(css).toContain("height: 52px");
    // texto/ícone à direita da correia, sem cobrir
    expect(css).toContain("padding-left: 100px");
    // doca pequena: versão simplificada legível
    expect(rule(".dock-nav button.btn-leather::after")).toContain("width: 11px");
  });

  it("botões grandes com cantoneiras grandes proporcionais (altura de placa)", () => {
    expect(css).toContain("min-height: 80px");
    expect(css).toContain("42px 42px, 42px 42px, 42px 42px, 42px 42px");
  });

  it("Seus Mundos continua pergaminho claro; larga põe mundos à direita", () => {
    expect(app).toContain('aria-label="Seus mundos salvos" className="menu-card home-card home-worlds');
    expect(rule(".home-card")).toContain("#f7ecd0");
    expect(css).toContain(".home-actions:has(.home-worlds)");
    expect(css).toContain("grid-column: 2");
  });
});

describe("botões ricos da folha Modelo B (frente D)", () => {
  it("madeira com veio multi-camada, nós e emendas de tábua", () => {
    expect(css).toContain("--grain-dark:");
    expect(css).toContain("--wood-knots:");
    expect(css).toContain("--plank-seams:");
    expect(css).toContain("--leather-grain:");
  });

  it("pausa redonda de ferro batido com rebites; velocidade placa com »", () => {
    expect(css).toContain("repeating-conic-gradient(from 8deg");
    expect(css).toContain('.btn-speed-plate.speed-btn-active::before');
    expect(css).toContain('content: "»"');
  });

  it("aba ativa dourada brilhante com losango; inativa esmaecida", () => {
    const active = rule('.dock-nav button[aria-pressed="true"], .tab-nav button[aria-pressed="true"]');
    expect(active).toContain("rgba(255, 214, 110, 0.85)");
    expect(css).toContain('.dock-nav button[aria-pressed="true"]::after');
    expect(rule(".dock-nav button, .tab-nav button")).toContain("color: #bfa77e");
  });

  it("perigo vermelho com riscos; desativado cinza; bloqueado com cadeado", () => {
    expect(rule(".btn-danger")).toContain("#a83a2a");
    expect(css).toContain("grayscale(0.82)");
    expect(app).toContain('"btn-locked"');
    expect(app).toContain('className="btn-locked-icon"');
    expect(app).not.toContain("🔒");
    expect(rule(".btn-locked, .btn-ghost.btn-locked:disabled")).toContain("#76726a");
  });

  it("couro com costura tracejada em volta", () => {
    expect(css).toContain("border: 2px dashed rgba(255, 232, 196, 0.55)");
  });
});

describe("Cartas em pergaminho, sem roxo fora da identidade", () => {
  it("pedido e cartas usam letter-card claro com tinta marrom", () => {
    expect(app).toContain('className="letter-card letter-card--request p-3.5"');
    expect(app).toContain("letter-card--unread");
    expect(app).not.toContain("bg-[#3a2430]");
    expect(app).not.toContain("text-[#f0c8d8]");
    const r = rule(".letter-card");
    expect(r).toContain("#f7ecd0");
    expect(r).toContain("color: #46301c");
  });

  it("chips de pedido legíveis no pergaminho", () => {
    expect(app).toContain("letter-chip--ok");
    expect(app).toContain("letter-chip--pay");
    expect(rule(".letter-chip--ok")).toContain("#3c5518");
  });
});
