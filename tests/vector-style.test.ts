// Volta ao ESTILO VISUAL ORIGINAL do Maloria (mundo de blocos
// estilo Minecraft visto de cima): paleta naturalista, formas
// quadradas (box: topo claro, frente, lado na sombra), terreno
// em células quadradas, rio em camadas com correnteza contínua.
// Este teste trava o contrato visual restaurado E o orçamento de
// operações dos helpers (performance/governador intactos).
// Nota: parchment.ts/data.ts são de outra frente e ainda guardam
// a paleta da fase anterior; o render sobrescreve localmente
// (ORIGINAL_PALETTE/TERRAIN_PAINT/WATER_PAINT/originalRoofOf/
// ORIGINAL_CROP) e é isso que o mapa desenha.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hexRgb, hexSaturation } from "../src/game/parchment";
import {
  ORIGINAL_CROP, ORIGINAL_PALETTE, TERRAIN_PAINT, WATER_PAINT,
  boxRect, creamWall, flatColor, flatShade, flatTint, inkRock,
  originalRoofOf, roofSlope, roundCanopy, washEllipse,
  watercolorWash,
} from "../src/game/render";

const renderSrc = readFileSync(
  new URL("../src/game/render.ts", import.meta.url), "utf8");

// ctx falso que conta operações de pintura (fill/stroke/clip)
const fakeCtx = () => {
  const calls: string[] = [];
  const ctx = {
    calls,
    fillStyle: "", strokeStyle: "", lineWidth: 1,
    lineJoin: "", lineCap: "",
    beginPath: () => calls.push("begin"),
    moveTo: () => calls.push("move"),
    lineTo: () => calls.push("line"),
    quadraticCurveTo: () => calls.push("quad"),
    ellipse: () => calls.push("ellipse"),
    arc: () => calls.push("arc"),
    rect: () => calls.push("rect"),
    roundRect: () => calls.push("roundRect"),
    closePath: () => calls.push("close"),
    fill: () => calls.push("fill"),
    stroke: () => calls.push("stroke"),
    save: () => calls.push("save"),
    restore: () => calls.push("restore"),
    clip: () => calls.push("clip"),
    translate: () => calls.push("translate"),
    rotate: () => calls.push("rotate"),
    fillRect: () => calls.push("fillRect"),
    strokeRect: () => calls.push("strokeRect"),
  };
  return ctx;
};
const paintOps = (calls: string[]) =>
  calls.filter((c) => c === "fill" || c === "stroke"
    || c === "fillRect" || c === "strokeRect").length;

describe("paleta original (naturalista, sem saturar)", () => {
  it("flatColor devolve a cor como ela é; sombra/topos misturam", () => {
    expect(flatColor("#a85b3a")).toBe("#a85b3a");
    expect(flatColor("#9cc45e")).toBe("#9cc45e");
    const lum = (css: string) =>
      css.match(/\d+/g)!.map(Number).reduce((a, v) => a + v, 0);
    expect(lum(flatShade("#9cc45e"))).toBeLessThan(lum("rgb(156,196,94)"));
    expect(lum(flatTint("#9cc45e"))).toBeGreaterThan(lum("rgb(156,196,94)"));
  });

  it("valores originais: pradaria, floresta, oceano, praia, montanha", () => {
    expect(TERRAIN_PAINT.pradaria).toBe("#9cc45e");
    expect(TERRAIN_PAINT.floresta).toBe("#5d9440");
    expect(TERRAIN_PAINT.oceano).toBe("#2e7086");
    expect(TERRAIN_PAINT.praia).toBe("#eed9a4");
    expect(TERRAIN_PAINT.montanha).toBe("#a89c88");
    // nada de grama/turquesa neon da fase anterior
    expect(hexSaturation(TERRAIN_PAINT.pradaria!)).toBeLessThan(0.6);
    expect(hexSaturation(WATER_PAINT.mid)).toBeLessThan(0.85);
    expect(WATER_PAINT).toMatchObject({
      deep: "#1e5c7a", mid: "#549eb2", shallow: "#74b8bc",
      sand: "#eed9a4", wetSand: "#d8c49c",
    });
    expect(ORIGINAL_PALETTE).toMatchObject({
      ink: "#4a3826", wallCream: "#f2e4c0", stone: "#9a8f7c",
      timber: "#7d5a36", terracotta: "#a85b3a", straw: "#e0c06a",
      slate: "#4a5d8a", turquoise: "#4da3b8", road: "#dec493",
      soil: "#8a5f36", gold: "#e8b84a",
    });
    const [ir, ig, ib] = hexRgb(ORIGINAL_PALETTE.ink);
    expect(ir).toBeGreaterThan(ig);
    expect(ig).toBeGreaterThan(ib);
  });

  it("telhado original das 44 obras e cultura original", () => {
    expect(originalRoofOf("casa")).toBe("#a85b3a");
    expect(originalRoofOf("templo")).toBe("#c9a227");
    // 8 novas na mesma família de cor
    expect(originalRoofOf("fazenda-galpao")).toBe("#8a4a3a");
    expect(originalRoofOf("joalheria")).toBe("#7a4a72");
    expect(originalRoofOf("estabulo")).toBe("#6e4f30");
    expect(originalRoofOf("fundicao")).toBe("#4a4a52");
    expect(originalRoofOf("centro-treinamento")).toBe("#6e4a3a");
    expect(originalRoofOf("praca-fonte")).toBe("#4a7a8a");
    expect(originalRoofOf("escola")).toBe("#4a5d8a");
    expect(originalRoofOf("portao-muralha")).toBe("#6e6258");
    expect(ORIGINAL_CROP.trigo).toEqual({ young: "#7fae4c", ripe: "#d9a441" });
    expect(Object.keys(ORIGINAL_CROP).length).toBe(17);
  });
});

describe("orçamento de operações dos helpers de bloco", () => {
  it("box: topo + frente + lado + contorno fino, tudo reto", () => {
    const ctx = fakeCtx();
    boxRect(ctx as never, 0, 0, 20, 14, "#a85b3a", 3);
    expect(ctx.calls.filter((c) => c === "fillRect").length).toBe(3);
    expect(ctx.calls).toContain("strokeRect");
    expect(ctx.calls).not.toContain("ellipse");
    expect(ctx.calls).not.toContain("quad");
    expect(paintOps(ctx.calls)).toBeLessThanOrEqual(4);
  });

  it("copa em cubos empilhados, sem círculo", () => {
    const ctx = fakeCtx();
    roundCanopy(ctx as never, 0, 0, 18, "#35702c", "#5d9440", "#26543a", 7);
    expect(ctx.calls).not.toContain("ellipse");
    expect(ctx.calls).not.toContain("arc");
    expect(paintOps(ctx.calls)).toBeLessThanOrEqual(12);
  });

  it("telhado em três degraus, sem telha individual explodindo", () => {
    const ctx = fakeCtx();
    roofSlope(ctx as never, 0, -40, 0, 30, 60, "#a85b3a", "terracota");
    expect(ctx.calls).not.toContain("clip");
    expect(paintOps(ctx.calls)).toBeLessThanOrEqual(24);
    const palha = fakeCtx();
    roofSlope(palha as never, 0, -40, 0, 30, 60, "#e0c06a", "palha");
    expect(paintOps(palha.calls)).toBeLessThanOrEqual(40);
  });

  it("parede quadrada e rocha em degraus, baratas e sem clip", () => {
    const wall = fakeCtx();
    creamWall(wall as never, 0, 0, 90, 44);
    expect(wall.calls).not.toContain("clip");
    expect(wall.calls).not.toContain("roundRect");
    const stone = fakeCtx();
    creamWall(stone as never, 0, 0, 90, 44, "#f0e2c2", false);
    expect(stone.calls).not.toContain("clip");
    const rock = fakeCtx();
    inkRock(rock as never, 0, 0, 40, 30, "#9a8f7c", 5);
    expect(rock.calls).not.toContain("ellipse");
    expect(paintOps(rock.calls)).toBeLessThanOrEqual(24);
  });

  it("mancha de solo é 1 elipse translúcida; forma cheia tem sombra", () => {
    const patch = fakeCtx();
    watercolorWash(patch as never, 0, 0, 30, 12, "#5d9440", 0, 0.34);
    expect(paintOps(patch.calls)).toBe(1);
    const form = fakeCtx();
    washEllipse(form as never, 0, 0, 14, 10, "#c98a4a", 0, 3);
    expect(paintOps(form.calls)).toBeLessThanOrEqual(4);
  });
});

describe("contratos no fonte (terreno/rio/montanha/HUD)", () => {
  it("paintTerrain em células quadradas com blockShade, sem posterizar", () => {
    const a = renderSrc.indexOf("private paintTerrain");
    const b = renderSrc.indexOf("private buildStaticChunk");
    const seg = renderSrc.slice(a, b);
    expect(seg).toContain("blockShade");
    expect(renderSrc).toContain("células quadradas");
    expect(seg).not.toContain("posterizada em faixas");
    expect(renderSrc).not.toContain("queueRaster");
    expect(renderSrc).not.toContain("worldRaster(WORLD");
  });

  it("rio original em camadas e correnteza contínua sem salto", () => {
    expect(renderSrc).toContain("Rio original em camadas");
    expect(renderSrc).toContain("mata ciliar");
    expect(renderSrc).toContain("currentMark");
    expect(renderSrc).toContain("rgba(220,242,246");
    expect(renderSrc).not.toContain("paperTexture(");
  });

  it("montanha em pirâmide de degraus; box restaurado", () => {
    const a = renderSrc.indexOf("private drawPeak");
    const b = renderSrc.indexOf("private drawStump");
    expect(renderSrc.slice(a, b)).toContain("degraus quadrados");
    expect(renderSrc).toContain("this.box(");
    expect(renderSrc).toContain("boxRect");
  });

  it("HUD do mapa original: estandarte escuro, grade clara quadrada", () => {
    expect(renderSrc).toContain("rgba(58,40,24,0.9)");
    expect(renderSrc).toContain("rgba(250,244,220,0.28)");
    expect(renderSrc).toContain("caminho de terra original em camadas");
    expect(renderSrc).toContain("PORTÕES da cerca");
    expect(renderSrc).toContain("muralha de pedra original em anel");
  });

  it("drawGroundShadows com teto declarado (typecheck)", () => {
    const a = renderSrc.indexOf("private drawGroundShadows");
    const seg = renderSrc.slice(a, a + 1600);
    expect(seg).toContain("const cap =");
    expect(seg).toContain("adaptiveQuality().particleMul");
    expect(seg).not.toContain("out.length");
  });
});
