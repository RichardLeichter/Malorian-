// Contrato visual ORIGINAL do Maloria (volta ao estilo original,
// 2026-12-16): tela inicial com WorldBackdrop/paintWorldMap e logotipo
// em arco de céu, tábuas btn-block/btn-block-ghost, HUD panel-leather,
// doca btn-ghost e Cartas comuns — com as adaptações novas (previsão,
// Ritmo, Central de Cartas, minimapa legível) vestidas nesse mesmo
// vocabulário. Substitui os contratos das identidades rejeitadas
// (pergaminho ilustrado, folha colorida, arte gerada da tela inicial):
// nada daquilo pode voltar, e as regressões reais que aqueles testes
// pegavam (oval deformado, truncate, menu que não fecha, minimapa
// vazio) continuam travadas aqui. Lê App.tsx/theme.css, sem DOM.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../src/theme.css", import.meta.url), "utf8");

// fatia de uma função do App (do marcador inicial ao próximo marcador)
function slice(from: string, to: string): string {
  const a = app.indexOf(from);
  const b = app.indexOf(to, a + from.length);
  expect(a, from).toBeGreaterThanOrEqual(0);
  expect(b, to).toBeGreaterThan(a);
  return app.slice(a, b);
}
// blocos CSS de uma classe (todas as regras do seletor juntas: a
// principal, a adaptação e os ajustes de media query)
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

const menu = slice("function MenuScreen", "function SeedPreview");

describe("tela inicial original: fundo do mundo, sem arte gerada", () => {
  it("fundo é foto do mundo recente ou WorldBackdrop/paintWorldMap gerado na hora", () => {
    expect(app).toContain("function paintWorldMap(");
    expect(app).toContain("function WorldBackdrop(");
    expect(menu).toContain('latest?.thumbnail ? (');
    expect(menu).toContain('<WorldBackdrop seed={bgSeed} startPos="aleatorio" worldSize="pequeno" />');
    // mapa Pequeno sorteado para abrir; seed nunca à vista no fundo
    expect(menu).toContain("const [bgSeed] = useState(() => randomSeedText());");
    const backdrop = slice("function WorldBackdrop", "function MaloriaLogo");
    expect(backdrop).toContain("paintWorldMap(canvas, world, { scale: 2, marker: true, cover: true });");
    expect(backdrop).toContain('className="backdrop-drift backdrop-in absolute inset-0 h-full w-full object-cover"');
  });

  it("nenhuma arte embutida da identidade rejeitada (home-bg aposentado)", () => {
    expect(existsSync(new URL("../src/home-bg.ts", import.meta.url))).toBe(false);
    expect(app).not.toContain("home-bg");
    expect(app).not.toContain("HOME_BG");
    expect(app).not.toContain("data:image/webp");
    expect(css).not.toContain("home-bg");
  });

  it("logotipo original: MALORIA em blocos sobre arco de céu com ciclo diurno", () => {
    const logo = slice("function MaloriaLogo", "function BackupsList");
    for (const cls of ["maloria-logo", "maloria-sky", "maloria-stars", "maloria-sun",
      "maloria-moon", "maloria-cloud maloria-cloud-1", "maloria-cloud maloria-cloud-2",
      "maloria-hill maloria-hill-left", "maloria-hill maloria-hill-right",
      "maloria-ground", "maloria-name"]) {
      expect(logo, cls).toContain(`className="${cls}"`);
    }
    expect(logo).toContain('<h1 className="maloria-name">MALORIA</h1>');
    expect(menu).toContain("<MaloriaLogo />");
    // arco de céu e fonte quadrada de blocos, animação só por transform
    expect(rule(".maloria-sky")).toContain("border-radius: 50% 50% 18px 18px / 92px 92px 18px 18px");
    expect(rule(".maloria-name")).toContain("font-family: var(--font-block)");
    expect(css).toContain("@keyframes maloria-sky");
    expect(css).toContain("@keyframes maloria-orbit");
    expect(css).toContain("prefers-reduced-motion");
  });
});

describe("tela inicial original: ordem, tábuas e sem manual/Valdora", () => {
  it("ordem Continuar → Seus mundos → Criar → Importar → Como funciona", () => {
    const idx = [
      menu.indexOf("`Continuar · ${latest.name}`"),
      menu.indexOf('aria-label="Seus mundos salvos"'),
      menu.indexOf('${latest ? "btn-block-ghost" : "btn-block"} flex w-full items-center gap-3'),
      menu.indexOf('className="btn-block-ghost flex w-full cursor-pointer items-center gap-3'),
      menu.indexOf("<AboutMaloriaCard />"),
    ];
    for (const i of idx) expect(i).toBeGreaterThanOrEqual(0);
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
    // logotipo acima de tudo
    expect(menu.indexOf("<MaloriaLogo />")).toBeLessThan(idx[0] as number);
  });

  it("Continuar é tábua dourada btn-block com nome inteiro (break-words)", () => {
    expect(menu).toContain('className="btn-block flex w-full items-center gap-3 px-4 py-3.5 text-left text-[17px] disabled:opacity-70"');
    expect(menu).toContain('<span className="block break-words leading-tight">');
    expect(menu).toContain('className="btn-block-sub mt-0.5 block text-[13px] font-semibold leading-snug opacity-90"');
    expect(menu).toContain('aria-label={`Continuar o reinado de ${latest.name}:');
  });

  it("Seus mundos em glass-panel; Jogar btn-block; ações btn-ghost", () => {
    expect(menu).toContain('aria-label="Seus mundos salvos" className="glass-panel rounded-2xl p-2.5"');
    expect(menu).toContain('className="btn-block flex min-h-11 w-full shrink-0 items-center justify-center gap-1.5 px-3.5 py-2.5 text-[14px] disabled:opacity-70 min-[520px]:w-auto"');
    for (const label of ["Renomear", "Duplicar", "Exportar", "Backups", "Excluir"]) {
      expect(menu, label).toContain(label);
    }
    expect(menu).toContain('className="btn-danger shrink-0 px-3 py-2 text-[13px]">Excluir</button>');
  });

  it("Criar e Importar são tábuas btn-block/btn-block-ghost com ícone em quadradinho", () => {
    expect(menu).toContain('{latest ? "Criar mundo novo" : "Começar a governar"}');
    expect(menu).toContain('<span className="btn-block-icon" aria-hidden><Crown className="h-5 w-5" /></span>');
    expect(menu).toContain('<span className="btn-block-icon" aria-hidden><Upload className="h-5 w-5" /></span>');
    expect(menu).toContain('<span className="min-w-0 flex-1 break-words">Importar mundo</span>');
    expect(menu).toContain('accept="application/json,.json"');
    // ícone original: quadradinho de pedra com borda, não ícone solto
    const icon = rule(".btn-block-icon");
    expect(icon).toContain("width: 2.15rem");
    expect(icon).toContain("border-radius: 4px");
    expect(icon).toContain("border: 2px solid rgba(46, 33, 16, 0.75)");
  });

  it("tábuas retangulares de blocos: raio 6px, borda escura, fonte de blocos", () => {
    const block = rule(".btn-block, .btn-block-ghost");
    expect(block).toContain("border-radius: 6px");
    expect(block).toContain("border: 3px solid #2e2110");
    expect(block).toContain("font-family: var(--font-block)");
    expect(rule(".btn-block")).toContain("linear-gradient(180deg, #d8ac5c 0%, #b9823e 46%, #96682c 100%)");
    expect(css).toContain(".btn-block:active, .btn-block-ghost:active");
    expect(css).toContain("transform: translateY(4px)");
  });

  it("sem manual: o card Como Maloria funciona substitui, em glass-panel", () => {
    expect(menu).not.toMatch(/\bManual\b/);
    expect(app).not.toContain("Manual do reino");
    const about = slice("function AboutMaloriaCard", "function MenuScreen");
    expect(about).toContain('aria-label="Como o mundo de Maloria funciona" className="glass-panel about-card rounded-2xl p-4"');
    expect(about).toContain("Como Maloria funciona");
    expect(rule(".about-card")).toContain("border-radius: 16px");
  });

  it("sem Valdora nem nome padrão fixo: sugestão variada a cada criação", () => {
    expect(app).not.toContain("Valdora");
    expect(css).not.toContain("Valdora");
    expect(menu).toContain("const [kingdom, setKingdom] = useState(() => suggestKingdomName());");
    expect(menu).toContain("const [king, setKing] = useState(() => suggestKingName());");
    expect(menu).toContain("kingdomName: kingdom.trim() || suggestKingdomName()");
  });

  it("criação em panel-leather com opções btn-ghost e seed só nas avançadas", () => {
    expect(menu).toContain('className="panel-leather modal-in mt-7 rounded-3xl p-4" aria-label="Novo reino"');
    expect(menu).toContain('aria-expanded={advanced}');
    expect(menu.indexOf("Seed do mundo")).toBeGreaterThan(menu.indexOf("{advanced && ("));
    expect(menu).toContain('className="btn-block mt-4 flex w-full items-center justify-center gap-3 px-5 py-3.5 text-[17px]"');
  });
});

describe("HUD original panel-leather, sem truncar", () => {
  it("barra superior panel-leather; estação inteira com ano/era em sublinha", () => {
    expect(app).toContain('<header className={`panel-leather relative z-30 pb-1.5 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-safe md:px-4 md:pb-2.5 xl:px-5');
    expect(app).toContain('className="hud-season font-display font-bold"');
    expect(app).toContain('<span className="hud-season-sub">ano {snap.year} · {tierName(snap)}</span>');
    expect(rule(".hud-season")).toContain("white-space: nowrap");
    expect(rule(".hud-season-sub")).toContain("white-space: nowrap");
  });

  it("nenhum truncate no App inteiro (texto quebra ou encolhe, nunca corta)", () => {
    expect(app).not.toContain("truncate");
  });

  it("previsão em 4 células Hoje/Amanhã/+2/Rio no vidro original", () => {
    expect(app).toContain('const whens = ["Hoje", "Amanhã", "+2 dias"];');
    const strip = slice("function ForecastStrip", "function ForecastDetail");
    expect(strip).toContain('className="forecast-strip"');
    expect(strip).toContain('className="forecast-when">{d.when}');
    expect(strip).toContain('river.label.replace(/^Cheia do rio$/i, "Cheia")');
    expect(strip).not.toContain("Previsão</span>");
    const r = rule(".forecast-strip");
    expect(r).toContain("grid-template-columns: repeat(4, minmax(0, 1fr))");
    expect(r).toContain("border-radius: 16px");
    expect(rule(".forecast-what")).toContain("overflow-wrap: break-word");
    expect(rule(".forecast-when")).toContain("white-space: nowrap");
  });

  it("Estoque mora na linha da previsão (linha 1 respira)", () => {
    expect(app).toContain('className="btn-ghost hud-stock-btn flex min-h-11 shrink-0');
    expect(app.indexOf("hud-stock-btn")).toBeGreaterThan(app.indexOf('<ForecastStrip snap={snap} variant="row"'));
    expect(rule(".hud-stock-btn")).toContain("border-radius: 999px");
  });

  it("Ritmo do reino: pausa redonda + velocidade no trilho original, ativo dourado", () => {
    expect(app).toContain('className="speed-plate-group flex items-center gap-1 p-1 md:gap-1.5"');
    expect(app).toContain("speed-btn btn-iron-round grid h-11 min-w-11 place-items-center rounded-full");
    expect(app).toContain("speed-btn btn-speed-plate flex h-11 min-w-12");
    expect(rule(".speed-plate-group")).toContain("background: rgba(0, 0, 0, 0.3)");
    expect(rule(".btn-iron-round.speed-btn-active")).toContain("background: var(--accent)");
    expect(rule(".btn-speed-plate.speed-btn-active")).toContain("background: var(--accent)");
    // velocidades do celular/tablet/PC iguais: pausa, 1x, 2x, 4x, 12x, 30x
    for (const v of ["value: 0", "value: 1", "value: 2", "value: 4", "value: 12", "value: 30"]) {
      expect(app, v).toContain(v);
    }
  });

  it("sino e ações do HUD são btn-ghost redondos comuns", () => {
    expect(app).toContain('className="btn-ghost relative grid h-11 w-11 shrink-0 place-items-center rounded-full md:h-11 md:w-11"');
    expect(rule(".btn-ghost")).toContain("border: 1px solid rgba(201, 151, 63, 0.45)");
    expect(css).toContain('.btn-ghost[aria-pressed="true"]');
  });
});

describe("doca e abas btn-ghost comuns, sem oval deformado", () => {
  it("doca panel-leather com destinos btn-ghost e Cartas comum (sem cor própria)", () => {
    const dock = slice('aria-label="Atalhos do governo"', "{/* mapa grande estilo JourneyMap */}");
    expect(app).toContain('<nav className={`dock-nav panel-leather z-20 flex pb-safe pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:hidden');
    expect(dock).toContain('className="btn-ghost relative flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-0 px-0 py-2 text-[11px] font-bold"');
    expect(dock).toContain('className="btn-ghost relative flex min-h-12 border-0 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-0 py-2 text-[11px] font-bold"');
    expect(dock).toContain("Cartas");
    expect(rule(".dock-nav button")).toContain("border-radius: 12px");
    // Cartas da doca é o mesmo btn-ghost dos vizinhos: nada de placa colorida;
    // o destino ativo ganha só o fio dourado no topo (estado claro)
    expect(dock).not.toContain("btn-leather");
    expect(css).toContain('.dock-nav button[aria-pressed="true"]');
  });

  it("abas de governo btn-ghost em pílula proporcionada (min-h-11)", () => {
    expect(app).toContain('<nav ref={navRef} className="tab-nav gov-tabs scroll-thin flex min-w-0 flex-1 gap-1 overflow-x-auto" aria-label="Seções do governo">');
    expect(app).toContain('className="btn-ghost flex min-h-11 shrink-0 items-center gap-1.5 px-3 py-2.5 text-[12.5px] font-bold"');
    expect(rule(".tab-nav button")).toContain("border-radius: 999px");
  });

  it("Construir é a pílula de vidro original proporcionada (min-h-12), não oval largo", () => {
    expect(app).toContain('className="btn-build-plate flex min-h-12 items-center gap-2 py-2 pl-4 pr-3.5 text-sm font-black"');
    expect(app).not.toContain("glass flex min-h-11 items-center gap-2 rounded-full");
    const r = rule(".btn-build-plate");
    expect(r).toContain("border-radius: 999px");
    expect(r).toContain("backdrop-filter: blur(var(--frost-blur)) saturate(var(--frost-saturate))");
    expect(css).toContain('.btn-build-plate[aria-expanded="true"]');
  });

  it("chips de filtro em pílula com alvo >= 44px e ativo dourado do btn-ghost", () => {
    const r = rule(".chip-filter");
    expect(r).toContain("border-radius: 999px");
    expect(r).toContain("min-height: 44px");
    expect(rule('.chip-filter[aria-pressed="true"]')).toContain("rgba(216, 172, 92, 0.55)");
    expect(app).toContain('className="chip-filter px-3.5 py-2.5 text-[12.5px] font-bold"');
    expect(app).toContain('className="chip-filter flex items-center gap-1.5 px-3.5 py-2.5 text-[12.5px] font-bold"');
    expect(app).toContain('className="chip-filter min-h-11 px-3.5 py-2.5 text-[13px] font-bold"');
    expect(app).not.toContain("btn-ghost rounded-full px-3.5");
  });

  it("Próximo passo com texto inteiro, vidro original e X em alvo de 44px", () => {
    expect(app).toContain('className="next-step-card flex w-full max-w-full items-start gap-1.5 py-1 pl-3 pr-1 text-[12.5px] font-semibold"');
    expect(app).toContain('className="min-h-11 min-w-0 flex-1 break-words py-1.5 text-left leading-snug"');
    expect(app).toContain('className="map-chip-close grid h-11 w-11 shrink-0 place-items-center"');
    expect(rule(".next-step-card")).toContain("border-radius: 16px");
  });
});

describe("Central de Cartas comum no vocabulário original", () => {
  it("gaveta panel-leather; pedido no cartão rosé original; Entregar btn-royal", () => {
    expect(app).toContain('className="inbox-drawer modal-in panel-leather relative flex h-full w-[min(430px,100dvw)] flex-col sm:w-[min(430px,94dvw)]"');
    expect(app).toContain('className="letter-card letter-card--request p-3.5"');
    expect(rule(".letter-card--request")).toContain("background: rgba(58, 36, 48, 0.8)");
    expect(app).toContain('className="btn-royal rounded-xl flex min-h-12 flex-1 items-center justify-center gap-1.5 px-3 py-3 text-[13px]"');
    expect(rule(".btn-royal")).toContain("rgba(216, 172, 92, 0.95)");
  });

  it("cartas comuns escuras translúcidas, não lida com fio dourado", () => {
    expect(app).toContain('className={`letter-card transition ${n.read ? "letter-card--read" : "letter-card--unread"}`}');
    const r = rule(".letter-card");
    expect(r).toContain("background: rgba(0, 0, 0, 0.3)");
    expect(r).toContain("border-radius: 16px");
    expect(rule(".letter-card--unread")).toContain("rgba(232, 196, 118, 0.65)");
  });

  it("chips de pedido legíveis sobre o cartão rosé", () => {
    expect(app).toContain("letter-chip letter-chip--due");
    expect(app).toContain('can ? "letter-chip--ok" : "letter-chip--lack"');
    expect(app).toContain("letter-chip letter-chip--pay");
    expect(rule(".letter-chip--ok")).toContain("color: #d8f2b8");
    expect(rule(".letter-chip--due")).toContain("color: #f0c8d8");
  });

  it("perigo e bloqueado no vocabulário original", () => {
    expect(rule(".btn-danger")).toContain("border-radius: 6px");
    expect(app).toContain('className={`btn-ghost rounded-2xl p-2.5 text-left ${locked ? "btn-locked" : ""}`}');
    expect(app).toContain('<Lock className="btn-locked-icon" aria-hidden />');
    expect(app).not.toContain("🔒");
  });
});

describe("menus sempre fecham (nunca presos sobrepostos)", () => {
  it("um menu flutuante por vez: closeFloating fecha todos os outros", () => {
    const cf = slice("const closeFloating", "const openInbox");
    for (const closer of ['setSpeedMenuOpen(false)', 'setForecastOpen(false)',
      'setBuildMenuOpen(false)', 'setMapMenuOpen(false)', 'setResourcesOpen(false)',
      'props.setSelected(null)', 'props.setPanelOpen(false)', 'setFishing(null)']) {
      expect(cf, closer).toContain(closer);
    }
    expect(app).toContain('const openInbox = () => { closeFloating(); props.onOpenInbox(); };');
  });

  it("popover ancorado fecha com toque fora e Esc, clampado nas 4 bordas", () => {
    const pop = slice("function AnchoredPopover", "function ProgressionTrail");
    expect(pop).toContain('if (e.key === "Escape") props.onClose();');
    expect(pop).toContain('aria-label={`Fechar: ${props.label}`} onClick={props.onClose}');
    expect(pop).toContain("clampPopoverPosition(");
    expect(pop).toContain('className={`floating-popover glass-panel modal-in fixed z-40');
  });

  it("Esc fecha sempre o que está por cima, um de cada vez", () => {
    const esc = slice('else if (e.key === "Escape") {\n        // fecha sempre o que está por cima',
      'else if (e.key === "Home")');
    const order = ["cancelPendingDraw()", "setJourneyOpen(false)", "closeFishing()",
      "setBuildMenuOpen(false)", "setMapMenuOpen(false)", "setSpeedMenuOpen(false)",
      "setForecastOpen(false)", "setResourcesOpen(false)", "props.setSelected(null)",
      "props.setPanelOpen(false)"];
    const idx = order.map((o) => esc.indexOf(o));
    for (const i of idx) expect(i).toBeGreaterThanOrEqual(0);
    expect(idx).toEqual([...idx].sort((a, b) => a - b));
  });

  it("Cartas, Construir e doca alternam fechar no próprio botão", () => {
    const inbox = slice("function InboxPanel", "const MAP_OUTLINE");
    expect(inbox).toContain('e.stopPropagation();');
    expect(inbox).toContain('window.addEventListener("keydown", onKey, true);');
    expect(inbox).toContain('aria-label="Fechar central de cartas" onClick={props.onClose} className="absolute inset-0 cursor-default"');
    expect(app).toContain("if (buildMenuOpen) setBuildMenuOpen(false);");
    expect(app).toContain("if (props.panelOpen && props.tab === id) props.setPanelOpen(false);");
    expect(app).toContain('aria-label="Fechar menu de construção" onClick={props.onClose}');
  });
});

describe("minimapa e mapa grande originais: névoa escura, sem pergaminho", () => {
  it("névoa escura azul-noite: opaca no mapa grande, véu translúcido no minimapa", () => {
    expect(app).toContain('const MAP_FOG_A = "#151b30";');
    expect(app).toContain('const MAP_FOG_B = "#10131f";');
    expect(app).toContain('const MINIMAP_FOG_A = "rgba(16,19,31,0.58)";');
    expect(app).toContain('const MINIMAP_FOG_B = "rgba(21,27,48,0.66)";');
    expect(app).toContain("? MINIMAP_FOG_A : MINIMAP_FOG_B");
    expect(app).toContain("? MAP_FOG_A : MAP_FOG_B");
    // nada da névoa de papel da identidade rejeitada
    expect(app).not.toContain("rgba(226,204,158");
    expect(app).not.toContain("#d8c094");
    expect(app).not.toContain("papel envelhecido");
  });

  it("sem véu de papel, filete ou rosa dos ventos; biomas do raster como são", () => {
    for (const dead of ["parchmentWash", "parchmentFrame", "compassRose",
      "MAP_INK", "MAP_CREAM", "MAP_MOSS", "MAP_TERRACOTTA", "MAP_TURQUOISE"]) {
      expect(app, dead).not.toContain(dead);
    }
    expect(app).toContain('const MAP_GOLD = "#c9973f";');
    expect(app).toContain('const MAP_GOLD_BRIGHT = "#e8c476";');
    expect(app).toContain('const MAP_WATER = "#4da3b8";');
    // terreno vem do raster de biomas (cache), sem tingimento por cima
    expect(app).toContain("paintWorldMap(off, WORLD, { season, scale: 2 })");
    expect(app).toContain("buildJourneyTile(level, tx, ty, snap.season, worldBounds.x0, worldBounds.y0)");
  });

  it("minimapa legível: container, moldura de vidro, rótulo Mapa, capital e câmera", () => {
    expect(app).toContain('className="minimap-btn relative overflow-hidden"');
    expect(app).toContain('className="minimap-canvas block h-[74px] w-[108px] md:h-[90px] md:w-[132px] xl:h-[108px] xl:w-[156px]"');
    expect(app).toContain('className="minimap-label"');
    expect(rule(".minimap-btn")).toContain("border-radius: 16px");
    expect(rule(".minimap-canvas")).toContain("border-radius: 14px");
    expect(app).toContain("arc(ox + CAPITAL.x * sx, oy + CAPITAL.y * sy, 6.4");
    expect(app).toContain("ctx.lineWidth = 3.6;");
    expect(app).toContain('aria-label="Minimapa, com o não explorado sob névoa escura: toque para abrir o mapa do mundo em tela cheia"');
  });

  it("cache e performance preservados: minimapa, névoa e tiles LRU", () => {
    expect(app).toContain("let minimapCache:");
    expect(app).toContain("let minimapFogCache:");
    expect(app).toContain("const journeyTiles = new ChunkStreamer<HTMLCanvasElement>(96);");
    expect(app).toContain("const journeyFogTiles = new ChunkStreamer<HTMLCanvasElement>(96);");
    expect(app).toContain("journeyTiles.pump(8);");
    expect(app).toContain("journeyFogTiles.pump(4);");
  });

  it("zoom do mapa grande por breakpoint: celular 1,8, tablet 2,6, PC 3,4", () => {
    const zoom = slice("function journeyMaxScale", "function dayPhase");
    expect(zoom).toContain("if (viewportWidth >= 1280) return 3.4;");
    expect(zoom).toContain("if (viewportWidth >= 680) return 2.6;");
    expect(zoom).toContain("return 1.8;");
    expect(app).toContain("Math.min(journeyMaxScale(size.w), c.scale)");
  });

  it("mapa grande escuro original: fundo, ferramentas de blocos e textos legíveis", () => {
    expect(app).toContain('className="fixed inset-0 z-[55] flex flex-col bg-[#10131f] pt-safe pb-safe" role="dialog" aria-label="Mapa do mundo"');
    expect(rule(".journey-frame")).toContain("background: #10131f");
    expect(rule(".journey-tool")).toContain("border-radius: 5px");
    expect(app).toContain('aria-label="Mapa do mundo, com o não explorado sob névoa escura.');
    expect(app).toContain("{share}% explorado · estradas, caravanas e expedições abrem o escuro");
    // textos do rodapé/marcos legíveis sobre o escuro (não tinta sobre preto)
    expect(app).not.toContain('text-[#4a3220]"');
    expect(app).not.toContain("bg-[#f7ecd2]");
  });
});

describe("identidades rejeitadas não voltam", () => {
  it("sem tokens/classes da folha colorida nem do pergaminho ilustrado", () => {
    for (const dead of ["--btn-green-face", "--btn-teal-face", "--btn-purple-face",
      "--btn-seal", "--btn-crown", "btn-leather", "btn-play", "btn-crossed-tools",
      "home-card", "home-actions", "home-import", "menu-card", "hero-kenburns"]) {
      expect(css, dead).not.toContain(dead);
      expect(app, dead).not.toContain(dead);
    }
  });

  it("paleta original do tema: madeira, dourado e fontes de sempre", () => {
    expect(css).toContain("--bg: #2a1e12;");
    expect(css).toContain("--accent: #c9973f;");
    expect(css).toContain("--accent-bright: #e8c476;");
    expect(css).toContain('--font-display: "Cinzel", Georgia, serif;');
    expect(css).toContain('--font-block: "Silkscreen", "Courier New", monospace;');
    expect(rule(".panel-leather")).toContain("rgba(84, 60, 34, 0.94)");
    expect(rule(".glass-panel")).toContain("backdrop-filter: blur(var(--frost-blur-panel)) saturate(var(--frost-saturate))");
  });

  it("estados completos no vocabulário original: hover, toque, foco, desativado", () => {
    expect(css).toContain("button:focus-visible, label.btn-block-ghost:focus-within");
    expect(css).toContain("outline: 3px solid var(--accent-bright)");
    expect(rule(".btn-ghost:disabled")).toContain("cursor: not-allowed");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
