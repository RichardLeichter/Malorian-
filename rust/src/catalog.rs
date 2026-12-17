//! Catálogos do Maloria gerados de `src/game/data.ts` e
//! `src/game/engine.ts` por `scripts/gen-rust-catalog.mjs`.
//! NÃO EDITAR À MÃO — rode o gerador depois de mexer nos catálogos TS.
//!
//! Cada tabela preserva a ordem da fonte; o ID numérico estável de uma
//! entrada é o índice dela na tabela. `KNOWN_CATALOG_STRINGS` achata os
//! ids de todos os catálogos (ordem abaixo, sem repetição) e é o índice
//! gravado pela tag de string de catálogo do codec em `state.rs`:
//! reordenar tabelas ou esta lista quebra saves binários já gravados.

/// Uma entrada de catálogo: id estável da fonte + nome de exibição.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CatalogEntry {
    pub id: &'static str,
    pub name: &'static str,
}

/// Índice numérico de `id` numa tabela, ou `None` se não existe nela.
pub fn catalog_index(table: &[CatalogEntry], id: &str) -> Option<u32> {
    table.iter().position(|e| e.id == id).map(|i| i as u32)
}

/// Entrada pelo índice numérico, ou `None` fora da tabela.
pub fn catalog_entry<'a>(table: &'a [CatalogEntry], index: u32) -> Option<&'a CatalogEntry> {
    table.get(index as usize)
}

/// BUILDINGS (data.ts).
pub const BUILDINGS: &[CatalogEntry] = &[
    CatalogEntry { id: "casa", name: "Casa de família" },
    CatalogEntry { id: "poco", name: "Poço" },
    CatalogEntry { id: "barril-chuva", name: "Barris de chuva" },
    CatalogEntry { id: "cisterna-chuva", name: "Cisterna de captação" },
    CatalogEntry { id: "patio", name: "Pátio de armazenamento" },
    CatalogEntry { id: "lenhadora", name: "Cabana do lenhador" },
    CatalogEntry { id: "pedreira", name: "Pedreira" },
    CatalogEntry { id: "serraria", name: "Serraria" },
    CatalogEntry { id: "taverna", name: "Taverna" },
    CatalogEntry { id: "celeiro", name: "Celeiro" },
    CatalogEntry { id: "armazem", name: "Armazém" },
    CatalogEntry { id: "mercado", name: "Mercado" },
    CatalogEntry { id: "quartel", name: "Quartel" },
    CatalogEntry { id: "templo", name: "Templo do Sol" },
    CatalogEntry { id: "oficina", name: "Oficina" },
    CatalogEntry { id: "canais", name: "Canais de irrigação" },
    CatalogEntry { id: "aqueduto", name: "Aqueduto" },
    CatalogEntry { id: "muralha", name: "Muralha" },
    CatalogEntry { id: "estufa", name: "Estufas de vidro" },
    CatalogEntry { id: "hospital", name: "Hospital" },
    CatalogEntry { id: "moinho", name: "Moinho" },
    CatalogEntry { id: "biblioteca", name: "Biblioteca" },
    CatalogEntry { id: "porto", name: "Porto ampliado" },
    CatalogEntry { id: "curral", name: "Curral e cercados" },
    CatalogEntry { id: "queijaria", name: "Queijaria e laticínios" },
    CatalogEntry { id: "torre", name: "Torre de vigia" },
    CatalogEntry { id: "forja", name: "Forja do ferreiro" },
    CatalogEntry { id: "ferraria", name: "Ferraria real" },
    CatalogEntry { id: "padaria", name: "Padarias da praça" },
    CatalogEntry { id: "cervejaria", name: "Cervejaria" },
    CatalogEntry { id: "tecelagem", name: "Tecelagem" },
    CatalogEntry { id: "farol", name: "Farol do porto" },
    CatalogEntry { id: "espantalho", name: "Espantalho" },
    CatalogEntry { id: "composteira", name: "Composteira" },
    CatalogEntry { id: "colmeia", name: "Colmeias" },
    CatalogEntry { id: "caixa-entregas", name: "Caixa de entregas" },
    CatalogEntry { id: "fazenda-galpao", name: "Galpão da fazenda" },
    CatalogEntry { id: "joalheria", name: "Joalheria e lapidação" },
    CatalogEntry { id: "estabulo", name: "Estábulo da coroa" },
    CatalogEntry { id: "fundicao", name: "Fundição real" },
    CatalogEntry { id: "centro-treinamento", name: "Centro de treinamento" },
    CatalogEntry { id: "praca-fonte", name: "Praça da fonte" },
    CatalogEntry { id: "escola", name: "Escola do reino" },
    CatalogEntry { id: "posto-fronteira", name: "Posto de fronteira" },
    CatalogEntry { id: "casa-moeda", name: "Casa da moeda" },
    CatalogEntry { id: "portao-muralha", name: "Portão da muralha" },
];
pub const BUILDINGS_COUNT: usize = 46;
pub fn building_index(id: &str) -> Option<u32> { catalog_index(BUILDINGS, id) }
pub fn building_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(BUILDINGS, index) }

/// CROPS (data.ts).
pub const CROPS: &[CatalogEntry] = &[
    CatalogEntry { id: "trigo", name: "Trigo" },
    CatalogEntry { id: "cevada", name: "Cevada" },
    CatalogEntry { id: "milho", name: "Milho" },
    CatalogEntry { id: "legumes", name: "Legumes" },
    CatalogEntry { id: "vinhedo", name: "Vinhedo e pomar" },
    CatalogEntry { id: "ervas", name: "Ervas medicinais" },
    CatalogEntry { id: "pastagem", name: "Pastagem" },
    CatalogEntry { id: "arroz", name: "Arroz" },
    CatalogEntry { id: "batata", name: "Batata" },
    CatalogEntry { id: "mandioca", name: "Mandioca" },
    CatalogEntry { id: "sorgo", name: "Sorgo" },
    CatalogEntry { id: "algodao", name: "Algodão" },
    CatalogEntry { id: "cana", name: "Cana-de-açúcar" },
    CatalogEntry { id: "cafe", name: "Café" },
    CatalogEntry { id: "olival", name: "Olival" },
    CatalogEntry { id: "girassol", name: "Girassol" },
    CatalogEntry { id: "tamaras", name: "Tamareiras" },
];
pub const CROPS_COUNT: usize = 17;
pub fn crop_index(id: &str) -> Option<u32> { catalog_index(CROPS, id) }
pub fn crop_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(CROPS, index) }

/// LAWS (data.ts).
pub const LAWS: &[CatalogEntry] = &[
    CatalogEntry { id: "sopa", name: "Sopa dos pobres" },
    CatalogEntry { id: "racionamento", name: "Racionamento de água" },
    CatalogEntry { id: "jornada", name: "Jornada longa" },
    CatalogEntry { id: "infantil", name: "Trabalho infantil" },
    CatalogEntry { id: "quarentena", name: "Quarentena rigorosa" },
    CatalogEntry { id: "propaganda", name: "Arautos da coroa" },
    CatalogEntry { id: "milicia", name: "Milícia cidadã" },
    CatalogEntry { id: "culto", name: "Culto oficial do Sol" },
    CatalogEntry { id: "guardas", name: "Guardas da ordem" },
    CatalogEntry { id: "refugiados", name: "Portões abertos" },
    CatalogEntry { id: "imposto-guerra", name: "Imposto de guerra" },
    CatalogEntry { id: "festas", name: "Calendário de festas" },
    CatalogEntry { id: "rebanhos", name: "Proteção aos rebanhos" },
    CatalogEntry { id: "feiras", name: "Feiras livres" },
    CatalogEntry { id: "guardas-floresta", name: "Guardas da floresta" },
    CatalogEntry { id: "servico", name: "Serviço militar obrigatório" },
    CatalogEntry { id: "imposto-vinho", name: "Imposto sobre vinho e café" },
    CatalogEntry { id: "terras-comuns", name: "Terras comuns" },
];
pub const LAWS_COUNT: usize = 18;
pub fn law_index(id: &str) -> Option<u32> { catalog_index(LAWS, id) }
pub fn law_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(LAWS, index) }

/// TECHS (data.ts).
pub const TECHS: &[CatalogEntry] = &[
    CatalogEntry { id: "sementes", name: "Sementes resistentes" },
    CatalogEntry { id: "rodizio", name: "Rodízio de culturas" },
    CatalogEntry { id: "canais2", name: "Canais revestidos" },
    CatalogEntry { id: "medicina", name: "Medicina das ervas" },
    CatalogEntry { id: "forjas", name: "Forjas melhores" },
    CatalogEntry { id: "arados", name: "Arados de ferro" },
    CatalogEntry { id: "celeiros2", name: "Celeiros ventilados" },
    CatalogEntry { id: "cartografia", name: "Cartografia" },
    CatalogEntry { id: "diplomacia", name: "Corpo diplomático" },
    CatalogEntry { id: "muralhas2", name: "Engenharia de muralhas" },
    CatalogEntry { id: "cisterna2", name: "Cisterna profunda" },
    CatalogEntry { id: "imprensa", name: "Prensa de tipos" },
    CatalogEntry { id: "criacao", name: "Criação seletiva" },
    CatalogEntry { id: "veterinaria", name: "Medicina veterinária" },
    CatalogEntry { id: "terracos", name: "Terraceamento" },
    CatalogEntry { id: "defumacao", name: "Defumação e salga" },
    CatalogEntry { id: "navegacao", name: "Navegação de cabotagem" },
    CatalogEntry { id: "polvora", name: "Pólvora e canhões" },
    CatalogEntry { id: "moinhos-agua", name: "Moinhos de água" },
    CatalogEntry { id: "vidro", name: "Vidro soprado" },
];
pub const TECHS_COUNT: usize = 20;
pub fn tech_index(id: &str) -> Option<u32> { catalog_index(TECHS, id) }
pub fn tech_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(TECHS, index) }

/// NEIGHBORS (data.ts).
pub const NEIGHBORS: &[CatalogEntry] = &[
    CatalogEntry { id: "vesskar", name: "Reino de Vesskar" },
    CatalogEntry { id: "salmira", name: "Porto Livre de Salmira" },
    CatalogEntry { id: "orun", name: "Teocracia de Orun" },
    CatalogEntry { id: "khar", name: "Clãs da Montanha Khar" },
    CatalogEntry { id: "lumea", name: "Reino de Lumea" },
    CatalogEntry { id: "zhar", name: "Império de Zhar" },
    CatalogEntry { id: "piratas", name: "Piratas da Costa Negra" },
    CatalogEntry { id: "cinzas", name: "Horda das Cinzas" },
    CatalogEntry { id: "longinqua", name: "Reino da Ilha Longínqua" },
];
pub const NEIGHBORS_COUNT: usize = 9;
pub fn neighbor_index(id: &str) -> Option<u32> { catalog_index(NEIGHBORS, id) }
pub fn neighbor_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(NEIGHBORS, index) }

/// REGIONS (data.ts).
pub const REGIONS: &[CatalogEntry] = &[
    CatalogEntry { id: "floresta", name: "Floresta do Norte" },
    CatalogEntry { id: "lago", name: "Lago Espelho" },
    CatalogEntry { id: "pantano", name: "Pântano de Névoa" },
    CatalogEntry { id: "montanha", name: "Montanhas Khar" },
    CatalogEntry { id: "planicie", name: "Planície Dourada" },
    CatalogEntry { id: "oasis", name: "Oásis do Sal" },
    CatalogEntry { id: "costa", name: "Costa das Marés" },
    CatalogEntry { id: "ilha", name: "Ilha Longínqua" },
];
pub const REGIONS_COUNT: usize = 8;
pub fn region_index(id: &str) -> Option<u32> { catalog_index(REGIONS, id) }
pub fn region_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(REGIONS, index) }

/// RESOURCES (data.ts) — mercadorias do armazém.
pub const RESOURCES: &[CatalogEntry] = &[
    CatalogEntry { id: "sal", name: "Sal" },
    CatalogEntry { id: "vinho", name: "Vinho" },
    CatalogEntry { id: "azeite", name: "Azeite" },
    CatalogEntry { id: "tecido", name: "Tecido fino" },
    CatalogEntry { id: "couro", name: "Couro" },
    CatalogEntry { id: "la", name: "Lã" },
    CatalogEntry { id: "queijo", name: "Queijo curado" },
    CatalogEntry { id: "mel", name: "Mel" },
    CatalogEntry { id: "especiarias", name: "Especiarias" },
    CatalogEntry { id: "cafe", name: "Café em grão" },
    CatalogEntry { id: "acucar", name: "Açúcar" },
    CatalogEntry { id: "vidro", name: "Vidro soprado" },
    CatalogEntry { id: "bronze", name: "Bronze" },
    CatalogEntry { id: "carvao", name: "Carvão mineral" },
    CatalogEntry { id: "gemas", name: "Gemas" },
    CatalogEntry { id: "peles", name: "Peles" },
    CatalogEntry { id: "seda", name: "Seda" },
    CatalogEntry { id: "perfumes", name: "Perfumes" },
    CatalogEntry { id: "remedios", name: "Remédios de ervas" },
    CatalogEntry { id: "ceramica", name: "Cerâmica pintada" },
];
pub const RESOURCES_COUNT: usize = 20;
pub fn resource_index(id: &str) -> Option<u32> { catalog_index(RESOURCES, id) }
pub fn resource_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(RESOURCES, index) }

/// ANIMALS (data.ts).
pub const ANIMALS: &[CatalogEntry] = &[
    CatalogEntry { id: "vacas", name: "Vacas e bois" },
    CatalogEntry { id: "ovelhas", name: "Ovelhas" },
    CatalogEntry { id: "cabras", name: "Cabras" },
    CatalogEntry { id: "porcos", name: "Porcos" },
    CatalogEntry { id: "galinhas", name: "Galinhas" },
    CatalogEntry { id: "cavalos", name: "Cavalos" },
];
pub const ANIMALS_COUNT: usize = 6;
pub fn animal_index(id: &str) -> Option<u32> { catalog_index(ANIMALS, id) }
pub fn animal_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(ANIMALS, index) }

/// ORE_DEFS (data.ts).
pub const ORES: &[CatalogEntry] = &[
    CatalogEntry { id: "carvao", name: "Carvão mineral" },
    CatalogEntry { id: "cobre", name: "Cobre" },
    CatalogEntry { id: "estanho", name: "Estanho" },
    CatalogEntry { id: "ferro", name: "Ferro" },
    CatalogEntry { id: "chumbo", name: "Chumbo" },
    CatalogEntry { id: "zinco", name: "Zinco" },
    CatalogEntry { id: "niquel", name: "Níquel" },
    CatalogEntry { id: "prata", name: "Prata" },
    CatalogEntry { id: "ouro", name: "Ouro" },
    CatalogEntry { id: "platina", name: "Platina" },
    CatalogEntry { id: "ametista", name: "Ametista" },
    CatalogEntry { id: "topazio", name: "Topázio" },
    CatalogEntry { id: "rubi", name: "Rubi" },
    CatalogEntry { id: "esmeralda", name: "Esmeralda" },
    CatalogEntry { id: "diamante", name: "Diamante" },
];
pub const ORES_COUNT: usize = 15;
pub fn ore_index(id: &str) -> Option<u32> { catalog_index(ORES, id) }
pub fn ore_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(ORES, index) }

/// BIOMES (data.ts).
pub const BIOMES: &[CatalogEntry] = &[
    CatalogEntry { id: "oceano", name: "Mar do Sul" },
    CatalogEntry { id: "praia", name: "Praia" },
    CatalogEntry { id: "rio", name: "Rio" },
    CatalogEntry { id: "lago", name: "Lago" },
    CatalogEntry { id: "delta", name: "Delta fértil" },
    CatalogEntry { id: "pradaria", name: "Pradaria" },
    CatalogEntry { id: "floresta", name: "Floresta" },
    CatalogEntry { id: "floresta-antiga", name: "Floresta antiga" },
    CatalogEntry { id: "taiga", name: "Taiga" },
    CatalogEntry { id: "selva", name: "Selva úmida" },
    CatalogEntry { id: "savana", name: "Savana dourada" },
    CatalogEntry { id: "deserto", name: "Deserto de Sal" },
    CatalogEntry { id: "pantano", name: "Pântano de Névoa" },
    CatalogEntry { id: "colinas", name: "Colinas" },
    CatalogEntry { id: "montanha", name: "Montanha" },
    CatalogEntry { id: "picos-gelados", name: "Picos gelados" },
    CatalogEntry { id: "tundra", name: "Tundra" },
];
pub const BIOMES_COUNT: usize = 17;
pub fn biome_index(id: &str) -> Option<u32> { catalog_index(BIOMES, id) }
pub fn biome_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(BIOMES, index) }

/// TERRAIN_LABELS (data.ts).
pub const TERRAINS: &[CatalogEntry] = &[
    CatalogEntry { id: "delta", name: "Delta fértil" },
    CatalogEntry { id: "planicie", name: "Planície" },
    CatalogEntry { id: "colina", name: "Colinas" },
    CatalogEntry { id: "pantano", name: "Pântano" },
    CatalogEntry { id: "deserto", name: "Deserto" },
    CatalogEntry { id: "costa", name: "Costa" },
    CatalogEntry { id: "montanha", name: "Encosta de montanha" },
    CatalogEntry { id: "floresta", name: "Beira de floresta" },
];
pub const TERRAINS_COUNT: usize = 8;
pub fn terrain_index(id: &str) -> Option<u32> { catalog_index(TERRAINS, id) }
pub fn terrain_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(TERRAINS, index) }

/// CONTINENTS (data.ts).
pub const CONTINENTS: &[CatalogEntry] = &[
    CatalogEntry { id: "aurelia", name: "Aurelia do Norte" },
    CatalogEntry { id: "zharum", name: "Desertos de Zharum" },
    CatalogEntry { id: "ilhas", name: "Arquipélago das Marés" },
    CatalogEntry { id: "verdania", name: "Terras Verdes de Verdânia" },
    CatalogEntry { id: "bronzia", name: "Império do Bronze" },
];
pub const CONTINENTS_COUNT: usize = 5;
pub fn continent_index(id: &str) -> Option<u32> { catalog_index(CONTINENTS, id) }
pub fn continent_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(CONTINENTS, index) }

/// EVENTS (data.ts), nome = title.
pub const EVENTS: &[CatalogEntry] = &[
    CatalogEntry { id: "refugiados", name: "Refugiados no portão" },
    CatalogEntry { id: "governador", name: "O governador do delta" },
    CatalogEntry { id: "praga", name: "Febre nos bairros baixos" },
    CatalogEntry { id: "mercador", name: "O mercador duvidoso" },
    CatalogEntry { id: "espiao", name: "Um espião capturado" },
    CatalogEntry { id: "casamento", name: "Proposta de casamento" },
    CatalogEntry { id: "seca", name: "O poço antigo secou" },
    CatalogEntry { id: "chuva", name: "Chuva fora de época" },
    CatalogEntry { id: "credores", name: "Os credores batem à porta" },
    CatalogEntry { id: "nobre", name: "O nobre ofendido" },
    CatalogEntry { id: "ruina", name: "Ruínas no deserto" },
    CatalogEntry { id: "crianca", name: "A criança que sonha com chuva" },
    CatalogEntry { id: "incendio", name: "Incêndio no celeiro" },
    CatalogEntry { id: "colheita-boa", name: "Sinais de colheita farta" },
    CatalogEntry { id: "gafanhotos", name: "Nuvem de gafanhotos" },
    CatalogEntry { id: "ferreiro", name: "O ferreiro genial" },
    CatalogEntry { id: "rio", name: "O rio mudou de curso" },
    CatalogEntry { id: "poeta", name: "O poeta da corte" },
    CatalogEntry { id: "desertores", name: "Soldados desertando" },
    CatalogEntry { id: "caravana", name: "Caravana perdida" },
    CatalogEntry { id: "eclipse", name: "O sol piscou" },
    CatalogEntry { id: "herdeiro", name: "O herdeiro pergunta" },
    CatalogEntry { id: "greve", name: "Greve dos aguadeiros" },
    CatalogEntry { id: "tesouro", name: "Tesouro na fundação" },
    CatalogEntry { id: "lobo", name: "Lobos na pastagem" },
    CatalogEntry { id: "vinho", name: "Safra de vinho lendária" },
    CatalogEntry { id: "seca-longa", name: "Avisos de seca longa" },
    CatalogEntry { id: "revolta", name: "Panelas vazias na praça" },
    CatalogEntry { id: "estrangeiro", name: "O engenheiro estrangeiro" },
    CatalogEntry { id: "geada", name: "Geada tardia" },
    CatalogEntry { id: "porto-oferta", name: "Oferta pelo porto" },
    CatalogEntry { id: "criancas-rio", name: "Crianças no rio raso" },
    CatalogEntry { id: "sino", name: "O sino rachado" },
    CatalogEntry { id: "cavaleiro", name: "Um cavaleiro sem brasão" },
    CatalogEntry { id: "mercado-negro", name: "Mercado negro de água" },
    CatalogEntry { id: "sonho", name: "O sonho do rei" },
    CatalogEntry { id: "lobos-curral", name: "Lobos no curral" },
    CatalogEntry { id: "doenca-gado", name: "Doença nos rebanhos" },
    CatalogEntry { id: "cavalos-selvagens", name: "Cavalos selvagens na planície" },
    CatalogEntry { id: "feira-gado", name: "Feira de gado e grão" },
    CatalogEntry { id: "piratas-aviso", name: "Velas negras no horizonte" },
    CatalogEntry { id: "aldeia-pede", name: "Uma aldeia pede proteção" },
    CatalogEntry { id: "cafe-preco", name: "O café virou febre" },
    CatalogEntry { id: "rio-peixes", name: "O rio ferve de peixes" },
    CatalogEntry { id: "culto-eclipse", name: "Pregadores do eclipse" },
    CatalogEntry { id: "estrada-real", name: "A estrada real" },
    CatalogEntry { id: "queijo-premio", name: "O queijo premiado" },
    CatalogEntry { id: "seca-poco-aldeia", name: "O poço da aldeia secou" },
];
pub const EVENTS_COUNT: usize = 48;
pub fn event_index(id: &str) -> Option<u32> { catalog_index(EVENTS, id) }
pub fn event_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(EVENTS, index) }

/// OBJECTIVES (data.ts), nome = title.
pub const OBJECTIVES: &[CatalogEntry] = &[
    CatalogEntry { id: "demarcar", name: "Demarcar o primeiro campo" },
    CatalogEntry { id: "plantar", name: "Semear a primeira cultura" },
    CatalogEntry { id: "madeira", name: "Estoque de madeira" },
    CatalogEntry { id: "casa", name: "Construir as primeiras casas" },
    CatalogEntry { id: "tres-casas", name: "Um bairro de 3 casas" },
    CatalogEntry { id: "celeiro", name: "Levantar um celeiro" },
    CatalogEntry { id: "poco", name: "Cavar um poço" },
    CatalogEntry { id: "estrada", name: "Abrir a primeira estrada" },
    CatalogEntry { id: "ponte", name: "Ponte sobre o rio" },
    CatalogEntry { id: "cerca", name: "Cercar o rebanho" },
    CatalogEntry { id: "estoque-inverno", name: "Estoque para o inverno" },
    CatalogEntry { id: "colher", name: "Primeira colheita" },
    CatalogEntry { id: "aldeia-etapa", name: "Virar Aldeia" },
    CatalogEntry { id: "mercado", name: "Abrir o mercado" },
    CatalogEntry { id: "inverno", name: "Sobreviver ao primeiro inverno" },
    CatalogEntry { id: "vila", name: "Virar Vila" },
    CatalogEntry { id: "lei", name: "Assinar a primeira lei" },
    CatalogEntry { id: "gado", name: "Rebanho de 60 cabeças" },
    CatalogEntry { id: "aldeia", name: "Fundar uma aldeia nas regiões" },
    CatalogEntry { id: "cidade", name: "Virar Cidade" },
    CatalogEntry { id: "pesquisa", name: "Começar uma pesquisa" },
    CatalogEntry { id: "ameaca", name: "Repelir uma ameaça" },
    CatalogEntry { id: "culturas", name: "Seis culturas diferentes" },
    CatalogEntry { id: "capital", name: "Virar Capital" },
    CatalogEntry { id: "rota", name: "Abrir uma rota além-mar" },
    CatalogEntry { id: "mercadorias", name: "Mercador do reino" },
    CatalogEntry { id: "reino", name: "Virar Reino" },
    CatalogEntry { id: "especialista", name: "Contratar um especialista" },
    CatalogEntry { id: "caravana", name: "Primeira caravana" },
    CatalogEntry { id: "festival", name: "Celebrar a estação" },
    CatalogEntry { id: "fronteira", name: "Marcar a fronteira" },
    CatalogEntry { id: "desastre", name: "Vencer um desastre" },
    CatalogEntry { id: "coleta", name: "Coletar da natureza" },
    CatalogEntry { id: "pesca", name: "Pescar no rio" },
    CatalogEntry { id: "pedido", name: "Cumprir um pedido do povo" },
    CatalogEntry { id: "amizade", name: "Três corações do povo" },
    CatalogEntry { id: "colheita-ouro", name: "Colheita de ouro ★★" },
    CatalogEntry { id: "cartografo", name: "Cartógrafo da coroa" },
    CatalogEntry { id: "ilha", name: "A última região: Ilha Longínqua" },
    CatalogEntry { id: "chuva-guardada", name: "Guardar a chuva" },
    CatalogEntry { id: "replantio", name: "Mata que se repõe" },
    CatalogEntry { id: "patio", name: "Pátio de abastecimento" },
    CatalogEntry { id: "lenha-inverno", name: "Lenha empilhada" },
    CatalogEntry { id: "forja", name: "Acender a forja" },
    CatalogEntry { id: "ferramentas", name: "Povo equipado" },
    CatalogEntry { id: "reserva", name: "Reserva sob medida" },
    CatalogEntry { id: "primeiro-cobre", name: "Primeiro cobre" },
    CatalogEntry { id: "primeira-barra", name: "Primeira barra" },
    CatalogEntry { id: "bronze", name: "Bronze da coroa" },
    CatalogEntry { id: "galpao-fazenda", name: "Galpão da fazenda" },
    CatalogEntry { id: "descobrir-caverna", name: "Descobrir uma caverna" },
    CatalogEntry { id: "esmeralda", name: "Esmeralda das alturas" },
    CatalogEntry { id: "diamante", name: "Diamante da caverna" },
];
pub const OBJECTIVES_COUNT: usize = 53;
pub fn objective_index(id: &str) -> Option<u32> { catalog_index(OBJECTIVES, id) }
pub fn objective_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(OBJECTIVES, index) }

/// JOB_LABELS (engine.ts).
pub const JOBS: &[CatalogEntry] = &[
    CatalogEntry { id: "agricultores", name: "Agricultores" },
    CatalogEntry { id: "lenhadores", name: "Lenhadores" },
    CatalogEntry { id: "mineiros", name: "Mineiros" },
    CatalogEntry { id: "construtores", name: "Construtores" },
    CatalogEntry { id: "ferreiros", name: "Ferreiros" },
    CatalogEntry { id: "escribas", name: "Escribas" },
    CatalogEntry { id: "sacerdotes", name: "Sacerdotes" },
    CatalogEntry { id: "comerciantes", name: "Comerciantes" },
    CatalogEntry { id: "vaqueiros", name: "Vaqueiros" },
    CatalogEntry { id: "pescadores", name: "Pescadores" },
];
pub const JOBS_COUNT: usize = 10;
pub fn job_index(id: &str) -> Option<u32> { catalog_index(JOBS, id) }
pub fn job_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(JOBS, index) }

/// TOOL_LABELS (engine.ts).
pub const TOOLS: &[CatalogEntry] = &[
    CatalogEntry { id: "machado", name: "Machado" },
    CatalogEntry { id: "picareta", name: "Picareta" },
    CatalogEntry { id: "foice", name: "Foice e enxada" },
    CatalogEntry { id: "martelo", name: "Martelo de obra" },
    CatalogEntry { id: "arco", name: "Arco e lança" },
    CatalogEntry { id: "armadura", name: "Armadura" },
];
pub const TOOLS_COUNT: usize = 6;
pub fn tool_index(id: &str) -> Option<u32> { catalog_index(TOOLS, id) }
pub fn tool_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(TOOLS, index) }

/// FORGE_ITEMS + forgeRecipe/TOOL_LABELS (engine.ts).
pub const FORGE_ITEMS: &[CatalogEntry] = &[
    CatalogEntry { id: "barra-ferro", name: "Barra de ferro" },
    CatalogEntry { id: "barra-cobre", name: "Barra de cobre" },
    CatalogEntry { id: "barra-aco", name: "Barra de aço" },
    CatalogEntry { id: "barra-ouro", name: "Barra de ouro" },
    CatalogEntry { id: "barra-bronze", name: "Barra de bronze" },
    CatalogEntry { id: "barra-prata", name: "Barra de prata" },
    CatalogEntry { id: "barra-platina", name: "Barra de platina" },
    CatalogEntry { id: "joia-esmeralda", name: "Joia de esmeralda" },
    CatalogEntry { id: "joia-diamante", name: "Joia de diamante" },
    CatalogEntry { id: "machado", name: "Machado" },
    CatalogEntry { id: "picareta", name: "Picareta" },
    CatalogEntry { id: "foice", name: "Foice e enxada" },
    CatalogEntry { id: "martelo", name: "Martelo de obra" },
    CatalogEntry { id: "arco", name: "Arco e lança de madeira" },
    CatalogEntry { id: "armadura", name: "Armadura de couro" },
    CatalogEntry { id: "conserto", name: "Conserto geral" },
];
pub const FORGE_ITEMS_COUNT: usize = 16;
pub fn forge_item_index(id: &str) -> Option<u32> { catalog_index(FORGE_ITEMS, id) }
pub fn forge_item_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(FORGE_ITEMS, index) }

/// WORLD_SIZES + LEGACY_WORLD_SIZES (data.ts) = ALL_WORLD_SIZES, nome = label.
pub const WORLD_SIZES: &[CatalogEntry] = &[
    CatalogEntry { id: "pequeno", name: "Pequeno" },
    CatalogEntry { id: "medio", name: "Médio" },
    CatalogEntry { id: "grande", name: "Grande" },
    CatalogEntry { id: "pequeno-legado", name: "Pequeno" },
    CatalogEntry { id: "medio-legado", name: "Médio" },
    CatalogEntry { id: "grande-legado", name: "Grande" },
];
pub const WORLD_SIZES_COUNT: usize = 6;
pub fn world_size_index(id: &str) -> Option<u32> { catalog_index(WORLD_SIZES, id) }
pub fn world_size_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(WORLD_SIZES, index) }

/// THREATS (data.ts).
pub const THREATS: &[CatalogEntry] = &[
    CatalogEntry { id: "bandidos", name: "Bandidos da estrada" },
    CatalogEntry { id: "lobos", name: "Matilha faminta" },
    CatalogEntry { id: "piratas", name: "Piratas da Costa Negra" },
    CatalogEntry { id: "saqueadores", name: "Saqueadores do deserto" },
    CatalogEntry { id: "culto", name: "Culto do Eclipse" },
];
pub const THREATS_COUNT: usize = 5;
pub fn threat_index(id: &str) -> Option<u32> { catalog_index(THREATS, id) }
pub fn threat_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(THREATS, index) }

/// POI_LABELS (data.ts) — kinds de POI.
pub const POIS: &[CatalogEntry] = &[
    CatalogEntry { id: "ruina", name: "Ruínas antigas" },
    CatalogEntry { id: "mina", name: "Mina abandonada" },
    CatalogEntry { id: "bosque", name: "Bosque sagrado" },
    CatalogEntry { id: "torre", name: "Torre de vigia caída" },
    CatalogEntry { id: "fonte", name: "Fonte cristalina" },
    CatalogEntry { id: "tumulo", name: "Túmulo de rei antigo" },
    CatalogEntry { id: "farol", name: "Farol velho" },
    CatalogEntry { id: "circulo", name: "Círculo de pedras" },
];
pub const POIS_COUNT: usize = 8;
pub fn poi_index(id: &str) -> Option<u32> { catalog_index(POIS, id) }
pub fn poi_entry(index: u32) -> Option<&'static CatalogEntry> { catalog_entry(POIS, index) }

/// Todos os ids de catálogo conhecidos, sem repetição, na ordem das
/// tabelas acima. Índice global usado pela tag de catálogo de state.rs.
pub const KNOWN_CATALOG_STRINGS: &[&str] = &[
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
];
pub const KNOWN_CATALOG_STRINGS_COUNT: usize = 302;

/// Índice global de uma string de catálogo conhecida, se houver.
pub fn known_catalog_index(id: &str) -> Option<u32> {
    KNOWN_CATALOG_STRINGS.iter().position(|s| *s == id).map(|i| i as u32)
}

/// String de catálogo pelo índice global, ou `None` fora da tabela.
pub fn known_catalog_str(index: u32) -> Option<&'static str> {
    KNOWN_CATALOG_STRINGS.get(index as usize).copied()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tabelas_sem_id_duplicado_e_contagens_batem() {
        let tables: &[&[CatalogEntry]] = &[BUILDINGS, CROPS, LAWS, TECHS, NEIGHBORS, REGIONS, RESOURCES, ANIMALS, ORES, BIOMES, TERRAINS, CONTINENTS, EVENTS, OBJECTIVES, JOBS, TOOLS, FORGE_ITEMS, WORLD_SIZES, THREATS, POIS];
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
        assert_eq!(BUILDINGS[0].id, "casa");
        assert_eq!(CROPS[0].id, "trigo");
        assert_eq!(WORLD_SIZES[0].id, "pequeno");
        assert_eq!(known_catalog_str(0), Some("casa"));
    }
}
