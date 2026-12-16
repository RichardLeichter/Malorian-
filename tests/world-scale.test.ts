// Padrão de escala do mundo: o humano adulto é a referência 1.0 e
// nenhum animal pode voltar a ficar maior que ele onde não deve
// (regressão do feedback: skins de animais maiores que as humanas).
import { describe, expect, it } from "vitest";
import {
  ANIMAL_KINDS, WORLD_SCALE, animalShadowRx, animalWorldSize,
} from "../src/game/render";

const H = WORLD_SCALE.humano.height;

describe("tabela de escala (WORLD_SCALE)", () => {
  it("humano adulto é a referência; criança/velho/soldado coerentes", () => {
    expect(H).toBe(20);
    expect(WORLD_SCALE.humano.crianca).toBeLessThan(0.75);
    expect(WORLD_SCALE.humano.velho).toBeLessThan(1);
    expect(WORLD_SCALE.humano.soldado).toBeLessThan(1.1);
  });

  it("toda espécie tem escala e tamanho final definidos", () => {
    for (const kind of ANIMAL_KINDS) {
      const t = WORLD_SCALE.animais[kind];
      expect(t.scale).toBeGreaterThan(0.2);
      expect(t.scale).toBeLessThan(0.75);
      expect(t.height).toBeGreaterThan(0);
      expect(t.back).toBeLessThanOrEqual(t.height + 0.01);
      expect(t.length).toBeGreaterThan(t.height * 0.9);
    }
  });

  it("bicho pequeno fica abaixo do humano em altura e dorso", () => {
    for (const kind of ["galinhas", "cachorros", "porcos", "ovelhas", "cabras"] as const) {
      const t = WORLD_SCALE.animais[kind];
      expect(t.height, kind).toBeLessThan(H);
      expect(t.back, kind).toBeLessThan(H * 0.7);
    }
    // galinha/pato são os menores de todos
    expect(WORLD_SCALE.animais.galinhas.height).toBeLessThan(H * 0.45);
    expect(WORLD_SCALE.pato.height).toBeLessThan(H * 0.4);
    expect(WORLD_SCALE.animais.cachorros.back).toBeLessThan(H * 0.5);
  });

  it("vaca/cavalo/cervo: corpo maior, dorso ~0,75 do humano, sem gigante", () => {
    for (const kind of ["vacas", "cavalos", "cervos"] as const) {
      const t = WORLD_SCALE.animais[kind];
      expect(t.back, kind).toBeGreaterThan(H * 0.65);
      expect(t.back, kind).toBeLessThan(H * 0.85);
      expect(t.height, kind).toBeLessThan(H * 1.15); // cabeça no máximo um pouco acima
      expect(t.length, kind).toBeLessThan(H * 1.7);
    }
    expect(WORLD_SCALE.animais.vacas.height).toBeLessThan(H);
  });

  it("ordem de tamanho entre espécies é a esperada", () => {
    const len = (k: keyof typeof WORLD_SCALE.animais) =>
      WORLD_SCALE.animais[k].length;
    expect(len("galinhas")).toBeLessThan(len("cachorros"));
    expect(len("cachorros")).toBeLessThan(len("porcos"));
    expect(len("ovelhas")).toBeLessThan(len("vacas"));
    expect(len("cabras")).toBeLessThan(len("cavalos"));
    expect(WORLD_SCALE.lobo.length).toBeLessThan(len("vacas"));
    expect(WORLD_SCALE.carroca.length).toBeLessThan(len("cavalos") * 1.1);
  });

  it("filhote é fração do adulto e sombra acompanha o comprimento", () => {
    for (const kind of ANIMAL_KINDS) {
      const adult = animalWorldSize(kind);
      const young = animalWorldSize(kind, 0.68);
      expect(young.height).toBeCloseTo(adult.height * 0.68);
      expect(young.length).toBeLessThan(adult.length);
      expect(animalShadowRx(kind)).toBeCloseTo(adult.length * 0.46);
      expect(animalShadowRx(kind, 0.68)).toBeLessThan(animalShadowRx(kind));
    }
  });
});
