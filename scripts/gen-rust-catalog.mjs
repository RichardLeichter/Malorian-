// Gera rust/src/catalog.rs e src/game/catalog-ids.ts a partir dos
// catálogos literais de src/game/data.ts e src/game/engine.ts.
//
// Sem executar TypeScript: este script só lê o texto-fonte, localiza a
// declaração `export const NOME ... = [ ... ]` (ou `{ ... }` para
// Records), recorta o literal balanceando colchetes/chaves respeitando
// strings e comentários, e extrai, de cada objeto de PRIMEIRO nível do
// array, os campos literais `id` + `name`/`title`/`label` (também de
// primeiro nível — ids aninhados, ex. npcs de CONTINENTS ou choices de
// EVENTS, nunca entram). A ordem gerada é exatamente a ordem da fonte;
// o índice numérico de cada entrada é a posição dela na tabela.
//
// Uso: node scripts/gen-rust-catalog.mjs [--check]
//   --check: não escreve; sai com código 1 se os arquivos gerados
//            estiverem desatualizados em relação à fonte.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dataSrc = readFileSync(join(root, "src/game/data.ts"), "utf8");
const engineSrc = readFileSync(join(root, "src/game/engine.ts"), "utf8");

// ---------------------------------------------------------------- scanner
// Avança sobre uma string/comentário a partir de i; devolve o índice logo
// depois dela, ou -1 se src[i] não abre string/comentário.
function skipStringOrComment(src, i) {
  const c = src[i];
  if (c === '"' || c === "'" || c === "`") {
    for (let j = i + 1; j < src.length; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === c) return j + 1;
      else if (c !== "`" && src[j] === "\n") throw new Error(`string não terminada perto de ${i}`);
    }
    throw new Error(`string não terminada perto de ${i}`);
  }
  if (c === "/" && src[i + 1] === "/") {
    const nl = src.indexOf("\n", i);
    return nl === -1 ? src.length : nl;
  }
  if (c === "/" && src[i + 1] === "*") {
    const end = src.indexOf("*/", i + 2);
    if (end === -1) throw new Error(`comentário não terminado perto de ${i}`);
    return end + 2;
  }
  return -1;
}

// Recorta o literal que abre em src[start] ('[' ou '{') até o fechamento
// correspondente. Devolve [textoDoLiteral, índiceDepoisDoFechamento].
function balanced(src, start) {
  const open = src[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  for (let i = start; i < src.length; i++) {
    const skipped = skipStringOrComment(src, i);
    if (skipped !== -1) { i = skipped - 1; continue; }
    if (src[i] === open) depth++;
    else if (src[i] === close && --depth === 0) return [src.slice(start, i + 1), i + 1];
  }
  throw new Error(`literal sem fechamento a partir de ${start}`);
}

// Localiza `export const NAME ... =` e devolve o literal [..] ou {..} seguinte.
function constLiteral(src, name, file) {
  const decl = new RegExp(`export const ${name}\\b[^=]*=`).exec(src);
  if (!decl) throw new Error(`${name} não encontrado em ${file}`);
  let i = decl.index + decl[0].length;
  while (i < src.length && src[i] !== "[" && src[i] !== "{") {
    const skipped = skipStringOrComment(src, i);
    i = skipped === -1 ? i + 1 : skipped;
  }
  if (i >= src.length) throw new Error(`literal de ${name} não encontrado em ${file}`);
  return balanced(src, i)[0];
}

// Divide o interior de um literal em segmentos de primeiro nível separados
// por vírgulas de primeiro nível (strings/comentários/aninhados intactos).
// Remove comentários (fora de strings), trocando por espaço.
function stripComments(src) {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "/" && (src[i + 1] === "/" || src[i + 1] === "*")) {
      i = skipStringOrComment(src, i) - 1;
      out += " ";
    } else if (src[i] === '"' || src[i] === "'" || src[i] === "`") {
      const end = skipStringOrComment(src, i);
      out += src.slice(i, end);
      i = end - 1;
    } else out += src[i];
  }
  return out;
}

function topLevelParts(literal) {
  const inner = stripComments(literal.slice(1, -1));
  const parts = [];
  let depth = 0, start = 0;
  for (let i = 0; i < inner.length; i++) {
    const skipped = skipStringOrComment(inner, i);
    if (skipped !== -1) { i = skipped - 1; continue; }
    const c = inner[i];
    if (c === "{" || c === "[" || c === "(") depth++;
    else if (c === "}" || c === "]" || c === ")") depth--;
    else if (c === "," && depth === 0) { parts.push(inner.slice(start, i)); start = i + 1; }
  }
  parts.push(inner.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

const STRING_RE = /^"((?:\\.|[^"\\])*)"|^'((?:\\.|[^'\\])*)'/;
function parseStringLiteral(text) {
  const m = STRING_RE.exec(text.trim());
  if (!m) return null;
  const raw = m[1] ?? m[2];
  // Desfaz os escapes que aparecem nos catálogos (\" \\ \n \uXXXX ...).
  return raw.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, esc) =>
    esc.startsWith("u") ? String.fromCharCode(parseInt(esc.slice(1), 16))
      : { n: "\n", t: "\t", r: "\r" }[esc] ?? esc);
}

// Campos `chave: "literal"` de primeiro nível de um objeto literal.
function topLevelStringFields(objectLiteral) {
  const fields = {};
  for (const part of topLevelParts(objectLiteral)) {
    const m = /^([A-Za-z_$][\w$]*|"[^"]+")\s*:\s*([\s\S]*)$/.exec(part);
    if (!m) continue;
    const key = m[1].startsWith('"') ? parseStringLiteral(m[1]) : m[1];
    const value = parseStringLiteral(m[2]);
    if (value !== null && !(key in fields)) fields[key] = value;
  }
  return fields;
}

// [{id, name}] de um array de objetos: id + primeiro de name/title/label.
function arrayCatalog(src, name, file) {
  return topLevelParts(constLiteral(src, name, file)).map((part, i) => {
    if (!part.startsWith("{")) throw new Error(`${name}[${i}] não é objeto literal: ${part.slice(0, 60)}`);
    const f = topLevelStringFields(part);
    if (!f.id) throw new Error(`${name}[${i}] sem id literal de primeiro nível`);
    return { id: f.id, name: f.name ?? f.title ?? f.label ?? f.id };
  });
}

// [{id, name}] de um Record: chave -> "rótulo" ou chave -> { name: "...", ... }.
function recordCatalog(src, name, file) {
  return topLevelParts(constLiteral(src, name, file)).map((part, i) => {
    const m = /^([A-Za-z_$][\w$]*|"[^"]+")\s*:\s*([\s\S]*)$/.exec(part);
    if (!m) throw new Error(`${name}: entrada ${i} ilegível: ${part.slice(0, 60)}`);
    const id = m[1].startsWith('"') ? parseStringLiteral(m[1]) : m[1];
    const value = m[2].trim();
    const label = value.startsWith("{")
      ? topLevelStringFields(value).name
      : parseStringLiteral(value);
    return { id, name: label ?? id };
  });
}

// Nomes da forja: FORGE_ITEMS só tem id; o nome sai de forgeRecipe
// (`case "x": return { name: "..." }`, primeiro retorno = tier 1) e, para
// as ferramentas do ramo default, de TOOL_LABELS.
function forgeCatalog() {
  const items = arrayCatalog(engineSrc, "FORGE_ITEMS", "engine.ts");
  const toolNames = Object.fromEntries(
    recordCatalog(engineSrc, "TOOL_LABELS", "engine.ts").map((e) => [e.id, e.name]));
  const caseNames = {};
  const re = /case "([^"]+)":\s*(?:if \(tier <= 1\) )?return \{ name: "((?:\\.|[^"\\])*)"/g;
  for (let m; (m = re.exec(engineSrc)); ) {
    if (!(m[1] in caseNames)) caseNames[m[1]] = parseStringLiteral(`"${m[2]}"`);
  }
  return items.map(({ id }) => ({ id, name: caseNames[id] ?? toolNames[id] ?? id }));
}

// ------------------------------------------------------------- catálogos
// Ordem = ordem da tarefa; dentro de cada tabela, ordem da fonte.
// rust: constante Rust; fn: prefixo das funções de busca; ts: prefixo TS.
const CATALOGS = [
  { key: "buildings", rust: "BUILDINGS", fn: "building", ts: "BUILDING", type: "BuildingCatalogId", entries: () => arrayCatalog(dataSrc, "BUILDINGS", "data.ts"), source: "BUILDINGS (data.ts)" },
  { key: "crops", rust: "CROPS", fn: "crop", ts: "CROP", type: "CropCatalogId", entries: () => arrayCatalog(dataSrc, "CROPS", "data.ts"), source: "CROPS (data.ts)" },
  { key: "laws", rust: "LAWS", fn: "law", ts: "LAW", type: "LawCatalogId", entries: () => arrayCatalog(dataSrc, "LAWS", "data.ts"), source: "LAWS (data.ts)" },
  { key: "techs", rust: "TECHS", fn: "tech", ts: "TECH", type: "TechCatalogId", entries: () => arrayCatalog(dataSrc, "TECHS", "data.ts"), source: "TECHS (data.ts)" },
  { key: "neighbors", rust: "NEIGHBORS", fn: "neighbor", ts: "NEIGHBOR", type: "NeighborCatalogId", entries: () => arrayCatalog(dataSrc, "NEIGHBORS", "data.ts"), source: "NEIGHBORS (data.ts)" },
  { key: "regions", rust: "REGIONS", fn: "region", ts: "REGION", type: "RegionCatalogId", entries: () => arrayCatalog(dataSrc, "REGIONS", "data.ts"), source: "REGIONS (data.ts)" },
  { key: "resources", rust: "RESOURCES", fn: "resource", ts: "RESOURCE", type: "ResourceCatalogId", entries: () => arrayCatalog(dataSrc, "RESOURCES", "data.ts"), source: "RESOURCES (data.ts) — mercadorias do armazém" },
  { key: "animals", rust: "ANIMALS", fn: "animal", ts: "ANIMAL", type: "AnimalCatalogId", entries: () => arrayCatalog(dataSrc, "ANIMALS", "data.ts"), source: "ANIMALS (data.ts)" },
  { key: "ores", rust: "ORES", fn: "ore", ts: "ORE", type: "OreCatalogId", entries: () => arrayCatalog(dataSrc, "ORE_DEFS", "data.ts"), source: "ORE_DEFS (data.ts)" },
  { key: "biomes", rust: "BIOMES", fn: "biome", ts: "BIOME", type: "BiomeCatalogId", entries: () => arrayCatalog(dataSrc, "BIOMES", "data.ts"), source: "BIOMES (data.ts)" },
  { key: "terrains", rust: "TERRAINS", fn: "terrain", ts: "TERRAIN", type: "TerrainCatalogId", entries: () => recordCatalog(dataSrc, "TERRAIN_LABELS", "data.ts"), source: "TERRAIN_LABELS (data.ts)" },
  { key: "continents", rust: "CONTINENTS", fn: "continent", ts: "CONTINENT", type: "ContinentCatalogId", entries: () => arrayCatalog(dataSrc, "CONTINENTS", "data.ts"), source: "CONTINENTS (data.ts)" },
  { key: "events", rust: "EVENTS", fn: "event", ts: "EVENT", type: "EventCatalogId", entries: () => arrayCatalog(dataSrc, "EVENTS", "data.ts"), source: "EVENTS (data.ts), nome = title" },
  { key: "objectives", rust: "OBJECTIVES", fn: "objective", ts: "OBJECTIVE", type: "ObjectiveCatalogId", entries: () => arrayCatalog(dataSrc, "OBJECTIVES", "data.ts"), source: "OBJECTIVES (data.ts), nome = title" },
  { key: "jobs", rust: "JOBS", fn: "job", ts: "JOB", type: "JobCatalogId", entries: () => recordCatalog(engineSrc, "JOB_LABELS", "engine.ts"), source: "JOB_LABELS (engine.ts)" },
  { key: "tools", rust: "TOOLS", fn: "tool", ts: "TOOL", type: "ToolCatalogId", entries: () => recordCatalog(engineSrc, "TOOL_LABELS", "engine.ts"), source: "TOOL_LABELS (engine.ts)" },
  { key: "forgeItems", rust: "FORGE_ITEMS", fn: "forge_item", ts: "FORGE_ITEM", type: "ForgeItemCatalogId", entries: forgeCatalog, source: "FORGE_ITEMS + forgeRecipe/TOOL_LABELS (engine.ts)" },
  { key: "worldSizes", rust: "WORLD_SIZES", fn: "world_size", ts: "WORLD_SIZE", type: "WorldSizeCatalogId", entries: () => [...arrayCatalog(dataSrc, "WORLD_SIZES", "data.ts"), ...arrayCatalog(dataSrc, "LEGACY_WORLD_SIZES", "data.ts")], source: "WORLD_SIZES + LEGACY_WORLD_SIZES (data.ts) = ALL_WORLD_SIZES, nome = label" },
  { key: "threats", rust: "THREATS", fn: "threat", ts: "THREAT", type: "ThreatCatalogId", entries: () => arrayCatalog(dataSrc, "THREATS", "data.ts"), source: "THREATS (data.ts)" },
  { key: "pois", rust: "POIS", fn: "poi", ts: "POI", type: "PoiCatalogId", entries: () => recordCatalog(dataSrc, "POI_LABELS", "data.ts"), source: "POI_LABELS (data.ts) — kinds de POI" },
];

for (const cat of CATALOGS) {
  cat.list = cat.entries();
  if (cat.list.length === 0) throw new Error(`catálogo ${cat.key} vazio`);
  const seen = new Set();
  for (const e of cat.list) {
    if (seen.has(e.id)) throw new Error(`id duplicado em ${cat.key}: ${e.id}`);
    seen.add(e.id);
  }
}

// Strings conhecidas globais: todos os ids, na ordem dos catálogos acima
// e da fonte dentro de cada um, sem repetição (primeira ocorrência vence).
// É o índice desta lista que o codec binário de state.rs grava na tag de
// string de catálogo — mudar a ordem quebra saves binários antigos.
const known = [];
const knownSet = new Set();
for (const cat of CATALOGS) for (const e of cat.list) {
  if (!knownSet.has(e.id)) { knownSet.add(e.id); known.push(e.id); }
}

const rustStr = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t")}"`;
const tsStr = (s) => JSON.stringify(s);

// ------------------------------------------------------------------ Rust
function genRust() {
  const out = [];
  out.push(`//! Catálogos do Maloria gerados de \`src/game/data.ts\` e
//! \`src/game/engine.ts\` por \`scripts/gen-rust-catalog.mjs\`.
//! NÃO EDITAR À MÃO — rode o gerador depois de mexer nos catálogos TS.
//!
//! Cada tabela preserva a ordem da fonte; o ID numérico estável de uma
//! entrada é o índice dela na tabela. \`KNOWN_CATALOG_STRINGS\` achata os
//! ids de todos os catálogos (ordem abaixo, sem repetição) e é o índice
//! gravado pela tag de string de catálogo do codec em \`state.rs\`:
//! reordenar tabelas ou esta lista quebra saves binários já gravados.

/// Uma entrada de catálogo: id estável da fonte + nome de exibição.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CatalogEntry {
    pub id: &'static str,
    pub name: &'static str,
}

/// Índice numérico de \`id\` numa tabela, ou \`None\` se não existe nela.
pub fn catalog_index(table: &[CatalogEntry], id: &str) -> Option<u32> {
    table.iter().position(|e| e.id == id).map(|i| i as u32)
}

/// Entrada pelo índice numérico, ou \`None\` fora da tabela.
pub fn catalog_entry<'a>(table: &'a [CatalogEntry], index: u32) -> Option<&'a CatalogEntry> {
    table.get(index as usize)
}
`);
  for (const cat of CATALOGS) {
    out.push(`/// ${cat.source}.`);
    out.push(`pub const ${cat.rust}: &[CatalogEntry] = &[`);
    for (const e of cat.list) out.push(`    CatalogEntry { id: ${rustStr(e.id)}, name: ${rustStr(e.name)} },`);
    out.push(`];`);
    out.push(`pub const ${cat.rust}_COUNT: usize = ${cat.list.length};`);
    out.push(`pub fn ${cat.fn}_index(id: &str) -> Option<u32> { catalog_index(${cat.rust}, id) }`);
    out.push(`pub fn ${cat.fn}_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(${cat.rust}, index) }`);
    out.push(``);
  }
  out.push(`/// Todos os ids de catálogo conhecidos, sem repetição, na ordem das
/// tabelas acima. Índice global usado pela tag de catálogo de state.rs.`);
  out.push(`pub const KNOWN_CATALOG_STRINGS: &[&str] = &[`);
  for (let i = 0; i < known.length; i += 6) {
    out.push(`    ${known.slice(i, i + 6).map(rustStr).join(", ")},`);
  }
  out.push(`];`);
  out.push(`pub const KNOWN_CATALOG_STRINGS_COUNT: usize = ${known.length};`);
  out.push(`
/// Índice global de uma string de catálogo conhecida, se houver.
pub fn known_catalog_index(id: &str) -> Option<u32> {
    KNOWN_CATALOG_STRINGS.iter().position(|s| *s == id).map(|i| i as u32)
}

/// String de catálogo pelo índice global, ou \`None\` fora da tabela.
pub fn known_catalog_str(index: u32) -> Option<&'static str> {
    KNOWN_CATALOG_STRINGS.get(index as usize).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tabelas_sem_id_duplicado_e_contagens_batem() {
        let tables: &[&[CatalogEntry]] = &[${CATALOGS.map((c) => c.rust).join(", ")}];
        for table in tables {
            assert!(!table.is_empty());
            for (i, e) in table.iter().enumerate() {
                assert_eq!(catalog_index(table, e.id), Some(i as u32));
                assert_eq!(catalog_entry(table, i as u32), Some(e));
                assert!(!e.name.is_empty());
            }
            assert_eq!(catalog_entry(table, table.len() as u32), None);
        }
        assert_eq!(KNOWN_CATALOG_STRINGS.len(), KNOWN_CATALOG_STRINGS_COUNT);
        for (i, s) in KNOWN_CATALOG_STRINGS.iter().enumerate() {
            assert_eq!(known_catalog_index(s), Some(i as u32));
            assert_eq!(known_catalog_str(i as u32), Some(*s));
        }
        assert_eq!(known_catalog_index("id-que-nao-existe-no-catalogo"), None);
    }

    #[test]
    fn primeiros_ids_na_ordem_da_fonte() {
        assert_eq!(BUILDINGS[0].id, ${rustStr(CATALOGS[0].list[0].id)});
        assert_eq!(CROPS[0].id, ${rustStr(CATALOGS[1].list[0].id)});
        assert_eq!(WORLD_SIZES[0].id, ${rustStr(CATALOGS.find((c) => c.key === "worldSizes").list[0].id)});
        assert_eq!(known_catalog_str(0), Some(${rustStr(known[0])}));
    }
}
`);
  return out.join("\n");
}

// -------------------------------------------------------------------- TS
function genTs() {
  const out = [];
  out.push(`// Catálogos do Maloria gerados de ./data.ts e ./engine.ts por
// scripts/gen-rust-catalog.mjs. NÃO EDITAR À MÃO — rode o gerador depois
// de mexer nos catálogos. Espelho exato de rust/src/catalog.rs: mesma
// ordem da fonte, ID numérico estável = índice na tabela.
// KNOWN_CATALOG_STRINGS achata os ids de todos os catálogos (ordem das
// tabelas abaixo, sem repetição); é o índice gravado pela tag de string
// de catálogo do codec binário em rust/src/state.rs.

export interface CatalogEntry {
  readonly index: number;
  readonly id: string;
  readonly name: string;
}
`);
  for (const cat of CATALOGS) {
    out.push(`// ${cat.source}.`);
    out.push(`export const ${cat.ts}_IDS = [${cat.list.map((e) => tsStr(e.id)).join(", ")}] as const;`);
    out.push(`export type ${cat.type} = (typeof ${cat.ts}_IDS)[number];`);
    out.push(`export const ${cat.rust}_CATALOG: readonly CatalogEntry[] = [`);
    cat.list.forEach((e, i) => out.push(`  { index: ${i}, id: ${tsStr(e.id)}, name: ${tsStr(e.name)} },`));
    out.push(`];`);
    out.push(`export const ${cat.ts}_INDEX: Readonly<Record<string, number>> = Object.fromEntries(${cat.ts}_IDS.map((id, i) => [id, i]));`);
    out.push(`export const ${cat.rust}_COUNT = ${cat.list.length};`);
    out.push(``);
  }
  out.push(`/** Todas as tabelas, na ordem em que alimentam KNOWN_CATALOG_STRINGS. */`);
  out.push(`export const CATALOGS: Readonly<Record<string, readonly CatalogEntry[]>> = {`);
  for (const cat of CATALOGS) out.push(`  ${cat.key}: ${cat.rust}_CATALOG,`);
  out.push(`};`);
  out.push(``);
  out.push(`/** Ids de catálogo conhecidos, sem repetição (índice global do codec). */`);
  out.push(`export const KNOWN_CATALOG_STRINGS = [`);
  for (let i = 0; i < known.length; i += 6) {
    out.push(`  ${known.slice(i, i + 6).map(tsStr).join(", ")},`);
  }
  out.push(`] as const;`);
  out.push(`export const KNOWN_CATALOG_INDEX: Readonly<Record<string, number>> =`);
  out.push(`  Object.fromEntries(KNOWN_CATALOG_STRINGS.map((id, i) => [id, i]));`);
  out.push(`export const KNOWN_CATALOG_STRINGS_COUNT = ${known.length};`);
  out.push(``);
  return out.join("\n");
}

const outputs = [
  ["rust/src/catalog.rs", genRust()],
  ["src/game/catalog-ids.ts", genTs()],
];

if (process.argv.includes("--check")) {
  let stale = false;
  for (const [rel, content] of outputs) {
    let current = null;
    try { current = readFileSync(join(root, rel), "utf8"); } catch { /* ausente */ }
    if (current !== content) { console.error(`desatualizado: ${rel} (rode node scripts/gen-rust-catalog.mjs)`); stale = true; }
  }
  process.exit(stale ? 1 : 0);
}

for (const [rel, content] of outputs) writeFileSync(join(root, rel), content);
console.log(CATALOGS.map((c) => `${c.key}=${c.list.length}`).join(" "));
console.log(`knownCatalogStrings=${known.length}`);
console.log(`gerados: ${outputs.map(([rel]) => rel).join(", ")}`);
