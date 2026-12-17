// Catálogos do Maloria gerados de ./data.ts e ./engine.ts por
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

// BUILDINGS (data.ts).
export const BUILDING_IDS = ["casa", "poco", "barril-chuva", "cisterna-chuva", "patio", "lenhadora", "pedreira", "serraria", "taverna", "celeiro", "armazem", "mercado", "quartel", "templo", "oficina", "canais", "aqueduto", "muralha", "estufa", "hospital", "moinho", "biblioteca", "porto", "curral", "queijaria", "torre", "forja", "ferraria", "padaria", "cervejaria", "tecelagem", "farol", "espantalho", "composteira", "colmeia", "caixa-entregas", "fazenda-galpao", "joalheria", "estabulo", "fundicao", "centro-treinamento", "praca-fonte", "escola", "posto-fronteira", "casa-moeda", "portao-muralha"] as const;
export type BuildingCatalogId = (typeof BUILDING_IDS)[number];
export const BUILDINGS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "casa", name: "Casa de família" },
  { index: 1, id: "poco", name: "Poço" },
  { index: 2, id: "barril-chuva", name: "Barris de chuva" },
  { index: 3, id: "cisterna-chuva", name: "Cisterna de captação" },
  { index: 4, id: "patio", name: "Pátio de armazenamento" },
  { index: 5, id: "lenhadora", name: "Cabana do lenhador" },
  { index: 6, id: "pedreira", name: "Pedreira" },
  { index: 7, id: "serraria", name: "Serraria" },
  { index: 8, id: "taverna", name: "Taverna" },
  { index: 9, id: "celeiro", name: "Celeiro" },
  { index: 10, id: "armazem", name: "Armazém" },
  { index: 11, id: "mercado", name: "Mercado" },
  { index: 12, id: "quartel", name: "Quartel" },
  { index: 13, id: "templo", name: "Templo do Sol" },
  { index: 14, id: "oficina", name: "Oficina" },
  { index: 15, id: "canais", name: "Canais de irrigação" },
  { index: 16, id: "aqueduto", name: "Aqueduto" },
  { index: 17, id: "muralha", name: "Muralha" },
  { index: 18, id: "estufa", name: "Estufas de vidro" },
  { index: 19, id: "hospital", name: "Hospital" },
  { index: 20, id: "moinho", name: "Moinho" },
  { index: 21, id: "biblioteca", name: "Biblioteca" },
  { index: 22, id: "porto", name: "Porto ampliado" },
  { index: 23, id: "curral", name: "Curral e cercados" },
  { index: 24, id: "queijaria", name: "Queijaria e laticínios" },
  { index: 25, id: "torre", name: "Torre de vigia" },
  { index: 26, id: "forja", name: "Forja do ferreiro" },
  { index: 27, id: "ferraria", name: "Ferraria real" },
  { index: 28, id: "padaria", name: "Padarias da praça" },
  { index: 29, id: "cervejaria", name: "Cervejaria" },
  { index: 30, id: "tecelagem", name: "Tecelagem" },
  { index: 31, id: "farol", name: "Farol do porto" },
  { index: 32, id: "espantalho", name: "Espantalho" },
  { index: 33, id: "composteira", name: "Composteira" },
  { index: 34, id: "colmeia", name: "Colmeias" },
  { index: 35, id: "caixa-entregas", name: "Caixa de entregas" },
  { index: 36, id: "fazenda-galpao", name: "Galpão da fazenda" },
  { index: 37, id: "joalheria", name: "Joalheria e lapidação" },
  { index: 38, id: "estabulo", name: "Estábulo da coroa" },
  { index: 39, id: "fundicao", name: "Fundição real" },
  { index: 40, id: "centro-treinamento", name: "Centro de treinamento" },
  { index: 41, id: "praca-fonte", name: "Praça da fonte" },
  { index: 42, id: "escola", name: "Escola do reino" },
  { index: 43, id: "posto-fronteira", name: "Posto de fronteira" },
  { index: 44, id: "casa-moeda", name: "Casa da moeda" },
  { index: 45, id: "portao-muralha", name: "Portão da muralha" },
];
export const BUILDING_INDEX: Readonly<Record<string, number>> = Object.fromEntries(BUILDING_IDS.map((id, i) => [id, i]));
export const BUILDINGS_COUNT = 46;

// CROPS (data.ts).
export const CROP_IDS = ["trigo", "cevada", "milho", "legumes", "vinhedo", "ervas", "pastagem", "arroz", "batata", "mandioca", "sorgo", "algodao", "cana", "cafe", "olival", "girassol", "tamaras"] as const;
export type CropCatalogId = (typeof CROP_IDS)[number];
export const CROPS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "trigo", name: "Trigo" },
  { index: 1, id: "cevada", name: "Cevada" },
  { index: 2, id: "milho", name: "Milho" },
  { index: 3, id: "legumes", name: "Legumes" },
  { index: 4, id: "vinhedo", name: "Vinhedo e pomar" },
  { index: 5, id: "ervas", name: "Ervas medicinais" },
  { index: 6, id: "pastagem", name: "Pastagem" },
  { index: 7, id: "arroz", name: "Arroz" },
  { index: 8, id: "batata", name: "Batata" },
  { index: 9, id: "mandioca", name: "Mandioca" },
  { index: 10, id: "sorgo", name: "Sorgo" },
  { index: 11, id: "algodao", name: "Algodão" },
  { index: 12, id: "cana", name: "Cana-de-açúcar" },
  { index: 13, id: "cafe", name: "Café" },
  { index: 14, id: "olival", name: "Olival" },
  { index: 15, id: "girassol", name: "Girassol" },
  { index: 16, id: "tamaras", name: "Tamareiras" },
];
export const CROP_INDEX: Readonly<Record<string, number>> = Object.fromEntries(CROP_IDS.map((id, i) => [id, i]));
export const CROPS_COUNT = 17;

// LAWS (data.ts).
export const LAW_IDS = ["sopa", "racionamento", "jornada", "infantil", "quarentena", "propaganda", "milicia", "culto", "guardas", "refugiados", "imposto-guerra", "festas", "rebanhos", "feiras", "guardas-floresta", "servico", "imposto-vinho", "terras-comuns"] as const;
export type LawCatalogId = (typeof LAW_IDS)[number];
export const LAWS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "sopa", name: "Sopa dos pobres" },
  { index: 1, id: "racionamento", name: "Racionamento de água" },
  { index: 2, id: "jornada", name: "Jornada longa" },
  { index: 3, id: "infantil", name: "Trabalho infantil" },
  { index: 4, id: "quarentena", name: "Quarentena rigorosa" },
  { index: 5, id: "propaganda", name: "Arautos da coroa" },
  { index: 6, id: "milicia", name: "Milícia cidadã" },
  { index: 7, id: "culto", name: "Culto oficial do Sol" },
  { index: 8, id: "guardas", name: "Guardas da ordem" },
  { index: 9, id: "refugiados", name: "Portões abertos" },
  { index: 10, id: "imposto-guerra", name: "Imposto de guerra" },
  { index: 11, id: "festas", name: "Calendário de festas" },
  { index: 12, id: "rebanhos", name: "Proteção aos rebanhos" },
  { index: 13, id: "feiras", name: "Feiras livres" },
  { index: 14, id: "guardas-floresta", name: "Guardas da floresta" },
  { index: 15, id: "servico", name: "Serviço militar obrigatório" },
  { index: 16, id: "imposto-vinho", name: "Imposto sobre vinho e café" },
  { index: 17, id: "terras-comuns", name: "Terras comuns" },
];
export const LAW_INDEX: Readonly<Record<string, number>> = Object.fromEntries(LAW_IDS.map((id, i) => [id, i]));
export const LAWS_COUNT = 18;

// TECHS (data.ts).
export const TECH_IDS = ["sementes", "rodizio", "canais2", "medicina", "forjas", "arados", "celeiros2", "cartografia", "diplomacia", "muralhas2", "cisterna2", "imprensa", "criacao", "veterinaria", "terracos", "defumacao", "navegacao", "polvora", "moinhos-agua", "vidro"] as const;
export type TechCatalogId = (typeof TECH_IDS)[number];
export const TECHS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "sementes", name: "Sementes resistentes" },
  { index: 1, id: "rodizio", name: "Rodízio de culturas" },
  { index: 2, id: "canais2", name: "Canais revestidos" },
  { index: 3, id: "medicina", name: "Medicina das ervas" },
  { index: 4, id: "forjas", name: "Forjas melhores" },
  { index: 5, id: "arados", name: "Arados de ferro" },
  { index: 6, id: "celeiros2", name: "Celeiros ventilados" },
  { index: 7, id: "cartografia", name: "Cartografia" },
  { index: 8, id: "diplomacia", name: "Corpo diplomático" },
  { index: 9, id: "muralhas2", name: "Engenharia de muralhas" },
  { index: 10, id: "cisterna2", name: "Cisterna profunda" },
  { index: 11, id: "imprensa", name: "Prensa de tipos" },
  { index: 12, id: "criacao", name: "Criação seletiva" },
  { index: 13, id: "veterinaria", name: "Medicina veterinária" },
  { index: 14, id: "terracos", name: "Terraceamento" },
  { index: 15, id: "defumacao", name: "Defumação e salga" },
  { index: 16, id: "navegacao", name: "Navegação de cabotagem" },
  { index: 17, id: "polvora", name: "Pólvora e canhões" },
  { index: 18, id: "moinhos-agua", name: "Moinhos de água" },
  { index: 19, id: "vidro", name: "Vidro soprado" },
];
export const TECH_INDEX: Readonly<Record<string, number>> = Object.fromEntries(TECH_IDS.map((id, i) => [id, i]));
export const TECHS_COUNT = 20;

// NEIGHBORS (data.ts).
export const NEIGHBOR_IDS = ["vesskar", "salmira", "orun", "khar", "lumea", "zhar", "piratas", "cinzas", "longinqua"] as const;
export type NeighborCatalogId = (typeof NEIGHBOR_IDS)[number];
export const NEIGHBORS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "vesskar", name: "Reino de Vesskar" },
  { index: 1, id: "salmira", name: "Porto Livre de Salmira" },
  { index: 2, id: "orun", name: "Teocracia de Orun" },
  { index: 3, id: "khar", name: "Clãs da Montanha Khar" },
  { index: 4, id: "lumea", name: "Reino de Lumea" },
  { index: 5, id: "zhar", name: "Império de Zhar" },
  { index: 6, id: "piratas", name: "Piratas da Costa Negra" },
  { index: 7, id: "cinzas", name: "Horda das Cinzas" },
  { index: 8, id: "longinqua", name: "Reino da Ilha Longínqua" },
];
export const NEIGHBOR_INDEX: Readonly<Record<string, number>> = Object.fromEntries(NEIGHBOR_IDS.map((id, i) => [id, i]));
export const NEIGHBORS_COUNT = 9;

// REGIONS (data.ts).
export const REGION_IDS = ["floresta", "lago", "pantano", "montanha", "planicie", "oasis", "costa", "ilha"] as const;
export type RegionCatalogId = (typeof REGION_IDS)[number];
export const REGIONS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "floresta", name: "Floresta do Norte" },
  { index: 1, id: "lago", name: "Lago Espelho" },
  { index: 2, id: "pantano", name: "Pântano de Névoa" },
  { index: 3, id: "montanha", name: "Montanhas Khar" },
  { index: 4, id: "planicie", name: "Planície Dourada" },
  { index: 5, id: "oasis", name: "Oásis do Sal" },
  { index: 6, id: "costa", name: "Costa das Marés" },
  { index: 7, id: "ilha", name: "Ilha Longínqua" },
];
export const REGION_INDEX: Readonly<Record<string, number>> = Object.fromEntries(REGION_IDS.map((id, i) => [id, i]));
export const REGIONS_COUNT = 8;

// RESOURCES (data.ts) — mercadorias do armazém.
export const RESOURCE_IDS = ["sal", "vinho", "azeite", "tecido", "couro", "la", "queijo", "mel", "especiarias", "cafe", "acucar", "vidro", "bronze", "carvao", "gemas", "peles", "seda", "perfumes", "remedios", "ceramica"] as const;
export type ResourceCatalogId = (typeof RESOURCE_IDS)[number];
export const RESOURCES_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "sal", name: "Sal" },
  { index: 1, id: "vinho", name: "Vinho" },
  { index: 2, id: "azeite", name: "Azeite" },
  { index: 3, id: "tecido", name: "Tecido fino" },
  { index: 4, id: "couro", name: "Couro" },
  { index: 5, id: "la", name: "Lã" },
  { index: 6, id: "queijo", name: "Queijo curado" },
  { index: 7, id: "mel", name: "Mel" },
  { index: 8, id: "especiarias", name: "Especiarias" },
  { index: 9, id: "cafe", name: "Café em grão" },
  { index: 10, id: "acucar", name: "Açúcar" },
  { index: 11, id: "vidro", name: "Vidro soprado" },
  { index: 12, id: "bronze", name: "Bronze" },
  { index: 13, id: "carvao", name: "Carvão mineral" },
  { index: 14, id: "gemas", name: "Gemas" },
  { index: 15, id: "peles", name: "Peles" },
  { index: 16, id: "seda", name: "Seda" },
  { index: 17, id: "perfumes", name: "Perfumes" },
  { index: 18, id: "remedios", name: "Remédios de ervas" },
  { index: 19, id: "ceramica", name: "Cerâmica pintada" },
];
export const RESOURCE_INDEX: Readonly<Record<string, number>> = Object.fromEntries(RESOURCE_IDS.map((id, i) => [id, i]));
export const RESOURCES_COUNT = 20;

// ANIMALS (data.ts).
export const ANIMAL_IDS = ["vacas", "ovelhas", "cabras", "porcos", "galinhas", "cavalos"] as const;
export type AnimalCatalogId = (typeof ANIMAL_IDS)[number];
export const ANIMALS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "vacas", name: "Vacas e bois" },
  { index: 1, id: "ovelhas", name: "Ovelhas" },
  { index: 2, id: "cabras", name: "Cabras" },
  { index: 3, id: "porcos", name: "Porcos" },
  { index: 4, id: "galinhas", name: "Galinhas" },
  { index: 5, id: "cavalos", name: "Cavalos" },
];
export const ANIMAL_INDEX: Readonly<Record<string, number>> = Object.fromEntries(ANIMAL_IDS.map((id, i) => [id, i]));
export const ANIMALS_COUNT = 6;

// ORE_DEFS (data.ts).
export const ORE_IDS = ["carvao", "cobre", "estanho", "ferro", "chumbo", "zinco", "niquel", "prata", "ouro", "platina", "ametista", "topazio", "rubi", "esmeralda", "diamante"] as const;
export type OreCatalogId = (typeof ORE_IDS)[number];
export const ORES_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "carvao", name: "Carvão mineral" },
  { index: 1, id: "cobre", name: "Cobre" },
  { index: 2, id: "estanho", name: "Estanho" },
  { index: 3, id: "ferro", name: "Ferro" },
  { index: 4, id: "chumbo", name: "Chumbo" },
  { index: 5, id: "zinco", name: "Zinco" },
  { index: 6, id: "niquel", name: "Níquel" },
  { index: 7, id: "prata", name: "Prata" },
  { index: 8, id: "ouro", name: "Ouro" },
  { index: 9, id: "platina", name: "Platina" },
  { index: 10, id: "ametista", name: "Ametista" },
  { index: 11, id: "topazio", name: "Topázio" },
  { index: 12, id: "rubi", name: "Rubi" },
  { index: 13, id: "esmeralda", name: "Esmeralda" },
  { index: 14, id: "diamante", name: "Diamante" },
];
export const ORE_INDEX: Readonly<Record<string, number>> = Object.fromEntries(ORE_IDS.map((id, i) => [id, i]));
export const ORES_COUNT = 15;

// BIOMES (data.ts).
export const BIOME_IDS = ["oceano", "praia", "rio", "lago", "delta", "pradaria", "floresta", "floresta-antiga", "taiga", "selva", "savana", "deserto", "pantano", "colinas", "montanha", "picos-gelados", "tundra"] as const;
export type BiomeCatalogId = (typeof BIOME_IDS)[number];
export const BIOMES_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "oceano", name: "Mar do Sul" },
  { index: 1, id: "praia", name: "Praia" },
  { index: 2, id: "rio", name: "Rio" },
  { index: 3, id: "lago", name: "Lago" },
  { index: 4, id: "delta", name: "Delta fértil" },
  { index: 5, id: "pradaria", name: "Pradaria" },
  { index: 6, id: "floresta", name: "Floresta" },
  { index: 7, id: "floresta-antiga", name: "Floresta antiga" },
  { index: 8, id: "taiga", name: "Taiga" },
  { index: 9, id: "selva", name: "Selva úmida" },
  { index: 10, id: "savana", name: "Savana dourada" },
  { index: 11, id: "deserto", name: "Deserto de Sal" },
  { index: 12, id: "pantano", name: "Pântano de Névoa" },
  { index: 13, id: "colinas", name: "Colinas" },
  { index: 14, id: "montanha", name: "Montanha" },
  { index: 15, id: "picos-gelados", name: "Picos gelados" },
  { index: 16, id: "tundra", name: "Tundra" },
];
export const BIOME_INDEX: Readonly<Record<string, number>> = Object.fromEntries(BIOME_IDS.map((id, i) => [id, i]));
export const BIOMES_COUNT = 17;

// TERRAIN_LABELS (data.ts).
export const TERRAIN_IDS = ["delta", "planicie", "colina", "pantano", "deserto", "costa", "montanha", "floresta"] as const;
export type TerrainCatalogId = (typeof TERRAIN_IDS)[number];
export const TERRAINS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "delta", name: "Delta fértil" },
  { index: 1, id: "planicie", name: "Planície" },
  { index: 2, id: "colina", name: "Colinas" },
  { index: 3, id: "pantano", name: "Pântano" },
  { index: 4, id: "deserto", name: "Deserto" },
  { index: 5, id: "costa", name: "Costa" },
  { index: 6, id: "montanha", name: "Encosta de montanha" },
  { index: 7, id: "floresta", name: "Beira de floresta" },
];
export const TERRAIN_INDEX: Readonly<Record<string, number>> = Object.fromEntries(TERRAIN_IDS.map((id, i) => [id, i]));
export const TERRAINS_COUNT = 8;

// CONTINENTS (data.ts).
export const CONTINENT_IDS = ["aurelia", "zharum", "ilhas", "verdania", "bronzia"] as const;
export type ContinentCatalogId = (typeof CONTINENT_IDS)[number];
export const CONTINENTS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "aurelia", name: "Aurelia do Norte" },
  { index: 1, id: "zharum", name: "Desertos de Zharum" },
  { index: 2, id: "ilhas", name: "Arquipélago das Marés" },
  { index: 3, id: "verdania", name: "Terras Verdes de Verdânia" },
  { index: 4, id: "bronzia", name: "Império do Bronze" },
];
export const CONTINENT_INDEX: Readonly<Record<string, number>> = Object.fromEntries(CONTINENT_IDS.map((id, i) => [id, i]));
export const CONTINENTS_COUNT = 5;

// EVENTS (data.ts), nome = title.
export const EVENT_IDS = ["refugiados", "governador", "praga", "mercador", "espiao", "casamento", "seca", "chuva", "credores", "nobre", "ruina", "crianca", "incendio", "colheita-boa", "gafanhotos", "ferreiro", "rio", "poeta", "desertores", "caravana", "eclipse", "herdeiro", "greve", "tesouro", "lobo", "vinho", "seca-longa", "revolta", "estrangeiro", "geada", "porto-oferta", "criancas-rio", "sino", "cavaleiro", "mercado-negro", "sonho", "lobos-curral", "doenca-gado", "cavalos-selvagens", "feira-gado", "piratas-aviso", "aldeia-pede", "cafe-preco", "rio-peixes", "culto-eclipse", "estrada-real", "queijo-premio", "seca-poco-aldeia"] as const;
export type EventCatalogId = (typeof EVENT_IDS)[number];
export const EVENTS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "refugiados", name: "Refugiados no portão" },
  { index: 1, id: "governador", name: "O governador do delta" },
  { index: 2, id: "praga", name: "Febre nos bairros baixos" },
  { index: 3, id: "mercador", name: "O mercador duvidoso" },
  { index: 4, id: "espiao", name: "Um espião capturado" },
  { index: 5, id: "casamento", name: "Proposta de casamento" },
  { index: 6, id: "seca", name: "O poço antigo secou" },
  { index: 7, id: "chuva", name: "Chuva fora de época" },
  { index: 8, id: "credores", name: "Os credores batem à porta" },
  { index: 9, id: "nobre", name: "O nobre ofendido" },
  { index: 10, id: "ruina", name: "Ruínas no deserto" },
  { index: 11, id: "crianca", name: "A criança que sonha com chuva" },
  { index: 12, id: "incendio", name: "Incêndio no celeiro" },
  { index: 13, id: "colheita-boa", name: "Sinais de colheita farta" },
  { index: 14, id: "gafanhotos", name: "Nuvem de gafanhotos" },
  { index: 15, id: "ferreiro", name: "O ferreiro genial" },
  { index: 16, id: "rio", name: "O rio mudou de curso" },
  { index: 17, id: "poeta", name: "O poeta da corte" },
  { index: 18, id: "desertores", name: "Soldados desertando" },
  { index: 19, id: "caravana", name: "Caravana perdida" },
  { index: 20, id: "eclipse", name: "O sol piscou" },
  { index: 21, id: "herdeiro", name: "O herdeiro pergunta" },
  { index: 22, id: "greve", name: "Greve dos aguadeiros" },
  { index: 23, id: "tesouro", name: "Tesouro na fundação" },
  { index: 24, id: "lobo", name: "Lobos na pastagem" },
  { index: 25, id: "vinho", name: "Safra de vinho lendária" },
  { index: 26, id: "seca-longa", name: "Avisos de seca longa" },
  { index: 27, id: "revolta", name: "Panelas vazias na praça" },
  { index: 28, id: "estrangeiro", name: "O engenheiro estrangeiro" },
  { index: 29, id: "geada", name: "Geada tardia" },
  { index: 30, id: "porto-oferta", name: "Oferta pelo porto" },
  { index: 31, id: "criancas-rio", name: "Crianças no rio raso" },
  { index: 32, id: "sino", name: "O sino rachado" },
  { index: 33, id: "cavaleiro", name: "Um cavaleiro sem brasão" },
  { index: 34, id: "mercado-negro", name: "Mercado negro de água" },
  { index: 35, id: "sonho", name: "O sonho do rei" },
  { index: 36, id: "lobos-curral", name: "Lobos no curral" },
  { index: 37, id: "doenca-gado", name: "Doença nos rebanhos" },
  { index: 38, id: "cavalos-selvagens", name: "Cavalos selvagens na planície" },
  { index: 39, id: "feira-gado", name: "Feira de gado e grão" },
  { index: 40, id: "piratas-aviso", name: "Velas negras no horizonte" },
  { index: 41, id: "aldeia-pede", name: "Uma aldeia pede proteção" },
  { index: 42, id: "cafe-preco", name: "O café virou febre" },
  { index: 43, id: "rio-peixes", name: "O rio ferve de peixes" },
  { index: 44, id: "culto-eclipse", name: "Pregadores do eclipse" },
  { index: 45, id: "estrada-real", name: "A estrada real" },
  { index: 46, id: "queijo-premio", name: "O queijo premiado" },
  { index: 47, id: "seca-poco-aldeia", name: "O poço da aldeia secou" },
];
export const EVENT_INDEX: Readonly<Record<string, number>> = Object.fromEntries(EVENT_IDS.map((id, i) => [id, i]));
export const EVENTS_COUNT = 48;

// OBJECTIVES (data.ts), nome = title.
export const OBJECTIVE_IDS = ["demarcar", "plantar", "madeira", "casa", "tres-casas", "celeiro", "poco", "estrada", "ponte", "cerca", "estoque-inverno", "colher", "aldeia-etapa", "mercado", "inverno", "vila", "lei", "gado", "aldeia", "cidade", "pesquisa", "ameaca", "culturas", "capital", "rota", "mercadorias", "reino", "especialista", "caravana", "festival", "fronteira", "desastre", "coleta", "pesca", "pedido", "amizade", "colheita-ouro", "cartografo", "ilha", "chuva-guardada", "replantio", "patio", "lenha-inverno", "forja", "ferramentas", "reserva", "primeiro-cobre", "primeira-barra", "bronze", "galpao-fazenda", "descobrir-caverna", "esmeralda", "diamante"] as const;
export type ObjectiveCatalogId = (typeof OBJECTIVE_IDS)[number];
export const OBJECTIVES_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "demarcar", name: "Demarcar o primeiro campo" },
  { index: 1, id: "plantar", name: "Semear a primeira cultura" },
  { index: 2, id: "madeira", name: "Estoque de madeira" },
  { index: 3, id: "casa", name: "Construir as primeiras casas" },
  { index: 4, id: "tres-casas", name: "Um bairro de 3 casas" },
  { index: 5, id: "celeiro", name: "Levantar um celeiro" },
  { index: 6, id: "poco", name: "Cavar um poço" },
  { index: 7, id: "estrada", name: "Abrir a primeira estrada" },
  { index: 8, id: "ponte", name: "Ponte sobre o rio" },
  { index: 9, id: "cerca", name: "Cercar o rebanho" },
  { index: 10, id: "estoque-inverno", name: "Estoque para o inverno" },
  { index: 11, id: "colher", name: "Primeira colheita" },
  { index: 12, id: "aldeia-etapa", name: "Virar Aldeia" },
  { index: 13, id: "mercado", name: "Abrir o mercado" },
  { index: 14, id: "inverno", name: "Sobreviver ao primeiro inverno" },
  { index: 15, id: "vila", name: "Virar Vila" },
  { index: 16, id: "lei", name: "Assinar a primeira lei" },
  { index: 17, id: "gado", name: "Rebanho de 60 cabeças" },
  { index: 18, id: "aldeia", name: "Fundar uma aldeia nas regiões" },
  { index: 19, id: "cidade", name: "Virar Cidade" },
  { index: 20, id: "pesquisa", name: "Começar uma pesquisa" },
  { index: 21, id: "ameaca", name: "Repelir uma ameaça" },
  { index: 22, id: "culturas", name: "Seis culturas diferentes" },
  { index: 23, id: "capital", name: "Virar Capital" },
  { index: 24, id: "rota", name: "Abrir uma rota além-mar" },
  { index: 25, id: "mercadorias", name: "Mercador do reino" },
  { index: 26, id: "reino", name: "Virar Reino" },
  { index: 27, id: "especialista", name: "Contratar um especialista" },
  { index: 28, id: "caravana", name: "Primeira caravana" },
  { index: 29, id: "festival", name: "Celebrar a estação" },
  { index: 30, id: "fronteira", name: "Marcar a fronteira" },
  { index: 31, id: "desastre", name: "Vencer um desastre" },
  { index: 32, id: "coleta", name: "Coletar da natureza" },
  { index: 33, id: "pesca", name: "Pescar no rio" },
  { index: 34, id: "pedido", name: "Cumprir um pedido do povo" },
  { index: 35, id: "amizade", name: "Três corações do povo" },
  { index: 36, id: "colheita-ouro", name: "Colheita de ouro ★★" },
  { index: 37, id: "cartografo", name: "Cartógrafo da coroa" },
  { index: 38, id: "ilha", name: "A última região: Ilha Longínqua" },
  { index: 39, id: "chuva-guardada", name: "Guardar a chuva" },
  { index: 40, id: "replantio", name: "Mata que se repõe" },
  { index: 41, id: "patio", name: "Pátio de abastecimento" },
  { index: 42, id: "lenha-inverno", name: "Lenha empilhada" },
  { index: 43, id: "forja", name: "Acender a forja" },
  { index: 44, id: "ferramentas", name: "Povo equipado" },
  { index: 45, id: "reserva", name: "Reserva sob medida" },
  { index: 46, id: "primeiro-cobre", name: "Primeiro cobre" },
  { index: 47, id: "primeira-barra", name: "Primeira barra" },
  { index: 48, id: "bronze", name: "Bronze da coroa" },
  { index: 49, id: "galpao-fazenda", name: "Galpão da fazenda" },
  { index: 50, id: "descobrir-caverna", name: "Descobrir uma caverna" },
  { index: 51, id: "esmeralda", name: "Esmeralda das alturas" },
  { index: 52, id: "diamante", name: "Diamante da caverna" },
];
export const OBJECTIVE_INDEX: Readonly<Record<string, number>> = Object.fromEntries(OBJECTIVE_IDS.map((id, i) => [id, i]));
export const OBJECTIVES_COUNT = 53;

// JOB_LABELS (engine.ts).
export const JOB_IDS = ["agricultores", "lenhadores", "mineiros", "construtores", "ferreiros", "escribas", "sacerdotes", "comerciantes", "vaqueiros", "pescadores"] as const;
export type JobCatalogId = (typeof JOB_IDS)[number];
export const JOBS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "agricultores", name: "Agricultores" },
  { index: 1, id: "lenhadores", name: "Lenhadores" },
  { index: 2, id: "mineiros", name: "Mineiros" },
  { index: 3, id: "construtores", name: "Construtores" },
  { index: 4, id: "ferreiros", name: "Ferreiros" },
  { index: 5, id: "escribas", name: "Escribas" },
  { index: 6, id: "sacerdotes", name: "Sacerdotes" },
  { index: 7, id: "comerciantes", name: "Comerciantes" },
  { index: 8, id: "vaqueiros", name: "Vaqueiros" },
  { index: 9, id: "pescadores", name: "Pescadores" },
];
export const JOB_INDEX: Readonly<Record<string, number>> = Object.fromEntries(JOB_IDS.map((id, i) => [id, i]));
export const JOBS_COUNT = 10;

// TOOL_LABELS (engine.ts).
export const TOOL_IDS = ["machado", "picareta", "foice", "martelo", "arco", "armadura"] as const;
export type ToolCatalogId = (typeof TOOL_IDS)[number];
export const TOOLS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "machado", name: "Machado" },
  { index: 1, id: "picareta", name: "Picareta" },
  { index: 2, id: "foice", name: "Foice e enxada" },
  { index: 3, id: "martelo", name: "Martelo de obra" },
  { index: 4, id: "arco", name: "Arco e lança" },
  { index: 5, id: "armadura", name: "Armadura" },
];
export const TOOL_INDEX: Readonly<Record<string, number>> = Object.fromEntries(TOOL_IDS.map((id, i) => [id, i]));
export const TOOLS_COUNT = 6;

// FORGE_ITEMS + forgeRecipe/TOOL_LABELS (engine.ts).
export const FORGE_ITEM_IDS = ["barra-ferro", "barra-cobre", "barra-aco", "barra-ouro", "barra-bronze", "barra-prata", "barra-platina", "joia-esmeralda", "joia-diamante", "machado", "picareta", "foice", "martelo", "arco", "armadura", "conserto"] as const;
export type ForgeItemCatalogId = (typeof FORGE_ITEM_IDS)[number];
export const FORGE_ITEMS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "barra-ferro", name: "Barra de ferro" },
  { index: 1, id: "barra-cobre", name: "Barra de cobre" },
  { index: 2, id: "barra-aco", name: "Barra de aço" },
  { index: 3, id: "barra-ouro", name: "Barra de ouro" },
  { index: 4, id: "barra-bronze", name: "Barra de bronze" },
  { index: 5, id: "barra-prata", name: "Barra de prata" },
  { index: 6, id: "barra-platina", name: "Barra de platina" },
  { index: 7, id: "joia-esmeralda", name: "Joia de esmeralda" },
  { index: 8, id: "joia-diamante", name: "Joia de diamante" },
  { index: 9, id: "machado", name: "Machado" },
  { index: 10, id: "picareta", name: "Picareta" },
  { index: 11, id: "foice", name: "Foice e enxada" },
  { index: 12, id: "martelo", name: "Martelo de obra" },
  { index: 13, id: "arco", name: "Arco e lança de madeira" },
  { index: 14, id: "armadura", name: "Armadura de couro" },
  { index: 15, id: "conserto", name: "Conserto geral" },
];
export const FORGE_ITEM_INDEX: Readonly<Record<string, number>> = Object.fromEntries(FORGE_ITEM_IDS.map((id, i) => [id, i]));
export const FORGE_ITEMS_COUNT = 16;

// WORLD_SIZES + LEGACY_WORLD_SIZES (data.ts) = ALL_WORLD_SIZES, nome = label.
export const WORLD_SIZE_IDS = ["pequeno", "medio", "grande", "pequeno-legado", "medio-legado", "grande-legado"] as const;
export type WorldSizeCatalogId = (typeof WORLD_SIZE_IDS)[number];
export const WORLD_SIZES_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "pequeno", name: "Pequeno" },
  { index: 1, id: "medio", name: "Médio" },
  { index: 2, id: "grande", name: "Grande" },
  { index: 3, id: "pequeno-legado", name: "Pequeno" },
  { index: 4, id: "medio-legado", name: "Médio" },
  { index: 5, id: "grande-legado", name: "Grande" },
];
export const WORLD_SIZE_INDEX: Readonly<Record<string, number>> = Object.fromEntries(WORLD_SIZE_IDS.map((id, i) => [id, i]));
export const WORLD_SIZES_COUNT = 6;

// THREATS (data.ts).
export const THREAT_IDS = ["bandidos", "lobos", "piratas", "saqueadores", "culto"] as const;
export type ThreatCatalogId = (typeof THREAT_IDS)[number];
export const THREATS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "bandidos", name: "Bandidos da estrada" },
  { index: 1, id: "lobos", name: "Matilha faminta" },
  { index: 2, id: "piratas", name: "Piratas da Costa Negra" },
  { index: 3, id: "saqueadores", name: "Saqueadores do deserto" },
  { index: 4, id: "culto", name: "Culto do Eclipse" },
];
export const THREAT_INDEX: Readonly<Record<string, number>> = Object.fromEntries(THREAT_IDS.map((id, i) => [id, i]));
export const THREATS_COUNT = 5;

// POI_LABELS (data.ts) — kinds de POI.
export const POI_IDS = ["ruina", "mina", "bosque", "torre", "fonte", "tumulo", "farol", "circulo"] as const;
export type PoiCatalogId = (typeof POI_IDS)[number];
export const POIS_CATALOG: readonly CatalogEntry[] = [
  { index: 0, id: "ruina", name: "Ruínas antigas" },
  { index: 1, id: "mina", name: "Mina abandonada" },
  { index: 2, id: "bosque", name: "Bosque sagrado" },
  { index: 3, id: "torre", name: "Torre de vigia caída" },
  { index: 4, id: "fonte", name: "Fonte cristalina" },
  { index: 5, id: "tumulo", name: "Túmulo de rei antigo" },
  { index: 6, id: "farol", name: "Farol velho" },
  { index: 7, id: "circulo", name: "Círculo de pedras" },
];
export const POI_INDEX: Readonly<Record<string, number>> = Object.fromEntries(POI_IDS.map((id, i) => [id, i]));
export const POIS_COUNT = 8;

/** Todas as tabelas, na ordem em que alimentam KNOWN_CATALOG_STRINGS. */
export const CATALOGS: Readonly<Record<string, readonly CatalogEntry[]>> = {
  buildings: BUILDINGS_CATALOG,
  crops: CROPS_CATALOG,
  laws: LAWS_CATALOG,
  techs: TECHS_CATALOG,
  neighbors: NEIGHBORS_CATALOG,
  regions: REGIONS_CATALOG,
  resources: RESOURCES_CATALOG,
  animals: ANIMALS_CATALOG,
  ores: ORES_CATALOG,
  biomes: BIOMES_CATALOG,
  terrains: TERRAINS_CATALOG,
  continents: CONTINENTS_CATALOG,
  events: EVENTS_CATALOG,
  objectives: OBJECTIVES_CATALOG,
  jobs: JOBS_CATALOG,
  tools: TOOLS_CATALOG,
  forgeItems: FORGE_ITEMS_CATALOG,
  worldSizes: WORLD_SIZES_CATALOG,
  threats: THREATS_CATALOG,
  pois: POIS_CATALOG,
};

/** Ids de catálogo conhecidos, sem repetição (índice global do codec). */
export const KNOWN_CATALOG_STRINGS = [
  "casa", "poco", "barril-chuva", "cisterna-chuva", "patio", "lenhadora",
  "pedreira", "serraria", "taverna", "celeiro", "armazem", "mercado",
  "quartel", "templo", "oficina", "canais", "aqueduto", "muralha",
  "estufa", "hospital", "moinho", "biblioteca", "porto", "curral",
  "queijaria", "torre", "forja", "ferraria", "padaria", "cervejaria",
  "tecelagem", "farol", "espantalho", "composteira", "colmeia", "caixa-entregas",
  "fazenda-galpao", "joalheria", "estabulo", "fundicao", "centro-treinamento", "praca-fonte",
  "escola", "posto-fronteira", "casa-moeda", "portao-muralha", "trigo", "cevada",
  "milho", "legumes", "vinhedo", "ervas", "pastagem", "arroz",
  "batata", "mandioca", "sorgo", "algodao", "cana", "cafe",
  "olival", "girassol", "tamaras", "sopa", "racionamento", "jornada",
  "infantil", "quarentena", "propaganda", "milicia", "culto", "guardas",
  "refugiados", "imposto-guerra", "festas", "rebanhos", "feiras", "guardas-floresta",
  "servico", "imposto-vinho", "terras-comuns", "sementes", "rodizio", "canais2",
  "medicina", "forjas", "arados", "celeiros2", "cartografia", "diplomacia",
  "muralhas2", "cisterna2", "imprensa", "criacao", "veterinaria", "terracos",
  "defumacao", "navegacao", "polvora", "moinhos-agua", "vidro", "vesskar",
  "salmira", "orun", "khar", "lumea", "zhar", "piratas",
  "cinzas", "longinqua", "floresta", "lago", "pantano", "montanha",
  "planicie", "oasis", "costa", "ilha", "sal", "vinho",
  "azeite", "tecido", "couro", "la", "queijo", "mel",
  "especiarias", "acucar", "bronze", "carvao", "gemas", "peles",
  "seda", "perfumes", "remedios", "ceramica", "vacas", "ovelhas",
  "cabras", "porcos", "galinhas", "cavalos", "cobre", "estanho",
  "ferro", "chumbo", "zinco", "niquel", "prata", "ouro",
  "platina", "ametista", "topazio", "rubi", "esmeralda", "diamante",
  "oceano", "praia", "rio", "delta", "pradaria", "floresta-antiga",
  "taiga", "selva", "savana", "deserto", "colinas", "picos-gelados",
  "tundra", "colina", "aurelia", "zharum", "ilhas", "verdania",
  "bronzia", "governador", "praga", "mercador", "espiao", "casamento",
  "seca", "chuva", "credores", "nobre", "ruina", "crianca",
  "incendio", "colheita-boa", "gafanhotos", "ferreiro", "poeta", "desertores",
  "caravana", "eclipse", "herdeiro", "greve", "tesouro", "lobo",
  "seca-longa", "revolta", "estrangeiro", "geada", "porto-oferta", "criancas-rio",
  "sino", "cavaleiro", "mercado-negro", "sonho", "lobos-curral", "doenca-gado",
  "cavalos-selvagens", "feira-gado", "piratas-aviso", "aldeia-pede", "cafe-preco", "rio-peixes",
  "culto-eclipse", "estrada-real", "queijo-premio", "seca-poco-aldeia", "demarcar", "plantar",
  "madeira", "tres-casas", "estrada", "ponte", "cerca", "estoque-inverno",
  "colher", "aldeia-etapa", "inverno", "vila", "lei", "gado",
  "aldeia", "cidade", "pesquisa", "ameaca", "culturas", "capital",
  "rota", "mercadorias", "reino", "especialista", "festival", "fronteira",
  "desastre", "coleta", "pesca", "pedido", "amizade", "colheita-ouro",
  "cartografo", "chuva-guardada", "replantio", "lenha-inverno", "ferramentas", "reserva",
  "primeiro-cobre", "primeira-barra", "galpao-fazenda", "descobrir-caverna", "agricultores", "lenhadores",
  "mineiros", "construtores", "ferreiros", "escribas", "sacerdotes", "comerciantes",
  "vaqueiros", "pescadores", "machado", "picareta", "foice", "martelo",
  "arco", "armadura", "barra-ferro", "barra-cobre", "barra-aco", "barra-ouro",
  "barra-bronze", "barra-prata", "barra-platina", "joia-esmeralda", "joia-diamante", "conserto",
  "pequeno", "medio", "grande", "pequeno-legado", "medio-legado", "grande-legado",
  "bandidos", "lobos", "saqueadores", "mina", "bosque", "fonte",
  "tumulo", "circulo",
] as const;
export const KNOWN_CATALOG_INDEX: Readonly<Record<string, number>> =
  Object.fromEntries(KNOWN_CATALOG_STRINGS.map((id, i) => [id, i]));
export const KNOWN_CATALOG_STRINGS_COUNT = 302;
