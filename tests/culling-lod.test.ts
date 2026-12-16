// Culling + LOD + grade de construção: decisões puras de engine-core
// que os dois renderizadores (Canvas e Pixi) compartilham. Sem DOM,
// sem WebGL: conta quem seria desenhado e em que nível de detalhe.
import { describe, expect, it } from "vitest";
import {
  BUILD_GRID_STEP, countInView, gridLinesInRange, hash01, lodForScale,
  pointInPolygon, pointInView, rectInView, snapToBuildGrid,
  visualHerdCount, type ViewRect,
} from "../src/game/engine-core";

const VIEW: ViewRect = { x0: 0, y0: 0, x1: 800, y1: 600 };

describe("culling por viewport+anel", () => {
  it("ponto dentro/fora, com anel", () => {
    expect(pointInView(400, 300, VIEW)).toBe(true);
    expect(pointInView(-1, 300, VIEW)).toBe(false);
    expect(pointInView(-50, 300, VIEW, 60)).toBe(true); // dentro do anel
    expect(pointInView(-61, 300, VIEW, 60)).toBe(false);
    expect(pointInView(400, 900, VIEW, 60)).toBe(false);
  });

  it("retângulo que só encosta na borda conta como visível", () => {
    expect(rectInView(-100, 100, 120, 80, VIEW)).toBe(true);
    expect(rectInView(-200, 100, 120, 80, VIEW)).toBe(false);
    expect(rectInView(900, 100, 120, 80, VIEW, 150)).toBe(true);
  });

  it("conta desenhadas x total: longe da câmera não desenha", () => {
    const agents = [
      { x: 100, y: 100 }, { x: 700, y: 500 }, // na tela
      { x: -40, y: 300 }, // no anel de 60
      { x: 2000, y: 2000 }, { x: -900, y: 300 }, { x: 400, y: -800 }, // longe
    ];
    expect(countInView(agents, VIEW, 60)).toBe(3);
    expect(countInView(agents, VIEW)).toBe(2);
    expect(agents.length).toBe(6);
  });

  it("mundo grande não aumenta o desenhado: grade de entidades", () => {
    const ents: { x: number; y: number }[] = [];
    for (let x = -2000; x <= 2800; x += 100) {
      for (let y = -1500; y <= 2100; y += 100) ents.push({ x, y });
    }
    const drawn = countInView(ents, VIEW, 110);
    // só a janela da viewport+anel, não o mundo inteiro
    expect(drawn).toBeLessThan(ents.length / 8);
    expect(drawn).toBeGreaterThan(0);
  });
});

describe("LOD por tamanho na tela, com histerese", () => {
  it("limiares: longe < 0.62, médio < 1.08, perto acima", () => {
    expect(lodForScale(0.5)).toBe(0);
    expect(lodForScale(0.61)).toBe(0);
    expect(lodForScale(0.62)).toBe(1);
    expect(lodForScale(0.9)).toBe(1);
    expect(lodForScale(1.07)).toBe(1);
    expect(lodForScale(1.08)).toBe(2);
    expect(lodForScale(2.4)).toBe(2);
  });

  it("histerese: pinçar na fronteira não pisca de nível", () => {
    // estava longe: só sai do longe acima de 0.62+0.05
    expect(lodForScale(0.65, 0)).toBe(0);
    expect(lodForScale(0.68, 0)).toBe(1);
    // estava perto: só cai abaixo de 1.08-0.05
    expect(lodForScale(1.05, 2)).toBe(2);
    expect(lodForScale(1.02, 2)).toBe(1);
    // estava médio: precisa cruzar a faixa inteira para mudar
    expect(lodForScale(0.6, 1)).toBe(1);
    expect(lodForScale(0.56, 1)).toBe(0);
    expect(lodForScale(1.1, 1)).toBe(1);
    expect(lodForScale(1.14, 1)).toBe(2);
  });

  it("zoom do celular afastado é longe; desktop afastado é perto", () => {
    // celular 390px / 760 unidades visíveis = scale ~0.51
    expect(lodForScale(390 / 760)).toBe(0);
    // desktop 1280px / 980 unidades = scale ~1.31 (aldeão ~31px: detalhe)
    expect(lodForScale(1280 / 980)).toBe(2);
  });
});

describe("grade de construção alinhada ao snap", () => {
  it("toda linha é origem + k*passo (Casa Central como origem)", () => {
    const ox = 137, oy = -58; // origem fora da grade do zero, de propósito
    const xs = gridLinesInRange(ox, ox - 500, ox + 500);
    expect(xs.count).toBeGreaterThan(20);
    for (let i = 0; i < xs.count; i++) {
      const x = xs.first + i * BUILD_GRID_STEP;
      expect((x - ox) % BUILD_GRID_STEP).toBeCloseTo(0);
      // e o snap de um ponto perto da linha cai exatamente nela
      expect(snapToBuildGrid(x + 3, oy, ox, oy).x).toBe(x);
    }
  });

  it("só linhas da viewport (custo limitado pela tela)", () => {
    const { count } = gridLinesInRange(0, 10, 810);
    expect(count).toBe(20); // 40..800
    expect(gridLinesInRange(0, 41, 79).count).toBe(0);
    expect(gridLinesInRange(0, 40, 40).count).toBe(1);
  });
});

describe("rebanho visual dentro do cercado", () => {
  it("zero cabeça ou teto zero = zero desenho", () => {
    expect(visualHerdCount(0, 7)).toBe(0);
    expect(visualHerdCount(-3, 7)).toBe(0);
    expect(visualHerdCount(50, 0)).toBe(0);
  });

  it("raiz quadrada com teto por espécie/cercado", () => {
    expect(visualHerdCount(1, 7)).toBe(2); // ceil(1*1.7)
    expect(visualHerdCount(4, 7)).toBe(4);
    expect(visualHerdCount(100, 7)).toBe(7); // teto
    expect(visualHerdCount(10000, 9)).toBe(9);
  });

  it("hash determinístico 0..1 para posição dentro do cercado", () => {
    for (const seed of [1, 42, 1234.5, 98765]) {
      const v = hash01(seed);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      expect(hash01(seed)).toBe(v); // mesmo lugar todo quadro
    }
    expect(hash01(1)).not.toBe(hash01(2));
  });

  it("polígono da cerca: dentro/fora", () => {
    const fence: [number, number][] = [
      [0, 0], [200, 0], [200, 120], [60, 120], [60, 60], [0, 60],
    ];
    expect(pointInPolygon(100, 30, fence)).toBe(true);
    expect(pointInPolygon(30, 30, fence)).toBe(true);
    expect(pointInPolygon(30, 90, fence)).toBe(false); // no recorte do L
    expect(pointInPolygon(300, 30, fence)).toBe(false);
  });
});
