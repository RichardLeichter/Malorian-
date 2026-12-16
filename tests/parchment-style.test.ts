// Volta ao estilo ORIGINAL (mundo de blocos) — contrato entre
// parchment.ts, data.ts e render.ts, mais a continuidade das
// animações do mundo (correnteza do rio fluindo rio abaixo,
// contínua e suave, sem salto/costura/piscada).
import { describe, expect, it } from "vitest";
import { BIOMES, BUILDINGS, CROPS, ORE_DEFS } from "../src/game/data";
import {
  BIOME_PARCHMENT_COLORS, BUILDING_ROOF_PARCHMENT,
  CROP_PARCHMENT_COLORS, PARCHMENT, SEASON_WATERCOLOR,
  currentMark, currentMarkCount, cycleEnvelope, hexRgb, mixHex,
  paperHash, paperSpeckles, paperWashValue, roofStyleOf, weatherPhase,
  withAlpha,
} from "../src/game/parchment";

const HEX = /^#[0-9a-f]{6}$/i;
const saturation = (hex: string): number => {
  const [r, g, b] = hexRgb(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
};

describe("paleta original", () => {
  it("contorno marrom, creme, terracota e turquesa definidos", () => {
    expect(PARCHMENT.ink).toMatch(HEX);
    expect(PARCHMENT.paper).toMatch(HEX);
    expect(PARCHMENT.terracotta).toMatch(HEX);
    expect(PARCHMENT.turquoise).toMatch(HEX);
    // tinta é marrom (R>G>B), papel é claro, rio é turquesa (G,B>R)
    const [ir, ig, ib] = hexRgb(PARCHMENT.ink);
    expect(ir).toBeGreaterThan(ig);
    expect(ig).toBeGreaterThan(ib);
    const [pr, pg, pb] = hexRgb(PARCHMENT.paper);
    expect(Math.min(pr, pg, pb)).toBeGreaterThan(180);
    const [tr, tg, tb] = hexRgb(PARCHMENT.turquoise);
    expect(tg).toBeGreaterThan(tr);
    expect(tb).toBeGreaterThan(tr);
  });

  it("4 estações originais com todos os papéis", () => {
    expect(SEASON_WATERCOLOR).toHaveLength(4);
    for (const pal of SEASON_WATERCOLOR) {
      for (const key of ["base", "meadow", "meadow2", "dry", "forest",
        "desert", "tree", "tree2", "pine", "soil", "plaza"] as const) {
        expect(pal[key], key).toMatch(HEX);
        // cor naturalista original, sem neon fluorescente
        expect(saturation(pal[key]), key).toBeLessThan(0.85);
      }
      expect(pal.overlay).toMatch(/^rgba\(/);
    }
    // primavera/verão são o verde de campo original, sem neon
    expect(saturation(SEASON_WATERCOLOR[0]!.base)).toBeGreaterThan(0.35);
    expect(saturation(SEASON_WATERCOLOR[0]!.base)).toBeLessThan(0.65);
    expect(saturation(SEASON_WATERCOLOR[1]!.base)).toBeGreaterThan(0.35);
    expect(saturation(SEASON_WATERCOLOR[1]!.base)).toBeLessThan(0.7);
    // outono avermelha a copa, inverno apaga o verde
    expect(hexRgb(SEASON_WATERCOLOR[2]!.tree)[0])
      .toBeGreaterThan(hexRgb(SEASON_WATERCOLOR[0]!.tree)[0]);
    expect(saturation(SEASON_WATERCOLOR[3]!.base))
      .toBeLessThan(saturation(SEASON_WATERCOLOR[0]!.base));
  });

  it("helpers de cor e hash determinístico", () => {
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("rgb(128,128,128)");
    expect(withAlpha("#63b3b8", 0.5)).toBe("rgba(99,179,184,0.500)");
    expect(paperHash(120, 340, 7)).toBe(paperHash(120, 340, 7));
    expect(paperHash(120, 340, 7)).not.toBe(paperHash(121, 340, 7));
    for (let i = 0; i < 50; i++) {
      const v = paperHash(i * 37, i * 91, 3);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("catálogo auditado no estilo", () => {
  it("todas as construções têm telhado sincronizado com data.ts", () => {
    expect(BUILDINGS.length).toBe(46); // +posto de fronteira e casa da moeda
    for (const b of BUILDINGS) {
      const entry = BUILDING_ROOF_PARCHMENT[b.id];
      expect(entry, b.id).toBeDefined();
      expect(b.roof, b.id).toBe(entry!.roof);
      expect(["terracota", "palha", "ardosia", "pedra", "cobre"])
        .toContain(roofStyleOf(b.id));
      expect(saturation(b.roof), b.id).toBeLessThan(0.68);
    }
    // nenhum telhado órfão no mapa de estilo
    expect(Object.keys(BUILDING_ROOF_PARCHMENT).sort())
      .toEqual(BUILDINGS.map((b) => b.id).sort());
  });

  it("biomas e culturas espelham parchment.ts", () => {
    expect(BIOMES.length).toBe(17);
    for (const biome of BIOMES) {
      expect(biome.color, biome.id).toBe(BIOME_PARCHMENT_COLORS[biome.id]);
    }
    expect(CROPS.length).toBe(17);
    for (const crop of CROPS) {
      const entry = CROP_PARCHMENT_COLORS[crop.id];
      expect(entry, crop.id).toBeDefined();
      expect(crop.colorYoung, crop.id).toBe(entry!.young);
      expect(crop.colorRipe, crop.id).toBe(entry!.ripe);
    }
  });

  it("15 minérios mantêm cores reais reconhecíveis e distintas", () => {
    expect(ORE_DEFS.length).toBe(15);
    const colors = new Set(ORE_DEFS.map((o) => o.color.toLowerCase()));
    expect(colors.size).toBe(15);
    const byId = Object.fromEntries(ORE_DEFS.map((o) => [o.id, o]));
    // esmeralda verde, rubi vermelho, ouro amarelo, carvão quase preto
    const [er, eg] = hexRgb(byId.esmeralda!.color);
    expect(eg).toBeGreaterThan(er);
    const [rr, rg] = hexRgb(byId.rubi!.color);
    expect(rr).toBeGreaterThan(rg * 2);
    const [or_, og, ob] = hexRgb(byId.ouro!.color);
    expect(or_).toBeGreaterThan(200);
    expect(og).toBeGreaterThan(ob * 2);
    expect(Math.max(...hexRgb(byId.carvao!.color))).toBeLessThan(70);
  });
});

describe("continuidade das animações do mundo", () => {
  it("envelope de ciclo nasce e morre invisível", () => {
    expect(cycleEnvelope(0)).toBeCloseTo(0, 10);
    expect(cycleEnvelope(1)).toBeCloseTo(0, 10);
    expect(cycleEnvelope(0.5)).toBeCloseTo(1, 10);
    // sem salto ao cruzar o reinício do ciclo
    expect(Math.abs(cycleEnvelope(0.999) - cycleEnvelope(0.001)))
      .toBeLessThan(0.01);
  });

  it("correnteza: fase contínua no tempo, rio abaixo, sem salto", () => {
    const spacing = 44, total = 860, speed = 27;
    // ds/dt = speed (direção nascente→foz), passo pequeno = anda pouco
    for (const t of [0, 3.7, 31.4, 128.9, 1000.2]) {
      for (const i of [0, 5, 13]) {
        const a = currentMark(i, spacing, total, t, speed);
        const b = currentMark(i, spacing, total, t + 1 / 60, speed);
        const moved = ((b.s - a.s) % total + total) % total;
        expect(moved).toBeCloseTo(speed / 60, 6);
        expect(a.s).toBeGreaterThanOrEqual(0);
        expect(a.s).toBeLessThan(total);
      }
    }
    // o wrap foz→nascente acontece com alpha ~0 dos dois lados:
    // a marca some na foz e nasce na nascente, nunca pisca no meio
    const count = currentMarkCount(spacing, total);
    for (let t = 0; t < 90; t += 0.37) {
      for (let i = 0; i < count; i++) {
        const m = currentMark(i, spacing, total, t, speed);
        if (m.s < spacing || m.s > total - spacing) {
          expect(m.alpha).toBeLessThan(0.72);
        }
        if (m.s < 2 || m.s > total - 2) expect(m.alpha).toBeLessThan(0.16);
      }
    }
    // fase independe de chunk/quadro: mesmo (i,t) = mesma marca,
    // e deslocar o tempo por um período inteiro repete o desenho
    const period = total / speed;
    const a = currentMark(7, spacing, total, 12.3, speed);
    const b = currentMark(7, spacing, total, 12.3 + period, speed);
    expect(b.s).toBeCloseTo(a.s, 6);
    expect(b.alpha).toBeCloseTo(a.alpha, 6);
    // cheia acelera sem quebrar a continuidade; gelo quase para
    const flood = currentMark(3, spacing, total, 10, speed * 1.8);
    const normal = currentMark(3, spacing, total, 10, speed);
    expect(flood.s).not.toBeCloseTo(normal.s, 3);
    const iceA = currentMark(3, spacing, total, 10, speed * 0.07);
    const iceB = currentMark(3, spacing, total, 11, speed * 0.07);
    expect(Math.abs(iceB.s - iceA.s)).toBeLessThan(2.5);
  });

  it("teto de marcas por rio é conhecido (performance/LOD)", () => {
    expect(currentMarkCount(74, 860)).toBeLessThan(currentMarkCount(44, 860));
    expect(currentMarkCount(44, 860)).toBeLessThanOrEqual(21);
    expect(currentMarkCount(44, 0)).toBe(1);
    expect(currentMark(0, 44, 0, 5, 27)).toEqual({ s: 0, alpha: 0 });
  });
});

describe("textura sem emenda e clima suave", () => {
  it("grão do papel é função do mundo: chunks vizinhos concordam", () => {
    // fronteira vertical de chunk em x=320 (CHUNK_SIZE) e horizontal
    const left = paperSpeckles(0, 0, 320, 320, 2);
    const right = paperSpeckles(320, 0, 640, 320, 2);
    const whole = paperSpeckles(0, 0, 640, 320, 2);
    const key = (sp: { x: number; y: number }) =>
      `${sp.x.toFixed(4)},${sp.y.toFixed(4)}`;
    const union = [...left, ...right].map(key).sort();
    expect(union).toEqual(whole.map(key).sort());
    // nenhum grão duplicado na fronteira
    expect(new Set(union).size).toBe(union.length);
    // mesmo ponto amostrado por recortes diferentes = mesmo grão
    const a = paperSpeckles(300, 100, 340, 180, 2).map(key);
    const b = paperSpeckles(0, 0, 640, 320, 2)
      .filter((sp) => sp.x >= 300 && sp.x <= 340 && sp.y >= 100 && sp.y <= 180)
      .map(key);
    expect(a).toEqual(b);
  });

  it("mancha de aquarela é contínua através da fronteira", () => {
    for (const y of [0, 137.5, 320, 555.25]) {
      const before = paperWashValue(319.9, y);
      const after = paperWashValue(320.1, y);
      expect(Math.abs(after - before)).toBeLessThan(0.01);
    }
    for (const x of [10, 320, 701.5]) {
      expect(Math.abs(paperWashValue(x, 319.9) - paperWashValue(x, 320.1)))
        .toBeLessThan(0.01);
    }
    // sem repetição óbvia: valores variam pelo mundo
    const values = new Set(
      [0, 190, 380, 570, 760].map((x) => paperWashValue(x + 40, 90).toFixed(3)));
    expect(values.size).toBeGreaterThan(3);
  });

  it("fase de clima contínua, com fade no wrap (sem piscar)", () => {
    const span = 900, speed = 520;
    for (const t of [0, 1.3, 17.8, 240.5]) {
      const a = weatherPhase(t, speed, span, 173, 110);
      const b = weatherPhase(t + 1 / 60, speed, span, 173, 110);
      const moved = ((b.pos - a.pos) % span + span) % span;
      expect(moved).toBeCloseTo(speed / 60, 6);
      expect(Math.abs(b.alpha - a.alpha)).toBeLessThan(0.12);
    }
    // nas pontas do wrap o alpha é zero dos dois lados
    expect(weatherPhase(0, speed, span, 0, 110).alpha).toBe(0);
    expect(weatherPhase(0, speed, span, span - 1, 110).alpha)
      .toBeLessThan(0.02);
    expect(weatherPhase(0, speed, span, span / 2, 110).alpha).toBe(1);
  });
});
