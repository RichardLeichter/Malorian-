// Performance (só performance; identidade visual em pausa):
// governador adaptativo de verdade (EMA + pior quadro + trabalho),
// teto de backing sensato no celular, bake/cache com reuso e
// tetos menores, rebake orçamentado.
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
  ADAPTIVE_START_LEVEL, AdaptiveQualityGovernor,
} from "../src/game/render";
import {
  PIXI_BACKING_PIXEL_BUDGET, PIXI_ENTITY_TEXTURE_BYTE_CAP,
  bakeReuseStep, pixiResolutionForDpr,
} from "../src/game/pixi-renderer";
import {
  chunkBakeScale, spriteResolutionForZoom,
} from "../src/game/parchment";
import pixiSource from "../src/game/pixi-renderer.ts?raw";
import renderSource from "../src/game/render.ts?raw";

const run = (
  g: AdaptiveQualityGovernor, frames: number, ms: number, work: number,
) => { for (let i = 0; i < frames; i++) g.update(ms, work); };

describe("governador adaptativo", () => {
  it("nasce no alto: backing 2,0 no celular (não 2,5)", () => {
    const g = new AdaptiveQualityGovernor();
    expect(g.levelIndex).toBe(ADAPTIVE_START_LEVEL);
    expect(g.state(true).backingCap).toBe(2);
    // 390x844: 780x1688 = 1,32 Mpx (antes 975x2110 = 2,06 Mpx)
    const res = pixiResolutionForDpr(3, {
      viewW: 390, viewH: 844, backingCap: g.state(true).backingCap,
    });
    expect(res).toBe(2);
    expect(390 * res * 844 * res).toBeLessThan(1_400_000);
  });

  it("quadro ruim sustentado desce rápido e até o fundo", () => {
    const g = new AdaptiveQualityGovernor();
    run(g, 30, 33, 20); // ~1s a 30fps
    expect(g.levelIndex).toBeLessThan(ADAPTIVE_START_LEVEL);
    run(g, 300, 33, 20);
    expect(g.levelIndex).toBe(0);
    expect(g.state(true).backingCap).toBe(1);
    expect(g.state(true).particleMul).toBeLessThan(0.25);
    expect(g.state(true).waterPasses).toBe(1);
    expect(g.fpsAvg).toBeGreaterThan(28);
    expect(g.fpsAvg).toBeLessThan(32);
    expect(g.worstFrameMs).toBeGreaterThan(30);
  });

  it("hitch isolado não derruba o degrau (mas aparece no pior quadro)", () => {
    const g = new AdaptiveQualityGovernor();
    run(g, 60, 16.7, 5);
    g.update(90, 40);
    expect(g.worstFrameMs).toBeGreaterThan(80);
    run(g, 180, 16.7, 5);
    expect(g.levelIndex).toBe(ADAPTIVE_START_LEVEL);
    expect(g.worstFrameMs).toBeLessThan(40); // pico decai
  });

  it("sobe com folga comprovada a 60Hz (o antigo nunca subia)", () => {
    const g = new AdaptiveQualityGovernor();
    run(g, 300, 33, 20);
    expect(g.levelIndex).toBe(0);
    // anti-piscar: 30s fluidos NÃO voltam ao degrau que falhou
    // (trava de recuperação de 30s + folga de 6s + cooldown de 8s
    // por degrau) — recuperação lenta é o preço da estabilidade
    run(g, 60 * 30, 16.7, 5);
    expect(g.levelIndex).toBeLessThanOrEqual(2);
    run(g, 60 * 150, 16.7, 5); // folga longa: recupera de verdade
    expect(g.levelIndex).toBeGreaterThanOrEqual(4);
  });

  it("banda morta: quadro no alvo não oscila de degrau", () => {
    const g = new AdaptiveQualityGovernor();
    let changes = 0;
    for (let i = 0; i < 3600; i++) {
      if (g.update(16.7, 7)) changes += 1;
    }
    // no máximo sobe uma vez para o máximo e fica
    expect(changes).toBeLessThanOrEqual(1);
    expect(g.levelIndex).toBe(6);
  });

  it("manual fixa o degrau e não adapta", () => {
    const g = new AdaptiveQualityGovernor();
    g.setMode("baixa");
    expect(g.state(true).backingCap).toBe(1.15);
    run(g, 600, 16.7, 3);
    expect(g.levelIndex).toBe(1);
    g.setMode("alta");
    expect(g.state(true).backingCap).toBe(2.25);
    run(g, 600, 40, 30);
    expect(g.levelIndex).toBe(6);
  });

  it("degraus monotônicos: descer nunca aumenta custo", () => {
    const g = new AdaptiveQualityGovernor();
    let prev = g.state(true);
    for (let level = 5; level >= 0; level--) {
      g.setMode("auto");
      // força o degrau via quadro ruim controlado
      while (g.levelIndex > level) run(g, 200, 33, 20);
      const cur = g.state(true);
      expect(cur.backingCap).toBeLessThanOrEqual(prev.backingCap);
      expect(cur.particleMul).toBeLessThanOrEqual(prev.particleMul);
      expect(cur.bakeK).toBeLessThanOrEqual(prev.bakeK);
      expect(cur.cacheCap).toBeLessThanOrEqual(prev.cacheCap);
      prev = cur;
    }
  });
});

describe("backing e tetos de textura", () => {
  it("orçamento de pixels menor segura tablet/desktop", () => {
    expect(PIXI_BACKING_PIXEL_BUDGET).toBeLessThanOrEqual(4_200_000);
    for (const [w, h] of [[1180, 820], [1920, 1080]] as const) {
      const res = pixiResolutionForDpr(2, {
        viewW: w, viewH: h, backingCap: 2.25,
      });
      expect(w * res * h * res)
        .toBeLessThanOrEqual(PIXI_BACKING_PIXEL_BUDGET * 1.02);
    }
  });

  it("teto de bytes de entidade caiu pela metade", () => {
    expect(PIXI_ENTITY_TEXTURE_BYTE_CAP).toBeLessThanOrEqual(48 * 1024 * 1024);
  });

  it("reuso de bake: variante próxima serve, longe reassava", () => {
    expect(bakeReuseStep(2.5, [2.5])).toBe(2.5);
    expect(bakeReuseStep(2.5, [2])).toBeNull(); // 2 < 2,5*0,82
    expect(bakeReuseStep(2.4, [2])).toBe(2); // dentro da histerese
    expect(bakeReuseStep(2, [3, 2.5])).toBe(2.5); // menor que serve
    expect(bakeReuseStep(2, [])).toBeNull();
  });

  it("bake por qualidade: degrau baixo assa menor, alto intacto", () => {
    expect(spriteResolutionForZoom(0.63, 120, 110, 1)).toBe(3);
    expect(spriteResolutionForZoom(0.63, 120, 110, 0.65)).toBeLessThan(3);
    expect(spriteResolutionForZoom(0.63, 120, 110, 0.65))
      .toBeGreaterThanOrEqual(2);
    expect(chunkBakeScale(1, 0, 1)).toBeCloseTo(1.8);
    expect(chunkBakeScale(1, 0, 0.85)).toBeLessThan(1.72);
    // ainda acima dos px de tela do zoom padrão (0,63 x 2,0 = 1,26)
    expect(chunkBakeScale(1, 0, 0.85)).toBeGreaterThan(1.26);
  });
});

describe("contratos de custo", () => {
  it("contratos de custo no fonte", () => {
    // overlay orçamentado + stale, nunca rebake total num quadro
    expect(renderSource).toContain("bakeOverlayChunk");
    expect(renderSource).toContain("Orçamento de rebake");
    // Pixi: orçamento GLOBAL de bake/upload (FrameBakeBudget) e reuso
    expect(pixiSource).toContain("bakeBudget()");
    expect(pixiSource).toContain("claimUpload");
    expect(pixiSource).toContain("bakeReuseStep");
    // correnteza com culling por segmento e passadas por degrau
    expect(pixiSource).toContain("waterPasses");
    expect(pixiSource).toContain("culling por segmento");
  });
});
