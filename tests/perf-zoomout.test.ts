// Performance suprema do zoom-out (contagem/simulação, sem FPS):
// orçamento global de bake/upload, LOD de chunk alinhado à tela do
// celular, governador sem zona morta a 120Hz e tetos da política de
// zoom-out de fato aplicados. Números do profile em
// scripts/perf-zoomout.mjs.
import { describe, expect, it, vi } from "vitest";

vi.mock("pixi.js/unsafe-eval", () => ({}));
vi.mock("pixi.js", () => {
  class Dummy { }
  return {
    Application: Dummy, CanvasSource: Dummy, Container: Dummy,
    Graphics: Dummy, Sprite: Dummy, Text: Dummy, Texture: Dummy,
  };
});

import {
  FrameBakeBudget, chunkLodForScale, zoomOutPolicy,
} from "../src/game/chunk-world";
import { chunkBakeScale } from "../src/game/parchment";
import { AdaptiveQualityGovernor } from "../src/game/render";
import pixiSource from "../src/game/pixi-renderer.ts?raw";
import renderSource from "../src/game/render.ts?raw";

describe("LOD de chunk no zoom-out", () => {
  it("celular afastado (scale 0,51) assa LOD0 ~1:1 com a tela", () => {
    // 390px / 760un = 0,513; antes LOD1 SS1,8 = canvas 576px para
    // 328px físicos (3,1x os pixels); agora SS1,05 = 336px
    expect(chunkLodForScale(390 / 760, 1)).toBe(0);
    const ss = chunkBakeScale(0, 0, 1);
    expect(Math.round(320 * ss)).toBe(336);
    expect(320 * (390 / 760) * 2).toBeCloseTo(328, 0); // px físicos
    // pixels por chunk: -66% vs LOD1
    const before = Math.round(320 * chunkBakeScale(1, 0, 1)) ** 2;
    const after = Math.round(320 * ss) ** 2;
    expect(after / before).toBeLessThan(0.35);
  });

  it("histerese: fronteira não reassava chunk", () => {
    expect(chunkLodForScale(0.65, 0)).toBe(0);
    expect(chunkLodForScale(0.68, 0)).toBe(1);
    expect(chunkLodForScale(0.6, 1)).toBe(1);
    expect(chunkLodForScale(0.56, 1)).toBe(0);
    expect(chunkLodForScale(0.63, 1)).toBe(1); // zoom de abertura celular
    expect(chunkLodForScale(1.3, 1)).toBe(2); // desktop afastado
  });

  it("chunks visíveis no zoom-out do celular: 18-28/camada", () => {
    const worldW = 760, worldH = 844 / (390 / 760);
    const span = (w: number) => Math.floor((w + 48) / 320) + 1;
    expect(span(worldW) * span(worldH)).toBe(18);
    expect((span(worldW) + 1) * (span(worldH) + 1)).toBe(28);
  });
});

describe("orçamento global de bake/upload", () => {
  it("primeiro job sempre assa; depois o teto manda", () => {
    const b = new FrameBakeBudget();
    b.begin(6.5, 6);
    expect(b.canBake()).toBe(true);
    b.charge(7); // um chunk caro estourou sozinho
    expect(b.canBake()).toBe(false);
    expect(b.exhausted).toBe(true);
    expect(b.remainingMs()).toBe(0);
    b.begin(6.5, 6); // quadro novo zera
    expect(b.canBake()).toBe(true);
    b.charge(2);
    expect(b.canBake()).toBe(true);
    expect(b.remainingMs()).toBeCloseTo(4.5);
  });

  it("upload tem teto global; prioridade fura", () => {
    const b = new FrameBakeBudget();
    b.begin(6.5, 3);
    expect(b.claimUpload()).toBe(true);
    expect(b.claimUpload()).toBe(true);
    expect(b.claimUpload()).toBe(true);
    expect(b.claimUpload()).toBe(false);
    expect(b.claimUpload(true)).toBe(true); // ghost/seleção
  });

  it("contrato: overlay sem bypass, todos debitam do mesmo teto", () => {
    expect(renderSource).toContain("FrameBakeBudget");
    expect(renderSource).toContain("bakedNew < 2");
    expect(renderSource).not.toContain("mustBake || baked === 0");
    expect(pixiSource).toContain("bakeBudget()");
    expect(pixiSource).toContain("claimUpload");
    expect(pixiSource).not.toContain("chunkUploads");
    expect(pixiSource).not.toContain("bakeSpentMs");
  });
});

describe("governador a 120Hz", () => {
  it("trabalho alto com EMA 'boa' desce (zona morta antiga)", () => {
    const g = new AdaptiveQualityGovernor();
    const start = g.levelIndex;
    // painel 120Hz perdendo vsync: quadro 16,7ms, trabalho 12ms.
    // Antes: nem bad (EMA<=19,5) nem good (trabalho>=9,5) p/ sempre.
    for (let i = 0; i < 240; i++) g.update(16.7, 12);
    expect(g.levelIndex).toBeLessThan(start);
  });

  it("120Hz fluido estima o painel e pode subir", () => {
    const g = new AdaptiveQualityGovernor();
    for (let i = 0; i < 120; i++) g.update(8.33, 4);
    expect(g.refreshHz).toBeGreaterThanOrEqual(110);
  });

  it("degraus têm orçamento global e teto de upload monotônicos", () => {
    const g = new AdaptiveQualityGovernor();
    let prevBudget = Infinity;
    let prevUploads = Infinity;
    for (let level = 6; level >= 0; level--) {
      g.setMode("auto");
      let guard = 0;
      while (g.levelIndex > level && guard++ < 40) {
        for (let i = 0; i < 60; i++) g.update(33, 20);
      }
      const st = g.state(true);
      expect(st.frameBakeBudgetMs).toBeLessThanOrEqual(prevBudget);
      expect(st.uploadCap).toBeLessThanOrEqual(prevUploads);
      expect(st.frameBakeBudgetMs).toBeGreaterThan(0);
      prevBudget = st.frameBakeBudgetMs;
      prevUploads = st.uploadCap;
    }
  });
});

describe("política de zoom-out aplicada", () => {
  it("tetos no scale do celular afastado", () => {
    const p = zoomOutPolicy(390 / 760);
    expect(p.waterPasses).toBe(1);
    expect(p.animalCap).toBe(64);
    expect(p.particleCap).toBe(80);
    expect(p.agentCap).toBe(140);
  });

  it("Pixi/render consomem água, partícula e animal da política", () => {
    expect(pixiSource).toContain("zoomOutPolicy(r.scale).waterPasses");
    expect(pixiSource).toContain("zoomOutPolicy(r.scale).particleCap");
    expect(renderSource).toContain("zoomOutPolicy(this.scale).animalCap");
  });
});
