// Nitidez do Pixi (frente B): o borrão no celular vinha do backing
// store herdando a resolução interna degradada do governador do
// Canvas (0.93-1.5x num aparelho DPR ~3), de texturas sem mipmap e
// de bake/texto/foto abaixo de scale*resolution. Aqui a política
// pura é testada sem WebGL (pixi.js mockado) + contrato no fonte:
// linear com mipmap/anisotropia, sem blur/filtro, sem repeat.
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
  PIXI_BACKING_PIXEL_BUDGET, PIXI_ENTITY_TEXTURE_MAX_PX,
  PIXI_RESOLUTION_CAP, PIXI_SCENE_TEXTURE_MAX_PX,
  PIXI_SCENE_TEXTURE_PIXEL_BUDGET, PIXI_SEASON_VEIL_ALPHA_K,
  PIXI_TEXTURE_MAX_ANISOTROPY, PIXI_TEXTURE_SCALE_MODE,
  PIXI_VIGNETTE_ALPHA, PIXI_VIGNETTE_EDGE_ALPHA,
  bakeScaleForZoom, photoResolutionForDpr, pixiResolutionForDpr,
  sceneBakeScale, snapToDevicePixel, textResolutionForZoom,
  viewportCoveredByChunks,
} from "../src/game/pixi-renderer";
import pixiSource from "../src/game/pixi-renderer.ts?raw";

const PHONE = { viewW: 390, viewH: 560 };

describe("backing store segue o DPR, não o governador do Canvas", () => {
  it("celular DPR 3: teto 2.5 com governador cheio, piso 2.0 no fundo", () => {
    expect(pixiResolutionForDpr(3, { ...PHONE, governorRatio: 1.5 })).toBe(2.5);
    // governador degradado ao mínimo (1.5*0.62=0.93): antes o Pixi
    // herdava 0.93 e o navegador esticava 3.2x; agora piso 2.0
    expect(pixiResolutionForDpr(3, { ...PHONE, governorRatio: 0.93 })).toBe(2);
    expect(pixiResolutionForDpr(2.625, { ...PHONE, governorRatio: 0.93 }))
      .toBeGreaterThanOrEqual(2);
  });

  it("monotônico no DPR e no governador, nunca acima do teto", () => {
    let prev = 0;
    for (const dpr of [1, 1.25, 1.5, 2, 2.625, 3, 3.5]) {
      const res = pixiResolutionForDpr(dpr, { ...PHONE, governorRatio: 1.5 });
      expect(res).toBeGreaterThanOrEqual(prev);
      expect(res).toBeLessThanOrEqual(PIXI_RESOLUTION_CAP);
      prev = res;
    }
    prev = 0;
    for (const gov of [0.62, 0.8, 0.93, 1.1, 1.3, 1.5, 1.75]) {
      const res = pixiResolutionForDpr(3, { ...PHONE, governorRatio: gov });
      expect(res).toBeGreaterThanOrEqual(prev);
      prev = res;
    }
  });

  it("DPR 1 continua 1; qualidade manual manda no teto", () => {
    expect(pixiResolutionForDpr(1, { ...PHONE, governorRatio: 1 })).toBe(1);
    expect(pixiResolutionForDpr(3, { ...PHONE, qualityMode: "baixa" })).toBe(1.25);
    expect(pixiResolutionForDpr(3, { ...PHONE, qualityMode: "media" })).toBe(1.75);
    expect(pixiResolutionForDpr(3, { ...PHONE, qualityMode: "alta" })).toBe(2.5);
  });

  it("orçamento de pixels segura tela grande (fill/memória com teto)", () => {
    for (const [w, h] of [[1180, 820], [1920, 1080], [2560, 1440]] as const) {
      const res = pixiResolutionForDpr(2, { viewW: w, viewH: h, governorRatio: 1.75 });
      expect(w * res * h * res).toBeLessThanOrEqual(PIXI_BACKING_PIXEL_BUDGET * 1.02);
      expect(res).toBeGreaterThan(1);
    }
  });

  it("foto extrai em DPR cheio, não em 1x CSS", () => {
    expect(photoResolutionForDpr(3, PHONE.viewW, PHONE.viewH)).toBe(2.5);
    expect(photoResolutionForDpr(2, 1920, 1080)).toBe(2);
    expect(photoResolutionForDpr(1, PHONE.viewW, PHONE.viewH)).toBe(1);
  });
});

describe("bake de entidade cobre scale*resolution (identidade do sprite)", () => {
  it("zoom padrão do celular: bake >= pixels de aparelho por unidade", () => {
    // scale ~0.63 (620 unidades em 390px), resolução 2.5 -> need 1.58
    expect(bakeScaleForZoom(0.63, 2.5, 120, 120)).toBeGreaterThanOrEqual(0.63 * 2.5);
    // aproximando: era aqui que o bake fixo 2-3x derretia o detalhe
    expect(bakeScaleForZoom(1.2, 2.5, 120, 120)).toBeGreaterThanOrEqual(3);
    expect(bakeScaleForZoom(2, 2.5, 100, 100)).toBeGreaterThanOrEqual(5);
  });

  it("piso 1,5x de longe (mipmap minifica) e teto 6x", () => {
    expect(bakeScaleForZoom(0.35, 2, 80, 80)).toBe(1.5);
    expect(bakeScaleForZoom(6, 2.5, 40, 40)).toBe(6);
  });

  it("monotônico no zoom e na resolução", () => {
    let prev = 0;
    for (const scale of [0.3, 0.5, 0.63, 0.85, 1.1, 1.5, 2, 3, 4.5]) {
      const ss = bakeScaleForZoom(scale, 2.5, 90, 90);
      expect(ss).toBeGreaterThanOrEqual(prev);
      prev = ss;
    }
    prev = 0;
    for (const res of [1, 1.5, 2, 2.5]) {
      const ss = bakeScaleForZoom(1.4, res, 90, 90);
      expect(ss).toBeGreaterThanOrEqual(prev);
      prev = ss;
    }
  });

  it("teto de pixels por textura limita a memória da obra grande", () => {
    const ss = bakeScaleForZoom(3, 2.5, 400, 300);
    expect(400 * ss).toBeLessThanOrEqual(PIXI_ENTITY_TEXTURE_MAX_PX + 1);
  });
});

describe("cena episódica e texto na mesma conta", () => {
  it("sceneBakeScale monotônico, cobre a conta e respeita tetos", () => {
    let prev = 0;
    for (const scale of [0.4, 0.63, 0.9, 1.3, 2]) {
      const ss = sceneBakeScale(scale, 2.5, 740, 620);
      expect(ss).toBeGreaterThanOrEqual(prev);
      prev = ss;
    }
    expect(sceneBakeScale(0.63, 2.5, 740, 620)).toBeGreaterThanOrEqual(0.63 * 2.5);
    const ss = sceneBakeScale(3, 2.5, 400, 900);
    expect(900 * ss).toBeLessThanOrEqual(PIXI_SCENE_TEXTURE_MAX_PX + 1);
    expect(400 * ss * 900 * ss)
      .toBeLessThanOrEqual(PIXI_SCENE_TEXTURE_PIXEL_BUDGET * 1.05);
  });

  it("textResolutionForZoom cobre scale*resolution com teto", () => {
    expect(textResolutionForZoom(0.63, 2.5)).toBeGreaterThanOrEqual(0.63 * 2.5);
    expect(textResolutionForZoom(0.4, 1)).toBe(1);
    expect(textResolutionForZoom(6, 2.5)).toBe(4);
  });
});

describe("câmera e backdrop", () => {
  it("snapToDevicePixel cai na grade do pixel físico", () => {
    for (const res of [1, 1.5, 2, 2.5]) {
      const snapped = snapToDevicePixel(123.456, res);
      expect(Math.abs(snapped * res - Math.round(snapped * res))).toBeLessThan(1e-9);
      expect(Math.abs(snapped - 123.456)).toBeLessThanOrEqual(0.5 / res + 1e-9);
    }
    expect(snapToDevicePixel(10.3, 0)).toBe(10.3);
  });

  it("backdrop só some com a viewport toda coberta de chunks", () => {
    const view = { x: 0, y: 0, w: 620, h: 500 };
    const full = [
      { x: -10, y: -10, w: 320, h: 320 }, { x: 310, y: -10, w: 320, h: 320 },
      { x: -10, y: 310, w: 320, h: 320 }, { x: 310, y: 310, w: 320, h: 320 },
    ];
    expect(viewportCoveredByChunks(view, full)).toBe(true);
    expect(viewportCoveredByChunks(view, full.slice(0, 3))).toBe(false);
    expect(viewportCoveredByChunks(view, [])).toBe(false);
  });
});

describe("contrato de amostragem no fonte (sem blur, sem listra)", () => {
  it("linear suave + nearest blocado Minecraft, mipmaps, clamp, nunca repeat", () => {
    expect(PIXI_TEXTURE_SCALE_MODE).toBe("linear");
    expect(PIXI_TEXTURE_MAX_ANISOTROPY).toBe(2); // mipmap basta; aniso 4 custava banda
    expect(pixiSource).toContain("autoGenerateMipmaps: true");
    expect(pixiSource).toContain('addressMode: "clamp-to-edge"');
    expect(pixiSource).toContain('PIXI_BLOCK_SCALE_MODE = "nearest"');
    expect(pixiSource).not.toContain('"repeat"');
  });

  it("nenhum filtro/blur lavando o mundo; véus são os do original", () => {
    expect(pixiSource).not.toMatch(/BlurFilter|\.filters\s*=/);
    // Contrato ORIGINAL restaurado (volta ao estilo original,
    // 2026-12-16): a vinheta é a radial centrada na capital do pacote
    // original — rgba(60,40,20,0 -> 0,24) de 620 a 1650 unidades, com
    // alpha do sprite em 1 — e o véu da estação entra cheio
    // (pal.overlay, sem desconto). O teto <0,1 anterior era da
    // identidade rejeitada (véu atenuado); travar o valor original
    // exato impede tanto voltar ao atenuado quanto escurecer além
    // do original. A vinheta só desenha nos degraus >= 3 do
    // governador, então o custo continua cortado no degrau baixo.
    expect(PIXI_VIGNETTE_ALPHA).toBe(1);
    expect(PIXI_VIGNETTE_EDGE_ALPHA).toBe(0.24);
    expect(PIXI_SEASON_VEIL_ALPHA_K).toBe(1);
    expect(pixiSource).toContain('g.addColorStop(0, "rgba(60,40,20,0)")');
    expect(pixiSource).toContain("128 * (620 / 1650)");
  });

  it("backing não herda mais a resolução interna do Canvas", () => {
    expect(pixiSource).not.toContain("clamp(r.internalWidth() / viewW");
    expect(pixiSource).toContain("pixiResolutionForDpr(window.devicePixelRatio");
    expect(pixiSource).toContain("resolution: resolution ?? photoResolutionForDpr(");
  });
});
