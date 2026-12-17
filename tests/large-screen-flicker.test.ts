// Piscar/travamento em tela grande: a resolução aplicada não pode
// oscilar com o governador nem realocar em série num arrasto de
// janela. Contrato: backing quantizado + orçamento único
// Canvas/Pixi, estabilizador com histerese forte (descer exige
// sustentação, subir exige sustentação longa + trava), governador
// com memória do degrau que falhou, resize idempotente/coalescido
// e blur de vidro com teto de custo (botão sem backdrop-filter).
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("pixi.js/unsafe-eval", () => ({}));
vi.mock("pixi.js", () => {
  class Dummy { }
  return {
    Application: Dummy, CanvasSource: Dummy, Container: Dummy,
    Graphics: Dummy, Sprite: Dummy, Text: Dummy, Texture: Dummy,
  };
});

import {
  BACKING_PIXEL_BUDGET, BackingResolutionStabilizer,
  AdaptiveQualityGovernor, Renderer, backingResolutionFor,
  quantizeBackingResolution,
} from "../src/game/render";
import { pixiResolutionForDpr } from "../src/game/pixi-renderer";

const css = readFileSync(new URL("../src/theme.css", import.meta.url), "utf8");
const pixiSource = readFileSync(
  new URL("../src/game/pixi-renderer.ts", import.meta.url), "utf8");
const renderSource = readFileSync(
  new URL("../src/game/render.ts", import.meta.url), "utf8");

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

describe("backing quantizado com orçamento único (Canvas = Pixi)", () => {
  it("quantiza para baixo em 0,05, nunca contínuo", () => {
    expect(quantizeBackingResolution(1.423)).toBe(1.4);
    expect(quantizeBackingResolution(1.068)).toBe(1.05);
    expect(quantizeBackingResolution(0.7115)).toBe(0.7);
    expect(quantizeBackingResolution(2)).toBe(2);
    expect(quantizeBackingResolution(9)).toBe(2.5);
    expect(quantizeBackingResolution(0.1)).toBe(0.5);
  });

  it("telas grandes: teto de pixels coerente, nativo preservado", () => {
    // degrau alto, ponteiro fino (cap 2,25, orçamento cheio)
    const cases = [
      // [w, h, dpr, resolução, backingW, backingH]
      [1920, 1080, 1, 1, 1920, 1080],
      [2560, 1440, 1, 1, 2560, 1440],
      [3840, 2160, 1, 0.7, 2688, 1512],
      [1920, 1080, 2, 1.4, 2688, 1512],
      [2560, 1440, 2, 1.05, 2688, 1512],
      [3840, 2160, 2, 0.7, 2688, 1512],
    ] as const;
    for (const [w, h, dpr, res, bw, bh] of cases) {
      const canvas = backingResolutionFor(dpr, 2.25, w, h, 1);
      const pixi = pixiResolutionForDpr(dpr, {
        viewW: w, viewH: h, backingCap: 2.25, backingBudgetMul: 1,
      });
      expect(canvas, `${w}x${h}@${dpr}`).toBe(res);
      expect(pixi, `${w}x${h}@${dpr}`).toBe(res);
      expect(Math.round(w * res)).toBe(bw);
      expect(Math.round(h * res)).toBe(bh);
      expect(bw * bh).toBeLessThanOrEqual(BACKING_PIXEL_BUDGET);
    }
  });

  it("degrau de emergência barateia o backing também em tela grande", () => {
    // antes o orçamento mandava sozinho e descer de degrau não
    // mudava o backing de um 4K (cap mínimo 1,0 > 0,71 do orçamento)
    expect(backingResolutionFor(1, 1, 3840, 2160, 0.5)).toBe(0.5);
    expect(backingResolutionFor(2, 1, 2560, 1440, 0.5)).toBe(0.75);
    expect(backingResolutionFor(1, 2.25, 3840, 2160, 1)).toBe(0.7);
  });
});

describe("estabilizador: sequência ruim/boa não oscila a resolução", () => {
  it("desejo alternando a cada 2s por 2min: no máximo uma descida", () => {
    const st = new BackingResolutionStabilizer();
    expect(st.update(1.4, 0)).toBe(1.4);
    let changes = 0;
    let prev = 1.4;
    for (let t = 100; t <= 120_000; t += 100) {
      const badPhase = Math.floor(t / 2000) % 2 === 0;
      const applied = st.update(badPhase ? 1.15 : 1.4, t);
      if (applied !== prev) { changes += 1; prev = applied; }
    }
    expect(changes).toBe(1); // desceu uma vez e nunca voltou
    expect(prev).toBe(1.15);
  });

  it("descer exige sustentação; subir exige trava + sustentação longa", () => {
    const st = new BackingResolutionStabilizer();
    st.update(1.4, 0);
    expect(st.update(1.15, 1000)).toBe(1.4); // desejo novo: segura
    expect(st.update(1.15, 1999)).toBe(1.4);
    expect(st.update(1.15, 2000)).toBe(1.15); // 1s sustentado: desce
    // folga imediata não sobe de volta (trava de 30s)
    for (let t = 2100; t <= 31_000; t += 100) {
      expect(st.update(1.4, t)).toBe(1.15);
    }
    // trava vencida + 5s de desejo contínuo: sobe uma vez
    expect(st.update(1.4, 37_100)).toBe(1.4);
  });

  it("queda grande desce em 300ms; force é imediato; repetir é idempotente", () => {
    const st = new BackingResolutionStabilizer();
    st.update(2, 0);
    expect(st.update(1.25, 100)).toBe(2);
    expect(st.update(1.25, 400)).toBe(1.25);
    expect(st.update(1.25, 500)).toBe(1.25);
    expect(st.update(2, 600, true)).toBe(2); // qualidade manual
    expect(st.update(2, 700)).toBe(2);
  });
});

describe("governador: fronteira ruim/boa não faz bounce de degrau", () => {
  it("ciclos de 2s ruins / 8s bons por 3min: sonda rara, sem bounce", () => {
    const g = new AdaptiveQualityGovernor();
    let prev = g.levelIndex;
    let ups = 0;
    for (let cycle = 0; cycle < 18; cycle++) {
      for (let i = 0; i < 60; i++) g.update(33, 20); // 2s ruins
      for (let i = 0; i < 480; i++) g.update(16.7, 5); // 8s bons
      if (g.levelIndex > prev) ups += 1;
      prev = g.levelIndex;
    }
    // no máximo sondas isoladas (trava de 30s dobrando a cada
    // falha), nunca o ciclo desce/sobe de poucos segundos
    expect(ups).toBeLessThanOrEqual(2);
    expect(g.levelIndex).toBeLessThanOrEqual(2);
  });
});

describe("Renderer.resize idempotente e coalescido", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function fakeRenderer(w: number, h: number) {
    vi.stubGlobal("window", {
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: false }),
    });
    let widthSets = 0;
    const parent = { clientWidth: w, clientHeight: h };
    const canvas = {
      style: {} as Record<string, string>,
      parentElement: parent,
      getContext: () => ({ setTransform: () => undefined }),
      _w: 300, _h: 150,
      get width() { return this._w; },
      set width(v: number) { widthSets += 1; this._w = v; },
      get height() { return this._h; },
      set height(v: number) { this._h = v; },
    };
    const renderer = new Renderer(
      canvas as unknown as HTMLCanvasElement);
    return { renderer, canvas, parent, sets: () => widthSets };
  }

  it("repetir resize não realoca; arrasto só aplica quando assenta", () => {
    vi.useFakeTimers();
    const { renderer, canvas, parent, sets } = fakeRenderer(2560, 1440);
    renderer.resize();
    // orçamento único: 2560x1440 DPR2 -> 1,05 (antes Canvas: 5120x2880)
    expect(canvas.width).toBe(2688);
    expect(canvas.height).toBe(1512);
    for (let i = 0; i < 10; i++) renderer.resize();
    expect(sets()).toBe(1);
    // arrasto: geometria muda em rajada, backing não realoca em série
    for (const w of [2400, 2200, 2000, 1800, 1600]) {
      parent.clientWidth = w;
      parent.clientHeight = Math.round(w * 0.5625);
      renderer.resize();
      vi.advanceTimersByTime(50);
      expect(canvas.width).toBe(2688);
    }
    vi.advanceTimersByTime(140); // assentou: uma realocação só
    expect(sets()).toBe(2);
    expect(canvas.width).toBe(2720); // 1600 x 1,7
    expect(canvas.height).toBe(1530);
    for (let i = 0; i < 10; i++) renderer.resize();
    expect(sets()).toBe(2);
  });

  it("qualidade manual aplica já (force), sem esperar histerese", () => {
    vi.useFakeTimers();
    const { renderer, canvas } = fakeRenderer(1600, 900);
    renderer.resize();
    expect(canvas.width).toBe(2720);
    renderer.setQuality("baixa");
    expect(canvas.width).toBe(2000); // 1600 x 1,25
  });
});

describe("contrato no fonte: resize raro e sem frame em branco", () => {
  it("Pixi estabiliza, coalesce geometria e pinta no mesmo quadro", () => {
    expect(pixiSource).toContain("this.backing.update(desired, now)");
    expect(pixiSource).toContain("now - this.candidateSince >= 140");
    expect(pixiSource).not.toContain(
      "Math.abs(this.app.renderer.resolution - resolution) > 0.1");
    const frame = pixiSource.slice(pixiSource.indexOf("frame(s: GameState"));
    expect(frame.indexOf("this.app.renderer.resize(viewW, viewH)"))
      .toBeLessThan(frame.indexOf("this.app.render()"));
  });

  it("Canvas usa o mesmo orçamento e agenda em vez de realocar", () => {
    expect(renderSource).toContain("backingResolutionFor(");
    expect(renderSource).toContain('this.scheduleResize(140, true, "view")');
    expect(renderSource).toContain("maloria-perf-low");
  });
});

describe("vidro levemente fosco com teto de custo (só textura)", () => {
  it("nenhum blur acima de 7px; tetos por variável", () => {
    for (const m of css.matchAll(/blur\((\d+(?:\.\d+)?)px\)/g)) {
      expect(Number(m[1]), m[0]).toBeLessThanOrEqual(7);
    }
    expect(css).toContain("--frost-blur: 6px;");
    expect(css).toContain("--frost-blur-panel: 7px;");
    expect(css).toContain("@media (min-width: 1600px)");
    expect(css).toContain("--frost-blur: 4px; --frost-blur-panel: 5px;");
  });

  it("botões e painel de madeira sem backdrop-filter (fosco por textura)", () => {
    for (const sel of [".btn-royal", ".btn-ghost", ".chip-filter",
      ".panel-leather", ".btn-block-ghost"]) {
      expect(rule(sel), sel).not.toContain("backdrop-filter:");
    }
    // textura fosca: brilho diagonal + grão fino
    expect(rule(".btn-royal")).toContain("linear-gradient(115deg");
    expect(rule(".btn-ghost")).toContain("repeating-linear-gradient(45deg");
    expect(rule(".glass")).toContain("blur(var(--frost-blur))");
    expect(rule(".glass-panel")).toContain("blur(var(--frost-blur-panel))");
  });

  it("fallback sem blur: transparência reduzida e degrau baixo", () => {
    expect(css).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(css).toContain(".maloria-perf-low .glass");
    const reduced = css.slice(
      css.indexOf("@media (prefers-reduced-transparency: reduce)"));
    expect(reduced).toContain("backdrop-filter: none;");
  });

  it("tamanhos e estados intactos", () => {
    expect(rule(".btn-royal")).toContain("min-height: 44px");
    expect(rule(".btn-ghost")).toContain("min-height: 44px");
    expect(rule("button.glass")).toContain("min-height: 44px");
    expect(css).toContain('.btn-ghost[aria-pressed="true"]');
    expect(css).toContain('.btn-royal:disabled');
    expect(css).toContain("button:focus-visible");
  });
});
