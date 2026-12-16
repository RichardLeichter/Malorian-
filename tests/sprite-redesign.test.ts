// Sprites/terreno/água na identidade vetorial limpa (mockup de
// mapa + folha de sprites): nitidez de bake, paleta chapada
// saturada, auditoria item a item do catálogo e WORLD_SCALE
// intacta.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILDINGS, ORE_DEFS } from "../src/game/data";
import {
  ANIMAL_SPRITE_AUDIT, BAKE_SCALE, BUILDING_SPRITE_AUDIT,
  NPC_SPRITE_AUDIT, NATURE_SPRITE_AUDIT, ORE_SPRITE_AUDIT, PARCHMENT,
  SEASON_WATERCOLOR, TERRAIN_PAINT, WATER_PAINT, chunkBakeScale,
  hexRgb, hexSaturation, spriteResolutionForZoom,
} from "../src/game/parchment";
import { ANIMAL_KINDS, WORLD_SCALE } from "../src/game/render";

const renderSrc = readFileSync(
  new URL("../src/game/render.ts", import.meta.url), "utf8");

describe("nitidez: bake nunca menor que o pixel final", () => {
  it("chunk LOD1 (zoom padrão celular) >= scale*res ~1.6", () => {
    expect(chunkBakeScale(1, 0)).toBeGreaterThanOrEqual(1.6);
    expect(chunkBakeScale(2, 0)).toBeGreaterThanOrEqual(2.2);
    expect(chunkBakeScale(0, 0)).toBeGreaterThanOrEqual(1);
    // cresce com o zoom e respeita o teto de memória
    expect(chunkBakeScale(2, 3)).toBeGreaterThan(chunkBakeScale(2, 0));
    expect(chunkBakeScale(2, 99)).toBeLessThanOrEqual(BAKE_SCALE.chunkMax);
    expect(320 * chunkBakeScale(2, 3)).toBeLessThanOrEqual(1400);
  });

  it("entidade assa >=3x e acompanha o zoom, com teto por lado", () => {
    // zoom padrão do celular (scale ~1.2): casa/NPC não esticam 2x
    expect(spriteResolutionForZoom(1.2, 200, 200)).toBeGreaterThanOrEqual(4);
    expect(spriteResolutionForZoom(1.2, 44, 44)).toBeGreaterThanOrEqual(4);
    expect(spriteResolutionForZoom(0.6, 44, 44))
      .toBeGreaterThanOrEqual(BAKE_SCALE.entityMin);
    expect(spriteResolutionForZoom(5, 44, 44))
      .toBeGreaterThan(spriteResolutionForZoom(1.2, 44, 44));
    // obra gigante não vira textura gigante
    const ss = spriteResolutionForZoom(5, 560, 340);
    expect(560 * ss).toBeLessThanOrEqual(
      Math.max(BAKE_SCALE.entityMaxPx, 560 * BAKE_SCALE.entityMin));
  });

  it("terreno não estica raster de colunas do Worker", () => {
    // origem das listras verticais eliminada: pintura bilinear própria
    expect(renderSrc).toContain("paintTerrain");
    expect(renderSrc).not.toContain("queueRaster");
    expect(renderSrc).not.toContain("rasterScale");
    // backdrop também pintado (sem worldRaster esticado no mundo)
    expect(renderSrc).not.toContain("worldRaster(WORLD");
  });
});

describe("paleta saturada da referência (sem lavado)", () => {
  it("água turquesa viva, grama saturada, tinta marrom forte", () => {
    expect(hexSaturation(WATER_PAINT.mid)).toBeGreaterThan(0.55);
    expect(hexSaturation(WATER_PAINT.deep)).toBeGreaterThan(0.55);
    expect(hexSaturation(TERRAIN_PAINT.pradaria!)).toBeGreaterThan(0.45);
    expect(hexSaturation(TERRAIN_PAINT.floresta!)).toBeGreaterThan(0.45);
    expect(hexSaturation(PARCHMENT.terracotta)).toBeGreaterThan(0.6);
    expect(hexSaturation(PARCHMENT.turquoise)).toBeGreaterThan(0.6);
    const [ir, ig, ib] = hexRgb(PARCHMENT.ink);
    expect(ir).toBeGreaterThan(ig);
    expect(ig).toBeGreaterThan(ib);
    expect(Math.max(ir, ig, ib)).toBeLessThan(90); // tinta escura
    // estações chapadas vivas, sem neon (contrato parchment-style)
    for (const pal of SEASON_WATERCOLOR) {
      for (const v of Object.values(pal)) {
        if (v.startsWith("#")) expect(hexSaturation(v)).toBeLessThan(0.85);
      }
    }
    expect(hexSaturation(SEASON_WATERCOLOR[0]!.base)).toBeGreaterThan(0.6);
    expect(hexSaturation(TERRAIN_PAINT.pradaria!)).toBeGreaterThan(0.6);
    expect(hexSaturation(WATER_PAINT.mid)).toBeGreaterThan(0.85);
  });

  it("todos os biomas têm cor pintada própria", () => {
    expect(Object.keys(TERRAIN_PAINT).sort()).toEqual([
      "colinas", "delta", "deserto", "floresta", "floresta-antiga",
      "lago", "montanha", "oceano", "pantano", "picos-gelados",
      "pradaria", "praia", "rio", "savana", "selva", "taiga", "tundra",
    ]);
  });
});

describe("auditoria de sprites item a item (folhas)", () => {
  it("44 construções com traços reconhecíveis da folha", () => {
    expect(BUILDINGS.length).toBe(44);
    expect(Object.keys(BUILDING_SPRITE_AUDIT).sort())
      .toEqual(BUILDINGS.map((b) => b.id).sort());
    for (const b of BUILDINGS) {
      const traits = BUILDING_SPRITE_AUDIT[b.id]!;
      expect(traits.length, b.id).toBeGreaterThanOrEqual(3);
    }
    // itens-âncora da referência
    expect(BUILDING_SPRITE_AUDIT.casa).toContain("telha-terracota-individual");
    expect(BUILDING_SPRITE_AUDIT.templo).toContain("pinaculo-azul-ardosia");
    expect(BUILDING_SPRITE_AUDIT.moinho).toContain("roda-agua");
    expect(BUILDING_SPRITE_AUDIT["praca-fonte"]).toContain("jatos-agua");
    expect(BUILDING_SPRITE_AUDIT["portao-muralha"]).toContain("duas-torres");
  });

  it("13 profissões, animais, 15 minérios, natureza/portões", () => {
    expect(Object.keys(NPC_SPRITE_AUDIT).sort()).toEqual([
      "agricultor", "comerciante", "construtor", "crianca", "escriba",
      "ferreiro", "lenhador", "mineiro", "morador", "pescador",
      "sacerdote", "soldado", "vaqueiro",
    ]);
    for (const kind of ANIMAL_KINDS) {
      expect(ANIMAL_SPRITE_AUDIT[kind]?.length, kind)
        .toBeGreaterThanOrEqual(2);
    }
    expect(ANIMAL_SPRITE_AUDIT.pato).toContain("cabeca-verde");
    expect(ANIMAL_SPRITE_AUDIT.lobo).toContain("pelagem-cinzenta");
    expect(ORE_DEFS.length).toBe(15);
    expect(Object.keys(ORE_SPRITE_AUDIT).sort())
      .toEqual(ORE_DEFS.map((o) => o.id).sort());
    for (const item of ["arvore", "pinheiro", "arbusto", "rocha",
      "montanha", "rio", "mar", "caminho", "campo", "ponte", "carroca",
      "cerca", "muralha", "casa-central"]) {
      expect(NATURE_SPRITE_AUDIT[item]?.length, item)
        .toBeGreaterThanOrEqual(3);
    }
    expect(NATURE_SPRITE_AUDIT.muralha).toContain("portao-sul-duas-torres");
    expect(NATURE_SPRITE_AUDIT.cerca)
      .toContain("portao-duplo-entreaberto");
  });

  it("desenhos-âncora existem no render (não é só tabela)", () => {
    for (const token of [
      "paintTerrain", "drawGate", "gateAt(Math.PI / 2, true)",
      "paliçada", "pináculo", "caminho de terra vetorial",
      "DENSIDADE DE CHÃO", "quintal da folha",
      "Montanha vetorial", "correnteza simples da referência",
    ]) {
      expect(renderSrc, token).toContain(token);
    }
  });
});

describe("escala e LOD do zoom padrão", () => {
  it("WORLD_SCALE intacta", () => {
    expect(WORLD_SCALE.humano).toEqual(
      { height: 20, width: 7, crianca: 0.66, velho: 0.94, soldado: 1.05 });
    expect(WORLD_SCALE.animais.vacas.height).toBeLessThan(
      WORLD_SCALE.humano.height);
    expect(WORLD_SCALE.carroca).toEqual({ length: 27, height: 24 });
  });

  it("sombra de entidade não some no LOD1", () => {
    expect(renderSrc).not.toContain("shadowRx: lod === 2");
    expect(renderSrc).toContain("shadowRx: lod >= 1");
  });
});
