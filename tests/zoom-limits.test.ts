// Limites de zoom por largura de viewport: celular mantém o teto atual,
// tablet (680–1279) aproxima mais e PC (>=1280) um pouco mais ainda.
// Rodar: npm test
import { describe, expect, test } from "vitest";
import {
  cameraZoomLimits, clampZoom, closestViewWidthForViewport,
  viewportClassForWidth,
} from "../src/game/engine-core";

describe("zoom máximo por breakpoint de tela", () => {
  test("classe de tela pelos cortes 680 e 1280", () => {
    expect(viewportClassForWidth(360)).toBe("celular");
    expect(viewportClassForWidth(679)).toBe("celular");
    expect(viewportClassForWidth(680)).toBe("tablet");
    expect(viewportClassForWidth(1024)).toBe("tablet");
    expect(viewportClassForWidth(1279)).toBe("tablet");
    expect(viewportClassForWidth(1280)).toBe("pc");
    expect(viewportClassForWidth(1920)).toBe("pc");
  });

  test("celular mantém 300; tablet 240; PC 200 unidades visíveis", () => {
    expect(closestViewWidthForViewport(390)).toBe(300);
    expect(closestViewWidthForViewport(834)).toBe(240);
    expect(closestViewWidthForViewport(1600)).toBe(200);
    // aproximação relativa ao celular
    expect(300 / closestViewWidthForViewport(834)).toBeCloseTo(1.25);
    expect(300 / closestViewWidthForViewport(1600)).toBeCloseTo(1.5);
  });

  test("cameraZoomLimits aplica o teto e clampZoom respeita", () => {
    const world = { w: 2700, h: 1890 };
    const phone = cameraZoomLimits(390, 844, world.w, world.h, true);
    const tablet = cameraZoomLimits(1024, 768, world.w, world.h, true);
    const pc = cameraZoomLimits(1600, 900, world.w, world.h, false);
    expect(phone.minViewWidth).toBe(300);
    expect(phone.maxViewWidth).toBe(760);
    // toque não rebaixa tablet para o teto do celular
    expect(tablet.minViewWidth).toBe(240);
    expect(tablet.maxViewWidth).toBe(980);
    expect(pc.minViewWidth).toBe(200);
    expect(pc.maxViewWidth).toBe(980);
    for (const limits of [phone, tablet, pc]) {
      expect(limits.maxZoom).toBeGreaterThan(limits.minZoom);
      expect(clampZoom(9999, limits)).toBe(limits.maxZoom);
      expect(clampZoom(0, limits)).toBe(limits.minZoom);
    }
  });
});
