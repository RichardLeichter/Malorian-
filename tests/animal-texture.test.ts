// Textura dos animais: lógica pura compartilhada por Canvas e Pixi.
// Sem DOM/WebGL: trava a quantização que mantém o cache de texturas
// assadas sob controle (variante/pose/pastar, nunca o seed cru).
import { describe, expect, it } from "vitest";
import {
  ANIMAL_FEET_Y, ANIMAL_KINDS, ANIMAL_POSE_BUCKETS, ANIMAL_VARIANT_COUNT,
  HERD_KINDS, animalBakeKey, animalBakedPose, animalKindOf, animalMarkerKey,
  animalPalette, animalPose, animalPoseBucket, animalTextureCeiling,
  animalVariant, animalYoung, animalYoungScale,
} from "../src/game/render";

const HEX = /^#[0-9a-f]{6}$/i;

describe("espécies e pelagens", () => {
  it("cobre o rebanho do cercado + cervos e cachorros ambientes", () => {
    expect(HERD_KINDS).toEqual([
      "vacas", "ovelhas", "cabras", "porcos", "galinhas", "cavalos",
    ]);
    expect(ANIMAL_KINDS).toContain("cervos");
    expect(ANIMAL_KINDS).toContain("cachorros");
    expect(ANIMAL_KINDS).toHaveLength(8);
  });

  it("cada espécie tem 4 pelagens distintas e cores válidas", () => {
    for (const kind of ANIMAL_KINDS) {
      const bodies = new Set<string>();
      for (let v = 0; v < ANIMAL_VARIANT_COUNT; v++) {
        const pal = animalPalette(kind, v);
        for (const color of Object.values(pal)) expect(color).toMatch(HEX);
        bodies.add(pal.body);
      }
      expect(bodies.size).toBe(ANIMAL_VARIANT_COUNT);
    }
  });

  it("espécie desconhecida cai num desenho válido, sem quebrar", () => {
    expect(animalKindOf("dragões")).toBe("vacas");
    expect(animalPalette("dragões", 99).body).toMatch(HEX);
    expect(animalPalette("vacas", -1).body).toBe(animalPalette("vacas", 3).body);
  });

  it("linha do chão definida para todas as espécies", () => {
    for (const kind of ANIMAL_KINDS) {
      expect(ANIMAL_FEET_Y[kind]).toBeGreaterThan(0);
      expect(ANIMAL_FEET_Y[kind]).toBeLessThan(16);
    }
  });
});

describe("variação determinística por indivíduo", () => {
  it("variante é estável para o mesmo seed e fica em 0..3", () => {
    for (let seed = 0; seed < 500; seed += 0.37) {
      const v = animalVariant(seed);
      expect(v).toBe(animalVariant(seed));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(ANIMAL_VARIANT_COUNT);
    }
  });

  it("as 4 variantes aparecem em proporção parecida", () => {
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) counts[animalVariant(i * 1.37 + 3)]!++;
    for (const c of counts) {
      expect(c).toBeGreaterThan(4000 * 0.17);
      expect(c).toBeLessThan(4000 * 0.33);
    }
  });

  it("filhote é determinístico, minoria e menor que o adulto", () => {
    let young = 0;
    for (let i = 0; i < 4000; i++) {
      const seed = i * 1.37 + 3;
      expect(animalYoung(seed)).toBe(animalYoung(seed));
      if (animalYoung(seed)) {
        young++;
        expect(animalYoungScale(seed)).toBeLessThan(1);
      } else {
        expect(animalYoungScale(seed)).toBe(1);
      }
    }
    expect(young / 4000).toBeGreaterThan(0.08);
    expect(young / 4000).toBeLessThan(0.32);
  });
});

describe("chave de bake e teto do cache", () => {
  it("mesma variante+pastar+pose compartilha a textura (seed fora da chave)", () => {
    // dois seeds diferentes com a mesma variante, no mesmo instante
    const byVariant = new Map<number, number[]>();
    for (let seed = 1; seed < 200; seed++) {
      const v = animalVariant(seed);
      byVariant.set(v, [...(byVariant.get(v) ?? []), seed]);
    }
    for (const seeds of byVariant.values()) {
      expect(seeds.length).toBeGreaterThan(1);
    }
    const key = animalBakeKey("vacas", 10, false, 3.2);
    expect(key).toMatch(/^animal\|vacas\|v[0-3]\|g0\|p[01]$/);
    expect(key).not.toContain("10");
  });

  it("pastar e pose mudam a chave; marcador é só por espécie", () => {
    const seed = 7;
    // acha instantes dos dois buckets de pose
    let t0 = 0, t1 = 0;
    for (let t = 0; t < 20 && (!t0 || !t1); t += 0.05) {
      if (animalPoseBucket(t, seed, "vacas") === 0 && !t0) t0 = t;
      if (animalPoseBucket(t, seed, "vacas") === 1 && !t1) t1 = t;
    }
    expect(t0).toBeGreaterThan(0);
    expect(t1).toBeGreaterThan(0);
    const keys = new Set([
      animalBakeKey("vacas", seed, false, t0),
      animalBakeKey("vacas", seed, false, t1),
      animalBakeKey("vacas", seed, true, t0),
      animalBakeKey("vacas", seed, true, t1),
    ]);
    expect(keys.size).toBe(4);
    expect(animalMarkerKey("vacas")).toBe("animal|marker|vacas");
    expect(new Set(ANIMAL_KINDS.map(animalMarkerKey)).size)
      .toBe(ANIMAL_KINDS.length);
  });

  it("nenhuma combinação de seed/tempo estoura o teto de texturas", () => {
    const keys = new Set<string>();
    for (const kind of ANIMAL_KINDS) {
      keys.add(animalMarkerKey(kind));
      for (let seed = 0; seed < 300; seed += 0.61) {
        for (let t = 0; t < 12; t += 0.37) {
          keys.add(animalBakeKey(kind, seed, t % 2 < 1, t));
          keys.add(animalBakeKey(kind, seed, t % 2 >= 1, t));
        }
      }
    }
    // 8 espécies × 4 variantes × pastar(2) × pose(2) + 8 marcadores
    expect(animalTextureCeiling()).toBe(8 * 4 * 2 * ANIMAL_POSE_BUCKETS + 8);
    expect(keys.size).toBeLessThanOrEqual(animalTextureCeiling());
    // e o teto cabe folgado no cache do Pixi (640), junto do resto da cena
    expect(animalTextureCeiling()).toBeLessThan(160);
  });
});

describe("pose leve (pastar, passada, rabo, orelha)", () => {
  it("pose suave fica nos intervalos e respeita o grazeK", () => {
    for (let t = 0; t < 30; t += 0.31) {
      const pose = animalPose(t, 5, 0.75, "vacas");
      expect(pose.bob).toBeGreaterThanOrEqual(0);
      expect(pose.bob).toBeLessThanOrEqual(1);
      expect(Math.abs(pose.leg)).toBeLessThanOrEqual(1);
      expect(Math.abs(pose.tail)).toBeLessThanOrEqual(1);
      expect(pose.ear).toBeGreaterThanOrEqual(0);
      expect(pose.ear).toBeLessThanOrEqual(1);
      expect(pose.grazeK).toBe(0.75);
    }
    expect(animalPose(0, 5, 7).grazeK).toBe(1);
    expect(animalPose(0, 5, -2).grazeK).toBe(0);
  });

  it("bucket de pose acompanha o sinal da passada", () => {
    for (let t = 0; t < 30; t += 0.17) {
      for (const kind of ["vacas", "cachorros", "galinhas"]) {
        const bucket = animalPoseBucket(t, 9, kind);
        const leg = animalPose(t, 9, 0, kind).leg;
        if (Math.abs(leg) > 0.05) {
          expect(bucket).toBe(leg > 0 ? 1 : 0);
        }
      }
    }
  });

  it("pose assada: dois quadros opostos, cabeça baixa só pastando", () => {
    const a = animalBakedPose(0, false);
    const b = animalBakedPose(1, false);
    expect(a.leg).toBeLessThan(0);
    expect(b.leg).toBeGreaterThan(0);
    expect(a.tail * b.tail).toBeLessThan(0); // rabo balança entre quadros
    expect(a.grazeK).toBe(0);
    expect(animalBakedPose(0, true).grazeK).toBe(1);
    expect(animalBakedPose(1, true).grazeK).toBe(1);
  });
});
