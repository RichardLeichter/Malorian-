// Contrato da representação Rust do GameState v20 + catálogos gerados
// (passos 1-2 de RUST-MIGRATION.md), sem depender do WASM: confere
// src/game/catalog-ids.ts contra data.ts/engine.ts (ordem e IDs
// numéricos = índice) e trava o formato binário documentado em
// rust/src/state.rs contra o texto-fonte do codec.
//
// Formato binário (state.rs, versão 1):
//   magic "MLST" (4 bytes) | format_ver u8=1 | flags u8=0 |
//   tabela de strings (uvarint N + N×(uvarint len + UTF-8), só strings
//   comuns, ordem de primeira aparição, sem duplicata) | valor raiz.
//   Tags: 0 null, 1 false, 2 true, 3 f64 LE pelos bits,
//   4 string da tabela (uvarint), 5 string de catálogo (uvarint =
//   índice em KNOWN_CATALOG_STRINGS), 6 array (uvarint len + itens),
//   7 objeto (uvarint len + pares chave/valor na ordem original;
//   chave usa tag 4 ou 5). Uvarint = LEB128 mínimo.
//   encode_json/decode_to_json validam version==20 quando o campo
//   existe no topo; estado sem version (teste) é aceito.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ALL_WORLD_SIZES, ANIMALS, BIOMES, BUILDINGS, CONTINENTS, CROPS, EVENTS,
  LAWS, NEIGHBORS, OBJECTIVES, ORE_DEFS, POI_LABELS, REGIONS, RESOURCES,
  TECHS, TERRAIN_LABELS, THREATS,
} from "../src/game/data";
import { FORGE_ITEMS, JOB_LABELS, TOOL_LABELS, forgeRecipe } from "../src/game/engine";
import {
  ANIMAL_IDS, ANIMALS_CATALOG, BIOME_IDS, BIOMES_CATALOG, BUILDING_IDS,
  BUILDINGS_CATALOG, CATALOGS, CONTINENT_IDS, CONTINENTS_CATALOG, CROP_IDS,
  CROPS_CATALOG, EVENT_IDS, EVENTS_CATALOG, FORGE_ITEM_IDS,
  FORGE_ITEMS_CATALOG, JOB_IDS, JOBS_CATALOG, KNOWN_CATALOG_INDEX,
  KNOWN_CATALOG_STRINGS, KNOWN_CATALOG_STRINGS_COUNT, LAW_IDS, LAWS_CATALOG,
  NEIGHBOR_IDS, NEIGHBORS_CATALOG, OBJECTIVE_IDS, OBJECTIVES_CATALOG,
  ORE_IDS, ORES_CATALOG, POI_IDS, POIS_CATALOG, REGION_IDS, REGIONS_CATALOG,
  RESOURCE_IDS, RESOURCES_CATALOG, TECH_IDS, TECHS_CATALOG, TERRAIN_IDS,
  TERRAINS_CATALOG, THREAT_IDS, THREATS_CATALOG, TOOL_IDS, TOOLS_CATALOG,
  WORLD_SIZE_IDS, WORLD_SIZES_CATALOG,
  type CatalogEntry,
} from "../src/game/catalog-ids";

type Named = { id: string; name: string };
const named = (list: readonly { id: string }[], nameOf: (e: never) => string): Named[] =>
  list.map((e) => ({ id: e.id, name: nameOf(e as never) }));
const byName = (list: readonly { id: string; name: string }[]) =>
  named(list, (e: { name: string }) => e.name);
const record = (rec: Record<string, string | { name: string }>): Named[] =>
  Object.entries(rec).map(([id, v]) => ({ id, name: typeof v === "string" ? v : v.name }));

// Fonte da verdade (data.ts/engine.ts) x tabela gerada, na mesma ordem
// em que os catálogos alimentam KNOWN_CATALOG_STRINGS.
const EXPECTED: [string, Named[], readonly CatalogEntry[], readonly string[]][] = [
  ["buildings", byName(BUILDINGS), BUILDINGS_CATALOG, BUILDING_IDS],
  ["crops", byName(CROPS), CROPS_CATALOG, CROP_IDS],
  ["laws", byName(LAWS), LAWS_CATALOG, LAW_IDS],
  ["techs", byName(TECHS), TECHS_CATALOG, TECH_IDS],
  ["neighbors", byName(NEIGHBORS), NEIGHBORS_CATALOG, NEIGHBOR_IDS],
  ["regions", byName(REGIONS), REGIONS_CATALOG, REGION_IDS],
  ["resources", byName(RESOURCES), RESOURCES_CATALOG, RESOURCE_IDS],
  ["animals", byName(ANIMALS), ANIMALS_CATALOG, ANIMAL_IDS],
  ["ores", byName(ORE_DEFS), ORES_CATALOG, ORE_IDS],
  ["biomes", byName(BIOMES), BIOMES_CATALOG, BIOME_IDS],
  ["terrains", record(TERRAIN_LABELS), TERRAINS_CATALOG, TERRAIN_IDS],
  ["continents", byName(CONTINENTS), CONTINENTS_CATALOG, CONTINENT_IDS],
  ["events", named(EVENTS, (e: { title: string }) => e.title), EVENTS_CATALOG, EVENT_IDS],
  ["objectives", named(OBJECTIVES, (e: { title: string }) => e.title), OBJECTIVES_CATALOG, OBJECTIVE_IDS],
  ["jobs", record(JOB_LABELS), JOBS_CATALOG, JOB_IDS],
  ["tools", record(TOOL_LABELS), TOOLS_CATALOG, TOOL_IDS],
  // Nome da forja: forgeRecipe(tier 1); as ferramentas do ramo default
  // ("Machado de pedra" etc.) usam o nome-base de TOOL_LABELS.
  ["forgeItems",
    FORGE_ITEMS.map(({ id }) => {
      const recipeName = forgeRecipe(id, 1).name;
      const base = id in TOOL_LABELS ? TOOL_LABELS[id as keyof typeof TOOL_LABELS].name : null;
      return { id, name: base && recipeName === `${base} de pedra` ? base : recipeName };
    }),
    FORGE_ITEMS_CATALOG, FORGE_ITEM_IDS],
  ["worldSizes", named(ALL_WORLD_SIZES, (e: { label: string }) => e.label), WORLD_SIZES_CATALOG, WORLD_SIZE_IDS],
  ["threats", byName(THREATS), THREATS_CATALOG, THREAT_IDS],
  ["pois", record(POI_LABELS), POIS_CATALOG, POI_IDS],
];

describe("catálogos gerados (catalog-ids.ts = data.ts/engine.ts)", () => {
  it("ordem, ids, nomes e IDs numéricos batem com a fonte", () => {
    for (const [key, expected, catalog, ids] of EXPECTED) {
      expect(ids, key).toEqual(expected.map((e) => e.id));
      expect(catalog, key).toEqual(
        expected.map((e, index) => ({ index, id: e.id, name: e.name })),
      );
      expect(CATALOGS[key], key).toBe(catalog);
      // Sem id duplicado dentro da tabela (índice precisa ser estável).
      expect(new Set(ids).size, key).toBe(ids.length);
    }
  });

  it("KNOWN_CATALOG_STRINGS achata os ids sem repetição, na ordem das tabelas", () => {
    const flat: string[] = [];
    for (const [, expected] of EXPECTED) {
      for (const { id } of expected) if (!flat.includes(id)) flat.push(id);
    }
    expect([...KNOWN_CATALOG_STRINGS]).toEqual(flat);
    expect(KNOWN_CATALOG_STRINGS_COUNT).toBe(flat.length);
    flat.forEach((id, i) => expect(KNOWN_CATALOG_INDEX[id]).toBe(i));
  });

  it("rust/src/catalog.rs carrega as mesmas tabelas (gerador em dia)", () => {
    const rust = readFileSync(new URL("../rust/src/catalog.rs", import.meta.url), "utf8");
    for (const [, expected] of EXPECTED) {
      for (const { id } of expected) {
        expect(rust, id).toContain(`id: ${JSON.stringify(id)}`);
      }
    }
    expect(rust).toContain(`KNOWN_CATALOG_STRINGS_COUNT: usize = ${KNOWN_CATALOG_STRINGS_COUNT};`);
  });
});

describe("formato binário do estado (rust/src/state.rs)", () => {
  const stateRs = readFileSync(new URL("../rust/src/state.rs", import.meta.url), "utf8");

  it("magic, versão de formato e versão de save são os documentados", () => {
    expect(stateRs).toContain('pub const MAGIC: &[u8; 4] = b"MLST";');
    expect(stateRs).toContain("pub const FORMAT_VERSION: u8 = 1;");
    expect(stateRs).toContain("pub const SAVE_VERSION: f64 = 20.0;");
  });

  it("tags do codec são as documentadas (catálogo tem tag própria)", () => {
    const tags: Record<string, number> = {
      TAG_NULL: 0, TAG_FALSE: 1, TAG_TRUE: 2, TAG_NUM: 3,
      TAG_STR: 4, TAG_CATALOG_STR: 5, TAG_ARR: 6, TAG_OBJ: 7,
    };
    for (const [name, value] of Object.entries(tags)) {
      expect(stateRs, name).toContain(`const ${name}: u8 = ${value};`);
    }
  });

  it("API pública prometida existe para o próximo módulo usar", () => {
    for (const decl of [
      "pub enum Value",
      "pub fn parse_json(bytes: &[u8]) -> Result<Value, String>",
      "pub fn write_json(value: &Value) -> Result<Vec<u8>, String>",
      "pub fn encode_json(bytes: &[u8]) -> Result<Vec<u8>, String>",
      "pub fn decode_to_json(bytes: &[u8]) -> Result<Vec<u8>, String>",
      "pub fn encode_value(value: &Value) -> Result<Vec<u8>, String>",
      "pub fn decode_value(bytes: &[u8]) -> Result<Value, String>",
      "pub fn get(&self, key: &str) -> Option<&Value>",
      "pub fn get_mut(&mut self, key: &str) -> Option<&mut Value>",
      "pub fn set(&mut self, key: &str, value: Value) -> Option<Value>",
      "pub fn remove(&mut self, key: &str) -> Option<Value>",
      "pub fn as_f64(&self) -> Option<f64>",
      "pub fn as_str(&self) -> Option<&str>",
      "pub fn as_arr(&self) -> Option<&[Value]>",
      "pub fn as_obj_mut(&mut self) -> Option<&mut Vec<(String, Value)>>",
    ]) {
      expect(stateRs, decl).toContain(decl);
    }
  });
});
