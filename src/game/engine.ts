// Motor de simulação de Maloria.
// Estado serializável (salva no servidor), tick diário, estações, eventos,
// leis, tecnologia, diplomacia, guerra, expedições e crônica.

import {
ANIMALS, CONTINENTS, CROPS, EVENTS, LAWS, NEIGHBORS,
OBJECTIVES, REGIONS, RESOURCES, SEASON_DAYS, SEASONS, TECHS, THREATS,
distToRiver, inLake, isSeaAt, isWaterAt, pathRuns, rectWaterShare,
animalById, buildingById, BUILDINGS, continentById, cropById, lawById, regionById,
resourceById, techById, threatById,
applyWorld, biomeAt, climateAt, randomSeedText, CAPITAL, WORLD, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W, CLASSIC_SEED,
ISLAND_NEIGHBOR_ID, ISLAND_REGION_ID, worldSizeDef, worldAreaK, POI_LABELS,
activeNeighbors, activeRegions, ALL_NEIGHBOR_IDS, ALL_REGION_IDS,
resourceNodes, generatedResourceNodesInChunk, outsideInitialContinent,
RESOURCE_NODE_LABELS, type ResourceNode, type ResourceNodeKind,
ORE_DEFS, oreDef, caves, suggestKingdomName, suggestKingName,
type OreId, type OreDef, type Cave,
type Effects, type StartMode, type TerrainId, type WorldSizeId
} from "./data";
import { ExploredBitset } from "./engine-core";
import { generateChunk, biomeAt as genBiomeAt } from "./worldgen";
import {
  emptyGeo, addKingdom, addCurrency, claimChunk, territoryOf, borderChunks,
  expandKingdom, frontierTension, mintCoins, exchangeRate, openTradeRoute,
  tradeTick, daughterTaxTick, foundDaughterCity, addBorderPost,
  type GeoState,
} from "./geopolitics";
import { chunkOf, chunkKey } from "./chunk-world";
import { wasmNumericBatch, wasmWeatherRiver } from "./wasm-core";
export type { GeoState };

// Contrato progressão/minérios: a UI e o render importam daqui ou de
// data.ts — os nomes são os mesmos nos dois lugares.
export { ORE_DEFS, oreDef, caves, suggestKingdomName, suggestKingName };
export type { OreId, OreDef, Cave };

export type FieldStage = "vazio" | "plantando" | "crescendo" | "pronto" | "colhendo" | "pousio";
export interface FieldState {
  id: string; name: string; x: number; y: number; w: number; h: number;
  soil: number; cropId: string | null; stage: FieldStage;
  growth: number; progress: number; health: number; irrigated: boolean;
  terrain: TerrainId; level: number; // 0 terra bruta .. 3 terraço real
  moisture?: number; // umidade do solo 0..1: chuva molha, seca resseca
  lastCropId?: string | null; // última cultura colhida (rotação x monocultura)
  fatigue?: number; // fadiga do solo 0..1: monocultura/exigente cansa; pousio, legumes, pastagem e adubo aliviam
  pest?: number; // pressão de pragas 0..0.6: sobe com fadiga/calor/umidade, cai com espantalho/colmeia/rotação
}
export interface BuildingState {
  slotId: string; type: string; x: number; y: number; built: number; // 0..1
  level?: number; // casas sobem de nível (1..3): mais moradia, visual melhor
  priority?: boolean; // obra prioritária: recebe o triplo de construtores
  paused?: boolean; // obra pausada pelo jogador: construtores vão para outra
  covered?: boolean; // poço coberto: não congela no inverno rigoroso
  iceBrokenDay?: number; // último dia em que quebraram o gelo deste poço
}
export interface LandRect { x: number; y: number; w: number; h: number }
export interface NeighborState {
  id: string; relation: number; strength: number; trade: boolean; allied: boolean; conquered: boolean;
}
export interface ChronicleEntry { when: string; text: string; kind: "reino" | "colheita" | "lei" | "guerra" | "corte" | "crise" }
export interface PendingEvent { eventId: string }
// Vida no vale (inspirado em Stardew Valley, com regras próprias):
// pedidos dos moradores chegam como cartas na central do sino, a amizade
// do povo se mede em corações, a natureza oferece coleta a cada estação
// e os rios têm pontos de pesca com mordida e fisgada.
export type RequestKind = "food" | "wood" | "stone" | "seeds" | "good";
export interface VillagerRequest {
  id: string; from: string; text: string;
  kind: RequestKind; resId?: string; qty: number;
  rewardGold: number; expiresDay: number; // totalDays em que o pedido vence
}
export type ForageKind = "cogumelos" | "frutas" | "ervas" | "conchas" | "castanhas" | "flores" | "mel-silvestre" | "cristais";
export interface ForageSpot { id: string; kind: ForageKind; x: number; y: number }
export const FORAGE_LABELS: Record<ForageKind, { name: string; desc: string }> = {
  cogumelos: { name: "Cogumelos da mata", desc: "Chapéus macios depois da chuva: comida e um trocado na feira." },
  frutas: { name: "Frutas silvestres", desc: "Doces, azedinhas e de graça: o povo adora." },
  ervas: { name: "Ervas do campo", desc: "Chás e unguentos: viram remédios no armazém." },
  conchas: { name: "Conchas da margem", desc: "Bonitas e vendáveis para quem coleciona o mar." },
  castanhas: { name: "Castanhas caídas", desc: "Energia de outono para o inverno que vem." },
  flores: { name: "Flores da estação", desc: "Um buquê para a praça: esperança em forma de cor." },
  "mel-silvestre": { name: "Mel silvestre", desc: "Favo escondido no tronco oco. As abelhas perdoam." },
  cristais: { name: "Cristais da encosta", desc: "Pedrinhas que brilham: o mercado paga bem." },
};
export interface SeasonStats { foodIn: number; foodOut: number; goldIn: number; goldOut: number; deaths: number; births: number; harvests: number }

// ------------------------------------------------- fase 2: cidade viva (v19)
// Contrato consumido pelas outras frentes (UI/render): nomes exatos.
// Pessoas são uma amostra representativa do povo (teto PEOPLE_CAP);
// nascimentos/mortes da amostra e do tick agregado mexem no pop de
// verdade, sem dupla contagem (ver syncPeopleToPop/tickPeople).
export const PEOPLE_CAP = 240;
export interface Person {
  id: string; name: string; ageYears: number;
  familyId: string; familyName: string;
  partnerId?: string;
  job: string; // JobId, ou "crianca" | "aposentado" | "ocioso" | "soldado" | "batedor"
  mood: number; // 0..100
  memory?: string; // último acontecimento marcante, em palavras
  homeId?: string; // slotId da casa, ou "casa-central"
  skillBonus?: number; // filho de ofício/escola: 0..0.15 de vantagem no ofício
}
export interface SoldierRanks { recrutas: number; soldados: number; guardasReais: number }
export interface Scout {
  id: string; name: string; x: number; y: number;
  targetKind: "ruina" | "caverna" | "veio" | "fronteira";
  etaDays: number; // dias até voltar com o relatório
  targetId?: string; targetX?: number; targetY?: number; totalDays?: number;
}
export interface ThiefEvent {
  id: string; kind: "ladrao" | "batedor-vizinho";
  name: string; target: "celeiro" | "mercado" | "fronteira";
  caught: boolean; day: number; amount: number; // ouro/comida em jogo
  neighborId?: string;
  choices: { label: string; desc: string }[]; // prisão/multa/soltar etc.
}
export interface CaveStateEntry { depth: number; lastDay: number; extracted: number }
export interface SeasonSummary {
  season: string; seasonIndex: number; year: number;
  born: number; died: number;
  harvested: number; // comida colhida dos campos na estação
  harvests: number; // número de colheitas
  goldDelta: number; goldIn: number; goldOut: number;
  foodIn: number; foodOut: number; pop: number;
  eraName: string; nextGoal: string; forecastLabel: string;
}
export interface SeasonCounters {
  births: number; arrivals: number; deaths: number; departures: number;
  harvestedFood: number;
}

// Manejo da mata: o jogador escolhe como os lenhadores tratam a floresta.
export type ForestMode = "sustentavel" | "livre" | "preservar";
export const FOREST_MODES: { id: ForestMode; name: string; desc: string }[] = [
  { id: "sustentavel", name: "Sustentável", desc: "Derrubou, plantou: cada árvore cortada vira uma muda ao lado, com espaço entre elas. Madeira um pouco mais lenta, mata para sempre." },
  { id: "livre", name: "Corte livre", desc: "Corta sem repor: madeira rápida hoje, mata rala amanhã. O rendimento cai se a saúde da floresta desabar." },
  { id: "preservar", name: "Preservar", desc: "Nenhuma árvore cai: lenhadores plantam mudas e juntam galhos caídos (lenha). A mata se recupera e o povo aprova." },
];

// ------------------------------------------------- recursos e forja (v17)
// Cadeia completa: rocha/veio no mapa -> minério no estoque -> forja
// funde com carvão/lenha -> barra -> ferreiro produz ferramenta ou
// armadura -> aldeão equipa e trabalha/luta melhor. Ferramenta tem
// nível (1 pedra/madeira, 2 ferro/cobre, 3 aço), quantidade e desgaste.
export type ToolKind = "machado" | "picareta" | "foice" | "martelo" | "arco" | "armadura";
export interface EquipmentState { tier: number; count: number; wear: number }
export const TOOL_LABELS: Record<ToolKind, { name: string; job: string; desc: string }> = {
  machado: { name: "Machado", job: "lenhadores", desc: "Corta madeira mais rápido a cada nível." },
  picareta: { name: "Picareta", job: "mineiros", desc: "Quebra rocha e veio mais rápido a cada nível." },
  foice: { name: "Foice e enxada", job: "agricultores", desc: "Planta e colhe mais rápido a cada nível." },
  martelo: { name: "Martelo de obra", job: "construtores", desc: "Levanta obras mais rápido a cada nível." },
  arco: { name: "Arco e lança", job: "guardas", desc: "Guarda e milícia lutam melhor a cada nível." },
  armadura: { name: "Armadura", job: "guardas", desc: "Guarda e milícia aguentam mais a cada nível." },
};
export const TOOL_TIER_NAMES = ["nenhuma", "pedra/madeira", "ferro", "aço"];
export type ForgeItemId = "barra-ferro" | "barra-cobre" | "barra-aco" | "barra-ouro"
  | "barra-bronze" | "barra-prata" | "barra-platina" | "joia-esmeralda" | "joia-diamante"
  | ToolKind | "conserto";
export interface ForgeOrder {
  id: string; item: ForgeItemId; tier: number; qty: number; priority: boolean;
  started?: boolean; // material da unidade atual já foi consumido
}
export interface ForgeCost {
  minerioFerro?: number; minerioCobre?: number; minerioOuro?: number;
  minerioEstanho?: number; minerioNiquel?: number;
  minerioPrata?: number; minerioPlatina?: number;
  esmeralda?: number; diamante?: number;
  barraFerro?: number; barraCobre?: number; barraAco?: number;
  barraBronze?: number; barraPrata?: number; barraPlatina?: number; barraOuro?: number;
  carvao?: number; lenha?: number; madeira?: number; pedra?: number; couro?: number;
}
export interface ForgeRecipe {
  name: string; desc: string; days: number; cost: ForgeCost;
  needsForge: boolean; // forja/ferraria (oficina só faz nível 1 e conserto)
  needsSteelworks?: boolean; // ferraria real ou tecnologia de forjas
  needsFundicao?: boolean; // fundição real (Capital): platina e aço com níquel
  needsJoalheria?: boolean; // joalheria/lapidação (Vila): joias de prestígio
}
export function forgeRecipe(item: ForgeItemId, tier = 1): ForgeRecipe {
  switch (item) {
    case "barra-ferro": return { name: "Barra de ferro", desc: "2 minérios de ferro + carvão (ou lenha) viram 1 barra.", days: 1.4, cost: { minerioFerro: 2, carvao: 1 }, needsForge: true };
    case "barra-cobre": return { name: "Barra de cobre", desc: "2 minérios de cobre + carvão viram 1 barra macia e útil.", days: 1.2, cost: { minerioCobre: 2, carvao: 1 }, needsForge: true };
    case "barra-aco": return { name: "Barra de aço", desc: "Barra de ferro + carvão extra, temperada: o metal das melhores ferramentas.", days: 2.4, cost: { barraFerro: 1, carvao: 2 }, needsForge: true, needsSteelworks: true };
    case "barra-ouro": return { name: "Barra de ouro", desc: "2 minérios de ouro viram 1 barra: tesouro, diplomacia e prestígio.", days: 1.6, cost: { minerioOuro: 2, carvao: 1 }, needsForge: true };
    case "barra-bronze": return { name: "Barra de bronze", desc: "2 cobre + 1 estanho + carvão: bronze de sinos e ferramentas que não enferrujam.", days: 1.8, cost: { minerioCobre: 2, minerioEstanho: 1, carvao: 1 }, needsForge: true };
    case "barra-prata": return { name: "Barra de prata", desc: "2 minérios de prata + carvão viram 1 barra: moeda, joia e prestígio.", days: 1.6, cost: { minerioPrata: 2, carvao: 1 }, needsForge: true };
    case "barra-platina": return { name: "Barra de platina", desc: "2 minérios de platina + carvão extra no alto-forno: o metal mais nobre da fundição.", days: 2.8, cost: { minerioPlatina: 2, carvao: 2 }, needsForge: true, needsFundicao: true };
    case "joia-esmeralda": return { name: "Joia de esmeralda", desc: "Esmeralda lapidada em prata: a corte compra, o povo comenta, o renome sobe.", days: 3, cost: { esmeralda: 1, barraPrata: 1 }, needsForge: false, needsJoalheria: true };
    case "joia-diamante": return { name: "Joia de diamante", desc: "Diamante de caverna cravado em platina: a joia mais rara que o reino pode mostrar.", days: 4.5, cost: { diamante: 1, barraPlatina: 1 }, needsForge: false, needsJoalheria: true };
    case "conserto": return { name: "Conserto geral", desc: "Afia, troca cabo e remenda: zera o desgaste de todas as ferramentas.", days: 1.6, cost: { carvao: 1, madeira: 4 }, needsForge: false };
    case "armadura":
      if (tier <= 1) return { name: "Armadura de couro", desc: "Couro curtido e placas de madeira para a guarda.", days: 2, cost: { couro: 3, madeira: 6 }, needsForge: false };
      if (tier === 2) return { name: "Armadura de ferro", desc: "Placas de ferro sobre couro: a guarda vira muralha.", days: 3.4, cost: { barraFerro: 2, couro: 2 }, needsForge: true };
      return { name: "Armadura de aço", desc: "Aço temperado sob medida: o melhor que a coroa pode vestir.", days: 4.6, cost: { barraAco: 2, couro: 2 }, needsForge: true, needsSteelworks: true };
    case "arco":
      if (tier <= 1) return { name: "Arco e lança de madeira", desc: "Madeira curvada e ponta de pedra para a milícia.", days: 1.6, cost: { madeira: 8, pedra: 2 }, needsForge: false };
      if (tier === 2) return { name: "Arco reforçado", desc: "Pontas de ferro e corda encerada: alcance e força.", days: 2.6, cost: { madeira: 6, barraFerro: 1 }, needsForge: true };
      return { name: "Arco de aço", desc: "Lâmina de aço na lança e arco composto da ferraria real.", days: 3.6, cost: { madeira: 6, barraAco: 1 }, needsForge: true, needsSteelworks: true };
    default: {
      const label = TOOL_LABELS[item as ToolKind];
      if (tier <= 1) return { name: `${label.name} de pedra`, desc: label.desc, days: 1.4, cost: { madeira: 5, pedra: 3 }, needsForge: false };
      if (tier === 2) return { name: `${label.name} de ferro`, desc: label.desc, days: 2.4, cost: { madeira: 3, barraFerro: 1 }, needsForge: true };
      return { name: `${label.name} de aço`, desc: label.desc, days: 3.4, cost: { madeira: 3, barraAco: 1 }, needsForge: true, needsSteelworks: true };
    }
  }
}
export const FORGE_ITEMS: { id: ForgeItemId; tiers: number[] }[] = [
  { id: "barra-ferro", tiers: [1] }, { id: "barra-cobre", tiers: [1] },
  { id: "barra-aco", tiers: [1] }, { id: "barra-ouro", tiers: [1] },
  { id: "barra-bronze", tiers: [1] }, { id: "barra-prata", tiers: [1] },
  { id: "barra-platina", tiers: [1] }, { id: "joia-esmeralda", tiers: [1] },
  { id: "joia-diamante", tiers: [1] },
  { id: "machado", tiers: [1, 2, 3] }, { id: "picareta", tiers: [1, 2, 3] },
  { id: "foice", tiers: [1, 2, 3] }, { id: "martelo", tiers: [1, 2, 3] },
  { id: "arco", tiers: [1, 2, 3] }, { id: "armadura", tiers: [1, 2, 3] },
  { id: "conserto", tiers: [1] },
];
// Zonas de trabalho pintadas pelo jogador no mapa.
export type ZoneKind = "floresta" | "mineracao" | "coleta" | "preservacao";
export interface WorkZone { id: string; kind: ZoneKind; x: number; y: number; w: number; h: number }
export const ZONE_LABELS: Record<ZoneKind, { name: string; desc: string; color: string }> = {
  floresta: { name: "Zona de floresta", desc: "Lenhadores priorizam a mata daqui: madeira rende mais e o replantio é cuidado.", color: "#5d9440" },
  mineracao: { name: "Zona de mineração", desc: "Mineiros priorizam rochas e veios daqui: pedra e minério rendem mais.", color: "#b06a3a" },
  coleta: { name: "Zona de coleta", desc: "Arbustos e coleta da estação rebrotam mais rápido aqui.", color: "#a8c686" },
  preservacao: { name: "Zona de preservação", desc: "Nada é cortado nem minerado aqui dentro. A natureza agradece — e a esperança também.", color: "#3f7a8a" },
};
// Metas de reserva: extração só acontece para cobrir a meta (mais o que
// a fila da forja já reservou). Meta atingida = ninguém derruba árvore
// nem quebra rocha à toa; o aldeão ajuda em outra coisa ou descansa.
export interface ReserveTargets {
  madeira: number; pedra: number; lenha: number;
  carvao: number; minerioFerro: number; minerioCobre: number;
}
export const emptyEquipment = (): Record<ToolKind, EquipmentState> => ({
  machado: { tier: 0, count: 0, wear: 0 }, picareta: { tier: 0, count: 0, wear: 0 },
  foice: { tier: 0, count: 0, wear: 0 }, martelo: { tier: 0, count: 0, wear: 0 },
  arco: { tier: 0, count: 0, wear: 0 }, armadura: { tier: 0, count: 0, wear: 0 },
});

export interface Sapling { x: number; y: number; ageDays: number; pine: boolean; v: number }
export interface PlantedTree { x: number; y: number; r: number; pine: boolean; v: number }
export interface TrailCell { x: number; y: number; wear: number } // wear 0..1
// Tetos rígidos da floresta viva: entidade demais é o que trava jogo.
// Muda nova só nasce com espaçamento mínimo e abaixo do teto do chunk.
export const TREE_MIN_SPACING = 30;
export const SAPLING_CAP = 420;
export const PLANTED_TREE_CAP = 520;
export const FELLED_TREE_CAP = 700;
export const TRAIL_CAP = 280;
export const TRAIL_CELL = 36;
export const SAPLING_MATURE_DAYS = 90; // ~3 estações até adulta
export const SAPLING_YOUNG_DAYS = 30; // muda -> jovem (1 estação boa)
export type SaplingStage = "muda" | "jovem" | "adulta";
// Fase legível da muda para UI/render (o render já escala pelo ageDays;
// isto nomeia os três estágios sem recalcular regra fora do motor).
export function saplingStage(sap: Sapling): SaplingStage {
  return sap.ageDays >= SAPLING_MATURE_DAYS ? "adulta"
    : sap.ageDays >= SAPLING_YOUNG_DAYS ? "jovem" : "muda";
}
export const saplingStageLabel = (sap: Sapling): string =>
  saplingStage(sap) === "adulta" ? "árvore adulta"
    : saplingStage(sap) === "jovem" ? "árvore jovem" : "muda";
// Toco de árvore da seed volta a ser mata depois de ~5-7 estações
// (150 dias + variação determinística pela posição): desmatar não é
// irreversível, mas também não é grátis nem instantâneo.
export const TREE_REGROW_DAYS = 150;
export const treeKey = (x: number, y: number) => `${Math.round(x)},${Math.round(y)}`;
function treeRegrowReadyDay(key: string, felledDay: number): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return felledDay + TREE_REGROW_DAYS + ((h >>> 0) % 61); // +0..60 dias, determinístico
}

export interface GameState {
  version: number;
  kingdomName: string; kingName: string; kingAge: number; heirName: string; heirAge: number;
  difficulty: "facil" | "normal" | "dificil";
  startPos: StartMode; // onde a vila nasceu (aleatorio = a seed escolheu)
  worldSeed: string; // seed do mundo: mesma seed, mesmo mapa e mesmo início
  worldSize: WorldSizeId; // Pequeno/Médio/Grande (save antigo = médio legado)
  neighborIds: string[]; // reinos que existem neste mundo (tamanho menor = menos)
  regionIds: string[]; // regiões fundáveis deste mundo (+ Ilha Longínqua)
  lastShelterWarnDay?: number; // último aviso de falta de moradia no sino
  homeX: number; homeY: number; // onde fica a Casa Central neste mundo
  startLabel: string; // nome do lugar de fundação (margem de rio, costa…)
  year: number; season: number; day: number; totalDays: number;
  gold: number; food: number; wood: number; stone: number; iron: number; seeds: number;
  estrume: number; // adubo produzido pelo rebanho
  herds: Record<string, number>; // cabeças DENTRO de cercado, por animal (pode fracionar ao reproduzir/capturar)
  herdsWaiting?: Record<string, number>; // aguardando cercado: não aparece no mapa, não produz; vaqueiros conduzem quando há vaga (save antigo sem o campo = migração move o excedente para cá)
  villages: string[]; // regiões colonizadas
  threat: { id: string; strength: number; daysLeft: number; daysTotal: number } | null;
  water: number; pop: number; hope: number; discontent: number; soldiers: number;
  tax: number; // 0 baixo 1 normal 2 alto
  ration: number; // 0 farta 1 normal 2 racionada
  decreePoints: number;
  jobs: Record<JobId, number>;
  fields: FieldState[];
  buildings: BuildingState[];
  laws: string[]; lawCooldown: number;
  techs: string[]; research: { id: string; progress: number } | null;
  neighbors: NeighborState[];
  pendingEvent: PendingEvent | null;
  seenEvents: string[];
  chronicle: ChronicleEntry[];
  objectivesDone: string[];
  expedition: { target: string; daysLeft: number } | null;
  war: { neighborId: string; daysLeft: number; strategy: string } | null;
  festivalDays: number; heatwaveDays: number;
  weather: string;
  weatherDaysLeft?: number; // frente climática: o tempo dura dias, não pisca todo dia
  immigrationCooldown?: number; // dias até a próxima família poder chegar pela estrada
  centralUpgrade?: { progress: number; builderDays: number } | null; // ampliação da Casa Central em obra
  crisis: number; // intensidade do Sol Moribundo 0..100
  report: string[] | null;
  gameOver: { title: string; text: string; victory: boolean } | null;
  continueSandbox: boolean;
  goods: Record<string, number>; // armazém: os 20 recursos de mercadoria
  drawings: Drawing[]; // estradas e cercas desenhadas pelo jogador no mapa
  priceHistory: Record<string, number[]>; // "capital:vinho" / "aurelia:vinho" -> preços diários
  continents: Record<string, ContinentState>; // economia e relação por continente
  shipments: Shipment[]; // rotas comerciais em trânsito além-mar
  specialists: string[]; // NPCs dos continentes contratados pela coroa
  npcTalkDay: Record<string, number>; // última conversa com cada NPC (cooldown)
  tier: number; // nível da Casa Central / etapa: 0 cabana .. 5 prefeitura real (o jogador amplia)
  centralReadyNotified?: boolean; // já avisou que a Casa Central pode ser ampliada
  caravans: Caravan[]; // carroças de comércio andando nas estradas do jogador
  disaster: Disaster | null; // incêndio, doença ou enchente em andamento
  disasterCooldown: number;
  regionClaims: Record<string, string>; // região -> "coroa" ou id do vizinho que a disputa
  festivalOffer: { kind: string; name: string; expiresIn: number } | null; // festa da estação esperando a coroa
  festival: { kind: string; name: string } | null; // festa acontecendo agora
  clearings: LandRect[]; // terra desmatada pelo jogador (vira madeira)
  groves: LandRect[]; // terra reflorestada pelo jogador
  forest: number; // saúde da floresta 0..100: cortar demais derruba o rendimento
  // Mundo vivo e sustentável (v16): manejo da mata, árvores derrubadas e
  // mudas plantadas uma a uma (com espaçamento e teto por chunk, para a
  // mata nunca supercondensar), lenha de galhos, água de chuva guardada,
  // dias de seca, trilhas desgastadas pelo uso e estoques da natureza.
  forestMode: ForestMode;
  felledTrees: string[]; // chaves "x,y" das árvores derrubadas (viram toco)
  saplings: Sapling[]; // mudas plantadas crescendo em estágios
  plantedTrees: PlantedTree[]; // mudas que viraram árvore adulta
  firewood: number; // lenha de galhos caídos: aquece o inverno
  rainReserve: number; // água de chuva guardada em barris/cisternas
  dryDays: number; // dias desde a última chuva de verdade
  lastWaterWarnDay?: number; // último aviso de água acabando no sino
  trails: TrailCell[]; // caminho desgastado pelo uso fora de estrada
  rockStock: number; // pedra/minério disponível 0..1 (esgota e se recupera)
  bushStock: number; // arbustos de coleta 0..1 (rebrótam na estação certa)
  // Recursos, forja e demanda (v17): minério bruto, barras (iron do
  // estado é a barra de ferro), equipamentos com desgaste, fila do
  // ferreiro, metas de reserva, zonas pintadas, pontos de recurso
  // esgotados aguardando regeneração e marcados pelo jogador.
  ores: { ferro: number; cobre: number; ouro: number };
  // Estoque unificado dos 15 minérios. ferro/cobre/ouro espelham s.ores e
  // carvao espelha goods.carvao (a forja antiga continua lendo os legados);
  // os outros 11 vivem só aqui. goods.gemas é mercadoria legada e fica.
  oreStock: Record<OreId, number>;
  cavesFound: string[]; // ids de cavernas descobertas (caves() da seed)
  orePrestige: string[]; // minérios de prestígio já achados pela 1ª vez
  bars: { cobre: number; aco: number; ouro: number; bronze: number; prata: number; platina: number };
  equipment: Record<ToolKind, EquipmentState>;
  forgeQueue: ForgeOrder[];
  forgeProgress: number; // avanço da unidade atual da fila (dias de ferreiro)
  reserveTargets: ReserveTargets | null; // null = meta automática por etapa
  zones: WorkZone[];
  depletedNodes: Record<string, number>; // id do ponto -> dia em que regenera
  nodeStock?: Record<string, number>; // id do ponto -> quanto resta no veio/mata/rocha (ausente = cheio, = node.amount)
  felledTreeDays?: Record<string, number>; // chave "x,y" do toco -> dia em que caiu (regeneração da mata da seed)
  fishStock?: number; // estoque de peixe do rio/lago/mar 0..1: pesca pesada esvazia, estação repõe
  markedNodes: string[]; // pontos marcados para derrubar/quebrar primeiro
  resourceDelta: Record<string, number>; // variação recente/dia (média móvel)
  lastForgeWarnDay?: number;
  // Mapa de exploração (estilo JourneyMap): grade grossa de células
  // conhecidas ("1") e névoa ("0"), salva como texto. O mapa grande só
  // revela onde a coroa já esteve: capital, estradas, caravanas,
  // expedições e navios. Reinos/regiões só aparecem depois de descobertos.
  explored: string;
  discovered: string[]; // ids de vizinhos/regiões já avistados
  waypoints: Waypoint[]; // marcos do jogador no mapa grande
  friendship: number; // amizade do povo 0..100 (10 corações na interface)
  requests: VillagerRequest[]; // pedidos abertos dos moradores (cartas do sino)
  forage: ForageSpot[]; // coleta da estação espalhada pelo mapa
  poisClaimed: string[]; // ruínas/lugares antigos já explorados (recompensa única)
  fishCastsToday: number; // lançamentos de vara já usados hoje
  stats: { harvests: number; lawsSigned: number; warsWon: number; decisions: number; planted: number; built: number;
    threatsRepelled: number; villagesFounded: number; cropsPlanted: string[];
    routesOpened: number; goodsSoldGold: number; shipmentsDone: number;
    bridgesBuilt: number; caravansDone: number; caravansRobbed: number;
    disastersSurvived: number; festivalsHeld: number; regionsClaimed: number;
    requestsDone: number; forageCollected: number; fishCaught: number; goldHarvests: number;
    treesFelled: number; treesPlanted: number; oresMined: number; barsForged: number; toolsForged: number;
    oresSoldGold: number; cavesFound: number };
  seasonStats: SeasonStats;
  // Cidade viva (v19): famílias nomeadas, patentes, batedores, ladrões,
  // interior de caverna e resumo da estação. Save v18 ganha tudo isto na
  // migração derivado do pop/soldados existentes, sem perder nada.
  people: Person[];
  soldierRanks: SoldierRanks;
  scouts: Scout[];
  thiefEvent: ThiefEvent | null;
  caveState: Record<string, CaveStateEntry>;
  seasonSummary: SeasonSummary | null;
  seasonCounters?: SeasonCounters;
  poisDiscovered?: string[]; // POIs avistados aguardando expedição
  thiefCooldownUntil?: number; // totalDays até o próximo ladrão poder tentar
  lastFoodComplaintDay?: number;
  lastFloodWarnDay?: number;
  soldierTraining?: number; // fração acumulada de promoção de patente
  demographicCarry?: { births: number; deaths: number }; // amostra > teto
  // Mundo infinito + geopolítica (v20, formato limpo): só chunks
  // explorados/reivindicados entram no save; o resto é regerado da seed.
  geo?: GeoState;
  exploredChunks?: Record<string, { day: number; settlement?: string; biome?: string }>;
  rng: number;
}

export interface Waypoint {
  id: string; name: string; x: number; y: number; color: string;
}
export interface Drawing {
  id: string; kind: "estrada" | "cerca" | "praca";
  points: [number, number][]; length: number;
  bridges?: number; // quantas mini pontes de madeira a estrada tem sobre a água
}
export interface Caravan {
  id: string; drawingId: string; progress: number; // 0..1 ao longo da estrada
  cargo: number; // ouro que ela entrega ao chegar
  escort: boolean; robbed: boolean; name: string;
}
export interface Disaster {
  kind: "incendio" | "doenca" | "enchente";
  x: number; y: number; daysLeft: number; severity: number; // 1..3
  buildingId?: string;
}
export const DISASTER_LABELS: Record<Disaster["kind"], { name: string; help: string }> = {
  incendio: { name: "Incêndio", help: "Casas coladas espalham o fogo. Poço perto e baldes salvam o bairro." },
  doenca: { name: "Surto de doença", help: "Superlotação alimenta o surto. Hospital e remédios seguram as mortes." },
  enchente: { name: "Enchente do rio", help: "A água invadiu a margem. Sacos de areia (madeira e pedra) contêm o rio." },
};
export const FESTIVALS: Record<string, { name: string; desc: string }> = {
  feira: { name: "Feira da Primavera", desc: "Barracas, sementes e música: o povo planta com o coração leve." },
  solsticio: { name: "Festa do Solstício", desc: "O dia mais longo do ano, celebrado antes que o sol moribundo aperte." },
  colheita: { name: "Festa da Colheita", desc: "Mesas na praça com o melhor do celeiro: o ano valeu a pena." },
  fogueira: { name: "Fogueira do Inverno", desc: "Fogo alto, sopa quente e histórias: ninguém passa o frio sozinho." },
};
export interface ContinentState { relation: number; route: boolean; stability: number; wealth: number }
export interface Shipment {
  continentId: string; kind: "export" | "import"; resId: string;
  qty: number; gold: number; daysLeft: number; daysTotal: number;
}

export type JobId = "agricultores" | "lenhadores" | "mineiros" | "construtores" | "ferreiros" | "escribas" | "sacerdotes" | "comerciantes" | "vaqueiros" | "pescadores";
export const JOB_LABELS: Record<JobId, string> = {
  agricultores: "Agricultores", lenhadores: "Lenhadores", mineiros: "Mineiros",
  construtores: "Construtores", ferreiros: "Ferreiros", escribas: "Escribas", sacerdotes: "Sacerdotes", comerciantes: "Comerciantes",
  vaqueiros: "Vaqueiros", pescadores: "Pescadores",
};
export const JOB_HINTS: Record<JobId, string> = {
  agricultores: "Plantam, cuidam e colhem os campos",
  lenhadores: "Cortam madeira só até a meta de reserva do estoque",
  mineiros: "Quebram rochas e veios: pedra, carvão e minérios até a meta",
  construtores: "Levantam as obras da capital",
  ferreiros: "Fundem minério e produzem ferramentas e armaduras na forja",
  escribas: "Pesquisam tecnologia na biblioteca",
  sacerdotes: "Sustentam a esperança no templo",
  comerciantes: "Geram ouro no mercado e no porto",
  vaqueiros: "Capturam e conduzem animais ao cercado; cuidam do rebanho: leite, lã, crias e estrume",
  pescadores: "Redes no rio, no lago e no mar: comida todo dia",
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
// Comida por aldeão/dia (ração normal): 26 aldeões comem ~2,1/dia e um
// hectare bom rende ~3,3/dia de média no ciclo — campo importa desde o
// começo e o inverno pede estoque de verdade, sem fome instantânea.
export const FOOD_PER_POP_DAY = 0.08;
export function rand(s: GameState): number {
  s.rng = (s.rng + 0x6d2b79f5) >>> 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (s: GameState, lo: number, hi: number) => Math.floor(lo + rand(s) * (hi - lo + 1));
const pick = <T,>(s: GameState, arr: T[]): T | undefined => arr[Math.floor(rand(s) * arr.length)];

export const dateLabel = (s: GameState) => `${SEASONS[s.season]} do ano ${s.year}, dia ${s.day + 1}`;
export const hasLaw = (s: GameState, id: string) => s.laws.includes(id);
export const hasTech = (s: GameState, id: string) => s.techs.includes(id);
export const buildingCount = (s: GameState, type: string) =>
  s.buildings.filter((b) => b.type === type && b.built >= 1).length;
// Moradia: barracas do acampamento + casas construídas pelo jogador +
// infraestrutura de cada etapa (ruas, poços, bairros) + aldeias fundadas.
export const housingCap = (s: GameState) =>
  [36, 64, 110, 180, 280, 420][s.tier ?? 0]! +
  s.buildings.filter((b) => b.type === "casa" && b.built >= 1)
    .reduce((a, b) => a + [0, 25, 42, 60][b.level ?? 1]!, 0) +
  s.villages.length * 40;
// População se chama aldeões (1 aldeão, 26 aldeões) em toda a interface.
export const aldeoes = (n: number): string => n === 1 ? "1 aldeão" : `${n} aldeões`;
// Abrigo da noite: quem não tem casa própria dorme DENTRO da Casa
// Central — capacidade por nível cobre o acampamento inicial inteiro
// (26 aldeões) com folga. Passou da capacidade, o excedente usa
// taverna/celeiro se existirem; ninguém dorme no relento.
export const centralShelterCap = (s: GameState): number =>
  [36, 64, 110, 180, 280, 420][s.tier ?? 0] ?? 36;
export const houseShelterCap = (s: GameState): number =>
  s.buildings.filter((b) => b.type === "casa" && b.built >= 1)
    .reduce((a, b) => a + ([0, 25, 42, 60][b.level ?? 1] ?? 25), 0) +
  s.villages.length * 40;
export interface ShelterInfo {
  homeless: number; centralCap: number; tavernCap: number; barnCap: number;
  overflow: number; // sem vaga em casa, Central, taverna nem celeiro
}
export function shelterInfo(s: GameState): ShelterInfo {
  const homeless = Math.max(0, s.pop - houseShelterCap(s));
  const centralCap = centralShelterCap(s);
  const tavernCap = buildingCount(s, "taverna") * 30;
  const barnCap = buildingCount(s, "celeiro") * 20;
  return {
    homeless, centralCap, tavernCap, barnCap,
    overflow: Math.max(0, homeless - centralCap - tavernCap - barnCap),
  };
}
// ------------------------------------------------- cercados e rebanho
// Regra do Richard: animal doméstico só existe DENTRO de cercado.
// Cercado é (a) curral construído (built>=1) ou (b) cerca desenhada
// FECHADA. Pastagem sozinha NÃO é cercado (só alimenta quem já está
// dentro), cerca aberta não segura nada e não há capacidade "de graça"
// do acampamento. Sem cercado: herdCap 0, herdTotal 0, produção zero —
// o que sobra fica em herdsWaiting, aguardando vaga, sem aparecer no
// mapa. Vaqueiros conduzem os aguardando primeiro e depois capturam
// animais selvagens aos poucos até lotar (ver tick de pecuária).
export interface Enclosure {
  id: string; x: number; y: number; w: number; h: number; cap: number;
  source: "curral" | "cerca"; points?: [number, number][];
}
// Curral pronto: retângulo generoso ao redor da obra, 70 cabeças.
export const CURRAL_CAP = 70;
const CURRAL_W = 184, CURRAL_H = 132;
// Cerca fechada: critério robusto para dedo/mouse impreciso.
// - o traço precisa ter área de verdade: shoelace >= 3600 (60×60) e
//   caixa envolvente >= 40×40 (um quadrado da grade de construção);
// - fecha se a ponta final chega a até 64 unidades da inicial (e a
//   folga é no máximo 1/4 do perímetro, para um "U" aberto não contar);
// - ou se o traço se cruza/volta sobre si mesmo fechando um laço com
//   área mínima (passou do ponto de partida desenhando o contorno) —
//   vale o laço, não o rabo que sobrou.
// Capacidade proporcional à área cercada: ~1 cabeça a cada 900 de área,
// entre 4 e 90 (cerca de 200×160 ≈ 36 cabeças; curral continua melhor).
export const FENCE_MIN_AREA = 3600;
export const FENCE_CLOSE_GAP = 64;
function polygonArea(pts: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!, [x2, y2] = pts[(i + 1) % pts.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}
function segCross(
  a: [number, number], b: [number, number],
  c: [number, number], d: [number, number],
): [number, number] | null {
  const r: [number, number] = [b[0] - a[0], b[1] - a[1]];
  const t: [number, number] = [d[0] - c[0], d[1] - c[1]];
  const den = r[0] * t[1] - r[1] * t[0];
  if (Math.abs(den) < 1e-9) return null;
  const u = ((c[0] - a[0]) * t[1] - (c[1] - a[1]) * t[0]) / den;
  const v = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  if (u < 0 || u > 1 || v < 0 || v > 1) return null;
  return [a[0] + r[0] * u, a[1] + r[1] * u];
}
// Devolve o polígono fechado de um traço de cerca, ou null se aberto.
function closedFencePolygon(points: [number, number][]): [number, number][] | null {
  // limpa pontos repetidos/colados do arraste
  const pts: [number, number][] = [];
  for (const p of points) {
    const last = pts[pts.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 3) pts.push([p[0], p[1]]);
  }
  if (pts.length < 4) return null;
  // traço longo de dedo: amostra para a detecção não virar O(n²) pesado
  // quando enclosuresOf é chamado a cada quadro pela interface
  let sampled = pts;
  if (pts.length > 180) {
    const stride = Math.ceil(pts.length / 180);
    sampled = pts.filter((_, i) => i % stride === 0);
    if (sampled[sampled.length - 1] !== pts[pts.length - 1]) sampled.push(pts[pts.length - 1]!);
  }
  const ring = sampled;
  let perimeter = 0;
  for (let i = 0; i + 1 < ring.length; i++) {
    perimeter += Math.hypot(ring[i + 1]![0] - ring[i]![0], ring[i + 1]![1] - ring[i]![1]);
  }
  const first = ring[0]!, last = ring[ring.length - 1]!;
  const gap = Math.hypot(last[0] - first[0], last[1] - first[1]);
  const candidates: [number, number][][] = [];
  if (gap <= FENCE_CLOSE_GAP && gap <= perimeter / 4) {
    // caminho comum (fechou o contorno): sem varrer cruzamentos
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    if (Math.max(...xs) - Math.min(...xs) >= 40 && Math.max(...ys) - Math.min(...ys) >= 40
      && polygonArea(ring) >= FENCE_MIN_AREA) return ring;
  }
  // laço por cruzamento: segmento novo corta um trecho antigo e fecha área
  for (let j = 3; j + 1 < ring.length; j++) {
    for (let i = 0; i + 2 < j; i++) {
      const hit = segCross(ring[i]!, ring[i + 1]!, ring[j]!, ring[j + 1]!);
      if (hit) candidates.push([hit, ...ring.slice(i + 1, j + 1)]);
    }
  }
  // laço por retorno: a ponta final encosta num ponto antigo do traço
  for (let i = 1; i + 3 < ring.length; i++) {
    if (Math.hypot(last[0] - ring[i]![0], last[1] - ring[i]![1]) <= FENCE_CLOSE_GAP) {
      candidates.push(ring.slice(i));
    }
  }
  let best: [number, number][] | null = null;
  let bestArea = 0;
  for (const cand of candidates) {
    if (cand.length < 3) continue;
    const xs = cand.map((p) => p[0]), ys = cand.map((p) => p[1]);
    if (Math.max(...xs) - Math.min(...xs) < 40 || Math.max(...ys) - Math.min(...ys) < 40) continue;
    const area = polygonArea(cand);
    if (area >= FENCE_MIN_AREA && area > bestArea) { best = cand; bestArea = area; }
  }
  return best;
}
export function enclosuresOf(s: GameState): Enclosure[] {
  const out: Enclosure[] = [];
  for (const b of s.buildings ?? []) {
    if (b.type !== "curral" || b.built < 1) continue;
    out.push({
      id: `curral:${b.slotId}`,
      x: Math.round(b.x - CURRAL_W / 2), y: Math.round(b.y - CURRAL_H / 2),
      w: CURRAL_W, h: CURRAL_H, cap: CURRAL_CAP, source: "curral",
    });
  }
  for (const d of s.drawings ?? []) {
    if (d.kind !== "cerca") continue;
    const poly = closedFencePolygon(d.points ?? []);
    if (!poly) continue;
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    out.push({
      id: `cerca:${d.id}`,
      x: Math.round(x), y: Math.round(y),
      w: Math.round(Math.max(...xs) - x), h: Math.round(Math.max(...ys) - y),
      cap: clamp(Math.round(polygonArea(poly) / 900), 4, 90),
      source: "cerca", points: poly,
    });
  }
  return out;
}
// Só o rebanho dentro de cercado conta como rebanho do reino.
export const herdTotal = (s: GameState) =>
  Object.values(s.herds ?? {}).reduce((a, b) => a + (Number.isFinite(b) ? Math.max(0, b) : 0), 0);
export const herdWaitingTotal = (s: GameState) =>
  Object.values(s.herdsWaiting ?? {}).reduce((a, b) => a + (Number.isFinite(b) ? Math.max(0, b) : 0), 0);
export const drawingLength = (s: GameState, kind: Drawing["kind"]) =>
  (s.drawings ?? []).filter((d) => d.kind === kind).reduce((a, d) => a + d.length, 0);
// Capacidade = soma dos cercados. Sem cercado, zero — sem exceção.
export const herdCap = (s: GameState) =>
  enclosuresOf(s).reduce((a, e) => a + e.cap, 0);
// Garante os dois registros saneados (chaves de todos os animais, sem
// NaN/negativo) e devolve o excedente acima da capacidade para
// herdsWaiting, proporcionalmente entre as espécies — nada se perde,
// só sai do mapa até haver cercado com vaga. Idempotente: chamar na
// migração, no tick, ao demolir curral e ao apagar cerca.
export function reconcileHerds(s: GameState): number {
  if (!s.herds || typeof s.herds !== "object") s.herds = {};
  if (!s.herdsWaiting || typeof s.herdsWaiting !== "object") s.herdsWaiting = {};
  for (const def of ANIMALS) {
    const h = s.herds[def.id], w = s.herdsWaiting[def.id];
    s.herds[def.id] = typeof h === "number" && Number.isFinite(h) ? Math.max(0, h) : 0;
    s.herdsWaiting[def.id] = typeof w === "number" && Number.isFinite(w) ? Math.max(0, w) : 0;
  }
  const total = herdTotal(s), cap = herdCap(s);
  if (total <= cap || total <= 0) return 0;
  const keep = cap / total;
  let moved = 0;
  for (const def of ANIMALS) {
    const excess = (s.herds[def.id] ?? 0) * (1 - keep);
    if (excess <= 0) continue;
    s.herds[def.id] = (s.herds[def.id] ?? 0) - excess;
    s.herdsWaiting[def.id] = (s.herdsWaiting[def.id] ?? 0) + excess;
    moved += excess;
  }
  return moved;
}
export const foodCap = (s: GameState) => 260 + buildingCount(s, "celeiro") * 520 + s.villages.length * 80;
// Estoque físico: madeira/pedra/ferro/sementes ocupam lugar. Sem armazém,
// o excedente fica na chuva e se perde — construir estoque é parte do jogo.
export const storageCap = (s: GameState) =>
  240 + buildingCount(s, "armazem") * 520 + buildingCount(s, "celeiro") * 90 +
  buildingCount(s, "patio") * 140 + buildingCount(s, "fazenda-galpao") * 180 +
  (s.tier ?? 0) * 60; // galpão guarda sementes e ferramentas dos campos
export const waterCap = (s: GameState) => (hasTech(s, "cisterna2") ? 150 : 100) + buildingCount(s, "poco") * 18 + (s.tier ?? 0) * 10;
// Água de chuva guardada: barris do acampamento + barris construídos +
// cisternas de captação. Enche quando chove, segura o povo na seca.
export const rainReserveCap = (s: GameState) =>
  12 + buildingCount(s, "barril-chuva") * 14 + buildingCount(s, "cisterna-chuva") * 70 + (s.tier ?? 0) * 4;
export const firewoodCap = (s: GameState) => 120 + buildingCount(s, "armazem") * 160 + buildingCount(s, "patio") * 60;
export const soldierCap = (s: GameState) =>
  buildingCount(s, "quartel") * 25 + buildingCount(s, "centro-treinamento") * 18
  + buildingCount(s, "portao-muralha") * 8 + (s.tier >= 2 ? 6 : 0);
export const workforce = (s: GameState) =>
  Math.floor(s.pop * (hasLaw(s, "infantil") ? 0.72 : 0.62));
export const employed = (s: GameState) =>
  Object.values(s.jobs).reduce((a, b) => a + b, 0) + s.soldiers;
export const idleWorkers = (s: GameState) => Math.max(0, workforce(s) - employed(s));
export const hasSpecialist = (s: GameState, id: string) => s.specialists.includes(id);

// ------------------------------------------------- distância e logística
// Perto da Casa Central (ou de um depósito), aldeão trabalha e constrói
// sem estrada: é o quintal do povoado. Longe, material e produção regular
// pedem estrada CONECTADA à rede — estrada solta no meio do nada não
// abastece ninguém. Pátio/armazém ligado à rede cria raio próprio.
export const CENTRAL_SUPPLY_RADIUS = 350;
export const DEPOT_SUPPLY_RADIUS: Record<string, number> = {
  patio: 310, armazem: 280, lenhadora: 250, serraria: 230, celeiro: 220,
  "fazenda-galpao": 260, fundicao: 240,
};
export interface SupplySource { x: number; y: number; r: number; name: string; central: boolean }
function distToSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}
export function distToRoads(s: GameState, x: number, y: number, onlyIds?: Set<string>): number {
  let best = Infinity;
  for (const d of s.drawings ?? []) {
    if (d.kind !== "estrada") continue;
    if (onlyIds && !onlyIds.has(d.id)) continue;
    for (let i = 0; i + 1 < d.points.length; i++) {
      const a = d.points[i]!, b = d.points[i + 1]!;
      const dist = distToSeg(x, y, a[0], a[1], b[0], b[1]);
      if (dist < best) best = dist;
    }
  }
  return best;
}
// Quais estradas fazem parte da rede: as que tocam o raio da Casa Central
// ou encostam numa estrada que já faz parte (cruzamento/encaixe). Ponte
// mantém a regra: estrada com ponte conectada abastece a outra margem.
export function connectedRoadIds(s: GameState): Set<string> {
  const roads = (s.drawings ?? []).filter((d) => d.kind === "estrada");
  const connected = new Set<string>();
  const touchesCentral = (d: Drawing) =>
    d.points.some(([x, y]) => Math.hypot(x - CAPITAL.x, y - CAPITAL.y) <= CENTRAL_SUPPLY_RADIUS + (s.tier ?? 0) * 25);
  for (const d of roads) if (touchesCentral(d)) connected.add(d.id);
  let grew = true;
  while (grew) {
    grew = false;
    for (const d of roads) {
      if (connected.has(d.id)) continue;
      const near = d.points.some(([x, y]) => distToRoads(s, x, y, connected) <= 30);
      if (near) { connected.add(d.id); grew = true; }
    }
  }
  return connected;
}
export function supplySources(s: GameState): SupplySource[] {
  const out: SupplySource[] = [{
    x: CAPITAL.x, y: CAPITAL.y,
    r: CENTRAL_SUPPLY_RADIUS + (s.tier ?? 0) * 25,
    name: "Casa Central", central: true,
  }];
  const connected = connectedRoadIds(s);
  // aldeia fundada em região abastece o próprio entorno, como uma
  // Casa Central menor: ninguém funda aldeia para ficar sem material
  for (const id of s.villages ?? []) {
    const region = activeRegions().find((r) => r.id === id);
    if (region) out.push({ x: region.x, y: region.y, r: 300, name: region.name, central: false });
  }
  for (const b of s.buildings) {
    if (b.built < 1) continue;
    const r = DEPOT_SUPPLY_RADIUS[b.type];
    if (!r) continue;
    // depósito só vira fonte se ele mesmo está abastecido: dentro do raio
    // da Central ou encostado numa estrada da rede
    const fed = Math.hypot(b.x - CAPITAL.x, b.y - CAPITAL.y) <= out[0]!.r
      || distToRoads(s, b.x, b.y, connected) <= 78;
    if (fed) out.push({ x: b.x, y: b.y, r, name: buildingById(b.type)?.name ?? b.type, central: false });
  }
  return out;
}
export interface SupplyStatus { ok: boolean; via: string; distCentral: number }
export function supplyStatus(s: GameState, x: number, y: number): SupplyStatus {
  const distCentral = Math.hypot(x - CAPITAL.x, y - CAPITAL.y);
  for (const src of supplySources(s)) {
    if (Math.hypot(x - src.x, y - src.y) <= src.r) {
      return { ok: true, via: src.central ? "perto da Casa Central" : `perto de ${src.name.toLowerCase()}`, distCentral };
    }
  }
  const connected = connectedRoadIds(s);
  if (connected.size > 0 && distToRoads(s, x, y, connected) <= 78) {
    return { ok: true, via: "estrada conectada à Casa Central", distCentral };
  }
  return { ok: false, via: "", distCentral };
}
export const isSupplied = (s: GameState, x: number, y: number) => supplyStatus(s, x, y).ok;
export function supplyBlockMessage(s: GameState, x: number, y: number, what: string): string {
  const st = supplyStatus(s, x, y);
  return `Longe demais para ${what} sem caminho: são ${Math.round(st.distCentral)} passos da Casa Central e o raio de abastecimento dela é ${CENTRAL_SUPPLY_RADIUS + (s.tier ?? 0) * 25}. Desenhe uma estrada ligada à Casa Central até aqui (camada Logística, tecla L, mostra o raio e a rede) ou construa um pátio de armazenamento no caminho.`;
}
// Quantas obras de um tipo estão abastecidas (bônus de produção só conta
// obra ligada à rede; obra antiga longe continua de pé, só rende menos).
export function suppliedCount(s: GameState, type: string): number {
  return s.buildings.filter((b) => b.type === type && b.built >= 1 && isSupplied(s, b.x, b.y)).length;
}
export function logisticsSummary(s: GameState): { supplied: number; total: number; roadsConnected: number; roadsTotal: number } {
  const built = s.buildings.filter((b) => b.built >= 1);
  const roads = (s.drawings ?? []).filter((d) => d.kind === "estrada");
  return {
    supplied: built.filter((b) => isSupplied(s, b.x, b.y)).length,
    total: built.length,
    roadsConnected: connectedRoadIds(s).size,
    roadsTotal: roads.length,
  };
}

// ------------------------------------------------------- floresta viva
// Muda só nasce onde cabe: espaçamento mínimo de qualquer árvore/muda,
// teto de densidade por chunk de 320, e nunca em estrada, campo, obra,
// praça, clareira ou água. É a trava contra supercondensação.
export function saplingSpotOk(
  s: GameState, x: number, y: number,
  existingTrees: { x: number; y: number }[] = [],
): boolean {
  if (isWaterAt(x, y, 10)) return false;
  if (Math.hypot(x - CAPITAL.x, y - CAPITAL.y) < 96) return false;
  if (s.fields.some((f) => x > f.x - 14 && x < f.x + f.w + 14 && y > f.y - 14 && y < f.y + f.h + 14)) return false;
  if (s.buildings.some((b) => Math.hypot(b.x - x, b.y - y) < 44)) return false;
  if ((s.clearings ?? []).some((r) => x > r.x - 6 && x < r.x + r.w + 6 && y > r.y - 6 && y < r.y + r.h + 6)) return false;
  for (const d of s.drawings ?? []) {
    if (d.kind === "praca") {
      const a = d.points[0]!, b = d.points[d.points.length - 1]!;
      if (x >= Math.min(a[0], b[0]) - 8 && x <= Math.max(a[0], b[0]) + 8
        && y >= Math.min(a[1], b[1]) - 8 && y <= Math.max(a[1], b[1]) + 8) return false;
    } else if (d.kind === "estrada") {
      for (let i = 0; i + 1 < d.points.length; i++) {
        const a = d.points[i]!, b = d.points[i + 1]!;
        if (distToSeg(x, y, a[0], a[1], b[0], b[1]) < 26) return false;
      }
    }
  }
  const near = (px: number, py: number) => Math.hypot(px - x, py - y) < TREE_MIN_SPACING;
  if (existingTrees.some((t) => near(t.x, t.y))) return false;
  if ((s.saplings ?? []).some((t) => near(t.x, t.y))) return false;
  if ((s.plantedTrees ?? []).some((t) => near(t.x, t.y))) return false;
  // teto por chunk: mata plantada + mudas nunca passam do limite local
  const cx = Math.floor((x + WORLD_OX) / 320), cy = Math.floor((y + WORLD_OY) / 320);
  const inChunk = (px: number, py: number) =>
    Math.floor((px + WORLD_OX) / 320) === cx && Math.floor((py + WORLD_OY) / 320) === cy;
  const local = (s.saplings ?? []).filter((t) => inChunk(t.x, t.y)).length
    + (s.plantedTrees ?? []).filter((t) => inChunk(t.x, t.y)).length;
  if (local >= 26) return false;
  return true;
}
// Procura um lugar válido perto do ponto (anéis crescentes, ângulos
// dourados determinísticos): a muda não precisa nascer no mesmo buraco.
export function findSaplingSpot(
  s: GameState, x: number, y: number,
  existingTrees: { x: number; y: number }[] = [],
): { x: number; y: number } | null {
  if ((s.saplings?.length ?? 0) >= SAPLING_CAP) return null;
  for (let ring = 0; ring < 9; ring++) {
    const radius = 34 + ring * 17;
    const steps = 10 + ring * 3;
    for (let i = 0; i < steps; i++) {
      const ang = i * 2.39996 + ring * 0.7; // ângulo dourado: espalha sem repetir
      const px = Math.round(x + Math.cos(ang) * radius);
      const py = Math.round(y + Math.sin(ang) * radius * 0.92);
      if (saplingSpotOk(s, px, py, existingTrees)) return { x: px, y: py };
    }
  }
  return null;
}
export function plantSapling(
  s: GameState, x: number, y: number, pine: boolean, v: number,
  existingTrees: { x: number; y: number }[] = [],
): Sapling | null {
  const spot = findSaplingSpot(s, x, y, existingTrees);
  if (!spot) return null;
  if (!Array.isArray(s.saplings)) s.saplings = [];
  const sapling: Sapling = { x: spot.x, y: spot.y, ageDays: 0, pine, v };
  s.saplings.push(sapling);
  s.stats.treesPlanted = (s.stats.treesPlanted ?? 0) + 1;
  return sapling;
}
export function setForestMode(s: GameState, mode: ForestMode): string {
  s.forestMode = mode;
  const def = FOREST_MODES.find((m) => m.id === mode);
  chronicle(s, `Manejo da mata: ${def?.name.toLowerCase()}. ${def?.desc}`, "reino");
  return `Manejo da mata: ${def?.name}. ${def?.desc}`;
}

// ------------------------------------------------- demanda e reservas
// O coração do balanceamento: extrair é responder a uma necessidade
// (meta de reserva + material reservado pela fila da forja), não um
// reflexo. Estoque cheio => lenhador não derruba, mineiro não quebra.
export function autoReserveTargets(s: GameState): ReserveTargets {
  const tier = s.tier ?? 0;
  const cap = storageCap(s);
  return {
    madeira: Math.min(cap, 200 + tier * 130 + Math.round(s.pop * 0.6)),
    pedra: Math.min(cap, 120 + tier * 110 + Math.round(s.pop * 0.4)),
    lenha: Math.min(firewoodCap(s), 60 + tier * 30 + Math.round(s.pop * 0.35)),
    carvao: 24 + tier * 26,
    minerioFerro: 20 + tier * 24,
    minerioCobre: 10 + tier * 14,
  };
}
export function reserveTargets(s: GameState): ReserveTargets {
  return s.reserveTargets ?? autoReserveTargets(s);
}
export function setReserveTarget(s: GameState, key: keyof ReserveTargets, value: number): string {
  const cur = { ...reserveTargets(s) };
  cur[key] = clamp(Math.round(value), 0, 4000);
  s.reserveTargets = cur;
  const names: Record<keyof ReserveTargets, string> = {
    madeira: "madeira", pedra: "pedra", lenha: "lenha", carvao: "carvão",
    minerioFerro: "minério de ferro", minerioCobre: "minério de cobre",
  };
  return cur[key] === 0
    ? `Meta de ${names[key]} zerada: ninguém extrai ${names[key]} até você pedir de novo.`
    : `Meta de reserva de ${names[key]}: ${cur[key]}. A extração para ao atingir a meta.`;
}
export function resetReserveTargets(s: GameState): string {
  s.reserveTargets = null;
  return "Metas de reserva automáticas: crescem com a etapa e a população do reino.";
}
// Material já comprometido pela fila da forja (não conta duas vezes).
export function forgeReserved(s: GameState): Required<ForgeCost> {
  const out: Required<ForgeCost> = {
    minerioFerro: 0, minerioCobre: 0, minerioOuro: 0, minerioEstanho: 0,
    minerioNiquel: 0, minerioPrata: 0, minerioPlatina: 0, esmeralda: 0, diamante: 0,
    barraFerro: 0, barraCobre: 0, barraAco: 0, barraBronze: 0, barraPrata: 0,
    barraPlatina: 0, barraOuro: 0,
    carvao: 0, lenha: 0, madeira: 0, pedra: 0, couro: 0,
  };
  for (const order of s.forgeQueue ?? []) {
    const cost = forgeRecipe(order.item, order.tier).cost;
    const units = Math.max(0, order.qty - (order.started ? 1 : 0));
    for (const k of Object.keys(out) as (keyof ForgeCost)[]) {
      out[k] += (cost[k] ?? 0) * units;
    }
  }
  return out;
}
export interface DemandLine { stock: number; target: number; reserved: number; need: number; active: boolean }
export interface ExtractionDemand {
  madeira: DemandLine; pedra: DemandLine; lenha: DemandLine;
  carvao: DemandLine; minerioFerro: DemandLine; minerioCobre: DemandLine;
}
export function extractionDemand(s: GameState): ExtractionDemand {
  const t = reserveTargets(s);
  const r = forgeReserved(s);
  const line = (stock: number, target: number, reserved: number): DemandLine => {
    const need = Math.max(0, target + reserved - stock);
    return { stock: Math.floor(stock), target, reserved, need: Math.ceil(need), active: need > 0.5 };
  };
  return {
    madeira: line(s.wood, t.madeira, r.madeira),
    pedra: line(s.stone, t.pedra, r.pedra),
    lenha: line(s.firewood ?? 0, t.lenha, r.lenha),
    carvao: line(s.goods.carvao ?? 0, t.carvao, r.carvao),
    minerioFerro: line(s.ores?.ferro ?? 0, t.minerioFerro, r.minerioFerro),
    minerioCobre: line(s.ores?.cobre ?? 0, t.minerioCobre, r.minerioCobre),
  };
}
// Previsão simples: em quantos dias falta (ou sobra) no ritmo recente.
export function resourceForecast(s: GameState, key: string, stock: number): string {
  const delta = s.resourceDelta?.[key] ?? 0;
  if (Math.abs(delta) < 0.05) return "estável no ritmo atual";
  if (delta > 0) return `subindo ~${delta.toFixed(1)}/dia`;
  const days = Math.floor(stock / Math.max(0.05, -delta));
  return days <= 0 ? "acabando agora" : `descendo ~${Math.abs(delta).toFixed(1)}/dia · dura ~${days} dias`;
}


// ------------------------------------------------- estoque de minérios
// oreStock é a leitura unificada dos 15 minérios. Ferro/cobre/ouro
// espelham o s.ores legado e carvão espelha goods.carvao, porque a forja
// e o armazém antigos leem esses campos: creditar/vender/consumir mexe
// nos dois lados e syncOreStock reconcilia qualquer caminho antigo que
// tenha mexido só no legado. Os outros 11 minérios vivem só no oreStock;
// goods.gemas (mercadoria legada) não é apagado nem convertido.
export const emptyOreStock = (): Record<OreId, number> =>
  Object.fromEntries(ORE_DEFS.map((d) => [d.id, 0])) as Record<OreId, number>;
export function ensureOreState(s: GameState): void {
  if (!s.ores || typeof s.ores !== "object") s.ores = { ferro: 0, cobre: 0, ouro: 0 };
  if (!s.oreStock || typeof s.oreStock !== "object") s.oreStock = emptyOreStock();
  for (const def of ORE_DEFS) {
    const v = s.oreStock[def.id];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) s.oreStock[def.id] = 0;
  }
  if (!Array.isArray(s.cavesFound)) s.cavesFound = [];
  if (!Array.isArray(s.orePrestige)) s.orePrestige = [];
  if (!s.bars || typeof s.bars !== "object") {
    s.bars = { cobre: 0, aco: 0, ouro: 0, bronze: 0, prata: 0, platina: 0 };
  }
  for (const k of ["cobre", "aco", "ouro", "bronze", "prata", "platina"] as const) {
    if (typeof s.bars[k] !== "number" || !Number.isFinite(s.bars[k])) s.bars[k] = 0;
  }
}
// Espelhos legados mandam: se algum caminho antigo creditou só s.ores ou
// goods.carvao, o oreStock acompanha (nunca o contrário, para não apagar
// ganho legado). Quem credita pelo caminho novo usa creditOre, que mexe
// nos dois lados de uma vez.
export function syncOreStock(s: GameState): void {
  ensureOreState(s);
  s.oreStock.ferro = Math.max(0, s.ores.ferro ?? 0);
  s.oreStock.cobre = Math.max(0, s.ores.cobre ?? 0);
  s.oreStock.ouro = Math.max(0, s.ores.ouro ?? 0);
  s.oreStock.carvao = Math.max(0, s.goods?.carvao ?? 0);
}
const GEM_ORES: OreId[] = ["ametista", "topazio", "rubi", "esmeralda", "diamante"];
// Credita minério extraído/comprado: oreStock + espelho legado, e a
// primeira esmeralda/diamante inteira vira prestígio (esperança + crônica).
export function creditOre(s: GameState, oreId: OreId, qty: number, msgs?: string[]): void {
  if (qty <= 0) return;
  ensureOreState(s);
  const before = s.oreStock[oreId] ?? 0;
  s.oreStock[oreId] = before + qty;
  if (oreId === "ferro" || oreId === "cobre" || oreId === "ouro") s.ores[oreId] += qty;
  if (oreId === "carvao") addGood(s, "carvao", qty);
  if ((oreId === "esmeralda" || oreId === "diamante")
    && before < 1 && s.oreStock[oreId] >= 1 && !s.orePrestige.includes(oreId)) {
    s.orePrestige.push(oreId);
    const def = oreDef(oreId);
    applyEffects(s, { hope: oreId === "diamante" ? 8 : 4 });
    chronicle(s, oreId === "diamante"
      ? `Um diamante saiu da caverna para a luz do dia: ${s.kingdomName} entrou para as lendas dos mineiros.`
      : `A primeira esmeralda das alturas chegou ao estoque: verde como o reino que o povo sonha.`, "reino");
    msgs?.push(oreId === "diamante"
      ? `💎 Diamante! A pedra da caverna vale ~${def.price} ouro — e o renome não tem preço.`
      : `💚 Esmeralda! A gema verde da montanha vale ~${def.price} ouro no mercado.`);
  }
}
// Por que um minério ainda não pode ser extraído (null = liberado).
// A seleção do veio e a marcação usam isto para explicar ao jogador.
export function oreGateNote(s: GameState, oreId: OreId): string | null {
  const def = oreDef(oreId);
  const tier = s.tier ?? 0;
  if (tier < def.minTier) {
    return `${def.name} só pode ser extraído a partir de ${TIERS[def.minTier]?.name ?? "etapa maior"} (o povoado ainda é ${TIERS[tier]?.name ?? "Acampamento"}): cresça a Casa Central primeiro.`;
  }
  if (oreId === "diamante" && !(s.cavesFound?.length > 0)) {
    return "Diamante só existe dentro de caverna: descubra uma entrada em montanha ou colina rochosa explorando o mapa.";
  }
  return null;
}
// Um veio concreto pode ser trabalhado agora? (etapa + caverna descoberta)
export function nodeExtractable(s: GameState, node: ResourceNode): boolean {
  if (!node.ore) return true;
  if ((s.tier ?? 0) < oreDef(node.ore).minTier) return false;
  if (node.caveId && !(s.cavesFound ?? []).includes(node.caveId)) return false;
  return true;
}
// Vende minério bruto no mercado pelo preço da tabela (joalheria valoriza
// gema lapidada em +25%). Precisa de mercado pronto (Aldeia em diante) ou
// porto: sem balcão, minério é só pedra bonita no estoque.
export function sellOre(s: GameState, oreId: OreId, qty: number): string {
  syncOreStock(s);
  const def = oreDef(oreId);
  if (buildingCount(s, "mercado") + buildingCount(s, "porto") === 0) {
    return `Sem mercado não há quem compre ${def.name.toLowerCase()}: vire Aldeia e construa o Mercado primeiro.`;
  }
  const have = Math.floor(s.oreStock[oreId] ?? 0);
  const sell = Math.min(have, Math.floor(qty));
  if (sell <= 0) return `Não há ${def.name.toLowerCase()} no estoque para vender (tem ${have}).`;
  const gemBonus = GEM_ORES.includes(oreId) && buildingCount(s, "joalheria") > 0 ? 1.25 : 1;
  const unit = Math.round(def.price * gemBonus * 10) / 10;
  const gain = Math.round(sell * unit);
  s.oreStock[oreId] -= sell;
  if (oreId === "ferro" || oreId === "cobre" || oreId === "ouro") {
    s.ores[oreId] = Math.max(0, s.ores[oreId] - sell);
  }
  if (oreId === "carvao") s.goods.carvao = Math.max(0, (s.goods.carvao ?? 0) - sell);
  s.gold += gain;
  s.stats.goodsSoldGold = (s.stats.goodsSoldGold ?? 0) + gain;
  s.stats.oresSoldGold = (s.stats.oresSoldGold ?? 0) + gain;
  if (gain >= 200) {
    chronicle(s, `Vendeu ${sell} de ${def.name.toLowerCase()} no mercado por ${gain} ouro: a montanha pagou a conta.`, "reino");
  }
  return `Vendeu ${sell}× ${def.name.toLowerCase()} a ${unit} ouro: +${gain} ouro${gemBonus > 1 ? " (lapidação da joalheria valorizou a gema)" : ""}. Restam ${Math.floor(s.oreStock[oreId])} no estoque.`;
}
// Galpão da fazenda cobre o ponto? (raio de apoio aos campos)
export const FARM_SHED_RADIUS = 300;
export function farmShedCovers(s: GameState, x: number, y: number): boolean {
  return (s.buildings ?? []).some((b) =>
    b.type === "fazenda-galpao" && b.built >= 1
    && Math.hypot(b.x - x, b.y - y) <= FARM_SHED_RADIUS);
}

// ------------------------------------------------- equipamentos
export function equipmentCoverage(s: GameState, kind: ToolKind, workers: number): number {
  const eq = s.equipment?.[kind];
  if (!eq || eq.count <= 0 || eq.tier <= 0) return 0;
  return clamp(eq.count / Math.max(1, workers), 0, 1);
}
// Multiplicador de velocidade do ofício com a ferramenta equipada:
// machado de aço na mão de todo lenhador = +42% de corte, por exemplo.
export function toolSpeedMult(s: GameState, kind: ToolKind, workers: number): number {
  const eq = s.equipment?.[kind];
  if (!eq || eq.tier <= 0 || workers <= 0) return 1;
  const perTier = kind === "foice" || kind === "martelo" ? 0.12 : 0.14;
  return 1 + equipmentCoverage(s, kind, workers) * eq.tier * perTier;
}
function wearEquipment(s: GameState, kind: ToolKind, workers: number, msgs: string[]) {
  const eq = s.equipment?.[kind];
  if (!eq || eq.count <= 0 || workers <= 0) return;
  eq.wear += (workers * 0.0016 * (eq.tier <= 1 ? 1.5 : eq.tier === 2 ? 1 : 0.7)) / Math.max(1, eq.count);
  if (eq.wear >= 1) {
    eq.count -= 1;
    eq.wear = eq.count > 0 ? 0.55 : 0;
    if (eq.count === 0) eq.tier = 0;
    msgs.push(`Uma ferramenta quebrou de tanto uso: ${TOOL_LABELS[kind].name.toLowerCase()} (${eq.count} restando). A forja repõe — ou encomende conserto antes.`);
  }
}

// ------------------------------------------------- forja do ferreiro
export function forgeReady(s: GameState): { ok: boolean; why: string } {
  if (buildingCount(s, "forja") + buildingCount(s, "ferraria") + buildingCount(s, "fundicao") > 0) return { ok: true, why: "" };
  if (buildingCount(s, "oficina") > 0) return { ok: true, why: "oficina" };
  return { ok: false, why: "Construa uma Forja do ferreiro (Aldeia) ou uma Oficina para produzir." };
}
function forgeCostAvailable(s: GameState, cost: ForgeCost): string | null {
  const falta: string[] = [];
  const check = (have: number, need: number | undefined, name: string) => {
    if (need && have < need) falta.push(`${need} ${name} (tem ${Math.floor(have)})`);
  };
  check(s.ores?.ferro ?? 0, cost.minerioFerro, "minério de ferro");
  check(s.ores?.cobre ?? 0, cost.minerioCobre, "minério de cobre");
  check(s.ores?.ouro ?? 0, cost.minerioOuro, "minério de ouro");
  syncOreStock(s);
  check(s.oreStock.estanho, cost.minerioEstanho, "minério de estanho");
  check(s.oreStock.niquel, cost.minerioNiquel, "minério de níquel");
  check(s.oreStock.prata, cost.minerioPrata, "minério de prata");
  check(s.oreStock.platina, cost.minerioPlatina, "minério de platina");
  check(s.oreStock.esmeralda, cost.esmeralda, "esmeralda");
  check(s.oreStock.diamante, cost.diamante, "diamante");
  check(s.bars?.bronze ?? 0, cost.barraBronze, "barra de bronze");
  check(s.bars?.prata ?? 0, cost.barraPrata, "barra de prata");
  check(s.bars?.platina ?? 0, cost.barraPlatina, "barra de platina");
  check(s.bars?.ouro ?? 0, cost.barraOuro, "barra de ouro");
  check(s.iron, cost.barraFerro, "barra de ferro");
  check(s.bars?.cobre ?? 0, cost.barraCobre, "barra de cobre");
  check(s.bars?.aco ?? 0, cost.barraAco, "barra de aço");
  // carvão pode ser substituído por lenha (3 lenhas = 1 carvão na forja)
  if (cost.carvao) {
    const carvao = s.goods.carvao ?? 0;
    if (carvao < cost.carvao && (s.firewood ?? 0) < (cost.carvao - carvao) * 3) {
      falta.push(`${cost.carvao} carvão ou ${(cost.carvao - Math.floor(carvao)) * 3} lenha`);
    }
  }
  check(s.firewood ?? 0, cost.lenha, "lenha");
  check(s.wood, cost.madeira, "madeira");
  check(s.stone, cost.pedra, "pedra");
  check(s.goods.couro ?? 0, cost.couro, "couro");
  return falta.length ? `Falta ${falta.join(", ")}` : null;
}
function payForgeCost(s: GameState, cost: ForgeCost) {
  ensureOreState(s);
  s.ores.ferro -= cost.minerioFerro ?? 0;
  s.ores.cobre -= cost.minerioCobre ?? 0;
  s.ores.ouro -= cost.minerioOuro ?? 0;
  s.oreStock.estanho -= cost.minerioEstanho ?? 0;
  s.oreStock.niquel -= cost.minerioNiquel ?? 0;
  s.oreStock.prata -= cost.minerioPrata ?? 0;
  s.oreStock.platina -= cost.minerioPlatina ?? 0;
  s.oreStock.esmeralda -= cost.esmeralda ?? 0;
  s.oreStock.diamante -= cost.diamante ?? 0;
  s.bars.bronze -= cost.barraBronze ?? 0;
  s.bars.prata -= cost.barraPrata ?? 0;
  s.bars.platina -= cost.barraPlatina ?? 0;
  s.bars.ouro -= cost.barraOuro ?? 0;
  // (sincronização dos espelhos no fim, depois do carvão)
  s.iron -= cost.barraFerro ?? 0;
  s.bars.cobre -= cost.barraCobre ?? 0;
  s.bars.aco -= cost.barraAco ?? 0;
  if (cost.carvao) {
    const fromCoal = Math.min(s.goods.carvao ?? 0, cost.carvao);
    s.goods.carvao = (s.goods.carvao ?? 0) - fromCoal;
    const rest = cost.carvao - fromCoal;
    if (rest > 0) s.firewood = Math.max(0, (s.firewood ?? 0) - rest * 3);
  }
  s.firewood = Math.max(0, (s.firewood ?? 0) - (cost.lenha ?? 0));
  s.wood -= cost.madeira ?? 0;
  s.stone -= cost.pedra ?? 0;
  s.goods.couro = Math.max(0, (s.goods.couro ?? 0) - (cost.couro ?? 0));
  syncOreStock(s); // espelhos ferro/cobre/ouro/carvão acompanham o gasto
}
export function queueForge(s: GameState, item: ForgeItemId, tier: number, qty: number): string {
  const recipe = forgeRecipe(item, tier);
  if (recipe.needsJoalheria && buildingCount(s, "joalheria") === 0) {
    return `${recipe.name} pede a Joalheria e lapidação (Vila): gema bruta não vira joia na bigorna.`;
  }
  if (recipe.needsFundicao && buildingCount(s, "fundicao") === 0) {
    return `${recipe.name} pede a Fundição real (Capital): platina só funde no alto-forno da coroa.`;
  }
  const ready = forgeReady(s);
  if (!ready.ok && !recipe.needsJoalheria) return ready.why;
  if (recipe.needsForge && buildingCount(s, "forja") + buildingCount(s, "ferraria") + buildingCount(s, "fundicao") === 0) {
    return `${recipe.name} pede forno de verdade: construa a Forja do ferreiro (a oficina só faz nível 1 e conserto).`;
  }
  if (recipe.needsSteelworks && buildingCount(s, "ferraria") === 0 && !hasTech(s, "forjas")) {
    return `${recipe.name} pede a Ferraria real ou a tecnologia Forjas melhores.`;
  }
  if (!Array.isArray(s.forgeQueue)) s.forgeQueue = [];
  const existing = s.forgeQueue.find((o) => o.item === item && o.tier === tier);
  const add = clamp(Math.round(qty), 1, 60);
  if (existing) existing.qty = Math.min(120, existing.qty + add);
  else s.forgeQueue.push({ id: `forja-${s.totalDays}-${s.forgeQueue.length}-${item}`, item, tier, qty: add, priority: false });
  const falta = forgeCostAvailable(s, recipe.cost);
  return `Na fila da forja: ${add}× ${recipe.name}.${falta ? ` ${falta} — os mineiros e lenhadores já sabem da demanda.` : ""} Designe ferreiros para produzir.`;
}
export function removeForgeOrder(s: GameState, id: string): string {
  const order = (s.forgeQueue ?? []).find((o) => o.id === id);
  s.forgeQueue = (s.forgeQueue ?? []).filter((o) => o.id !== id);
  if (s.forgeQueue.length === 0) s.forgeProgress = 0;
  return order ? `Pedido retirado da fila: ${forgeRecipe(order.item, order.tier).name}.` : "Esse pedido já saiu da fila.";
}
export function toggleForgePriority(s: GameState, id: string): string {
  const order = (s.forgeQueue ?? []).find((o) => o.id === id);
  if (!order) return "Esse pedido já saiu da fila.";
  order.priority = !order.priority;
  return order.priority
    ? `Prioridade na forja: ${forgeRecipe(order.item, order.tier).name} passa na frente.`
    : `Sem prioridade: ${forgeRecipe(order.item, order.tier).name} volta à ordem da fila.`;
}
// Produz só o que falta: ferramentas para quem trabalha sem, armadura e
// arco para a guarda, barras para cobrir a fila — sem encher o estoque.
export function autoQueueForge(s: GameState): string {
  const ready = forgeReady(s);
  if (!ready.ok) return ready.why;
  const hasForge = buildingCount(s, "forja") + buildingCount(s, "ferraria") > 0;
  const tier = hasForge && s.iron >= 4 ? 2 : 1;
  const wants: [ToolKind, number][] = [
    ["machado", s.jobs.lenhadores], ["picareta", s.jobs.mineiros],
    ["foice", s.jobs.agricultores], ["martelo", s.jobs.construtores],
    ["arco", s.soldiers], ["armadura", s.soldiers],
  ];
  let queued = 0;
  for (const [kind, workers] of wants) {
    const eq = s.equipment?.[kind];
    const have = eq && eq.tier >= tier ? eq.count : 0;
    const missing = Math.min(24, Math.max(0, workers - have));
    if (missing > 0) {
      queueForge(s, kind, tier, missing);
      queued += missing;
    }
  }
  const worn = (Object.values(s.equipment ?? {}) as EquipmentState[]).some((e) => e.count > 0 && e.wear > 0.65);
  if (worn) { queueForge(s, "conserto", 1, 1); queued += 1; }
  if (hasForge && (s.ores?.ferro ?? 0) >= 4 && s.iron < 12) {
    queueForge(s, "barra-ferro", 1, Math.min(10, Math.floor((s.ores.ferro) / 2)));
    queued += 1;
  }
  return queued > 0
    ? `Fila da forja montada pelo que falta: ${queued} peça(s) encomendadas, nada além da demanda.`
    : "Nada falta: todo mundo equipado e a forja pode descansar.";
}
function finishForgeUnit(s: GameState, order: ForgeOrder, msgs: string[]) {
  ensureOreState(s);
  if (!s.equipment) s.equipment = emptyEquipment();
  const recipe = forgeRecipe(order.item, order.tier);
  switch (order.item) {
    case "barra-ferro": s.iron += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1; break;
    case "barra-cobre": s.bars.cobre += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1; break;
    case "barra-aco": s.bars.aco += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1; break;
    case "barra-ouro": s.bars.ouro += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1; break;
    case "barra-bronze":
      s.bars.bronze += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1;
      addGood(s, "bronze", 0.5); // aparas e sobras viram mercadoria de bronze
      break;
    case "barra-prata": s.bars.prata += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1; break;
    case "barra-platina":
      s.bars.platina += 1; s.stats.barsForged = (s.stats.barsForged ?? 0) + 1;
      applyEffects(s, { hope: 2 });
      chronicle(s, "A primeira barra de platina saiu da fundição: metal branco que não mancha, orgulho da coroa.", "reino");
      break;
    case "joia-esmeralda":
      s.gold += 90; applyEffects(s, { hope: 3 });
      chronicle(s, "A joalheria entregou uma joia de esmeralda: a corte pagou 90 ouro e o povo comentou por dias.", "reino");
      break;
    case "joia-diamante":
      s.gold += 260; applyEffects(s, { hope: 6 });
      chronicle(s, "Um diamante de caverna cravado em platina virou a joia da coroa: 260 ouro e uma lenda nova.", "reino");
      break;
    case "conserto":
      for (const eq of Object.values(s.equipment)) eq.wear = 0;
      msgs.push("Conserto geral pronto: ferramentas afiadas e armaduras remendadas.");
      break;
    default: {
      const eq = s.equipment[order.item as ToolKind];
      if (order.tier > eq.tier) { eq.tier = order.tier; eq.count = 1; eq.wear = 0; }
      else eq.count += 1;
      s.stats.toolsForged = (s.stats.toolsForged ?? 0) + 1;
      break;
    }
  }
  // Fundição + níquel: a barra de aço sai temperada e, com sorte do
  // alto-forno, rende uma barra extra do mesmo lote.
  if (order.item === "barra-aco" && buildingCount(s, "fundicao") > 0
    && (s.oreStock.niquel ?? 0) >= 1) {
    s.oreStock.niquel -= 1;
    if (rand(s) < 0.4) {
      s.bars.aco += 1;
      msgs.push("Aço com níquel na fundição: o lote rendeu uma barra extra!");
    }
  }
  if (order.qty <= 1) msgs.push(`Forja entregou: ${recipe.name}.`);
}
function tickForge(s: GameState, msgs: string[]) {
  if (!Array.isArray(s.forgeQueue) || s.forgeQueue.length === 0) return;
  const smiths = s.jobs.ferreiros ?? 0;
  if (smiths <= 0) return;
  let capacity = smiths * 0.55
    * (buildingCount(s, "fundicao") > 0 ? 1.9 : buildingCount(s, "ferraria") > 0 ? 1.6 : 1)
    * (buildingCount(s, "joalheria") > 0 ? 1.1 : 1)
    * (buildingCount(s, "oficina") > 0 ? 1.15 : 1)
    * (hasTech(s, "moinhos-agua") ? 1.12 : 1);
  let guard = 0;
  while (capacity > 0.01 && s.forgeQueue.length > 0 && guard++ < 40) {
    const order = s.forgeQueue.find((o) => o.priority) ?? s.forgeQueue[0]!;
    const recipe = forgeRecipe(order.item, order.tier);
    if (!order.started) {
      const falta = forgeCostAvailable(s, recipe.cost);
      if (falta) {
        // tenta o próximo pedido que dá para fazer; avisa uma vez por semana
        const next = s.forgeQueue.find((o) => o !== order && !forgeCostAvailable(s, forgeRecipe(o.item, o.tier).cost));
        if (!next) {
          if (s.totalDays - (s.lastForgeWarnDay ?? -99) >= 7) {
            s.lastForgeWarnDay = s.totalDays;
            msgs.push(`Forja parada esperando material: ${recipe.name} — ${falta.toLowerCase()}.`);
          }
          return;
        }
        // move o pedido travado para o fim, sem perder a encomenda
        s.forgeQueue = s.forgeQueue.filter((o) => o !== order);
        s.forgeQueue.push(order);
        continue;
      }
      payForgeCost(s, recipe.cost);
      order.started = true;
      s.forgeProgress = 0;
    }
    const need = recipe.days - (s.forgeProgress ?? 0);
    const used = Math.min(capacity, need);
    s.forgeProgress = (s.forgeProgress ?? 0) + used;
    capacity -= used;
    if (s.forgeProgress >= recipe.days - 0.001) {
      finishForgeUnit(s, order, msgs);
      order.qty -= 1;
      order.started = false;
      s.forgeProgress = 0;
      if (order.qty <= 0) s.forgeQueue = s.forgeQueue.filter((o) => o !== order);
    }
  }
}

// ------------------------------------------------- zonas e pontos
export function addZone(s: GameState, kind: ZoneKind, x: number, y: number, w: number, h: number): string {
  if (w < 60 || h < 60) return "Zona pequena demais: arraste um retângulo maior sobre a área de trabalho.";
  if (!Array.isArray(s.zones)) s.zones = [];
  if (s.zones.length >= 24) return "Zonas demais (24): apague uma com a ferramenta Demolir antes de pintar outra.";
  s.zones.push({ id: `zona-${s.totalDays}-${s.zones.length}-${kind}`, kind, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  const def = ZONE_LABELS[kind];
  return `${def.name} pintada. ${def.desc}`;
}
export function removeZone(s: GameState, id: string): string {
  const zone = (s.zones ?? []).find((z) => z.id === id);
  s.zones = (s.zones ?? []).filter((z) => z.id !== id);
  return zone ? `${ZONE_LABELS[zone.kind].name} apagada.` : "Essa zona já saiu do mapa.";
}
export const zoneAt = (s: GameState, x: number, y: number): WorkZone | null =>
  (s.zones ?? []).find((z) => x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) ?? null;
export const hasZone = (s: GameState, kind: ZoneKind) => (s.zones ?? []).some((z) => z.kind === kind);
function preservationShare(s: GameState): number {
  const area = (s.zones ?? []).filter((z) => z.kind === "preservacao")
    .reduce((a, z) => a + z.w * z.h, 0);
  return clamp(area / 900_000, 0, 0.65);
}
// Pontos de recurso do mundo jogável inteiro: os do continente inicial
// + os gerados nos chunks que a coroa já explorou/reivindicou (ou onde
// há obra/campo/ponto marcado). Chunk não explorado não entra — minerar
// longe pede estrada/território primeiro, e o custo é do explorado,
// não do infinito. Cache por assinatura barata do estado.
const worldNodesCache = new WeakMap<GameState, { sig: string; nodes: ResourceNode[] }>();
export function worldResourceNodes(s: GameState): ResourceNode[] {
  const exploredKeys = Object.keys(s.exploredChunks ?? {});
  const claimKeys = Object.keys(s.geo?.claims ?? {});
  const sig = [
    s.worldSeed, s.worldSize, exploredKeys.length, claimKeys.length,
    s.buildings.length, s.fields.length, (s.markedNodes ?? []).join(","),
  ].join("|");
  const hit = worldNodesCache.get(s);
  if (hit && hit.sig === sig) return hit.nodes;
  const nodes = [...resourceNodes()];
  const seen = new Set(nodes.map((n) => n.id));
  const chunks = new Set<string>([...exploredKeys, ...claimKeys]);
  for (const b of s.buildings) chunks.add(chunkKeyAt(b.x, b.y));
  for (const f of s.fields) chunks.add(chunkKeyAt(f.x + f.w / 2, f.y + f.h / 2));
  for (const id of s.markedNodes ?? []) {
    const m = /^gen:(-?\d+):(-?\d+)$/.exec(id);
    if (m) {
      // célula de recurso (92) -> chunk (320) onde o ponto cai
      chunks.add(chunkKey(
        Math.floor((Number(m[1]) * 92) / 320),
        Math.floor((Number(m[2]) * 92) / 320),
      ));
    }
  }
  for (const key of chunks) {
    const parsed = /^(-?\d+),(-?\d+)$/.exec(key);
    if (!parsed) continue;
    for (const node of generatedResourceNodesInChunk(Number(parsed[1]), Number(parsed[2]))) {
      if (!seen.has(node.id)) { seen.add(node.id); nodes.push(node); }
    }
  }
  worldNodesCache.set(s, { sig, nodes });
  return nodes;
}
export function nodeDepleted(s: GameState, node: ResourceNode): boolean {
  const ready = s.depletedNodes?.[node.id];
  return typeof ready === "number" && ready > s.totalDays;
}
export function toggleMarkNode(s: GameState, nodeId: string): string {
  if (!Array.isArray(s.markedNodes)) s.markedNodes = [];
  const node = worldResourceNodes(s).find((n) => n.id === nodeId);
  const name = node ? RESOURCE_NODE_LABELS[node.kind].name : "Ponto de recurso";
  if (node?.ore && !s.markedNodes.includes(nodeId)) {
    const gate = oreGateNote(s, node.ore);
    if (gate) return gate;
    if (node.caveId && !(s.cavesFound ?? []).includes(node.caveId)) {
      return "Esse veio fica dentro de uma caverna ainda não descoberta: explore a entrada primeiro.";
    }
  }
  if (s.markedNodes.includes(nodeId)) {
    s.markedNodes = s.markedNodes.filter((id) => id !== nodeId);
    return `Marca retirada: ${name.toLowerCase()} volta à ordem natural de trabalho.`;
  }
  s.markedNodes = [...s.markedNodes.slice(-59), nodeId];
  return `Marcado para trabalhar primeiro: ${name.toLowerCase()} (quando houver demanda).`;
}
// Estado legível de um ponto de recurso para seleção/UI/render: quanto
// resta no veio/mata/rocha, quanto é o cheio e, se esgotado, em quantos
// dias ele volta (cheio). amount/maxAmount são a leitura oficial; o
// registro interno é s.nodeStock (só pontos parcialmente gastos) +
// s.depletedNodes (esgotados aguardando respawnDays).
export interface NodeState {
  amount: number; maxAmount: number; pct: number; // pct 0..1
  depleted: boolean; respawnInDays: number; // 0 se não está esgotado
  label: string;
}
export function ensureNodeState(s: GameState): void {
  if (!s.depletedNodes || typeof s.depletedNodes !== "object") s.depletedNodes = {};
  if (!s.nodeStock || typeof s.nodeStock !== "object") s.nodeStock = {};
}
export function nodeState(s: GameState, node: ResourceNode): NodeState {
  const maxAmount = Math.max(1, node.amount);
  if (nodeDepleted(s, node)) {
    const left = Math.max(1, (s.depletedNodes[node.id] ?? s.totalDays) - s.totalDays);
    return {
      amount: 0, maxAmount, pct: 0, depleted: true, respawnInDays: left,
      label: `esgotado · regenera em ~${left} dias e volta cheio (~${maxAmount})`,
    };
  }
  const raw = s.nodeStock?.[node.id];
  const amount = clamp(typeof raw === "number" && Number.isFinite(raw) ? raw : maxAmount, 0, maxAmount);
  const pct = amount / maxAmount;
  return {
    amount, maxAmount, pct, depleted: false, respawnInDays: 0,
    label: `restam ~${Math.ceil(amount)} de ${maxAmount} (${Math.round(pct * 100)}%) · esgotado, regenera em ~${node.respawnDays} dias`,
  };
}
function nodeCandidates(
  s: GameState, kinds: ResourceNodeKind[], zoneKind: ZoneKind | null,
): ResourceNode[] {
  const marked = new Set(s.markedNodes ?? []);
  // longe da capital só trabalha ponto marcado ou em chunk já
  // reivindicado pela estrada — é assim que minerar/plantar em chunk
  // gerado fora do continente entra no mesmo sistema, sem teleporte
  const claimed = new Set(
    Object.entries(s.geo?.claims ?? {})
      .filter(([, c]) => c.owner === PLAYER_KINGDOM)
      .map(([key]) => key),
  );
  const candidates = worldResourceNodes(s).filter((n) =>
    kinds.includes(n.kind) && !nodeDepleted(s, n) && nodeExtractable(s, n)
    && zoneAt(s, n.x, n.y)?.kind !== "preservacao"
    && (Math.hypot(n.x - CAPITAL.x, n.y - CAPITAL.y) < 1500
      || marked.has(n.id)
      || claimed.has(chunkKeyAt(n.x, n.y))));
  candidates.sort((a, b) => {
    const score = (n: ResourceNode) =>
      (marked.has(n.id) ? -10000 : 0)
      + (zoneKind && zoneAt(s, n.x, n.y)?.kind === zoneKind ? -2500 : 0)
      + Math.hypot(n.x - CAPITAL.x, n.y - CAPITAL.y);
    return score(a) - score(b);
  });
  return candidates;
}
// Extrai de verdade dos pontos do mapa: o rendimento do dia sai do
// estoque do ponto trabalhado (marcado primeiro, depois zona, depois o
// mais perto; nunca em preservação nem veio bloqueado por etapa/caverna).
// Ponto que zera vira entulho/toco e regenera cheio depois de
// respawnDays (comum 2-3 estações, incomum ~4-5, raro 6-7, diamante ~9:
// aprofundar é trocar de veio/marcá-lo, não esperar milagre). Sem ponto
// ao alcance, sobra garimpo de superfície a 35% — nunca trava o reino,
// mas rende bem menos que trabalhar um veio de verdade.
export function extractFromNodes(
  s: GameState, kinds: ResourceNodeKind[], amount: number,
  zoneKind: ZoneKind | null = null, onlyNode?: ResourceNode,
): number {
  if (amount <= 0) return 0;
  ensureNodeState(s);
  const candidates = onlyNode
    ? (nodeDepleted(s, onlyNode) || !nodeExtractable(s, onlyNode) ? [] : [onlyNode])
    : nodeCandidates(s, kinds, zoneKind);
  let need = amount;
  let drawn = 0;
  for (const node of candidates) {
    if (need <= 0.001) break;
    const left = nodeState(s, node).amount;
    if (left <= 0.001) continue;
    const take = Math.min(left, need);
    drawn += take;
    need -= take;
    if (left - take <= 0.01) {
      delete s.nodeStock![node.id];
      s.depletedNodes[node.id] = s.totalDays + node.respawnDays;
      if ((s.markedNodes ?? []).includes(node.id)) {
        s.markedNodes = (s.markedNodes ?? []).filter((id) => id !== node.id);
      }
    } else {
      s.nodeStock![node.id] = left - take;
    }
  }
  return drawn + need * 0.35;
}
// Esgota um ponto do tipo pedido de uma vez (eventos pontuais): ele some
// do mapa, vira entulho/toco e regenera depois de respawnDays.
export function depleteNode(s: GameState, kinds: ResourceNodeKind[], zoneKind: ZoneKind | null): ResourceNode | null {
  ensureNodeState(s);
  const node = nodeCandidates(s, kinds, zoneKind)[0];
  if (!node) return null;
  delete s.nodeStock![node.id];
  s.depletedNodes[node.id] = s.totalDays + node.respawnDays;
  if ((s.markedNodes ?? []).includes(node.id)) {
    s.markedNodes = (s.markedNodes ?? []).filter((id) => id !== node.id);
  }
  const keys = Object.keys(s.depletedNodes);
  if (keys.length > 420) {
    for (const k of keys) if ((s.depletedNodes[k] ?? 0) <= s.totalDays) delete s.depletedNodes[k];
  }
  return node;
}
export function prospectNode(s: GameState, node: ResourceNode): string {
  const def = RESOURCE_NODE_LABELS[node.kind];
  const st = nodeState(s, node);
  if (st.depleted) {
    return `${def.name} ${st.label}. ${def.desc}`;
  }
  const zone = zoneAt(s, node.x, node.y);
  const zoneNote = zone ? ` Dentro de ${ZONE_LABELS[zone.kind].name.toLowerCase()}.` : "";
  const marked = (s.markedNodes ?? []).includes(node.id) ? " Marcado para trabalhar primeiro." : "";
  const gate = node.ore ? oreGateNote(s, node.ore) : null;
  const caveNote = node.caveId
    ? (s.cavesFound ?? []).includes(node.caveId)
      ? ` Dentro de ${caves().find((c) => c.id === node.caveId)?.name ?? "uma caverna descoberta"}.`
      : " Dentro de uma caverna ainda não descoberta."
    : "";
  return `${def.name} (${node.biome}): ${st.label}. ${def.desc}${zoneNote}${marked}${caveNote}${gate ? ` ${gate}` : ""}`;
}

// ------------------------------------------------------------- água viva
// Vazão do poço: lençol do bioma, estação, chuva recente e seca mandam.
// Poço congelado (inverno + geada, sem cobertura e sem gelo quebrado
// recente) não entrega nada até alguém quebrar o gelo.
export function wellFrozen(s: GameState, b: BuildingState): boolean {
  if (b.type !== "poco" || b.covered) return false;
  if (s.season !== 3 || (s.weather !== "geada" && s.weather !== "nevasca")) return false;
  return s.totalDays - (b.iceBrokenDay ?? -99) > 6;
}
export function wellFlow(s: GameState, b: BuildingState): number {
  if (b.type !== "poco" || b.built < 1 || wellFrozen(s, b)) return 0;
  const c = climateAt(b.x, b.y);
  const terrain = biomeAt(b.x, b.y);
  let flow = 0.34 + c.hum * 0.5;
  if (terrain === "delta" || terrain === "pantano") flow *= 1.45;
  if (terrain === "deserto") flow *= 0.45;
  if (terrain === "montanha") flow *= 0.7;
  if (c.distWater < 130) flow *= 1.3; // perto de rio/lago o lençol é raso
  flow *= [1.12, 0.78, 1, 0.88][s.season] ?? 1;
  if (s.weather === "chuva") flow *= 1.25;
  flow *= clamp(1 - Math.max(0, (s.dryDays ?? 0) - 6) * 0.022, 0.42, 1);
  return flow;
}
export function breakWellIce(s: GameState, slotId: string): string {
  const b = s.buildings.find((x) => x.slotId === slotId && x.type === "poco");
  if (!b) return "Poço inválido.";
  if (!wellFrozen(s, b)) return "Este poço não está congelado: o balde desce livre.";
  b.iceBrokenDay = s.totalDays;
  return "Gelo quebrado a machadadas: o balde volta a descer por alguns dias. Cobrir o poço resolve de vez.";
}
export function coverWell(s: GameState, slotId: string): string {
  const b = s.buildings.find((x) => x.slotId === slotId && x.type === "poco");
  if (!b) return "Poço inválido.";
  if (b.covered) return "Este poço já tem cobertura de madeira e palha.";
  if (s.wood < 18 || s.stone < 6) return `Cobrir o poço pede 18 madeira e 6 pedra (você tem ${Math.floor(s.wood)} e ${Math.floor(s.stone)}).`;
  if (s.jobs.construtores < 1) return "Designe ao menos 1 construtor para levantar a cobertura.";
  s.wood -= 18; s.stone -= 6;
  b.covered = true;
  return "Poço coberto: telhadinho de madeira e palha — gelo nenhum tranca este balde.";
}
// Previsão simples e honesta: estação + frente atual + dias de seca.
export function rainOutlook(s: GameState): string {
  if (s.weather === "chuva") return `Chovendo: barris e cisternas enchendo por ~${Math.max(1, s.weatherDaysLeft ?? 1)} dias.`;
  const dry = s.dryDays ?? 0;
  if (s.season === 1 && dry >= 8) return `Seca de verão (${dry} dias sem chuva): poços rendem menos e a reserva de chuva é o seguro do povo.`;
  if (dry >= 12) return `${dry} dias sem chuva de verdade: solo ressecando, campos pedindo balde.`;
  if (s.season === 0) return "Primavera costuma trazer chuva: deixe barris e cisterna prontos para guardar.";
  if (s.weather === "nevasca") return "Nevasca: estradas fecham, caravanas atrasam e a lenha voa. Poço coberto e celeiro cheio seguram o povo.";
  if (s.season === 3) return "Inverno: chuva vira geada/nevasca e poço descoberto pode congelar.";
  return dry > 0 ? `${dry} dia(s) sem chuva; a próxima frente decide.` : "Solo úmido e reserva cheia: o reino respira.";
}
export const moistureLabel = (m: number) =>
  m >= 0.72 ? "encharcado" : m >= 0.5 ? "úmido e bom" : m >= 0.32 ? "começando a secar" : m >= 0.16 ? "seco: pede balde" : "ressecado";

// ------------------------------------------- mapa de exploração (névoa)
// Como no JourneyMap do Minecraft: o mapa grande começa escuro e só
// carrega onde a coroa já esteve. A grade é grossa (célula de 40
// unidades, 68×48) — revelar é barato e o save guarda só um texto de
// "0"/"1". Estrada é a ferramenta de descoberta: quem constrói caminho
// até longe desenha o mapa junto; caravana, expedição e navio alargam
// o que já se conhece. Arrastar a câmera NÃO revela nada.
export const EXPLORE_CELL = 40;
// Dimensões da grade de névoa conforme o tamanho do mundo ativo
// (Pequeno 50×35, Médio 68×48, Grande 103×72).
export const exploreCols = () => Math.ceil(WORLD_W / EXPLORE_CELL);
export const exploreRows = () => Math.ceil(WORLD_H / EXPLORE_CELL);
export const exploreLen = () => exploreCols() * exploreRows();
// Compatibilidade: valores do Médio (quem precisa do tamanho ativo usa
// exploreCols()/exploreRows()).
export const EXPLORE_COLS = 68;
export const EXPLORE_ROWS = 48;
export const emptyExplored = () => "0".repeat(exploreLen());
// Bitset em memória por partida: revelar estrada longa não copia a
// string inteira a cada amostra. A string do save é sincronizada ao fim
// de cada revelação pública, então o formato salvo não muda.
const bitsetCache = new WeakMap<GameState, { bits: ExploredBitset; synced: string }>();
function exploredBits(s: GameState): ExploredBitset {
  const cols = exploreCols(), rows = exploreRows();
  const hit = bitsetCache.get(s);
  if (hit && hit.bits.cols === cols && hit.bits.rows === rows
    && (hit.synced === s.explored || typeof s.explored !== "string")) {
    return hit.bits;
  }
  const bits = new ExploredBitset(cols, rows,
    typeof s.explored === "string" && s.explored.length === cols * rows ? s.explored : undefined);
  bitsetCache.set(s, { bits, synced: s.explored });
  return bits;
}
function syncExplored(s: GameState): void {
  const hit = bitsetCache.get(s);
  if (!hit) return;
  s.explored = hit.bits.toString();
  hit.synced = s.explored;
}
export function ensureExploration(s: GameState) {
  if (typeof s.explored !== "string" || s.explored.length !== exploreLen()) {
    s.explored = emptyExplored();
    bitsetCache.delete(s);
  }
  if (!Array.isArray(s.discovered)) s.discovered = [];
  if (!Array.isArray(s.waypoints)) s.waypoints = [];
}
const exploreIndex = (x: number, y: number) => {
  const cx = clamp(Math.floor((x + WORLD_OX) / EXPLORE_CELL), 0, exploreCols() - 1);
  const cy = clamp(Math.floor((y + WORLD_OY) / EXPLORE_CELL), 0, exploreRows() - 1);
  return { cx, cy };
};
export function exploredAt(s: GameState, x: number, y: number): boolean {
  ensureExploration(s);
  if (outsideInitialContinent(x, y)) {
    const key = chunkKeyAt(x, y);
    return Boolean(s.exploredChunks?.[key]
      || s.geo?.claims[key]?.owner === PLAYER_KINGDOM);
  }
  const { cx, cy } = exploreIndex(x, y);
  return exploredBits(s).get(cx, cy);
}
export function exploredShare(s: GameState): number {
  ensureExploration(s);
  return exploredBits(s).share;
}
export const isDiscovered = (s: GameState, id: string) =>
  Array.isArray(s.discovered) && s.discovered.includes(id);

// Revela um disco ao redor de um ponto. Devolve quantas células novas
// entraram no mapa (0 = já era tudo conhecido).
let revealDepth = 0;
export function revealAround(s: GameState, x: number, y: number, radius: number): number {
  ensureExploration(s);
  const bits = exploredBits(s);
  const cols = exploreCols(), rows = exploreRows();
  const cx0 = clamp(Math.floor((x - radius + WORLD_OX) / EXPLORE_CELL), 0, cols - 1);
  const cx1 = clamp(Math.floor((x + radius + WORLD_OX) / EXPLORE_CELL), 0, cols - 1);
  const cy0 = clamp(Math.floor((y - radius + WORLD_OY) / EXPLORE_CELL), 0, rows - 1);
  const cy1 = clamp(Math.floor((y + radius + WORLD_OY) / EXPLORE_CELL), 0, rows - 1);
  let fresh = 0;
  for (let cy = cy0; cy <= cy1; cy++) {
    for (let cx = cx0; cx <= cx1; cx++) {
      const px = cx * EXPLORE_CELL - WORLD_OX + EXPLORE_CELL / 2;
      const py = cy * EXPLORE_CELL - WORLD_OY + EXPLORE_CELL / 2;
      if (Math.hypot(px - x, py - y) > radius) continue;
      if (bits.set(cx, cy)) fresh += 1;
    }
  }
  if (fresh > 0 && revealDepth === 0) syncExplored(s);
  // chunk tocado pela revelação nasce no mapa (gerado da seed) e fura
  // a névoa: estrada/obra/campo longe do continente revelam o chunk
  const c0 = chunkOf(x - radius, y - radius, WORLD_OX, WORLD_OY);
  const c1 = chunkOf(x + radius, y + radius, WORLD_OX, WORLD_OY);
  for (let cy = c0.cy; cy <= c1.cy; cy++) {
    for (let cx = c0.cx; cx <= c1.cx; cx++) {
      const centerX = (cx + 0.5) * 320 - WORLD_OX;
      const centerY = (cy + 0.5) * 320 - WORLD_OY;
      if (Math.hypot(centerX - x, centerY - y) <= radius + 226) {
        discoverChunk(s, cx, cy);
      }
    }
  }
  return fresh;
}
// Revela ao longo de um caminho (estrada, rota de caravana/navio):
// amostras a cada meia célula para o corredor não ter buraco. O bitset
// absorve as amostras; a string do save sincroniza uma vez no fim.
export function revealPath(s: GameState, points: [number, number][], radius: number): number {
  let fresh = 0;
  revealDepth += 1;
  try {
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!, b = points[i + 1]!;
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(seg / (EXPLORE_CELL / 2)));
      for (let k = 0; k <= steps; k++) {
        fresh += revealAround(s, a[0] + ((b[0] - a[0]) * k) / steps,
          a[1] + ((b[1] - a[1]) * k) / steps, radius);
      }
    }
    if (points.length === 1) fresh += revealAround(s, points[0]![0], points[0]![1], radius);
  } finally {
    revealDepth -= 1;
    if (fresh > 0 && revealDepth === 0) syncExplored(s);
  }
  return fresh;
}
// Reino/região cujo centro entrou na área conhecida vira descoberta:
// entra na lista, na crônica e devolve o nome para avisar o jogador.
export function refreshDiscovery(s: GameState): string[] {
  ensureExploration(s);
  const found: string[] = [];
  for (const def of activeNeighbors()) {
    if (s.discovered.includes(def.id)) continue;
    if (exploredAt(s, def.x, def.y)) {
      s.discovered.push(def.id);
      found.push(def.name);
      chronicle(s, `Batedores avistaram ${def.name} (${def.ruler}). O reino entrou no mapa da coroa.`, "reino");
    }
  }
  for (const def of activeRegions()) {
    if (s.discovered.includes(def.id)) continue;
    if (exploredAt(s, def.x, def.y)) {
      s.discovered.push(def.id);
      found.push(def.name);
      chronicle(s, `A região de ${def.name} foi descoberta e desenhada no mapa da coroa.`, "reino");
    }
  }
  return found;
}
export function discoverPlace(s: GameState, id: string, x: number, y: number, radius = 240): string[] {
  revealAround(s, x, y, radius);
  if (!s.discovered.includes(id)) s.discovered.push(id);
  return refreshDiscovery(s);
}
const WAYPOINT_COLORS = ["#e8c476", "#7fd4e8", "#a8d86a", "#e8a8bf", "#e08a4a", "#c9a8e8"];
export function addWaypoint(s: GameState, x: number, y: number): string {
  ensureExploration(s);
  if (!exploredAt(s, x, y)) {
    return "Terra não descoberta: o marco só finca onde o mapa já conhece. Construa uma estrada até lá primeiro.";
  }
  if (s.waypoints.length >= 24) return "Marcos demais no mapa (máx. 24). Apague algum para fincar outro.";
  const n = s.waypoints.length + 1;
  s.waypoints.push({
    id: `marco-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    name: `Marco ${n}`, x: Math.round(x), y: Math.round(y),
    color: WAYPOINT_COLORS[(n - 1) % WAYPOINT_COLORS.length] ?? "#e8c476",
  });
  return `Marco ${n} fincado no mapa. Toque nele na lista para voltar até aqui.`;
}
export function removeWaypoint(s: GameState, id: string): string {
  ensureExploration(s);
  const wp = s.waypoints.find((w) => w.id === id);
  s.waypoints = s.waypoints.filter((w) => w.id !== id);
  return wp ? `${wp.name} retirado do mapa.` : "";
}

// ------------------------------------------------------- progressão real
// O jogo começa num acampamento de barracas e cresce por etapas. Cada etapa
// exige população, casas e uma obra-chave — e libera sistemas novos. Nada de
// capital pronta no dia um: mercado, leis, ciência, porto e rotas são
// conquistados conforme o povoado vira aldeia, vila, cidade, capital e reino.
export const TIERS = [
  { name: "Acampamento", unlocks: "Demarcar campos, cortar madeira, casas, celeiro e curral" },
  { name: "Aldeia", unlocks: "Mercado, armazém, oficina, padaria, decretos e comércio de animais" },
  { name: "Vila", unlocks: "Leis, templo, quartel, centro de treinamento, escola, moinho, canais, diplomacia e fundar aldeias" },
  { name: "Cidade", unlocks: "Biblioteca e ciência, porto e rotas além-mar, muralha e seu portão, hospital, caverna por dentro" },
  { name: "Capital", unlocks: "Aqueduto, estufas de vidro e farol do porto" },
  { name: "Reino", unlocks: "O povoado virou reino: tudo liberado, fronteiras largas" },
] as const;
export const tierName = (s: GameState) => TIERS[s.tier ?? 0]?.name ?? "Acampamento";
// Raio (em unidades do mapa) onde o jogador pode levantar obras: o povoado
// cresce para fora conforme a etapa avança.
export const buildRadius = (s: GameState) => [900, 1100, 1300, 1500, 1700, 1900][s.tier ?? 0]!; // território inteiro: quem decide o lugar é o jogador

// ------------------------------------------------- aprovação do povo
// Como no Manor Lords: não basta ter casa vazia — família nova só fica onde
// a vida é boa. A aprovação junta comida (estoque e variedade), água, teto,
// cobertura de mercado/templo, imposto e ração. Abaixo de 40% ninguém vem;
// acima de 65% a estrada enche. Cada motivo aparece na aba Reino.
export interface ApprovalPart { label: string; value: number }
export function approval(s: GameState): { total: number; parts: ApprovalPart[] } {
  const parts: ApprovalPart[] = [];
  const add = (label: string, value: number) => {
    const v = Math.round(value);
    if (v !== 0) parts.push({ label, value: v });
    return v;
  };
  let total = 42;
  const foodDays = s.food / Math.max(1, s.pop * FOOD_PER_POP_DAY);
  total += add(
    foodDays >= 30 ? "Celeiro cheio" : foodDays >= 14 ? "Comida garantida" : foodDays >= 7 ? "Despensa apertada" : "Fome rondando",
    foodDays >= 45 ? 10 : foodDays >= 30 ? 7 : foodDays >= 18 ? 4 : foodDays >= 10 ? 0 : foodDays >= 5 ? -8 : -16,
  );
  const variety = ["vinho", "queijo", "mel", "remedios"].filter((id) => (s.goods[id] ?? 0) > 3).length;
  total += add("Mesa variada (vinho, queijo, mel…)", Math.min(6, variety * 2));
  if (buildingCount(s, "padaria") > 0) total += add("Pão quente da padaria", 2);
  if (buildingCount(s, "taverna") > 0) total += add("Taverna aberta", 3);
  if (buildingCount(s, "praca-fonte") > 0) total += add("Praça da fonte viva", 3);
  if (buildingCount(s, "escola") > 0) total += add("Escola para as crianças", 2);
  if (buildingCount(s, "centro-treinamento") > 0) total += add("Guarda treinada e visível", 1);
  if (buildingCount(s, "joalheria") > 0
    && GEM_ORES.some((id) => (s.oreStock?.[id] ?? 0) >= 1)) {
    total += add("Joias da coroa na vitrine", 2);
  }
  const waterPct = (s.water / waterCap(s)) * 100;
  total += add(
    waterPct >= 35 ? "Cisterna com água" : "Sede rondando",
    waterPct >= 55 ? 7 : waterPct >= 35 ? 4 : waterPct >= 20 ? 0 : -10,
  );
  const cap = housingCap(s);
  const free = cap - s.pop;
  total += add(
    free < 0 ? "Superlotação" : free >= cap * 0.15 ? "Teto de sobra" : "Teto para quem chega",
    free < 0 ? -12 : free >= cap * 0.15 ? 6 : free > 0 ? 3 : -4,
  );
  const homes = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
  if (homes.length > 0) {
    const share = (kind: "poco" | "mercado" | "templo") =>
      homes.filter((b) => coverageAt(s, b.x, b.y)[kind]).length / homes.length;
    total += add("Casas perto de poço/Cisterna", share("poco") * 6 - 2);
    if ((s.tier ?? 0) >= 1) {
      total += buildingCount(s, "mercado") === 0
        ? add("Sem mercado no povoado", -4)
        : add("Casas no alcance do mercado", share("mercado") * 8 - 2);
    }
    if ((s.tier ?? 0) >= 2 && buildingCount(s, "templo") > 0) {
      total += add("Casas no alcance do templo", share("templo") * 5 - 1);
    }
    const roadShare = homes.filter((b) => buildingNearRoad(s, b.x, b.y)).length / homes.length;
    total += add("Rua na porta das casas", roadShare * 4 - 1);
  }
  total += add(s.tax === 0 ? "Imposto baixo" : "Imposto alto", s.tax === 0 ? 4 : s.tax === 2 ? -7 : 0);
  total += add(s.ration === 0 ? "Ração farta" : "Ração curta", s.ration === 0 ? 4 : s.ration === 2 ? -7 : 0);
  total += add(s.hope >= 55 ? "Esperança alta" : "Esperança baixa", clamp((s.hope - 50) * 0.12, -6, 6));
  total += add("Descontentamento", clamp(-(s.discontent - 25) * 0.1, -7, 3));
  if (s.festivalDays > 0) total += add("Festa na praça", 4);
  if (s.threat) total += add("Inimigo marchando", -5);
  total += add("Amizade do povo (corações)", clamp(((s.friendship ?? 20) - 25) * 0.09, -3, 7));
  const shareOf = (kind: "poco" | "mercado" | "templo") => homes.length
    ? homes.filter((b) => coverageAt(s, b.x, b.y)[kind]).length / homes.length : 0;
  const rust = wasmNumericBatch(1, [
    s.food, s.pop, variety, buildingCount(s, "padaria"), buildingCount(s, "taverna"),
    buildingCount(s, "praca-fonte"), buildingCount(s, "escola"),
    buildingCount(s, "centro-treinamento"), buildingCount(s, "joalheria"),
    GEM_ORES.some((id) => (s.oreStock?.[id] ?? 0) >= 1) ? 1 : 0,
    s.water, waterCap(s), cap, homes.length, shareOf("poco"), shareOf("mercado"),
    shareOf("templo"), homes.length
      ? homes.filter((b) => buildingNearRoad(s, b.x, b.y)).length / homes.length : 0,
    buildingCount(s, "mercado"), buildingCount(s, "templo"), s.tier ?? 0,
    s.tax, s.ration, s.hope, s.discontent, s.festivalDays, s.threat ? 1 : 0,
    s.friendship ?? 20,
  ], 1);
  return { total: rust ? rust[0]! : Math.round(clamp(total, 2, 98)), parts };
}
export const approvalLabel = (total: number) =>
  total >= 70 ? "o povo recomenda o lugar" : total >= 55 ? "vida boa, famílias vêm"
    : total >= 40 ? "vida aceitável, poucos vêm" : total >= 25 ? "ninguém quer vir" : "gente indo embora";

export interface TierReq { label: string; done: boolean }
// ------------------------------------------------- cadeia de progressão
// Cada etapa pede população, casas, obra-chave, aprovação E um requisito
// temático ligado ao sistema novo da etapa (minério → comércio → metal →
// pesquisa/prestígio → fronteira/caverna): é a cadeia anti-monotonia, um
// objetivo claro de cada vez. Requisito temático nunca rebaixa quem já
// passou: ele só vale para subir, e save antigo sem tier é avaliado pelos
// requisitos clássicos (ver eligibleTier).
export interface ProgressionReq {
  id: string; label: string; current: number; target: number; done: boolean;
}
export interface ProgressionState {
  stage: number; stageName: string; nextStageName: string | null;
  reqs: ProgressionReq[]; // requisitos para a próxima etapa ([] no Reino)
  unlocks: string[]; // o que a próxima etapa libera ([] no Reino)
  bottleneck: string; // gargalo típico da etapa atual
  shortGoal: string; // próximo objetivo alcançável, em uma frase
}
function progressionReqsFor(s: GameState, targetTier: number): ProgressionReq[] {
  const casas = buildingCount(s, "casa");
  const aprov = approval(s).total;
  syncOreStock(s);
  const req = (id: string, label: string, current: number, target: number): ProgressionReq => ({
    id, label, current: Math.min(Math.floor(current), target), target,
    done: current >= target,
  });
  const aprovReq = (need: number): ProgressionReq => ({
    id: "aprovacao", label: `Aprovação do povo ${need}% (atual ${aprov}%)`,
    current: aprov, target: need, done: aprov >= need,
  });
  const rustReqs = wasmNumericBatch(2, [
    targetTier, s.pop, casas, aprov, buildingCount(s, "celeiro"),
    s.oreStock.cobre + s.oreStock.carvao, buildingCount(s, "mercado"),
    s.stats.goodsSoldGold ?? 0,
    buildingCount(s, "templo") + buildingCount(s, "quartel") + buildingCount(s, "centro-treinamento"),
    s.stats.barsForged ?? 0,
    buildingCount(s, "muralha") + buildingCount(s, "biblioteca"),
    s.techs.length + ((s.orePrestige ?? []).length > 0 ? 1 : 0),
    s.villages.length,
    (s.cavesFound ?? []).length + (s.oreStock.diamante >= 1 || s.oreStock.esmeralda >= 1 ? 1 : 0),
  ], 15);
  const withRust = (reqs: ProgressionReq[]): ProgressionReq[] => rustReqs
    ? reqs.map((r, i) => ({
      ...r, current: rustReqs[i * 3]!, target: rustReqs[i * 3 + 1]!,
      done: rustReqs[i * 3 + 2] !== 0,
    })) : reqs;
  switch (targetTier) {
    case 1: return withRust([
      req("pop", `45 aldeões (${s.pop}/45)`, s.pop, 45),
      req("casas", `2 casas de família (${casas}/2)`, casas, 2),
      req("obra", "1 celeiro", buildingCount(s, "celeiro"), 1),
      aprovReq(45),
      req("tema-minerio", `Cobre ou carvão no estoque (${Math.floor(s.oreStock.cobre + s.oreStock.carvao)}/4) — mineiros nos veios comuns`,
        s.oreStock.cobre + s.oreStock.carvao, 4),
    ]);
    case 2: return withRust([
      req("pop", `110 aldeões (${s.pop}/110)`, s.pop, 110),
      req("casas", `5 casas de família (${casas}/5)`, casas, 5),
      req("obra", "1 mercado", buildingCount(s, "mercado"), 1),
      aprovReq(50),
      req("tema-comercio", `150 ouro vendido em mercadorias e minérios (${Math.floor(s.stats.goodsSoldGold ?? 0)}/150)`,
        s.stats.goodsSoldGold ?? 0, 150),
    ]);
    case 3: return withRust([
      req("pop", `220 aldeões (${s.pop}/220)`, s.pop, 220),
      req("casas", `9 casas de família (${casas}/9)`, casas, 9),
      req("obra", "Templo, quartel ou centro de treinamento", buildingCount(s, "templo") + buildingCount(s, "quartel") + buildingCount(s, "centro-treinamento"), 1),
      aprovReq(55),
      req("tema-metal", `6 barras fundidas na forja (${Math.floor(s.stats.barsForged ?? 0)}/6) — ferro, cobre, bronze…`,
        s.stats.barsForged ?? 0, 6),
    ]);
    case 4: return withRust([
      req("pop", `340 aldeões (${s.pop}/340)`, s.pop, 340),
      req("casas", `12 casas de família (${casas}/12)`, casas, 12),
      req("obra", "Muralha ou biblioteca", buildingCount(s, "muralha") + buildingCount(s, "biblioteca"), 1),
      aprovReq(56),
      req("tema-pesquisa", `2 pesquisas concluídas (tesouro de prestígio conta como uma) (${Math.min(2, s.techs.length + ((s.orePrestige ?? []).length > 0 ? 1 : 0))}/2)`,
        s.techs.length + ((s.orePrestige ?? []).length > 0 ? 1 : 0), 2),
    ]);
    case 5: return withRust([
      req("pop", `540 aldeões (${s.pop}/540)`, s.pop, 540),
      req("casas", `18 casas de família (${casas}/18)`, casas, 18),
      req("obra", `2 aldeias fundadas (${s.villages.length}/2)`, s.villages.length, 2),
      aprovReq(60),
      req("tema-fronteira", `Descobrir 1 caverna ou guardar 1 esmeralda/diamante (${Math.min(1, (s.cavesFound ?? []).length + (s.oreStock.diamante >= 1 || s.oreStock.esmeralda >= 1 ? 1 : 0))}/1)`,
        (s.cavesFound ?? []).length + (s.oreStock.diamante >= 1 || s.oreStock.esmeralda >= 1 ? 1 : 0), 1),
    ]);
    default: return [];
  }
}
export function nextTierReqs(s: GameState): TierReq[] {
  return progressionReqsFor(s, (s.tier ?? 0) + 1)
    .map((r) => ({ label: r.label, done: r.done }));
}
// O que uma etapa libera: obras, profissões e minérios daquela etapa,
// mais os sistemas nomeados. Fonte única para progressão e recompensa.
const STAGE_SYSTEMS: Record<number, string[]> = {
  1: ["Mercado e comércio de animais", "Decretos", "Forja e ferramentas de metal", "Venda de minérios no mercado"],
  2: ["Leis do reino", "Diplomacia e fundar aldeias nas regiões", "Joalheria e lapidação de gemas", "Soldados com patentes, batedores e patrulha noturna", "Famílias nomeadas, casamentos e filhos de ofício"],
  3: ["Biblioteca e ciência", "Porto e rotas além-mar", "Ferraria real e aço", "Extração de diamante em caverna", "Expedição ao interior da caverna (profundidade 1–3)"],
  4: ["Aqueduto, estufas e farol", "Fundição real e platina", "Aço temperado com níquel"],
  5: ["Fronteiras largas e tudo liberado", "A Ilha Longínqua como último desafio"],
};
export function unlockNamesForTier(tier: number): string[] {
  const out: string[] = [...(STAGE_SYSTEMS[tier] ?? [])];
  for (const def of BUILDINGS) {
    if (def.tier === tier) out.push(def.name);
  }
  for (const [job, jobTier] of Object.entries(JOB_TIER) as [JobId, number][]) {
    if (jobTier === tier && tier > 0) out.push(`Profissão: ${JOB_LABELS[job]}`);
  }
  for (const ore of ORE_DEFS) {
    if (ore.minTier === tier && tier > 0) out.push(`Minério: ${ore.name.toLowerCase()}`);
  }
  return out;
}
const STAGE_BOTTLENECK = [
  "Comida e madeira: demarque campo, levante celeiro e casas antes do inverno.",
  "Pedra e metal: pedreira, forja e veios comuns (cobre, estanho, carvão) para ferramentas.",
  "Metal e comércio: barras na forja, mercado forte e vendas para pagar as obras grandes.",
  "Luxo e prestígio: pesquisas, gemas lapidadas e comércio além-mar enchem o cofre.",
  "Prestígio e fronteira: cavernas, esmeraldas, fundição e aldeias nas regiões.",
  "Legado: manter o reino próspero, descobrir o que resta do mapa e a Ilha Longínqua.",
];
export function progressionState(s: GameState): ProgressionState {
  const stage = Math.max(0, Math.min(5, s.tier ?? 0));
  const next = stage < 5 ? stage + 1 : null;
  const reqs = next === null ? [] : progressionReqsFor(s, next);
  // objetivo curto: requisito quase fechado primeiro; senão o primeiro
  // objetivo da lista ainda não cumprido; no fim, o legado do reino.
  const almost = reqs.filter((r) => !r.done && r.target > 0 && r.current / r.target >= 0.6)
    .sort((a, b) => b.current / b.target - a.current / a.target)[0];
  const nextObjective = OBJECTIVES.find((o) => !(s.objectivesDone ?? []).includes(o.id));
  const shortGoal = almost
    ? `Falta pouco para virar ${TIERS[next!]!.name}: ${almost.label}.`
    : nextObjective
      ? `${nextObjective.title} — ${nextObjective.hint}`
      : next !== null
        ? `Complete os requisitos e amplie a Casa Central para virar ${TIERS[next]!.name}.`
        : "O reino está de pé: prospere, explore as cavernas e mire a Ilha Longínqua.";
  return {
    stage,
    stageName: TIERS[stage]!.name,
    nextStageName: next === null ? null : TIERS[next]!.name,
    reqs,
    unlocks: next === null ? [] : unlockNamesForTier(next),
    bottleneck: STAGE_BOTTLENECK[stage]!,
    shortGoal,
  };
}
function eligibleTier(s: GameState): number {
  // Save antigo sem tier gravado entra na etapa que já conquistou pelos
  // requisitos clássicos — requisito temático novo nunca rebaixa ninguém.
  let t = s.tier ?? 0;
  while (t < 5) {
    const probe = { ...s, tier: t };
    const classic = progressionReqsFor(probe, t + 1)
      .filter((r) => !r.id.startsWith("tema-"));
    if (classic.every((r) => r.done)) t += 1;
    else break;
  }
  return t;
}
// A Casa Central é a primeira casa do povoado — e a prefeitura dele.
// Ela nasce cabana de troncos e o JOGADOR amplia quando cumpre os
// requisitos: cada nível muda a cara dela no mapa (alas, torre, sino,
// cúpula) e libera os sistemas da etapa seguinte.
export const CENTRAL_LEVELS = [
  { name: "Cabana da coroa", desc: "Troncos, fogueira e o reservatório ao lado. É daqui que você governa." },
  { name: "Casa da aldeia", desc: "Madeira e telha, varanda para receber o povo e sino pequeno." },
  { name: "Prefeitura da vila", desc: "Pedra e madeira em dois andares, com torre do sino." },
  { name: "Prefeitura da cidade", desc: "Alas laterais, torre do relógio e bandeiras na fachada." },
  { name: "Palácio da capital", desc: "Torres gêmeas, jardim murado e salão de audiências." },
  { name: "Prefeitura real", desc: "Cúpula dourada e alas imensas: o coração do reino." },
] as const;
export const centralName = (s: GameState) => CENTRAL_LEVELS[s.tier ?? 0]?.name ?? CENTRAL_LEVELS[0].name;
export function centralUpgradeCost(s: GameState): { gold: number; wood: number; stone: number } {
  return [
    { gold: 20, wood: 70, stone: 22 },
    { gold: 60, wood: 110, stone: 60 },
    { gold: 120, wood: 150, stone: 110 },
    { gold: 260, wood: 200, stone: 180 },
    { gold: 450, wood: 270, stone: 300 },
  ][s.tier ?? 0] ?? { gold: 0, wood: 0, stone: 0 };
}
export const canUpgradeCentral = (s: GameState) =>
  (s.tier ?? 0) < 5 && !s.centralUpgrade && nextTierReqs(s).every((r) => r.done);
// Dias de trabalho de construtor para cada ampliação: a Casa Central não
// sobe num clique — vira obra, com andaime, e só então o povoado muda de
// etapa. Com 3-4 construtores a primeira leva ~8-10 dias; a última pede equipe.
export const CENTRAL_BUILDER_DAYS = [30, 48, 72, 104, 144] as const;
export function centralUpgradeEta(s: GameState): number | null {
  if (!s.centralUpgrade) return null;
  const crew = Math.min(12, s.jobs.construtores);
  if (crew <= 0) return null;
  return Math.ceil((1 - s.centralUpgrade.progress) * s.centralUpgrade.builderDays / crew);
}
export function upgradeCentral(s: GameState): string {
  if ((s.tier ?? 0) >= 5) return "A Casa Central já é a Prefeitura real: não há como ampliar mais.";
  if (s.centralUpgrade) {
    const eta = centralUpgradeEta(s);
    return `A ampliação já está em obra (${Math.round(s.centralUpgrade.progress * 100)}%${eta ? `, ~${eta} dias com a equipe atual` : ", mas sem construtores designados"}).`;
  }
  const missing = nextTierReqs(s).filter((r) => !r.done);
  if (missing.length) return `Ainda falta para ampliar a Casa Central: ${missing.map((r) => r.label).join(" · ")}.`;
  const cost = centralUpgradeCost(s);
  if (s.gold < cost.gold || s.wood < cost.wood || s.stone < cost.stone)
    return `Ampliar pede ${cost.gold} ouro, ${cost.wood} madeira e ${cost.stone} pedra.`;
  if (s.jobs.construtores < 2) return "Designe ao menos 2 construtores para a obra da Casa Central.";
  s.gold -= cost.gold; s.wood -= cost.wood; s.stone -= cost.stone;
  const builderDays = CENTRAL_BUILDER_DAYS[s.tier ?? 0] ?? 60;
  s.centralUpgrade = { progress: 0, builderDays };
  s.centralReadyNotified = false;
  const eta = centralUpgradeEta(s);
  chronicle(s, `Começou a obra de ampliação da Casa Central rumo a ${CENTRAL_LEVELS[(s.tier ?? 0) + 1]?.name.toLowerCase()}: andaimes, pedra e madeira no centro do povoado.`, "reino");
  return `🏗️ Obra da Casa Central iniciada rumo a ${CENTRAL_LEVELS[(s.tier ?? 0) + 1]?.name} (−${cost.wood} madeira, −${cost.stone} pedra, −${cost.gold} ouro). Com ${s.jobs.construtores} construtores, ~${eta} dias — metade da equipe fica nela, o resto segue nas outras obras.`;
}
function tickCentralUpgrade(s: GameState, msgs: string[]) {
  if (!s.centralUpgrade) return;
  const crew = Math.min(12, s.jobs.construtores);
  if (crew <= 0) return; // sem construtores, a obra espera
  s.centralUpgrade.progress = clamp(
    s.centralUpgrade.progress + crew / s.centralUpgrade.builderDays, 0, 1);
  if (s.centralUpgrade.progress < 1) return;
  s.centralUpgrade = null;
  s.tier = (s.tier ?? 0) + 1;
  s.centralReadyNotified = false;
  const def = TIERS[s.tier]!;
  const goldReward = s.tier * 25;
  applyEffects(s, { hope: 6 + s.tier * 2, gold: goldReward });
  s.decreePoints += 1; // a nova etapa assina o primeiro decreto de graça
  const unlocks = unlockNamesForTier(s.tier);
  chronicle(s, `Ampliou a Casa Central para ${centralName(s).toLowerCase()}: o povoado virou ${def.name.toLowerCase()}. Liberado: ${unlocks.join(", ").toLowerCase()}.`, "reino");
  msgs.push(`🎉 Casa Central ampliada: agora é ${centralName(s)} e ${s.kingdomName} virou ${def.name}! +${goldReward} ouro de festa, +1 decreto. Liberado: ${unlocks.join(", ")}.`);
}
function checkTierUp(s: GameState, msgs: string[]) {
  // nada sobe sozinho: quando os requisitos fecham, avisa uma vez e o
  // jogador manda ampliar a Casa Central tocando nela (ou na aba Reino).
  if (canUpgradeCentral(s)) {
    if (!s.centralReadyNotified) {
      s.centralReadyNotified = true;
      msgs.push(`🏛️ A Casa Central pode ser ampliada para ${CENTRAL_LEVELS[(s.tier ?? 0) + 1]?.name}: toque nela no mapa.`);
    }
  } else if (!s.centralUpgrade) {
    s.centralReadyNotified = false;
  }
}

// Profissões têm teto físico: comerciante sem mercado não vende nada,
// escriba sem biblioteca não pesquisa, agricultor sem campo não planta.
export const JOB_TIER: Record<JobId, number> = {
  agricultores: 0, lenhadores: 0, mineiros: 0, construtores: 0, ferreiros: 1,
  pescadores: 0, vaqueiros: 0, comerciantes: 1, sacerdotes: 2, escribas: 3,
};
export function jobCap(s: GameState, job: JobId): number {
  if ((s.tier ?? 0) < JOB_TIER[job]) return 0;
  switch (job) {
    case "agricultores": {
      const area = s.fields.reduce((a, f) => a + fieldArea(f), 0);
      return 6 + Math.ceil(area * 7) + buildingCount(s, "fazenda-galpao") * 4;
    }
    case "lenhadores": return 4 + (s.tier ?? 0) * 5 + Math.floor((s.forest ?? 80) / 14) + buildingCount(s, "lenhadora") * 6;
    case "mineiros": return 3 + (s.tier ?? 0) * 4 + (s.villages.includes("montanha") ? 8 : 0) + buildingCount(s, "pedreira") * 6;
    case "construtores": return 4 + (s.tier ?? 0) * 4;
    case "ferreiros": return buildingCount(s, "oficina") * 3 + buildingCount(s, "forja") * 5
      + buildingCount(s, "ferraria") * 7 + buildingCount(s, "fundicao") * 9
      + buildingCount(s, "joalheria") * 4; // lapidadores contam como ferreiros
    case "pescadores": return 4 + buildingCount(s, "porto") * 8 + (s.villages.includes("lago") || s.villages.includes("costa") ? 6 : 0);
    // vaga para conduzir aguardando e capturar, mesmo antes do 1º animal
    case "vaqueiros": return 2 + Math.ceil((herdTotal(s) + herdWaitingTotal(s)) / 9)
      + buildingCount(s, "curral") * 3 + buildingCount(s, "estabulo") * 4;
    case "comerciantes": return buildingCount(s, "mercado") * 8 + buildingCount(s, "porto") * 10 + buildingCount(s, "farol") * 4 + buildingCount(s, "taverna") * 3 + buildingCount(s, "praca-fonte") * 2;
    case "sacerdotes": return buildingCount(s, "templo") * 7;
    case "escribas": return buildingCount(s, "biblioteca") * 7 + buildingCount(s, "escola") * 3;
  }
}
// Área do campo em "hectares de jogo": 120×84 é a unidade que as culturas
// usam como rendimento-base. Campo maior = mais semente, mais mão de obra,
// mais colheita — proporcional, como tem que ser.
export const fieldArea = (f: { w: number; h: number }) => (f.w * f.h) / (120 * 84);
export const goodsTotal = (s: GameState) => Object.values(s.goods).reduce((a, b) => a + b, 0);
export function addGood(s: GameState, resId: string, qty: number) {
  s.goods[resId] = Math.max(0, Math.min(9999, (s.goods[resId] ?? 0) + qty));
}
// Ruído diário determinístico por mercadoria/mercado/dia: o preço anda
// todo dia (é o que faz o gráfico do mercado vivo e a especulação valerem).
function priceNoise(key: string, day: number): number {
  let h = 2166136261;
  const str = `${key}:${day}`;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) / 4294967295) * 2 - 1; // -1..1
}
// Preço de venda no mercado da capital: oscila com o tempo e a estação.
export function marketPrice(s: GameState, resId: string): number {
  const def = resourceById(resId);
  if (!def) return 1;
  const wave = 1 + Math.sin(s.totalDays / 23 + resId.length * 1.7) * 0.16;
  const seasonBoost = resId === "vinho" || resId === "queijo" || resId === "mel"
    ? (s.season === 3 ? 1.25 : 1) : resId === "remedios" && s.season === 3 ? 1.3 : 1;
  const jitter = 1 + priceNoise(`capital:${resId}`, s.totalDays) * 0.09;
  return Math.max(1, Math.round(def.basePrice * wave * seasonBoost * jitter * 10) / 10);
}
export const marketBuyPrice = (s: GameState, resId: string) =>
  Math.round(marketPrice(s, resId) * 1.4 * 10) / 10;
// Preço que um continente paga pela sua mercadoria (exportação).
export function continentBuyPrice(s: GameState, continentId: string, resId: string): number {
  const def = continentById(continentId);
  const res = resourceById(resId);
  if (!def || !res) return 1;
  const demand = def.demands.find((d) => d.res === resId);
  const st = s.continents[continentId];
  const econ = 0.75 + ((st?.stability ?? 60) / 100) * 0.5 + ((st?.wealth ?? 60) / 100) * 0.25;
  const mult = demand ? demand.mult : 0.85;
  const jitter = 1 + priceNoise(`${continentId}:${resId}`, s.totalDays) * 0.07;
  return Math.max(1, Math.round(res.basePrice * mult * econ * jitter * 10) / 10);
}
// Preço que você paga pela mercadoria de um continente (importação).
export function continentSellPrice(s: GameState, continentId: string, resId: string): number {
  const def = continentById(continentId);
  const res = resourceById(resId);
  if (!def || !res) return 1;
  const exp = def.exports.find((e) => e.res === resId);
  const st = s.continents[continentId];
  const econ = 1.15 - ((st?.stability ?? 60) / 100) * 0.3;
  const mult = exp ? exp.mult : 1.5;
  const jitter = 1 + priceNoise(`${continentId}:sell:${resId}`, s.totalDays) * 0.07;
  return Math.max(1, Math.round(res.basePrice * mult * econ * jitter * 10) / 10);
}

export const PRICE_HISTORY_DAYS = 60;
export function seedPriceHistory(s: GameState): Record<string, number[]> {
  const hist: Record<string, number[]> = {};
  const markets = ["capital", ...CONTINENTS.map((c) => c.id)];
  for (const res of RESOURCES) {
    for (const m of markets) {
      const series: number[] = [];
      for (let back = PRICE_HISTORY_DAYS - 1; back >= 0; back--) {
        const ghost = { ...s, totalDays: Math.max(0, s.totalDays - back) };
        series.push(m === "capital" ? marketPrice(ghost, res.id) : continentBuyPrice(ghost, m, res.id));
      }
      hist[`${m}:${res.id}`] = series;
    }
  }
  return hist;
}
function recordPrices(s: GameState) {
  if (!s.priceHistory) s.priceHistory = seedPriceHistory(s);
  for (const res of RESOURCES) {
    const cap = s.priceHistory[`capital:${res.id}`] ?? (s.priceHistory[`capital:${res.id}`] = []);
    cap.push(marketPrice(s, res.id));
    if (cap.length > PRICE_HISTORY_DAYS) cap.splice(0, cap.length - PRICE_HISTORY_DAYS);
    for (const c of CONTINENTS) {
      const key = `${c.id}:${res.id}`;
      const arr = s.priceHistory[key] ?? (s.priceHistory[key] = []);
      arr.push(continentBuyPrice(s, c.id, res.id));
      if (arr.length > PRICE_HISTORY_DAYS) arr.splice(0, arr.length - PRICE_HISTORY_DAYS);
    }
  }
}

export function defensePower(s: GameState): number {
  syncSoldierRanks(s);
  const ranks = s.soldierRanks ?? { recrutas: s.soldiers, soldados: 0, guardasReais: 0 };
  let p = s.soldiers * 2.2 + ranks.soldados * 0.5 + ranks.guardasReais * 1.4
    + s.pop * 0.045 + Math.min(14, drawingLength(s, "cerca") / 90)
    + Math.min(24, Math.floor(s.herds.cavalos ?? 0)) * 1.6; // cavalaria
  if (buildingCount(s, "muralha") > 0) p *= 1.4;
  if (buildingCount(s, "portao-muralha") > 0) p *= 1.18;
  if (buildingCount(s, "centro-treinamento") > 0) p *= 1.1;
  if (buildingCount(s, "torre") > 0) p *= 1.3;
  if (hasTech(s, "muralhas2")) p *= 1.3;
  if (hasLaw(s, "milicia")) p *= 1.25;
  if (hasLaw(s, "guardas-floresta")) p *= 1.1;
  if (hasTech(s, "forjas")) p *= 1.15;
  if (buildingCount(s, "ferraria") > 0) p *= 1.2;
  // armadura e arco da forja na mão da guarda: efeito real, por cobertura
  const armor = s.equipment?.armadura;
  const bow = s.equipment?.arco;
  if (armor && armor.tier > 0) p *= 1 + equipmentCoverage(s, "armadura", Math.max(1, s.soldiers)) * armor.tier * 0.09;
  if (bow && bow.tier > 0) p *= 1 + equipmentCoverage(s, "arco", Math.max(1, s.soldiers)) * bow.tier * 0.07;
  if (hasTech(s, "polvora")) p *= 1.45;
  return Math.round(p);
}

function chronicle(s: GameState, text: string, kind: ChronicleEntry["kind"] = "reino") {
  s.chronicle.unshift({ when: `${SEASONS[s.season]} · ano ${s.year}`, text, kind });
  if (s.chronicle.length > 140) s.chronicle.length = 140;
}

export function applyEffects(s: GameState, fx: Effects) {
  if (fx.gold) s.gold += fx.gold;
  if (fx.food) s.food = clamp(s.food + fx.food, 0, foodCap(s));
  if (fx.wood) s.wood = Math.max(0, s.wood + fx.wood);
  if (fx.stone) s.stone = Math.max(0, s.stone + fx.stone);
  if (fx.iron) s.iron = Math.max(0, s.iron + fx.iron);
  if (fx.seeds) s.seeds = Math.max(0, s.seeds + fx.seeds);
  if (fx.estrume) s.estrume = Math.max(0, s.estrume + fx.estrume);
  if (fx.water) s.water = clamp(s.water + fx.water, 0, waterCap(s));
  if (fx.hope) s.hope = clamp(s.hope + fx.hope, 0, 100);
  if (fx.discontent) s.discontent = clamp(s.discontent + fx.discontent, 0, 100);
  if (fx.pop) s.pop = Math.max(0, s.pop + fx.pop);
  if (fx.soldiers) s.soldiers = clamp(s.soldiers + fx.soldiers, 0, soldierCap(s) + 10);
  if (fx.relation) {
    const n = pick(s, s.neighbors.filter((x) => !x.conquered));
    if (n) n.relation = clamp(n.relation + fx.relation, -100, 100);
  }
}

// ------------------------------------------------------------ vida no vale
// Coleta, pedidos e pesca: o miúdo aconchegante do dia a dia. Nada disso
// substitui a gestão — é o tempero que faz o povo virar gente com nome.
export const friendshipHearts = (s: GameState) => clamp(Math.round((s.friendship ?? 0) / 10), 0, 10);
export function addFriendship(s: GameState, amount: number) {
  s.friendship = clamp((s.friendship ?? 20) + amount, 0, 100);
}

// Zonas de coleta seguem os biomas da seed: cogumelo na mata que a seed
// plantou, concha na costa que a seed desenhou, cristal no sopé dela.
function forageZones(): { kind: ForageKind[]; x: [number, number]; y: [number, number] }[] {
  const around = (b: { x: number; y: number; rx: number; ry: number }) =>
    ({ x: [b.x - b.rx * 0.85, b.x + b.rx * 0.85] as [number, number], y: [b.y - b.ry * 0.85, b.y + b.ry * 0.85] as [number, number] });
  const peaks = WORLD.peaks.slice(0, 4);
  return [
    // cada mancha de mata da seed oferece coleta: mundo maior, mais zonas
    ...WORLD.forests.map((f) => ({ kind: ["cogumelos", "mel-silvestre", "frutas"] as ForageKind[], ...around(f) })),
    { kind: ["ervas", "flores", "frutas"], ...around(WORLD.meadow) },
    { kind: ["ervas", "cogumelos"], ...around(WORLD.swamp) },
    { kind: ["conchas", "flores"], ...around(WORLD.coast) },
    ...peaks.map((peak) => ({
      kind: ["cristais", "castanhas"] as ForageKind[],
      x: [peak[0] - 210, peak[0] + 230] as [number, number],
      y: [peak[1] + 60, peak[1] + 185] as [number, number],
    })),
    { kind: ["frutas", "castanhas", "flores"], ...around(WORLD.dry) },
  ];
}
// Coleta no mapa acompanha o tamanho do mundo: Pequeno ~12 pontos,
// Médio ~20, Grande ~34 — sempre há o que achar explorando.
export const forageTarget = (): number => Math.round(12 * Math.sqrt(worldAreaK())) + 2;
export function spawnForage(s: GameState, target = forageTarget(), maxNew = Infinity) {
  if (!Array.isArray(s.forage)) s.forage = [];
  // arbusto coletado demais some do mapa: o alvo acompanha o bushStock
  // (coleta custa 0,09; rebrota 0,03/dia na primavera, 0,012 no verão)
  const effective = Math.round(target * clamp(s.bushStock ?? 0.9, 0.05, 1));
  let guard = 0;
  let born = 0;
  while (s.forage.length < effective && born < maxNew && guard < target * 9) {
    guard += 1;
    const zones = forageZones();
    const zone = zones[Math.floor(rand(s) * zones.length)]!;
    let kind = zone.kind[Math.floor(rand(s) * zone.kind.length)]!;
    // a estação manda no que a natureza oferece
    if (s.season === 2 && rand(s) < 0.45) kind = rand(s) < 0.5 ? "cogumelos" : "castanhas";
    if (s.season === 0 && rand(s) < 0.4) kind = rand(s) < 0.5 ? "flores" : "frutas";
    if (s.season === 3 && kind === "flores") kind = "castanhas";
    const x = zone.x[0] + rand(s) * (zone.x[1] - zone.x[0]);
    const y = zone.y[0] + rand(s) * (zone.y[1] - zone.y[0]);
    if (isWaterAt(x, y, 6) || isSeaAt(x, y)) continue;
    if (Math.hypot(x - CAPITAL.x, y - CAPITAL.y) < 120) continue; // fora da praça da Casa Central
    if (s.fields.some((f) => x > f.x - 8 && x < f.x + f.w + 8 && y > f.y - 8 && y < f.y + f.h + 8)) continue;
    if (s.buildings.some((b) => Math.hypot(b.x - x, b.y - y) < 52)) continue;
    if (s.forage.some((f) => Math.hypot(f.x - x, f.y - y) < 70)) continue;
    s.forage.push({ id: `coleta-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`, kind, x: Math.round(x), y: Math.round(y) });
    born += 1;
  }
}
export function collectForage(s: GameState, id: string): string {
  const spot = (s.forage ?? []).find((f) => f.id === id);
  if (spot) { revealAround(s, spot.x, spot.y, 135); refreshDiscovery(s); }
  if (!spot) return "Essa coleta já foi pega por alguém mais rápido.";
  s.forage = s.forage.filter((f) => f.id !== id);
  s.stats.forageCollected = (s.stats.forageCollected ?? 0) + 1;
  const label = FORAGE_LABELS[spot.kind].name;
  let gain = "";
  switch (spot.kind) {
    case "cogumelos": s.food = clamp(s.food + 14, 0, foodCap(s)); s.gold += 3; gain = "+14 comida, +3 ouro"; break;
    case "frutas": s.food = clamp(s.food + 12, 0, foodCap(s)); s.seeds += 4; gain = "+12 comida, +4 sementes"; break;
    case "ervas": addGood(s, "remedios", 3); gain = "+3 remédios de ervas"; break;
    case "conchas": s.gold += 8; gain = "+8 ouro de colecionadores"; break;
    case "castanhas": s.food = clamp(s.food + 18, 0, foodCap(s)); gain = "+18 comida guardável"; break;
    case "flores": applyEffects(s, { hope: 2 }); addFriendship(s, 1.2); gain = "+2 esperança, o povo sorriu"; break;
    case "mel-silvestre": addGood(s, "mel", 4); gain = "+4 de mel no armazém"; break;
    case "cristais": s.gold += 12; gain = "+12 ouro de cristais da encosta"; break;
  }
  if (spot.kind !== "flores" && rand(s) < 0.35) addFriendship(s, 0.6);
  // arbusto coletado esgota e rebrota na estação certa: sem reposição
  // instantânea — o próximo ponto nasce no tick, aos poucos
  s.bushStock = clamp((s.bushStock ?? 0.9) - 0.09, 0.08, 1);
  extractFromNodes(s, ["arbusto"], 2, "coleta");
  return `${label}: ${gain}.`;
}

// Lugares antigos: explorar (a névoa abrir sobre ele) descobre o POI.
// Natureza (bosque/fonte/farol) celebra na chegada; tesouro (ruína,
// túmulo, mina, torre, círculo) aguarda ruinExpedition com escolha.
export function claimExploredPois(s: GameState): string[] {
  if (!Array.isArray(s.poisClaimed)) s.poisClaimed = [];
  const msgs: string[] = [];
  for (const poi of WORLD.pois ?? []) {
    if (s.poisClaimed.includes(poi.id)) continue;
    if (!exploredAt(s, poi.x, poi.y)) continue;
    // lugar antigo com tesouro não se saqueia sozinho: descoberto fica
    // aguardando a expedição da coroa (cautela ou ousadia)
    if (poi.kind === "ruina" || poi.kind === "tumulo" || poi.kind === "mina"
      || poi.kind === "torre" || poi.kind === "circulo") {
      if (!Array.isArray(s.poisDiscovered)) s.poisDiscovered = [];
      if (!s.poisDiscovered.includes(poi.id)) {
        s.poisDiscovered.push(poi.id);
        msgs.push(`🏛 ${poi.name} (${POI_LABELS[poi.kind].toLowerCase()}) descoberto! Mande uma expedição — com cautela ou ousadia — para explorar.`);
        chronicle(s, `Exploradores avistaram ${poi.name}; a coroa ainda decide como entrar.`, "reino");
      }
      continue;
    }
    s.poisClaimed.push(poi.id);
    let gain = "";
    // bosque/fonte/farol são natureza: chegar já celebra (fase 1).
    // Tesouro antigo espera ruinExpedition, acima.
    switch (poi.kind) {
      case "bosque": applyEffects(s, { hope: 4 }); addFriendship(s, 2); gain = "+4 esperança: o povo faz festa sob as copas"; break;
      case "fonte": s.water = clamp(s.water + 26, 0, waterCap(s)); applyEffects(s, { hope: 2 }); gain = "+26 de água pura da fonte"; break;
      case "farol": s.gold += 60; addGood(s, "sal", 8); gain = "+60 ouro e +8 sal guardados no farol"; break;
    }
    msgs.push(`🏛 ${poi.name} (${POI_LABELS[poi.kind].toLowerCase()}) explorado: ${gain}.`);
    chronicle(s, `Exploradores da coroa chegaram a ${poi.name}: ${gain}.`, "reino");
  }
  return msgs;
}

// Cavernas: sem marcador prévio — a entrada só aparece quando a
// exploração cobre o lugar ou obra/estrada/campo/caravana chega perto.
// Descobrir celebra na crônica, abre o entorno no mapa e libera os veios
// de diamante de dentro (extração ainda pede Cidade, minTier 3).
export function discoverCaves(s: GameState): string[] {
  ensureOreState(s);
  const msgs: string[] = [];
  for (const cave of caves()) {
    if (s.cavesFound.includes(cave.id)) continue;
    const nearBuilding = (s.buildings ?? []).some((b) =>
      b.built >= 1 && Math.hypot(b.x - cave.x, b.y - cave.y) <= 190);
    const nearRoad = (s.drawings ?? []).some((d) =>
      d.kind === "estrada"
      && d.points.some(([x, y]) => Math.hypot(x - cave.x, y - cave.y) <= 160));
    const nearField = (s.fields ?? []).some((f) =>
      Math.hypot(f.x + f.w / 2 - cave.x, f.y + f.h / 2 - cave.y) <= 210);
    const nearCaravan = (s.caravans ?? []).some((car) => {
      const road = (s.drawings ?? []).find((d) => d.id === car.drawingId);
      if (!road || road.points.length < 2) return false;
      const idx = Math.min(road.points.length - 1,
        Math.floor(car.progress * (road.points.length - 1)));
      const pt = road.points[idx]!;
      return Math.hypot(pt[0] - cave.x, pt[1] - cave.y) <= 190;
    });
    if (!exploredAt(s, cave.x, cave.y) && !nearBuilding && !nearRoad && !nearField && !nearCaravan) {
      continue;
    }
    s.cavesFound.push(cave.id);
    s.stats.cavesFound = (s.stats.cavesFound ?? 0) + 1;
    applyEffects(s, { hope: 3 });
    revealAround(s, cave.x, cave.y, 230);
    chronicle(s, `Exploradores acharam a entrada de ${cave.name}: ar frio, eco fundo e brilho de pedra rara lá dentro. Diamante só nasce em caverna assim.`, "reino");
    msgs.push(`🕳️ Caverna descoberta: ${cave.name}! Veios de diamante podem ser extraídos de dentro (a partir de Cidade).`);
  }
  return msgs;
}

const REQUESTERS = ["Ana, a padeira", "Bento, o lenhador", "Clara, a pescadora", "Duarte, o ferreiro",
  "Elisa, a tecelã", "Fábio, o vaqueiro", "Graça, a curandeira", "Heitor, o pedreiro",
  "Inês, a agricultora", "João, o carroceiro", "Lia, a escriba", "Miguel, o pescador",
  "Nina, a apicultora", "Otávio, o taverneiro", "Pilar, a pastora", "Rui, o guarda",
  "Sara, a moleira", "Tomás, o carpinteiro", "Vera, a rendeira", "Marta, a parteira"];
export function requestStock(s: GameState, r: VillagerRequest): number {
  switch (r.kind) {
    case "food": return Math.floor(s.food);
    case "wood": return Math.floor(s.wood);
    case "stone": return Math.floor(s.stone);
    case "seeds": return Math.floor(s.seeds);
    case "good": return Math.floor(s.goods[r.resId ?? ""] ?? 0);
  }
}
export function requestNeedLabel(r: VillagerRequest): string {
  const name = r.kind === "food" ? "de comida" : r.kind === "wood" ? "de madeira"
    : r.kind === "stone" ? "de pedra" : r.kind === "seeds" ? "de sementes"
    : `de ${resourceById(r.resId ?? "")?.name.toLowerCase() ?? r.resId}`;
  return `${r.qty} ${name}`;
}
export function generateRequest(s: GameState): VillagerRequest | null {
  if (!Array.isArray(s.requests)) s.requests = [];
  if (s.requests.length >= 3) return null;
  const from = REQUESTERS[Math.floor(rand(s) * REQUESTERS.length)]!;
  const scale = 1 + (s.tier ?? 0) * 0.45;
  const options: { kind: RequestKind; resId?: string; qty: number; text: string }[] = [
    { kind: "food", qty: Math.round(ri(s, 18, 34) * scale), text: "A despensa de casa secou e as crianças comem como passarinhos. Pode separar um tanto de comida?" },
    { kind: "wood", qty: Math.round(ri(s, 16, 30) * scale), text: "O telhado gemeu na última ventania. Madeira boa salva a casa antes do inverno." },
    { kind: "stone", qty: Math.round(ri(s, 10, 22) * scale), text: "Quero levantar um forno de pedra no quintal. Falta só a pedra, a vontade já tenho." },
    { kind: "seeds", qty: Math.round(ri(s, 12, 24) * scale), text: "Guardei um canteiro atrás de casa. Com sementes, planto para a rua inteira." },
  ];
  const goodsPool = ["queijo", "mel", "remedios", "sal", "tecido", "ceramica"]
    .filter((id) => (s.tier ?? 0) >= 1 || id === "sal" || id === "remedios");
  if (goodsPool.length) {
    const resId = goodsPool[Math.floor(rand(s) * goodsPool.length)]!;
    options.push({
      kind: "good", resId, qty: ri(s, 3, 7),
      text: `É aniversário da minha mãe e quero fazer bonito: ${resourceById(resId)?.name.toLowerCase()} faria a festa.`,
    });
  }
  const pickOpt = options[Math.floor(rand(s) * options.length)]!;
  const baseValue = pickOpt.kind === "good"
    ? pickOpt.qty * (resourceById(pickOpt.resId ?? "")?.basePrice ?? 4)
    : pickOpt.qty * (pickOpt.kind === "food" ? 0.7 : 0.9);
  const req: VillagerRequest = {
    id: `pedido-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    from, text: pickOpt.text, kind: pickOpt.kind, resId: pickOpt.resId,
    qty: pickOpt.qty,
    rewardGold: Math.max(8, Math.round(baseValue * 1.05 + ri(s, 2, 6))),
    expiresDay: s.totalDays + ri(s, 6, 10),
  };
  s.requests.push(req);
  return req;
}
export function fulfillRequest(s: GameState, id: string): string {
  const req = (s.requests ?? []).find((r) => r.id === id);
  if (!req) return "Esse pedido já foi atendido ou venceu.";
  if (requestStock(s, req) < req.qty) {
    return `Ainda falta: ${req.from.split(",")[0]} precisa de ${requestNeedLabel(req)} (você tem ${requestStock(s, req)}).`;
  }
  switch (req.kind) {
    case "food": s.food -= req.qty; break;
    case "wood": s.wood -= req.qty; break;
    case "stone": s.stone -= req.qty; break;
    case "seeds": s.seeds -= req.qty; break;
    case "good": s.goods[req.resId ?? ""] = Math.max(0, (s.goods[req.resId ?? ""] ?? 0) - req.qty); break;
  }
  const boxBonus = buildingCount(s, "caixa-entregas") > 0 ? 1.3 : 1;
  const gold = Math.round(req.rewardGold * boxBonus);
  s.gold += gold;
  addFriendship(s, buildingCount(s, "caixa-entregas") > 0 ? 4.2 : 3.2);
  applyEffects(s, { hope: 1.5 });
  s.stats.requestsDone = (s.stats.requestsDone ?? 0) + 1;
  s.requests = s.requests.filter((r) => r.id !== id);
  chronicle(s, `${req.from.split(",")[0]} recebeu a entrega da coroa e espalhou a notícia com um sorriso.`, "reino");
  return `Entrega feita para ${req.from.split(",")[0]}: +${gold} ouro e corações de amizade.`;
}
export function dismissRequest(s: GameState, id: string): string {
  const req = (s.requests ?? []).find((r) => r.id === id);
  if (!req) return "Esse pedido já saiu do quadro.";
  s.requests = s.requests.filter((r) => r.id !== id);
  addFriendship(s, -0.8);
  return `Pedido de ${req.from.split(",")[0]} retirado do quadro.`;
}

// Pesca da coroa: poucos lançamentos por dia, fisgada na zona certa rende
// peixe, e de vez em quando um tesouro esquecido no fundo do rio.
export const FISH_CASTS_PER_DAY = 6;
export function fishCatch(s: GameState, quality: number, spotName: string): string {
  if ((s.fishCastsToday ?? 0) >= FISH_CASTS_PER_DAY) {
    return "A vara da coroa descansou por hoje: volte amanhã para pescar de novo.";
  }
  s.fishCastsToday = (s.fishCastsToday ?? 0) + 1;
  const left = FISH_CASTS_PER_DAY - s.fishCastsToday;
  if (quality <= 0.05) return `O peixe escapou no ${spotName}… restam ${left} lançamentos hoje.`;
  const weatherBonus = s.weather === "chuva" ? 1.25 : s.weather === "vento" ? 1.12 : 1;
  const food = Math.max(3, Math.round((5 + quality * 17) * weatherBonus * (s.season === 3 ? 0.75 : 1)));
  s.food = clamp(s.food + food, 0, foodCap(s));
  s.fishStock = clamp((s.fishStock ?? 0.9) - 0.01, 0.08, 1);
  s.stats.fishCaught = (s.stats.fishCaught ?? 0) + 1;
  let extra = "";
  const roll = rand(s);
  if (quality > 0.86 && roll < 0.16) {
    const gold = ri(s, 18, 38);
    s.gold += gold;
    extra = ` E um baúzinho encharcado com ${gold} ouro!`;
    chronicle(s, `Pescaria de sorte no ${spotName}: um baú antigo subiu na linha da coroa.`, "reino");
  } else if (quality > 0.7) {
    addGood(s, "sal", 2);
    extra = " Peixe grande: +2 de sal para conservar.";
  }
  const size = quality > 0.86 ? "peixão dourado" : quality > 0.62 ? "peixe graúdo" : quality > 0.34 ? "peixe honesto" : "peixinho teimoso";
  return `Fisgou um ${size} no ${spotName}: +${food} comida.${extra} Restam ${left} lançamentos hoje.`;
}

// ---------------------------------------------------------------- novo jogo
export function newGame(opts: {
  kingdomName: string; kingName: string;
  difficulty: GameState["difficulty"]; startPos: GameState["startPos"];
  seed?: string; // seed do mundo; vazia = sorteia uma e guarda no save
  worldSize?: WorldSizeId; // Pequeno/Médio/Grande; padrão Médio
}): GameState {
  const worldSeed = (opts.seed ?? "").trim().toLowerCase() || randomSeedText();
  const worldSize = worldSizeDef(opts.worldSize).id;
  const world = applyWorld(worldSeed, opts.startPos, undefined, worldSize);
  const seed = world.seedNum;
  const diff = opts.difficulty === "facil" ? 1.4 : opts.difficulty === "dificil" ? 0.72 : 1;
  // Começo de verdade: um acampamento de barracas ao redor da Cisterna,
  // poucas famílias, quase nada no estoque e nenhum campo demarcado.
  // Tudo — casas, celeiro, mercado, leis, porto — é construído pelo jogador.
  const s: GameState = {
    version: 20,
    kingdomName: opts.kingdomName.trim() || suggestKingdomName(worldSeed),
    kingName: opts.kingName.trim() || suggestKingName(`${worldSeed}-coroa`),
    kingAge: 34, heirName: "Princesa Lia", heirAge: 12,
    difficulty: opts.difficulty, startPos: opts.startPos,
    worldSeed, worldSize, neighborIds: [...world.neighborIds], regionIds: [...world.regionIds],
    homeX: world.start.x, homeY: world.start.y, startLabel: world.startLabel,
    year: 1, season: 0, day: 0, totalDays: 0,
    gold: Math.round(35 * diff), food: Math.round(175 * diff),
    wood: Math.round(95 * diff), stone: 15, iron: 0, seeds: Math.round(60 * diff),
    estrume: 0,
    // nenhum animal doméstico sem cercado: o rebanho nasce da captura
    // dos vaqueiros depois do primeiro curral ou cerca fechada
    herds: { vacas: 0, ovelhas: 0, cabras: 0, porcos: 0, galinhas: 0, cavalos: 0 },
    herdsWaiting: { vacas: 0, ovelhas: 0, cabras: 0, porcos: 0, galinhas: 0, cavalos: 0 },
    villages: [], threat: null,
    water: 64, pop: 26, hope: 58, discontent: 16, soldiers: 0,
    tax: 1, ration: 1, decreePoints: 0,
    jobs: { agricultores: 5, lenhadores: 4, mineiros: 1, construtores: 3, ferreiros: 0, escribas: 0, sacerdotes: 0, comerciantes: 0, vaqueiros: 1, pescadores: 2 },
    fields: [], // nenhum quadrado pré-determinado: o jogador demarca onde plantar
    buildings: [], // nenhuma obra pronta: casas e celeiro saem da madeira cortada
    laws: [], lawCooldown: 0,
    techs: [], research: null,
    neighbors: activeNeighbors().map((n) => ({
      id: n.id, relation: n.baseRelation,
      strength: n.strength, trade: false, allied: false, conquered: false,
    })),
    pendingEvent: null, seenEvents: [],
    chronicle: [], objectivesDone: [],
    expedition: null, war: null, festivalDays: 0, heatwaveDays: 0,
    weather: "sol", weatherDaysLeft: 4, immigrationCooldown: 6, centralUpgrade: null, crisis: 14, report: null, gameOver: null, continueSandbox: false,
    goods: { sal: 6, vinho: 0, azeite: 0, tecido: 0, couro: 2, la: 2, queijo: 0, mel: 0,
      especiarias: 0, cafe: 0, acucar: 0, vidro: 0, bronze: 0, carvao: 0, gemas: 0, peles: 0,
      seda: 0, perfumes: 0, remedios: 2, ceramica: 2 },
    continents: Object.fromEntries(CONTINENTS.map((c) => [c.id, {
      relation: c.baseRelation, route: false, stability: c.baseStability, wealth: c.baseWealth,
    }])),
    shipments: [], specialists: [], npcTalkDay: {},
    drawings: [], priceHistory: {},
    caravans: [], disaster: null, disasterCooldown: 45, regionClaims: {},
    festivalOffer: null, festival: null,
    tier: 0, forest: 88, clearings: [], groves: [],
    forestMode: "sustentavel", felledTrees: [], saplings: [], plantedTrees: [],
    firewood: 26, rainReserve: 8, dryDays: 0, trails: [], rockStock: 0.92, bushStock: 0.9,
    ores: { ferro: 0, cobre: 0, ouro: 0 },
    oreStock: emptyOreStock(), cavesFound: [], orePrestige: [],
    bars: { cobre: 0, aco: 0, ouro: 0, bronze: 0, prata: 0, platina: 0 },
    equipment: emptyEquipment(), forgeQueue: [], forgeProgress: 0,
    reserveTargets: null, zones: [], depletedNodes: {}, nodeStock: {},
    felledTreeDays: {}, fishStock: 0.9, markedNodes: [],
    resourceDelta: {},
    explored: emptyExplored(), discovered: [], waypoints: [],
    friendship: 24, requests: [], forage: [], fishCastsToday: 0, poisClaimed: [],
    stats: { harvests: 0, lawsSigned: 0, warsWon: 0, decisions: 0, planted: 0, built: 0,
      threatsRepelled: 0, villagesFounded: 0, cropsPlanted: [],
      routesOpened: 0, goodsSoldGold: 0, shipmentsDone: 0,
      bridgesBuilt: 0, caravansDone: 0, caravansRobbed: 0,
      disastersSurvived: 0, festivalsHeld: 0, regionsClaimed: 0,
      requestsDone: 0, forageCollected: 0, fishCaught: 0, goldHarvests: 0,
      treesFelled: 0, treesPlanted: 0, oresMined: 0, barsForged: 0, toolsForged: 0,
      oresSoldGold: 0, cavesFound: 0 },
    seasonStats: { foodIn: 0, foodOut: 0, goldIn: 0, goldOut: 0, deaths: 0, births: 0, harvests: 0 },
    people: [], soldierRanks: { recrutas: 0, soldados: 0, guardasReais: 0 },
    scouts: [], thiefEvent: null, caveState: {}, seasonSummary: null,
    seasonCounters: { births: 0, arrivals: 0, deaths: 0, departures: 0, harvestedFood: 0 },
    poisDiscovered: [], thiefCooldownUntil: 0, soldierTraining: 0,
    demographicCarry: { births: 0, deaths: 0 },
    rng: seed,
  };
  // relações iniciais também nascem da seed: mesmo mundo, mesmos vizinhos
  for (const n of s.neighbors) n.relation += Math.round((rand(s) - 0.5) * 16);
  if (opts.startPos === "costa") { s.gold += 45; s.food -= 25; s.jobs.pescadores += 1; s.jobs.agricultores -= 1; }
  if (opts.startPos === "montanha") { s.stone += 45; s.iron += 8; s.food -= 20; s.water += 8; s.jobs.mineiros += 1; s.jobs.lenhadores -= 1; }
  if (opts.startPos === "delta") { s.seeds += 25; s.food += 35; }
  if (opts.startPos === "aleatorio") { s.food += 15; s.seeds += 10; }
  s.priceHistory = seedPriceHistory(s);
  chronicle(s, `${s.kingName} levantou a cabana da coroa — a futura Casa Central — em ${world.startLabel.toLowerCase()} (${world.startTraits.join(", ")}), com 26 aldeões ao redor. Mundo ${worldSizeDef(worldSize).label.toLowerCase()} (${world.width}×${world.height}), com ${world.neighborIds.length - 1} reinos e ${world.regionIds.length - 1} regiões no continente — e a Ilha Longínqua esperando por último. O resto do mapa é terra livre: nada vem pronto.`, "reino");
  chronicle(s, "Primeiras ordens: demarcar um campo onde quiser e plantar, mandar lenhadores à floresta e levantar casas e um celeiro onde você apontar no mapa.", "reino");
  chronicle(s, "Animal doméstico só vive em cercado: levante um curral ou desenhe uma cerca fechada e os vaqueiros capturam o primeiro rebanho aos poucos. Sem cercado, não há gado solto pelo povoado.", "reino");
  chronicle(s, "Famílias novas só chegam se houver teto, comida e esperança. Crescer é o jogo.", "crise");
  // o mapa nasce escuro: só o entorno da Casa Central é conhecido.
  // Estrada, caravana, expedição e navio desenham o resto do mundo.
  revealAround(s, world.start.x, world.start.y, 350);
  refreshDiscovery(s);
  chronicle(s, "O mapa da coroa começa quase em branco: estradas revelam o mundo. Abra o minimapa para ver o que já se conhece — e construa caminho até o desconhecido.", "reino");
  spawnForage(s);
  generateRequest(s);
  ensurePhase2(s); // famílias nomeadas derivadas dos 26 aldeões
  ensureGeo(s);
  return s;
}

// ------------------------------------------------------- migração de saves
// Saves da versão anterior ganham os sistemas novos sem perder o reinado:
// campos e lotes são reposicionados no mapa maior, vizinhos novos chegam,
// e animal sem cercado vai aguardar vaga em vez de ficar solto no mapa.
export function migrateSave(raw: GameState): GameState {
  const s = raw as GameState & Record<string, unknown>;
  // mundo por seed (v10): save antigo é do continente clássico e continua
  // nele; save novo reaplica a própria seed antes de qualquer regra ler
  // rio, costa ou Casa Central.
  if (typeof s.worldSeed !== "string" || !s.worldSeed) s.worldSeed = CLASSIC_SEED;
  if (!["aleatorio", "delta", "costa", "montanha"].includes(s.startPos as string)) s.startPos = "aleatorio";
  // tamanho do mundo (v14): os degraus subiram (Pequeno/Médio/Grande
  // maiores), mas save de antes guarda as dimensões de nascimento como
  // tamanho legado — mesmo mapa, coordenadas, obras e exploração.
  if ((s.version ?? 0) < 14) {
    const old = s.worldSize as string | undefined;
    s.worldSize = (old === "pequeno" || old === "medio" || old === "grande"
      ? `${old}-legado`
      : old) as WorldSizeId;
  }
  s.worldSize = worldSizeDef(s.worldSize as string | undefined).id;
  if (!Array.isArray(s.poisClaimed)) s.poisClaimed = [];
  const savedHome = typeof s.homeX === "number" && typeof s.homeY === "number"
    ? { x: s.homeX, y: s.homeY } : undefined;
  // reinos por tamanho (v15): save de antes nasceu com o conjunto
  // completo (8 reinos + ilha, 7 regiões + ilha) e continua com ele —
  // contagem e posições não mudam. Só mundo novo usa a regra do tamanho.
  if (!Array.isArray(s.neighborIds) || s.neighborIds.length === 0) s.neighborIds = [...ALL_NEIGHBOR_IDS];
  if (!Array.isArray(s.regionIds) || s.regionIds.length === 0) s.regionIds = [...ALL_REGION_IDS];
  const world = applyWorld(s.worldSeed, s.startPos as StartMode, savedHome, s.worldSize,
    { neighborIds: s.neighborIds, regionIds: s.regionIds });
  // a crônica antiga chamava o povo de "almas": vira aldeões na leitura
  if (Array.isArray(s.chronicle)) {
    for (const entry of s.chronicle) {
      if (entry && typeof entry.text === "string") {
        entry.text = entry.text.replace(/\balmas\b/g, "aldeões").replace(/\b1 aldeões\b/g, "1 aldeão");
      }
    }
  }
  if (Array.isArray(s.report)) {
    s.report = s.report.map((line) => typeof line === "string"
      ? line.replace(/\balmas\b/g, "aldeões") : line);
  }
  // a Casa Central fica onde o save diz (se o ponto virou água/montanha no
  // gerador novo, o mundo escolhe outro e o save acompanha)
  s.homeX = world.start.x;
  s.homeY = world.start.y;
  if (typeof s.startLabel !== "string" || !s.startLabel) s.startLabel = world.startLabel;
  if (typeof s.estrume !== "number") s.estrume = 25;
  // sem registro de rebanho não se inventa animal: cercado primeiro,
  // captura depois (o excedente de save antigo é tratado no fim da
  // migração, já com obras e cercas normalizadas)
  if (!s.herds) s.herds = { vacas: 0, ovelhas: 0, cabras: 0, porcos: 0, galinhas: 0, cavalos: 0 };
  if (!Array.isArray(s.villages)) s.villages = [];
  if (s.threat === undefined) s.threat = null;
  if (typeof s.jobs.vaqueiros !== "number") s.jobs.vaqueiros = 4;
  if (typeof s.jobs.pescadores !== "number") s.jobs.pescadores = 3;
  if (typeof s.jobs.ferreiros !== "number") s.jobs.ferreiros = 0;
  if (typeof s.stats.threatsRepelled !== "number") s.stats.threatsRepelled = 0;
  if (typeof s.stats.villagesFounded !== "number") s.stats.villagesFounded = 0;
  if (!Array.isArray(s.stats.cropsPlanted)) s.stats.cropsPlanted = [];
  // campos pré-determinados das versões antigas somem: só fica o que o
  // jogador demarcou (campo com cultura no chão vira campo livre dele).
  s.fields = s.fields.filter((f) => f && typeof f.x === "number")
    .filter((f) => f.id.startsWith("campo-livre-") || (f.stage !== "vazio" && f.stage !== "pousio"))
    .map((f) => f.id.startsWith("campo-livre-") ? f : { ...f, id: `campo-livre-legado-${f.id}` });
  for (const b of s.buildings) if (typeof b.level !== "number") b.level = 1;
  if (!Array.isArray(s.clearings)) s.clearings = [];
  if (!Array.isArray(s.groves)) s.groves = [];
  // vizinhos deste mundo entram no tabuleiro (e só eles)
  s.neighbors = s.neighbors.filter((n) => s.neighborIds.includes(n.id));
  for (const def of activeNeighbors()) {
    if (!s.neighbors.some((n) => n.id === def.id)) {
      s.neighbors.push({ id: def.id, relation: def.baseRelation, strength: def.strength, trade: false, allied: false, conquered: false });
    }
  }
  // mundo além-mar: armazém, continentes, rotas e especialistas
  if (!s.goods || typeof s.goods !== "object") {
    s.goods = { sal: 24, vinho: 8, azeite: 6, tecido: 6, couro: 10, la: 14, queijo: 10, mel: 6,
      acucar: 2, vidro: 2, bronze: 4, carvao: 16, peles: 3, perfumes: 1, remedios: 6, ceramica: 8 };
  }
  for (const r of RESOURCES) if (typeof s.goods[r.id] !== "number") s.goods[r.id] = 0;
  if (!s.continents || typeof s.continents !== "object") s.continents = {};
  for (const c of CONTINENTS) {
    if (!s.continents[c.id]) {
      s.continents[c.id] = { relation: c.baseRelation, route: false, stability: c.baseStability, wealth: c.baseWealth };
    }
  }
  if (!Array.isArray(s.shipments)) s.shipments = [];
  if (!Array.isArray(s.specialists)) s.specialists = [];
  if (!s.npcTalkDay || typeof s.npcTalkDay !== "object") s.npcTalkDay = {};
  if (typeof s.stats.routesOpened !== "number") s.stats.routesOpened = 0;
  if (typeof s.stats.goodsSoldGold !== "number") s.stats.goodsSoldGold = 0;
  if (typeof s.stats.shipmentsDone !== "number") s.stats.shipmentsDone = 0;
  if (!Array.isArray(s.drawings)) s.drawings = [];
  if (!s.priceHistory || typeof s.priceHistory !== "object" || !s.priceHistory["capital:vinho"]) {
    s.priceHistory = seedPriceHistory(s);
  }
  if (typeof s.forest !== "number") s.forest = 80;
  if (typeof s.tier !== "number") {
    // reino antigo entra na etapa que já conquistou (população + obras)
    s.tier = 0;
    s.tier = eligibleTier(s);
    if (s.pop >= 150 && s.tier < 2) s.tier = 2; // quem já era capital não regride
  }
  if (!Array.isArray(s.caravans)) s.caravans = [];
  if (s.disaster === undefined) s.disaster = null;
  if (typeof s.disasterCooldown !== "number") s.disasterCooldown = 30;
  if (!s.regionClaims || typeof s.regionClaims !== "object") s.regionClaims = {};
  if (s.festivalOffer === undefined) s.festivalOffer = null;
  if (s.festival === undefined) s.festival = null;
  for (const k of ["bridgesBuilt", "caravansDone", "caravansRobbed", "disastersSurvived", "festivalsHeld", "regionsClaimed"] as const) {
    if (typeof s.stats[k] !== "number") s.stats[k] = 0;
  }
  // estradas antigas que já cruzavam o rio ganham suas pontes no mapa
  for (const d of s.drawings) {
    if (d.kind === "estrada" && typeof d.bridges !== "number") {
      d.bridges = pathRuns(d.points).crossings;
    }
  }
  // ritmo Manor Lords (v8): clima em frentes, imigração com cadência,
  // Casa Central em obra e prioridade/pausa por obra — save antigo entra
  // com os padrões calmos, sem perder o reinado.
  if (typeof s.weatherDaysLeft !== "number") s.weatherDaysLeft = 3;
  if (typeof s.immigrationCooldown !== "number") s.immigrationCooldown = 0;
  if (s.centralUpgrade === undefined) s.centralUpgrade = null;
  for (const b of s.buildings) {
    if (typeof b.priority !== "boolean") b.priority = false;
    if (typeof b.paused !== "boolean") b.paused = false;
  }
  // vida no vale (v9): amizade, pedidos, coleta e pesca entram sem
  // apagar nada do reinado — o mapa amanhece com coleta da estação.
  if (typeof s.friendship !== "number") s.friendship = 24;
  if (!Array.isArray(s.requests)) s.requests = [];
  if (!Array.isArray(s.forage)) s.forage = [];
  if (typeof s.fishCastsToday !== "number") s.fishCastsToday = 0;
  for (const k of ["requestsDone", "forageCollected", "fishCaught", "goldHarvests"] as const) {
    if (typeof s.stats[k] !== "number") s.stats[k] = 0;
  }
  if (s.forage.length === 0) spawnForage(s);
  if (s.requests.length === 0) generateRequest(s);
  // mapa de exploração (v12): save antigo não perde o que já conhece —
  // o entorno da capital, as estradas já construídas, obras, campos,
  // aldeias fundadas e vizinhos com quem já há trato entram revelados.
  if (typeof s.explored !== "string" || s.explored.length !== exploreLen()) {
    s.explored = emptyExplored();
    s.discovered = Array.isArray(s.discovered) ? s.discovered : [];
    s.waypoints = Array.isArray(s.waypoints) ? s.waypoints : [];
    revealAround(s, CAPITAL.x, CAPITAL.y, 400);
    for (const d of s.drawings ?? []) {
      if (d.kind === "estrada") revealPath(s, d.points, 175);
      else if (d.kind === "cerca") revealPath(s, d.points, 105);
      else if (d.points.length >= 2) {
        revealAround(s, (d.points[0]![0] + d.points[1]![0]) / 2,
          (d.points[0]![1] + d.points[1]![1]) / 2, 150);
      }
    }
    for (const b of s.buildings) revealAround(s, b.x, b.y, 175);
    for (const f of s.fields) revealAround(s, f.x + f.w / 2, f.y + f.h / 2, 175);
    for (const regionId of s.villages) {
      const def = regionById(regionId);
      if (def) discoverPlace(s, def.id, def.x, def.y, 300);
    }
    for (const regionId of Object.keys(s.regionClaims ?? {})) {
      if (s.regionClaims[regionId] !== "coroa") continue;
      const def = regionById(regionId);
      if (def) discoverPlace(s, def.id, def.x, def.y, 260);
    }
    for (const n of s.neighbors) {
      if (!n.trade && !n.allied && !n.conquered) continue;
      const def = NEIGHBORS.find((d) => d.id === n.id);
      if (def) discoverPlace(s, def.id, def.x, def.y, 270);
    }
    if (s.war) {
      const def = NEIGHBORS.find((d) => d.id === s.war!.neighborId);
      if (def) discoverPlace(s, def.id, def.x, def.y, 270);
    }
    refreshDiscovery(s);
  }
  ensureExploration(s);
  // mundo vivo e sustentável (v16): save antigo ganha as regras novas sem
  // perder obra, estrada, campo ou aldeão. Obra longe já construída fica
  // de pé (só bônus de produção pede rede); a mata começa sustentável.
  if (!["sustentavel", "livre", "preservar"].includes(s.forestMode as string)) s.forestMode = "sustentavel";
  if (!Array.isArray(s.felledTrees)) s.felledTrees = [];
  if (!Array.isArray(s.saplings)) s.saplings = [];
  if (!Array.isArray(s.plantedTrees)) s.plantedTrees = [];
  if (typeof s.firewood !== "number") s.firewood = 30;
  if (typeof s.rainReserve !== "number") s.rainReserve = 8;
  if (typeof s.dryDays !== "number") s.dryDays = 0;
  if (!Array.isArray(s.trails)) s.trails = [];
  if (typeof s.rockStock !== "number") s.rockStock = 0.9;
  if (typeof s.bushStock !== "number") s.bushStock = 0.9;
  for (const f of s.fields) if (typeof f.moisture !== "number") f.moisture = 0.55;
  for (const k of ["treesFelled", "treesPlanted"] as const) {
    if (typeof s.stats[k] !== "number") s.stats[k] = 0;
  }
  // recursos e forja (v17): save antigo ganha minérios, equipamentos,
  // metas automáticas e zonas vazias sem perder nada — o ferro que já
  // estava no estoque continua valendo como barra de ferro.
  if (!s.ores || typeof s.ores !== "object") s.ores = { ferro: 0, cobre: 0, ouro: 0 };
  for (const k of ["ferro", "cobre", "ouro"] as const) {
    if (typeof s.ores[k] !== "number" || !Number.isFinite(s.ores[k])) s.ores[k] = 0;
  }
  if (!s.bars || typeof s.bars !== "object") {
    s.bars = { cobre: 0, aco: 0, ouro: 0, bronze: 0, prata: 0, platina: 0 };
  }
  for (const k of ["cobre", "aco", "ouro", "bronze", "prata", "platina"] as const) {
    if (typeof s.bars[k] !== "number" || !Number.isFinite(s.bars[k])) s.bars[k] = 0;
  }
  if (!s.equipment || typeof s.equipment !== "object") s.equipment = emptyEquipment();
  for (const k of Object.keys(emptyEquipment()) as ToolKind[]) {
    const eq = s.equipment[k];
    if (!eq || typeof eq !== "object") s.equipment[k] = { tier: 0, count: 0, wear: 0 };
    else {
      eq.tier = clamp(Math.round(eq.tier ?? 0), 0, 3);
      eq.count = clamp(Math.round(eq.count ?? 0), 0, 999);
      eq.wear = clamp(eq.wear ?? 0, 0, 1);
      if (eq.count === 0) eq.tier = 0;
    }
  }
  if (!Array.isArray(s.forgeQueue)) s.forgeQueue = [];
  s.forgeQueue = s.forgeQueue.filter((o) => o && typeof o.item === "string" && typeof o.qty === "number" && o.qty > 0).slice(0, 40);
  if (typeof s.forgeProgress !== "number" || !Number.isFinite(s.forgeProgress)) s.forgeProgress = 0;
  if (s.reserveTargets !== null && (typeof s.reserveTargets !== "object" || !s.reserveTargets)) s.reserveTargets = null;
  if (s.reserveTargets) {
    const auto = autoReserveTargets(s as GameState);
    for (const k of Object.keys(auto) as (keyof ReserveTargets)[]) {
      if (typeof s.reserveTargets[k] !== "number" || !Number.isFinite(s.reserveTargets[k])) s.reserveTargets[k] = auto[k];
    }
  }
  if (!Array.isArray(s.zones)) s.zones = [];
  s.zones = s.zones.filter((z) => z && typeof z.x === "number" && typeof z.w === "number").slice(0, 24);
  if (!s.depletedNodes || typeof s.depletedNodes !== "object") s.depletedNodes = {};
  // balanceamento v18: veio/mata/rocha começam cheios (nodeStock vazio),
  // toco antigo conta o prazo de volta a partir da migração (nada volta
  // de uma vez), peixe cheio e campo sem fadiga/praga inventadas
  if (!s.nodeStock || typeof s.nodeStock !== "object") s.nodeStock = {};
  for (const k of Object.keys(s.nodeStock)) {
    const v = s.nodeStock[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) delete s.nodeStock[k];
  }
  if (!s.felledTreeDays || typeof s.felledTreeDays !== "object") s.felledTreeDays = {};
  for (const key of s.felledTrees ?? []) {
    if (typeof s.felledTreeDays[key] !== "number") s.felledTreeDays[key] = s.totalDays ?? 0;
  }
  if (typeof s.fishStock !== "number" || !Number.isFinite(s.fishStock)) s.fishStock = 0.9;
  s.fishStock = clamp(s.fishStock, 0.08, 1);
  for (const f of s.fields) {
    if (typeof f.fatigue !== "number" || !Number.isFinite(f.fatigue)) f.fatigue = 0;
    f.fatigue = clamp(f.fatigue, 0, 1);
    if (typeof f.pest !== "number" || !Number.isFinite(f.pest)) f.pest = 0;
    f.pest = clamp(f.pest, 0, 0.6);
    if (f.lastCropId === undefined) f.lastCropId = f.cropId ?? null;
  }
  if (!Array.isArray(s.markedNodes)) s.markedNodes = [];
  if (!s.resourceDelta || typeof s.resourceDelta !== "object") s.resourceDelta = {};
  for (const k of ["oresMined", "barsForged", "toolsForged"] as const) {
    if (typeof s.stats[k] !== "number") s.stats[k] = 0;
  }
  // progressão e 15 minérios: oreStock nasce zerado e semeado do
  // legado (ferro/cobre/ouro de s.ores, carvão de goods.carvao);
  // goods.gemas continua no armazém, tier gravado é preservado e as
  // cavernas nascem da seed do save (sem seed = clássico, já tratado
  // acima) — nenhuma nasce descoberta: a exploração do save revela no
  // primeiro tick se já cobria a entrada. Construções novas simplesmente
  // não existem no save antigo.
  ensureOreState(s as GameState);
  syncOreStock(s as GameState);
  if (!Array.isArray(s.cavesFound)) s.cavesFound = [];
  s.cavesFound = s.cavesFound.filter((id) => typeof id === "string");
  if (!Array.isArray(s.orePrestige)) s.orePrestige = [];
  for (const k of ["oresSoldGold", "cavesFound"] as const) {
    if (typeof s.stats[k] !== "number") s.stats[k] = 0;
  }
  if (typeof s.kingdomName !== "string" || !s.kingdomName.trim()) {
    s.kingdomName = suggestKingdomName(s.worldSeed);
  }
  if (typeof s.kingName !== "string" || !s.kingName.trim()) {
    s.kingName = suggestKingName(`${s.worldSeed}-coroa`);
  }
  // rebanho só em cercado (regra nova): save antigo com animal solto ou
  // acima da capacidade não perde nada — o excedente vai para
  // herdsWaiting e os vaqueiros conduzem de volta quando houver vaga
  // em curral ou cerca fechada. Save já migrado passa sem mudança.
  // cidade viva (v19): famílias derivadas do pop, patentes dos soldados
  // existentes, batedores/ladrões/caverna/resumo nascem vazios — nada do
  // reinado se perde, a amostra só ganha nome e rosto.
  ensurePhase2(s as GameState);
  const herdMoved = reconcileHerds(s as GameState);
  if (herdMoved >= 1) {
    chronicle(s as GameState,
      `Os vaqueiros recolheram ${Math.floor(herdMoved)} cabeças que viviam sem cercado: ficam aguardando — levante um curral ou feche uma cerca e elas entram aos poucos, sem se perder nenhuma.`,
      "reino");
  }
  ensureGeo(s as GameState);
  // save v20+ guarda só diferenças: bioma de chunk explorado é função
  // da seed e sai do save (o chunk continua explorado, igualzinho)
  for (const entry of Object.values(s.exploredChunks ?? {})) {
    if (entry && typeof entry === "object") delete entry.biome;
  }
  s.version = 20;
  return s;
}

// ------------------------------------------------------------------ objetivos
function checkObjectives(s: GameState, msgs: string[]) {
  const done = (id: string, cond: boolean) => {
    if (!cond || s.objectivesDone.includes(id)) return;
    s.objectivesDone.push(id);
    const obj = OBJECTIVES.find((o) => o.id === id);
    if (obj) { applyEffects(s, obj.reward); msgs.push(`Objetivo cumprido: ${obj.title}`); }
  };
  done("demarcar", s.fields.length >= 1);
  done("plantar", s.stats.planted >= 1);
  done("madeira", s.wood >= 150);
  done("casa", buildingCount(s, "casa") >= 1);
  done("colher", s.stats.harvests >= 1);
  done("aldeia-etapa", (s.tier ?? 0) >= 1);
  done("mercado", buildingCount(s, "mercado") >= 1);
  done("inverno", s.year >= 2);
  done("vila", (s.tier ?? 0) >= 2);
  done("lei", s.stats.lawsSigned >= 1);
  done("gado", herdTotal(s) >= 60);
  done("aldeia", s.stats.villagesFounded >= 1);
  done("cidade", (s.tier ?? 0) >= 3);
  done("pesquisa", s.techs.length >= 1 || s.research !== null);
  done("ameaca", s.stats.threatsRepelled >= 1);
  done("culturas", s.stats.cropsPlanted.length >= 6);
  done("capital", (s.tier ?? 0) >= 4);
  done("rota", s.stats.routesOpened >= 1);
  done("mercadorias", s.stats.goodsSoldGold >= 300);
  done("reino", (s.tier ?? 0) >= 5);
  done("especialista", s.specialists.length >= 1);
  done("tres-casas", buildingCount(s, "casa") >= 3);
  done("celeiro", buildingCount(s, "celeiro") >= 1);
  done("poco", buildingCount(s, "poco") >= 1);
  done("estrada", (s.drawings ?? []).some((d) => d.kind === "estrada" && d.length >= 160));
  done("ponte", (s.stats.bridgesBuilt ?? 0) >= 1 ||
    (s.drawings ?? []).some((d) => d.kind === "estrada" && (d.bridges ?? 0) >= 1));
  // cercar de verdade: cerca FECHADA virando cercado (traço aberto não conta)
  done("cerca", enclosuresOf(s).some((e) => e.source === "cerca"));
  done("estoque-inverno", s.food >= s.pop * 3.2 && s.wood >= 80);
  done("caravana", (s.stats.caravansDone ?? 0) >= 1);
  done("festival", (s.stats.festivalsHeld ?? 0) >= 1);
  done("fronteira", (s.stats.regionsClaimed ?? 0) >= 1 || s.villages.length >= 1);
  done("desastre", (s.stats.disastersSurvived ?? 0) >= 1);
  done("coleta", (s.stats.forageCollected ?? 0) >= 3);
  done("pesca", (s.stats.fishCaught ?? 0) >= 3);
  done("pedido", (s.stats.requestsDone ?? 0) >= 1);
  done("amizade", friendshipHearts(s) >= 3);
  done("colheita-ouro", (s.stats.goldHarvests ?? 0) >= 1);
  done("cartografo", (s.discovered ?? []).length >= 6);
  done("ilha", s.villages.includes(ISLAND_REGION_ID));
  done("chuva-guardada", buildingCount(s, "barril-chuva") + buildingCount(s, "cisterna-chuva") >= 1);
  done("replantio", (s.stats.treesPlanted ?? 0) >= 12);
  done("patio", buildingCount(s, "patio") >= 1);
  done("lenha-inverno", (s.firewood ?? 0) >= 60);
  done("forja", buildingCount(s, "forja") + buildingCount(s, "ferraria") >= 1);
  done("ferramentas", (s.stats.toolsForged ?? 0) >= 8);
  done("reserva", s.reserveTargets !== null && s.reserveTargets !== undefined);
  syncOreStock(s);
  done("primeiro-cobre", s.oreStock.cobre >= 1);
  done("primeira-barra", (s.stats.barsForged ?? 0) >= 1);
  done("bronze", (s.bars?.bronze ?? 0) >= 1);
  done("galpao-fazenda", buildingCount(s, "fazenda-galpao") >= 1);
  done("descobrir-caverna", (s.cavesFound ?? []).length >= 1);
  done("esmeralda", s.oreStock.esmeralda >= 1 || (s.orePrestige ?? []).includes("esmeralda"));
  done("diamante", s.oreStock.diamante >= 1 || (s.orePrestige ?? []).includes("diamante"));
}
// Progresso legível de cada objetivo (para barra e "3/5" na interface).
export function objectiveProgress(s: GameState, id: string): { cur: number; target: number } | null {
  const houses = buildingCount(s, "casa");
  switch (id) {
    case "demarcar": return { cur: Math.min(1, s.fields.length), target: 1 };
    case "plantar": return { cur: Math.min(1, s.stats.planted), target: 1 };
    case "madeira": return { cur: Math.min(150, Math.floor(s.wood)), target: 150 };
    case "casa": return { cur: Math.min(1, houses), target: 1 };
    case "tres-casas": return { cur: Math.min(3, houses), target: 3 };
    case "celeiro": return { cur: Math.min(1, buildingCount(s, "celeiro")), target: 1 };
    case "poco": return { cur: Math.min(1, buildingCount(s, "poco")), target: 1 };
    case "estrada": return { cur: Math.min(160, Math.round(drawingLength(s, "estrada"))), target: 160 };
    case "ponte": return { cur: Math.min(1, s.stats.bridgesBuilt ?? 0), target: 1 };
    case "cerca": return { cur: enclosuresOf(s).some((e) => e.source === "cerca") ? 1 : 0, target: 1 };
    case "estoque-inverno": return { cur: Math.min(Math.round(s.pop * 3.2), Math.floor(s.food)), target: Math.round(s.pop * 3.2) };
    case "colher": return { cur: Math.min(1, s.stats.harvests), target: 1 };
    case "aldeia-etapa": return { cur: Math.min(1, s.tier ?? 0), target: 1 };
    case "vila": return { cur: Math.min(2, s.tier ?? 0), target: 2 };
    case "cidade": return { cur: Math.min(3, s.tier ?? 0), target: 3 };
    case "capital": return { cur: Math.min(4, s.tier ?? 0), target: 4 };
    case "reino": return { cur: Math.min(5, s.tier ?? 0), target: 5 };
    case "mercado": return { cur: Math.min(1, buildingCount(s, "mercado")), target: 1 };
    case "gado": return { cur: Math.min(60, Math.floor(herdTotal(s))), target: 60 };
    case "culturas": return { cur: Math.min(6, s.stats.cropsPlanted.length), target: 6 };
    case "mercadorias": return { cur: Math.min(300, Math.round(s.stats.goodsSoldGold)), target: 300 };
    case "caravana": return { cur: Math.min(1, s.stats.caravansDone ?? 0), target: 1 };
    case "festival": return { cur: Math.min(1, s.stats.festivalsHeld ?? 0), target: 1 };
    case "fronteira": return { cur: Math.min(1, (s.stats.regionsClaimed ?? 0) + s.villages.length), target: 1 };
    case "desastre": return { cur: Math.min(1, s.stats.disastersSurvived ?? 0), target: 1 };
    case "coleta": return { cur: Math.min(3, s.stats.forageCollected ?? 0), target: 3 };
    case "pesca": return { cur: Math.min(3, s.stats.fishCaught ?? 0), target: 3 };
    case "pedido": return { cur: Math.min(1, s.stats.requestsDone ?? 0), target: 1 };
    case "amizade": return { cur: Math.min(3, friendshipHearts(s)), target: 3 };
    case "colheita-ouro": return { cur: Math.min(1, s.stats.goldHarvests ?? 0), target: 1 };
    case "cartografo": return { cur: Math.min(6, (s.discovered ?? []).length), target: 6 };
    case "ilha": return { cur: s.villages.filter((v) => v !== ISLAND_REGION_ID).length, target: activeRegions().filter((r) => !r.island).length };
    case "chuva-guardada": return { cur: Math.min(1, buildingCount(s, "barril-chuva") + buildingCount(s, "cisterna-chuva")), target: 1 };
    case "replantio": return { cur: Math.min(12, s.stats.treesPlanted ?? 0), target: 12 };
    case "patio": return { cur: Math.min(1, buildingCount(s, "patio")), target: 1 };
    case "lenha-inverno": return { cur: Math.min(60, Math.floor(s.firewood ?? 0)), target: 60 };
    case "forja": return { cur: Math.min(1, buildingCount(s, "forja") + buildingCount(s, "ferraria")), target: 1 };
    case "ferramentas": return { cur: Math.min(8, s.stats.toolsForged ?? 0), target: 8 };
    case "reserva": return { cur: s.reserveTargets ? 1 : 0, target: 1 };
    case "primeiro-cobre": return { cur: Math.min(1, Math.floor(s.oreStock?.cobre ?? s.ores?.cobre ?? 0)), target: 1 };
    case "primeira-barra": return { cur: Math.min(1, s.stats.barsForged ?? 0), target: 1 };
    case "bronze": return { cur: Math.min(1, Math.floor(s.bars?.bronze ?? 0)), target: 1 };
    case "galpao-fazenda": return { cur: Math.min(1, buildingCount(s, "fazenda-galpao")), target: 1 };
    case "descobrir-caverna": return { cur: Math.min(1, (s.cavesFound ?? []).length), target: 1 };
    case "esmeralda": return { cur: Math.min(1, Math.floor(s.oreStock?.esmeralda ?? 0)), target: 1 };
    case "diamante": return { cur: Math.min(1, Math.floor(s.oreStock?.diamante ?? 0)), target: 1 };
    default: return null;
  }
}
export const rewardLabel = (fx: Partial<Record<string, number>>) =>
  Object.entries(fx).map(([k, v]) => `+${v} ${{ gold: "ouro", hope: "esperança", seeds: "sementes", wood: "madeira", water: "água", food: "comida", stone: "pedra" }[k] ?? k}`).join(" · ");

// --------------------------------------------------------------------- clima
export const WEATHER_LABELS: Record<string, { name: string; effect: string }> = {
  sol: { name: "Sol", effect: "Dia limpo: tudo no ritmo normal." },
  chuva: { name: "Chuva", effect: "Solo molha, barris e cisternas enchem — mas fora de estrada vira lama e o passo fica lento." },
  calor: { name: "Calor forte", effect: "Solo resseca, campos sem água sofrem e o povo bebe mais. Sombra de árvore ajuda as casas." },
  vento: { name: "Vento", effect: "Velas cheias: comércio e pesca rendem mais. Mata perto do campo quebra o vento." },
  geada: { name: "Geada", effect: "Crescimento lento e poço descoberto pode congelar: quebre o gelo ou cubra o poço." },
  nevasca: { name: "Nevasca", effect: "Neve fechando estradas: caravanas e imigração atrasam, campos dormem sob o manto e a lenha queima mais rápido. Poço descoberto congela." },
  neblina: { name: "Neblina", effect: "Pântano e lago úmidos: arroz e ervas agradecem; comércio anda devagar." },
  "tempestade-areia": { name: "Tempestade de areia", effect: "Deserto castigado, Cisterna evapora e rotas atrasam." },
};
// Frente climática determinística (v19): o clima de uma frente é função
// pura de hash(seed do mundo + dia absoluto em que a frente começa +
// estação/crise daquele dia). weatherForecast deriva as próximas frentes
// com a MESMA função que rollWeather usa quando a frente vira — olhar a
// previsão não consome rng nem muda o jogo, e o que ela mostra é o que
// vai acontecer (a crise futura é projetada: +7 a cada virada de ano,
// igual ao endSeason). Frente dura 3–6 dias, também por hash.
function frontHash(s: GameState, startDay: number, salt: number): number {
  let h = 2166136261 ^ Math.imul(startDay + 1, 2654435761) ^ Math.imul(salt + 1, 40503);
  const seed = s.worldSeed ?? "";
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
const WEATHER_CODES = ["sol", "chuva", "calor", "vento", "geada", "nevasca", "neblina", "tempestade-areia"];
export function weatherFrontLength(s: GameState, startDay: number): number {
  const rust = wasmWeatherRiver(s.worldSeed ?? "", startDay, s.season, s.crisis, s.day, SEASON_DAYS, 0, s.dryDays ?? 0, s.totalDays);
  if (rust) return rust[0]!;
  return 3 + Math.floor(frontHash(s, startDay, 7) * 4); // 3..6 dias
}
function weatherForFront(s: GameState, startDay: number, season: number, crisis: number): string {
  const rust = wasmWeatherRiver(s.worldSeed ?? "", startDay, season, crisis, s.day, SEASON_DAYS, 0, s.dryDays ?? 0, s.totalDays);
  if (rust) return WEATHER_CODES[rust[1]!] ?? "sol";
  const r = frontHash(s, startDay, 13);
  if (season === 0) return r < 0.36 ? "chuva" : r < 0.5 ? "neblina" : r < 0.82 ? "sol" : "vento";
  if (season === 1) {
    const sand = 0.1 + crisis / 400;
    return r < 0.1 ? "chuva" : r < 0.1 + sand ? "tempestade-areia"
      : r < 0.58 + crisis / 250 ? "calor" : "sol";
  }
  if (season === 2) return r < 0.26 ? "chuva" : r < 0.42 ? "neblina" : r < 0.78 ? "sol" : "vento";
  // inverno: nevasca entra na roda (estrada fecha, lenha voa)
  return r < 0.16 ? "nevasca" : r < 0.38 ? "geada" : r < 0.5 ? "neblina" : r < 0.68 ? "chuva" : "sol";
}
function rollWeather(s: GameState) {
  s.weatherDaysLeft = weatherFrontLength(s, s.totalDays);
  s.weather = weatherForFront(s, s.totalDays, s.season, s.crisis);
}
export const WEATHER_ICONS: Record<string, string> = {
  sol: "☀️", chuva: "🌧️", calor: "🔥", vento: "💨", geada: "❄️",
  neblina: "🌫️", "tempestade-areia": "🏜️", nevasca: "🌨️",
};
// Estação/crise no dia `offset` à frente, na régua do tick (a virada de
// estação acontece no fim do dia 30; o clima daquele dia ainda é o da
// estação que termina).
function seasonCrisisAtOffset(s: GameState, offset: number): { season: number; crisis: number } {
  if (offset <= 0) return { season: s.season, crisis: s.crisis };
  const steps = Math.floor((s.day + offset - 1) / SEASON_DAYS);
  const total = s.season + steps;
  return {
    season: ((total % 4) + 4) % 4,
    crisis: clamp(s.crisis + 7 * Math.floor(total / 4), 0, 100),
  };
}
export function weatherForecast(
  s: GameState, days = 3,
): { dayOffset: number; weather: string; label: string; icon: string }[] {
  const n = clamp(Math.floor(days) || 3, 1, 14);
  const left = Math.max(1, Math.floor(s.weatherDaysLeft ?? 1));
  const out: { dayOffset: number; weather: string; label: string; icon: string }[] = [];
  // frentes futuras: a primeira começa quando a atual acaba
  let frontStart = s.totalDays + left;
  let frontWeather = "";
  let frontEnd = frontStart; // exclusivo, em dia absoluto
  for (let offset = 0; offset < n; offset++) {
    let weather: string;
    if (offset < left) {
      weather = s.weather;
    } else {
      const absDay = s.totalDays + offset;
      while (absDay >= frontEnd) {
        frontStart = frontEnd;
        const { season, crisis } = seasonCrisisAtOffset(s, frontStart - s.totalDays);
        frontWeather = weatherForFront(s, frontStart, season, crisis);
        frontEnd = frontStart + weatherFrontLength(s, frontStart);
      }
      weather = frontWeather;
    }
    out.push({
      dayOffset: offset, weather,
      label: WEATHER_LABELS[weather]?.name ?? weather,
      icon: WEATHER_ICONS[weather] ?? "🌤️",
    });
  }
  return out;
}

// ------------------------------------------------------------- rio vivo
// Nível 0..1,6 por estação + clima + seca + variação semanal da seed.
// Primavera derrete e enche (cheia inunda campo baixo, mas deixa solo
// fértil); verão/seca baixam o rio e o moinho/pesca rendem menos.
export function riverState(s: GameState): { level: number; label: string; flood: boolean; flow: number } {
  const weatherCode = Math.max(0, WEATHER_CODES.indexOf(s.weather));
  const rust = wasmWeatherRiver(s.worldSeed ?? "", s.totalDays, s.season, s.crisis, s.day, SEASON_DAYS, weatherCode, s.dryDays ?? 0, s.totalDays);
  if (rust) return {
    level: rust[2]!, flow: rust[3]!, flood: rust[4] !== 0,
    label: ["cheia do rio", "rio cheio", "rio normal", "rio baixo", "rio quase seco"][rust[5]!] ?? "rio normal",
  };
  const base = [1.05, 0.62, 0.8, 0.72][s.season] ?? 0.8;
  let level = base;
  if (s.season === 0) level += 0.2 * (1 - s.day / SEASON_DAYS); // degelo do começo da primavera
  level += s.weather === "chuva" ? 0.28
    : s.weather === "neblina" ? 0.08
    : s.weather === "nevasca" ? -0.12
    : s.weather === "geada" ? -0.15
    : s.weather === "calor" ? -0.14
    : s.weather === "tempestade-areia" ? -0.1 : 0;
  level -= Math.min(0.25, Math.max(0, (s.dryDays ?? 0) - 3) * 0.012);
  level += (frontHash(s, Math.floor(s.totalDays / 7) * 7, 29) - 0.5) * 0.16;
  level = clamp(level, 0.15, 1.6);
  const flow = clamp(Math.pow(level, 1.2), 0.1, 1.55);
  const flood = level >= 1.28;
  const label = flood ? "cheia do rio"
    : level >= 1.05 ? "rio cheio"
    : level >= 0.75 ? "rio normal"
    : level >= 0.45 ? "rio baixo" : "rio quase seco";
  return { level: Math.round(level * 100) / 100, label, flood, flow: Math.round(flow * 100) / 100 };
}


// ------------------------------------------------- fase 2: cidade viva
// Famílias nomeadas, soldados com patente, batedores, ladrões, ruínas
// com escolha, caverna por dentro e resumo da estação. Tudo roda no
// tick diário (nada por frame) e é determinístico: rand(s) do estado ou
// hash da seed — mesmo save clonado, mesmo desfecho.
const P2_FIRST_NAMES = [
  "Ana", "Bento", "Clara", "Duarte", "Elisa", "Fábio", "Graça", "Heitor",
  "Inês", "João", "Lia", "Miguel", "Nina", "Otávio", "Pilar", "Rui",
  "Sara", "Tomás", "Uma", "Vera", "André", "Beatriz", "Caio", "Dora",
  "Elias", "Flora", "Gael", "Helena", "Ivo", "Júlia", "Kaique", "Luna",
  "Marta", "Nuno", "Olga", "Paulo", "Quitéria", "Renata", "Simão", "Teresa",
  "Ubiratan", "Valéria", "Wilson", "Ximena", "Yara", "Zeca", "Amélia", "Breno",
];
const P2_SURNAMES = [
  "Ferreira", "do Rio", "Carvalho", "Pedra Alta", "Moinho", "da Ponte",
  "Salgado", "Trigueiro", "do Lago", "Ferraz", "Almeida", "Barqueiro",
  "da Mata", "Candeia", "Ribeiro", "do Porto", "Serra", "Vale Verde",
  "Fonte Clara", "Pedreira", "Olival", "Maré Alta", "Forja", "Celeiro",
];
const P2_TRADES: JobId[] = [
  "agricultores", "lenhadores", "construtores", "pescadores", "vaqueiros",
  "mineiros", "comerciantes", "ferreiros", "sacerdotes", "escribas",
];
function p2Hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function p2Rng(seedText: string): () => number {
  let state = p2Hash(seedText) || 1;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
export function emptySeasonCounters(): SeasonCounters {
  return { births: 0, arrivals: 0, deaths: 0, departures: 0, harvestedFood: 0 };
}
// Deriva as famílias do pop existente (migração/novo jogo): casais,
// filhos e um avô ou outro, idades plausíveis, ofícios seguindo a
// distribuição de s.jobs. Determinístico pela seed: mesmo mundo, mesma
// gente. Amostra com teto PEOPLE_CAP quando o pop passa disso.
function derivePeople(s: GameState): Person[] {
  const target = clamp(Math.floor(s.pop), 0, PEOPLE_CAP);
  const rnd = p2Rng(`${s.worldSeed ?? "maloria"}-familias`);
  const houses = (s.buildings ?? []).filter((b) => b.type === "casa" && b.built >= 1);
  // fila de ofícios conforme os empregos designados (o resto é ocioso)
  const jobQueue: string[] = [];
  for (const job of P2_TRADES) {
    const n = Math.min(s.jobs?.[job] ?? 0, target);
    for (let i = 0; i < n; i++) jobQueue.push(job);
  }
  const people: Person[] = [];
  let familySeq = 0;
  while (people.length < target) {
    familySeq += 1;
    const familyName = P2_SURNAMES[Math.floor(rnd() * P2_SURNAMES.length)]!;
    const familyId = `familia-${familySeq}`;
    const homeId = houses.length
      ? houses[(familySeq - 1) % houses.length]!.slotId : "casa-central";
    const room = target - people.length;
    const size = Math.min(room, 2 + Math.floor(rnd() * 4)); // 2..5
    const adults = Math.min(size, rnd() < 0.82 ? 2 : 1);
    const hasElder = size > adults && rnd() < 0.22;
    const family: Person[] = [];
    for (let i = 0; i < size; i++) {
      const idx = people.length + family.length;
      const first = P2_FIRST_NAMES[(Math.floor(rnd() * P2_FIRST_NAMES.length) + idx) % P2_FIRST_NAMES.length]!;
      let ageYears: number;
      let job: string;
      if (i < adults) {
        ageYears = 20 + Math.floor(rnd() * 30); // 20..49
        job = jobQueue.shift() ?? "ocioso";
      } else if (hasElder && i === size - 1) {
        ageYears = 63 + Math.floor(rnd() * 18); // 63..80
        job = "aposentado";
      } else {
        ageYears = 1 + Math.floor(rnd() * 15); // 1..15
        job = "crianca";
      }
      family.push({
        id: `pessoa-${idx + 1}`,
        name: `${first} ${familyName}`,
        ageYears, familyId, familyName, job,
        mood: 45 + Math.floor(rnd() * 30),
        homeId,
      });
    }
    if (family.length >= 2 && adults >= 2) {
      family[0]!.partnerId = family[1]!.id;
      family[1]!.partnerId = family[0]!.id;
    }
    people.push(...family);
  }
  return people;
}
export function ensurePhase2(s: GameState): void {
  if (!Array.isArray(s.people) || s.people.length === 0) {
    s.people = s.pop > 0 ? derivePeople(s) : [];
  } else {
    // saneia amostra vinda de save editado/antigo sem apagar ninguém
    s.people = s.people.filter((p) => p && typeof p.id === "string" && typeof p.name === "string")
      .slice(0, PEOPLE_CAP);
    for (const p of s.people) {
      if (typeof p.ageYears !== "number" || !Number.isFinite(p.ageYears)) p.ageYears = 30;
      p.ageYears = clamp(p.ageYears, 0, 110);
      if (typeof p.mood !== "number" || !Number.isFinite(p.mood)) p.mood = 55;
      p.mood = clamp(p.mood, 0, 100);
      if (typeof p.job !== "string" || !p.job) p.job = p.ageYears < 16 ? "crianca" : "ocioso";
      if (typeof p.familyId !== "string" || !p.familyId) p.familyId = `familia-${p.id}`;
      if (typeof p.familyName !== "string" || !p.familyName) p.familyName = "do Reino";
    }
  }
  if (!s.soldierRanks || typeof s.soldierRanks !== "object") {
    s.soldierRanks = { recrutas: Math.max(0, Math.floor(s.soldiers ?? 0)), soldados: 0, guardasReais: 0 };
  }
  syncSoldierRanks(s);
  if (!Array.isArray(s.scouts)) s.scouts = [];
  s.scouts = s.scouts.filter((sc) => sc && typeof sc.id === "string").slice(0, 6);
  if (s.thiefEvent === undefined) s.thiefEvent = null;
  if (!s.caveState || typeof s.caveState !== "object") s.caveState = {};
  for (const k of Object.keys(s.caveState)) {
    const e = s.caveState[k];
    if (!e || typeof e !== "object") { delete s.caveState[k]; continue; }
    e.depth = clamp(Math.floor(e.depth ?? 0), 0, 3);
    e.lastDay = typeof e.lastDay === "number" ? e.lastDay : -999;
    e.extracted = Math.max(0, e.extracted ?? 0);
  }
  if (s.seasonSummary === undefined) s.seasonSummary = null;
  if (!s.seasonCounters || typeof s.seasonCounters !== "object") {
    s.seasonCounters = emptySeasonCounters();
  }
  if (!Array.isArray(s.poisDiscovered)) s.poisDiscovered = [];
  if (typeof s.thiefCooldownUntil !== "number") s.thiefCooldownUntil = 0;
  if (typeof s.soldierTraining !== "number" || !Number.isFinite(s.soldierTraining)) s.soldierTraining = 0;
  if (!s.demographicCarry || typeof s.demographicCarry !== "object") {
    s.demographicCarry = { births: 0, deaths: 0 };
  }
}
export function personById(s: GameState, id: string): Person | undefined {
  ensurePhase2(s);
  return s.people.find((p) => p.id === id);
}
export function familyOf(s: GameState, personId: string): Person[] {
  ensurePhase2(s);
  const person = s.people.find((p) => p.id === personId);
  if (!person) return [];
  return s.people.filter((p) =>
    p.familyId === person.familyId || p.id === person.partnerId || p.partnerId === person.id);
}
// Vantagem média dos filhos de ofício num emprego (0..~0,10): entra na
// velocidade de plantar/cortar/minerar sem quebrar o balanceamento.
export function peopleSkillMult(s: GameState, job: string): number {
  const crew = (s.people ?? []).filter((p) => p.job === job && (p.skillBonus ?? 0) > 0);
  if (crew.length === 0) return 1;
  const avg = crew.reduce((a, p) => a + (p.skillBonus ?? 0), 0) / Math.max(4, crew.length);
  return 1 + clamp(avg, 0, 0.1);
}
function newPersonId(s: GameState): string {
  return `pessoa-${s.totalDays}-${Math.floor(rand(s) * 1e9)}`;
}
function addBaby(s: GameState): Person | null {
  const couples = s.people.filter((p) =>
    p.partnerId && p.ageYears >= 18 && p.ageYears <= 45
    && s.people.some((q) => q.id === p.partnerId));
  const parent = couples.length ? couples[Math.floor(rand(s) * couples.length)] : undefined;
  const familyName = parent?.familyName
    ?? P2_SURNAMES[Math.floor(rand(s) * P2_SURNAMES.length)]!;
  const baby: Person = {
    id: newPersonId(s),
    name: `${P2_FIRST_NAMES[Math.floor(rand(s) * P2_FIRST_NAMES.length)]} ${familyName}`,
    ageYears: 0,
    familyId: parent?.familyId ?? `familia-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    familyName, job: "crianca", mood: 70,
    memory: "Nasceu em Maloria, com a casa cheia de vizinhos.",
    homeId: parent?.homeId ?? "casa-central",
  };
  s.people.push(baby);
  if (parent) {
    parent.mood = clamp(parent.mood + 8, 0, 100);
    parent.memory = `Nasceu ${baby.name.split(" ")[0]}, o bebê da família ${familyName}.`;
    const partner = s.people.find((p) => p.id === parent.partnerId);
    if (partner) {
      partner.mood = clamp(partner.mood + 8, 0, 100);
      partner.memory = parent.memory;
    }
  }
  return baby;
}
function addImmigrantFamily(s: GameState, count: number): void {
  const familyName = P2_SURNAMES[Math.floor(rand(s) * P2_SURNAMES.length)]!;
  const familyId = `familia-chegada-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`;
  const houses = (s.buildings ?? []).filter((b) => b.type === "casa" && b.built >= 1);
  const homeId = houses.length
    ? houses[Math.floor(rand(s) * houses.length)]!.slotId : "casa-central";
  const made: Person[] = [];
  for (let i = 0; i < count; i++) {
    const adult = i < 2;
    const jobPool = P2_TRADES.filter((j) => (s.tier ?? 0) >= JOB_TIER[j]);
    made.push({
      id: newPersonId(s),
      name: `${P2_FIRST_NAMES[Math.floor(rand(s) * P2_FIRST_NAMES.length)]} ${familyName}`,
      ageYears: adult ? 21 + Math.floor(rand(s) * 24) : 3 + Math.floor(rand(s) * 12),
      familyId, familyName,
      job: adult ? (jobPool[Math.floor(rand(s) * jobPool.length)] ?? "ocioso") : "crianca",
      mood: 58 + Math.floor(rand(s) * 18),
      memory: "Chegou pela estrada e escolheu ficar: havia teto, comida e esperança.",
      homeId,
    });
  }
  if (made.length >= 2) {
    made[0]!.partnerId = made[1]!.id;
    made[1]!.partnerId = made[0]!.id;
  }
  s.people.push(...made);
}
function removePerson(s: GameState, person: Person): void {
  s.people = s.people.filter((p) => p.id !== person.id);
  for (const p of s.people) {
    if (p.partnerId === person.id) delete p.partnerId;
  }
}
function removeForDeath(s: GameState): Person | null {
  if (s.people.length === 0) return null;
  // morte agregada (doença/fome/velhice) colhe sobretudo os mais
  // velhos, mas sem varrer os adultos da amostra: a estrutura etária
  // precisa sobreviver a anos de simulação (casal não some em meses)
  const elders = s.people.filter((p) => p.ageYears >= 65);
  const older = s.people.filter((p) => p.ageYears >= 50);
  const roll = rand(s);
  const pool = elders.length && roll < 0.72 ? elders
    : older.length && roll < 0.9 ? older : s.people;
  const victim = pool[Math.floor(rand(s) * pool.length)]!;
  removePerson(s, victim);
  const kin = s.people.find((p) => p.familyId === victim.familyId);
  if (kin) {
    kin.mood = clamp(kin.mood - 10, 0, 100);
    kin.memory = `Perdeu ${victim.name} e ainda guarda o luto.`;
  }
  return victim;
}
function removeForDeparture(s: GameState): Person | null {
  const adults = s.people.filter((p) => p.ageYears >= 16 && p.ageYears <= 50);
  const pool = adults.length ? adults : s.people;
  if (pool.length === 0) return null;
  const gone = pool[Math.floor(rand(s) * pool.length)]!;
  removePerson(s, gone);
  return gone;
}
// Sincroniza a amostra com o pop depois do tick agregado. Abaixo do
// teto é 1:1 (nasceu = bebê na família, morreu = sai da amostra).
// Acima do teto a amostra gira proporcionalmente (carry fracionário):
// nascimento/morte continuam mexendo no pop de verdade pelo tick, e a
// composição da amostra acompanha sem crescer sem fim.
export function syncPeopleToPop(
  s: GameState,
  delta: { births: number; arrivals: number; deaths: number; departures: number },
  msgs?: string[],
): void {
  ensurePhase2(s);
  const target = clamp(Math.floor(s.pop), 0, PEOPLE_CAP);
  if (s.pop <= PEOPLE_CAP) {
    let guard = 0;
    while (s.people.length < target && guard++ < PEOPLE_CAP + 8) {
      if (delta.births > 0) { addBaby(s); delta = { ...delta, births: delta.births - 1 }; }
      else if (delta.arrivals > 0) {
        const n = Math.min(delta.arrivals, target - s.people.length, 2 + Math.floor(rand(s) * 3));
        addImmigrantFamily(s, Math.max(1, n));
        delta = { ...delta, arrivals: delta.arrivals - n };
      } else addImmigrantFamily(s, 1);
    }
    guard = 0;
    while (s.people.length > target && guard++ < PEOPLE_CAP + 8) {
      const victim = delta.departures > 0 && delta.deaths === 0
        ? removeForDeparture(s) : removeForDeath(s);
      if (victim && victim.ageYears >= 72 && msgs && rand(s) < 0.5) {
        msgs.push(`${victim.name}, ${Math.floor(victim.ageYears)} anos, morreu em paz cercado(a) pela família ${victim.familyName}.`);
        chronicle(s, `${victim.name} morreu aos ${Math.floor(victim.ageYears)} anos; a família ${victim.familyName} guardou o nome na memória do reino.`, "reino");
      }
      if (delta.deaths > 0) delta = { ...delta, deaths: delta.deaths - 1 };
      else if (delta.departures > 0) delta = { ...delta, departures: delta.departures - 1 };
    }
    return;
  }
  // pop acima do teto: gira a amostra na proporção cap/pop
  const share = PEOPLE_CAP / Math.max(1, s.pop);
  const carry = s.demographicCarry!;
  carry.births += (delta.births + delta.arrivals) * share;
  carry.deaths += (delta.deaths + delta.departures) * share;
  while (carry.births >= 1) {
    carry.births -= 1;
    if (s.people.length >= PEOPLE_CAP) removeForDeparture(s); // sai da amostra, não do reino
    if (delta.births > 0) addBaby(s); else addImmigrantFamily(s, 1);
  }
  while (carry.deaths >= 1) {
    carry.deaths -= 1;
    removeForDeath(s);
    addImmigrantFamily(s, 1); // outro aldeão entra na amostra nomeada
  }
  while (s.people.length > PEOPLE_CAP) removeForDeparture(s);
  while (s.people.length < PEOPLE_CAP) addImmigrantFamily(s, 1);
}
function tickPeople(s: GameState, msgs: string[]): void {
  ensurePhase2(s);
  // amostra acompanha mudanças de pop vindas de eventos/ameaças/ações
  syncPeopleToPop(s, { births: 0, arrivals: 0, deaths: 0, departures: 0 }, msgs);
  const foodDays = s.food / Math.max(1, s.pop * FOOD_PER_POP_DAY);
  const hasPraca = buildingCount(s, "praca-fonte") > 0;
  const hasEscola = buildingCount(s, "escola") > 0;
  const moodTarget = clamp(
    30 + s.hope * 0.45 - s.discontent * 0.22
    + (foodDays >= 18 ? 8 : foodDays >= 8 ? 2 : foodDays < 4 ? -16 : -6)
    + (s.water > 40 ? 4 : s.water < 18 ? -10 : 0)
    + (hasPraca ? 4 : 0) + (hasEscola ? 2 : 0)
    + (buildingCount(s, "taverna") > 0 ? 3 : 0)
    + (s.festivalDays > 0 ? 10 : 0)
    + (s.weather === "nevasca" ? -5 : s.weather === "chuva" ? -1 : s.weather === "sol" ? 2 : 0)
    + (s.pop > housingCap(s) ? -8 : 0),
    2, 98);
  for (const p of [...s.people]) {
    const before = p.ageYears;
    p.ageYears = Math.min(110, p.ageYears + 1 / 120); // ano = 120 dias
    // filho de ofício faz 16: herda o ofício de um dos pais (escola
    // capricha) e ganha skillBonus; sem pai de ofício, escolhe um
    if (before < 16 && p.ageYears >= 16 && p.job === "crianca") {
      const parents = s.people.filter((q) =>
        q.familyId === p.familyId && q.ageYears >= 30
        && (P2_TRADES as string[]).includes(q.job));
      const parent = parents[0];
      if (parent) {
        p.job = parent.job;
        p.skillBonus = hasEscola ? 0.12 : 0.08;
        p.memory = `Aprendeu ${JOB_LABELS[parent.job as JobId]?.toLowerCase() ?? parent.job} com a família e começou a trabalhar.`;
        msgs.push(`${p.name} fez 16 anos e entrou para o ofício da família (${JOB_LABELS[parent.job as JobId] ?? parent.job})${hasEscola ? ", com o capricho da escola" : ""}.`);
      } else {
        const pool = P2_TRADES.filter((j) => (s.tier ?? 0) >= JOB_TIER[j]);
        p.job = pool[Math.floor(rand(s) * pool.length)] ?? "ocioso";
        p.skillBonus = hasEscola ? 0.06 : 0.02;
        p.memory = "Cresceu e escolheu um ofício no povoado.";
      }
    }
    if (p.ageYears >= 62 && p.job !== "aposentado" && p.job !== "crianca") {
      p.job = "aposentado";
      p.memory = "Aposentou-se depois de uma vida de trabalho; agora conta histórias na praça.";
      if (rand(s) < 0.6) msgs.push(`${p.name} se aposentou aos ${Math.floor(p.ageYears)} anos. A família ${p.familyName} fez sopa e festa pequena.`);
    }
    // morte de velhice: risco só depois dos 75, limitado e nomeado —
    // mexe no pop de verdade (a amostra não é enfeite)
    if (p.ageYears >= 75) {
      const risk = Math.min(0.004, 0.0006 + (p.ageYears - 75) * 0.00025)
        * (buildingCount(s, "hospital") > 0 ? 0.7 : 1);
      if (rand(s) < risk && s.pop > 12) {
        removePerson(s, p);
        s.pop = Math.max(0, s.pop - 1);
        s.seasonStats.deaths += 1;
        if (s.seasonCounters) s.seasonCounters.deaths += 1;
        chronicle(s, `${p.name} morreu de velhice aos ${Math.floor(p.ageYears)} anos. ${p.memory ?? "O reino guardou o nome."}`, "reino");
        msgs.push(`${p.name}, ${Math.floor(p.ageYears)} anos, morreu de velhice. A família ${p.familyName} está de luto.`);
        continue;
      }
    }
    p.mood = clamp(p.mood + (moodTarget - p.mood) * 0.04 + (rand(s) - 0.5) * 0.6, 0, 100);
  }
  // casamentos: solteiros adultos se encontram (praça/taverna ajudam).
  // No máximo um por dia e só com gente e comida — sem explosão.
  const singles = s.people.filter((p) =>
    !p.partnerId && p.ageYears >= 18 && p.ageYears <= 45);
  const marryChance = singles.length >= 2 && foodDays > 6
    ? 0.02 + (hasPraca ? 0.015 : 0) + (buildingCount(s, "taverna") > 0 ? 0.008 : 0)
      + (s.festivalDays > 0 ? 0.02 : 0)
    : 0;
  if (marryChance > 0 && rand(s) < marryChance) {
    const a = singles[Math.floor(rand(s) * singles.length)]!;
    const partners = singles.filter((p) => p.id !== a.id && p.familyId !== a.familyId);
    const b = partners.length ? partners[Math.floor(rand(s) * partners.length)] : undefined;
    if (b) {
      a.partnerId = b.id;
      b.partnerId = a.id;
      a.mood = clamp(a.mood + 12, 0, 100);
      b.mood = clamp(b.mood + 12, 0, 100);
      a.memory = `Casou-se com ${b.name}${hasPraca ? " na praça da fonte" : ""}.`;
      b.memory = `Casou-se com ${a.name}${hasPraca ? " na praça da fonte" : ""}.`;
      chronicle(s, `${a.name} e ${b.name} se casaram${hasPraca ? " junto à fonte da praça" : ""}; o povoado inteiro comeu bolo.`, "corte");
      msgs.push(`💍 Casamento: ${a.name} e ${b.name} juntaram as casas.`);
      addFriendship(s, 0.8);
    }
  }
  // reclamação nomeada quando a comida aperta: carta no sino com nome
  // e rosto, no máximo uma a cada 10 dias
  if (foodDays < 7 && s.requests.length < 3
    && s.totalDays - (s.lastFoodComplaintDay ?? -99) >= 10) {
    const complainer = s.people.find((p) => p.ageYears >= 18 && p.mood < 55)
      ?? s.people.find((p) => p.ageYears >= 18);
    if (complainer) {
      s.lastFoodComplaintDay = s.totalDays;
      complainer.memory = "Reclamou da despensa vazia e pediu ajuda à coroa.";
      complainer.mood = clamp(complainer.mood - 4, 0, 100);
      const qty = Math.round(16 + s.pop * 0.12);
      s.requests.push({
        id: `pedido-fome-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
        from: `${complainer.name}, da família ${complainer.familyName}`,
        text: `A despensa da família ${complainer.familyName} está vazia e as crianças perguntam pelo jantar. A coroa pode separar comida?`,
        kind: "food", qty, rewardGold: Math.max(8, Math.round(qty * 0.7)),
        expiresDay: s.totalDays + 8,
      });
      msgs.push(`Carta no sino: ${complainer.name} reclama da despensa vazia e pede ${qty} de comida.`);
    }
  }
  if (hasPraca && s.totalDays % 6 === 0) addFriendship(s, 0.25);
}


// ------------------------------------------------- soldados e patrulha
// soldierRanks soma sempre s.soldiers: caminho antigo que mexe só em
// s.soldiers (decreto, mercenário, perda em guerra) é reconciliado
// aqui — recruta entra por baixo, perda sai do recruta primeiro.
export function syncSoldierRanks(s: GameState): void {
  if (!s.soldierRanks || typeof s.soldierRanks !== "object") {
    s.soldierRanks = { recrutas: 0, soldados: 0, guardasReais: 0 };
  }
  const r = s.soldierRanks;
  r.recrutas = Math.max(0, Math.floor(r.recrutas ?? 0));
  r.soldados = Math.max(0, Math.floor(r.soldados ?? 0));
  r.guardasReais = Math.max(0, Math.floor(r.guardasReais ?? 0));
  const total = Math.max(0, Math.floor(s.soldiers ?? 0));
  const have = r.recrutas + r.soldados + r.guardasReais;
  if (have < total) r.recrutas += total - have;
  else if (have > total) {
    let excess = have - total;
    const cut = (key: keyof SoldierRanks) => {
      const take = Math.min(r[key], excess);
      r[key] -= take;
      excess -= take;
    };
    cut("recrutas"); cut("soldados"); cut("guardasReais");
  }
}
export function patrolStrength(s: GameState): number {
  syncSoldierRanks(s);
  const r = s.soldierRanks;
  const eqBonus = (kind: ToolKind) => {
    const eq = s.equipment?.[kind];
    return eq && eq.tier > 0
      ? equipmentCoverage(s, kind, Math.max(1, s.soldiers)) * eq.tier * 3 : 0;
  };
  return Math.round((
    r.recrutas * 1 + r.soldados * 1.8 + r.guardasReais * 3
    + buildingCount(s, "torre") * 4
    + buildingCount(s, "muralha") * 6
    + buildingCount(s, "portao-muralha") * 5
    + buildingCount(s, "centro-treinamento") * 3
    + buildingCount(s, "quartel") * 2
    + eqBonus("arco") + eqBonus("armadura")
  ) * 10) / 10;
}
// Recruta gente ociosa: custa ouro, comida e arma da forja (arco em
// estoque é entregue ao recruta; sem arco, uma barra de ferro vira
// lança). Sem arma nem barra, não recruta — a forja faz parte da cadeia.
export function recruitSoldiers(s: GameState, n: number): string {
  ensurePhase2(s);
  const want = clamp(Math.floor(n) || 0, 0, 40);
  if (want <= 0) return "Quantos recrutas? Peça pelo menos 1.";
  if ((s.tier ?? 0) < 2) {
    return "Soldado de verdade é coisa de Vila: cresça o povoado e levante quartel ou centro de treinamento.";
  }
  const capRoom = soldierCap(s) - s.soldiers;
  if (capRoom <= 0) {
    return `Sem vaga na guarda (${s.soldiers}/${soldierCap(s)}): construa quartel, centro de treinamento ou portão da muralha.`;
  }
  const idle = idleWorkers(s);
  if (idle <= 0) return "Ninguém ocioso para recrutar: libere aldeões dos ofícios primeiro (aba Reino).";
  const count = Math.min(want, capRoom, idle);
  const goldCost = count * 10;
  const foodCost = count * 8;
  if (s.gold < goldCost) return `Recrutar ${count} pede ${goldCost} ouro de soldo adiantado (você tem ${Math.floor(s.gold)}).`;
  if (s.food < foodCost) return `Recrutar ${count} pede ${foodCost} de comida para o rancho (você tem ${Math.floor(s.food)}).`;
  const bows = Math.floor(s.equipment?.arco?.count ?? 0);
  const bowsUsed = Math.min(bows, count);
  const ironNeeded = count - bowsUsed;
  if (s.iron < ironNeeded) {
    return `Faltam armas: ${count} recrutas pedem ${count} arcos/lanças da forja (tem ${bows} arcos e ${Math.floor(s.iron)} barras de ferro). Encomende arco na fila da forja ou funda barras.`;
  }
  s.gold -= goldCost;
  s.food -= foodCost;
  if (s.equipment?.arco) {
    s.equipment.arco.count = Math.max(0, s.equipment.arco.count - bowsUsed);
    if (s.equipment.arco.count === 0) s.equipment.arco.tier = 0;
  }
  s.iron -= ironNeeded;
  s.soldiers += count;
  s.soldierRanks.recrutas += count;
  // alguns recrutas ganham rosto na amostra
  let named = 0;
  for (const p of s.people) {
    if (named >= count) break;
    if (p.ageYears >= 18 && p.ageYears <= 40 && (p.job === "ocioso" || named < 2)) {
      p.job = "soldado";
      p.memory = "Pegou lança e escudo e entrou para a guarda do reino.";
      named += 1;
    }
  }
  chronicle(s, `${count} recrutas pegaram armas da forja e entraram para a guarda${buildingCount(s, "centro-treinamento") > 0 ? ", treinando no centro de treinamento" : ""}.`, "guerra");
  return `⚔️ ${count} recrutas na guarda (−${goldCost} ouro, −${foodCost} comida, ${bowsUsed} arcos e ${ironNeeded} barras de ferro em lanças). Patrulha noturna: força ${patrolStrength(s)}. Treino diário promove recruta a soldado e soldado a guarda real.`;
}
function tickSoldiers(s: GameState, msgs: string[]): void {
  syncSoldierRanks(s);
  const r = s.soldierRanks;
  if (s.soldiers <= 0) return;
  const centro = buildingCount(s, "centro-treinamento");
  const quartel = buildingCount(s, "quartel");
  // treino diário: centro de treinamento acelera de verdade
  const trainRate = 0.012 + centro * 0.035 + quartel * 0.012;
  s.soldierTraining = (s.soldierTraining ?? 0) + r.recrutas * trainRate;
  while ((s.soldierTraining ?? 0) >= 1 && r.recrutas > 0) {
    s.soldierTraining = (s.soldierTraining ?? 0) - 1;
    r.recrutas -= 1;
    r.soldados += 1;
    if (rand(s) < 0.35) msgs.push("Um recruta completou o treino e virou soldado da guarda.");
  }
  // guarda real: poucos, veteranos, com centro de treinamento ou Cidade
  const royalCap = Math.max(0, Math.floor(s.soldiers / 4));
  if (r.soldados > 0 && r.guardasReais < royalCap
    && (centro > 0 || (s.tier ?? 0) >= 3)
    && rand(s) < 0.004 + centro * 0.006) {
    r.soldados -= 1;
    r.guardasReais += 1;
    msgs.push("Um soldado veterano recebeu o manto da guarda real.");
    chronicle(s, "Um veterano da guarda foi elevado a guarda real diante da Casa Central.", "guerra");
  }
  // patrulha noturna visível acalma a rua
  if (patrolStrength(s) >= 18 && s.totalDays % 15 === 0) {
    applyEffects(s, { hope: 0.6, discontent: -0.6 });
  }
}

// ------------------------------------------------- batedores
export function dispatchScout(s: GameState): string {
  ensurePhase2(s);
  if ((s.tier ?? 0) < 1) return "Batedor pede um povoado de verdade (Aldeia): cresça primeiro, explore depois.";
  const maxScouts = 2 + buildingCount(s, "centro-treinamento");
  if (s.scouts.length >= maxScouts) {
    return `Já há ${s.scouts.length} batedores fora. Espere um voltar com o relatório.`;
  }
  const goldCost = 18, foodCost = 12;
  if (s.gold < goldCost || s.food < foodCost) {
    return `Mandar batedor pede ${goldCost} ouro e ${foodCost} de comida para a viagem.`;
  }
  // alvo: o desconhecido mais próximo — ruína, caverna ou veio raro
  type Target = { kind: Scout["targetKind"]; id?: string; x: number; y: number; name: string };
  const targets: Target[] = [];
  for (const poi of WORLD.pois ?? []) {
    if ((s.poisClaimed ?? []).includes(poi.id)) continue;
    if (exploredAt(s, poi.x, poi.y)) continue;
    targets.push({ kind: "ruina", id: poi.id, x: poi.x, y: poi.y, name: poi.name });
  }
  for (const cave of caves()) {
    if ((s.cavesFound ?? []).includes(cave.id)) continue;
    targets.push({ kind: "caverna", id: cave.id, x: cave.x, y: cave.y, name: cave.name });
  }
  for (const node of worldResourceNodes(s)) {
    if (!node.ore || node.caveId) continue;
    const rarity = oreDef(node.ore).rarity;
    if (rarity !== "raro" && rarity !== "lendario") continue;
    if (exploredAt(s, node.x, node.y)) continue;
    targets.push({ kind: "veio", id: node.id, x: node.x, y: node.y, name: RESOURCE_NODE_LABELS[node.kind].name });
  }
  targets.sort((a, b) =>
    Math.hypot(a.x - CAPITAL.x, a.y - CAPITAL.y) - Math.hypot(b.x - CAPITAL.x, b.y - CAPITAL.y));
  const target: Target = targets[0] ?? (() => {
    const ang = rand(s) * Math.PI * 2;
    return {
      kind: "fronteira" as const,
      x: Math.round(CAPITAL.x + Math.cos(ang) * 900),
      y: Math.round(CAPITAL.y + Math.sin(ang) * 700),
      name: "a fronteira",
    };
  })();
  const dist = Math.hypot(target.x - CAPITAL.x, target.y - CAPITAL.y);
  const etaDays = clamp(Math.ceil(dist / 170) + 3, 4, 14);
  s.gold -= goldCost;
  s.food -= foodCost;
  const name = `${P2_FIRST_NAMES[Math.floor(rand(s) * P2_FIRST_NAMES.length)]} ${P2_SURNAMES[Math.floor(rand(s) * P2_SURNAMES.length)]}`;
  s.scouts.push({
    id: `batedor-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    name, x: CAPITAL.x, y: CAPITAL.y,
    targetKind: target.kind, etaDays,
    targetId: target.id, targetX: target.x, targetY: target.y, totalDays: etaDays,
  });
  return `🧭 ${name} partiu como batedor (−${goldCost} ouro, −${foodCost} comida). Volta em ~${etaDays} dias com relatório do que achar: ruína, caverna ou veio raro.`;
}
function tickScouts(s: GameState, msgs: string[]): void {
  if (!Array.isArray(s.scouts) || s.scouts.length === 0) return;
  const done: Scout[] = [];
  for (const scout of s.scouts) {
    const total = Math.max(1, scout.totalDays ?? scout.etaDays);
    const prog = clamp(1 - scout.etaDays / total, 0, 1);
    const tx = scout.targetX ?? scout.x, ty = scout.targetY ?? scout.y;
    // vai até o alvo na primeira metade e volta na segunda, revelando
    const leg = prog < 0.5 ? prog * 2 : (1 - prog) * 2;
    scout.x = Math.round(CAPITAL.x + (tx - CAPITAL.x) * leg);
    scout.y = Math.round(CAPITAL.y + (ty - CAPITAL.y) * leg);
    revealAround(s, scout.x, scout.y, 165);
    scout.etaDays -= 1;
    if (scout.etaDays <= 0) done.push(scout);
  }
  for (const scout of done) {
    s.scouts = s.scouts.filter((x) => x.id !== scout.id);
    const tx = scout.targetX ?? CAPITAL.x, ty = scout.targetY ?? CAPITAL.y;
    revealAround(s, tx, ty, 270);
    let report = `${scout.name} voltou da fronteira: mapa desenhado, nada de extraordinário desta vez.`;
    if (scout.targetKind === "caverna" && scout.targetId) {
      const caveMsgs = discoverCaves(s);
      const cave = caves().find((c) => c.id === scout.targetId);
      report = caveMsgs.length
        ? `Relatório de ${scout.name}: achou a entrada de ${cave?.name ?? "uma caverna"} e marcou o caminho no mapa!`
        : `Relatório de ${scout.name}: farejou ar frio de caverna perto de ${cave?.name ?? "umas pedras"}, mas a entrada segue escondida.`;
      msgs.push(...caveMsgs);
    } else if (scout.targetKind === "ruina" && scout.targetId) {
      const poi = (WORLD.pois ?? []).find((p) => p.id === scout.targetId);
      if (poi && !(s.poisClaimed ?? []).includes(poi.id)) {
        if (!s.poisDiscovered!.includes(poi.id)) s.poisDiscovered!.push(poi.id);
        report = `Relatório de ${scout.name}: ${poi.name} (${POI_LABELS[poi.kind].toLowerCase()}) existe e está no mapa. Mande uma expedição — com cautela ou ousadia.`;
      }
    } else if (scout.targetKind === "veio" && scout.targetId) {
      const node = worldResourceNodes(s).find((n) => n.id === scout.targetId);
      if (node) {
        if (!(s.markedNodes ?? []).includes(node.id)) s.markedNodes.push(node.id);
        report = `Relatório de ${scout.name}: veio de ${node.ore ? oreDef(node.ore).name.toLowerCase() : "minério raro"} marcado no mapa para os mineiros trabalharem primeiro.`;
      }
    }
    for (const name of refreshDiscovery(s)) {
      msgs.push(`🗺️ O batedor ${scout.name} avistou ${name}! Entrou no mapa da coroa.`);
    }
    msgs.push(`🧭 ${report}`);
    chronicle(s, report, "reino");
  }
}

// ------------------------------------------------- ladrões e batedor vizinho
// Raro, com cooldown longo e só quando já existe defesa possível
// (Vila: quartel/centro/torre). Patrulha e tochas (torre, muralha,
// portão, centro) derrubam a tentativa e sobem a captura. Capturado
// vira decisão do jogador (thiefEvent + pendingEvent); sucesso rouba
// pouco e nunca esvazia o celeiro/cofre.
export function tickThieves(s: GameState, msgs: string[]): void {
  if (s.thiefEvent || s.pendingEvent) return;
  if ((s.tier ?? 0) < 2 || s.totalDays < 60) return;
  if (s.totalDays < (s.thiefCooldownUntil ?? 0)) return;
  const patrol = patrolStrength(s);
  const torches = buildingCount(s, "torre") + buildingCount(s, "muralha")
    + buildingCount(s, "portao-muralha") + buildingCount(s, "centro-treinamento");
  const wealth = clamp((s.food + Math.max(0, s.gold)) / 1400, 0, 0.5);
  const attemptChance = 0.0055 * (1 + wealth)
    * clamp(1 - patrol / 90, 0.35, 1)
    * clamp(1 - torches * 0.09, 0.55, 1);
  const roll = rand(s);
  // batedor vizinho ocasional, ainda mais raro que ladrão
  if (roll < 0.0016 && s.neighbors.some((n) => !n.conquered)) {
    const neighbor = pick(s, s.neighbors.filter((n) => !n.conquered && n.id !== ISLAND_NEIGHBOR_ID));
    const def = neighbor ? NEIGHBORS.find((d) => d.id === neighbor.id) : undefined;
    if (neighbor && def) {
      s.thiefCooldownUntil = s.totalDays + 55;
      s.thiefEvent = {
        id: `batedor-vizinho-${s.totalDays}`, kind: "batedor-vizinho",
        name: `Batedor de ${def.name}`, target: "fronteira", caught: true,
        day: s.totalDays, amount: 0, neighborId: neighbor.id,
        choices: [
          { label: "Acolher com pão e vinho", desc: "Relação melhora e ele conta o que viu" },
          { label: "Interrogar e soltar", desc: "Relação esfria, mas o mapa ganha um ponto" },
          { label: "Expulsar da fronteira", desc: "Relação piora, o povo aprova a firmeza" },
        ],
      };
      s.pendingEvent = { eventId: "batedor-vizinho" };
      msgs.push(`🧭 Um batedor de ${def.name} foi avistado desenhando suas estradas. Decida o que fazer com ele.`);
      chronicle(s, `Batedores de ${def.name} rondaram a fronteira de ${s.kingdomName}.`, "guerra");
      return;
    }
  }
  if (roll >= attemptChance) return;
  s.thiefCooldownUntil = s.totalDays + ri(s, 45, 75);
  const target: "celeiro" | "mercado" = s.food >= 120 && (s.gold < 150 || rand(s) < 0.55)
    ? "celeiro" : "mercado";
  const captureChance = clamp(0.22 + patrol / 55 + torches * 0.05, 0.18, 0.92);
  const thiefName = `${P2_FIRST_NAMES[Math.floor(rand(s) * P2_FIRST_NAMES.length)]} Mão-Leve`;
  if (rand(s) < captureChance) {
    const amount = target === "celeiro"
      ? Math.round(clamp(s.food * 0.05, 12, 55))
      : Math.round(clamp(Math.max(0, s.gold) * 0.05, 10, 60));
    s.thiefEvent = {
      id: `ladrao-${s.totalDays}`, kind: "ladrao", name: thiefName,
      target, caught: true, day: s.totalDays, amount,
      choices: [
        { label: "Prisão exemplar", desc: "Esperança sobe um pouco, descontentamento também" },
        { label: "Multa e trabalho", desc: `Ele paga ${amount} ouro e varre a praça por uma estação` },
        { label: "Soltar com aviso", desc: "Misericórdia: amizade e esperança sobem" },
      ],
    };
    s.pendingEvent = { eventId: "ladrao-capturado" };
    msgs.push(`🚨 A patrulha capturou ${thiefName} tentando o ${target === "celeiro" ? "celeiro" : "mercado"} de noite! Decida o destino dele.`);
    chronicle(s, `A patrulha noturna capturou ${thiefName} junto ao ${target}.`, "guerra");
    return;
  }
  // sucesso: roubo limitado, com o remédio no texto
  if (target === "celeiro") {
    const stolen = Math.min(s.food, Math.round(clamp(s.food * 0.06, 10, 45 + (s.tier ?? 0) * 12)));
    s.food -= stolen;
    msgs.push(`🌙 Ladrões levaram ${stolen} de comida do celeiro de noite. Patrulha mais forte (soldados, centro de treinamento) e tochas (torre, muralha, portão) derrubam esse risco.`);
    chronicle(s, `Ladrões esvaziaram um canto do celeiro antes do amanhecer.`, "crise");
  } else {
    const stolen = Math.min(Math.max(0, s.gold), Math.round(clamp(Math.max(0, s.gold) * 0.05, 8, 55)));
    s.gold -= stolen;
    msgs.push(`🌙 Ladrões levaram ${stolen} ouro do mercado de noite. Patrulha mais forte (soldados, centro de treinamento) e tochas (torre, muralha, portão) derrubam esse risco.`);
    chronicle(s, `O cofre do mercado amanheceu mais leve: ladrões na noite.`, "crise");
  }
  applyEffects(s, { hope: -2, discontent: 2 });
}
function resolveThiefChoice(s: GameState, choiceIdx: number): string | null {
  const ev = s.thiefEvent;
  if (!ev) return null;
  s.thiefEvent = null;
  s.pendingEvent = null;
  s.stats.decisions += 1;
  if (ev.kind === "batedor-vizinho") {
    const neighbor = s.neighbors.find((n) => n.id === ev.neighborId);
    const def = NEIGHBORS.find((d) => d.id === ev.neighborId);
    if (choiceIdx === 0) {
      if (neighbor) neighbor.relation = clamp(neighbor.relation + 6, -100, 100);
      s.food = Math.max(0, s.food - 10);
      revealAround(s, CAPITAL.x + 500, CAPITAL.y - 320, 240);
      chronicle(s, `Acolheu o batedor de ${def?.name ?? "um vizinho"} com pão e vinho; ele contou o que viu na estrada.`, "corte");
      return `O batedor comeu, bebeu e falou: relação com ${def?.name ?? "o vizinho"} melhorou e um pedaço do mapa se abriu.`;
    }
    if (choiceIdx === 1) {
      if (neighbor) neighbor.relation = clamp(neighbor.relation - 4, -100, 100);
      const poi = (WORLD.pois ?? []).find((p) => !(s.poisClaimed ?? []).includes(p.id) && !exploredAt(s, p.x, p.y));
      if (poi) {
        revealAround(s, poi.x, poi.y, 240);
        if (!s.poisDiscovered!.includes(poi.id)) s.poisDiscovered!.push(poi.id);
      }
      chronicle(s, `Interrogou e soltou o batedor de ${def?.name ?? "um vizinho"} com um recado.`, "corte");
      return poi
        ? `Ele desenhou ${poi.name} no mapa antes de ir embora. Relação esfriou um pouco.`
        : "Ele foi embora com um recado: a fronteira tem olhos.";
    }
    if (neighbor) neighbor.relation = clamp(neighbor.relation - 8, -100, 100);
    applyEffects(s, { hope: 2 });
    chronicle(s, `Expulsou o batedor de ${def?.name ?? "um vizinho"} da fronteira.`, "guerra");
    return `Batedor expulso. ${def?.name ?? "O vizinho"} não gostou; o povo, sim.`;
  }
  if (choiceIdx === 0) {
    applyEffects(s, { hope: 2, discontent: 1 });
    chronicle(s, `${ev.name} foi preso em praça pública; o ${ev.target} dormiu tranquilo.`, "lei");
    return `${ev.name} preso. A patrulha ganhou moral e o povo dormiu melhor.`;
  }
  if (choiceIdx === 1) {
    s.gold += ev.amount;
    applyEffects(s, { hope: 1 });
    chronicle(s, `${ev.name} pagou multa de ${ev.amount} ouro e varreu a praça por uma estação.`, "lei");
    return `Multa cobrada: +${ev.amount} ouro e ${ev.name} varrendo a praça. Justiça com vassoura.`;
  }
  applyEffects(s, { hope: 3, discontent: -2 });
  addFriendship(s, 2);
  chronicle(s, `Soltou ${ev.name} com um aviso e um pão. A misericórdia correu o povoado.`, "corte");
  return `${ev.name} foi solto com aviso. O povo comentou a misericórdia da coroa por dias.`;
}

// ------------------------------------------------- ruínas com escolha
// POI descoberto não se saqueia sozinho: a coroa manda expedição e
// escolhe cautela (custa mais, rende certo) ou ousadia (barata, rende
// mais, pode machucar). Retorna string de erro ou null no sucesso —
// o resultado entra na crônica e nos estoques.
export function ruinExpedition(
  s: GameState, poiId: string, choice: "cautela" | "ousadia",
): string | null {
  ensurePhase2(s);
  const poi = (WORLD.pois ?? []).find((p) => p.id === poiId);
  if (!poi) return "Lugar antigo inválido.";
  if (choice !== "cautela" && choice !== "ousadia") return "Escolha cautela ou ousadia para a expedição.";
  if ((s.poisClaimed ?? []).includes(poi.id)) {
    return `${poi.name} já foi explorado: o que havia lá já virou história do reino.`;
  }
  const discovered = exploredAt(s, poi.x, poi.y) || (s.poisDiscovered ?? []).includes(poi.id);
  if (!discovered) {
    return `${poi.name} ainda não foi descoberto: explore o mapa ou mande um batedor antes de expedir.`;
  }
  const goldCost = choice === "cautela" ? 25 : 10;
  const foodCost = choice === "cautela" ? 20 : 10;
  if (s.gold < goldCost || s.food < foodCost) {
    return `Expedição com ${choice} a ${poi.name} pede ${goldCost} ouro e ${foodCost} de comida.`;
  }
  s.gold -= goldCost;
  s.food -= foodCost;
  s.poisClaimed.push(poi.id);
  revealAround(s, poi.x, poi.y, 240);
  const mult = choice === "cautela" ? 0.85 : 1.6;
  let mishap = "";
  let rewardMult = mult;
  if (choice === "ousadia" && rand(s) < 0.3) {
    rewardMult = 0.8;
    if (s.soldiers > 0) {
      s.soldiers -= 1;
      syncSoldierRanks(s);
      mishap = " Uma parede caiu: um guarda ficou ferido e a guarda perdeu um homem.";
    } else {
      applyEffects(s, { hope: -3 });
      mishap = " Uma parede caiu e a turma voltou mancando e de mãos meio vazias.";
    }
  }
  let gain = "";
  const gold = (base: number) => Math.round(base * rewardMult);
  switch (poi.kind) {
    case "ruina":
      s.gold += gold(85); addGood(s, "gemas", 1);
      gain = `+${gold(85)} ouro e uma gema entre as pedras`;
      break;
    case "mina":
      s.iron += gold(22); s.stone += gold(60);
      creditOre(s, "ferro", Math.round(6 * rewardMult));
      gain = `+${gold(22)} ferro, +${gold(60)} pedra e minério das galerias velhas`;
      break;
    case "tumulo":
      s.gold += gold(130); addGood(s, "gemas", 2);
      gain = `+${gold(130)} ouro e 2 gemas do enxoval do rei antigo`;
      break;
    case "torre":
      s.gold += gold(45);
      gain = `+${gold(45)} ouro no cofre do vigia e vista para o vale inteiro`;
      break;
    case "circulo":
      applyEffects(s, { hope: 3 });
      s.decreePoints = Math.min(3, s.decreePoints + 1);
      gain = "+3 esperança e +1 ponto de decreto sob as pedras";
      break;
    case "bosque":
      applyEffects(s, { hope: 4 }); addFriendship(s, 2);
      gain = "+4 esperança: o povo fez festa sob as copas";
      break;
    case "fonte":
      s.water = clamp(s.water + 26, 0, waterCap(s));
      applyEffects(s, { hope: 2 });
      gain = "+26 de água pura da fonte";
      break;
    case "farol":
      s.gold += gold(60); addGood(s, "sal", 8);
      gain = `+${gold(60)} ouro e +8 sal guardados no farol`;
      break;
  }
  // história/tecnologia: inscrições viram pesquisa ou decreto
  let lore = "";
  if (poi.kind === "ruina" || poi.kind === "tumulo" || poi.kind === "circulo") {
    if (s.research) {
      s.research.progress += choice === "ousadia" ? 6 : 4;
      lore = " Inscrições antigas adiantaram a pesquisa dos escribas.";
    } else if (rand(s) < 0.5) {
      s.decreePoints = Math.min(3, s.decreePoints + 1);
      lore = " Uma tábua de leis antigas rendeu +1 ponto de decreto.";
    } else {
      applyEffects(s, { hope: 2 });
      lore = " A história do lugar virou conto de fogueira e esperança.";
    }
  }
  chronicle(s, `Expedição com ${choice} a ${poi.name}: ${gain}.${lore}${mishap}`, "reino");
  return null;
}

// ------------------------------------------------- caverna por dentro
const CAVE_COOLDOWN: Record<number, number> = { 1: 6, 2: 10, 3: 14 };
const CAVE_RISK: Record<number, number> = { 1: 0.04, 2: 0.1, 3: 0.18 };
export function caveInterior(s: GameState, caveId: string): {
  caveId: string; name: string; found: boolean;
  depth: number; lastDay: number; extracted: number;
  cooldownDaysLeft: number;
  veins: { ore: OreId; label: string; qty: number }[];
  riskByDepth: Record<number, number>;
} {
  ensurePhase2(s);
  const cave = caves().find((c) => c.id === caveId);
  const entry = s.caveState[caveId] ?? { depth: 0, lastDay: -999, extracted: 0 };
  const veins = worldResourceNodes(s)
    .filter((n) => n.caveId === caveId && n.ore)
    .map((n) => ({
      ore: n.ore!,
      label: RESOURCE_NODE_LABELS[n.kind].name,
      qty: Math.round(nodeState(s, n).amount),
    }));
  const cooldown = entry.depth > 0 ? (CAVE_COOLDOWN[entry.depth] ?? 6) : 0;
  return {
    caveId,
    name: cave?.name ?? "Caverna desconhecida",
    found: (s.cavesFound ?? []).includes(caveId),
    depth: entry.depth,
    lastDay: entry.lastDay,
    extracted: entry.extracted,
    cooldownDaysLeft: Math.max(0, entry.lastDay + cooldown - s.totalDays),
    veins,
    riskByDepth: { ...CAVE_RISK },
  };
}
export function caveExpedition(s: GameState, caveId: string, depth: 1 | 2 | 3): string {
  ensurePhase2(s);
  const cave = caves().find((c) => c.id === caveId);
  if (!cave) return "Caverna inválida.";
  if (!(s.cavesFound ?? []).includes(caveId)) {
    return `${cave.name} ainda não foi descoberta: explore o mapa ou mande um batedor achar a entrada.`;
  }
  if (![1, 2, 3].includes(depth)) return "Profundidade da caverna é 1, 2 ou 3.";
  const minersNeeded = depth === 1 ? 2 : depth === 2 ? 4 : 6;
  if (s.jobs.mineiros < minersNeeded) {
    return `Descer à profundidade ${depth} de ${cave.name} pede ${minersNeeded} mineiros designados (você tem ${s.jobs.mineiros}).`;
  }
  if (depth >= 2 && (s.tier ?? 0) < 3) {
    return `Profundidade ${depth} é trabalho de Cidade: diamante só sai com estrutura, corda e escoramento. Na profundidade 1 já saem gemas menores.`;
  }
  const entry = s.caveState[caveId] ?? { depth: 0, lastDay: -999, extracted: 0 };
  const cooldownLeft = entry.depth > 0
    ? Math.max(0, entry.lastDay + (CAVE_COOLDOWN[entry.depth] ?? 6) - s.totalDays) : 0;
  if (cooldownLeft > 0) {
    return `${cave.name} precisa descansar: escoramentos e poeira assentam em ${cooldownLeft} dia(s). Volte depois.`;
  }
  const pick = s.equipment?.picareta;
  const toolFactor = 0.7 + (pick?.tier ?? 0) * 0.22
    + equipmentCoverage(s, "picareta", Math.max(1, s.jobs.mineiros)) * 0.3;
  const minerFactor = 0.6 + Math.min(10, s.jobs.mineiros) / 12;
  const msgs: string[] = [];
  let extractedNow = 0;
  const gains: string[] = [];
  // diamante: só Cidade em diante (minTier do minério), mais fundo = mais
  if ((s.tier ?? 0) >= 3) {
    const potential = [0, 0.3, 0.6, 1.0][depth]! * minerFactor * toolFactor;
    const diamonds = Math.floor(potential * (0.7 + rand(s) * 0.8));
    if (diamonds > 0) {
      creditOre(s, "diamante", diamonds, msgs);
      extractedNow += diamonds;
      gains.push(`${diamonds} diamante(s)`);
    }
  }
  const gemPool: OreId[] = depth === 1
    ? ["ametista", "topazio"]
    : depth === 2 ? ["ametista", "rubi", "esmeralda"] : ["rubi", "esmeralda"];
  const gemCount = Math.max(1, Math.round(depth * minerFactor * toolFactor * (0.6 + rand(s) * 0.8)));
  for (let i = 0; i < gemCount; i++) {
    const ore = gemPool[Math.floor(rand(s) * gemPool.length)]!;
    creditOre(s, ore, 1, msgs);
    extractedNow += 1;
  }
  gains.push(`${gemCount} gema(s) de ${gemPool.map((o) => oreDef(o).name.toLowerCase()).join("/")}`);
  // desabamento: risco cresce com a profundidade, picareta boa e
  // hospital seguram o estrago (ferimento/perda limitada, nunca wipe)
  const risk = (CAVE_RISK[depth] ?? 0.1)
    * clamp(1.15 - (pick?.tier ?? 0) * 0.18, 0.55, 1.15);
  let accident = "";
  if (rand(s) < risk) {
    if (s.jobs.mineiros > 1) s.jobs.mineiros -= 1;
    applyEffects(s, { hope: buildingCount(s, "hospital") > 0 ? -1 : -3 });
    accident = buildingCount(s, "hospital") > 0
      ? " Um desabamento feriu um mineiro, tratado no hospital; a equipe perdeu um homem por ora."
      : " Um desabamento feriu um mineiro e a equipe perdeu um homem por ora. Picareta melhor e hospital reduzem o estrago.";
    chronicle(s, `Desabamento na profundidade ${depth} de ${cave.name}: um mineiro ferido, mas a turma saiu.`, "crise");
  }
  s.caveState[caveId] = {
    depth: Math.max(entry.depth, depth),
    lastDay: s.totalDays,
    extracted: entry.extracted + extractedNow,
  };
  s.stats.oresMined = (s.stats.oresMined ?? 0) + extractedNow;
  chronicle(s, `Expedição à profundidade ${depth} de ${cave.name} voltou com ${gains.join(" e ")}.${accident}`, "reino");
  return `🕳️ ${cave.name}, profundidade ${depth}: ${gains.join(", ")} para o estoque de minérios.${msgs.length ? ` ${msgs.join(" ")}` : ""}${accident} A caverna descansa ${CAVE_COOLDOWN[depth]} dias.`;
}

// ------------------------------------------------- resumo da estação
export function dismissSeasonSummary(s: GameState): string {
  ensurePhase2(s);
  if (!s.seasonSummary) return "";
  s.seasonSummary = null;
  return "Resumo da estação guardado na crônica.";
}
function buildSeasonSummary(
  s: GameState, endedSeason: number, endedYear: number,
  stats: SeasonStats = s.seasonStats,
  counters: SeasonCounters = s.seasonCounters ?? emptySeasonCounters(),
): SeasonSummary {
  const st = stats;
  const forecast = weatherForecast(s, 3);
  const river = riverState(s);
  return {
    season: SEASONS[endedSeason] ?? "Primavera",
    seasonIndex: endedSeason,
    year: endedYear,
    born: counters.births + counters.arrivals,
    died: counters.deaths + counters.departures,
    harvested: Math.round(counters.harvestedFood),
    harvests: st.harvests,
    goldDelta: Math.round(st.goldIn - st.goldOut),
    goldIn: Math.round(st.goldIn),
    goldOut: Math.round(st.goldOut),
    foodIn: Math.round(st.foodIn),
    foodOut: Math.round(st.foodOut),
    pop: s.pop,
    eraName: tierName(s),
    nextGoal: progressionState(s).shortGoal,
    forecastLabel: `${forecast.map((f) => `${f.icon} ${f.label}`).join(" → ")} · ${river.label}`,
  };
}

// ------------------------------------------------- rio no tick
function tickRiver(s: GameState, msgs: string[]): void {
  const river = riverState(s);
  if (river.level > 1.05) {
    // margem fértil: campo baixo bebe e engorda o solo
    for (const f of s.fields) {
      const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
      if (f.terrain === "delta" || distToRiver(cx, cy) < 130) {
        f.moisture = clamp((f.moisture ?? 0.55) + 0.03, 0.02, 1);
        f.soil = clamp(f.soil + 0.0018, 0.15, 1);
      }
    }
  }
  if (!river.flood) return;
  // cheia: campo baixo inundado perde um pouco de saúde (com piso),
  // mas o lodo deixa solo fértil e úmido para depois — dano limitado,
  // obra nenhuma cai por causa do rio
  const flooded = s.fields.filter((f) => {
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    return (f.terrain === "delta" || distToRiver(cx, cy) < 110)
      && (f.stage === "crescendo" || f.stage === "pronto" || f.stage === "plantando");
  });
  for (const f of flooded) {
    f.health = clamp(f.health - 0.012, 0.35, 1);
    f.moisture = clamp((f.moisture ?? 0.55) + 0.08, 0.02, 1);
    f.soil = clamp(f.soil + 0.003, 0.15, 1);
  }
  if (flooded.length > 0 && s.totalDays - (s.lastFloodWarnDay ?? -99) >= 7) {
    s.lastFloodWarnDay = s.totalDays;
    msgs.push(`🌊 Cheia do rio (nível ${river.level.toFixed(2)}): ${flooded.length} campo(s) baixo(s) inundado(s) — a cultura sofre um pouco, mas o lodo deixa o solo fértil e úmido para a próxima semeadura.`);
    chronicle(s, "O rio cheio invadiu os campos baixos e deixou lodo fértil na margem.", "crise");
  }
}
function tickPhase2Daily(s: GameState, msgs: string[]): void {
  ensurePhase2(s);
  tickRiver(s, msgs);
  tickPeople(s, msgs);
  tickSoldiers(s, msgs);
  tickScouts(s, msgs);
  tickGeo(s, msgs);
  tickThieves(s, msgs);
}

// ------------------------------------------------------------------ tick dia

// ------------------------------------------------ mundo infinito + geopolítica (v20)
// Chunk não visitado não existe: nasce da seed quando estrada/batedor/
// construção chega. Save guarda só claims + chunks explorados (diferenças).
export const PLAYER_KINGDOM = "coroa";
const chunkKeyAt = (x: number, y: number) => {
  const c = chunkOf(x, y, WORLD_OX, WORLD_OY);
  return chunkKey(c.cx, c.cy);
};
export function ensureGeo(s: GameState): GeoState {
  if (!s.geo || typeof s.geo !== "object") s.geo = emptyGeo();
  const geo = s.geo;
  if (!s.exploredChunks || typeof s.exploredChunks !== "object") s.exploredChunks = {};
  if (!geo.currencies[PLAYER_KINGDOM]) {
    addCurrency(geo, { id: PLAYER_KINGDOM, name: `Moeda de ${s.kingdomName}`, symbol: "◉", supply: 1000, backing: 100 });
  }
  if (!geo.kingdoms[PLAYER_KINGDOM]) {
    addKingdom(geo, {
      id: PLAYER_KINGDOM, name: s.kingdomName, color: "#4e9b3a",
      capitalChunk: chunkKeyAt(s.homeX ?? CAPITAL.x, s.homeY ?? CAPITAL.y),
      relation: 100, treasury: 0, currencyId: PLAYER_KINGDOM, tradeOpen: true, expansion: 0,
    }, s.totalDays ?? 0);
  }
  for (const def of activeNeighbors()) {
    if (!geo.currencies[def.id]) {
      addCurrency(geo, { id: def.id, name: `Moeda de ${def.name}`, symbol: "◉", supply: 800 + def.strength * 10, backing: 60 + def.strength });
    }
    if (!geo.kingdoms[def.id]) {
      const n = s.neighbors.find((x) => x.id === def.id);
      addKingdom(geo, {
        id: def.id, name: def.name, color: def.color,
        capitalChunk: chunkKeyAt(def.x, def.y),
        relation: n?.relation ?? def.baseRelation, treasury: 200 + def.strength * 4,
        currencyId: def.id, tradeOpen: !!n?.trade, expansion: def.personality === "Expansionista" || def.personality === "Ambicioso" ? 0.8 : 0.35,
      }, s.totalDays ?? 0);
    }
  }
  // território inicial: entorno da capital + estradas já ligadas
  claimAround(s, s.homeX ?? CAPITAL.x, s.homeY ?? CAPITAL.y, 0);
  expandTerritoryFromRoads(s);
  return geo;
}
export function discoverChunk(s: GameState, cx: number, cy: number): string[] {
  if (!s.exploredChunks || typeof s.exploredChunks !== "object") s.exploredChunks = {};
  const key = chunkKey(cx, cy);
  if (s.exploredChunks[key]) return [];
  const gen = generateChunk(s.worldSeed, cx, cy);
  // save guarda só a diferença: quando foi descoberto (e o assentamento
  // avistado). Bioma/rio/recursos são função da seed, nunca gravados.
  s.exploredChunks[key] = {
    day: s.totalDays,
    ...(gen.settlement ? { settlement: `${gen.settlement.type}:${gen.settlement.name}` } : {}),
  };
  const msgs: string[] = [];
  if (gen.settlement) {
    const label = gen.settlement.type === "reino" ? "Reino" : gen.settlement.type === "vila" ? "Vila" : "Acampamento";
    msgs.push(`🗺️ ${label} descoberto na fronteira: ${gen.settlement.name} (${gen.settlement.population} habitantes, bioma ${gen.biome}).`);
    chronicle(s, `${label} ${gen.settlement.name} avistado além da fronteira conhecida, em terras de ${gen.biome}. O mundo é maior que o mapa.`, "reino");
    if (gen.settlement.type === "reino" && s.geo) {
      const id = `gen-${key}`;
      if (!s.geo.kingdoms[id]) {
        addCurrency(s.geo, { id, name: `Moeda de ${gen.settlement.name}`, symbol: "◉", supply: 600, backing: 50 });
        addKingdom(s.geo, {
          id, name: gen.settlement.name, color: "#7d5a72", capitalChunk: key,
          relation: 0, treasury: 300, currencyId: id, tradeOpen: false, expansion: 0.4,
        }, s.totalDays);
      }
    }
  }
  return msgs;
}
function claimAround(s: GameState, x: number, y: number, radius: number): string[] {
  const msgs: string[] = [];
  const c = chunkOf(x, y, WORLD_OX, WORLD_OY);
  for (let cy = c.cy - radius; cy <= c.cy + radius; cy++)
    for (let cx = c.cx - radius; cx <= c.cx + radius; cx++) {
      msgs.push(...discoverChunk(s, cx, cy));
      const key = chunkKey(cx, cy);
      claimChunk(s.geo!, key, PLAYER_KINGDOM, s.totalDays,
        s.geo!.claims[key] ? {} : { biome: generateChunk(s.worldSeed, cx, cy).biome });
    }
  return msgs;
}
// Estrada conectada é a chave: chunk que a rede toca vira território e
// o anel ao redor é gerado/revelado. Estrada solta não reivindica nada.
export function expandTerritoryFromRoads(s: GameState): string[] {
  if (!s.geo) return [];
  const msgs: string[] = [];
  const connected = connectedRoadIds(s);
  for (const d of s.drawings ?? []) {
    if (d.kind !== "estrada" || !connected.has(d.id)) continue;
    for (let i = 0; i + 1 < d.points.length; i++) {
      const [ax, ay] = d.points[i]!, [bx, by] = d.points[i + 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 80));
      for (let t = 0; t <= steps; t++)
        msgs.push(...claimAround(s, ax + (bx - ax) * t / steps, ay + (by - ay) * t / steps, 0));
    }
    // revela (gera) o anel ao redor da ponta da estrada
    const end = d.points[d.points.length - 1];
    if (end) {
      const c = chunkOf(end[0], end[1], WORLD_OX, WORLD_OY);
      for (let cy = c.cy - 1; cy <= c.cy + 1; cy++)
        for (let cx = c.cx - 1; cx <= c.cx + 1; cx++) msgs.push(...discoverChunk(s, cx, cy));
    }
  }
  return msgs;
}
export const playerTerritory = (s: GameState) => territoryOf(ensureGeo(s), PLAYER_KINGDOM);
export const playerBorder = (s: GameState) => borderChunks(ensureGeo(s), PLAYER_KINGDOM);
export const biomeAtWorld = (s: GameState, x: number, y: number) => genBiomeAt(s.worldSeed, x + WORLD_OX, y + WORLD_OY);

export function buildBorderPost(s: GameState): string {
  const geo = ensureGeo(s);
  const border = borderChunks(geo, PLAYER_KINGDOM)
    .filter((k) => !geo.borderPosts.some((p) => p.chunk === k));
  if (!border.length) return "Nenhum chunk de fronteira livre: expanda com estradas primeiro.";
  if (s.wood < 40 || s.stone < 30 || s.gold < 25) return "Posto de fronteira pede 40 madeira, 30 pedra e 25 ouro.";
  s.wood -= 40; s.stone -= 30; s.gold -= 25;
  const post = addBorderPost(geo, { chunk: border[0]!, owner: PLAYER_KINGDOM, toll: 0.08 });
  return post
    ? `🛃 Posto de fronteira levantado no chunk ${post.chunk}: cobra pedágio das rotas comerciais e vigia a divisa.`
    : "Não foi possível levantar o posto aqui.";
}
export function foundDaughterCityAction(s: GameState): string {
  const geo = ensureGeo(s);
  if ((s.tier ?? 0) < 2) return "Cidade-filha pede um reino de verdade (Vila ou acima).";
  const candidates = territoryOf(geo, PLAYER_KINGDOM)
    .filter((k) => k !== geo.kingdoms[PLAYER_KINGDOM]!.capitalChunk
      && !geo.daughterCities.some((c) => c.chunk === k));
  if (!candidates.length) return "Sem território longe da capital: expanda com estradas antes de fundar cidade-filha.";
  if (s.gold < 120 || s.food < 80 || s.pop < 60) return "Fundar cidade-filha pede 120 ouro, 80 comida e 60 aldeões.";
  s.gold -= 120; s.food -= 80; s.pop -= 20;
  const chunk = candidates[candidates.length - 1]!;
  const name = `${s.kingdomName} do ${["Norte", "Sul", "Leste", "Oeste"][geo.daughterCities.length % 4]}`;
  const city = foundDaughterCity(geo, {
    id: `filha-${chunk}`, name, chunk, parentId: PLAYER_KINGDOM,
    mayor: "Prefeito nomeado pela coroa", taxRate: 0.2, population: 20, day: s.totalDays,
  });
  return city
    ? `🏙️ ${name} fundada no chunk ${chunk} com 20 aldeões e prefeito próprio: manda imposto toda semana e pede ajuda quando aperta.`
    : "Não foi possível fundar a cidade-filha aqui.";
}
export function mintPlayerCoins(s: GameState, goldIn = 20): string {
  const geo = ensureGeo(s);
  if (s.gold < goldIn) return `Cunhar pede ${goldIn} ouro de lastro (você tem ${Math.floor(s.gold)}).`;
  s.gold -= goldIn;
  const minted = mintCoins(geo, PLAYER_KINGDOM, goldIn);
  const cur = geo.currencies[PLAYER_KINGDOM]!;
  return `🪙 Casa da moeda: ${goldIn} ouro viraram ${Math.round(minted)} moedas de ${s.kingdomName} (circulação ${Math.round(cur.supply)}, lastro ${Math.round(cur.backing)} ouro).`;
}
export function openKingdomTrade(s: GameState, neighborId: string): string {
  const geo = ensureGeo(s);
  const n = s.neighbors.find((x) => x.id === neighborId);
  const k = geo.kingdoms[neighborId];
  if (!n || !k) return "Reino desconhecido.";
  if (!n.trade) return `Abra o comércio com ${k.name} na diplomacia antes da rota de moedas.`;
  k.tradeOpen = true; k.relation = n.relation;
  const route = openTradeRoute(geo, PLAYER_KINGDOM, neighborId, { volume: 60, day: s.totalDays });
  if (!route) return `${k.name} recusou a rota: relação baixa demais.`;
  const rate = exchangeRate(geo, PLAYER_KINGDOM, neighborId);
  return `🚚 Rota comercial aberta com ${k.name}. Câmbio: 1 moeda sua = ${rate.toFixed(2)} deles. Lucro e pedágio caem toda semana.`;
}
// Tick semanal da geopolítica: vizinhos expandem, fronteira tensiona,
// comércio e imposto pingam. Barato: roda 1x a cada 7 dias.
export function tickGeo(s: GameState, msgs: string[]): void {
  if (s.totalDays % 7 !== 0) return;
  const geo = ensureGeo(s);
  msgs.push(...expandTerritoryFromRoads(s));
  for (const n of s.neighbors) {
    const k = geo.kingdoms[n.id];
    if (!k || n.conquered) continue;
    k.relation = n.relation; k.tradeOpen = n.trade;
    if (rand(s) < k.expansion * 0.5) {
      const claimed = expandKingdom(geo, n.id, () => rand(s), s.totalDays);
      if (claimed && frontierTension(geo, PLAYER_KINGDOM, n.id) > 0 && rand(s) < 0.4) {
        msgs.push(`⚔️ ${k.name} expandiu até encostar na sua fronteira (chunk ${claimed}). Tensão na divisa: posto de fronteira e soldados ajudam.`);
        n.relation = clamp(n.relation - 2, -100, 100);
      }
    }
    if (n.trade && !geo.tradeRoutes.some((r) => r.to === n.id || r.from === n.id)) {
      openTradeRoute(geo, PLAYER_KINGDOM, n.id, { volume: 60, day: s.totalDays });
    }
  }
  const trade = tradeTick(geo, () => rand(s));
  const profit = (trade.profitByKingdom[PLAYER_KINGDOM] ?? 0) + (trade.tollByKingdom[PLAYER_KINGDOM] ?? 0);
  if (profit >= 1) {
    s.gold += profit * 0.1; // lucro em moeda convertido p/ ouro do tesouro
    if (rand(s) < 0.5) msgs.push(`🚚 Comércio entre reinos rendeu ${Math.round(profit)} em moedas (pedágio incluído).`);
  }
  const tax = daughterTaxTick(geo, () => rand(s));
  const taxGold = tax.taxByParent[PLAYER_KINGDOM] ?? 0;
  if (taxGold >= 1) s.gold += taxGold * 0.1;
}

export function tickDay(s: GameState): string[] {
  const msgs: string[] = [];
  if (s.gameOver && !s.continueSandbox) return msgs;
  ensurePhase2(s);
  s.totalDays += 1;
  s.day += 1;
  if (typeof s.weatherDaysLeft !== "number") s.weatherDaysLeft = 0;
  s.weatherDaysLeft -= 1;
  if (s.weatherDaysLeft <= 0) rollWeather(s);
  // seca contada em dias: manda na vazão do poço, na umidade e no sino
  if (typeof s.dryDays !== "number") s.dryDays = 0;
  s.dryDays = s.weather === "chuva" ? 0 : s.dryDays + 1;
  if (!Array.isArray(s.trails)) s.trails = [];
  // trilha sem uso some devagar; trilha pisada vira caminho de verdade
  for (const t of s.trails) t.wear = Math.max(0, t.wear - 0.012);
  s.trails = s.trails.filter((t) => t.wear > 0.04);
  // natureza se recupera devagar, na estação certa: rocha/veio é o
  // ritmo geológico curto do jogo (o estoque de cada ponto é nodeStock),
  // arbusto rebrota na primavera/outono e peixe volta com a estação.
  s.rockStock = clamp((s.rockStock ?? 0.9) + 0.01, 0.08, 1);
  s.bushStock = clamp((s.bushStock ?? 0.9)
    + (s.season === 0 ? 0.03 : s.season === 1 ? 0.012 : s.season === 2 ? 0.018 : -0.004), 0.08, 1);
  if (typeof s.fishStock !== "number" || !Number.isFinite(s.fishStock)) s.fishStock = 0.9;
  s.fishStock = clamp(s.fishStock
    + (s.season === 0 ? 0.016 : s.season === 1 ? 0.011 : s.season === 2 ? 0.013 : 0.005), 0.08, 1);
  // vida no vale: vara descansada, coleta renovada, cartas no quadro
  s.fishCastsToday = 0;
  if (!Array.isArray(s.forage)) s.forage = [];
  if (!Array.isArray(s.requests)) s.requests = [];
  if (typeof s.friendship !== "number") s.friendship = 24;
  spawnForage(s, forageTarget(),
    (s.bushStock ?? 0.9) > 0.5 ? 2 : (s.bushStock ?? 0.9) > 0.25 ? 1
      : s.totalDays % 3 === 0 ? 1 : 0); // coleta rebrota aos poucos, não repõe tudo num dia
  msgs.push(...claimExploredPois(s));
  msgs.push(...discoverCaves(s));
  {
    const expired = s.requests.filter((r) => s.totalDays > r.expiresDay);
    if (expired.length) {
      s.requests = s.requests.filter((r) => s.totalDays <= r.expiresDay);
      addFriendship(s, -1.4 * expired.length);
      for (const r of expired) msgs.push(`Pedido vencido: ${r.from.split(",")[0]} desistiu de esperar (${requestNeedLabel(r)}).`);
    }
    // carta nova a cada poucos dias: o sino avisa, sem pipocar na tela
    if (s.requests.length < 3 && rand(s) < (buildingCount(s, "caixa-entregas") > 0 ? 0.14 : 0.09)) {
      const req = generateRequest(s);
      if (req) msgs.push(`Carta no sino: ${req.from} pede ${requestNeedLabel(req)} e paga ${req.rewardGold} ouro.`);
    }
    // colmeias e composteiras trabalham quietinhas
    const hives = buildingCount(s, "colmeia");
    if (hives > 0) addGood(s, "mel", hives * (s.season === 3 ? 0.05 : 0.2));
    const compost = buildingCount(s, "composteira");
    if (compost > 0) s.estrume = Math.min(400, s.estrume + compost * 0.9);
    // galpão da fazenda: perto de curral o esterco vira adubo organizado;
    // no outono ele guarda as melhores sementes da colheita
    const sheds = (s.buildings ?? []).filter((b) => b.type === "fazenda-galpao" && b.built >= 1);
    if (sheds.length > 0) {
      const nearCorral = sheds.filter((sh) => (s.buildings ?? []).some((b) =>
        b.type === "curral" && b.built >= 1
        && Math.hypot(b.x - sh.x, b.y - sh.y) <= 340)).length;
      if (nearCorral > 0) s.estrume = Math.min(400, s.estrume + nearCorral * 0.6);
      if (s.season === 2) s.seeds += sheds.length * 0.12;
    }
    // amizade esfria devagar se ninguém cuida do povo
    if (s.totalDays % 12 === 0) addFriendship(s, -0.5);
    // ninguém dorme no relento: sem vaga em casa/Central/taverna/celeiro,
    // o sino avisa que falta moradia (a Central aperta todo mundo dentro)
    {
      const shelter = shelterInfo(s);
      if (shelter.overflow > 0
        && s.totalDays - (s.lastShelterWarnDay ?? -99) >= 7) {
        s.lastShelterWarnDay = s.totalDays;
        msgs.push(`Falta moradia: ${aldeoes(shelter.overflow)} sem vaga em casa, na Casa Central, na taverna ou no celeiro — a Central abriga todo mundo apertado esta noite. Construa casas de família.`);
      }
    }
  }
  const farmers = s.jobs.agricultores;
  const prodMult = (hasLaw(s, "jornada") ? 1.25 : 1) * (buildingCount(s, "oficina") > 0 ? 1.15 : 1);
  const seasonGrowth = [1.08, 1, 0.92, buildingCount(s, "estufa") > 0 ? 0.75 : 0.32][s.season] ?? 1;

  // --- campos: plantar, crescer, colher
  const planting = s.fields.filter((f) => f.stage === "plantando");
  const harvesting = s.fields.filter((f) => f.stage === "colhendo" || f.stage === "pronto");
  const plantSpeed = toolSpeedMult(s, "foice", farmers) * peopleSkillMult(s, "agricultores")
    * (hasTech(s, "arados") ? 1.4 : 1) * (hasLaw(s, "jornada") ? 1.2 : 1) *
    (1 + Math.min(0.35, Math.floor(s.herds.vacas ?? 0) * 0.02)); // bois no arado
  for (const f of s.fields) {
    const crop = cropById(f.cropId);
    // umidade do solo: chuva molha, neblina umedece, calor e seca ressecam.
    // Campo seco com agricultor e água por perto é regado de balde.
    {
      if (typeof f.moisture !== "number") f.moisture = 0.55;
      let delta = s.weather === "chuva" ? 0.17
        : s.weather === "nevasca" ? 0.012
        : s.weather === "neblina" ? 0.05
        : s.weather === "calor" ? -0.075
        : s.weather === "tempestade-areia" ? -0.06
        : s.weather === "geada" ? -0.012 : -0.032;
      if (s.season === 1) delta -= 0.018;
      if (f.terrain === "pantano" || f.terrain === "delta") delta += 0.02;
      if (f.terrain === "deserto") delta -= 0.02;
      f.moisture = clamp(f.moisture + delta, 0.02, 1);
      const hasCanalsHere = buildingCount(s, "canais") > 0;
      if (f.irrigated || hasCanalsHere) {
        f.moisture = clamp(f.moisture + (0.78 - f.moisture) * 0.35, 0.02, 1);
      } else if (f.moisture < 0.3 && f.stage === "crescendo" && farmers >= 2) {
        // rega de balde: poço/cisterna no alcance ou reserva de chuva
        const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
        const nearWater = coverageAt(s, cx, cy).poco || (s.rainReserve ?? 0) > 1;
        if (nearWater) {
          const cost = Math.min(s.water + (s.rainReserve ?? 0), 0.05 * fieldArea(f));
          const fromReserve = Math.min(s.rainReserve ?? 0, cost * 0.6);
          s.rainReserve = Math.max(0, (s.rainReserve ?? 0) - fromReserve);
          s.water = Math.max(0, s.water - (cost - fromReserve));
          f.moisture = clamp(f.moisture + 0.085, 0.02, 1);
        }
      }
    }
    if (f.stage === "plantando" && crop) {
      // semear leva dias de trabalho por hectare: campo grande pede equipe grande
      const totalArea = planting.reduce((a, x) => a + fieldArea(x), 0) || 1;
      const crew = farmers * (fieldArea(f) / totalArea);
      const shedMult = farmShedCovers(s, f.x + f.w / 2, f.y + f.h / 2) ? 1.25 : 1;
      f.progress += Math.min(0.22, (crew * plantSpeed * shedMult) / Math.max(1, fieldArea(f) * 6));
      if (f.progress >= 1) {
        f.stage = "crescendo"; f.progress = 0; f.growth = 0.02;
        msgs.push(`${f.name}: ${crop.name.toLowerCase()} semeado. Agora é cuidar e esperar.`);
      }
    } else if (f.stage === "crescendo" && crop) {
      const hasCanals = buildingCount(s, "canais") > 0;
      const watered = f.irrigated || hasCanals || s.weather === "chuva";
      if (typeof f.fatigue !== "number") f.fatigue = 0;
      if (typeof f.pest !== "number") f.pest = 0;
      let rate = seasonGrowth * (0.55 + f.soil * 0.6) * (1 + f.level * 0.12)
        * (1 - f.fatigue * 0.25); // solo cansado cresce devagar, não morre
      if (crop.terrain.includes(f.terrain)) rate *= 1.18; // solo certo: cresce um pouco mais rápido (o rendimento é que ganha +30%)
      if (f.terrain === "deserto" && crop.waterNeed > 0.6 && !watered) rate *= 0.55;
      if (watered) rate *= 1.14;
      // umidade manda: solo úmido empurra, solo ressecado segura e fere
      rate *= clamp(0.68 + (f.moisture ?? 0.55) * 0.55, 0.68, 1.2);
      if ((f.moisture ?? 0.55) < 0.16 && !watered) {
        f.health = clamp(f.health - 0.008, 0.25, 1);
      }
      // mata e bosque plantado perto quebram o vento do campo
      if (s.weather === "vento" && (f.terrain === "floresta"
        || (s.groves ?? []).some((r) => Math.hypot(r.x + r.w / 2 - (f.x + f.w / 2), r.y + r.h / 2 - (f.y + f.h / 2)) < 260))) {
        rate *= 1.07;
        f.health = clamp(f.health + 0.004, 0, 1);
      }
      if (s.season === 1 && crop.waterNeed > 0.6 && !watered) {
        rate *= 0.6;
        const dmg = (hasTech(s, "sementes") ? 0.5 : 1) * (buildingCount(s, "estufa") > 0 ? 0.6 : 1);
        f.health = clamp(f.health - 0.008 * dmg * (1 + s.crisis / 120), 0.25, 1);
      }
      if (s.weather === "calor" && !watered) f.health = clamp(f.health - 0.004, 0.25, 1);
      if (s.weather === "chuva") { f.health = clamp(f.health + 0.012, 0, 1); rate *= 1.14; }
      if (s.weather === "neblina" && (f.terrain === "pantano" || f.terrain === "delta" || f.terrain === "floresta")) {
        f.health = clamp(f.health + 0.008, 0, 1); rate *= 1.14;
      }
      if (s.weather === "tempestade-areia" && f.terrain === "deserto") {
        f.health = clamp(f.health - 0.01, 0.25, 1); rate *= 0.7;
      }
      if (s.weather === "geada" && buildingCount(s, "estufa") === 0) rate *= 0.72;
      if (s.weather === "nevasca" && buildingCount(s, "estufa") === 0) rate *= 0.5;
      // seca prolongada: depois de 10 dias sem chuva o crescimento
      // definha até -25% (chuva guardada/irrigação aliviam pelo moisture)
      if ((s.dryDays ?? 0) >= 10 && !watered) {
        rate *= 1 - Math.min(0.25, ((s.dryDays ?? 0) - 10) * 0.012);
      }
      // cuidar também pede gente: área crescendo sem agricultores definha
      const growingArea = s.fields.filter((x) => x.stage === "crescendo")
        .reduce((a, x) => a + fieldArea(x), 0);
      const careRatio = farmers / Math.max(1, growingArea * 2.4);
      if (careRatio < 1) { rate *= 0.55 + careRatio * 0.45; f.health = clamp(f.health - 0.004 * (1 - careRatio), 0.25, 1); }
      // espantalho e colmeias por perto: corvos longe, abelhas trabalhando
      {
        const fx = f.x + f.w / 2, fy = f.y + f.h / 2;
        const scare = s.buildings.some((b) => b.type === "espantalho" && b.built >= 1 && Math.hypot(b.x - fx, b.y - fy) < 240);
        const bees = s.buildings.some((b) => b.type === "colmeia" && b.built >= 1 && Math.hypot(b.x - fx, b.y - fy) < 260);
        if (scare) f.health = clamp(f.health + 0.004, 0, 1);
        if (bees) { f.health = clamp(f.health + 0.003, 0, 1); rate *= 1.05; }
        // galpão da fazenda por perto: ferramenta à mão, muda cuidada
        if (farmShedCovers(s, fx, fy)) { rate *= 1.08; f.health = clamp(f.health + 0.003, 0, 1); }
        // pragas: monocultura/solo cansado, calor e umidade chamam;
        // espantalho, abelhas e rotação espantam. Dano é lento e com
        // piso de saúde — aviso vem antes de virar desastre.
        const pestBefore = f.pest ?? 0;
        f.pest = clamp(pestBefore
          + (f.fatigue ?? 0) * 0.004
          + (s.season === 1 || s.season === 2 ? 0.002 : 0)
          + ((f.moisture ?? 0.55) > 0.82 ? 0.002 : 0)
          - (scare ? 0.003 : 0) - (bees ? 0.002 : 0) - 0.0018, 0, 0.6);
        if (f.pest > 0.25) f.health = clamp(f.health - (f.pest - 0.25) * 0.01, 0.25, 1);
        if (pestBefore < 0.35 && f.pest >= 0.35) {
          msgs.push(`Pragas em ${f.name}: folhas comidas e bicho no talo. Espantalho/colmeia por perto, rotação de cultura e pousio depois da colheita resolvem sem veneno.`);
        }
      }
      f.growth = clamp(f.growth + rate / crop.growDays, 0, 1);
      if (f.growth >= 1) {
        f.stage = "pronto"; f.progress = 0;
        msgs.push(`${f.name}: ${crop.name} pronto para colher!`);
      }
    } else if ((f.stage === "pronto" || f.stage === "colhendo") && crop) {
      f.stage = "colhendo";
      const totalArea = harvesting.reduce((a, x) => a + fieldArea(x), 0) || 1;
      const crew = farmers * (fieldArea(f) / totalArea);
      // colher ficou ~18% mais rápido (balanceamento): o trabalho de
      // colheita anda mais depressa e o teto diário subiu junto — com
      // equipe farta, o campo fecha em 3 dias em vez de 4. O
      // rendimento total da colheita não muda.
      const shedMult = farmShedCovers(s, f.x + f.w / 2, f.y + f.h / 2) ? 1.25 : 1;
      f.progress += Math.min(0.34, (crew * plantSpeed * 1.18 * shedMult) / Math.max(1, fieldArea(f) * 5));
      if (f.progress >= 1) harvestField(s, f, msgs);
    } else if (f.stage === "pousio") {
      // pousio de uma estação: solo +0,12 e fadiga -0,36 (legível no painel)
      f.soil = clamp(f.soil + 0.004 * (hasTech(s, "rodizio") ? 1.8 : 1), 0, 1);
      f.fatigue = clamp((f.fatigue ?? 0) - 0.012 * (hasTech(s, "rodizio") ? 1.5 : 1), 0, 1);
      f.pest = clamp((f.pest ?? 0) - 0.01, 0, 0.6);
      f.progress += 1 / SEASON_DAYS;
      if (f.progress >= 1) { f.stage = "vazio"; f.progress = 0; }
    } else if (f.stage === "vazio") {
      f.soil = clamp(f.soil + 0.0015, 0, 1);
      f.fatigue = clamp((f.fatigue ?? 0) - 0.004, 0, 1);
      f.pest = clamp((f.pest ?? 0) - 0.006, 0, 0.6);
    }
  }

  // --- obras: o prazo do menu é honesto — "12 dias" é com 3 construtores
  // só nela; mais gente, mais rápido; obra dividida, mais devagar. Obra
  // prioritária recebe o triplo de mãos; pausada não recebe nenhuma. Se a
  // Casa Central está em ampliação, metade da equipe fica nela.
  tickCentralUpgrade(s, msgs);
  {
    const active = s.buildings.filter((b) => b.built < 1 && !b.paused);
    const available = s.centralUpgrade
      ? Math.ceil(s.jobs.construtores / 2)
      : s.jobs.construtores;
    const totalWeight = active.reduce((a, b) => a + (b.priority ? 3 : 1), 0) || 1;
    for (const b of active) {
      const def = buildingById(b.type);
      const crew = Math.min(9, available * ((b.priority ? 3 : 1) / totalWeight));
      if (crew > 0) b.built = clamp(b.built + (crew * toolSpeedMult(s, "martelo", s.jobs.construtores)) / ((def?.days ?? 14) * 3), 0, 1);
      if (b.built >= 1) {
        b.priority = false; b.paused = false;
        s.stats.built += 1;
        msgs.push(`Obra pronta: ${def?.name ?? b.type}!`);
        chronicle(s, `Inaugurou ${def?.name ?? b.type} em ${s.kingdomName}.`, "reino");
      }
    }
  }

  // --- produção dos trabalhos, orientada por demanda (v17)
  // Floresta é estoque vivo com manejo do jogador, mas ninguém corta
  // nem minera sem precisar: a extração só anda até cobrir a meta de
  // reserva (+ material reservado pela fila da forja). Meta atingida,
  // lenhador junta galhos/planta e mineiro descansa ou ajuda — árvore
  // não cai "por esporte". Bônus de obra só conta obra abastecida.
  const demand = extractionDemand(s);
  const preserved = preservationShare(s);
  const forestHealth = clamp((s.forest ?? 80) / 100, 0.12, 1);
  const mode = s.forestMode ?? "sustentavel";
  const modeMult = mode === "preservar" ? 0 : mode === "livre" ? 1.16 : 0.93;
  const woodRaw = s.jobs.lenhadores * 0.92 * prodMult * peopleSkillMult(s, "lenhadores") * modeMult * (0.35 + forestHealth * 0.65)
    * toolSpeedMult(s, "machado", s.jobs.lenhadores)
    * (hasZone(s, "floresta") ? 1.18 : 1)
    * (1 - preserved * 0.7)
    * (1 + Math.min(0.54, suppliedCount(s, "serraria") * 0.18) + Math.min(0.36, suppliedCount(s, "lenhadora") * 0.12));
  const woodWanted = demand.madeira.active ? Math.min(woodRaw, demand.madeira.need) : 0;
  const woodBefore = s.wood;
  // a madeira sai da mata densa do mapa (nodeStock): mata esgotada vira
  // clareira temporária e regenera em ~60 dias; sem mata ao alcance,
  // garimpo de galhos rende 35% (ver extractFromNodes)
  const woodIn = woodWanted > 0 ? extractFromNodes(s, ["mata"], woodWanted, "floresta") : 0;
  s.wood += woodIn;
  if (woodIn > 0) wearEquipment(s, "machado", s.jobs.lenhadores, msgs);
  // galhos caídos viram lenha — também só até a meta (preservar junta mais)
  const branchRate = mode === "preservar" ? 0.34 : mode === "sustentavel" ? 0.2 : 0.1;
  const firewoodBefore = s.firewood ?? 0;
  const branchIn = demand.lenha.active
    ? Math.min(s.jobs.lenhadores * branchRate * (0.5 + forestHealth * 0.5), demand.lenha.need)
    : 0;
  s.firewood = clamp(firewoodBefore + branchIn, 0, firewoodCap(s));
  const cutting = woodIn > 0.01;
  // saúde da floresta responde ao corte real: sustentável repõe quase
  // tudo (replantio), livre cobra ~2,5x mais por madeira tirada
  const regrow = (s.season === 0 ? 0.32 : s.season === 3 ? 0.08 : 0.2) + preserved * 0.12;
  const forestDelta = mode === "preservar" || !cutting
    ? regrow + s.jobs.lenhadores * 0.012
    : mode === "livre"
      ? regrow * 0.5 - woodIn * 0.03
      : regrow - woodIn * 0.012;
  s.forest = clamp((s.forest ?? 80) + forestDelta, 4, 100);
  // mudas crescem em estágios pelas estações; adulta entra na mata plantada
  if (Array.isArray(s.saplings) && s.saplings.length > 0) {
    const growRate = s.season === 0 ? 1.45 : s.season === 3 ? 0.4 : 1;
    const stillYoung: Sapling[] = [];
    for (const sap of s.saplings) {
      sap.ageDays += growRate;
      if (sap.ageDays >= SAPLING_MATURE_DAYS) {
        if (!Array.isArray(s.plantedTrees)) s.plantedTrees = [];
        if (s.plantedTrees.length < PLANTED_TREE_CAP) {
          s.plantedTrees.push({ x: sap.x, y: sap.y, r: 14 + sap.v * 8, pine: sap.pine, v: sap.v });
        }
      } else stillYoung.push(sap);
    }
    s.saplings = stillYoung;
  }
  // A mata se repõe sozinha, devagar e com teto: na primavera/outono uma
  // muda natural nasce perto de mata densa/árvore plantada (espaçamento e
  // teto por chunk de plantSapling valem; longe de obra/campo/estrada).
  // Preservar com lenhadores planta mais; corte livre quase não brota.
  {
    if (!Array.isArray(s.saplings)) s.saplings = [];
    const sproutChance = (s.forest ?? 80) >= 96 ? 0
      : s.season === 0 ? (mode === "preservar" ? 0.5 : mode === "sustentavel" ? 0.34 : 0.08)
      : s.season === 2 ? (mode === "preservar" ? 0.3 : mode === "sustentavel" ? 0.18 : 0.04)
      : 0;
    if (sproutChance > 0 && s.saplings.length < SAPLING_CAP && rand(s) < sproutChance) {
      const mothers = worldResourceNodes(s).filter((n) =>
        n.kind === "mata" && !nodeDepleted(s, n)
        && Math.hypot(n.x - CAPITAL.x, n.y - CAPITAL.y) < 1500);
      const mother = mothers.length
        ? mothers[Math.floor(rand(s) * mothers.length)]!
        : (s.plantedTrees ?? [])[Math.floor(rand(s) * Math.max(1, (s.plantedTrees ?? []).length))];
      if (mother) {
        plantSapling(s, mother.x, mother.y,
          "biome" in mother ? mother.biome === "taiga" || mother.biome === "montanha" : mother.pine,
          rand(s));
      }
    }
    // toco da seed: carimba quem caiu (o render registra a queda; o
    // motor guarda o dia) e devolve a árvore depois de 150-210 dias se
    // o lugar continua livre — obra/campo/estrada/clareira adiam a volta
    if (!Array.isArray(s.felledTrees)) s.felledTrees = [];
    if (!s.felledTreeDays || typeof s.felledTreeDays !== "object") s.felledTreeDays = {};
    for (const key of s.felledTrees) {
      if (typeof s.felledTreeDays[key] !== "number") s.felledTreeDays[key] = s.totalDays;
    }
    if (s.felledTrees.length > 0) {
      const back: string[] = [];
      for (const key of s.felledTrees) {
        if (treeRegrowReadyDay(key, s.felledTreeDays[key] ?? s.totalDays) > s.totalDays) continue;
        const [tx, ty] = key.split(",").map(Number);
        if (!Number.isFinite(tx) || !Number.isFinite(ty)) { back.push(key); continue; }
        if (saplingSpotOk(s, tx!, ty!)) back.push(key);
        else s.felledTreeDays[key] = s.totalDays - TREE_REGROW_DAYS + 30; // tenta de novo em ~30 dias
      }
      if (back.length > 0) {
        const gone = new Set(back);
        s.felledTrees = s.felledTrees.filter((k) => !gone.has(k));
        for (const k of back) delete s.felledTreeDays[k];
        s.forest = clamp((s.forest ?? 80) + back.length * 0.05, 4, 100);
      }
    }
  }
  // Mineração: pedra + os 15 minérios conforme os veios reais do mapa.
  // Ferro/cobre/carvão seguem a meta de reserva; os outros 12 vêm como
  // "veio acompanhante" dos pontos extraíveis ao alcance (etapa mínima
  // respeitada, diamante só de caverna descoberta, veio marcado primeiro).
  // Cada saída respeita a própria meta: pedra cheia não impede buscar
  // minério que falta, e vice-versa.
  syncOreStock(s);
  const markedOreNode = worldResourceNodes(s).find((n) =>
    n.ore && (s.markedNodes ?? []).includes(n.id)
    && nodeExtractable(s, n) && !nodeDepleted(s, n));
  const mineWanted = demand.pedra.active || demand.minerioFerro.active
    || demand.minerioCobre.active || demand.carvao.active
    || markedOreNode !== undefined;
  const mineMult = (1 + Math.min(0.6, suppliedCount(s, "pedreira") * 0.2))
    * (hasZone(s, "mineracao") ? 1.18 : 1)
    * (1 - preserved * 0.7)
    * (0.45 + (s.rockStock ?? 0.9) * 0.55); // veio esgotado rende menos
  const mineTotal = mineWanted
    ? s.jobs.mineiros * 0.7 * prodMult * peopleSkillMult(s, "mineiros") * mineMult * toolSpeedMult(s, "picareta", s.jobs.mineiros)
    : 0;
  const stoneBefore = s.stone;
  ensureOreState(s);
  const oreFerroBefore = s.ores.ferro;
  const carvaoBefore = s.goods.carvao ?? 0;
  if (mineTotal > 0) {
    const oreBoost = hasTech(s, "forjas") ? 1.5 : 1;
    // cada saída sai do estoque do ponto correspondente do mapa
    // (rocha/veio): veio que zera regenera no prazo dele; sem veio ao
    // alcance, garimpo a 35% (extractFromNodes)
    const addCapped = (
      need: number, raw: number, kinds: ResourceNodeKind[],
      apply: (v: number) => void,
    ) => {
      const wanted = Math.min(raw, Math.max(0, need));
      if (wanted <= 0) return 0;
      const v = extractFromNodes(s, kinds, wanted, "mineracao");
      if (v > 0) apply(v);
      return v;
    };
    let mined = 0;
    mined += addCapped(demand.pedra.need, mineTotal * 0.55, ["rocha"], (v) => { s.stone += v; });
    mined += addCapped(demand.minerioFerro.need, mineTotal * 0.2 * oreBoost, ["veio-ferro"], (v) => creditOre(s, "ferro", v));
    mined += addCapped(demand.minerioCobre.need, mineTotal * 0.12, ["veio-cobre"], (v) => creditOre(s, "cobre", v));
    mined += addCapped(demand.carvao.need, mineTotal * 0.15, ["veio-carvao"], (v) => creditOre(s, "carvao", v));
    // veio acompanhante: um dos outros minérios dos pontos reais ao
    // alcance, ponderado por raridade (marcado pelo jogador vem primeiro
    // e rende em dobro). Sem veio extraível, sem minério inventado.
    {
      const pool = worldResourceNodes(s).filter((n) =>
        n.ore && n.ore !== "ferro" && n.ore !== "cobre" && n.ore !== "carvao"
        && nodeExtractable(s, n) && !nodeDepleted(s, n)
        && Math.hypot(n.x - CAPITAL.x, n.y - CAPITAL.y) < 1500);
      const weightOf = (n: ResourceNode) => {
        const rarity = oreDef(n.ore!).rarity;
        const base = rarity === "comum" ? 1 : rarity === "incomum" ? 0.45
          : rarity === "raro" ? 0.18 : 0.05;
        return base * ((s.markedNodes ?? []).includes(n.id) ? 40 : 1)
          * (zoneAt(s, n.x, n.y)?.kind === "mineracao" ? 2 : 1);
      };
      if (pool.length > 0) {
        let roll = rand(s) * pool.reduce((a, n) => a + weightOf(n), 0);
        let chosen = pool[pool.length - 1]!;
        for (const n of pool) { roll -= weightOf(n); if (roll <= 0) { chosen = n; break; } }
        const rarity = oreDef(chosen.ore!).rarity;
        const rate = rarity === "comum" ? 0.07 : rarity === "incomum" ? 0.045
          : rarity === "raro" ? 0.025 : 0.012;
        const marked = (s.markedNodes ?? []).includes(chosen.id);
        const wanted = mineTotal * rate * (marked ? 2 : 1);
        if (wanted > 0) {
          const amount = extractFromNodes(s, [chosen.kind], wanted, "mineracao", chosen);
          creditOre(s, chosen.ore!, amount, msgs);
          mined += amount;
        }
      }
    }
    // veio raro clássico: ouro e gemas do armazém aparecem devagar, mais
    // com pedreira/zona — só depois que a etapa libera ouro (Aldeia)
    if ((s.tier ?? 0) >= 1
      && rand(s) < 0.012 + suppliedCount(s, "pedreira") * 0.008 + (hasZone(s, "mineracao") ? 0.01 : 0)) {
      if (rand(s) < 0.62) {
        extractFromNodes(s, ["veio-ouro"], 1, "mineracao");
        creditOre(s, "ouro", 1);
        msgs.push("Veio de ouro! Os mineiros trouxeram minério de ouro para a forja.");
      } else {
        extractFromNodes(s, ["veio-ametista", "veio-topazio"], 1, "mineracao");
        addGood(s, "gemas", 1);
        msgs.push("Gemas na rocha! Uma pedra de cor profunda foi para o armazém.");
      }
    }
    if (mined > 0) {
      wearEquipment(s, "picareta", s.jobs.mineiros, msgs);
      s.stats.oresMined = (s.stats.oresMined ?? 0) + mined;
    }
  }
  s.rockStock = clamp((s.rockStock ?? 0.9) - (mineTotal > 0 ? s.jobs.mineiros * 0.0012 : 0), 0.08, 1);
  // coleta rebrotando e pontos regenerando: registro limpo todo dia
  ensureNodeState(s);
  for (const k of Object.keys(s.depletedNodes)) {
    if ((s.depletedNodes[k] ?? 0) <= s.totalDays) {
      delete s.depletedNodes[k]; // regenerou: volta cheio (sem nodeStock)
      delete s.nodeStock![k];
    }
  }
  if (hasZone(s, "coleta")) {
    s.bushStock = clamp((s.bushStock ?? 0.9) + 0.012, 0.08, 1);
  }
  // forja trabalha a fila com os ferreiros designados
  tickForge(s, msgs);
  wearEquipment(s, "foice", farmers, msgs);
  wearEquipment(s, "martelo", s.jobs.construtores, msgs);
  // variação recente por recurso (média móvel) para o estoque prever falta
  if (!s.resourceDelta) s.resourceDelta = {};
  const trackDelta = (key: string, delta: number) => {
    s.resourceDelta[key] = (s.resourceDelta[key] ?? 0) * 0.82 + delta * 0.18;
  };
  trackDelta("madeira", s.wood - woodBefore);
  trackDelta("pedra", s.stone - stoneBefore);
  trackDelta("lenha", (s.firewood ?? 0) - firewoodBefore);
  trackDelta("minerioFerro", s.ores.ferro - oreFerroBefore);
  trackDelta("carvao", (s.goods.carvao ?? 0) - carvaoBefore);
  // Ouro não nasce do nada: comerciantes vendem excedente (comida acima da
  // reserva e mercadorias) no mercado. Sem mercado ou sem excedente, sem ouro.
  const surplus = clamp((s.food - s.pop * 1.4) / Math.max(60, s.pop * 2), 0, 1) * 0.7 +
    clamp(goodsTotal(s) / 160, 0, 1) * 0.5;
  let goldIn = buildingCount(s, "mercado") > 0
    ? s.jobs.comerciantes * 0.19 * clamp(surplus, 0.06, 1.15)
      * (suppliedCount(s, "mercado") > 0 ? 1 : 0.45) // mercado sem rede: freguês não chega
    : 0;
  if (buildingCount(s, "porto") > 0) goldIn *= 1.45;
  if (buildingCount(s, "farol") > 0) goldIn *= 1.3;
  if (buildingCount(s, "tecelagem") > 0) goldIn *= 1.3;
  if (hasLaw(s, "feiras")) goldIn *= 1.3;
  if (hasLaw(s, "imposto-vinho")) goldIn += 0.9;
  goldIn *= 1 + s.neighbors.filter((n) => n.trade).length * 0.25;
  if (buildingCount(s, "mercado") > 0) {
    goldIn += Math.min(2, drawingLength(s, "estrada") / 340); // estradas movem mercadoria
    goldIn += Math.min(2, bridgeCount(s) * 0.5); // ponte liga as duas margens ao mercado
  }
  goldIn += buildingCount(s, "taverna") * 0.55;
  if (s.weather === "vento") goldIn *= 1.18;
  if (s.weather === "neblina") goldIn *= 0.82;
  if (s.weather === "tempestade-areia") goldIn *= 0.78;
  if (s.weather === "nevasca") goldIn *= 0.65; // estrada fechada de neve
  s.gold += goldIn;
  s.seasonStats.goldIn += goldIn;

  // pesquisa
  if (s.research) {
    const def = techById(s.research.id);
    const speed = s.jobs.escribas * 0.13 * (buildingCount(s, "biblioteca") > 0 ? 1.7 : 1)
      * (buildingCount(s, "escola") > 0 ? 1.1 : 1); // ~1 estação por tecnologia com 4 escribas
    s.research.progress += speed;
    if (def && s.research.progress >= def.days) {
      s.techs.push(def.id);
      msgs.push(`Tecnologia descoberta: ${def.name}!`);
      chronicle(s, `Os escribas dominaram ${def.name.toLowerCase()}.`, "reino");
      s.research = null;
    }
  }

  // --- pecuária: só existe animal dentro de cercado
  {
    const vaqueiros = s.jobs.vaqueiros;
    // cercado demolido/apagado ou save antigo: excedente aguarda vaga
    reconcileHerds(s);
    // Captura e condução, graduais e só com vaga no cercado:
    // 1º entram os aguardando (1,2 cabeça/dia por vaqueiro), depois os
    // vaqueiros capturam animais selvagens (0,35/dia por vaqueiro,
    // mistura de espécies do vale; inverno rende 60%). Sem vaqueiro,
    // ninguém captura nem conduz: o cercado fica vazio esperando mão
    // de obra — designe vaqueiros na aba Reino.
    {
      const room = herdCap(s) - herdTotal(s);
      if (room > 0 && vaqueiros > 0) {
        const seasonMult = s.season === 3 ? 0.6 : 1;
        let budget = Math.min(room, vaqueiros * 1.2 * seasonMult);
        const waitingBefore = herdWaitingTotal(s);
        if (waitingBefore > 0 && budget > 0) {
          const move = Math.min(budget, waitingBefore);
          for (const def of ANIMALS) {
            const share = ((s.herdsWaiting?.[def.id] ?? 0) / waitingBefore) * move;
            if (share <= 0) continue;
            s.herdsWaiting![def.id] = (s.herdsWaiting![def.id] ?? 0) - share;
            s.herds[def.id] = (s.herds[def.id] ?? 0) + share;
          }
          budget -= move;
          if (waitingBefore >= 1 && herdWaitingTotal(s) < 0.05) {
            msgs.push("🐄 O rebanho que aguardava entrou no cercado: leite, lã e estrume voltam a render.");
            chronicle(s, "Os vaqueiros conduziram o rebanho aguardando para dentro do cercado.", "reino");
          }
        }
        const wildRoom = herdCap(s) - herdTotal(s);
        const capture = Math.min(wildRoom,
          vaqueiros * 0.35 * seasonMult * (buildingCount(s, "estabulo") > 0 ? 1.3 : 1),
          Math.max(0, budget));
        if (capture > 0 && herdWaitingTotal(s) < 0.05) {
          const hadHerd = herdTotal(s) >= 1;
          const mix: Record<string, number> = {
            vacas: 0.18, ovelhas: 0.22, cabras: 0.22,
            porcos: 0.16, galinhas: 0.18, cavalos: 0.04,
          };
          for (const def of ANIMALS) {
            s.herds[def.id] = (s.herds[def.id] ?? 0) + capture * (mix[def.id] ?? 0);
          }
          if (!hadHerd && herdTotal(s) >= 1) {
            msgs.push("🐄 Os vaqueiros capturaram os primeiros animais para o cercado. Mais vaqueiros, captura mais rápida.");
            chronicle(s, "Primeiros animais capturados e recolhidos ao cercado pelos vaqueiros.", "reino");
          }
        }
      }
    }
    const careMult = clamp(0.35 + vaqueiros / Math.max(8, herdTotal(s) / 9), 0.35, 1.25) *
      (buildingCount(s, "queijaria") > 0 ? 1.6 : 1);
    const pastureFields = s.fields.filter((f) => f.cropId === "pastagem" && (f.stage === "crescendo" || f.stage === "pronto")).length;
    let herdFood = 0, herdGold = 0, feedUse = 0;
    for (const def of ANIMALS) {
      const count = s.herds[def.id] ?? 0;
      if (count <= 0) continue;
      herdFood += count * def.dailyFood * careMult;
      herdGold += count * def.dailyGold * careMult
        * (def.id === "cavalos" && buildingCount(s, "ferraria") > 0 ? 1.6 : 1)
        * (def.id === "cavalos" && buildingCount(s, "estabulo") > 0 ? 1.3 : 1);
      feedUse += count * def.feed;
      // reprodução rumo à capacidade dos cercados
      const room = clamp(1 - herdTotal(s) / Math.max(1, herdCap(s)), 0, 1);
      const breed = def.breedRate * (hasTech(s, "criacao") ? 1.6 : 1) *
        (hasLaw(s, "rebanhos") ? 1.35 : 1) * (s.villages.includes("planicie") && def.id !== "galinhas" ? 1.3 : 1) *
        (s.season === 0 ? 1.5 : s.season === 3 ? 0.5 : 1);
      s.herds[def.id] = count + count * breed * room * careMult;
      // doença e calor cobram do rebanho
      const mortality = (hasTech(s, "veterinaria") ? 0.25 : 1) *
        (s.heatwaveDays > 0 ? 0.0016 : 0.00035) * (vaqueiros < 2 ? 2.2 : 1);
      s.herds[def.id] = Math.max(0, (s.herds[def.id] ?? 0) * (1 - mortality));
    }
    // pasto plantado alimenta o gado sem tocar no celeiro
    feedUse = Math.max(0, feedUse - pastureFields * 0.55);
    s.food = clamp(s.food + herdFood - feedUse, 0, foodCap(s));
    s.seasonStats.foodIn += herdFood;
    s.gold += herdGold;
    s.seasonStats.goldIn += herdGold;
    s.estrume = Math.min(400, s.estrume + herdTotal(s) * 0.035 * careMult);
  }

  // --- pesca: rio, lago e mar
  {
    let fish = s.jobs.pescadores * 0.34;
    if (buildingCount(s, "porto") > 0) fish *= 1.4;
    if (buildingCount(s, "farol") > 0) fish *= 1.25;
    if (hasTech(s, "navegacao")) fish *= 1.6;
    if (hasTech(s, "defumacao")) fish *= 1.25;
    if (s.season === 3) fish *= 0.7;
    if (s.weather === "chuva") fish *= 1.15;
    if (s.weather === "vento") fish *= 1.12;
    if (s.weather === "neblina") fish *= 0.88;
    fish *= clamp(0.62 + riverState(s).flow * 0.42, 0.68, 1.28); // rio cheio, rede cheia
    // rio/lago/mar têm estoque: rede demais esvazia e rende menos até a
    // estação repor (equilíbrio ~4 pescadores sem porto, mais com porto)
    fish *= 0.45 + 0.55 * (s.fishStock ?? 0.9);
    s.fishStock = clamp((s.fishStock ?? 0.9) - fish * 0.012, 0.08, 1);
    s.food = clamp(s.food + fish, 0, foodCap(s));
    s.seasonStats.foodIn += fish;
  }

  // --- aldeias das regiões colonizadas
  for (const regionId of s.villages) {
    switch (regionId) {
      case "floresta": s.wood += 3.2; addGood(s, "mel", 0.15); addGood(s, "peles", 0.07); if (rand(s) < 0.05) s.food = clamp(s.food + 6, 0, foodCap(s)); break;
      case "lago": s.food = clamp(s.food + 2.6, 0, foodCap(s)); s.seasonStats.foodIn += 2.6; addGood(s, "sal", 0.1); break;
      case "pantano": s.food = clamp(s.food + 1.8, 0, foodCap(s)); s.gold += 0.7; addGood(s, "remedios", 0.2); break;
      case "montanha": s.stone += 1.6; creditOre(s, "ferro", 1.1); creditOre(s, "cobre", 0.4); creditOre(s, "carvao", 0.45); addGood(s, "gemas", 0.03); break;
      case "planicie": s.food = clamp(s.food + 1.4, 0, foodCap(s)); addGood(s, "couro", 0.12); break;
      case "oasis": s.gold += 2.2; s.seasonStats.goldIn += 2.2; addGood(s, "sal", 0.35); addGood(s, "perfumes", 0.05); break;
      case "costa": s.food = clamp(s.food + 2, 0, foodCap(s)); s.seasonStats.foodIn += 2; addGood(s, "sal", 0.2); addGood(s, "ceramica", 0.07); break;
    }
  }
  // --- armazém: produção diária das mercadorias (20 recursos)
  {
    const sheep = s.herds.ovelhas ?? 0, cows = s.herds.vacas ?? 0, goats = s.herds.cabras ?? 0;
    addGood(s, "la", sheep * 0.014);
    addGood(s, "couro", cows * 0.005 + goats * 0.002);
    if (buildingCount(s, "queijaria") > 0 && cows + goats > 2) addGood(s, "queijo", 0.22);
    if (buildingCount(s, "tecelagem") > 0) {
      const woolUse = Math.min(s.goods.la ?? 0, 0.25);
      s.goods.la = (s.goods.la ?? 0) - woolUse;
      addGood(s, "tecido", 0.07 + woolUse * 0.6);
    }
    if (buildingCount(s, "ferraria") > 0 && s.iron > 8) {
      s.iron -= 0.12;
      addGood(s, "bronze", 0.12 * (hasSpecialist(s, "mestre-forja") ? 2 : 1));
    }
    if (buildingCount(s, "oficina") > 0) addGood(s, "ceramica", 0.08);
    if (buildingCount(s, "estufa") > 0 && hasTech(s, "vidro")) addGood(s, "vidro", 0.22);
    if (hasSpecialist(s, "omar")) addGood(s, "perfumes", 0.16);
    if (hasSpecialist(s, "seda-lian")) addGood(s, "seda", 0.14);
    if (hasSpecialist(s, "sabia-ervas")) addGood(s, "remedios", 0.3);
    if (hasSpecialist(s, "vidreiro")) addGood(s, "vidro", 0.3);
    // o povo consome o bom da vida quando há estoque: vinho, queijo e mel
    for (const lux of ["vinho", "queijo", "mel"]) {
      const have = s.goods[lux] ?? 0;
      if (have > 1) s.goods[lux] = have - Math.min(have - 1, s.pop * 0.0016);
    }
  }

  // --- continentes: economia viva e rotas em trânsito
  for (const def of CONTINENTS) {
    const st = s.continents[def.id];
    if (!st) continue;
    st.stability = clamp(st.stability + (rand(s) - 0.5) * 0.55 + (st.route ? 0.02 : 0), 12, 96);
    st.wealth = clamp(st.wealth + (st.stability - st.wealth) * 0.008 + (rand(s) - 0.5) * 0.4, 10, 99);
    if (st.route) st.relation = clamp(st.relation + 0.02, -100, 100);
  }
  if (s.shipments.length > 0) {
    const arrived: Shipment[] = [];
    for (const sh of s.shipments) {
      // o navio revela o mar por onde passa: rota conhecida vira mapa
      const shDef = continentById(sh.continentId);
      if (shDef) {
        const prog = 1 - sh.daysLeft / Math.max(1, sh.daysTotal);
        const edgeX = -WORLD_OX + 60 + (shDef.x / 100) * (WORLD_W - 120);
        const tt = sh.kind === "export" ? prog : 1 - prog;
        revealAround(s,
          WORLD.seaPoint.x + (edgeX - WORLD.seaPoint.x) * tt,
          WORLD.seaPoint.y + (946 - WORLD.seaPoint.y) * tt, 235);
      }
      if (s.weather === "tempestade-areia" && rand(s) < 0.4) continue; // frota espera a areia baixar
      sh.daysLeft -= 1;
      if (sh.daysLeft <= 0) arrived.push(sh);
    }
    s.shipments = s.shipments.filter((sh) => sh.daysLeft > 0);
    for (const sh of arrived) {
      const def = continentById(sh.continentId);
      const st = s.continents[sh.continentId];
      let risk = (def?.piracy ?? 0.1) * (buildingCount(s, "farol") > 0 ? 0.6 : 1) *
        (s.soldiers >= 25 ? 0.7 : 1) *
        (hasSpecialist(s, "bjorn") || hasSpecialist(s, "tomas-velas") || hasSpecialist(s, "guardiao") ? 0.5 : 1);
      if (sh.continentId === "ilhas") risk *= 1.4;
      const hit = rand(s) < risk;
      const resName = resourceById(sh.resId)?.name.toLowerCase() ?? sh.resId;
      if (sh.kind === "export") {
        const gain = Math.round(sh.gold * (hit ? 0.55 : 1));
        s.gold += gain;
        s.seasonStats.goldIn += gain;
        s.stats.goodsSoldGold += gain;
        msgs.push(hit
          ? `Piratas atacaram a rota de ${def?.name}: chegaram só ${gain} de ${sh.gold} ouro da venda de ${resName}.`
          : `Rota de ${def?.name}: venda de ${sh.qty} de ${resName} rendeu ${gain} ouro.`);
      } else {
        const qty = Math.max(1, Math.round(sh.qty * (hit ? 0.6 : 1)));
        addGood(s, sh.resId, qty);
        msgs.push(hit
          ? `Piratas na rota de ${def?.name}: chegaram ${qty} de ${sh.qty} de ${resName}.`
          : `Chegou de ${def?.name}: ${qty} de ${resName} no armazém.`);
      }
      if (st) st.relation = clamp(st.relation + 2, -100, 100);
      s.stats.shipmentsDone += 1;
    }
  }

  // cervejaria: cevada nos campos vira ouro e alegria
  if (buildingCount(s, "cervejaria") > 0) {
    const barley = s.fields.some((f) => f.cropId === "cevada" && f.stage === "crescendo");
    const beerGold = barley ? 1.5 : 0.6;
    s.gold += beerGold;
    s.seasonStats.goldIn += beerGold;
  }

  // --- comida e água
  const rationMult = [1.25, 1, 0.72][s.ration] ?? 1;
  let foodUse = (s.pop * FOOD_PER_POP_DAY * rationMult + s.soldiers * 0.045) *
    (buildingCount(s, "padaria") > 0 ? 0.85 : 1);
  if (hasLaw(s, "sopa")) foodUse += 2.2;
  const foodBefore = s.food;
  s.food = clamp(s.food - foodUse, 0, foodCap(s));
  s.seasonStats.foodOut += Math.min(foodUse, foodBefore);
  // perdas de estoque
  const spoilage = hasTech(s, "celeiros2") ? 0.0004 : buildingCount(s, "celeiro") > 0 ? 0.0012 : 0.003;
  s.food *= 1 - spoilage;

  // Água gerenciável: povo, soldados, rebanho e campos bebem; poço (vazão
  // do lugar), chuva guardada, nascentes e aqueduto repõem. Sem punição
  // instantânea: a reserva de chuva entra antes de a sede apertar, e o
  // sino avisa com dias de antecedência.
  let waterUse = s.pop * 0.013 + s.soldiers * 0.005 + herdTotal(s) * 0.0035;
  if (hasLaw(s, "racionamento")) waterUse *= 0.72;
  const irrigating = s.season <= 1 ? s.fields.filter((f) => (f.irrigated || buildingCount(s, "canais") > 0) && f.stage === "crescendo").length : 0;
  waterUse += irrigating * 0.16 * (hasTech(s, "canais2") ? 0.5 : 1) * (buildingCount(s, "canais") > 0 ? 0.6 : 1);
  if (s.season === 1) waterUse *= 1.18 + s.crisis / 400;
  if (s.heatwaveDays > 0) waterUse *= 1.4;
  s.water -= waterUse;
  s.water += s.season === 1 ? 0.55 : 1.15; // nascentes e captação da Grande Cisterna
  if (typeof s.rainReserve !== "number") s.rainReserve = 8;
  if (s.weather === "chuva") {
    s.water += s.season === 3 ? 2.9 : 3.8;
    // barris e cisternas colhem a chuva dos telhados para a época seca
    const harvest = 1.6 + buildingCount(s, "barril-chuva") * 1.7
      + buildingCount(s, "cisterna-chuva") * 5.2 + buildingCount(s, "casa") * 0.12;
    s.rainReserve = clamp(s.rainReserve + harvest, 0, rainReserveCap(s));
  }
  if (s.weather === "neblina") {
    s.water += 1.1;
    s.rainReserve = clamp(s.rainReserve + 0.5, 0, rainReserveCap(s));
  }
  if (s.weather === "tempestade-areia") s.water -= 1.6;
  if (s.weather === "nevasca") {
    s.water += 0.7; // neve derretida nos barris
    s.rainReserve = clamp(s.rainReserve + 0.4, 0, rainReserveCap(s));
  }
  s.water += clamp((riverState(s).level - 0.75) * 1.1, -0.45, 0.9); // rio cheio alimenta a Cisterna
  s.water += buildingCount(s, "praca-fonte") * 0.35; // fonte da praça nunca seca
  if (buildingCount(s, "aqueduto") > 0) s.water += 1.8;
  for (const b of s.buildings) {
    if (b.type === "poco" && b.built >= 1) s.water += wellFlow(s, b);
  }
  // reserva de chuva sustenta a Cisterna quando ela baixa
  if (s.water < waterCap(s) * 0.38 && s.rainReserve > 0) {
    const transfer = Math.min(s.rainReserve, waterCap(s) * 0.38 - s.water, 2.6);
    s.rainReserve -= transfer;
    s.water += transfer;
  }
  s.water = clamp(s.water, 0, waterCap(s));
  s.rainReserve = clamp(s.rainReserve, 0, rainReserveCap(s));
  {
    const totalWater = s.water + s.rainReserve;
    const frozenWells = s.buildings.filter((b) => wellFrozen(s, b)).length;
    if (frozenWells > 0 && s.totalDays - (s.lastWaterWarnDay ?? -99) >= 9) {
      s.lastWaterWarnDay = s.totalDays;
      msgs.push(`Poço congelado na geada (${frozenWells}): toque nele para quebrar o gelo ou cobrir o poço de vez.`);
    } else if (totalWater < 26 && (s.dryDays ?? 0) >= 5
      && s.totalDays - (s.lastWaterWarnDay ?? -99) >= 9) {
      s.lastWaterWarnDay = s.totalDays;
      msgs.push(`Água acabando: Cisterna e reserva de chuva somam ${Math.floor(totalWater)} após ${s.dryDays} dias sem chuva. Cave poço, construa barris/cisterna de captação ou raciona antes da sede.`);
    }
  }

  // --- esperança e descontentamento (deriva para um alvo)
  let hopeTarget = 52;
  if (s.food > s.pop * 1.6) hopeTarget += 8; else if (s.food < s.pop * 0.5) hopeTarget -= 18;
  if (s.water > 55) hopeTarget += 5; else if (s.water < 22) hopeTarget -= 16;
  if (s.pop > housingCap(s)) hopeTarget -= 12;
  hopeTarget += buildingCount(s, "templo") * 4 + s.jobs.sacerdotes * 0.5;
  if (s.festivalDays > 0) hopeTarget += 14;
  if (hasLaw(s, "propaganda")) hopeTarget += 7;
  if (hasLaw(s, "culto")) hopeTarget += 5;
  if (hasLaw(s, "festas")) hopeTarget += 5;
  hopeTarget += Math.min(8, s.villages.length * 1.6);
  if (buildingCount(s, "cervejaria") > 0) hopeTarget += 3;
  if (buildingCount(s, "padaria") > 0) hopeTarget += 3;
  hopeTarget += Math.min(7, buildingCount(s, "taverna") * 3 + buildingCount(s, "poco") * 0.8);
  hopeTarget += buildingCount(s, "praca-fonte") * 2.5 + buildingCount(s, "escola") * 1.5;
  // sombra de mata/bosque refresca as casas no verão; mata saudável anima
  if (s.season === 1 && (s.forest ?? 80) > 55) hopeTarget += 2.5;
  if ((s.forestMode ?? "sustentavel") === "preservar") hopeTarget += 2;
  if ((s.rainReserve ?? 0) > rainReserveCap(s) * 0.5) hopeTarget += 1.5; // água guardada acalma
  hopeTarget += Math.min(5, drawingLength(s, "praca") / 9000); // praças que o jogador calçou
  { // casa encostada em estrada = rua de verdade, gente menos isolada
    const homes = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
    if (homes.length > 0) {
      const linked = homes.filter((b) => buildingNearRoad(s, b.x, b.y)).length;
      hopeTarget += (linked / homes.length) * 4;
    }
  }
  { // cobertura de poço/mercado/templo sobre as casas (camada do mapa)
    const homes = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
    if (homes.length > 0) {
      const covered = homes.filter((b) => {
        const c = coverageAt(s, b.x, b.y);
        return c.poco && (s.tier < 1 || c.mercado);
      }).length;
      hopeTarget += (covered / homes.length) * 5 - 2;
    }
  }
  if (hasLaw(s, "terras-comuns")) hopeTarget += 4;
  if (s.threat) hopeTarget -= 6;
  const luxuries = ["vinho", "queijo", "mel", "perfumes", "seda"].filter((id) => (s.goods[id] ?? 0) > 3).length;
  hopeTarget += luxuries * 1.6; // mesa farta e corte perfumada sustentam o moral
  if (hasTech(s, "imprensa")) hopeTarget += 6;
  if (hasLaw(s, "infantil")) hopeTarget -= 9;
  if (hasLaw(s, "guardas")) hopeTarget -= 7;
  if (s.ration === 2) hopeTarget -= 7;
  if (s.tax === 2) hopeTarget -= 6;
  s.hope = clamp(s.hope + (hopeTarget - s.hope) * 0.03, 0, 100);

  let disTarget = 26;
  if (s.tax === 2) disTarget += 14; if (s.tax === 0) disTarget -= 8;
  if (s.ration === 2) disTarget += 11; if (s.ration === 0) disTarget -= 6;
  if (s.food < s.pop * 0.5) disTarget += 18;
  if (s.water < 22) disTarget += 15;
  if (s.pop > housingCap(s)) disTarget += 12;
  if (hasLaw(s, "jornada")) disTarget += 8;
  if (hasLaw(s, "guardas")) disTarget -= 14;
  if (hasLaw(s, "sopa")) disTarget -= 6;
  disTarget -= s.jobs.sacerdotes * 0.3;
  s.discontent = clamp(s.discontent + (disTarget - s.discontent) * 0.03, 0, 100);

  // --- população: nascimentos, mortes, doença, fome, sede
  const healthMult = (buildingCount(s, "hospital") > 0 ? 0.55 : 1) *
    (hasLaw(s, "quarentena") ? 0.7 : 1) * (hasTech(s, "medicina") ? 0.55 : 1) *
    (hasSpecialist(s, "sabia-ervas") ? 0.7 : 1) * ((s.goods.remedios ?? 0) > 5 ? 0.85 : 1);
  let deaths = 0;
  if (s.food <= 0) deaths += s.pop * 0.004;
  if (s.water <= 1) deaths += s.pop * 0.008;
  if (s.heatwaveDays > 0) deaths += s.pop * 0.0022 * healthMult;
  deaths += s.pop * 0.00045 * healthMult * (s.season === 3 ? 1.7 : 1);
  if (rand(s) < 0.012) { // surto de doença
    const sick = Math.round(s.pop * 0.02 * healthMult);
    deaths += sick;
    if (sick >= 2) msgs.push(`Doença nos bairros: ${aldeoes(sick)} perdidos.`);
  }
  deaths = Math.round(deaths * (0.7 + rand(s) * 0.6));
  // Crescimento Manor Lords: nascimento é lento e quem faz o povoado
  // crescer é família chegando pela estrada — com dias de intervalo, e
  // só se houver teto livre, comida, água e APROVAÇÃO do povo (vida boa
  // atrai; vida ruim espanta e até manda gente embora). Povoado maior
  // atrai comitiva maior: a família que chega cresce com pop/etapa,
  // senão 600 aldeões levariam mais de uma década de estrada.
  let births = 0;
  const housingFree = housingCap(s) - s.pop;
  const foodDays = s.food / Math.max(1, s.pop * FOOD_PER_POP_DAY);
  const aprov = approval(s).total;
  if (s.food > s.pop * 0.8 && s.water > 12 && housingFree > -10) {
    const birthRate = s.pop * 0.0016 * (0.6 + s.hope / 90);
    births = Math.floor(birthRate) + (rand(s) < birthRate % 1 ? 1 : 0);
  }
  if (typeof s.immigrationCooldown !== "number") s.immigrationCooldown = 0;
  if (s.immigrationCooldown > 0) s.immigrationCooldown -= 1;
  let arrivals = 0;
  if (s.immigrationCooldown <= 0 && housingFree >= 4 && foodDays > 16 && s.water > 16 &&
      aprov >= 40 && s.discontent < 75 && s.weather !== "nevasca") {
    // aprovação alta encurta a espera; inverno alonga
    const chance = 0.3 + aprov / 220 + (hasLaw(s, "refugiados") ? 0.12 : 0) -
      (s.season === 3 ? 0.14 : 0);
    if (rand(s) < chance) {
      arrivals = Math.min(housingFree,
        ri(s, 3, 5) + Math.floor(s.pop / 50) + ((s.tier ?? 0) >= 3 ? 2 : 0));
      if (arrivals > 0) {
        s.immigrationCooldown = Math.round(clamp(
          9.5 - (s.tier ?? 0) * 0.8 - (aprov - 50) / 6 + (s.season === 3 ? 3 : 0), 4, 13));
        msgs.push(`Uma família nova chegou pela estrada (${aldeoes(arrivals)}): havia teto, comida e aprovação de ${aprov}% em ${s.kingdomName}.`);
      }
    }
  }
  let departures = 0;
  if ((housingFree < -12 || foodDays < 4 || aprov < 25) && s.pop > 14 && rand(s) < 0.18) {
    departures = Math.min(s.pop - 10, ri(s, 1, 3));
    if (departures > 0)
      msgs.push(`${aldeoes(departures)} fizeram as malas e foram embora: ${foodDays < 4 ? "fome" : housingFree < -12 ? "falta de teto" : `aprovação de só ${aprov}%`}.`);
  }
  s.pop = Math.max(0, s.pop + births + arrivals - departures - deaths);
  s.seasonStats.births += births + arrivals;
  s.seasonStats.deaths += deaths + departures;
  if (!s.seasonCounters) s.seasonCounters = emptySeasonCounters();
  s.seasonCounters.births += births;
  s.seasonCounters.arrivals += arrivals;
  s.seasonCounters.deaths += deaths;
  s.seasonCounters.departures += departures;
  syncPeopleToPop(s, { births, arrivals, deaths, departures }, msgs);
  // profissões respeitam o teto físico (mercado, templo, campos, rebanho…)
  for (const job of Object.keys(s.jobs) as JobId[]) {
    const cap = jobCap(s, job);
    if (s.jobs[job] > cap) s.jobs[job] = cap;
  }
  // empregos não podem passar da força de trabalho
  while (employed(s) > workforce(s) && s.pop > 0) {
    const order: JobId[] = ["comerciantes", "escribas", "sacerdotes", "pescadores", "mineiros", "lenhadores", "vaqueiros", "construtores", "agricultores"];
    const j = order.find((id) => s.jobs[id] > 0);
    if (j) s.jobs[j] -= 1;
    else if (s.soldiers > 0) s.soldiers -= 1;
    else break;
  }

  // custos reais de manter o povoado: soldo, manutenção das obras e
  // salários dos ofícios especializados. Acampamento quase não gasta ouro;
  // cidade grande, sim — é o preço da estrutura.
  const upkeep = s.soldiers * 0.14 +
    s.buildings.filter((b) => b.built >= 1).length * (0.05 + (s.tier ?? 0) * 0.075) +
    s.pop * 0.003 * (s.tier ?? 0) +
    (s.jobs.escribas + s.jobs.sacerdotes) * 0.09;
  s.gold -= upkeep;
  s.seasonStats.goldOut += upkeep;
  // inverno queima lenha de verdade: primeiro os galhos empilhados,
  // depois a madeira de construção. Sem nada, casa fria e esperança cai.
  if (s.season === 3) {
    const need = s.pop * 0.028 * (s.weather === "nevasca" ? 1.55 : 1);
    const fromPile = Math.min(s.firewood ?? 0, need);
    s.firewood = Math.max(0, (s.firewood ?? 0) - fromPile);
    const rest = need - fromPile;
    if (rest > 0) {
      if (s.wood >= rest) s.wood -= rest;
      else {
        s.wood = 0;
        if (rand(s) < 0.1) msgs.push("Falta lenha para o inverno: casas frias e esperança caindo. Mande lenhadores juntar galhos e cortar madeira.");
        s.hope = clamp(s.hope - 0.14, 0, 100);
      }
    }
  }
  if (s.gold < -60 && s.soldiers > 0 && rand(s) < 0.2) {
    const desert = Math.min(s.soldiers, ri(s, 1, 3));
    s.soldiers -= desert;
    msgs.push(`${desert} soldados desertaram por falta de soldo.`);
  }

  // timers
  if (s.lawCooldown > 0) s.lawCooldown -= 1;
  if (s.festivalDays > 0) s.festivalDays -= 1;
  if (s.heatwaveDays > 0) s.heatwaveDays -= 1;

  // expedição: marcha para longe da capital numa direção do destino,
  // desenhando o mapa por onde passa — é exploração de verdade
  if (s.expedition) {
    const total = (s.herds.cavalos ?? 0) >= 6 ? 13 : 18;
    const prog = clamp(1 - s.expedition.daysLeft / total, 0, 1);
    let hash = 0;
    for (let i = 0; i < s.expedition.target.length; i++) {
      hash = (Math.imul(hash, 31) + s.expedition.target.charCodeAt(i)) >>> 0;
    }
    const ang = (hash % 628) / 100;
    const dist = 420 + prog * 760;
    revealAround(s, CAPITAL.x + Math.cos(ang) * dist,
      CAPITAL.y + Math.sin(ang) * dist * 0.82, 215);
    for (const name of refreshDiscovery(s)) {
      msgs.push(`🗺️ A expedição avistou ${name}! O lugar entrou no mapa da coroa.`);
    }
    s.expedition.daysLeft -= 1;
    if (s.expedition.daysLeft <= 0) {
      const mult = hasTech(s, "cartografia") ? 2 : 1;
      const loot = { gold: ri(s, 40, 130) * mult, stone: ri(s, 20, 70), iron: ri(s, 5, 25), seeds: ri(s, 0, 20) };
      const lost = rand(s) < (hasTech(s, "cartografia") ? 0.05 : 0.18);
      if (lost) {
        s.soldiers = Math.max(0, s.soldiers - 3);
        msgs.push(`A expedição a ${s.expedition.target} voltou menor, mas voltou.`);
        chronicle(s, `A expedição a ${s.expedition.target} perdeu gente no deserto.`, "crise");
      } else {
        msgs.push(`Expedição a ${s.expedition.target}: +${loot.gold} ouro, +${loot.stone} pedra, +${loot.iron} ferro.`);
        chronicle(s, `A expedição a ${s.expedition.target} retornou carregada de tesouros antigos.`, "reino");
      }
      applyEffects(s, loot);
      s.expedition = null;
    }
  }

  // guerra: a coluna marcha revelando a estrada até o reino inimigo
  if (s.war) {
    const warDef = NEIGHBORS.find((d) => d.id === s.war!.neighborId);
    if (warDef) {
      const prog = clamp(1 - s.war.daysLeft / 16, 0, 1);
      revealAround(s, CAPITAL.x + (warDef.x - CAPITAL.x) * prog,
        CAPITAL.y + (warDef.y - CAPITAL.y) * prog, 200);
      discoverPlace(s, warDef.id, warDef.x, warDef.y, 200);
    }
    s.war.daysLeft -= 1;
    if (s.war.daysLeft <= 0) resolveWar(s, msgs);
  }

  // --- ameaças inimigas marchando para a capital
  if (s.threat) {
    s.threat.daysLeft -= 1;
    if (s.threat.daysLeft === 3) {
      const def = threatById(s.threat.id);
      msgs.push(`Atenção: ${def?.name} a 3 dias da capital (força ${s.threat.strength}). Sua defesa: ${defensePower(s)}.`);
    }
    if (s.threat.daysLeft <= 0) {
      const def = threatById(s.threat.id);
      const power = defensePower(s) * (0.85 + rand(s) * 0.4);
      if (power >= s.threat.strength) {
        const loot = ri(s, 40, 110);
        s.gold += loot;
        s.stats.threatsRepelled += 1;
        applyEffects(s, { hope: 6 });
        msgs.push(`A guarda repeliu ${def?.name} nos portões! Saque recuperado: ${loot} ouro.`);
        chronicle(s, `Repeliram ${def?.name} diante das muralhas; a cidade respirou.`, "guerra");
      } else {
        const stolenFood = Math.min(s.food, ri(s, 70, 170));
        const stolenGold = Math.min(Math.max(0, s.gold), ri(s, 40, 130));
        const dead = ri(s, 2, 9);
        // cercado de verdade segura o rebanho: curral/cerca fechada =
        // lobo volta de barriga vazia (perda cai até ~1/3)
        const fenceCover = clamp(herdCap(s) / 160, 0, 0.68);
        const herdLoss = (s.threat.id === "lobos" ? 0.22 : 0.08) * (1 - fenceCover);
        for (const key of Object.keys(s.herds)) s.herds[key] = (s.herds[key] ?? 0) * (1 - herdLoss);
        s.food -= stolenFood;
        s.gold -= stolenGold;
        s.pop = Math.max(0, s.pop - dead);
        s.soldiers = Math.max(0, s.soldiers - ri(s, 1, 4));
        applyEffects(s, { hope: -9, discontent: 7 });
        msgs.push(`${def?.name} saqueou a capital: −${Math.round(stolenFood)} comida, −${Math.round(stolenGold)} ouro, ${dead} mortos e perdas no rebanho.`);
        chronicle(s, `${def?.name} saqueou bairros e cercados antes de fugir para a noite.`, "guerra");
      }
      s.threat = null;
    }
  } else if ((s.tier ?? 0) >= 1 && s.totalDays > 70 && !s.war && rand(s) < 0.0045 + s.crisis / 9000 + (s.gold > 700 ? 0.004 : 0)) {
    const pool = THREATS.filter((t) =>
      t.id !== "piratas" || s.year >= 2);
    const def = pick(s, pool);
    if (def) {
      const strength = Math.round((10 + (s.tier ?? 0) * 9 + s.year * 5 + s.crisis * 0.22) * (0.8 + rand(s) * 0.55) *
        (s.difficulty === "facil" ? 0.75 : s.difficulty === "dificil" ? 1.3 : 1));
      const days = ri(s, 10, 15) + (buildingCount(s, "torre") > 0 ? 4 : 0) +
        (s.villages.includes("costa") && def.id === "piratas" ? 4 : 0);
      s.threat = { id: def.id, strength, daysLeft: days, daysTotal: days };
      msgs.push(`Batedores avistaram ${def.name} marchando para a capital! Força ${strength}, chegam em ${days} dias.`);
      chronicle(s, `Batedores avistaram ${def.name} a caminho da capital.`, "guerra");
    }
  }

  // relações derivam
  for (const n of s.neighbors) {
    if (n.conquered) continue;
    const drift = (n.trade ? 0.06 : 0) + (n.allied ? 0.04 : 0) + (hasTech(s, "diplomacia") ? 0.05 : 0);
    n.relation = clamp(n.relation + drift - 0.015, -100, 100);
  }

  // estoque físico tem teto: excedente sem armazém/celeiro se perde
  const capStore = storageCap(s);
  s.wood = Math.min(s.wood, capStore);
  s.stone = Math.min(s.stone, capStore);
  s.iron = Math.min(s.iron, capStore);
  if (s.ores) for (const k of ["ferro", "cobre", "ouro"] as const) s.ores[k] = clamp(s.ores[k], 0, capStore);
  ensureOreState(s);
  s.goods.carvao = clamp(s.goods.carvao ?? 0, 0, capStore);
  for (const def of ORE_DEFS) {
    s.oreStock[def.id] = clamp(s.oreStock[def.id] ?? 0, 0, capStore);
  }
  syncOreStock(s); // espelhos legados acompanham o teto
  if (s.bars) for (const k of ["cobre", "aco", "ouro", "bronze", "prata", "platina"] as const) {
    s.bars[k] = clamp(s.bars[k], 0, capStore);
  }
  s.seeds = Math.min(s.seeds, capStore);
  s.food = Math.min(s.food, foodCap(s));

  tickCaravans(s, msgs);
  tickDisaster(s, msgs);
  tickFrontier(s, msgs);
  if (s.festivalOffer) {
    s.festivalOffer.expiresIn -= 1;
    if (s.festivalOffer.expiresIn <= 0) {
      msgs.push(`A ${s.festivalOffer.name} passou sem festa: o povo guardou a vontade para a próxima estação.`);
      s.festivalOffer = null;
    }
  }
  if (s.festivalDays <= 0) s.festival = null;
  recordPrices(s);
  tickPhase2Daily(s, msgs);
  checkTierUp(s, msgs);
  checkObjectives(s, msgs);
  checkEnd(s);

  if (s.day >= SEASON_DAYS) endSeason(s, msgs);
  return msgs;
}

function harvestField(s: GameState, f: FieldState, msgs: string[]) {
  const crop = cropById(f.cropId);
  if (!crop) { f.stage = "vazio"; f.cropId = null; return; }
  // moinho de água escala com o fluxo do rio: cheia mói mais, seca mói menos
  const millMult = (buildingCount(s, "moinho") > 0
    ? 1 + 0.2 * clamp(riverState(s).flow, 0.4, 1.4) : 1)
    * (hasTech(s, "moinhos-agua") ? 1.15 : 1);
  // seca prolongada cobra na colheita, além da umidade já sofrida
  const droughtMult = (s.dryDays ?? 0) >= 14 && (f.moisture ?? 0.55) < 0.3 ? 0.85
    : (s.dryDays ?? 0) >= 9 && (f.moisture ?? 0.55) < 0.25 ? 0.92 : 1;
  const terrainMult = crop.terrain.includes(f.terrain) ? 1.3 : 1;
  const levelMult = 1 + f.level * 0.16;
  const area = fieldArea(f); // campo maior colhe mais — e custou mais semente e braços
  const roadMult = fieldNearRoad(s, f) ? 1.08 : 1; // estrada encostada escoa a colheita
  // qualidade da colheita: solo, saúde, irrigação, espantalho e abelhas
  // decidem se sai comum, prata ★ ou ouro ★★ (rende bem mais)
  const fx = f.x + f.w / 2, fy = f.y + f.h / 2;
  const nearKind = (kind: string, r: number) =>
    s.buildings.some((b) => b.type === kind && b.built >= 1 && Math.hypot(b.x - fx, b.y - fy) < r);
  let qualityScore = f.soil * 0.34 + f.health * 0.34 + (terrainMult > 1 ? 0.12 : 0)
    + (f.irrigated || buildingCount(s, "canais") > 0 ? 0.08 : 0)
    + (nearKind("espantalho", 240) ? 0.07 : 0) + (nearKind("colmeia", 260) ? 0.07 : 0)
    + f.level * 0.04 + rand(s) * 0.1;
  const stars = qualityScore >= 0.92 ? 2 : qualityScore >= 0.74 ? 1 : 0;
  const qualityMult = stars === 2 ? 1.6 : stars === 1 ? 1.25 : 1;
  if (stars === 2) s.stats.goldHarvests = (s.stats.goldHarvests ?? 0) + 1;
  const fatigueMult = 1 - clamp(f.fatigue ?? 0, 0, 1) * 0.35;
  const food = Math.round(crop.yieldFood * area * (0.45 + f.soil * 0.65) * f.health * millMult * terrainMult * levelMult * roadMult * qualityMult * fatigueMult * droughtMult);
  const gold = Math.round(crop.yieldGold * area * (0.5 + f.soil * 0.6) * f.health * terrainMult * levelMult * qualityMult * fatigueMult)
    + (stars === 2 ? Math.round(18 * area) : stars === 1 ? Math.round(7 * area) : 0);
  // sementes de volta: sempre mais do que semeou se colheu (1,15-1,6x,
  // galpão guarda +15%) — plantar nunca é espiral de semente
  const shedSeeds = farmShedCovers(s, fx, fy) ? 1.15 : 1;
  const seedsBack = Math.round(crop.seedCost * area * (1.15 + 0.45 * f.health) * shedSeeds);
  s.food = clamp(s.food + food, 0, foodCap(s));
  s.gold += gold;
  s.seeds += seedsBack;
  const HARVEST_GOODS: Record<string, [string, number]> = {
    vinhedo: ["vinho", 9], olival: ["azeite", 8], cafe: ["cafe", 6], cana: ["acucar", 7],
    ervas: ["remedios", 5], algodao: ["tecido", 5], girassol: ["azeite", 3], legumes: ["mel", 2],
    tamaras: ["perfumes", 1],
  };
  const hg = HARVEST_GOODS[crop.id];
  let goodsNote = "";
  if (hg) {
    const qty = Math.max(1, Math.round(hg[1] * area * f.health * terrainMult * levelMult * qualityMult));
    addGood(s, hg[0], qty);
    goodsNote = `, +${qty} de ${resourceById(hg[0])?.name.toLowerCase() ?? hg[0]} no armazém`;
  }
  s.seasonStats.foodIn += food;
  s.seasonStats.harvests += 1;
  if (!s.seasonCounters) s.seasonCounters = emptySeasonCounters();
  s.seasonCounters.harvestedFood += food;
  s.stats.harvests += 1;
  if (food >= 120) {
    // colheita boa vira memória e humor dos agricultores nomeados
    for (const p of s.people ?? []) {
      if (p.job === "agricultores") {
        p.mood = clamp(p.mood + 6, 0, 100);
        p.memory = `Colheu ${crop.name.toLowerCase()} farto em ${f.name} e comemorou com a família.`;
      }
    }
  }
  if (crop.id === "ervas") applyEffects(s, { hope: 2 });
  f.soil = clamp(f.soil + crop.soilDelta * (hasTech(s, "rodizio") && crop.soilDelta < 0 ? 0.5 : 1), 0.15, 1);
  // fadiga pós-colheita: cultura exigente cansa, legumes/pastagem aliviam
  f.fatigue = clamp((f.fatigue ?? 0)
    + (crop.soilDelta < 0 ? -crop.soilDelta * 0.8 * (hasTech(s, "rodizio") ? 0.6 : 1) : -0.25), 0, 1);
  f.lastCropId = crop.id;
  const starLabel = stars === 2 ? " ★★ qualidade de ouro!" : stars === 1 ? " ★ qualidade prata" : "";
  msgs.push(`Colheita em ${f.name}${starLabel}: +${food} comida${gold ? `, +${gold} ouro` : ""}, +${seedsBack} sementes${goodsNote}.`);
  if (stars === 2) chronicle(s, `Colheita de ouro em ${f.name}: ${crop.name.toLowerCase()} tão bonito que o povo fez fila para ver.`, "colheita");
  if (food >= 180) chronicle(s, `Colheita farta de ${crop.name.toLowerCase()} em ${f.name}: os celeiros cantaram.`, "colheita");
  f.cropId = null; f.stage = "vazio"; f.growth = 0; f.progress = 0; f.health = 1; f.irrigated = false;
  f.pest = clamp((f.pest ?? 0) * 0.4, 0, 0.6); // colheu, a praga perde a mesa
}

// ------------------------------------------------------------ fim da estação
function endSeason(s: GameState, msgs: string[]) {
  ensurePhase2(s);
  const endedSeason = s.season;
  const endedYear = s.year;
  // impostos: acampamento não tem moeda circulando; aldeia paga pouco;
  // vila em diante, imposto de verdade sobre uma economia de verdade.
  const taxRate = [0.55, 1, 1.65][s.tax] ?? 1;
  const taxBase = [0, 0.18, 0.38, 0.48, 0.56, 0.62][s.tier ?? 0] ?? 0.38;
  const taxes = Math.round(s.pop * taxBase * taxRate * (s.discontent > 70 ? 0.6 : 1) *
    (buildingCount(s, "mercado") > 0 ? 1 : 0.45));
  s.gold += taxes;
  s.seasonStats.goldIn += taxes;

  const st = s.seasonStats;
  const report = [
    `Impostos recolhidos: +${taxes} ouro.`,
    `Comida: entraram ${Math.round(st.foodIn)}, saíram ${Math.round(st.foodOut)} (${st.harvests} colheitas).`,
    `Ouro: entraram ${Math.round(st.goldIn)}, saíram ${Math.round(st.goldOut)}.`,
    `Povo: ${st.births} chegadas/nascimentos, ${st.deaths} mortes. População ${s.pop}.`,
    `Cisterna em ${Math.round((s.water / waterCap(s)) * 100)}%. Esperança ${Math.round(s.hope)}, descontentamento ${Math.round(s.discontent)}.`,
  ];
  const summaryStats = { ...st };
  const summaryCounters = { ...(s.seasonCounters ?? emptySeasonCounters()) };
  s.seasonStats = { foodIn: 0, foodOut: 0, goldIn: 0, goldOut: 0, deaths: 0, births: 0, harvests: 0 };
  s.seasonCounters = emptySeasonCounters();

  s.day = 0;
  s.season += 1;
  if (s.season > 3) {
    s.season = 0;
    s.year += 1;
    s.kingAge += 1;
    s.heirAge += 1;
    s.crisis = clamp(s.crisis + 7, 0, 100);
    report.push(`Ano ${s.year}: o Sol Moribundo aperta (crise ${s.crisis}%). ${s.kingName} tem ${s.kingAge} anos; ${s.heirName}, ${s.heirAge}.`);
    chronicle(s, `Começou o ano ${s.year} sob um sol ainda mais cruel.`, "crise");
    if (s.kingAge >= 68 && rand(s) < 0.4) {
      chronicle(s, `${s.kingName} morreu em paz. ${s.heirName} assumiu a coroa com as mãos trêmulas e o reino de pé.`, "reino");
      msgs.push(`${s.kingName} morreu. ${s.heirName} é a nova soberana de ${s.kingdomName}.`);
      s.kingName = s.heirName.replace("Princesa", "Rainha").replace("Príncipe", "Rei");
      s.kingAge = s.heirAge;
      s.heirName = "Príncipe Caio"; s.heirAge = 6;
      applyEffects(s, { hope: -4 });
    }
  }
  s.decreePoints = Math.min(3, s.tier ?? 0); // decretos nascem com a aldeia e crescem com o povoado

  // onda de calor anunciada no verão
  if (s.season === 1 && s.year >= 2 && rand(s) < 0.35 + s.crisis / 220) {
    s.heatwaveDays = ri(s, 6, 12);
    report.push(`⚠ Onda de calor a caminho: ${s.heatwaveDays} dias de sol brutal. A Cisterna vai sofrer.`);
    chronicle(s, "Uma onda de calor desceu sobre o reino como uma tampa de forno.", "crise");
  }
  // festa da estação: o povo pede, a coroa decide celebrar (banner no mapa)
  if ((s.tier ?? 0) >= 1 && !s.festivalOffer && s.festivalDays <= 0) {
    const kind = ["feira", "solsticio", "colheita", "fogueira"][s.season] ?? "feira";
    s.festivalOffer = { kind, name: FESTIVALS[kind]?.name ?? "Festa da estação", expiresIn: 12 };
    report.push(`O povo pede a ${s.festivalOffer.name}: celebre pelo banner no mapa nos próximos dias.`);
  }
  if (s.season === 3) report.push("Inverno: vive-se do que foi guardado. Campos descansam, doenças rondam.");
  if (s.season === 0) report.push("Primavera: hora de plantar. A decisão de hoje só se revela no outono.");

  // movimento de vizinho
  const active = s.neighbors.filter((n) => !n.conquered && (n.id !== ISLAND_NEIGHBOR_ID || islandAccess(s).ok));
  const actor = pick(s, active);
  if (actor && rand(s) < 0.55) {
    const def = NEIGHBORS.find((n) => n.id === actor.id);
    if (actor.relation > 45 && rand(s) < 0.6) {
      const gift = ri(s, 30, 90);
      s.gold += gift;
      report.push(`${def?.name} enviou um presente de ${gift} ouro em nome da amizade.`);
    } else if (actor.relation < -45) {
      report.push(`${def?.name} concentra tropas na fronteira. Fortaleça a guarda.`);
      actor.strength += ri(s, 2, 6);
      if (rand(s) < 0.3 && !s.war && s.soldiers < 14) {
        const stolen = Math.min(s.food, ri(s, 40, 110));
        s.food -= stolen;
        report.push(`Saqueadores de ${def?.name} levaram ${Math.round(stolen)} de comida das aldeias da fronteira!`);
        chronicle(s, `Saqueadores de ${def?.name} queimaram aldeias da fronteira.`, "guerra");
      }
    } else if (actor.trade) {
      const bonus = ri(s, 25, 70);
      s.gold += bonus;
      report.push(`Comércio com ${def?.name}: +${bonus} ouro na estação.`);
    }
  }

  // notícia econômica de um continente: boom ou crise muda preços
  if (rand(s) < 0.6) {
    const def = pick(s, CONTINENTS);
    const st = def ? s.continents[def.id] : undefined;
    if (def && st) {
      if (rand(s) < 0.5) {
        st.stability = clamp(st.stability + ri(s, 5, 12), 12, 96);
        st.wealth = clamp(st.wealth + ri(s, 4, 10), 10, 99);
        report.push(`${def.name} vive um boom: estabilidade e preços de compra em alta por lá.`);
      } else {
        st.stability = clamp(st.stability - ri(s, 5, 13), 12, 96);
        report.push(`Crise em ${def.name}: instabilidade derruba os preços que pagam pelas suas mercadorias.`);
      }
    }
  }
  const bestDemand = CONTINENTS
    .filter((c) => s.continents[c.id]?.route)
    .flatMap((c) => c.demands.map((d) => ({ c, d, price: continentBuyPrice(s, c.id, d.res) })))
    .sort((a, b) => b.price - a.price)[0];
  if (bestDemand) {
    report.push(`Melhor oportunidade além-mar: ${bestDemand.c.name} paga ${bestDemand.price} ouro por unidade de ${resourceById(bestDemand.d.res)?.name.toLowerCase()}.`);
  }
  s.report = report;
  // resumo da estação que terminou, com previsão da próxima frente
  s.seasonSummary = buildSeasonSummary(s, endedSeason, endedYear, summaryStats, summaryCounters);
  msgs.push(`${SEASONS[s.season]} do ano ${s.year}: impostos +${taxes} ouro. Resumo da estação pronto; relatório completo na aba Crônica.`);

  // evento de corte da nova estação (só quando já existe uma corte: vila+)
  if (!s.pendingEvent && !s.gameOver && (s.tier ?? 0) >= 2) {
    const pool = EVENTS.filter((e) =>
      (!e.seasons || e.seasons.includes(s.season)) &&
      (!e.minYear || s.year >= e.minYear));
    const fresh = pool.filter((e) => !s.seenEvents.includes(e.id));
    const ev = pick(s, fresh.length > 0 ? fresh : pool);
    if (ev) s.pendingEvent = { eventId: ev.id };
  }
  checkEnd(s);
}

function checkEnd(s: GameState) {
  if (s.gameOver) return;
  const conqueredOrAllied = s.neighbors.filter((n) => n.conquered || n.allied).length;
  if (s.pop <= 12) {
    s.gameOver = { victory: false, title: "A capital vazia", text: `As ruas de ${s.kingdomName} silenciaram. A Cisterna guarda água para ninguém, e o vento varre a praça onde o povo dançava na chuva.` };
  } else if (s.hope <= 0) {
    s.gameOver = { victory: false, title: "O povo depôs a coroa", text: "A esperança zerou. Uma multidão silenciosa cercou o palácio ao amanhecer e pediu as chaves da Cisterna. A cidade sobreviveu — sem você." };
  } else if (s.discontent >= 100) {
    s.gameOver = { victory: false, title: "Revolta geral", text: "Panelas, pedras e fogo: o descontentamento explodiu. O reino que você governava virou uma fogueira de decretos." };
  } else if (conqueredOrAllied >= Math.max(3, Math.ceil(s.neighbors.length * 5 / 9))) {
    s.gameOver = { victory: true, title: "Unificador do continente", text: `${conqueredOrAllied} vizinhos ajoelhados ou abraçados: ${s.kingdomName} comanda o continente sob o sol moribundo. A crônica chamará você de Unificador.` };
  } else if (s.year > 12) {
    s.gameOver = { victory: true, title: "Sobreviveu à era das crises", text: `Doze anos sob o Sol Moribundo e ${s.kingdomName} continua de pé: celeiros, aldeias, rebanhos, leis, cicatrizes e um povo que ainda acredita. A cidade sobreviveu — e a que custo, a crônica sabe.` };
  } else if (s.gold >= 4000 && s.neighbors.filter((n) => n.trade).length >= Math.max(3, Math.ceil(s.neighbors.length * 5 / 9))) {
    s.gameOver = { victory: true, title: "Potência comercial", text: "Ouro, portos e rotas: o continente inteiro compra de você. O sol pode morrer; o comércio, não." };
  }
  if (s.gameOver) chronicle(s, s.gameOver.title + ".", s.gameOver.victory ? "reino" : "crise");
}

// ------------------------------------------------------------------- guerra
function resolveWar(s: GameState, msgs: string[]) {
  if (!s.war) return;
  const n = s.neighbors.find((x) => x.id === s.war?.neighborId);
  const war = s.war;
  const def = NEIGHBORS.find((x) => x.id === war.neighborId);
  const strategy = s.war.strategy;
  s.war = null;
  if (!n || !def) return;
  let power = defensePower(s) + s.soldiers * 1.4;
  if (strategy === "cerco") power *= 1.15;
  if (strategy === "emboscada") power *= 0.9 + rand(s) * 0.5;
  if (strategy === "ataque") power *= 1.05;
  if (s.season === 3) power *= 0.85;
  const enemy = n.strength * (0.85 + rand(s) * 0.4);
  const losses = Math.round(clamp(s.soldiers * (enemy / (power + enemy)) * 0.55, 1, s.soldiers));
  s.soldiers = Math.max(0, s.soldiers - losses);
  if (power >= enemy) {
    s.stats.warsWon += 1;
    if (strategy === "cerco" || n.strength < 45) {
      n.conquered = true; n.trade = true;
      applyEffects(s, { gold: 220, food: 120, hope: 8 });
      msgs.push(`Vitória! ${def.name} caiu e agora paga tributo a ${s.kingdomName}.`);
      chronicle(s, `Conquistou ${def.name} após ${strategy === "cerco" ? "um cerco paciente" : "batalha campal"}. ${losses} soldados não voltaram.`, "guerra");
    } else {
      n.strength = Math.max(18, n.strength - 22);
      n.relation = clamp(n.relation - 25, -100, 100);
      applyEffects(s, { gold: 150, hope: 6 });
      msgs.push(`Vitória sobre ${def.name}! Saque de 150 ouro; ${losses} soldados perdidos.`);
      chronicle(s, `Venceu ${def.name} em batalha e voltou com saque e cicatrizes.`, "guerra");
    }
  } else {
    n.relation = clamp(n.relation - 30, -100, 100);
    applyEffects(s, { gold: -120, hope: -9, discontent: 7 });
    msgs.push(`Derrota diante de ${def.name}. ${losses} soldados perdidos e indenização paga.`);
    chronicle(s, `A campanha contra ${def.name} terminou em retirada e indenização.`, "guerra");
  }
  checkEnd(s);
}


// ------------------------------------------------------- famílias da casa
// Quem mora em cada casa: nomes, idades, ofícios e humor derivados da casa
// (estáveis entre saves) e do estado do reino — clicar numa casa mostra gente.
const FAMILY_SURNAMES = ["Ferreira", "do Rio", "Carvalho", "Pedra Alta", "Moinho", "da Ponte", "Salgado", "Trigueiro", "do Lago", "Ferraz", "Almeida", "Barqueiro", "da Mata", "Candeia", "Ribeiro", "do Porto"];
const FIRST_NAMES = ["Ana", "Bento", "Clara", "Duarte", "Elisa", "Fabio", "Graca", "Heitor", "Ines", "Joao", "Lia", "Miguel", "Nina", "Otavio", "Pilar", "Rui", "Sara", "Tomas", "Uma", "Vera", "Andre", "Beatriz", "Caio", "Dora"];
const FAMILY_TRADES = ["agricultor(a)", "lenhador(a)", "construtor(a)", "pescador(a)", "vaqueiro(a)", "comerciante", "mineiro(a)", "artesao(ã)", "aguadeiro(a)", "pastor(a)"];
function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export interface FamilyMember { name: string; age: number; trade: string; mood: string }
export function houseFamily(s: GameState, b: BuildingState): { surname: string; members: FamilyMember[]; happiness: number; note: string } {
  let seed = hashSeed(b.slotId);
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const surname = FAMILY_SURNAMES[Math.floor(rnd() * FAMILY_SURNAMES.length)] ?? "Ferreira";
  const count = 3 + Math.floor(rnd() * 3) + ((b.level ?? 1) >= 2 ? 1 : 0);
  const foodDays = s.food / Math.max(1, s.pop * FOOD_PER_POP_DAY);
  const cov = coverageAt(s, b.x, b.y);
  const happiness = Math.round(clamp(
    s.hope * 0.55 + clamp(foodDays, 0, 40) * 0.5 +
    (buildingNearRoad(s, b.x, b.y) ? 8 : 0) +
    (cov.poco ? 6 : -5) + (cov.mercado ? 5 : 0) + (cov.templo ? 5 : 0) +
    ((b.level ?? 1) - 1) * 6 - s.discontent * 0.25, 3, 99));
  const moods = happiness >= 70 ? ["radiante", "orgulhoso(a)", "de bem com a vida"]
    : happiness >= 45 ? ["tranquilo(a)", "esperançoso(a)", "trabalhando firme"]
    : happiness >= 25 ? ["cansado(a)", "preocupado(a)", "de olho no celeiro"]
    : ["exhausto(a)", "com fome", "pensando em partir"];
  const members: FamilyMember[] = [];
  for (let i = 0; i < count; i++) {
    const age = i < 2 ? 24 + Math.floor(rnd() * 26) : 4 + Math.floor(rnd() * 38);
    members.push({
      name: `${FIRST_NAMES[Math.floor(rnd() * FIRST_NAMES.length)] ?? "Ana"} ${surname}`,
      age: age + Math.floor(s.totalDays / 120),
      trade: age < 14 ? "criança da casa" : (FAMILY_TRADES[Math.floor(rnd() * FAMILY_TRADES.length)] ?? "agricultor(a)"),
      mood: moods[Math.floor(rnd() * moods.length)] ?? "tranquilo(a)",
    });
  }
  const note = foodDays < 8 ? "A despensa está magra: esta família sente a fome primeiro."
    : buildingNearRoad(s, b.x, b.y) ? "Mora encostada na estrada: carroças, notícias e comércio passam na porta."
    : happiness >= 70 ? "Casa farta e rua viva: é por famílias assim que o reino cresce."
    : "Uma família comum do reino, segurando a vida com as duas mãos.";
  return { surname, members, happiness, note };
}

// ------------------------------------------------------- caravanas físicas
// Carroças de verdade nas estradas que o jogador desenhou: partem com carga,
// cruzam pontes, podem ser escoltadas — ou assaltadas no caminho.
const CARAVAN_NAMES = ["Caravana do Sal", "Carroças do Moinho", "Tropa do Vinho", "Caravana das Marés", "Carroças do Queijo", "Tropa da Madeira"];
export function longestRoad(s: GameState): Drawing | undefined {
  return (s.drawings ?? []).filter((d) => d.kind === "estrada" && d.length >= 220)
    .sort((a, b) => b.length - a.length)[0];
}
export function dispatchCaravan(s: GameState): string {
  const road = longestRoad(s);
  if (!road) return "Caravana pede uma estrada longa (desenhe uma ligando a capital a longe): sem estrada, sem carroça.";
  if (buildingCount(s, "mercado") === 0) return "Sem mercado não há o que carregar: construa um mercado primeiro.";
  if ((s.caravans ?? []).length >= 3) return "As estradas já têm 3 caravanas rodando. Espere uma voltar.";
  const foodCost = 24;
  if (s.food < foodCost) return `A caravana leva ${foodCost} de comida para a viagem.`;
  s.food -= foodCost;
  const cargo = Math.round(30 + road.length / 14 + bridgeCount(s) * 8 +
    Math.min(40, goodsTotal(s) * 0.2) + s.jobs.comerciantes * 2);
  if (!Array.isArray(s.caravans)) s.caravans = [];
  s.caravans.push({
    id: `caravana-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    drawingId: road.id, progress: 0, cargo, escort: false, robbed: false,
    name: CARAVAN_NAMES[Math.floor(rand(s) * CARAVAN_NAMES.length)] ?? "Caravana do reino",
  });
  return `Caravana partiu pela sua estrada com carga de ~${cargo} ouro. Escolte pelo banner para não ser assaltada.`;
}
export function escortCaravan(s: GameState, id: string): string {
  const c = (s.caravans ?? []).find((x) => x.id === id);
  if (!c) return "Essa caravana já chegou.";
  if (c.escort) return "A escolta já cavalga ao lado das carroças.";
  if (s.soldiers < 4) return "Escolta pede ao menos 4 soldados na guarda (quartel recruta).";
  const cost = 18;
  if (s.gold < cost) return `Pagar a escolta custa ${cost} ouro.`;
  s.gold -= cost;
  c.escort = true;
  return `Escolta a cavalo acompanhando a ${c.name} (−${cost} ouro). Assaltante pensa duas vezes.`;
}
function tickCaravans(s: GameState, msgs: string[]) {
  if (!Array.isArray(s.caravans)) s.caravans = [];
  // caravanas nascem sozinhas quando há mercado, estrada e excedente
  if (buildingCount(s, "mercado") > 0 && longestRoad(s) && s.caravans.length < 2 &&
      s.totalDays > 40 && rand(s) < 0.006 + Math.min(0.01, goodsTotal(s) / 9000)) {
    dispatchCaravan(s);
    const c = s.caravans[s.caravans.length - 1];
    if (c) msgs.push(`${c.name} partiu pelas suas estradas (carga ~${c.cargo} ouro). Escolte pelo banner no mapa.`);
  }
  const done: Caravan[] = [];
  for (const c of s.caravans) {
    const road = (s.drawings ?? []).find((d) => d.id === c.drawingId);
    if (!road) { done.push(c); continue; }
    const roadWeather = s.weather === "nevasca" ? 0.42 : s.weather === "geada" ? 0.72 : 1;
    c.progress += roadWeather / Math.max(6, road.length / 95); // estrada longa, viagem longa; neve fecha o caminho
    // a caravana confirma o caminho: corredor da estrada entra no mapa
    {
      const target = clamp(c.progress, 0, 1) * road.length;
      let acc = 0;
      for (let i = 0; i + 1 < road.points.length; i++) {
        const a = road.points[i]!, b = road.points[i + 1]!;
        const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (acc + seg >= target) {
          const f = seg > 0 ? (target - acc) / seg : 0;
          revealAround(s, a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, 185);
          break;
        }
        acc += seg;
      }
      for (const name of refreshDiscovery(s)) {
        msgs.push(`🗺️ A ${c.name} avistou ${name} da estrada! Entrou no mapa da coroa.`);
      }
    }
    // assalto no caminho: escolta, torre e pontes vigiadas reduzem o risco
    if (!c.robbed && c.progress > 0.15 && c.progress < 0.9) {
      let risk = 0.016 + (s.threat ? 0.012 : 0) + s.crisis / 9000;
      if (c.escort) risk *= 0.22;
      if (buildingCount(s, "torre") > 0) risk *= 0.7;
      if (hasLaw(s, "guardas")) risk *= 0.75;
      if (rand(s) < risk) {
        c.robbed = true;
        const lost = Math.round(c.cargo * (c.escort ? 0.25 : 0.55));
        c.cargo -= lost;
        s.stats.caravansRobbed = (s.stats.caravansRobbed ?? 0) + 1;
        msgs.push(c.escort
          ? `Assaltantes tentaram a ${c.name}: a escolta repeliu, mas ${lost} ouro se perderam na confusão.`
          : `A ${c.name} foi assaltada na estrada: −${lost} ouro de carga. Da próxima, escolte.`);
        chronicle(s, `Assaltaram a ${c.name} nas estradas do reino.`, "guerra");
      }
    }
    if (c.progress >= 1) done.push(c);
  }
  for (const c of done) {
    s.caravans = s.caravans.filter((x) => x.id !== c.id);
    if (c.cargo > 0) {
      s.gold += c.cargo;
      s.seasonStats.goldIn += c.cargo;
      s.stats.caravansDone = (s.stats.caravansDone ?? 0) + 1;
      msgs.push(`${c.name} chegou: +${c.cargo} ouro de comércio pelas suas estradas${c.robbed ? " (mesmo assaltada)" : ""}.`);
    }
  }
}

// ------------------------------------------------------- desastres locais
// Fogo entre casas coladas, doença na superlotação, rio fora da margem.
// Planejamento defende: poço, hospital, distância e margem respeitada.
function tickDisaster(s: GameState, msgs: string[]) {
  if (typeof s.disasterCooldown !== "number") s.disasterCooldown = 30;
  if (s.disasterCooldown > 0) s.disasterCooldown -= 1;
  if (!s.disaster) {
    if (s.disasterCooldown > 0 || s.totalDays < 35 || (s.tier ?? 0) < 1) return;
    const houses = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
    const dense = houses.find((b) => houses.some((o) => o !== b && Math.hypot(o.x - b.x, o.y - b.y) < 74));
    const crowded = s.pop > housingCap(s) * 0.92;
    const riverside = [...s.buildings.filter((b) => b.built >= 1),
      ...s.fields.map((f) => ({ x: f.x + f.w / 2, y: f.y + f.h / 2, slotId: f.id }))];
    const wet = riverside.find((b) => distToRiver(b.x, b.y) < 58);
    const roll = rand(s);
    if (dense && (s.weather === "calor" || s.weather === "vento" || s.season === 1) && roll < 0.004) {
      s.disaster = { kind: "incendio", x: dense.x, y: dense.y, daysLeft: 4, severity: 1, buildingId: dense.slotId };
      msgs.push("🔥 INCÊNDIO numa casa! Casas coladas espalham o fogo — responda pelo banner no mapa.");
      chronicle(s, "Um incêndio começou entre as casas do bairro.", "crise");
    } else if (crowded && buildingCount(s, "hospital") === 0 && roll < 0.0035) {
      s.disaster = { kind: "doenca", x: CAPITAL.x, y: CAPITAL.y, daysLeft: 6, severity: 1 };
      msgs.push("🤒 Surto de doença nos bairros superlotados! Hospital e remédios seguram — responda pelo banner.");
      chronicle(s, "Um surto de doença se espalhou pelos bairros apertados.", "crise");
    } else if (wet && s.weather === "chuva" && roll < 0.005) {
      s.disaster = { kind: "enchente", x: wet.x, y: wet.y, daysLeft: 4, severity: 1 };
      msgs.push("🌊 O rio saiu da margem e invadiu a beira! Sacos de areia contêm — responda pelo banner.");
      chronicle(s, "O rio transbordou e invadiu casas e campos da margem.", "crise");
    }
    return;
  }
  const d = s.disaster;
  d.daysLeft -= 1;
  // dano diário enquanto ninguém resolve
  if (d.kind === "incendio") {
    const houses = s.buildings.filter((b) => b.type === "casa" && b.built >= 1);
    const nearWell = s.buildings.some((b) => b.type === "poco" && Math.hypot(b.x - d.x, b.y - d.y) < 190);
    if (!nearWell && rand(s) < 0.4) {
      const next = houses.find((b) => Math.hypot(b.x - d.x, b.y - d.y) < 86 && b.slotId !== d.buildingId);
      if (next) {
        d.x = next.x; d.y = next.y; d.buildingId = next.slotId; d.severity = Math.min(3, d.severity + 1);
        msgs.push("O fogo pulou para a casa vizinha! Sem poço perto, o bairro inteiro corre risco.");
      }
    }
    s.wood = Math.max(0, s.wood - 4 * d.severity);
    applyEffects(s, { hope: -1.2 * d.severity });
  } else if (d.kind === "doenca") {
    const treated = buildingCount(s, "hospital") > 0 || (s.goods.remedios ?? 0) > 6;
    const deaths = Math.round(s.pop * 0.004 * d.severity * (treated ? 0.4 : 1));
    if (deaths > 0) { s.pop = Math.max(0, s.pop - deaths); msgs.push(`A doença levou ${aldeoes(deaths)} hoje.`); }
    if (!treated && rand(s) < 0.35) d.severity = Math.min(3, d.severity + 1);
  } else {
    const fields = s.fields.filter((f) => distToRiver(f.x + f.w / 2, f.y + f.h / 2) < 90 && f.stage === "crescendo");
    for (const f of fields) f.health = clamp(f.health - 0.05 * d.severity, 0.2, 1);
    s.food = Math.max(0, s.food - 6 * d.severity);
    if (fields.length) msgs.push("A enchente está afogando os campos da margem.");
  }
  if (d.daysLeft <= 0) {
    // acabou sozinho, mas cobrou o preço
    if (d.kind === "incendio" && d.buildingId) {
      const burnt = s.buildings.find((b) => b.slotId === d.buildingId);
      if (burnt) {
        s.buildings = s.buildings.filter((b) => b.slotId !== d.buildingId);
        msgs.push(`O incêndio apagou sozinho — mas levou uma casa nível ${burnt.level ?? 1} junto.`);
        chronicle(s, "O incêndio consumiu uma casa antes de apagar.", "crise");
      }
    } else {
      msgs.push(`${DISASTER_LABELS[d.kind].name} passou, deixando marcas e lições.`);
    }
    applyEffects(s, { hope: -4 });
    s.disaster = null;
    s.disasterCooldown = 55;
  }
}
export function respondDisaster(s: GameState): string {
  const d = s.disaster;
  if (!d) return "Nenhum desastre em andamento, graças aos deuses.";
  if (d.kind === "incendio") {
    const nearWell = s.buildings.some((b) => b.type === "poco" && b.built >= 1 && !wellFrozen(s, b) && Math.hypot(b.x - d.x, b.y - d.y) < 210);
    const waterCost = nearWell ? 4 : 14;
    const totalWater = s.water + (s.rainReserve ?? 0);
    if (totalWater < waterCost) return `Apagar o fogo pede ${waterCost} de água (Cisterna + chuva guardada somam ${Math.floor(totalWater)}).`;
    const fromReserve = Math.min(s.rainReserve ?? 0, waterCost * 0.5);
    s.rainReserve = Math.max(0, (s.rainReserve ?? 0) - fromReserve);
    s.water = Math.max(0, s.water - (waterCost - fromReserve));
    s.disaster = null;
    s.disasterCooldown = 60;
    s.stats.disastersSurvived = (s.stats.disastersSurvived ?? 0) + 1;
    applyEffects(s, { hope: 5 });
    chronicle(s, nearWell
      ? "Baldes do poço vizinho apagaram o incêndio antes que o bairro virasse cinza."
      : "Uma corrente de baldes da Cisterna venceu o incêndio.", "reino");
    return nearWell
      ? "🔥 Fogo apagado com água do poço vizinho! Planejamento salva bairro."
      : `🔥 Fogo apagado a baldes (−${waterCost} água). Um poço perto das casas evitaria o susto.`;
  }
  if (d.kind === "doenca") {
    const meds = s.goods.remedios ?? 0;
    if (buildingCount(s, "hospital") === 0 && meds < 5) {
      return "Sem hospital e sem remédios (5 no armazém) não há como tratar o surto: construa ou compre.";
    }
    if (meds >= 5) s.goods.remedios = meds - 5;
    s.disaster = null;
    s.disasterCooldown = 60;
    s.stats.disastersSurvived = (s.stats.disastersSurvived ?? 0) + 1;
    applyEffects(s, { hope: 5 });
    chronicle(s, "Curandeiras e remédios contiveram o surto de doença.", "reino");
    return "🤒 Surto contido com tratamento e quarentena dos bairros. O povo respira.";
  }
  const woodCost = 22, stoneCost = 18;
  if (s.wood < woodCost || s.stone < stoneCost) {
    return `Sacos de areia e estacas pedem ${woodCost} madeira e ${stoneCost} pedra.`;
  }
  s.wood -= woodCost; s.stone -= stoneCost;
  s.disaster = null;
  s.disasterCooldown = 60;
  s.stats.disastersSurvived = (s.stats.disastersSurvived ?? 0) + 1;
  applyEffects(s, { hope: 5 });
  chronicle(s, "Sacos de areia e estacas seguraram o rio fora das casas.", "reino");
  return `🌊 Enchente contida com sacos de areia (−${woodCost} madeira, −${stoneCost} pedra). Margem respeitada é margem segura.`;
}

// ------------------------------------------------------- festivais da estação
export function celebrateFestival(s: GameState): string {
  const offer = s.festivalOffer;
  if (!offer) return "Nenhuma festa pedida nesta estação.";
  const foodCost = Math.round(18 + s.pop * 0.16);
  const goldCost = Math.round(12 + (s.tier ?? 0) * 10);
  if (s.food < foodCost) return `A ${offer.name} pede ${foodCost} de comida para as mesas da praça.`;
  if (s.gold < goldCost) return `A ${offer.name} pede ${goldCost} de ouro (músicos, velas e bandeirinhas).`;
  s.food -= foodCost;
  s.gold -= goldCost;
  s.festivalOffer = null;
  s.festival = { kind: offer.kind, name: offer.name };
  s.festivalDays = 6;
  s.stats.festivalsHeld = (s.stats.festivalsHeld ?? 0) + 1;
  applyEffects(s, { hope: 9, discontent: -6 });
  addFriendship(s, 3.5);
  if (offer.kind === "colheita") addGood(s, "vinho", 4);
  if (offer.kind === "feira") s.seeds += 12;
  for (const p of s.people ?? []) {
    p.mood = clamp(p.mood + 7, 0, 100);
    if (p.ageYears >= 6) p.memory = `Dançou na ${offer.name} com a família inteira.`;
  }
  chronicle(s, `Celebrou a ${offer.name}: praça cheia, mesas postas e o reino inteiro dançando.`, "corte");
  return `🎉 ${offer.name} acontecendo na praça por 6 dias (−${foodCost} comida, −${goldCost} ouro). Esperança dispara!`;
}

// ------------------------------------------------------- fronteiras e disputa
export const territoryRadius = (s: GameState) => 190 + (s.tier ?? 0) * 95 + s.villages.length * 40;

// A Ilha Longínqua é a última região e o último reino: longe da terra
// firme, no meio do mar. Só desembarca quem já dominou o continente —
// Capital, porto, navegação e todas as outras aldeias fundadas.
export interface IslandReq { label: string; done: boolean }
export function islandAccess(s: GameState): { ok: boolean; reqs: IslandReq[] } {
  const mainlandVillages = activeRegions().filter((r) => !r.island && s.villages.includes(r.id)).length;
  const mainlandTotal = activeRegions().filter((r) => !r.island).length;
  const reqs: IslandReq[] = [
    { label: "Virar Capital (ampliar a Casa Central)", done: (s.tier ?? 0) >= 4 },
    { label: "Ter um porto funcionando", done: buildingCount(s, "porto") >= 1 },
    { label: "Dominar Navegação de cabotagem (aba Ciência)", done: hasTech(s, "navegacao") },
    { label: `Fundar todas as outras aldeias das regiões (${mainlandVillages}/${mainlandTotal})`, done: mainlandVillages >= mainlandTotal },
  ];
  return { ok: reqs.every((r) => r.done), reqs };
}
export const islandLockedText = (s: GameState): string =>
  `A Ilha Longínqua é a última região: longe da terra firme, só se chega de navio e por último. Falta: ${islandAccess(s).reqs.filter((r) => !r.done).map((r) => r.label.toLowerCase()).join("; ")}.`;
export function claimRegion(s: GameState, regionId: string): string {
  const def = regionById(regionId);
  if (!def) return "Região inválida.";
  if (s.villages.includes(regionId)) return `${def.villageName} já é do reino.`;
  if (!s.regionClaims) s.regionClaims = {};
  if (s.regionClaims[regionId] === "coroa") return `A fronteira de ${def.name} já está marcada com as cores da coroa.`;
  if (def.island && !islandAccess(s).ok) return islandLockedText(s);
  if ((s.tier ?? 0) < 2) return "Marcar fronteira é coisa de Vila: cresça o povoado primeiro.";
  const goldCost = 60;
  if (s.gold < goldCost) return `Marcar a fronteira de ${def.name} (marcos, guardas e escribas) pede ${goldCost} ouro.`;
  const claimant = s.regionClaims[regionId];
  const rival = claimant ? s.neighbors.find((n) => n.id === claimant) : undefined;
  const rivalDef = claimant ? NEIGHBORS.find((n) => n.id === claimant) : undefined;
  s.gold -= goldCost;
  // disputa: soldados, relação e prestígio pesam contra a força do rival
  const power = 30 + s.soldiers * 1.6 + (s.tier ?? 0) * 9 + (rival ? rival.relation * 0.25 : 18);
  const opposition = rival ? rival.strength * 0.75 : 34;
  if (rand(s) * (power + opposition) < power) {
    s.regionClaims[regionId] = "coroa";
    discoverPlace(s, def.id, def.x, def.y, 260);
    s.stats.regionsClaimed = (s.stats.regionsClaimed ?? 0) + 1;
    if (rival) rival.relation = clamp(rival.relation - 12, -100, 100);
    applyEffects(s, { hope: 4 });
    chronicle(s, `Marcos com as cores de ${s.kingdomName} foram fincados em ${def.name}${rivalDef ? `, sob os protestos de ${rivalDef.name}` : ""}.`, "reino");
    return rivalDef
      ? `⚑ ${def.name} arrancada da disputa com ${rivalDef.name}! Fronteira marcada (−${goldCost} ouro); fundar a aldeia lá sai mais barato.`
      : `⚑ Fronteira de ${def.name} marcada com as cores da coroa (−${goldCost} ouro). Fundar a aldeia lá sai mais barato.`;
  }
  if (rival) rival.relation = clamp(rival.relation - 8, -100, 100);
  return rivalDef
    ? `${rivalDef.name} fincou os marcos primeiro em ${def.name} e expulsou seus guardas. Junte mais soldados e tente de novo.`
    : `Os marcos em ${def.name} foram derrubados na noite. Tente de novo com mais guarda.`;
}
function tickFrontier(s: GameState, msgs: string[]) {
  if (!s.regionClaims || typeof s.regionClaims !== "object") s.regionClaims = {};
  // região reivindicada rende um fio de produção e amplia o território pintado
  for (const regionId of Object.keys(s.regionClaims)) {
    if (s.regionClaims[regionId] !== "coroa" || s.villages.includes(regionId)) continue;
    const def = regionById(regionId);
    if (def) addGood(s, def.good, 0.07);
  }
  // vizinhos também disputam as terras livres
  if ((s.tier ?? 0) >= 2 && rand(s) < 0.003) {
    const free = activeRegions().filter((r) => !r.island && !s.villages.includes(r.id) && !s.regionClaims[r.id]);
    const region = pick(s, free);
    const rival = pick(s, s.neighbors.filter((n) => n.id !== ISLAND_NEIGHBOR_ID && !n.conquered && n.relation < 35));
    if (region && rival) {
      s.regionClaims[region.id] = rival.id;
      const rivalDef = NEIGHBORS.find((n) => n.id === rival.id);
      msgs.push(`⚑ ${rivalDef?.name} fincou marcos em ${region.name}! Toque na região para disputar a fronteira.`);
      chronicle(s, `${rivalDef?.name} reivindicou ${region.name} nas terras livres.`, "guerra");
    }
  }
}

// ------------------------------------------------------------- ações do jogador
export function plantCrop(s: GameState, fieldId: string, cropId: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  const crop = cropById(cropId);
  if (!f || !crop) return "Campo ou cultura inválidos.";
  if (f.stage !== "vazio" && f.stage !== "pousio") return `${f.name} já está ocupado.`;
  if (!crop.plantSeasons.includes(s.season) && buildingCount(s, "estufa") === 0)
    return `${crop.name} não vinga plantado no ${(SEASONS[s.season] ?? "").toLowerCase()}. Espere a estação certa.`;
  const seedCost = Math.max(2, Math.round(crop.seedCost * fieldArea(f)));
  if (s.seeds < seedCost) return `Sementes insuficientes: semear ${fieldArea(f).toFixed(1)} hectares de ${crop.name.toLowerCase()} pede ${seedCost}, você tem ${Math.floor(s.seeds)}.`;
  if (s.jobs.agricultores < 2) return "Poucos agricultores para semear. Ajuste os ofícios na aba Reino.";
  s.seeds -= seedCost;
  if (typeof f.fatigue !== "number") f.fatigue = 0;
  if (typeof f.pest !== "number") f.pest = 0;
  // rotação descansa, monocultura cansa: legumes/pastagem são exceção
  // (devolvem força ao solo em vez de cobrar)
  const restCrop = cropId === "legumes" || cropId === "pastagem";
  let rotationNote = "";
  if (f.lastCropId === cropId && !restCrop) {
    f.fatigue = clamp(f.fatigue + 0.18, 0, 1);
    f.pest = clamp(f.pest + 0.08, 0, 0.6);
    rotationNote = ` Monocultura: ${crop.name.toLowerCase()} de novo no mesmo chão cansa o solo (fadiga ${Math.round(f.fatigue * 100)}%) e chama praga — alterne com legumes/pastagem ou deixe em pousio.`;
  } else if (f.lastCropId && f.lastCropId !== cropId) {
    f.fatigue = clamp(f.fatigue - 0.08, 0, 1);
    rotationNote = " Rotação de cultura: o solo agradece a troca.";
  }
  f.cropId = cropId; f.stage = "plantando"; f.progress = 0; f.growth = 0; f.health = 1;
  s.stats.planted += 1;
  if (!s.stats.cropsPlanted.includes(cropId)) s.stats.cropsPlanted.push(cropId);
  return `Ordem dada: agricultores a caminho de ${f.name} para preparar a terra e semear ${crop.name.toLowerCase()} (−${seedCost} sementes).${rotationNote}`;
}

export function setFieldRest(s: GameState, fieldId: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  if (!f) return "Campo inválido.";
  if (f.stage === "crescendo" || f.stage === "plantando") return "Há cultura no chão; colha ou espere.";
  f.cropId = null; f.stage = "pousio"; f.progress = 0; f.growth = 0;
  return `${f.name} em pousio: a terra descansa e recupera força.`;
}

export function toggleIrrigation(s: GameState, fieldId: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  if (!f) return "Campo inválido.";
  f.irrigated = !f.irrigated;
  return f.irrigated
    ? `${f.name} irrigado com água da Cisterna: cresce forte, bebe todo dia.`
    : `Irrigação de ${f.name} desligada. A Cisterna agradece.`;
}

// Fase legível do campo para UI/render: stage continua sendo a verdade
// (vazio/plantando/crescendo/pronto/colhendo/pousio, com growth/progress
// 0..1 que o render já usa); isto só nomeia o subestágio do crescimento.
export interface FieldPhase { id: string; label: string; pct: number }
export function fieldPhase(f: FieldState): FieldPhase {
  switch (f.stage) {
    case "plantando":
      return { id: "semeando", label: "preparando a terra e semeando", pct: clamp(f.progress, 0, 1) };
    case "crescendo":
      return f.growth < 0.33
        ? { id: "brotando", label: "brotando", pct: clamp(f.growth, 0, 1) }
        : f.growth < 0.75
          ? { id: "crescendo", label: "crescendo", pct: clamp(f.growth, 0, 1) }
          : { id: "maturando", label: "maturando", pct: clamp(f.growth, 0, 1) };
    case "pronto": return { id: "pronto", label: "pronto para colher", pct: 1 };
    case "colhendo": return { id: "colhendo", label: "colhendo", pct: clamp(f.progress, 0, 1) };
    case "pousio": return { id: "pousio", label: "em pousio, recuperando o solo", pct: clamp(f.progress, 0, 1) };
    default: return { id: "vazio", label: "terra esperando ordens", pct: 0 };
  }
}
export const fatigueLabel = (fatigue: number): string =>
  fatigue >= 0.65 ? "solo exausto" : fatigue >= 0.45 ? "solo cansado"
    : fatigue >= 0.25 ? "solo pedindo rotação" : "solo descansado";
export const pestLabel = (pest: number): string =>
  pest >= 0.35 ? "praga forte" : pest >= 0.2 ? "praga chegando" : "sem praga";
// Previsão de colheita pura (não muta nada): a UI mostra antes de plantar
// e durante o crescimento usando exatamente os multiplicadores da
// colheita real (solo, saúde, terreno, nível, estrada, moinho, fadiga,
// qualidade esperada sem o sorteio). cropId omitido = cultura no chão.
export interface HarvestForecast {
  cropId: string; food: number; gold: number;
  seedsBack: number; seedCost: number; netSeeds: number;
  daysToHarvest: number | null; // null = sem agricultores para estimar
  phase: FieldPhase; fatigue: number; pest: number; warnings: string[];
}
export function harvestForecast(
  s: GameState, f: FieldState, cropId?: string,
): HarvestForecast | null {
  const crop = cropById(cropId ?? f.cropId);
  if (!crop) return null;
  const area = fieldArea(f);
  const fx = f.x + f.w / 2, fy = f.y + f.h / 2;
  const growing = f.cropId === crop.id && f.stage !== "vazio" && f.stage !== "pousio";
  const health = growing ? f.health : 0.92;
  const fatigue = clamp(f.fatigue ?? 0, 0, 1);
  const pest = clamp(f.pest ?? 0, 0, 0.6);
  const millMult = (buildingCount(s, "moinho") > 0
    ? 1 + 0.2 * clamp(riverState(s).flow, 0.4, 1.4) : 1)
    * (hasTech(s, "moinhos-agua") ? 1.15 : 1);
  const terrainMult = crop.terrain.includes(f.terrain) ? 1.3 : 1;
  const levelMult = 1 + f.level * 0.16;
  const roadMult = fieldNearRoad(s, f) ? 1.08 : 1;
  const nearKind = (kind: string, r: number) =>
    s.buildings.some((b) => b.type === kind && b.built >= 1 && Math.hypot(b.x - fx, b.y - fy) < r);
  const qualityScore = f.soil * 0.34 + health * 0.34 + (terrainMult > 1 ? 0.12 : 0)
    + (f.irrigated || buildingCount(s, "canais") > 0 ? 0.08 : 0)
    + (nearKind("espantalho", 240) ? 0.07 : 0) + (nearKind("colmeia", 260) ? 0.07 : 0)
    + f.level * 0.04 + 0.05; // sorteio da colheita entra pela média
  const stars = qualityScore >= 0.92 ? 2 : qualityScore >= 0.74 ? 1 : 0;
  const qualityMult = stars === 2 ? 1.6 : stars === 1 ? 1.25 : 1;
  const fatigueMult = 1 - fatigue * 0.35;
  const food = Math.round(crop.yieldFood * area * (0.45 + f.soil * 0.65) * health
    * millMult * terrainMult * levelMult * roadMult * qualityMult * fatigueMult);
  const gold = Math.round(crop.yieldGold * area * (0.5 + f.soil * 0.6) * health
    * terrainMult * levelMult * qualityMult * fatigueMult)
    + (stars === 2 ? Math.round(18 * area) : stars === 1 ? Math.round(7 * area) : 0);
  const seedCost = Math.max(2, Math.round(crop.seedCost * area));
  const seedsBack = Math.round(crop.seedCost * area * (1.15 + 0.45 * health)
    * (farmShedCovers(s, fx, fy) ? 1.15 : 1));
  // prazo estimado com a equipe e o clima de hoje (estimativa honesta)
  const farmers = s.jobs.agricultores;
  const plantSpeed = toolSpeedMult(s, "foice", farmers) * (hasTech(s, "arados") ? 1.4 : 1)
    * (hasLaw(s, "jornada") ? 1.2 : 1)
    * (1 + Math.min(0.35, Math.floor(s.herds.vacas ?? 0) * 0.02));
  const shedMult = farmShedCovers(s, fx, fy) ? 1.25 : 1;
  let daysToHarvest: number | null = null;
  if (farmers > 0) {
    const plantRate = Math.min(0.22, (farmers * plantSpeed * shedMult) / Math.max(1, area * 6));
    const harvestRate = Math.min(0.34, (farmers * plantSpeed * 1.18 * shedMult) / Math.max(1, area * 5));
    const seasonGrowth = [1.08, 1, 0.92, buildingCount(s, "estufa") > 0 ? 0.75 : 0.32][s.season] ?? 1;
    const watered = f.irrigated || buildingCount(s, "canais") > 0;
    let rate = seasonGrowth * (0.55 + f.soil * 0.6) * (1 + f.level * 0.12) * (1 - fatigue * 0.25);
    if (terrainMult > 1) rate *= 1.18;
    if (watered) rate *= 1.14;
    rate *= clamp(0.68 + (f.moisture ?? 0.55) * 0.55, 0.68, 1.2);
    if (farmShedCovers(s, fx, fy)) rate *= 1.08;
    const growDays = Math.ceil((1 - (growing ? f.growth : 0)) * crop.growDays / Math.max(0.05, rate));
    const plantDays = f.stage === "plantando"
      ? Math.ceil((1 - f.progress) / Math.max(0.01, plantRate))
      : growing ? 0 : Math.ceil(1 / Math.max(0.01, plantRate));
    const harvestDays = f.stage === "colhendo"
      ? Math.ceil((1 - f.progress) / Math.max(0.01, harvestRate))
      : Math.ceil(1 / Math.max(0.01, harvestRate));
    daysToHarvest = f.stage === "pronto" ? harvestDays : plantDays + growDays + harvestDays;
  }
  const warnings: string[] = [];
  if (fatigue >= 0.45) warnings.push(`${fatigueLabel(fatigue)} (fadiga ${Math.round(fatigue * 100)}%): rendimento cai ${Math.round(fatigue * 35)}%. Pousio, legumes, pastagem ou estrume aliviam.`);
  if (pest >= 0.2) warnings.push(`${pestLabel(pest)} (${Math.round(pest * 100)}%): espantalho/colmeia por perto e rotação depois da colheita.`);
  if (f.soil < 0.45) warnings.push("Solo fraco: adube com estrume ou melhore a terra para colher mais.");
  if (growing && (f.moisture ?? 0.55) < 0.2 && !f.irrigated) warnings.push("Solo seco: irrigue ou espere chuva — crescimento travado.");
  if ((s.dryDays ?? 0) >= 9) warnings.push(`Seca de ${s.dryDays} dias sem chuva: crescimento e colheita reduzidos. Chuva guardada, canais e irrigação seguram o campo; a previsão do tempo mostra a próxima frente.`);
  if (riverState(s).flood && (f.terrain === "delta" || distToRiver(fx, fy) < 110)) {
    warnings.push("Cheia do rio: campo baixo inundado sofre um pouco, mas o lodo deixa o solo fértil para a próxima semeadura.");
  }
  if (!growing && f.lastCropId === crop.id && crop.id !== "legumes" && crop.id !== "pastagem") {
    warnings.push(`Monocultura: ${crop.name.toLowerCase()} de novo cansa o solo e chama praga. Alterne a cultura.`);
  }
  if (!crop.plantSeasons.includes(s.season) && buildingCount(s, "estufa") === 0 && !growing) {
    warnings.push(`${crop.name} não vinga plantado nesta estação.`);
  }
  if (!growing && s.seeds < seedCost) warnings.push(`Sementes insuficientes: pede ${seedCost}, você tem ${Math.floor(s.seeds)}.`);
  return {
    cropId: crop.id, food, gold, seedsBack, seedCost,
    netSeeds: seedsBack - seedCost, daysToHarvest,
    phase: fieldPhase(f), fatigue, pest, warnings,
  };
}

// ------------------------------------------------------- melhorar terrenos
export const FIELD_LEVELS = ["Terra bruta", "Terra preparada", "Terra adubada e drenada", "Terraço real"];

// ------------------------------------------------------- construção livre
// O jogador desenha estradas, cercas e campos direto no mapa (mouse ou dedo).
export const DRAW_COSTS = {
  estrada: { woodPer: 1 / 13, goldPer: 1 / 30, stonePer: 0 },
  cerca: { woodPer: 1 / 9, goldPer: 0, stonePer: 0 },
  praca: { woodPer: 0, goldPer: 1 / 2600, stonePer: 1 / 420 },
};
export function drawingCost(kind: Drawing["kind"], length: number): { wood: number; gold: number; stone: number } {
  const c = DRAW_COSTS[kind];
  return {
    wood: kind === "praca" ? 0 : Math.max(1, Math.ceil(length * c.woodPer)),
    gold: Math.ceil(length * c.goldPer),
    stone: Math.ceil(length * c.stonePer),
  };
}
// Custo de um traço já sabendo onde ele cruza a água: o trecho sobre o rio
// (ou o lago) vira mini ponte de madeira — tábuas, corrimão e pilares de
// pedra nas margens. Por isso ponte pede madeira E pedra extras.
export function drawingCostForPoints(kind: Drawing["kind"], points: [number, number][]): {
  wood: number; gold: number; stone: number; bridges: number; waterLength: number; length: number;
} {
  const info = pathRuns(points);
  const base = drawingCost(kind, info.length);
  if (kind !== "estrada" || info.crossings === 0) {
    return { ...base, bridges: 0, waterLength: info.waterLength, length: info.length };
  }
  const bridgeWood = Math.ceil(info.waterLength / 2.6) + info.crossings * 10;
  const bridgeStone = Math.ceil(info.waterLength / 4.2) + info.crossings * 7;
  return {
    wood: base.wood + bridgeWood,
    gold: base.gold + info.crossings * 4,
    stone: base.stone + bridgeStone,
    bridges: info.crossings,
    waterLength: info.waterLength,
    length: info.length,
  };
}
export const bridgeCount = (s: GameState) =>
  (s.drawings ?? []).filter((d) => d.kind === "estrada")
    .reduce((a, d) => a + (d.bridges ?? pathRuns(d.points).crossings), 0);
// Campo encostado numa estrada escoa a colheita mais fácil (+8%).
export function fieldNearRoad(s: GameState, f: FieldState): boolean {
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  const reach = Math.max(f.w, f.h) / 2 + 46;
  return (s.drawings ?? []).some((d) => d.kind === "estrada" &&
    d.points.some(([x, y]) => Math.hypot(x - cx, y - cy) < reach));
}
export const buildingNearRoad = (s: GameState, x: number, y: number, reach = 92) =>
  (s.drawings ?? []).some((d) => d.kind === "estrada" &&
    d.points.some(([px, py]) => Math.hypot(px - x, py - y) < reach));

export function addDrawing(s: GameState, kind: Drawing["kind"], points: [number, number][]): string {
  if (points.length < 2) return "Desenhe um traço mais longo.";
  const info = pathRuns(points);
  const length = info.length;
  if (length < 36) return "Traço curto demais: arraste um pouco mais.";
  if ((s.drawings?.length ?? 0) >= 60) return "O reino já tem desenhos demais (máx. 60). Apague algum com a ferramenta Demolir.";
  if (info.seaLength > 14) {
    return kind === "estrada"
      ? "Estrada não entra no mar: termine o traço na praia (ponte só sobre rio e lago)."
      : "Cerca no mar não segura nada: desenhe em terra firme.";
  }
  if (kind === "cerca" && info.waterLength > 16) {
    return "Cerca não atravessa o rio: contorne pela margem ou abra uma estrada — sobre a água ela vira ponte de madeira.";
  }
  const cost = drawingCostForPoints(kind, points);
  // estrada sobre trilha desgastada sai mais barata: o caminho já existe,
  // é só ajeitar — o desconto acompanha quanto do traço pisa na trilha
  let trailNote = "";
  if (kind === "estrada" && (s.trails?.length ?? 0) > 0) {
    const onTrail = points.filter(([px, py]) =>
      s.trails.some((t) => t.wear > 0.22 && Math.hypot(t.x - px, t.y - py) < 34)).length;
    const share = onTrail / Math.max(1, points.length);
    if (share > 0.25) {
      const discount = Math.round(cost.wood * 0.45 * share);
      if (discount > 0) {
        cost.wood = Math.max(1, cost.wood - discount);
        trailNote = ` A trilha desgastada barateou a obra em ${discount} de madeira.`;
      }
    }
  }
  if (cost.bridges > 0 && s.jobs.construtores < 2) {
    return "Ponte pede ao menos 2 construtores designados (aba Reino): pilar e tábua não sobem sozinhos.";
  }
  if (s.wood < cost.wood) return cost.bridges > 0
    ? `Madeira insuficiente: a estrada com ${cost.bridges} ponte(s) pede ${cost.wood} de madeira (você tem ${Math.floor(s.wood)}).`
    : `Madeira insuficiente: precisa de ${cost.wood}.`;
  if (s.stone < cost.stone) return cost.bridges > 0
    ? `Pedra insuficiente: os pilares da ponte pedem ${cost.stone} de pedra (você tem ${Math.floor(s.stone)}). Designe mineiros ou abra uma pedreira.`
    : `Pedra insuficiente: precisa de ${cost.stone}.`;
  if (s.gold < cost.gold) return `Ouro insuficiente: precisa de ${cost.gold}.`;
  s.wood -= cost.wood;
  s.gold -= cost.gold;
  s.stone -= cost.stone;
  if (!Array.isArray(s.drawings)) s.drawings = [];
  const drawingId = `desenho-${s.totalDays}-${s.drawings.length}-${Math.floor(rand(s) * 1e6)}`;
  s.drawings.push({
    id: drawingId,
    kind, points: points.map(([x, y]) => [Math.round(x), Math.round(y)]),
    length: Math.round(length),
    bridges: kind === "estrada" ? cost.bridges : 0,
  });
  // estrada é exploração: o corredor dela entra no mapa da coroa, e
  // reino/região avistado no caminho vira descoberta na hora
  revealPath(s, points, kind === "estrada" ? 175 : 105);
  const geoMsgs = kind === "estrada" ? expandTerritoryFromRoads(s) : [];
  const found = refreshDiscovery(s);
  const foundNote = (found.length ? ` 🗺️ Descoberto: ${found.join(", ")}! Veja no mapa.` : "") + (geoMsgs.length ? ` ${geoMsgs.join(" ")}` : "");
  if (kind === "estrada" && cost.bridges > 0) {
    s.stats.bridgesBuilt = (s.stats.bridgesBuilt ?? 0) + cost.bridges;
    chronicle(s, `Levantou ${cost.bridges} mini ponte(s) de madeira sobre a água: as duas margens agora são um reino só.`, "reino");
    return `Estrada aberta com ${cost.bridges} ponte(s) de madeira (−${cost.wood} madeira, −${cost.stone} pedra, −${cost.gold} ouro). Carroças cruzam sem molhar a carga!${foundNote}`;
  }
  if (kind === "cerca") {
    const enc = enclosuresOf(s).find((e) => e.id === `cerca:${drawingId}`);
    return (enc
      ? `Cercado fechado (−${cost.wood} madeira): cabem ${enc.cap} cabeças aqui. Os vaqueiros conduzem quem aguarda e capturam o resto aos poucos — sem vaqueiro, ninguém entra.`
      : `Cerca levantada (−${cost.wood} madeira), mas ABERTA: assim não segura rebanho. Desenhe o contorno inteiro até a ponta encostar no começo (ou levante um curral) para virar cercado.`) + foundNote;
  }
  return `Estrada aberta (−${cost.wood} madeira, −${cost.gold} ouro).${trailNote} O caminho entrou no mapa: abra o minimapa e veja a névoa recuar.` + foundNote;
}
export function removeDrawing(s: GameState, id: string): string {
  const d = (s.drawings ?? []).find((x) => x.id === id);
  if (!d) return "";
  s.drawings = s.drawings.filter((x) => x.id !== id);
  const cost = d.kind === "praca" ? drawingCost(d.kind, d.length) : drawingCostForPoints(d.kind, d.points);
  const refund = Math.floor(cost.wood / 2);
  const refundStone = Math.floor(cost.stone / 2);
  s.wood += refund;
  s.stone += refundStone;
  const name = d.kind === "estrada" ? ((d.bridges ?? 0) > 0 ? "Estrada com ponte" : "Estrada")
    : d.kind === "praca" ? "Praça" : "Cerca";
  const parts = [refund > 0 ? `${refund} de madeira` : "", refundStone > 0 ? `${refundStone} de pedra` : ""].filter(Boolean);
  // sem o cercado, o excedente aguarda vaga — não fica solto no mapa
  const moved = d.kind === "cerca" ? reconcileHerds(s) : 0;
  const herdNote = moved >= 1
    ? ` ${Math.floor(moved)} cabeças ficaram aguardando outro cercado (nada se perdeu).` : "";
  return (parts.length ? `${name} desfeita. Recuperou ${parts.join(" e ")}.` : `${name} desfeita.`) + herdNote;
}
// Desfazer o último traço (estrada, cerca ou praça) com o mesmo reembolso.
export function undoLastDrawing(s: GameState): string {
  const last = (s.drawings ?? [])[s.drawings.length - 1];
  if (!last) return "Nenhum traço para desfazer ainda.";
  return removeDrawing(s, last.id);
}
// Praça calçada onde o jogador arrastar: chão de pedra para mercado,
// festa e encontro — esperança e comércio ganham com o tamanho dela.
export function addPraca(s: GameState, x: number, y: number, w: number, h: number): string {
  if (w < 46 || h < 36) return "Praça pequena demais: arraste um retângulo maior.";
  if (w > 420 || h > 320) return "Praça grande demais de uma vez: calce em duas partes.";
  if (![x, y, w, h].every(Number.isFinite)) return "Retângulo inválido: arraste de novo sobre a terra.";
  if (rectWaterShare(x, y, w, h) > 0.06) return "Praça calçada não entra no rio nem no lago: calce numa margem só.";
  if (!isSupplied(s, x + w / 2, y + h / 2)) return supplyBlockMessage(s, x + w / 2, y + h / 2, "calçar praça");
  if ((s.drawings?.length ?? 0) >= 80) return "Desenhos demais no mapa (máx. 80). Apague algum com a ferramenta Demolir.";
  const area = Math.round(w * h);
  const cost = drawingCost("praca", area);
  if (s.stone < cost.stone) return `Calçar essa praça pede ${cost.stone} pedra (você tem ${Math.floor(s.stone)}).`;
  if (s.gold < cost.gold) return `Calçar essa praça pede ${cost.gold} ouro.`;
  if (s.jobs.construtores < 2) return "Designe ao menos 2 construtores para calçar a praça.";
  s.stone -= cost.stone; s.gold -= cost.gold;
  if (!Array.isArray(s.drawings)) s.drawings = [];
  s.drawings.push({
    id: `praca-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`, kind: "praca",
    points: [[Math.round(x), Math.round(y)], [Math.round(x + w), Math.round(y + h)]],
    length: area,
  });
  revealAround(s, x + w / 2, y + h / 2, 150);
  refreshDiscovery(s);
  return `Praça calçada (−${cost.stone} pedra, −${cost.gold} ouro). O povo ganha um lugar para feira e festa.`;
}
// Desmatar: o jogador arrasta sobre a mata e a derruba — madeira entra no
// estoque, a floresta sente, e a terra fica livre para campo ou obra.
export function clearLand(s: GameState, x: number, y: number, w: number, h: number): string {
  if (w < 50 || h < 40) return "Área pequena demais: arraste um retângulo maior sobre a mata.";
  if (w > 460 || h > 340) return "Área grande demais de uma vez: desmate em partes.";
  if (![x, y, w, h].every(Number.isFinite)) return "Retângulo inválido: arraste de novo sobre a terra.";
  if (rectWaterShare(x, y, w, h) > 0.3) return "Isso é mais água que mata: desmate em terra firme.";
  if (Math.hypot(x + w / 2 - CAPITAL.x, y + h / 2 - CAPITAL.y) < 90) return "Ao redor da Casa Central já está limpo.";
  if ((s.forestMode ?? "sustentavel") === "preservar")
    return "Manejo Preservar: nenhuma árvore cai. Troque o manejo da mata na aba Reino para desmatar.";
  if (!isSupplied(s, x + w / 2, y + h / 2)) return supplyBlockMessage(s, x + w / 2, y + h / 2, "desmatar e carregar a madeira");
  if ((s.clearings?.length ?? 0) >= 28) return "Clareiras demais (máx. 28). Refloreste ou use as que já abriu.";
  if (s.jobs.lenhadores + s.jobs.construtores < 3) return "Designe lenhadores ou construtores para derrubar a mata (aba Reino).";
  const area = fieldArea({ w, h });
  const terrain = terrainAt(x + w / 2, y + h / 2);
  const woodGain = Math.round(area * (terrain === "floresta" ? 46 : 14));
  if (!Array.isArray(s.clearings)) s.clearings = [];
  s.clearings.push({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  s.wood = Math.min(storageCap(s), s.wood + woodGain);
  s.forest = clamp((s.forest ?? 80) - area * (terrain === "floresta" ? 2.6 : 0.7), 4, 100);
  chronicle(s, `Desmatou ${area.toFixed(1)} hectares: a madeira virou estoque e a terra ficou livre.`, "reino");
  return `Mata derrubada: +${woodGain} madeira e terra livre para plantar ou construir. A floresta sente (saúde ${Math.round(s.forest)}%).`;
}
// Reflorestar: plantar mata nova onde o jogador arrastar.
export function plantGrove(s: GameState, x: number, y: number, w: number, h: number): string {
  if (w < 50 || h < 40) return "Área pequena demais: arraste um retângulo maior.";
  if (w > 460 || h > 340) return "Área grande demais de uma vez: plante em partes.";
  if (![x, y, w, h].every(Number.isFinite)) return "Retângulo inválido: arraste de novo sobre a terra.";
  if (rectWaterShare(x, y, w, h) > 0.3) return "Muda não nasce dentro do rio: plante na margem.";
  if (!isSupplied(s, x + w / 2, y + h / 2)) return supplyBlockMessage(s, x + w / 2, y + h / 2, "plantar bosque");
  if ((s.groves?.length ?? 0) >= 28) return "Bosques plantados demais (máx. 28).";
  const area = fieldArea({ w, h });
  const seedCost = Math.max(4, Math.round(area * 9));
  const goldCost = Math.round(area * 4);
  if (s.seeds < seedCost) return `Reflorestar pede ${seedCost} sementes/mudas (você tem ${Math.floor(s.seeds)}).`;
  if (s.gold < goldCost) return `Reflorestar pede ${goldCost} ouro.`;
  if (s.jobs.agricultores + s.jobs.lenhadores < 2) return "Designe agricultores ou lenhadores para plantar as mudas.";
  s.seeds -= seedCost; s.gold -= goldCost;
  if (!Array.isArray(s.groves)) s.groves = [];
  s.groves.push({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
  // mudas de verdade, uma a uma, com espaçamento e teto: crescem em
  // estágios pelas estações até virar árvore adulta cortável
  if (!Array.isArray(s.saplings)) s.saplings = [];
  let plantedHere = 0;
  for (let gy = y + 22; gy < y + h - 12 && plantedHere < 26; gy += 36) {
    for (let gx = x + 22; gx < x + w - 12 && plantedHere < 26; gx += 36) {
      if (s.saplings.length >= SAPLING_CAP) break;
      if (saplingSpotOk(s, gx, gy)) {
        s.saplings.push({ x: Math.round(gx), y: Math.round(gy), ageDays: 0, pine: terrainAt(gx, gy) === "montanha", v: rand(s) });
        s.stats.treesPlanted = (s.stats.treesPlanted ?? 0) + 1;
        plantedHere += 1;
      }
    }
  }
  s.forest = clamp((s.forest ?? 80) + area * 2.2, 4, 100);
  return `Bosque plantado (−${seedCost} sementes, −${goldCost} ouro): a floresta se recupera (saúde ${Math.round(s.forest)}%).`;
}
export function removeLandRect(s: GameState, kind: "clearings" | "groves", index: number): string {
  const list = s[kind] ?? [];
  if (index < 0 || index >= list.length) return "";
  s[kind] = list.filter((_, i) => i !== index);
  return kind === "clearings" ? "Clareira abandonada: a mata volta a tomar a terra." : "Bosque removido do mapa.";
}
// Demolir obra e ampliar casa: o jogador manda no que construiu.
export function demolishBuilding(s: GameState, slotId: string): string {
  const b = s.buildings.find((x) => x.slotId === slotId);
  if (!b) return "";
  const def = buildingById(b.type);
  s.buildings = s.buildings.filter((x) => x.slotId !== slotId);
  const refundWood = Math.floor((def?.cost.wood ?? 0) * 0.35);
  const refundStone = Math.floor((def?.cost.stone ?? 0) * 0.35);
  s.wood += refundWood; s.stone += refundStone;
  chronicle(s, `Demoliu ${def?.name.toLowerCase() ?? "uma obra"} e reaproveitou o material.`, "reino");
  const moved = b.type === "curral" ? reconcileHerds(s) : 0;
  const herdNote = moved >= 1
    ? ` ${Math.floor(moved)} cabeças ficaram aguardando outro cercado (nada se perdeu).` : "";
  return `${def?.name ?? "Obra"} demolida. Recuperou ${refundWood} madeira e ${refundStone} pedra.${herdNote}`;
}
export function houseUpgradeCost(level: number): { gold: number; wood: number; stone: number } {
  return level <= 1 ? { gold: 18, wood: 42, stone: 22 } : { gold: 42, wood: 58, stone: 55 };
}
// Casa sobe de nível como lote de burguês no Manor Lords: não é só pagar —
// o bairro precisa sustentar a família maior (água perto, mercado, templo,
// mesa farta). A lista aparece ao tocar na casa.
export function houseUpgradeReqs(s: GameState, b: BuildingState): TierReq[] {
  const level = b.level ?? 1;
  if (b.type !== "casa" || level >= 3) return [];
  const cov = coverageAt(s, b.x, b.y);
  const foodDays = s.food / Math.max(1, s.pop * FOOD_PER_POP_DAY);
  if (level === 1) {
    return [
      { label: "Água perto (poço ou Cisterna no alcance)", done: cov.poco },
      ...((s.tier ?? 0) >= 1
        ? [{ label: "Mercado no alcance da casa", done: cov.mercado }]
        : []),
      { label: `Comida para 14+ dias (atual ${Math.floor(foodDays)})`, done: foodDays >= 14 },
    ];
  }
  const aprov = approval(s).total;
  return [
    { label: "Mercado no alcance da casa", done: cov.mercado },
    { label: "Templo no alcance da casa", done: cov.templo },
    { label: "Taverna ou padaria no povoado", done: buildingCount(s, "taverna") + buildingCount(s, "padaria") >= 1 },
    { label: `Aprovação do povo 55% (atual ${aprov}%)`, done: aprov >= 55 },
  ];
}
export function upgradeHouse(s: GameState, slotId: string): string {
  const b = s.buildings.find((x) => x.slotId === slotId);
  if (!b || b.type !== "casa") return "Só casas de família sobem de nível.";
  if (b.built < 1) return "Espere a casa ficar pronta para ampliar.";
  const level = b.level ?? 1;
  if (level >= 3) return "Esta casa já é nível 3: sobrado de pedra com quintal murado.";
  const missing = houseUpgradeReqs(s, b).filter((r) => !r.done);
  if (missing.length)
    return `O bairro ainda não sustenta casa nível ${level + 1}: falta ${missing.map((r) => r.label.toLowerCase()).join(" · ")}.`;
  const cost = houseUpgradeCost(level);
  if (s.gold < cost.gold || s.wood < cost.wood || s.stone < cost.stone)
    return `Ampliar para o nível ${level + 1} pede ${cost.gold} ouro, ${cost.wood} madeira e ${cost.stone} pedra.`;
  if (s.jobs.construtores < 1) return "Designe ao menos 1 construtor para a ampliação.";
  s.gold -= cost.gold; s.wood -= cost.wood; s.stone -= cost.stone;
  b.level = level + 1;
  return `Casa ampliada para o nível ${b.level}: agora cabem ${[0, 25, 42, 60][b.level]} moradores e o quintal ganhou cerca${b.level >= 3 ? " e paredes de pedra" : ""}.`;
}
function terrainAt(x: number, y: number): TerrainId {
  return biomeAt(x, y); // o bioma da seed é o terreno que vale na regra
}
const SOIL_BY_TERRAIN: Record<TerrainId, number> = {
  delta: 0.88, planicie: 0.68, colina: 0.72, pantano: 0.8,
  deserto: 0.52, costa: 0.74, montanha: 0.6, floresta: 0.76,
};
export function customFieldCost(w: number, h: number): { gold: number; wood: number } {
  const area = fieldArea({ w, h });
  return { gold: Math.round(area * 1.5), wood: Math.round(4 + area * 5) };
}
const TERRAIN_FIELD_NAMES: Record<TerrainId, string> = {
  delta: "Campo do Delta", planicie: "Campo da Planície", colina: "Campo da Colina",
  pantano: "Arrozal da Névoa", deserto: "Campo das Areias", costa: "Campo da Costa",
  montanha: "Campo da Encosta", floresta: "Clareira",
};
// Mínimo/máximo do campo demarcado, alinhados à grade de construção
// (BUILD_GRID_STEP = 40): o mínimo antigo (54×38) era inalcançável com
// o encaixe de 40 em 40 — o arraste no celular virava 40×40 e falhava
// sem explicação. Agora 40×40 (um quadrado da grade, ~0,16 ha) vale.
export const CUSTOM_FIELD_MIN = 40;
export const CUSTOM_FIELD_MAX_W = 560;
export const CUSTOM_FIELD_MAX_H = 400;
export interface CustomFieldCheck {
  ok: boolean; reason: string | null;
  cost: { gold: number; wood: number }; area: number; // hectares de jogo
}
// TODAS as validações de demarcar campo, sem mutar o estado: a interface
// usa para a prévia ao vivo (motivo acionável em pt-BR, custo e área) e
// createCustomField usa o mesmo resultado — uma regra só, sem duplicar.
function customFieldCheckFull(s: GameState, x: number, y: number, w: number, h: number):
  CustomFieldCheck & { terrain: TerrainId; clearingWood: number } {
  const area = fieldArea({ w: Math.max(0, w), h: Math.max(0, h) });
  const cost = customFieldCost(Math.max(0, w), Math.max(0, h));
  if (![x, y, w, h].every(Number.isFinite))
    return { ok: false, reason: "Retângulo inválido: arraste de novo sobre a terra.", cost, area, terrain: "planicie", clearingWood: 0 };
  const cx = x + w / 2, cy = y + h / 2;
  const terrain = terrainAt(cx, cy);
  // limpar a terra custa trabalho e madeira de cerca; abrir clareira na
  // floresta devolve madeira das árvores derrubadas.
  const clearingWood = terrain === "floresta" ? Math.round(area * 34) : 0;
  const fail = (reason: string) => ({ ok: false, reason, cost, area, terrain, clearingWood });
  if (s.fields.length >= 24) return fail("O povoado já cuida de 24 campos. Demola um campo vazio para demarcar outro.");
  if (w < CUSTOM_FIELD_MIN || h < CUSTOM_FIELD_MIN)
    return fail(`Campo pequeno demais: o mínimo é ${CUSTOM_FIELD_MIN}×${CUSTOM_FIELD_MIN} (um quadrado da grade, ~${fieldArea({ w: CUSTOM_FIELD_MIN, h: CUSTOM_FIELD_MIN }).toFixed(2).replace(".", ",")} hectare) e esse retângulo tem ${Math.round(w)}×${Math.round(h)}. Arraste um pouco maior.`);
  if (w > CUSTOM_FIELD_MAX_W || h > CUSTOM_FIELD_MAX_H)
    return fail(`Campo grande demais para uma equipe só: o máximo é ${CUSTOM_FIELD_MAX_W}×${CUSTOM_FIELD_MAX_H} por vez. Demarque dois lado a lado.`);
  // terra firme de verdade, dentro ou fora do continente inicial:
  // quem barra é a água (mar/rio gerado inclusive), logo abaixo
  if (x < CAPITAL.x + 62 && x + w > CAPITAL.x - 62 && y < CAPITAL.y + 76 && y + h > CAPITAL.y - 76)
    return fail("Isso cairia em cima da Casa Central: demarque ao lado dela, fora do pátio da coroa.");
  const overlapField = s.fields.find((f) => x < f.x + f.w - 6 && x + w > f.x + 6 && y < f.y + f.h - 6 && y + h > f.y + 6);
  if (overlapField) return fail(`Esse retângulo invade ${overlapField.name}, que já existe. Encoste na borda dele ou demarque ao lado.`);
  const onBuilding = s.buildings.find((b) => b.x > x - 26 && b.x < x + w + 26 && b.y > y - 20 && b.y < y + h + 20);
  if (onBuilding) return fail(`Há uma construção no meio desse retângulo (${buildingById(onBuilding.type)?.name ?? onBuilding.type}). Demarque ao redor dela ou demola a obra antes.`);
  const waterShare = rectWaterShare(x, y, w, h);
  if (waterShare > 0.05)
    return fail(`Esse retângulo entra na água (${Math.round(waterShare * 100)}% rio/lago): campo não atravessa o rio. Demarque numa margem só — ponte é para a estrada.`);
  if (!isSupplied(s, cx, cy)) return fail(supplyBlockMessage(s, cx, cy, "abrir campo"));
  if (s.gold < cost.gold)
    return fail(`Ouro insuficiente: demarcar e cercar ${area.toFixed(1)} hectares custa ${cost.gold} de ouro (você tem ${Math.floor(s.gold)}). Venda excedente no mercado ou demarque um campo menor.`);
  if (s.wood + clearingWood < cost.wood)
    return fail(`Madeira insuficiente: cercar o campo pede ${cost.wood} de madeira (você tem ${Math.floor(s.wood)}${clearingWood ? `, +${clearingWood} da limpeza da mata` : ""}). Mande lenhadores à floresta ou demarque um campo menor.`);
  const hands = s.jobs.agricultores + s.jobs.construtores;
  if (hands < 3)
    return fail(`Falta mão de obra para abrir a terra: pede ao menos 3 agricultores/construtores designados (você tem ${hands}). Ajuste os ofícios na aba Reino.`);
  return { ok: true, reason: null, cost, area, terrain, clearingWood };
}
export function customFieldCheck(s: GameState, x: number, y: number, w: number, h: number): CustomFieldCheck {
  const { ok, reason, cost, area } = customFieldCheckFull(s, x, y, w, h);
  return { ok, reason, cost, area };
}
export function createCustomField(s: GameState, x: number, y: number, w: number, h: number): string {
  const check = customFieldCheckFull(s, x, y, w, h);
  if (!check.ok) return check.reason ?? "Não dá para demarcar o campo aqui.";
  const { cost, area, terrain, clearingWood } = check;
  const cx = x + w / 2, cy = y + h / 2;
  s.gold -= cost.gold;
  s.wood = Math.min(storageCap(s), s.wood - cost.wood + clearingWood);
  if (terrain === "floresta") s.forest = clamp((s.forest ?? 80) - area * 2.2, 4, 100);
  const sameTerrain = s.fields.filter((f) => f.terrain === terrain).length + 1;
  const field: FieldState = {
    id: `campo-livre-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    name: `${TERRAIN_FIELD_NAMES[terrain]} ${sameTerrain}`, x: Math.round(x), y: Math.round(y),
    w: Math.round(w), h: Math.round(h),
    soil: fertilityAt(cx, cy), cropId: null, stage: "vazio",
    growth: 0, progress: 0, health: 1, irrigated: false, terrain, level: 0,
    moisture: s.weather === "chuva" ? 0.72 : 0.55,
  };
  s.fields.push(field);
  revealAround(s, cx, cy, 175);
  refreshDiscovery(s);
  chronicle(s, `Demarcou ${field.name}: ${area.toFixed(1)} hectares de ${terrain === "floresta" ? "clareira aberta na mata" : "terra nova"} esperando semente.`, "colheita");
  return `${field.name} demarcado: ${area.toFixed(1)} hectares (−${cost.gold} ouro, −${cost.wood} madeira${clearingWood ? `, +${clearingWood} da limpeza da mata` : ""}). Toque nele para plantar — e pode renomear.`;
}
export function renameField(s: GameState, fieldId: string, name: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  if (!f) return "Campo inválido.";
  const clean = name.trim().slice(0, 40);
  if (!clean) return "Dê um nome ao campo.";
  f.name = clean;
  return `Campo renomeado para ${clean}.`;
}
export function removeCustomField(s: GameState, fieldId: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  if (!f) return "";
  if (f.stage !== "vazio" && f.stage !== "pousio") return "Colha ou deixe em pousio antes de apagar o campo.";
  s.fields = s.fields.filter((x) => x.id !== fieldId);
  const refund = Math.floor(customFieldCost(f.w, f.h).wood / 2);
  s.wood += refund;
  return `${f.name} devolvido à natureza. Recuperou ${refund} de madeira.`;
}

export function improveFieldCost(s: GameState, level: number): { gold: number; wood: number; stone: number } {
  const base = [
    { gold: 45, wood: 40, stone: 20 },
    { gold: 80, wood: 50, stone: 55 },
    { gold: 140, wood: 60, stone: 110 },
  ][level] ?? { gold: 999, wood: 999, stone: 999 };
  const mult = hasTech(s, "terracos") ? 0.5 : 1;
  return { gold: Math.round(base.gold * mult), wood: Math.round(base.wood * mult), stone: Math.round(base.stone * mult) };
}
export function improveField(s: GameState, fieldId: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  if (!f) return "Campo inválido.";
  if (f.level >= 3) return `${f.name} já é um terraço real: não há como melhorar mais.`;
  if (f.stage === "plantando" || f.stage === "colhendo") return "Espere a semeadura/colheita terminar para mexer na terra.";
  const cost = improveFieldCost(s, f.level);
  if (s.gold < cost.gold || s.wood < cost.wood || s.stone < cost.stone)
    return `Melhorar ${f.name} pede ${cost.gold} ouro, ${cost.wood} madeira e ${cost.stone} pedra.`;
  if (s.jobs.construtores < 3) return "Designe ao menos 3 construtores para a obra na terra.";
  s.gold -= cost.gold; s.wood -= cost.wood; s.stone -= cost.stone;
  f.level += 1;
  f.soil = clamp(f.soil + 0.12, 0, 1);
  f.fatigue = clamp((f.fatigue ?? 0) - 0.1, 0, 1);
  chronicle(s, `Melhorou ${f.name}: agora é ${FIELD_LEVELS[f.level]?.toLowerCase()}.`, "colheita");
  return `${f.name} melhorado para ${FIELD_LEVELS[f.level]}: colheitas maiores para sempre.`;
}
export function fertilizeField(s: GameState, fieldId: string): string {
  const f = s.fields.find((x) => x.id === fieldId);
  if (!f) return "Campo inválido.";
  if (s.estrume < 18) return `Adubar pede 18 de estrume do rebanho cercado (você tem ${Math.floor(s.estrume)}). Levante um curral ou feche uma cerca e ponha vaqueiros para capturar.`;
  if (f.soil > 0.96) return `${f.name} já está com o solo no auge.`;
  s.estrume -= 18;
  f.soil = clamp(f.soil + 0.2, 0, 1);
  f.fatigue = clamp((f.fatigue ?? 0) - 0.15, 0, 1);
  if (f.stage === "crescendo") f.health = clamp(f.health + 0.12, 0, 1);
  return `${f.name} adubado com estrume do rebanho: solo em ${Math.round(f.soil * 100)}%.`;
}

// ---------------------------------------------------------------- pecuária
// Comprar exige cercado com vaga (animal comprado entra direto nele);
// vender/abater pode sair do cercado ou de quem aguarda vaga — sai
// primeiro de quem aguarda, para não desfalcar quem já produz.
export function buyAnimals(s: GameState, animalId: string, qty: number): string {
  const def = animalById(animalId);
  if (!def) return "Animal inválido.";
  reconcileHerds(s);
  if (herdCap(s) <= 0)
    return "Sem cercado não há onde pôr animal comprado: levante um curral ou desenhe uma cerca fechada primeiro — os vaqueiros também capturam de graça, aos poucos.";
  if ((s.tier ?? 0) < 1) return "Feira de gado só quando virar Aldeia: por ora, os vaqueiros capturam para o cercado.";
  const room = Math.floor(herdCap(s) - herdTotal(s));
  if (room <= 0) return "Cercados lotados: construa outro curral ou desenhe uma cerca fechada maior (pastagem sozinha não é cercado, só alimenta).";
  const n = Math.min(qty, room);
  const cost = def.buyCost * n;
  if (s.gold < cost) return `Comprar ${n} ${def.name.toLowerCase()} pede ${cost} ouro (você tem ${Math.floor(s.gold)}).`;
  s.gold -= cost;
  s.herds[animalId] = (s.herds[animalId] ?? 0) + n;
  return n === 1
    ? `Chegou 1 cabeça de ${def.name.toLowerCase()} aos cercados do reino.`
    : `Chegaram ${n} ${def.name.toLowerCase()} aos cercados do reino.`;
}
// Tira n cabeças: aguardando primeiro, cercado depois. Devolve quantas
// saíram de quem aguardava (para a mensagem ser honesta).
function takeAnimals(s: GameState, animalId: string, n: number): number {
  reconcileHerds(s);
  const fromWaiting = Math.min(n, Math.floor(s.herdsWaiting?.[animalId] ?? 0));
  if (fromWaiting > 0) s.herdsWaiting![animalId] = (s.herdsWaiting![animalId] ?? 0) - fromWaiting;
  const fromHerd = n - fromWaiting;
  if (fromHerd > 0) s.herds[animalId] = (s.herds[animalId] ?? 0) - fromHerd;
  return fromWaiting;
}
const animalsHave = (s: GameState, animalId: string) =>
  Math.floor((s.herds[animalId] ?? 0) + (s.herdsWaiting?.[animalId] ?? 0));
export function sellAnimals(s: GameState, animalId: string, qty: number): string {
  const def = animalById(animalId);
  if (!def) return "Animal inválido.";
  reconcileHerds(s);
  const n = Math.min(qty, animalsHave(s, animalId));
  if (n <= 0) return `Você não tem ${def.name.toLowerCase()} para vender — nem no cercado, nem aguardando.`;
  const gain = Math.round(def.sellPrice * n * (hasLaw(s, "feiras") ? 1.25 : 1));
  const fromWaiting = takeAnimals(s, animalId, n);
  s.gold += gain;
  return `Vendeu ${n} ${def.name.toLowerCase()} por ${gain} ouro na feira${fromWaiting > 0 ? ` (${fromWaiting} de quem aguardava cercado)` : ""}.`;
}
export function slaughterAnimals(s: GameState, animalId: string, qty: number): string {
  const def = animalById(animalId);
  if (!def) return "Animal inválido.";
  reconcileHerds(s);
  const n = Math.min(qty, animalsHave(s, animalId));
  if (n <= 0) return `Você não tem ${def.name.toLowerCase()} para abater — nem no cercado, nem aguardando.`;
  const food = Math.round(def.slaughterFood * n * (hasTech(s, "defumacao") ? 1.4 : 1));
  const fromWaiting = takeAnimals(s, animalId, n);
  s.food = clamp(s.food + food, 0, foodCap(s));
  s.seasonStats.foodIn += food;
  return `Abate de ${n} ${def.name.toLowerCase()}: +${food} comida para o celeiro${fromWaiting > 0 ? ` (${fromWaiting} de quem aguardava cercado)` : ""}.`;
}

// ------------------------------------------------------------- aldeias/regiões
export function foundVillage(s: GameState, regionId: string): string {
  const def = regionById(regionId);
  if (!def) return "Região inválida.";
  if (s.villages.includes(regionId)) return `${def.villageName} já faz parte do reino.`;
  if (def.island && !islandAccess(s).ok) return islandLockedText(s);
  const claimed = s.regionClaims?.[regionId] === "coroa";
  const c = claimed
    ? { gold: Math.round(def.cost.gold * 0.7), wood: Math.round(def.cost.wood * 0.7), food: def.cost.food }
    : def.cost;
  if (s.gold < c.gold || s.wood < c.wood || s.food < c.food)
    return `Fundar ${def.villageName} pede ${c.gold} ouro, ${c.wood} madeira e ${c.food} comida${claimed ? " (desconto da fronteira já marcada)" : ""}.`;
  if ((s.tier ?? 0) < 2) return "Fundar aldeias nas regiões é coisa de Vila: cresça o povoado primeiro.";
  if (s.pop < 130) return "População pequena demais para colonizar: precisa de ao menos 130 aldeões.";
  s.gold -= c.gold; s.wood -= c.wood; s.food -= c.food;
  s.villages.push(regionId);
  discoverPlace(s, def.id, def.x, def.y, 300);
  if (s.regionClaims) s.regionClaims[regionId] = "coroa";
  s.stats.villagesFounded += 1;
  applyEffects(s, { hope: 5 });
  chronicle(s, `Fundou ${def.villageName} em ${def.name}: o reino ganhou uma nova aldeia.`, "reino");
  return `${def.villageName} fundada! ${def.produces}. Moradia do reino +40.`;
}

// ------------------------------------------------------------------ ameaças
export function fightThreat(s: GameState): string {
  if (!s.threat) return "Nenhuma ameaça marchando agora.";
  const def = threatById(s.threat.id);
  if (s.soldiers < 6) return "Soldados de menos para sair ao encontro do inimigo (mínimo 6).";
  const power = defensePower(s) * (0.8 + rand(s) * 0.55);
  const strength = s.threat.strength;
  s.threat = null;
  if (power >= strength) {
    const loot = ri(s, 50, 130);
    const losses = Math.round(clamp(s.soldiers * (strength / (power + strength)) * 0.4, 0, s.soldiers));
    s.soldiers = Math.max(0, s.soldiers - losses);
    s.gold += loot;
    s.stats.threatsRepelled += 1;
    applyEffects(s, { hope: 7 });
    chronicle(s, `A guarda saiu ao encontro de ${def?.name} e venceu em campo aberto.`, "guerra");
    return `Vitória em campo aberto contra ${def?.name}! +${loot} ouro de saque, ${losses} soldados perdidos.`;
  }
  const losses = Math.round(clamp(s.soldiers * 0.45, 2, s.soldiers));
  s.soldiers = Math.max(0, s.soldiers - losses);
  applyEffects(s, { hope: -6, discontent: 5 });
  chronicle(s, `A guarda foi derrotada por ${def?.name} e recuou para as muralhas.`, "guerra");
  return `Derrota contra ${def?.name}: ${losses} soldados perdidos. Eles se dispersaram depois da batalha, por sorte.`;
}
export function payThreat(s: GameState): string {
  if (!s.threat) return "Nenhuma ameaça marchando agora.";
  const def = threatById(s.threat.id);
  const price = Math.round(s.threat.strength * 1.7);
  if (s.gold < price) return `Eles pedem ${price} ouro para ir embora. O cofre não alcança.`;
  s.gold -= price;
  s.threat = null;
  applyEffects(s, { hope: -4, discontent: 4 });
  chronicle(s, `Pagou ${price} ouro para ${def?.name} irem embora. A vergonha ficou.`, "guerra");
  return `${def?.name} aceitou ${price} ouro e desapareceu na estrada.`;
}

function buildingGate(s: GameState, type: string): string | null {
  const def = buildingById(type);
  if (!def) return "Obra inválida.";
  if ((s.tier ?? 0) < def.tier)
    return `${def.name} é obra de ${TIERS[def.tier]?.name}: cresça o povoado primeiro (aba Reino mostra o que falta).`;
  const c = def.cost;
  if (s.gold < c.gold || s.wood < c.wood || s.stone < c.stone || s.iron < (c.iron ?? 0))
    return `Recursos insuficientes para ${def.name} (pede ${c.gold} ouro, ${c.wood} madeira, ${c.stone} pedra${c.iron ? `, ${c.iron} ferro` : ""}). Corte madeira, extraia pedra, venda excedente.`;
  if (s.jobs.construtores < 1) return "Designe ao menos 1 construtor na aba Reino: obra não sobe sozinha.";
  return null;
}
// Rios do continente (geografia, não construção): obra e campo não entram
// na água. Todo o resto da terra firme é do jogador.
export function nearRiver(x: number, y: number, d: number): boolean {
  return distToRiver(x, y) < d;
}
// Construção livre de verdade: qualquer terra firme do mapa, onde o
// jogador apontar — casa, celeiro, mercado, o que for. Sem lotes: perto
// da Casa Central/depósito não precisa de estrada; longe, material só
// chega por estrada conectada à rede (ou pátio no caminho). Também não
// pode: mar, rio, lago, em cima da Casa Central, de outra obra ou campo.
export function placementError(s: GameState, type: string, x: number, y: number): string | null {
  const def = buildingById(type);
  if (!def) return "Obra inválida.";
  if (!Number.isFinite(x) || !Number.isFinite(y)) return "Lugar inválido: toque de novo sobre a terra.";
  const centralHalf = [42, 47, 54, 62, 72, 82][s.tier ?? 0] ?? 54;
  if (Math.abs(x - CAPITAL.x) < centralHalf + 26 && Math.abs(y - CAPITAL.y) < centralHalf + 20)
    return "Encostado demais na Casa Central: deixe um respiro ao redor dela.";
  if (s.buildings.some((b) => Math.hypot(b.x - x, b.y - y) < 46)) return "Já há uma construção encostada aí.";
  if (s.fields.some((f) => x > f.x - 20 && x < f.x + f.w + 20 && y > f.y - 16 && y < f.y + f.h + 16))
    return "Isso cairia em cima de um campo demarcado.";
  if (inLake(x, y, 14)) return "Dentro do Lago Espelho não dá para construir.";
  if (isSeaAt(x, y)) return "Aí é mar: obra só em terra firme.";
  if (isWaterAt(x, y, 8)) return "Aí é água: obra só em terra firme, afastada da margem.";
  if (nearRiver(x, y, 30)) return "Na margem do rio a obra desaba: afaste um pouco da água (estrada com ponte pode cruzar).";
  if (!isSupplied(s, x, y)) return supplyBlockMessage(s, x, y, "levantar obra");
  return null;
}
export function placeBuilding(s: GameState, type: string, x: number, y: number): string {
  const def = buildingById(type);
  if (!def) return "Obra inválida.";
  const gate = buildingGate(s, type);
  if (gate) return gate;
  const err = placementError(s, type, x, y);
  if (err) return err;
  const c = def.cost;
  s.gold -= c.gold; s.wood -= c.wood; s.stone -= c.stone; s.iron -= c.iron ?? 0;
  s.buildings.push({
    slotId: `obra-${s.totalDays}-${Math.floor(rand(s) * 1e6)}`,
    type, x: Math.round(x), y: Math.round(y), built: 0.01, level: 1,
  });
  revealAround(s, x, y, 175);
  const foundHere = refreshDiscovery(s);
  chronicle(s, `Começou a levantar ${def.name.toLowerCase()} onde a coroa apontou no mapa.`, "reino");
  const placed = s.buildings[s.buildings.length - 1]!;
  const eta = buildingEtaDays(s, placed);
  return `Obra iniciada: ${def.name}${eta ? ` (~${eta} dias com a equipe atual)` : ""}. Toque nela para priorizar ou pausar; mais construtores, obra mais rápida.${foundHere.length ? ` 🗺️ Descoberto: ${foundHere.join(", ")}!` : ""}`;
}

// Controle fino da fila de obras: priorizar concentra os construtores,
// pausar libera a equipe para o que importa agora.
export function buildingEtaDays(s: GameState, b: BuildingState): number | null {
  if (b.built >= 1 || b.paused) return null;
  const active = s.buildings.filter((x) => x.built < 1 && !x.paused);
  const available = s.centralUpgrade ? Math.ceil(s.jobs.construtores / 2) : s.jobs.construtores;
  const totalWeight = active.reduce((a, x) => a + (x.priority ? 3 : 1), 0) || 1;
  const crew = Math.min(9, available * ((b.priority ? 3 : 1) / totalWeight));
  if (crew <= 0) return null;
  const def = buildingById(b.type);
  return Math.max(1, Math.ceil((1 - b.built) * (def?.days ?? 14) * 3 / crew));
}
export function toggleBuildingPriority(s: GameState, slotId: string): string {
  const b = s.buildings.find((x) => x.slotId === slotId);
  if (!b || b.built >= 1) return "Só obra em andamento pode ser priorizada.";
  b.priority = !b.priority;
  if (b.priority) b.paused = false;
  const eta = buildingEtaDays(s, b);
  return b.priority
    ? `${buildingById(b.type)?.name} virou prioridade: os construtores concentram nela${eta ? ` (~${eta} dias)` : ""}.`
    : `${buildingById(b.type)?.name} voltou à fila normal de obras.`;
}
export function toggleBuildingPaused(s: GameState, slotId: string): string {
  const b = s.buildings.find((x) => x.slotId === slotId);
  if (!b || b.built >= 1) return "Só obra em andamento pode ser pausada.";
  b.paused = !b.paused;
  if (b.paused) b.priority = false;
  return b.paused
    ? `Obra pausada: ${buildingById(b.type)?.name}. Os construtores foram para as outras obras.`
    : `Obra retomada: ${buildingById(b.type)?.name}.`;
}

// Distribuir ociosos com critério de senhorio: obra esperando pede
// construtor, campo semeando/colhendo pede agricultor, estoque baixo pede
// lenhador/mineiro — sempre respeitando o teto físico de cada ofício.
export function distributeIdle(s: GameState): string {
  let assigned = 0;
  const want = (job: JobId, target: number) => {
    while (idleWorkers(s) > 0 && s.jobs[job] < Math.min(target, jobCap(s, job))) {
      s.jobs[job] += 1;
      assigned += 1;
    }
  };
  const obras = s.buildings.filter((b) => b.built < 1 && !b.paused).length +
    (s.centralUpgrade ? 1 : 0);
  if (obras > 0) want("construtores", Math.max(3, obras * 3));
  const busyFields = s.fields.filter((f) =>
    f.stage === "plantando" || f.stage === "colhendo" || f.stage === "pronto");
  const growingArea = s.fields.filter((f) => f.stage === "crescendo")
    .reduce((a, f) => a + fieldArea(f), 0);
  if (busyFields.length > 0 || growingArea > 0) {
    want("agricultores", Math.ceil(busyFields.length * 4 + growingArea * 2.4));
  }
  const demand = extractionDemand(s);
  if (demand.madeira.active) want("lenhadores", s.jobs.lenhadores + 4);
  if (demand.pedra.active || demand.minerioFerro.active) want("mineiros", s.jobs.mineiros + 3);
  if ((s.forgeQueue ?? []).length > 0) want("ferreiros", Math.max(2, Math.ceil((s.forgeQueue ?? []).length / 2)));
  // vaqueiro para conduzir aguardando/capturar e cuidar de quem já entrou
  if (herdWaitingTotal(s) > 0 || herdTotal(s) > 12 || (herdCap(s) > herdTotal(s) && s.jobs.vaqueiros < 2))
    want("vaqueiros", Math.max(2, Math.ceil((herdTotal(s) + herdWaitingTotal(s)) / 12)));
  want("pescadores", 3);
  if (buildingCount(s, "mercado") > 0) want("comerciantes", buildingCount(s, "mercado") * 6);
  if (buildingCount(s, "templo") > 0) want("sacerdotes", buildingCount(s, "templo") * 5);
  if (buildingCount(s, "biblioteca") > 0 && s.research) want("escribas", 6);
  // quem sobra fica de reserva (carrega, ajuda, espera família nova):
  // encher a floresta de lenhador só para zerar ociosos destrói a mata.
  if (demand.madeira.active && demand.madeira.need > 120) want("lenhadores", Math.min(8, jobCap(s, "lenhadores")));
  return assigned > 0
    ? `${assigned} ocioso(s) distribuído(s) onde o reino mais precisa.`
    : "Ninguém ocioso para distribuir — ou falta estrutura para os ofícios.";
}

export function signLaw(s: GameState, lawId: string): string {
  const def = lawById(lawId);
  if (!def) return "Lei inválida.";
  if ((s.tier ?? 0) < 2) return "Leis escritas são coisa de Vila: cresça o povoado primeiro.";
  if (s.laws.includes(lawId)) return "Esta lei já está no Livro.";
  if (s.lawCooldown > 0) return `A tinta da última lei ainda seca: espere ${s.lawCooldown} dias.`;
  if (def.requires && !s.laws.includes(def.requires))
    return `Exige antes: ${lawById(def.requires)?.name}.`;
  s.laws.push(lawId);
  s.lawCooldown = 18; // lei nova só depois que a anterior assentou no povo
  s.stats.lawsSigned += 1;
  applyEffects(s, def.onSign);
  chronicle(s, `Assinou a lei: ${def.name}. ${def.dark ? "O reino sentiu o peso da tinta." : ""}`, "lei");
  return `Lei assinada: ${def.name}.`;
}

export function startResearch(s: GameState, techId: string): string {
  const def = techById(techId);
  if (!def) return "Tecnologia inválida.";
  if ((s.tier ?? 0) < 3) return "Ciência é coisa de Cidade: biblioteca, escribas e estrutura vêm depois.";
  if (buildingCount(s, "biblioteca") === 0) return "Construa uma biblioteca primeiro: escriba sem livro não pesquisa.";
  if (s.techs.includes(techId)) return "Já dominada pelos escribas.";
  if (s.research) return `Escribas ocupados com ${techById(s.research.id)?.name}.`;
  if (def.requires && !s.techs.includes(def.requires)) return `Exige antes: ${techById(def.requires)?.name}.`;
  if (s.gold < def.cost) return `Ouro insuficiente: pesquisa pede ${def.cost}.`;
  if (s.jobs.escribas < 2) return "Designe ao menos 2 escribas na aba Reino.";
  s.gold -= def.cost;
  s.research = { id: techId, progress: 0 };
  return `Pesquisa iniciada: ${def.name}.`;
}

export interface Decree { id: string; name: string; desc: string; cost: string }
export const DECREES: Decree[] = [
  { id: "festival", name: "Festival da estação", desc: "Música, vinho e praça cheia por 10 dias: esperança dispara.", cost: "1 decreto · 50 ouro · 40 comida" },
  { id: "recrutar", name: "Recrutar soldados", desc: "Jovens das aldeias pegam lança e escudo: +8 soldados.", cost: "1 decreto · 60 ouro" },
  { id: "caravana", name: "Caravana comercial", desc: "Carroças partem para os vizinhos e voltam com ouro.", cost: "1 decreto · 40 comida" },
  { id: "expedicao", name: "Expedição às ruínas", desc: "Soldados e escavadores rumo à cidade morta do deserto.", cost: "1 decreto · 50 ouro · 6 soldados fora por 18 dias" },
  { id: "sopa-extra", name: "Distribuir sopa e pão", desc: "Panelões na praça: esperança sobe, descontentamento cai.", cost: "1 decreto · 70 comida" },
  { id: "reparar", name: "Reparar a Cisterna", desc: "Pedreiros vedam rachaduras: +12% de água guardada.", cost: "1 decreto · 40 pedra · 30 ouro" },
  { id: "imposto-extra", name: "Cobrança extraordinária", desc: "Cofre cheio hoje, povo furioso amanhã.", cost: "1 decreto · +130 ouro" },
  { id: "inspecao", name: "Inspeção real", desc: "O rei anda pelos bairros e ouve o povo: esperança sobe.", cost: "1 decreto" },
  { id: "sementes-compra", name: "Comprar sementes", desc: "Sementes boas de Salmira para a próxima semeadura.", cost: "1 decreto · 55 ouro · +50 sementes" },
  { id: "madeira-compra", name: "Comprar madeira e pedra", desc: "Material de construção sem esperar lenhadores e mineiros.", cost: "1 decreto · 70 ouro" },
  { id: "patrulha", name: "Patrulha das estradas", desc: "Soldados e cães nas trilhas: ameaças perdem força e o povo viaja em paz.", cost: "1 decreto · 45 ouro" },
  { id: "torneio", name: "Torneio de cavaleiros", desc: "Lanças, cavalos e arquibancada cheia: esperança e prestígio.", cost: "1 decreto · 70 ouro · 30 comida" },
  { id: "feira-extra", name: "Grande feira do reino", desc: "Bois, queijos, vinho e tecido: o continente inteiro vem comprar.", cost: "1 decreto · 40 comida" },
  { id: "reflorestar", name: "Reflorestar as colinas", desc: "Mudas plantadas por crianças e vaqueiros: futuro, sombra e Lumea aprova.", cost: "1 decreto · 35 ouro" },
  { id: "mercenarios", name: "Contratar mercenários", desc: "Espadas de aluguel chegam pelo porto: +12 soldados na hora.", cost: "1 decreto · 150 ouro" },
  { id: "banquete", name: "Banquete da colheita", desc: "Mesas na praça com o melhor do celeiro e dos cercados.", cost: "1 decreto · 90 comida" },
];

export function applyDecree(s: GameState, id: string): string {
  if ((s.tier ?? 0) < 1) return "Decretos são coisa de Aldeia: no acampamento, governa-se com as mãos na terra.";
  if (s.decreePoints <= 0) return "Sem pontos de decreto nesta estação. Eles renovam a cada estação.";
  const spend = () => { s.decreePoints -= 1; s.stats.decisions += 1; };
  switch (id) {
    case "festival":
      if (s.gold < 50 || s.food < 40) return "Festival pede 50 ouro e 40 comida.";
      s.gold -= 50; s.food -= 40; s.festivalDays = 10; spend();
      chronicle(s, "Decretou festival: a praça da Cisterna dançou por dez dias.", "corte");
      return "Festival decretado! A cidade inteira na praça.";
    case "recrutar":
      if (s.gold < 60) return "Recrutamento pede 60 ouro.";
      if (s.soldiers >= soldierCap(s)) return "Quartéis cheios: construa um quartel para mais soldados.";
      s.gold -= 60; s.soldiers = Math.min(soldierCap(s), s.soldiers + 8); spend();
      return "Novos recrutas marcham para o quartel.";
    case "caravana":
      if (s.food < 40) return "A caravana precisa de 40 comida para a estrada.";
      s.food -= 40;
      const gain = Math.round((45 + rand(s) * 55) * (buildingCount(s, "porto") > 0 ? 1.5 : 1) * (1 + Math.min(0.4, Math.floor(s.herds.cavalos ?? 0) * 0.03)));
      s.gold += gain; spend();
      return `Caravana voltou com ${gain} ouro de comércio.`;
    case "expedicao":
      if (s.expedition) return "Já há uma expedição fora.";
      if (s.gold < 50 || s.soldiers < 8) return "Expedição pede 50 ouro e ao menos 8 soldados.";
      s.gold -= 50; spend();
      s.expedition = { target: pick(s, ["a cidade morta de Aurel", "as torres de sal", "o templo afundado", "as minas abandonadas", "o oásis perdido", "a floresta de pedra"]) ?? "as ruínas", daysLeft: (s.herds.cavalos ?? 0) >= 6 ? 13 : 18 };
      chronicle(s, `Expedição partiu rumo a ${s.expedition.target}.`, "reino");
      return `Expedição partiu rumo a ${s.expedition.target}. Volta em 18 dias.`;
    case "sopa-extra":
      if (s.food < 70) return "Sopa para todos pede 70 comida.";
      s.food -= 70; applyEffects(s, { hope: 7, discontent: -7 }); spend();
      return "Panelões na praça: ninguém dormiu de barriga vazia.";
    case "reparar":
      if (s.stone < 40 || s.gold < 30) return "Reparo pede 40 pedra e 30 ouro.";
      s.stone -= 40; s.gold -= 30; applyEffects(s, { water: 12 }); spend();
      return "Cisterna reparada e vedada: água guardada com segurança.";
    case "imposto-extra":
      applyEffects(s, { gold: 130, discontent: 9, hope: -5 }); spend();
      chronicle(s, "Cobrança extraordinária encheu o cofre e esvaziou a paciência.", "corte");
      return "Cofre cheio. O povo, nem tanto.";
    case "inspecao":
      applyEffects(s, { hope: 5, discontent: -4 }); spend();
      return "O rei ouviu o povo nos bairros. Esperança renovada.";
    case "sementes-compra":
      if (s.gold < 55) return "Sementes custam 55 ouro.";
      s.gold -= 55; s.seeds += 50; spend();
      return "Sacos de sementes boas chegaram de Salmira.";
    case "madeira-compra":
      if (s.gold < 70) return "Material custa 70 ouro.";
      s.gold -= 70; s.wood += 90; s.stone += 60; spend();
      return "Carroças de madeira e pedra entraram pelo portão.";
    case "patrulha":
      if (s.gold < 45) return "A patrulha pede 45 ouro.";
      s.gold -= 45; spend();
      if (s.threat) {
        s.threat.strength = Math.max(8, Math.round(s.threat.strength * 0.72));
        s.threat.daysLeft += 2;
        return "Patrulhas emboscaram os batedores inimigos: a ameaça enfraqueceu e atrasou.";
      }
      applyEffects(s, { hope: 3, discontent: -3 });
      return "Estradas patrulhadas: viajantes e carroças em segurança.";
    case "torneio":
      if (s.gold < 70 || s.food < 30) return "Torneio pede 70 ouro e 30 comida.";
      s.gold -= 70; s.food -= 30; spend();
      applyEffects(s, { hope: 9, relation: 4 });
      chronicle(s, "O torneio de cavaleiros encheu a praça de bandeiras e gritos.", "corte");
      return "Torneio inesquecível! O povo só fala do cavaleiro vencedor.";
    case "feira-extra": {
      if (s.food < 40) return "A feira precisa de 40 comida para os visitantes.";
      s.food -= 40; spend();
      const gain = Math.round((70 + rand(s) * 70 + herdTotal(s) * 0.5) * (hasLaw(s, "feiras") ? 1.3 : 1));
      s.gold += gain;
      applyEffects(s, { hope: 4 });
      return `A grande feira rendeu ${gain} ouro em vendas.`;
    }
    case "reflorestar": {
      if (s.gold < 35) return "Mudas e braços pedem 35 ouro.";
      s.gold -= 35; spend();
      applyEffects(s, { hope: 5 });
      const lumea = s.neighbors.find((n) => n.id === "lumea");
      if (lumea && !lumea.conquered) lumea.relation = clamp(lumea.relation + 12, -100, 100);
      chronicle(s, "Plantou florestas novas nas colinas, muda por muda.", "reino");
      return "Colinas verdes de mudas novas. Lumea aprovou o gesto.";
    }
    case "mercenarios":
      if (s.gold < 150) return "Mercenários cobram 150 ouro adiantados.";
      s.gold -= 150; s.soldiers += 12; spend();
      return "Doze espadas de aluguel desembarcaram e juraram pelo ouro da coroa.";
    case "banquete":
      if (s.food < 90) return "Banquete para o reino pede 90 comida.";
      s.food -= 90; spend();
      applyEffects(s, { hope: 10, discontent: -8 });
      chronicle(s, "O banquete da colheita reuniu nobres e camponeses na mesma mesa.", "corte");
      return "Mesas fartas na praça: ninguém lembra de ter comido tão bem.";
    default:
      return "Decreto desconhecido.";
  }
}

export function diplomacy(s: GameState, neighborId: string, action: string, strategy = "ataque"): string {
  const n = s.neighbors.find((x) => x.id === neighborId);
  const def = NEIGHBORS.find((x) => x.id === neighborId);
  if (!n || !def) return "Vizinho inválido.";
  if ((s.tier ?? 0) < 2) return "Vizinhos só levam a sério uma Vila: cresça o povoado antes da diplomacia.";
  if (def.island && !islandAccess(s).ok) return islandLockedText(s);
  if (n.conquered) return `${def.name} já paga tributo a você.`;
  discoverPlace(s, def.id, def.x, def.y, 270);
  s.stats.decisions += 1;
  switch (action) {
    case "comercio":
      if (n.trade) return `Já há comércio aberto com ${def.name}.`;
      if (n.relation < -30) return `${def.name} recusa comerciar com relação tão ruim. Melhore as relações primeiro.`;
      n.trade = true; n.relation = clamp(n.relation + 8, -100, 100);
      chronicle(s, `Abriu comércio com ${def.name}.`, "corte");
      return `Comércio aberto com ${def.name}: ouro extra toda estação.`;
    case "alianca":
      if (n.allied) return `Já são aliados.`;
      if (n.relation < 35) return `${def.name} exige relação 35+ para aliança (atual ${Math.round(n.relation)}).`;
      n.allied = true; n.trade = true; applyEffects(s, { hope: 5 });
      chronicle(s, `Aliança selada com ${def.name}.`, "corte");
      return `Aliança selada com ${def.name}!`;
    case "presente":
      if (s.gold < 60) return "Presente diplomático custa 60 ouro.";
      s.gold -= 60; n.relation = clamp(n.relation + 14, -100, 100);
      return `Presentes enviados a ${def.name}. Relação melhorou.`;
    case "tributo":
      if (defensePower(s) < n.strength * 0.8) return `${def.name} riu do ultimato: sua força (${defensePower(s)}) não intimida os ${n.strength} deles.`;
      n.relation = clamp(n.relation - 18, -100, 100);
      applyEffects(s, { gold: 140 });
      chronicle(s, `Exigiu e recebeu tributo de ${def.name}.`, "guerra");
      return `${def.name} pagou 140 ouro de tributo, rangendo os dentes.`;
    case "casamento":
      if (n.relation < 10) return `${def.name} não casa com quem mal conhece (relação 10+).`;
      n.relation = clamp(n.relation + 22, -100, 100);
      applyEffects(s, { gold: 90, hope: 4 });
      chronicle(s, `Casamento diplomático uniu as casas de ${s.kingdomName} e ${def.name}.`, "corte");
      return `Casamento celebrado! Dote de 90 ouro e relação forte.`;
    case "guerra":
      if (s.war) return "Já há uma guerra em curso.";
      if (s.soldiers < 10) return "Guerra pede ao menos 10 soldados.";
      s.war = { neighborId, daysLeft: 16, strategy };
      n.relation = clamp(n.relation - 40, -100, 100);
      chronicle(s, `Declarou guerra a ${def.name} com estratégia de ${strategy}. Tambores na fronteira.`, "guerra");
      return `Guerra declarada a ${def.name}! O desfecho vem em 16 dias.`;
    default:
      return "Ação diplomática desconhecida.";
  }
}

export function resolveEventChoice(s: GameState, choiceIdx: number): string {
  ensurePhase2(s);
  if (s.thiefEvent && (s.pendingEvent?.eventId === "ladrao-capturado"
    || s.pendingEvent?.eventId === "batedor-vizinho")) {
    return resolveThiefChoice(s, choiceIdx) ?? "";
  }
  if (!s.pendingEvent) return "";
  const ev = EVENTS.find((e) => e.id === s.pendingEvent?.eventId);
  s.pendingEvent = null;
  if (!ev) return "";
  const choice = ev.choices[choiceIdx];
  if (!choice) return "";
  applyEffects(s, choice.effects);
  s.stats.decisions += 1;
  if (!s.seenEvents.includes(ev.id)) s.seenEvents.push(ev.id);
  chronicle(s, choice.chronicle, "corte");
  checkEnd(s);
  return choice.chronicle;
}

// ------------------------------------------------------- mundo além-mar
// Rotas, comércio de mercadorias e NPCs dos cinco continentes.
export function openRoute(s: GameState, continentId: string): string {
  const def = continentById(continentId);
  const st = s.continents[continentId];
  if (!def || !st) return "Continente inválido.";
  if ((s.tier ?? 0) < 3) return "Rotas além-mar são coisa de Cidade: porto, comerciantes e estrutura primeiro.";
  if (buildingCount(s, "porto") === 0) return "Construa um porto ampliado primeiro: sem porto, sem frota.";
  if (st.route) return `A rota para ${def.name} já está aberta.`;
  if (st.relation < -20) return `${def.name} não recebe seus navios com relação tão ruim (${Math.round(st.relation)}).`;
  if (s.gold < def.routeCost) return `Abrir a rota para ${def.name} pede ${def.routeCost} ouro (navios, cartas náuticas e presentes).`;
  if (s.jobs.comerciantes < 4) return "Designe ao menos 4 comerciantes na aba Reino para cuidar da rota.";
  s.gold -= def.routeCost;
  st.route = true;
  st.relation = clamp(st.relation + 6, -100, 100);
  s.stats.routesOpened += 1;
  s.stats.decisions += 1;
  chronicle(s, `Abriu rota comercial com ${def.name} (${def.capital}). O mundo ficou maior.`, "reino");
  return `Rota aberta para ${def.name}! Viagem de ${def.distanceDays} dias. ${def.ruleName}: ${def.ruleDesc}`;
}

export function sendShipment(s: GameState, continentId: string, resId: string, qty: number, kind: "export" | "import"): string {
  const def = continentById(continentId);
  const st = s.continents[continentId];
  const res = resourceById(resId);
  if (!def || !st || !res) return "Rota ou mercadoria inválida.";
  if (!st.route) return `Abra primeiro a rota para ${def.name}.`;
  if (s.shipments.length >= 3) return "Três rotas já estão em trânsito. Espere uma frota voltar.";
  if (continentId === "aurelia" && s.season === 3)
    return "Lei do Mar Congelado: o mar de Aurelia está fechado no inverno. Espere a primavera.";
  const fast = hasSpecialist(s, "bjorn") || hasSpecialist(s, "tomas-velas");
  const days = Math.max(5, def.distanceDays - (fast ? 3 : 0) - (buildingCount(s, "farol") > 0 ? 1 : 0));
  if (kind === "export") {
    if (continentId === "verdania" && (resId === "couro" || resId === "peles"))
      return "Pacto da Floresta: Verdânia recusa couro e peles. Escolha outra mercadoria.";
    const have = Math.floor(s.goods[resId] ?? 0);
    const n = Math.min(qty, have);
    if (n <= 0) return `Sem ${res.name.toLowerCase()} no armazém para exportar.`;
    let price = continentBuyPrice(s, continentId, resId);
    if (hasSpecialist(s, "freya") || hasSpecialist(s, "layla")) price *= 1.15;
    let total = Math.round(price * n);
    let tariffNote = "";
    if (continentId === "zharum" && st.relation < 40) {
      const tariff = Math.round(total * 0.2);
      total -= tariff;
      tariffNote = ` (tributo do sal: −${tariff})`;
    }
    s.goods[resId] = (s.goods[resId] ?? 0) - n;
    s.shipments.push({ continentId, kind, resId, qty: n, gold: total, daysLeft: days, daysTotal: days });
    s.stats.decisions += 1;
    return `${n} de ${res.name.toLowerCase()} a caminho de ${def.name}: esperado ${total} ouro em ${days} dias${tariffNote}.`;
  }
  // importação
  if (continentId === "bronzia" && (resId === "bronze" || resId === "gemas") && st.relation < 30)
    return `Monopólio Imperial: importar ${res.name.toLowerCase()} exige relação 30+ com a imperatriz (atual ${Math.round(st.relation)}).`;
  const price = continentSellPrice(s, continentId, resId);
  const total = Math.round(price * qty);
  if (s.gold < total) return `Importar ${qty} de ${res.name.toLowerCase()} de ${def.name} pede ${total} ouro (${price}/unidade).`;
  s.gold -= total;
  s.shipments.push({ continentId, kind, resId, qty, gold: total, daysLeft: days, daysTotal: days });
  s.stats.decisions += 1;
  return `Encomendou ${qty} de ${res.name.toLowerCase()} de ${def.name} por ${total} ouro. Chega em ${days} dias.`;
}

export function sellGoods(s: GameState, resId: string, qty: number): string {
  const res = resourceById(resId);
  if (!res) return "Mercadoria inválida.";
  const have = Math.floor(s.goods[resId] ?? 0);
  const n = Math.min(qty, have);
  if (n <= 0) return `Sem ${res.name.toLowerCase()} no armazém.`;
  const gain = Math.round(marketPrice(s, resId) * n * (buildingCount(s, "mercado") > 0 ? 1.15 : 1));
  s.goods[resId] = (s.goods[resId] ?? 0) - n;
  s.gold += gain;
  s.seasonStats.goldIn += gain;
  s.stats.goodsSoldGold += gain;
  return `Vendeu ${n} de ${res.name.toLowerCase()} no mercado por ${gain} ouro.`;
}

export function buyGoods(s: GameState, resId: string, qty: number): string {
  const res = resourceById(resId);
  if (!res) return "Mercadoria inválida.";
  const viaRoute = CONTINENTS.some((c) => s.continents[c.id]?.route && c.exports.some((e) => e.res === resId));
  const localOnly = ["especiarias", "seda"].includes(resId);
  if (localOnly && !viaRoute)
    return `${res.name} só chega por rota comercial: abra rota com quem exporta (${res.source.toLowerCase()}).`;
  const total = Math.round(marketBuyPrice(s, resId) * qty);
  if (s.gold < total) return `Comprar ${qty} de ${res.name.toLowerCase()} pede ${total} ouro.`;
  s.gold -= total;
  addGood(s, resId, qty);
  return `Comprou ${qty} de ${res.name.toLowerCase()} por ${total} ouro.`;
}

export function continentDiplomacy(s: GameState, continentId: string, action: string): string {
  const def = continentById(continentId);
  const st = s.continents[continentId];
  if (!def || !st) return "Continente inválido.";
  s.stats.decisions += 1;
  if (action === "presente") {
    if (s.gold < 60) return "Presente diplomático custa 60 ouro.";
    s.gold -= 60;
    st.relation = clamp(st.relation + 12, -100, 100);
    return `Presentes enviados a ${def.ruler}. Relação com ${def.name}: ${Math.round(st.relation)}.`;
  }
  if (action === "embaixada") {
    if (!st.route) return "Abra a rota primeiro: embaixada sem navio não se sustenta.";
    if (s.gold < 110) return "Fundar embaixada custa 110 ouro.";
    s.gold -= 110;
    st.relation = clamp(st.relation + 16, -100, 100);
    st.stability = clamp(st.stability + 3, 12, 96);
    chronicle(s, `Fundou embaixada em ${def.capital}, capital de ${def.name}.`, "corte");
    return `Embaixada fundada em ${def.capital}. Relação com ${def.name}: ${Math.round(st.relation)}.`;
  }
  if (action === "espionar") {
    if (s.gold < 45) return "Espionagem custa 45 ouro em subornos.";
    s.gold -= 45;
    const roll = rand(s);
    if (roll < 0.25) {
      st.relation = clamp(st.relation - 14, -100, 100);
      return `Seu espião foi descoberto em ${def.capital}! Relação caiu para ${Math.round(st.relation)}.`;
    }
    const demand = def.demands[0];
    const mood = st.stability > 70 ? "estável e comprando caro" : st.stability < 40 ? "em crise, preços no chão" : "em equilíbrio";
    return `Relatório dos espiões: ${def.name} está ${mood} (estabilidade ${Math.round(st.stability)}, riqueza ${Math.round(st.wealth)}).${demand ? ` Pagam ${continentBuyPrice(s, continentId, demand.res)} ouro por ${resourceById(demand.res)?.name.toLowerCase()}.` : ""}`;
  }
  return "Ação desconhecida.";
}

export function talkNpc(s: GameState, continentId: string, npcId: string): string {
  const def = continentById(continentId);
  const st = s.continents[continentId];
  const npc = def?.npcs.find((n) => n.id === npcId);
  if (!def || !st || !npc) return "Pessoa inválida.";
  const last = s.npcTalkDay[npcId] ?? -999;
  if (s.totalDays - last < 10) return `${npc.name} está ocupado(a). Volte a conversar em alguns dias.`;
  s.npcTalkDay[npcId] = s.totalDays;
  st.relation = clamp(st.relation + 2, -100, 100);
  const demand = def.demands[Math.floor(rand(s) * def.demands.length)];
  const exp = def.exports[Math.floor(rand(s) * def.exports.length)];
  const rumors = [
    demand ? `“Traga ${resourceById(demand.res)?.name.toLowerCase()}: aqui pagamos ${continentBuyPrice(s, continentId, demand.res)} ouro por unidade e ainda agradecemos.”` : "",
    exp ? `“Nosso ${resourceById(exp.res)?.name.toLowerCase()} sai por ${continentSellPrice(s, continentId, exp.res)} ouro. Quem importa cedo, lucra.”` : "",
    st.stability < 45
      ? `“Os tempos estão duros em ${def.capital}. Quem trouxer mercadoria agora ganha amigos para sempre.”`
      : `“${def.capital} prospera. É uma boa estação para comerciar conosco.”`,
    `“Lembre-se da nossa regra: ${def.ruleName.toLowerCase()}. Quem respeita, lucra.”`,
  ].filter(Boolean);
  const rumor = rumors[Math.floor(rand(s) * rumors.length)] ?? "";
  return `${npc.name} (${npc.role}): ${rumor}`;
}

export function hireSpecialist(s: GameState, continentId: string, npcId: string): string {
  const def = continentById(continentId);
  const st = s.continents[continentId];
  const npc = def?.npcs.find((n) => n.id === npcId);
  if (!def || !st || !npc) return "Pessoa inválida.";
  if (!npc.hireCost) return `${npc.name} não deixa ${def.name}: governa por lá. Converse e negocie.`;
  if (s.specialists.includes(npcId)) return `${npc.name} já trabalha para a coroa.`;
  if (!st.route) return `Abra a rota para ${def.name} antes de contratar gente de lá.`;
  if (st.relation < 5) return `${npc.name} só aceita servir a quem ${def.name} respeita (relação 5+, atual ${Math.round(st.relation)}).`;
  if (s.gold < npc.hireCost) return `Contratar ${npc.name} pede ${npc.hireCost} ouro.`;
  s.gold -= npc.hireCost;
  s.specialists.push(npcId);
  s.stats.decisions += 1;
  chronicle(s, `${npc.name}, ${npc.role.toLowerCase()} de ${def.name}, entrou para o serviço da coroa.`, "reino");
  return `${npc.name} agora serve à coroa: ${npc.bonus}.`;
}

export function forecast(s: GameState): string {
  const next = SEASONS[(s.season + 1) % 4];
  const left = SEASON_DAYS - s.day;
  if (s.threat) return `${threatById(s.threat.id)?.name} chegam em ${s.threat.daysLeft} dias (força ${s.threat.strength})`;
  if (s.heatwaveDays > 0) return `Onda de calor: ${s.heatwaveDays} dias de sol brutal`;
  if (s.season === 0) return `Verão em ${left}d: prepare água para os campos`;
  if (s.season === 1) return `Outono em ${left}d: colheita e preço do grão`;
  if (s.season === 2) return `Inverno em ${left}d: encha celeiro, Cisterna e lenha`;
  return `${next} em ${left}d: separe sementes e braços`;
}

export { ANIMALS, CONTINENTS, CROPS, LAWS, OBJECTIVES, REGIONS, RESOURCES, SEASONS, SEASON_DAYS, TECHS, THREATS };

// Resumo econômico honesto para o jogador gerenciar: o que entra, o que sai,
// quanto tempo o estoque dura. Sem números mágicos escondidos.
export interface EconomySummary {
  foodPerDay: number; foodDays: number; goldPerDay: number;
  woodPerDay: number; stonePerDay: number; upkeepPerDay: number;
  housingFree: number; workforceIdle: number;
}
export function economySummary(s: GameState): EconomySummary {
  const prodMult = (hasLaw(s, "jornada") ? 1.25 : 1) * (buildingCount(s, "oficina") > 0 ? 1.15 : 1);
  const rationMult = [1.25, 1, 0.72][s.ration] ?? 1;
  const foodUse = (s.pop * FOOD_PER_POP_DAY * rationMult + s.soldiers * 0.045) *
    (buildingCount(s, "padaria") > 0 ? 0.85 : 1) + (hasLaw(s, "sopa") ? 2.2 : 0);
  let herdFood = 0, feed = 0;
  for (const def of ANIMALS) {
    const c = s.herds[def.id] ?? 0;
    herdFood += c * def.dailyFood;
    feed += c * def.feed;
  }
  const fish = s.jobs.pescadores * 0.34 * (buildingCount(s, "porto") > 0 ? 1.4 : 1)
    * (0.45 + 0.55 * (s.fishStock ?? 0.9)) * (s.season === 3 ? 0.7 : 1);
  const surplus = clamp((s.food - s.pop * 1.4) / Math.max(60, s.pop * 2), 0, 1) * 0.7 +
    clamp(goodsTotal(s) / 160, 0, 1) * 0.5;
  const goldIn = buildingCount(s, "mercado") > 0
    ? s.jobs.comerciantes * 0.19 * clamp(surplus, 0.06, 1.15) *
      (buildingCount(s, "porto") > 0 ? 1.45 : 1)
    : 0;
  const upkeep = s.soldiers * 0.14 +
    s.buildings.filter((b) => b.built >= 1).length * (0.05 + (s.tier ?? 0) * 0.075) +
    s.pop * 0.003 * (s.tier ?? 0) +
    (s.jobs.escribas + s.jobs.sacerdotes) * 0.09;
  return {
    foodPerDay: herdFood + fish - feed - foodUse,
    foodDays: s.food / Math.max(0.1, foodUse),
    goldPerDay: goldIn - upkeep,
    woodPerDay: (extractionDemand(s).madeira.active
      ? s.jobs.lenhadores * 0.92 * prodMult * toolSpeedMult(s, "machado", s.jobs.lenhadores) * (0.35 + clamp((s.forest ?? 80) / 100, 0.12, 1) * 0.65)
      : 0) - (s.season === 3 ? s.pop * 0.028 : 0),
    stonePerDay: extractionDemand(s).pedra.active
      ? s.jobs.mineiros * 0.7 * 0.55 * prodMult * toolSpeedMult(s, "picareta", s.jobs.mineiros)
      : 0,
    upkeepPerDay: upkeep,
    housingFree: housingCap(s) - s.pop,
    workforceIdle: idleWorkers(s),
  };
}

// ------------------------------------------------------- camadas do mapa
// Fertilidade, cobertura de serviços e felicidade por bairro: os mesmos
// números que a camada desenha são os que o painel de clique explica e os
// que pesam na felicidade da família — nada de enfeite sem regra atrás.
export function fertilityAt(x: number, y: number): number {
  const terrain = terrainAt(x, y);
  const c = climateAt(x, y);
  let f = SOIL_BY_TERRAIN[terrain];
  f += (c.hum - 0.5) * 0.22; // umidade da seed manda no chão
  f -= Math.abs(c.temp - 0.14) * 0.16; // nem forno, nem gelo
  f -= clamp((c.elev - 22) / 90, 0, 0.22); // encosta alta é terra magra
  if (c.distWater < 110) f += 0.13 * (1 - c.distWater / 110); // várzea e margem
  if (c.distRiver < 90) f += 0.07 * (1 - c.distRiver / 90);
  const oasisD = Math.hypot(x - WORLD.oasis.x, y - WORLD.oasis.y);
  if (terrain === "deserto" && oasisD < 90) f += 0.22 * (1 - oasisD / 90); // oásis da seed
  return clamp(f, 0.18, 1);
}
export const fertilityLabel = (f: number) =>
  f >= 0.82 ? "terra gorda" : f >= 0.68 ? "terra boa" : f >= 0.52 ? "terra média" : "terra magra";

export type CoverageKind = "poco" | "mercado" | "templo";
export const COVERAGE_RADIUS: Record<CoverageKind, number> = { poco: 165, mercado: 230, templo: 250 };
export const COVERAGE_LABELS: Record<CoverageKind, string> = {
  poco: "Água (poço e Cisterna)", mercado: "Mercado", templo: "Templo do Sol",
};
export interface CoverageSource { kind: CoverageKind; x: number; y: number; r: number; name: string }
export function coverageSources(s: GameState): CoverageSource[] {
  const out: CoverageSource[] = [
    { kind: "poco", x: CAPITAL.x, y: CAPITAL.y, r: 185, name: "Grande Cisterna" },
  ];
  for (const b of s.buildings) {
    if (b.built < 1) continue;
    if (b.type === "poco" || b.type === "mercado" || b.type === "templo") {
      out.push({
        kind: b.type, x: b.x, y: b.y, r: COVERAGE_RADIUS[b.type],
        name: buildingById(b.type)?.name ?? b.type,
      });
    }
  }
  return out;
}
export function coverageAt(s: GameState, x: number, y: number): Record<CoverageKind, boolean> {
  const out: Record<CoverageKind, boolean> = { poco: false, mercado: false, templo: false };
  for (const src of coverageSources(s)) {
    if (Math.hypot(x - src.x, y - src.y) <= src.r) out[src.kind] = true;
  }
  return out;
}
// O que falta para esta casa viver bem — a lista que o clique mostra.
export function houseNeeds(s: GameState, b: BuildingState): string[] {
  const needs: string[] = [];
  const cov = coverageAt(s, b.x, b.y);
  if (!cov.poco) needs.push("Longe de poço e da Cisterna: buscar água vira viagem. Um poço por perto resolve.");
  if (s.tier >= 1 && !cov.mercado) needs.push("Fora do alcance do mercado: a família compra caro e vende mal.");
  if (s.tier >= 2 && !cov.templo) needs.push("Longe do Templo do Sol: a fé e o consolo ficam distantes.");
  if (!buildingNearRoad(s, b.x, b.y)) needs.push("Sem estrada na porta: notícias, carroças e comércio não chegam aqui.");
  const foodDays = s.food / Math.max(1, s.pop * FOOD_PER_POP_DAY);
  if (foodDays < 10) needs.push(`Despensa do reino magra: comida para só ${Math.floor(foodDays)} dias.`);
  if (s.pop > housingCap(s)) needs.push("Reino superlotado: a Casa Central abriga quem não tem casa, mas aperta. Mais casas aliviam.");
  return needs;
}
export function fieldNeeds(s: GameState, f: FieldState): string[] {
  const needs: string[] = [];
  if (f.soil < 0.45) needs.push("Solo fraco: pousio, legumes, pastagem ou estrume devolvem a força.");
  if ((f.fatigue ?? 0) >= 0.45) {
    needs.push(`${fatigueLabel(f.fatigue ?? 0)} (fadiga ${Math.round((f.fatigue ?? 0) * 100)}%): rendimento cai ${Math.round((f.fatigue ?? 0) * 35)}%. Rode a cultura, plante legumes/pastagem, adube ou deixe em pousio uma estação.`);
  }
  if ((f.pest ?? 0) >= 0.2) {
    needs.push(`${pestLabel(f.pest ?? 0)} (${Math.round((f.pest ?? 0) * 100)}%): espantalho e colmeia por perto espantam; rotação e pousio quebram o ciclo.`);
  }
  if (!isSupplied(s, f.x + f.w / 2, f.y + f.h / 2))
    needs.push("Campo fora da rede de abastecimento: ligue uma estrada à Casa Central ou construa um pátio no caminho para a colheita sair sem sofrimento.");
  else if (!fieldNearRoad(s, f)) needs.push("Longe de estrada: uma estrada encostada rende +8% na colheita.");
  const moisture = f.moisture ?? 0.55;
  if (f.stage === "crescendo" && moisture < 0.2)
    needs.push(`Solo ${moistureLabel(moisture)} (${Math.round(moisture * 100)}%): crescimento travado. Agricultores regam de balde se houver poço perto ou chuva guardada; irrigação e canais resolvem de vez.`);
  else if (f.stage === "crescendo" && moisture > 0.88)
    needs.push("Solo encharcado: raiz afoga e doença adora. Espere secar um pouco antes de regar de novo.");
  if (f.stage === "crescendo" && f.health < 0.65 && !f.irrigated)
    needs.push("Cultura sofrendo: irrigue com a Cisterna ou construa canais.");
  if ((f.stage === "plantando" || f.stage === "colhendo") && s.jobs.agricultores < 3)
    needs.push("Poucos agricultores para o tamanho do campo: designe mais na aba Reino.");
  if (f.stage === "vazio" && s.seeds < 10) needs.push("Sementes quase acabando: colha ou compre antes de semear.");
  return needs;
}
export function buildingNeeds(s: GameState, b: BuildingState): string[] {
  const needs: string[] = [];
  if (b.built < 1) {
    if (b.paused) needs.push("Obra pausada por você: retome quando quiser, os construtores estão nas outras.");
    else if (s.jobs.construtores < 1) needs.push("Obra parada: nenhum construtor designado (aba Reino).");
    else if (s.centralUpgrade) needs.push("Metade dos construtores está na ampliação da Casa Central: esta obra anda mais devagar.");
    if (b.priority && !b.paused) needs.push("Obra prioritária: recebe o triplo de construtores da fila.");
    return needs;
  }
  const jobByBuilding: Record<string, JobId> = {
    mercado: "comerciantes", templo: "sacerdotes", biblioteca: "escribas",
    lenhadora: "lenhadores", pedreira: "mineiros", curral: "vaqueiros",
  };
  const job = jobByBuilding[b.type];
  if (job && s.jobs[job] < 1) needs.push(`Sem ${JOB_LABELS[job].toLowerCase()} designados: a obra existe, mas ninguém trabalha nela.`);
  const supply = supplyStatus(s, b.x, b.y);
  if (!supply.ok)
    needs.push("Fora da rede de abastecimento: bônus de produção não conta aqui. Desenhe estrada ligada à Casa Central ou construa um pátio abastecido no caminho (camada Logística, tecla L).");
  else if (!buildingNearRoad(s, b.x, b.y)) needs.push(`Abastecida ${supply.via}, sem estrada encostada: tudo chega e sai a pé, mais devagar.`);
  if (b.type === "poco") {
    if (wellFrozen(s, b)) needs.push("Poço congelado na geada: quebre o gelo ou cubra o poço (botões aqui embaixo).");
    else needs.push(`Vazão de hoje: ${wellFlow(s, b).toFixed(2)} água/dia (bioma, estação e ${s.dryDays ?? 0} dias de seca mandam). Fila de balde curta: quem mora no alcance busca água aqui.`);
    if (!b.covered) needs.push("Poço descoberto: no inverno rigoroso o gelo tranca o balde.");
  }
  if (b.type === "barril-chuva" || b.type === "cisterna-chuva") {
    needs.push(`Reserva de chuva do reino: ${Math.floor(s.rainReserve ?? 0)}/${rainReserveCap(s)}. Enche quando chove e segura o povo na seca.`);
  }
  if (b.type === "patio") {
    needs.push(supply.ok
      ? `Pátio abastecido: raio de ${DEPOT_SUPPLY_RADIUS.patio} passos ao redor dispensa estrada para obra e extração. Carrinho perto, carroça na estrada.`
      : "Pátio sem ligação: ele só vira depósito quando uma estrada conectada encosta nele (ou dentro do raio da Casa Central).");
  }
  if (b.type === "colmeia") needs.push("Abelhas polinizam os campos próximos: saúde e colheita sobem no entorno.");
  if (b.type === "casa" && s.season === 1 && (s.forest ?? 80) > 55)
    needs.push("Sombra da mata refresca a casa neste verão: esperança agradece.");
  if (b.type === "celeiro" && s.food > foodCap(s) * 0.92) needs.push("Celeiro quase cheio: excedente pode se perder. Venda ou construa outro.");
  if (b.type === "armazem" && s.wood > storageCap(s) * 0.92) needs.push("Armazém quase cheio de madeira: use, venda ou amplie o estoque.");
  return needs;
}
