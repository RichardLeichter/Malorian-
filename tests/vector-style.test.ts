// Identidade VETORIAL LIMPA (aprovada por Richard: mockup de
// mapa + folha de sprites em maloria-design/) — forma simples
// definida em código, cor chapada saturada com UMA sombra,
// contorno marrom uniforme. Este teste trava o contrato visual
// E o orçamento de operações: a identidade nova tem que pintar
// MENOS que a aquarela anterior (sem grão, véu, hachura nem
// telha individual), nunca travar o quadro.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PARCHMENT, TERRAIN_PAINT, VECTOR, WATER_PAINT, creamWall,
  flatColor, flatShade, flatTint, hexRgb, hexSaturation, inkRock,
  paperTexture, roofSlope, roundCanopy, washEllipse, watercolorWash,
} from "../src/game/parchment";

const renderSrc = readFileSync(
  new URL("../src/game/render.ts", import.meta.url), "utf8");
const pixiSrc = readFileSync(
  new URL("../src/game/pixi-renderer.ts", import.meta.url), "utf8");
const parchmentSrc = readFileSync(
  new URL("../src/game/parchment.ts", import.meta.url), "utf8");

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
  };
  return ctx;
};
const paintOps = (calls: string[]) =>
  calls.filter((c) => c === "fill" || c === "stroke" || c === "fillRect").length;

describe("cor chapada + uma sombra", () => {
  it("flatColor satura mantendo o matiz; cinza continua cinza", () => {
    const vivid = flatColor("#b45f3c"); // telha de data.ts
    expect(vivid).toMatch(/^rgb\(/);
    const [r, g, b] = vivid.match(/\d+/g)!.map(Number) as [number, number, number];
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
    // mais saturada que a original dessaturada
    const sat = (x: number, y: number, z: number) =>
      (Math.max(x, y, z) - Math.min(x, y, z)) / Math.max(x, y, z);
    const [or_, og, ob] = hexRgb("#b45f3c");
    expect(sat(r, g, b)).toBeGreaterThan(sat(or_, og, ob));
    const gray = flatColor("#9aa3a8").match(/\d+/g)!.map(Number);
    expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(40);
    // cache/estabilidade: mesma cor, mesma saída
    expect(flatColor("#b45f3c")).toBe(vivid);
  });

  it("flatShade escurece e flatTint clareia (uma sombra só)", () => {
    const lum = (css: string) =>
      css.match(/\d+/g)!.map(Number).reduce((a, v) => a + v, 0);
    expect(lum(flatShade("#57c93a"))).toBeLessThan(lum(flatColor("#57c93a")));
    expect(lum(flatTint("#57c93a"))).toBeGreaterThan(lum(flatColor("#57c93a")));
  });

  it("paleta da referência: grama viva, turquesa, terracota, ardósia azul", () => {
    expect(hexSaturation(VECTOR.grass)).toBeGreaterThan(0.6);
    expect(hexSaturation(TERRAIN_PAINT.pradaria!)).toBeGreaterThan(0.6);
    expect(hexSaturation(WATER_PAINT.mid)).toBeGreaterThan(0.85);
    expect(hexSaturation(PARCHMENT.terracotta)).toBeGreaterThan(0.75);
    const [sr, sg, sb] = hexRgb(PARCHMENT.slate); // igreja azul
    expect(sb).toBeGreaterThan(sg);
    expect(sg).toBeGreaterThan(sr);
    const [mr, mg, mb] = hexRgb(VECTOR.mountain); // azul-cinza
    expect(mb).toBeGreaterThan(mr);
    expect(mg).toBeGreaterThan(mr);
    expect(VECTOR.snow).toBe("#ffffff");
    // contorno uniforme numa faixa estreita
    expect(VECTOR.outlineMax - VECTOR.outlineMin).toBeLessThan(0.8);
  });
});

describe("orçamento de operações dos helpers (performance)", () => {
  it("forma de criatura/item: 2 fills + 1 contorno, sem véu/grão", () => {
    const ctx = fakeCtx();
    washEllipse(ctx as never, 0, 0, 14, 10, "#c98a4a", 0, 3);
    expect(paintOps(ctx.calls)).toBeLessThanOrEqual(3);
    expect(ctx.calls).not.toContain("fillRect");
  });

  it("copa redonda: círculo + sombra + realce + contorno", () => {
    const ctx = fakeCtx();
    roundCanopy(ctx as never, 0, 0, 18, "#2f9e2e", "#7ed957", "#237a24", 7);
    // antes: 9 lóbulos + 16 arcos + 2 arcos (~38 ops)
    expect(paintOps(ctx.calls)).toBeLessThanOrEqual(5);
  });

  it("telhado grande não explode em telha individual", () => {
    const ctx = fakeCtx();
    roofSlope(ctx as never, 0, -40, 0, 30, 60, "#b45f3c", "terracota");
    // antes: fileiras × telhas × (fill + 2 strokes) com clip
    expect(paintOps(ctx.calls)).toBeLessThanOrEqual(8);
    expect(ctx.calls).not.toContain("clip");
    const palha = fakeCtx();
    roofSlope(palha as never, 0, -40, 0, 30, 60, "#c99a42", "palha");
    expect(paintOps(palha.calls)).toBeLessThanOrEqual(8);
  });

  it("parede e rocha baratas, sem clip de grão/hachura", () => {
    const wall = fakeCtx();
    creamWall(wall as never, 0, 0, 90, 44);
    expect(paintOps(wall.calls)).toBeLessThanOrEqual(5);
    expect(wall.calls).not.toContain("clip");
    const stone = fakeCtx();
    creamWall(stone as never, 0, 0, 90, 44, "#f0e2c2", false);
    expect(paintOps(stone.calls)).toBeLessThanOrEqual(5);
    const rock = fakeCtx();
    inkRock(rock as never, 0, 0, 40, 30, "#9aa3a8", 5);
    expect(paintOps(rock.calls)).toBeLessThanOrEqual(6);
  });

  it("mancha de solo é 1 elipse; textura de papel não pinta nada", () => {
    const patch = fakeCtx();
    watercolorWash(patch as never, 0, 0, 30, 12, "#35a02c", 0, 0.34);
    expect(paintOps(patch.calls)).toBe(1);
    const paper = fakeCtx();
    paperTexture(paper as never, 0, 0, 320, 320, 2);
    expect(paper.calls.length).toBe(0); // era o item caro do chunk
  });
});

describe("contratos no fonte (terreno/água/montanha/pixi)", () => {
  it("paintTerrain sem hash/seno por pixel; faixas chapadas", () => {
    const a = renderSrc.indexOf("private paintTerrain");
    const b = renderSrc.indexOf("private buildStaticChunk");
    const seg = renderSrc.slice(a, b);
    expect(seg).not.toContain("paperHash");
    expect(seg).not.toContain("Math.sin");
    expect(seg).toContain("posterizada");
  });

  it("montanha sem hachura; rio e correnteza simples", () => {
    const a = renderSrc.indexOf("private drawPeak");
    const b = renderSrc.indexOf("private drawStump");
    expect(renderSrc.slice(a, b)).not.toContain("inkHatch");
    expect(renderSrc).toContain("Rio vetorial da referência");
    expect(renderSrc).toContain("UM traço branco");
    expect(renderSrc).not.toContain("paperTexture(");
  });

  it("drawGroundShadows com teto declarado (typecheck)", () => {
    const a = renderSrc.indexOf("private drawGroundShadows");
    const seg = renderSrc.slice(a, a + 1600);
    expect(seg).toContain("const cap =");
    expect(seg).toContain("adaptiveQuality().particleMul");
    expect(seg).not.toContain("out.length");
  });

  it("Pixi na mesma paleta chapada (paridade Canvas/Pixi)", () => {
    expect(pixiSrc).toContain("0x12b5c9"); // turquesa
    expect(pixiSrc).toContain("0x57c93a"); // grama viva
    expect(pixiSrc).toContain("0xe05a26"); // terracota
    expect(pixiSrc).toContain("correnteza branca simples");
    // governador/cache/LOD continuam mandando no custo
    expect(pixiSrc).toContain("waterPasses");
    expect(pixiSrc).toContain("bakeBudgetMs");
  });

  it("parchment sem pintura de aquarela nos helpers", () => {
    expect(parchmentSrc).toContain("export const VECTOR");
    expect(parchmentSrc).toContain("UMA sombra");
    const wash = parchmentSrc.slice(
      parchmentSrc.indexOf("export function washShape"),
      parchmentSrc.indexOf("// Elipse vetorial"));
    expect(wash).not.toContain("paperHash");
    expect(wash).not.toContain("fillRect");
  });
});
