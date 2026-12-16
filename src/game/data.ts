// Dados do mundo de Maloria: culturas, construções, leis,
// tecnologias, vizinhos e o banco de eventos de corte.
import {
  SEA_LEVEL, biomeFromClimate,
  climateAt as generatedClimateAt, riverAt as generatedRiverAt,
  type Biome as GeneratedBiome,
} from "./worldgen";

export const SEASONS = ["Primavera", "Verão", "Outono", "Inverno"] as const;
export const SEASON_DAYS = 30;
// Tamanhos de mundo estilo Terraria, escolhidos na fundação: Pequeno,
// Médio e Grande. O continente conhecido (1400×980, coordenadas internas
// do jogo) é o mesmo nos três; o que muda é a largura das terras de
// fronteira ao redor dele — no Grande há 2,3× a área do Médio, reinos e
// regiões nascem mais longe e a ilha final fica muito mais isolada.
// WORLD_W/H é o tamanho total; WORLD_OX/OY é onde o continente começa
// dentro dele. São mutáveis porque o tamanho ativo troca com o reino em
// cena (prévia da fundação, save carregado); quem importa lê o valor
// vivo. Save antigo, sem tamanho gravado, é o Médio de sempre — mesmas
// coordenadas, mesmas obras, mesmo mapa.
export const CORE_W = 1400;
export const CORE_H = 980;
// Tamanhos novos (fundação): cada degrau subiu um patamar — o Pequeno de
// hoje é o Médio de ontem, o Médio é o Grande de ontem e o Grande é um
// continente de verdade (6200×4340, 2,3× a área do Médio novo). Save de
// antes da mudança guarda o tamanho legado com as dimensões exatas de
// quando nasceu: posição, obras, estradas e exploração não mudam.
export type WorldSizeId =
  | "pequeno" | "medio" | "grande"
  | "pequeno-legado" | "medio-legado" | "grande-legado";
export interface WorldSizeDef {
  id: WorldSizeId; label: string; desc: string;
  width: number; height: number; ox: number; oy: number;
  spread: number; // espalha reinos/regiões/ameaças a partir do centro
  neighborCount: number; // reinos continentais neste tamanho (+ Ilha Longínqua)
  regionCount: number; // regiões fundáveis no continente (+ Ilha Longínqua)
  legacy?: boolean;
}
export const WORLD_SIZES: WorldSizeDef[] = [
  {
    id: "pequeno", label: "Pequeno",
    desc: "Vale generoso: 4 reinos e 4 regiões no continente, tudo ao alcance de estrada curta (+ Ilha Longínqua no fim)",
    width: 2700, height: 1890, ox: 650, oy: 455, spread: 1, neighborCount: 4, regionCount: 4,
  },
  {
    id: "medio", label: "Médio",
    desc: "Continente vasto: 6 reinos e 5 regiões, viagens longas e a ilha bem longe no mar (+ Ilha Longínqua no fim)",
    width: 4100, height: 2860, ox: 1350, oy: 940, spread: 1.52, neighborCount: 6, regionCount: 5,
  },
  {
    id: "grande", label: "Grande",
    desc: "Mundo imenso: 8 reinos e 7 regiões, fronteiras a dias de estrada, rios e ruínas por descobrir (+ Ilha Longínqua no fim)",
    width: 6200, height: 4340, ox: 2400, oy: 1680, spread: 2.3, neighborCount: 8, regionCount: 7,
  },
];
export const LEGACY_WORLD_SIZES: WorldSizeDef[] = [
  {
    id: "pequeno-legado", label: "Pequeno", legacy: true,
    desc: "Mundo fundado antes da expansão, nas dimensões de nascimento",
    width: 2000, height: 1400, ox: 300, oy: 210, spread: 0.72, neighborCount: 8, regionCount: 7,
  },
  {
    id: "medio-legado", label: "Médio", legacy: true,
    desc: "Mundo fundado antes da expansão, nas dimensões de nascimento",
    width: 2700, height: 1890, ox: 650, oy: 455, spread: 1, neighborCount: 8, regionCount: 7,
  },
  {
    id: "grande-legado", label: "Grande", legacy: true,
    desc: "Mundo fundado antes da expansão, nas dimensões de nascimento",
    width: 4100, height: 2860, ox: 1350, oy: 940, spread: 1.52, neighborCount: 8, regionCount: 7,
  },
];
export const ALL_WORLD_SIZES: WorldSizeDef[] = [...WORLD_SIZES, ...LEGACY_WORLD_SIZES];
// Save antigo sem tamanho gravado é o Médio legado — mesmo mapa de sempre.
export const worldSizeDef = (id: string | undefined): WorldSizeDef =>
  ALL_WORLD_SIZES.find((s) => s.id === id) ?? LEGACY_WORLD_SIZES[1]!;
// Área relativa ao Pequeno novo: manda em quanto conteúdo o mundo ganha
// (afluentes, picos, ruínas, coleta) sem mudar a densidade por chunk.
export const worldAreaK = (def: WorldSizeDef = WORLD_SIZE): number =>
  (def.width * def.height) / (2700 * 1890);
export let WORLD_SIZE: WorldSizeDef = LEGACY_WORLD_SIZES[1]!;
export let WORLD_OX = WORLD_SIZE.ox;
export let WORLD_OY = WORLD_SIZE.oy;
export let WORLD_W = WORLD_SIZE.width;
export let WORLD_H = WORLD_SIZE.height;
// Troca o tamanho ativo. Só a geração/aplicação de mundo chama isto —
// o resto do jogo lê WORLD_W/H/OX/OY como sempre leu.
export function setWorldSize(id: WorldSizeId): WorldSizeDef {
  WORLD_SIZE = worldSizeDef(id);
  WORLD_OX = WORLD_SIZE.ox;
  WORLD_OY = WORLD_SIZE.oy;
  WORLD_W = WORLD_SIZE.width;
  WORLD_H = WORLD_SIZE.height;
  GRID_COLS = WORLD_W / GRID_CELL;
  GRID_ROWS = WORLD_H / GRID_CELL;
  return WORLD_SIZE;
}
export const CAPITAL = { x: 700, y: 470 };

// ------------------------------------------------------------ geografia
// Fonte única da água e do terreno: motor (custo de ponte, onde pode
// construir), renderizador (desenho) e interface leem daqui — nunca
// divergem. Por baixo, o mundo é uma GRADE de células de 10 unidades
// (230×161) gerada da seed: elevação, temperatura, umidade, bioma e água
// de cada célula. Consultar terreno/água é olhar uma célula — O(1), sem
// varrer rio nem elipse a cada pergunta (era um dos travamentos).
export const RIVERS: [number, number][][] = [
  // rio do leste, do norte ao mar
  [[1090, 8], [1000, 110], [930, 240], [890, 380], [868, 520], [822, 670], [768, 800], [728, 905], [714, 962]],
  // rio do oeste
  [[445, 20], [425, 140], [412, 255], [406, 385], [402, 525], [408, 665], [432, 795], [468, 905], [484, 962]],
  // continuações para a fronteira norte (coordenadas do continente)
  [[470, -325], [452, -195], [445, 20], [442, 54]],
  [[1130, -325], [1110, -175], [1090, 8], [1082, 44]],
];
export const LAKE = { x: 330, y: 255, rx: 64, ry: 42 };
export let SEA_Y = 862; // linha média da costa (a seed desenha baías e penínsulas)

export const GRID_CELL = 10;
export let GRID_COLS = WORLD_W / GRID_CELL; // 270 / 410 / 620 conforme o tamanho
export let GRID_ROWS = WORLD_H / GRID_CELL; // 189 / 286 / 434
// água da célula: 0 terra, 1 mar, 2 lago/oásis, 3 rio
export interface WorldGrid {
  elev: Float32Array;   // metros sobre o nível do mar (negativo = fundo)
  temp: Float32Array;   // -1 (gelado) a 1 (forno)
  hum: Float32Array;    // 0 (seco) a 1 (encharcado)
  biome: Uint8Array;    // índice em BIOMES
  water: Uint8Array;
  distWater: Uint8Array; // células até a água mais perto (teto 40)
  distRiver: Uint8Array; // células até o rio mais perto (teto 40)
}

// Biomas de exibição (o mapa que se vê) e o terreno de regra de cada um
// (o que a agricultura e as obras entendem). Como no Minecraft, o bioma
// nasce do cruzamento de temperatura × umidade × elevação — a tabela
// abaixo é só o nome, a cor e a tradução para a regra.
export type BiomeId =
  | "oceano" | "praia" | "rio" | "lago" | "delta" | "pradaria" | "floresta"
  | "floresta-antiga" | "taiga" | "selva" | "savana" | "deserto" | "pantano"
  | "colinas" | "montanha" | "picos-gelados" | "tundra";
export interface BiomeDef { id: BiomeId; name: string; color: string; terrain: TerrainId }
export const BIOMES: BiomeDef[] = [
  { id: "oceano", name: "Mar do Sul", color: "#4f8f9a", terrain: "costa" },
  { id: "praia", name: "Praia", color: "#ecd9ac", terrain: "costa" },
  { id: "rio", name: "Rio", color: "#63b3b8", terrain: "delta" },
  { id: "lago", name: "Lago", color: "#6fb6b4", terrain: "delta" },
  { id: "delta", name: "Delta fértil", color: "#9dbb6e", terrain: "delta" },
  { id: "pradaria", name: "Pradaria", color: "#a9bf72", terrain: "planicie" },
  { id: "floresta", name: "Floresta", color: "#6d9455", terrain: "floresta" },
  { id: "floresta-antiga", name: "Floresta antiga", color: "#527a48", terrain: "floresta" },
  { id: "taiga", name: "Taiga", color: "#5f8570", terrain: "floresta" },
  { id: "selva", name: "Selva úmida", color: "#5c8f57", terrain: "floresta" },
  { id: "savana", name: "Savana dourada", color: "#d9be7d", terrain: "planicie" },
  { id: "deserto", name: "Deserto de Sal", color: "#ecd3a0", terrain: "deserto" },
  { id: "pantano", name: "Pântano de Névoa", color: "#8ba06e", terrain: "pantano" },
  { id: "colinas", name: "Colinas", color: "#97b96a", terrain: "colina" },
  { id: "montanha", name: "Montanha", color: "#b3a58c", terrain: "montanha" },
  { id: "picos-gelados", name: "Picos gelados", color: "#f0ead8", terrain: "montanha" },
  { id: "tundra", name: "Tundra", color: "#bcc0a4", terrain: "colina" },
];
export const BIOME_INDEX = Object.fromEntries(BIOMES.map((b, i) => [b.id, i])) as Record<BiomeId, number>;

// Célula da grade sob um ponto (coordenadas do continente). Fora do mundo,
// prende na borda: quem pergunta nunca recebe buraco.
export function gridIndexAt(x: number, y: number): number {
  const cx = Math.max(0, Math.min(GRID_COLS - 1, Math.floor((x + WORLD_OX) / GRID_CELL)));
  const cy = Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((y + WORLD_OY) / GRID_CELL)));
  return cy * GRID_COLS + cx;
}
export const cellCenter = (idx: number): { x: number; y: number } => ({
  x: (idx % GRID_COLS) * GRID_CELL - WORLD_OX + GRID_CELL / 2,
  y: Math.floor(idx / GRID_COLS) * GRID_CELL - WORLD_OY + GRID_CELL / 2,
});

// ------------------------------------------------ mundo aberto gerado
// O continente inicial continua sendo a grade fixa da seed (WORLD.grid).
// Fora do retângulo dele, quem responde é o worldgen determinístico por
// chunk (mesma seed = mesmo terreno, sem guardar nada no save): bioma,
// rio, montanha e oceano nascem da função pura, célula a célula de 10
// unidades — a mesma resolução da grade inicial, então regra, desenho
// (Canvas/Pixi), pathfinding e custo de ponte leem UMA fonte só e nunca
// divergem na fronteira. Cache pequeno com teto: explorar para sempre
// não cresce a memória; célula despejada é regerada igual.
export const outsideInitialContinent = (x: number, y: number): boolean =>
  x < -WORLD_OX || y < -WORLD_OY
  || x >= WORLD_W - WORLD_OX || y >= WORLD_H - WORLD_OY;

export interface GeneratedCell {
  biome: GeneratedBiome; // bioma do worldgen
  displayBiome: BiomeId; // bioma de exibição/regra do jogo
  elev: number; moisture: number; temp: number; // 0..1 (worldgen)
  river: boolean; sea: boolean; water: boolean;
}
const GENERATED_BIOME_DISPLAY: Record<GeneratedBiome, BiomeId> = {
  planicie: "pradaria", floresta: "floresta", pantano: "pantano",
  deserto: "deserto", tundra: "tundra", montanha: "montanha",
  costa: "praia", oceano: "oceano",
};
const generatedCellCache = new Map<string, GeneratedCell>();
const GENERATED_CELL_CACHE_CAP = 16384;
export function generatedCellAt(x: number, y: number): GeneratedCell {
  // célula de 10 no espaço com offset (o mesmo espaço dos chunks):
  // amostrar o centro faz a célula inteira ter um bioma só, em bloco.
  const gx = Math.floor((x + WORLD_OX) / GRID_CELL);
  const gy = Math.floor((y + WORLD_OY) / GRID_CELL);
  const seed = WORLD.seedText;
  const key = `${seed}|${WORLD_OX},${WORLD_OY}|${gx},${gy}`;
  const hit = generatedCellCache.get(key);
  if (hit) return hit;
  const cx = gx * GRID_CELL + GRID_CELL / 2;
  const cy = gy * GRID_CELL + GRID_CELL / 2;
  const climate = generatedClimateAt(seed, cx, cy);
  const biome = biomeFromClimate(climate);
  const sea = biome === "oceano";
  const river = !sea && biome !== "montanha" && generatedRiverAt(seed, cx, cy);
  const displayBiome: BiomeId = river ? "rio"
    : biome === "montanha" && climate.elev >= 0.86 ? "picos-gelados"
    : GENERATED_BIOME_DISPLAY[biome];
  const cell: GeneratedCell = {
    biome, displayBiome,
    elev: climate.elev, moisture: climate.moisture, temp: climate.temp,
    river, sea, water: sea || river,
  };
  if (generatedCellCache.size >= GENERATED_CELL_CACHE_CAP) {
    // despeja a metade mais antiga (Map itera em ordem de inserção)
    let drop = GENERATED_CELL_CACHE_CAP / 2;
    for (const k of generatedCellCache.keys()) {
      if (drop-- <= 0) break;
      generatedCellCache.delete(k);
    }
  }
  generatedCellCache.set(key, cell);
  return cell;
}
// Distância aproximada até água/rio gerado: anéis crescentes sobre as
// células (com cache). Teto de 400 = "longe", como o teto da grade.
function generatedDistTo(x: number, y: number, riverOnly: boolean): number {
  const here = generatedCellAt(x, y);
  if (riverOnly ? here.river : here.water) return 0;
  for (let r = 30; r <= 400; r += 30) {
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const px = x + Math.cos(ang) * r, py = y + Math.sin(ang) * r;
      const cell = outsideInitialContinent(px, py)
        ? generatedCellAt(px, py) : null;
      const wet = cell ? (riverOnly ? cell.river : cell.water)
        : riverOnly ? WORLD.grid.water[gridIndexAt(px, py)] === 3
        : (WORLD.grid.water[gridIndexAt(px, py)] ?? 0) > 0;
      if (wet) return r;
    }
  }
  return 400;
}

// Terreno de regra e bioma de exibição de um ponto — a mesma grade que o
// mapa desenha é a que vale na regra. Fora do continente inicial, o
// bioma gerado do chunk (worldgen) traduzido para a tabela do jogo.
export function biomeAt(x: number, y: number): TerrainId {
  return biomeInfoAt(x, y).terrain;
}
export function biomeInfoAt(x: number, y: number): BiomeDef {
  if (outsideInitialContinent(x, y)) {
    return BIOMES[BIOME_INDEX[generatedCellAt(x, y).displayBiome]] ?? BIOMES[5]!;
  }
  return BIOMES[WORLD.grid.biome[gridIndexAt(x, y)] ?? 5] ?? BIOMES[5]!;
}
export function elevationAt(x: number, y: number): number {
  if (outsideInitialContinent(x, y)) {
    return Math.round((generatedCellAt(x, y).elev - SEA_LEVEL) * 220);
  }
  return WORLD.grid.elev[gridIndexAt(x, y)] ?? 0;
}
export interface Climate { temp: number; hum: number; elev: number; distWater: number; distRiver: number }
export function climateAt(x: number, y: number): Climate {
  if (outsideInitialContinent(x, y)) {
    const cell = generatedCellAt(x, y);
    return {
      temp: cell.temp * 2 - 1, hum: cell.moisture,
      elev: Math.round((cell.elev - SEA_LEVEL) * 220),
      distWater: generatedDistTo(x, y, false),
      distRiver: generatedDistTo(x, y, true),
    };
  }
  const g = WORLD.grid;
  const i = gridIndexAt(x, y);
  return {
    temp: g.temp[i] ?? 0, hum: g.hum[i] ?? 0.5, elev: g.elev[i] ?? 0,
    distWater: (g.distWater[i] ?? 40) * GRID_CELL,
    distRiver: (g.distRiver[i] ?? 40) * GRID_CELL,
  };
}
export function distToRiver(x: number, y: number): number {
  if (outsideInitialContinent(x, y)) return generatedDistTo(x, y, true);
  return (WORLD.grid.distRiver[gridIndexAt(x, y)] ?? 40) * GRID_CELL;
}
export const inLake = (x: number, y: number, pad = 0) =>
  !outsideInitialContinent(x, y)
  && ((x - LAKE.x) / (LAKE.rx + pad)) ** 2 + ((y - LAKE.y) / (LAKE.ry + pad)) ** 2 < 1;
export const isSeaAt = (x: number, y: number) => outsideInitialContinent(x, y)
  ? generatedCellAt(x, y).sea
  : WORLD.grid.water[gridIndexAt(x, y)] === 1;
// Água de verdade (mar, lago, oásis ou leito do rio). pad alarga a margem.
export function isWaterAt(x: number, y: number, pad = 0): boolean {
  if (outsideInitialContinent(x, y)) {
    if (generatedCellAt(x, y).water) return true;
    if (pad <= 0) return false;
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      if (isWaterAt(x + Math.cos(ang) * pad, y + Math.sin(ang) * pad)) return true;
    }
    return false;
  }
  const g = WORLD.grid;
  const i = gridIndexAt(x, y);
  if ((g.water[i] ?? 0) > 0) return true;
  return pad > 0 && (g.distWater[i] ?? 40) * GRID_CELL <= pad;
}

export interface PathRun { water: boolean; sea: boolean; points: [number, number][]; length: number }
// Amostra um traço desenhado e separa trechos de terra e de água: é assim
// que uma estrada vira ponte exatamente onde cruza o rio.
export function pathRuns(points: [number, number][]): {
  runs: PathRun[]; length: number; waterLength: number; seaLength: number; crossings: number;
} {
  const sampled: [number, number][] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!, b = points[i + 1]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(seg / 5));
    for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
      sampled.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
    }
  }
  if (sampled.length === 0 && points.length > 0) sampled.push(points[0]!);
  const runs: PathRun[] = [];
  let length = 0, waterLength = 0, seaLength = 0;
  for (let i = 0; i + 1 < sampled.length; i++) {
    const a = sampled[i]!, b = sampled[i + 1]!;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const sea = isSeaAt(mx, my);
    const water = isWaterAt(mx, my);
    length += seg;
    if (water) waterLength += seg;
    if (sea) seaLength += seg;
    const last = runs[runs.length - 1];
    if (last && last.water === water && last.sea === sea) {
      last.points.push(b);
      last.length += seg;
    } else {
      runs.push({ water, sea, points: [a, b], length: seg });
    }
  }
  // travessia = trecho de água (sem mar) com tamanho de ponte, não um respingo
  const crossings = runs.filter((r) => r.water && !r.sea && r.length >= 12).length;
  return { runs, length, waterLength, seaLength, crossings };
}
// Fração de um retângulo coberta por água (campo/praça não entram no rio).
export function rectWaterShare(x: number, y: number, w: number, h: number): number {
  const nx = Math.max(2, Math.min(14, Math.round(w / 26)));
  const ny = Math.max(2, Math.min(12, Math.round(h / 26)));
  let wet = 0;
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      if (isWaterAt(x + (w * i) / nx, y + (h * j) / ny)) wet += 1;
    }
  }
  return wet / ((nx + 1) * (ny + 1));
}

export type Effects = Partial<{
  gold: number;
  food: number;
  wood: number;
  stone: number;
  iron: number;
  seeds: number;
  water: number;
  hope: number;
  discontent: number;
  pop: number;
  soldiers: number;
  relation: number;
  estrume: number;
}>;

// ------------------------------------------------------------------ regiões
export type TerrainId = "delta" | "planicie" | "colina" | "pantano" | "deserto" | "costa" | "montanha" | "floresta";
export const TERRAIN_LABELS: Record<TerrainId, string> = {
  delta: "Delta fértil", planicie: "Planície", colina: "Colinas", pantano: "Pântano",
  deserto: "Deserto", costa: "Costa", montanha: "Encosta de montanha", floresta: "Beira de floresta",
};

export interface RegionDef {
  id: string; name: string; desc: string; x: number; y: number;
  terrain: TerrainId;
  villageName: string; villageDesc: string;
  cost: { gold: number; wood: number; food: number };
  produces: string; // texto do que a aldeia entrega por dia
  governor: string; // NPC que governa a aldeia quando fundada
  custom: string; // regra/costume local da região
  good: string; // recurso do armazém que a aldeia produz
  island?: boolean; // última região: fica na ilha do mar, acessada por último
}
export const ISLAND_REGION_ID = "ilha";
export const ISLAND_NEIGHBOR_ID = "longinqua";
export const REGIONS: RegionDef[] = [
  { id: "floresta", name: "Floresta do Norte", desc: "Pinheiros e carvalhos antigos, caça farta e madeira para uma era de obras.", x: 255, y: 340, terrain: "floresta",
    villageName: "Aldeia dos Lenhadores", villageDesc: "Casas de troncos, serraria e caçadores que conhecem cada trilha.",
    cost: { gold: 145, wood: 40, food: 60 }, produces: "+3,2 madeira/dia e caça ocasional",
    governor: "Mestra lenhadora Bruna", custom: "Lei da mata: nenhuma árvore cai sem plantar duas mudas.", good: "mel" },
  { id: "lago", name: "Lago Espelho", desc: "Água calma que reflete o sol moribundo. Peixes, juncos e um silêncio sagrado.", x: 370, y: 345, terrain: "delta",
    villageName: "Aldeia dos Pescadores", villageDesc: "Redes, barcos de junco e peixe defumado para o inverno.",
    cost: { gold: 80, wood: 60, food: 40 }, produces: "+2,6 comida/dia de peixe",
    governor: "Velho pescador Anselmo", custom: "Costume do espelho: ninguém pesca na lua cheia, o lago descansa.", good: "sal" },
  { id: "pantano", name: "Pântano de Névoa", desc: "Águas rasas, arrozais naturais e ervas que só nascem na névoa.", x: 95, y: 358, terrain: "pantano",
    villageName: "Aldeia da Névoa", villageDesc: "Palafitas, arrozais e curandeiras respeitadas em três reinos.",
    cost: { gold: 70, wood: 70, food: 50 }, produces: "+1,8 comida/dia e ervas que valem ouro",
    governor: "Curandeira Mãe Névoa", custom: "Lei da névoa: doente de qualquer reino é tratado sem pagar.", good: "remedios" },
  { id: "montanha", name: "Montanhas Khar", desc: "Picos nevados, minas profundas e o vento mais frio do continente.", x: 1196, y: 138, terrain: "montanha",
    villageName: "Aldeia dos Mineiros", villageDesc: "Forjas acesas dia e noite e túneis que cantam com o vento.",
    cost: { gold: 110, wood: 60, food: 80 }, produces: "+1,6 pedra e +0,9 ferro/dia",
    governor: "Capataz Ferroada", custom: "Lei da picareta: quem acha gema divide metade com a aldeia.", good: "carvao" },
  { id: "planicie", name: "Planície Dourada", desc: "Capim alto até onde a vista alcança: terra de rebanhos e cavaleiros.", x: 1308, y: 238, terrain: "planicie",
    villageName: "Aldeia dos Cavaleiros", villageDesc: "Cercados imensos, cavalos velozes e vaqueiros lendários.",
    cost: { gold: 130, wood: 80, food: 70 }, produces: "+1,4 comida/dia e rebanhos mais férteis",
    governor: "Cavaleira Ysolde", custom: "Costume do galope: cavalo roubado se paga com três cavalos.", good: "couro" },
  { id: "oasis", name: "Oásis do Sal", desc: "Palmeiras, tâmaras e sal branco no meio do Deserto de Sal. Caravanas pagam caro por sombra.", x: 1336, y: 784, terrain: "deserto",
    villageName: "Aldeia do Oásis", villageDesc: "Tâmaras, sal e pouso para caravanas do deserto inteiro.",
    cost: { gold: 155, wood: 50, food: 60 }, produces: "+2,2 ouro/dia de sal e tâmaras",
    governor: "Xeque do Sal, Tamir", custom: "Lei da sombra: caravana nenhuma paga pela água do oásis.", good: "sal" },
  { id: "costa", name: "Costa das Marés", desc: "Praias longas, marés generosas e o cheiro de peixe e liberdade.", x: 992, y: 806, terrain: "costa",
    villageName: "Aldeia das Marés", villageDesc: "Barcos, salinas e faroleiros que vigiam piratas.",
    cost: { gold: 120, wood: 80, food: 50 }, produces: "+2 comida/dia e aviso de piratas",
    governor: "Faroleira Marina", custom: "Lei da maré: o farol nunca apaga, nem em guerra.", good: "ceramica" },
  { id: "ilha", name: "Ilha Longínqua", desc: "Uma ilha de verdade no meio do mar, longe da borda da terra firme: praia de areia clara, mata fechada e o castelo do último reino. Só se chega de navio, e só depois de dominar o continente.", x: 1632, y: 1174, terrain: "costa",
    villageName: "Aldeia do Farol Longínquo", villageDesc: "Casas de pedra e madeira de navio, redes de pesca e um farol que conversa com a costa em noites claras.",
    cost: { gold: 320, wood: 160, food: 140 }, produces: "+3,4 ouro/dia de pérolas, sal e peixe nobre",
    governor: "Capitã-faroleira Serena", custom: "Lei da maré alta: ninguém desembarca sem deixar uma história na taverna do porto.", good: "gemas", island: true },
];
export const regionById = (id: string): RegionDef | undefined => REGIONS.find((r) => r.id === id);

// ------------------------------------------------- recursos do armazém (20)
// Mercadorias que o reino produz, estoca, consome e vende — em casa e nos
// outros continentes. Preço-base por unidade; o mercado e cada continente
// pagam diferente conforme demanda, estabilidade e estação.
export interface ResourceDef {
  id: string; name: string; desc: string; basePrice: number;
  source: string; // de onde vem
  use: string; // para que serve
}
export const RESOURCES: ResourceDef[] = [
  { id: "sal", name: "Sal", desc: "Conserva carne e peixe e tempera a vida. No deserto, vale mais que ouro.", basePrice: 2, source: "Oásis, costa e lago", use: "Conservação e comércio" },
  { id: "vinho", name: "Vinho", desc: "Barris do vinhedo real: festa em casa, fortuna nos portos frios.", basePrice: 6, source: "Colheita de vinhedo", use: "Esperança e exportação" },
  { id: "azeite", name: "Azeite", desc: "Ouro líquido das oliveiras: tempera, ilumina lamparinas e não estraga.", basePrice: 5, source: "Olival e girassol", use: "Cozinha, luz e comércio" },
  { id: "tecido", name: "Tecido fino", desc: "Algodão e lã tecidos na tecelagem: roupa de corte e vela de navio.", basePrice: 7, source: "Tecelagem e algodão", use: "Vestir o reino e exportar" },
  { id: "couro", name: "Couro", desc: "Selas, botas, armaduras leves e correias de moinho.", basePrice: 4, source: "Rebanho e planície", use: "Soldados e oficinas" },
  { id: "la", name: "Lã", desc: "Novelos das ovelhas: cobertor no inverno, moeda na feira.", basePrice: 3, source: "Ovelhas dos cercados", use: "Tecelagem e venda" },
  { id: "queijo", name: "Queijo curado", desc: "Leite que atravessa o inverno sem estragar. O povo adora.", basePrice: 5, source: "Queijaria e cabras", use: "Esperança e exportação" },
  { id: "mel", name: "Mel", desc: "Doce da floresta: remédio, festa e presente de rei.", basePrice: 6, source: "Aldeia da floresta", use: "Esperança e presentes" },
  { id: "especiarias", name: "Especiarias", desc: "Pimenta, canela e cravo de terras quentes. Só chegam por rota comercial.", basePrice: 14, source: "Zharum e Ilhas das Marés", use: "Luxo e revenda cara" },
  { id: "cafe", name: "Café em grão", desc: "Sacas das colinas que acordam cortes inteiras.", basePrice: 11, source: "Colheita de café", use: "Exportação de luxo" },
  { id: "acucar", name: "Açúcar", desc: "Cristais da cana: doce raro sob o Sol Moribundo.", basePrice: 8, source: "Colheita de cana", use: "Luxo e exportação" },
  { id: "vidro", name: "Vidro soprado", desc: "Janelas, frascos de remédio e estufas melhores.", basePrice: 9, source: "Estufas com vidro soprado", use: "Construção e comércio" },
  { id: "bronze", name: "Bronze", desc: "Sinos, canhões e ferramentas que não enferrujam.", basePrice: 10, source: "Ferraria e Império do Bronze", use: "Guerra e obras" },
  { id: "carvao", name: "Carvão mineral", desc: "Fogo que dura a noite toda nas forjas e nos invernos.", basePrice: 3, source: "Aldeia dos mineiros", use: "Forjas e aquecimento" },
  { id: "gemas", name: "Gemas", desc: "Pedras de cor profunda das minas Khar. Pequenas, caríssimas.", basePrice: 22, source: "Montanhas e continentes ricos", use: "Tesouro e diplomacia" },
  { id: "peles", name: "Peles", desc: "Peles grossas do norte: casacos de corte e forro de armadura.", basePrice: 8, source: "Floresta e Aurelia", use: "Luxo e inverno" },
  { id: "seda", name: "Seda", desc: "Tecido que escorre como água. Só as Ilhas das Marés produzem.", basePrice: 16, source: "Arquipélago das Marés", use: "Luxo máximo" },
  { id: "perfumes", name: "Perfumes", desc: "Frascos de flor e resina do oásis: a corte cheira a jardim.", basePrice: 18, source: "Oásis e Zharum", use: "Luxo e presentes" },
  { id: "remedios", name: "Remédios de ervas", desc: "Unguentos e chás das curandeiras da névoa. Salvam vidas e rendem ouro.", basePrice: 9, source: "Pântano e ervas medicinais", use: "Saúde e exportação" },
  { id: "ceramica", name: "Cerâmica pintada", desc: "Ânforas e pratos da costa: guarda grão, vinho e azeite.", basePrice: 6, source: "Costa e oficinas", use: "Armazenar e vender" },
];
export const resourceById = (id: string): ResourceDef | undefined => RESOURCES.find((r) => r.id === id);

// ------------------------------------------------------------ continentes
// Além do continente natal (o mapa que você governa), há cinco continentes
// além-mar. Cada um tem governante, regra própria que afeta o comércio,
// economia viva (estabilidade e riqueza que mudam os preços), mercadorias
// que exporta barato e demanda caro, e NPCs nomeados com quem lidar.
export interface ContinentNpc {
  id: string; name: string; role: string; trait: string; desc: string;
  hireCost?: number; // se pode ser contratado como especialista da coroa
  bonus?: string; // o que o especialista faz pelo reino
}
export interface ContinentDef {
  id: string; name: string; epithet: string; desc: string;
  ruler: string; capital: string; color: string;
  x: number; y: number; // posição no mapa-múndi (0..100)
  distanceDays: number; routeCost: number; piracy: number; // risco base 0..1
  ruleName: string; ruleDesc: string;
  exports: { res: string; mult: number }[]; // vende barato para você
  demands: { res: string; mult: number }[]; // compra caro de você
  npcs: ContinentNpc[];
  baseRelation: number; baseStability: number; baseWealth: number;
}
export const CONTINENTS: ContinentDef[] = [
  {
    id: "aurelia", name: "Aurelia do Norte", epithet: "O continente do gelo que não derrete",
    desc: "Tundra, pinheiros negros e um mar que congela no inverno. O povo de Aurelia troca peles e carvão por tudo que lembre o verão: vinho, açúcar e remédios.",
    ruler: "Rainha Sigrid, a Inabalável", capital: "Porto de Gelo", color: "#5d7a9a",
    x: 50, y: 10, distanceDays: 16, routeCost: 140, piracy: 0.06,
    ruleName: "Lei do Mar Congelado", ruleDesc: "No inverno o mar fecha: nenhuma rota parte ou chega. Planeje as viagens para primavera, verão e outono.",
    exports: [{ res: "peles", mult: 0.55 }, { res: "carvao", mult: 0.6 }, { res: "gemas", mult: 0.8 }],
    demands: [{ res: "vinho", mult: 2.1 }, { res: "acucar", mult: 1.9 }, { res: "remedios", mult: 1.7 }, { res: "tecido", mult: 1.5 }],
    npcs: [
      { id: "sigrid", name: "Rainha Sigrid", role: "Governante", trait: "Justa e fria", desc: "Respeita quem cumpre prazos mesmo com o mar fechando. Odeia bajulação." },
      { id: "bjorn", name: "Bjorn Quebra-Gelo", role: "Capitão de frota", trait: "Teimoso", desc: "Conhece cada corrente do norte. Se trabalhar para você, suas rotas andam mais rápido e pirata nenhum encosta.", hireCost: 180, bonus: "Rotas 3 dias mais rápidas e metade do risco de pirataria" },
      { id: "freya", name: "Freya das Peles", role: "Mercadora-chefe", trait: "Olho clínico", desc: "Avalia uma pele a dez passos. Compra seu vinho pelo melhor preço do norte.", hireCost: 150, bonus: "+15% no valor de todas as exportações" },
    ],
    baseRelation: 5, baseStability: 68, baseWealth: 55,
  },
  {
    id: "zharum", name: "Desertos de Zharum", epithet: "O continente das caravanas de especiarias",
    desc: "Dunas até o horizonte, cidades de pedra rosa e o maior mercado de especiarias do mundo. Em Zharum tudo se negocia — inclusive a tarifa.",
    ruler: "Sultão Rashid, o Dourado", capital: "Cidade das Mil Cúpulas", color: "#c98a3a",
    x: 86, y: 62, distanceDays: 14, routeCost: 120, piracy: 0.1,
    ruleName: "Tributo do Sal", ruleDesc: "Exportações para Zharum pagam 20% de tarifa — a menos que sua relação com o sultão passe de 40, quando ele a dispensa em nome da amizade.",
    exports: [{ res: "especiarias", mult: 0.5 }, { res: "perfumes", mult: 0.6 }, { res: "sal", mult: 0.5 }, { res: "gemas", mult: 0.85 }],
    demands: [{ res: "queijo", mult: 1.8 }, { res: "azeite", mult: 1.7 }, { res: "vidro", mult: 1.6 }, { res: "remedios", mult: 1.5 }],
    npcs: [
      { id: "rashid", name: "Sultão Rashid", role: "Governante", trait: "Generoso com amigos", desc: "Dispensa tarifas para quem ele chama de irmão. Presentes e constância abrem esse caminho." },
      { id: "layla", name: "Layla, a Tecelã de Rotas", role: "Mestra de caravanas", trait: "Memória de mapa", desc: "Sabe onde a água se esconde em cada duna. Suas caravanas nunca se perdem.", hireCost: 160, bonus: "+15% no valor de todas as exportações" },
      { id: "omar", name: "Omar dos Perfumes", role: "Perfumista da corte", trait: "Nariz de ouro", desc: "Mistura flores do oásis com resinas raras. Ensina seus artesãos a fazer perfumes em casa.", hireCost: 170, bonus: "Produz perfumes todo dia na capital" },
    ],
    baseRelation: 0, baseStability: 58, baseWealth: 78,
  },
  {
    id: "ilhas", name: "Arquipélago das Marés", epithet: "O continente que é mil ilhas",
    desc: "Ilhas de coral, lagos de seda e portos que nunca dormem. Comércio livre, preços ótimos — e piratas de olho em cada vela.",
    ruler: "Conselho das Marés (sete capitãs)", capital: "Porto Franco", color: "#3a8a7a",
    x: 14, y: 70, distanceDays: 12, routeCost: 100, piracy: 0.22,
    ruleName: "Porto Franco", ruleDesc: "Sem tarifa nenhuma e preços de compra e venda melhores — mas o risco de pirataria nas rotas é o dobro do normal.",
    exports: [{ res: "seda", mult: 0.55 }, { res: "especiarias", mult: 0.7 }, { res: "ceramica", mult: 0.6 }, { res: "sal", mult: 0.6 }],
    demands: [{ res: "vinho", mult: 1.7 }, { res: "bronze", mult: 1.8 }, { res: "couro", mult: 1.6 }, { res: "cafe", mult: 1.6 }],
    npcs: [
      { id: "mare", name: "Capitã Maré Serena", role: "Voz do Conselho", trait: "Pragmática", desc: "Fala pelas sete capitãs. Se o comércio rende, ela defende sua rota no conselho." },
      { id: "tomas-velas", name: "Tomás das Velas", role: "Mestre velejador", trait: "Vento no sangue", desc: "Costura velas que pegam vento onde não há. Navios seus chegam antes e escapam de pirata.", hireCost: 165, bonus: "Rotas 3 dias mais rápidas e metade do risco de pirataria" },
      { id: "seda-lian", name: "Lian da Seda", role: "Mestra sericultora", trait: "Paciente", desc: "Criou bichos-da-seda por quarenta anos. Pode ensinar o reino a produzir a própria seda.", hireCost: 190, bonus: "Produz seda todo dia na capital" },
    ],
    baseRelation: 15, baseStability: 62, baseWealth: 70,
  },
  {
    id: "verdania", name: "Terras Verdes de Verdânia", epithet: "O continente-floresta",
    desc: "Uma floresta do tamanho de um mundo, cidades nas copas e curandeiros famosos em todos os portos. Verdânia compra remédios e vidro — e recusa qualquer coisa tirada de animal.",
    ruler: "Guardiã-Mãe Elowen", capital: "Cidade-Copa", color: "#4a7a42",
    x: 16, y: 26, distanceDays: 15, routeCost: 130, piracy: 0.05,
    ruleName: "Pacto da Floresta", ruleDesc: "Verdânia recusa couro e peles — nem de presente. Em troca, paga o melhor preço do mundo por remédios, vidro e sal.",
    exports: [{ res: "mel", mult: 0.55 }, { res: "remedios", mult: 0.65 }, { res: "azeite", mult: 0.7 }, { res: "tecido", mult: 0.75 }],
    demands: [{ res: "remedios", mult: 2.0 }, { res: "vidro", mult: 1.9 }, { res: "sal", mult: 1.8 }, { res: "bronze", mult: 1.4 }],
    npcs: [
      { id: "elowen", name: "Guardiã-Mãe Elowen", role: "Governante", trait: "Sábia e severa", desc: "Governa ouvindo a floresta. Quem refloresta ganha o coração dela." },
      { id: "sabia-ervas", name: "Sábia Miriel", role: "Curandeira-mestra", trait: "Mãos que curam", desc: "Conhece cada folha que cura e cada uma que mata. Seus remédios viram lenda — e lucro.", hireCost: 175, bonus: "Produz remédios todo dia e o povo adoece menos" },
      { id: "guardiao", name: "Guardião Fenwick", role: "Mestre de trilhas", trait: "Silencioso", desc: "Atravessa qualquer floresta sem quebrar um galho. Expedições e rotas ficam seguras.", hireCost: 155, bonus: "Metade do risco de pirataria e perdas em rotas" },
    ],
    baseRelation: 10, baseStability: 74, baseWealth: 48,
  },
  {
    id: "bronzia", name: "Império do Bronze", epithet: "O continente das forjas eternas",
    desc: "Chaminés, sinos e legiões de bronze. O império mais rico e mais orgulhoso do mundo: compra café, seda e especiarias a qualquer preço, mas guarda seu bronze a sete chaves.",
    ruler: "Imperatriz Valéria, a Forjadora", capital: "Bronzópolis", color: "#8a5a3a",
    x: 84, y: 22, distanceDays: 18, routeCost: 170, piracy: 0.08,
    ruleName: "Monopólio Imperial", ruleDesc: "Importar bronze e gemas do império exige relação 30 ou mais com a imperatriz. Sem isso, as forjas imperiais nem abrem a porta.",
    exports: [{ res: "bronze", mult: 0.6 }, { res: "vidro", mult: 0.65 }, { res: "ceramica", mult: 0.7 }, { res: "gemas", mult: 0.75 }],
    demands: [{ res: "cafe", mult: 2.2 }, { res: "especiarias", mult: 1.9 }, { res: "seda", mult: 1.8 }, { res: "vinho", mult: 1.6 }],
    npcs: [
      { id: "valeria", name: "Imperatriz Valéria", role: "Governante", trait: "Orgulhosa", desc: "Só negocia de igual para igual. Relação alta com ela vale mais que uma mina." },
      { id: "mestre-forja", name: "Mestre Aureliano", role: "Forjador imperial", trait: "Perfeccionista", desc: "Fundiu os sinos de Bronzópolis. Na sua ferraria, o bronze rende o dobro.", hireCost: 200, bonus: "Produção de bronze da ferraria em dobro" },
      { id: "vidreiro", name: "Mestre Vidreiro Cassiano", role: "Soprador de vidro", trait: "Artista", desc: "Faz vidro fino como papel e forte como ferro. Ensina seus artesãos o ofício.", hireCost: 180, bonus: "Produz vidro todo dia na capital" },
    ],
    baseRelation: -5, baseStability: 80, baseWealth: 92,
  },
];
export const continentById = (id: string): ContinentDef | undefined => CONTINENTS.find((c) => c.id === id);

// ------------------------------------------------------------------ pecuária
export interface AnimalDef {
  id: string; name: string; desc: string;
  buyCost: number; sellPrice: number; slaughterFood: number;
  dailyFood: number; dailyGold: number; breedRate: number; feed: number;
}
export const ANIMALS: AnimalDef[] = [
  { id: "vacas", name: "Vacas e bois", desc: "Leite todo dia, força no arado e estrume para os campos. O tesouro de quatro patas.", buyCost: 42, sellPrice: 30, slaughterFood: 55, dailyFood: 0.2, dailyGold: 0, breedRate: 0.006, feed: 0.02 },
  { id: "ovelhas", name: "Ovelhas", desc: "Lã para vender, leite para queijo e cordeiros na primavera.", buyCost: 18, sellPrice: 13, slaughterFood: 22, dailyFood: 0.05, dailyGold: 0.06, breedRate: 0.011, feed: 0.01 },
  { id: "cabras", name: "Cabras", desc: "Comem qualquer coisa, sobem em qualquer pedra e dão leite forte.", buyCost: 15, sellPrice: 11, slaughterFood: 18, dailyFood: 0.07, dailyGold: 0.02, breedRate: 0.013, feed: 0.008 },
  { id: "porcos", name: "Porcos", desc: "Engordam com restos e viram presunto, bacon e banha. Eficiência pura.", buyCost: 20, sellPrice: 15, slaughterFood: 38, dailyFood: 0, dailyGold: 0, breedRate: 0.016, feed: 0.014 },
  { id: "galinhas", name: "Galinhas", desc: "Ovos todo dia, quase sem custo. O relógio da aldeia.", buyCost: 5, sellPrice: 3, slaughterFood: 6, dailyFood: 0.045, dailyGold: 0, breedRate: 0.02, feed: 0.004 },
  { id: "cavalos", name: "Cavalos", desc: "Caravanas rápidas, expedições longas e cavalaria que impõe respeito.", buyCost: 65, sellPrice: 48, slaughterFood: 30, dailyFood: 0, dailyGold: 0.04, breedRate: 0.004, feed: 0.018 },
];
export const animalById = (id: string): AnimalDef | undefined => ANIMALS.find((a) => a.id === id);

// ------------------------------------------------------------------- ameaças
export interface ThreatDef {
  id: string; name: string; desc: string;
  from: { x: number; y: number }; // de onde marcham
}
export const THREATS: ThreatDef[] = [
  { id: "bandidos", name: "Bandidos da estrada", desc: "Fora-da-lei acampados na floresta, de olho nas carroças e nos celeiros.", from: { x: 120, y: 120 } },
  { id: "lobos", name: "Matilha faminta", desc: "Lobos enormes descendo da montanha atrás dos rebanhos.", from: { x: 1240, y: 90 } },
  { id: "piratas", name: "Piratas da Costa Negra", desc: "Velas negras no horizonte: querem o porto, o ouro e o vinho.", from: { x: 1150, y: 940 } },
  { id: "saqueadores", name: "Saqueadores do deserto", desc: "Cavaleiros do Deserto de Sal, rápidos e sem piedade.", from: { x: 1330, y: 640 } },
  { id: "culto", name: "Culto do Eclipse", desc: "Fanáticos que pregam o fim do mundo e querem a Cisterna 'purificada'.", from: { x: 700, y: 40 } },
];
export const threatById = (id: string): ThreatDef | undefined => THREATS.find((t) => t.id === id);

// ---------------------------------------------------------------- culturas
export interface Crop {
  id: string;
  name: string;
  desc: string;
  plantSeasons: number[]; // índices de estação em que pode semear
  growDays: number;
  waterNeed: number; // 0..1 sede da cultura
  yieldFood: number;
  yieldGold: number;
  seedCost: number;
  soilDelta: number; // efeito no solo após colheita
  colorYoung: string;
  colorRipe: string;
  terrain: TerrainId[]; // terrenos onde rende +30%
  shape: "grao" | "moita" | "vinha" | "arvore" | "flor" | "cana" | "pastagem";
}

export const CROPS: Crop[] = [
  {
    id: "trigo", name: "Trigo", desc: "O pão do reino. Rende muito, mas bebe muita água e quebra no verão seco.",
    plantSeasons: [0, 2], growDays: 50, waterNeed: 0.85, yieldFood: 250, yieldGold: 0,
    seedCost: 12, soilDelta: -0.18, colorYoung: "#86a85a", colorRipe: "#d3a24a",
    terrain: ["delta", "planicie"], shape: "grao",
  },
  {
    id: "cevada", name: "Cevada", desc: "Rústica e rápida: colhe cedo, bebe pouco e salva o celeiro em ano seco. Vira cerveja.",
    plantSeasons: [0, 1], growDays: 32, waterNeed: 0.4, yieldFood: 155, yieldGold: 6,
    seedCost: 9, soilDelta: -0.1, colorYoung: "#93ad5e", colorRipe: "#c7ad5c",
    terrain: ["planicie", "colina"], shape: "grao",
  },
  {
    id: "milho", name: "Milho", desc: "Espigas altas e fartas no calor, desde que a Cisterna aguente irrigar.",
    plantSeasons: [0, 1], growDays: 44, waterNeed: 1, yieldFood: 225, yieldGold: 0,
    seedCost: 11, soilDelta: -0.22, colorYoung: "#6d9c52", colorRipe: "#dfb84a",
    terrain: ["delta", "costa"], shape: "grao",
  },
  {
    id: "legumes", name: "Legumes", desc: "Feijão, abóbora e hortas: ciclo curto e ainda devolvem força ao solo.",
    plantSeasons: [0, 1, 2], growDays: 26, waterNeed: 0.6, yieldFood: 125, yieldGold: 8,
    seedCost: 8, soilDelta: 0.16, colorYoung: "#5f8f4e", colorRipe: "#86a04e",
    terrain: ["delta", "floresta"], shape: "moita",
  },
  {
    id: "vinhedo", name: "Vinhedo e pomar", desc: "Demora a vingar, mas vinho e fruta valem ouro nos portos do sul.",
    plantSeasons: [0], growDays: 82, waterNeed: 0.5, yieldFood: 80, yieldGold: 130,
    seedCost: 16, soilDelta: -0.05, colorYoung: "#6d8452", colorRipe: "#7d5468",
    terrain: ["colina", "costa"], shape: "vinha",
  },
  {
    id: "ervas", name: "Ervas medicinais", desc: "Pouca comida, muito valor: curam doentes e enchem a bolsa dos boticários.",
    plantSeasons: [0, 1, 2], growDays: 22, waterNeed: 0.5, yieldFood: 35, yieldGold: 55,
    seedCost: 10, soilDelta: 0.05, colorYoung: "#7cab7c", colorRipe: "#aec48c",
    terrain: ["floresta", "pantano"], shape: "moita",
  },
  {
    id: "pastagem", name: "Pastagem", desc: "Capim alto para o rebanho: alimenta o gado, produz estrume e descansa a terra.",
    plantSeasons: [0, 1, 2], growDays: 40, waterNeed: 0.3, yieldFood: 115, yieldGold: 15,
    seedCost: 6, soilDelta: 0.24, colorYoung: "#93b06a", colorRipe: "#bcb06e",
    terrain: ["planicie", "colina"], shape: "pastagem",
  },
  {
    id: "arroz", name: "Arroz", desc: "Nasce com os pés na água: no delta e no pântano, rende como nenhuma outra.",
    plantSeasons: [0, 1], growDays: 58, waterNeed: 1, yieldFood: 285, yieldGold: 0,
    seedCost: 13, soilDelta: -0.12, colorYoung: "#8ab86e", colorRipe: "#e2d18c",
    terrain: ["pantano", "delta"], shape: "grao",
  },
  {
    id: "batata", name: "Batata", desc: "Escondida debaixo da terra, sobrevive a geada, seca curta e até a saqueadores.",
    plantSeasons: [0, 2], growDays: 38, waterNeed: 0.45, yieldFood: 185, yieldGold: 0,
    seedCost: 10, soilDelta: -0.14, colorYoung: "#779a5c", colorRipe: "#ac8a5e",
    terrain: ["colina", "montanha"], shape: "moita",
  },
  {
    id: "mandioca", name: "Mandioca", desc: "A raiz da resistência: quase não bebe água e espera meses no chão sem estragar.",
    plantSeasons: [0, 1, 2], growDays: 66, waterNeed: 0.2, yieldFood: 205, yieldGold: 0,
    seedCost: 8, soilDelta: -0.08, colorYoung: "#6d945e", colorRipe: "#948052",
    terrain: ["deserto", "planicie"], shape: "moita",
  },
  {
    id: "sorgo", name: "Sorgo", desc: "Grão do deserto: cresce onde o trigo morre de sede.",
    plantSeasons: [0, 1], growDays: 40, waterNeed: 0.25, yieldFood: 165, yieldGold: 5,
    seedCost: 8, soilDelta: -0.1, colorYoung: "#93a85c", colorRipe: "#c47e44",
    terrain: ["deserto", "planicie"], shape: "grao",
  },
  {
    id: "algodao", name: "Algodão", desc: "Flocos brancos que viram tecido, vela de navio e muito ouro na tecelagem.",
    plantSeasons: [0, 1], growDays: 62, waterNeed: 0.65, yieldFood: 10, yieldGold: 150,
    seedCost: 14, soilDelta: -0.2, colorYoung: "#7c9c5e", colorRipe: "#f0e6d0",
    terrain: ["costa", "delta"], shape: "flor",
  },
  {
    id: "cana", name: "Cana-de-açúcar", desc: "Doce como ouro: açúcar e aguardente para os portos, sede de rio inteiro.",
    plantSeasons: [0, 1], growDays: 72, waterNeed: 1, yieldFood: 90, yieldGold: 140,
    seedCost: 15, soilDelta: -0.16, colorYoung: "#7cab5c", colorRipe: "#b4c06e",
    terrain: ["costa", "delta"], shape: "cana",
  },
  {
    id: "cafe", name: "Café", desc: "Arbustos das colinas: demora, mas cada saca vale uma fortuna nas cortes vizinhas.",
    plantSeasons: [0], growDays: 92, waterNeed: 0.55, yieldFood: 15, yieldGold: 200,
    seedCost: 20, soilDelta: -0.06, colorYoung: "#4e7d4c", colorRipe: "#a84a3e",
    terrain: ["colina", "montanha"], shape: "arvore",
  },
  {
    id: "olival", name: "Olival", desc: "Oliveiras centenárias: azeite que não estraga, ilumina lamparinas e tempera tudo.",
    plantSeasons: [0], growDays: 88, waterNeed: 0.35, yieldFood: 70, yieldGold: 130,
    seedCost: 18, soilDelta: 0.02, colorYoung: "#869a74", colorRipe: "#67784a",
    terrain: ["colina", "costa"], shape: "arvore",
  },
  {
    id: "girassol", name: "Girassol", desc: "Segue o sol moribundo o dia todo. Óleo, sementes e um campo que sorri.",
    plantSeasons: [0, 1], growDays: 48, waterNeed: 0.5, yieldFood: 95, yieldGold: 65,
    seedCost: 10, soilDelta: -0.08, colorYoung: "#7c9c56", colorRipe: "#eec24e",
    terrain: ["planicie", "colina"], shape: "flor",
  },
  {
    id: "tamaras", name: "Tamareiras", desc: "Palmeiras do oásis: tâmaras doces que atravessam o deserto sem estragar.",
    plantSeasons: [0, 1], growDays: 78, waterNeed: 0.4, yieldFood: 120, yieldGold: 85,
    seedCost: 16, soilDelta: 0.04, colorYoung: "#6d9c64", colorRipe: "#d18a44",
    terrain: ["deserto", "costa"], shape: "arvore",
  },
];
export const cropById = (id: string | null): Crop | undefined => CROPS.find((c) => c.id === id);

// -------------------------------------------------------------- construções
export type BuildingCat = "moradia" | "comida" | "producao" | "servicos" | "defesa";
export const BUILDING_CATS: { id: BuildingCat; name: string }[] = [
  { id: "moradia", name: "Moradia" },
  { id: "comida", name: "Comida e água" },
  { id: "producao", name: "Produção" },
  { id: "servicos", name: "Serviços" },
  { id: "defesa", name: "Defesa" },
];
export interface BuildingDef {
  id: string; name: string; desc: string;
  cost: { gold: number; wood: number; stone: number; iron?: number };
  days: number; roof: string;
  tier: number; // etapa do povoado em que a obra é liberada (0 acampamento .. 5 reino)
  minTier?: number; // espelho de tier para a UI mostrar bloqueadas com requisito
  cat: BuildingCat;
}
export const BUILDINGS: BuildingDef[] = [
  { id: "casa", name: "Casa de família", desc: "Lote de moradia onde você apontar: +25 de moradia. Depois dá para ampliar a casa (nível 2 e 3) e caber mais gente.", cost: { gold: 5, wood: 45, stone: 8 }, days: 12, roof: "#b45f3c", tier: 0, minTier: 0, cat: "moradia" },
  { id: "poco", name: "Poço", desc: "Balde, corda e água do lençol: a vazão varia com bioma, estação e seca, e aldeões buscam água aqui. Perto das casas, esperança sobe. No inverno rigoroso pode congelar — quebre o gelo ou cubra o poço.", cost: { gold: 4, wood: 18, stone: 26 }, days: 6, roof: "#66707c", tier: 0, minTier: 0, cat: "comida" },
  { id: "barril-chuva", name: "Barris de chuva", desc: "Barris sob a calha das casas: enchem quando chove e guardam água para a época seca (+14 de reserva de chuva). Barato e esperto.", cost: { gold: 2, wood: 16, stone: 2 }, days: 4, roof: "#7d9a9e", tier: 0, minTier: 0, cat: "comida" },
  { id: "cisterna-chuva", name: "Cisterna de captação", desc: "Tanque de pedra que colhe a chuva dos telhados: +70 de reserva de chuva para atravessar a seca sem sede.", cost: { gold: 22, wood: 30, stone: 55 }, days: 12, roof: "#5f8a8c", tier: 1, minTier: 1, cat: "comida" },
  { id: "patio", name: "Pátio de armazenamento", desc: "Depósito a céu aberto com carrinho e carroça: cria um raio de abastecimento próprio — obra e extração perto dele não pedem estrada até a Casa Central. Longe, ligue com estrada.", cost: { gold: 8, wood: 48, stone: 10 }, days: 8, roof: "#a07c4e", tier: 0, minTier: 0, cat: "producao" },
  { id: "lenhadora", name: "Cabana do lenhador", desc: "Base na beira da mata: +6 vagas de lenhador e madeira rende mais. Construa perto da floresta.", cost: { gold: 5, wood: 42, stone: 4 }, days: 8, roof: "#8a6844", tier: 0, minTier: 0, cat: "producao" },
  { id: "pedreira", name: "Pedreira", desc: "+6 vagas de mineiro e pedra/minério rendem mais. Construa perto das montanhas e dos veios.", cost: { gold: 12, wood: 36, stone: 18 }, days: 10, roof: "#8d8474", tier: 1, minTier: 1, cat: "producao" },
  { id: "serraria", name: "Serraria", desc: "Tronco vira tábua: madeira dos lenhadores rende +18% por serraria.", cost: { gold: 28, wood: 62, stone: 16 }, days: 12, roof: "#a07c4e", tier: 1, minTier: 1, cat: "producao" },
  { id: "taverna", name: "Taverna", desc: "Cerveja, música e notícia: esperança sobe e um ouro pinga todo dia.", cost: { gold: 45, wood: 48, stone: 18 }, days: 12, roof: "#a85638", tier: 2, minTier: 2, cat: "servicos" },
  { id: "celeiro", name: "Celeiro", desc: "+520 de estoque de comida e metade das perdas por umidade e ratos. Sem celeiro, a colheita apodrece no chão.", cost: { gold: 5, wood: 55, stone: 5 }, days: 11, roof: "#b08a4e", tier: 0, minTier: 0, cat: "comida" },
  { id: "armazem", name: "Armazém", desc: "+500 de estoque de madeira, pedra, ferro e sementes. Sem armazém, o excedente fica na chuva e se perde.", cost: { gold: 15, wood: 80, stone: 20 }, days: 14, roof: "#96754e", tier: 1, minTier: 1, cat: "producao" },
  { id: "mercado", name: "Mercado", desc: "Comerciantes vendem o excedente aqui: sem mercado, não há ouro circulando.", cost: { gold: 45, wood: 50, stone: 20 }, days: 16, roof: "#c08a3e", tier: 1, minTier: 1, cat: "servicos" },
  { id: "quartel", name: "Quartel", desc: "Capacidade de soldados +25 e treino mais rápido.", cost: { gold: 65, wood: 40, stone: 50, iron: 6 }, days: 18, roof: "#8a5a44", tier: 2, minTier: 2, cat: "defesa" },
  { id: "templo", name: "Templo do Sol", desc: "Sacerdotes sustentam a esperança e acalmam o descontentamento.", cost: { gold: 95, wood: 30, stone: 70 }, days: 22, roof: "#bfa04e", tier: 2, minTier: 2, cat: "servicos" },
  { id: "oficina", name: "Oficina", desc: "Bancadas e reparos: ferramentas de pedra/madeira e conserto rápido; lenhadores e mineiros produzem +15%.", cost: { gold: 45, wood: 40, stone: 30, iron: 6 }, days: 15, roof: "#66707c", tier: 1, minTier: 1, cat: "producao" },
  { id: "canais", name: "Canais de irrigação", desc: "Os campos bebem da Cisterna sozinhos: crescem no verão sem murchar.", cost: { gold: 55, wood: 30, stone: 60 }, days: 20, roof: "#4f8a94", tier: 2, minTier: 2, cat: "comida" },
  { id: "aqueduto", name: "Aqueduto", desc: "Traz água da montanha: a Cisterna enche mesmo sem chuva.", cost: { gold: 125, wood: 20, stone: 110 }, days: 28, roof: "#5f8a94", tier: 4, minTier: 4, cat: "comida" },
  { id: "muralha", name: "Muralha", desc: "Defesa da capital +40% em guerras e cercos.", cost: { gold: 80, wood: 20, stone: 130 }, days: 26, roof: "#8d8474", tier: 3, minTier: 3, cat: "defesa" },
  { id: "estufa", name: "Estufas de vidro", desc: "Culturas crescem no inverno e sofrem menos com o calor.", cost: { gold: 110, wood: 50, stone: 20, iron: 6 }, days: 18, roof: "#8fb3a0", tier: 4, minTier: 4, cat: "comida" },
  { id: "hospital", name: "Hospital", desc: "Menos mortes por doença e calor; a população cresce saudável.", cost: { gold: 90, wood: 40, stone: 50 }, days: 20, roof: "#e3d7bd", tier: 3, minTier: 3, cat: "servicos" },
  { id: "moinho", name: "Moinho", desc: "Colheitas rendem +20% de comida ao moer e conservar.", cost: { gold: 55, wood: 80, stone: 30 }, days: 16, roof: "#b45f3c", tier: 2, minTier: 2, cat: "comida" },
  { id: "biblioteca", name: "Biblioteca", desc: "Escribas pesquisam o dobro mais rápido.", cost: { gold: 100, wood: 45, stone: 55 }, days: 20, roof: "#5d6a8a", tier: 3, minTier: 3, cat: "servicos" },
  { id: "porto", name: "Porto ampliado", desc: "Caravanas e navios: comércio rende muito mais ouro.", cost: { gold: 115, wood: 90, stone: 40 }, days: 24, roof: "#4f7d8a", tier: 3, minTier: 3, cat: "servicos" },
  { id: "curral", name: "Curral e cercados", desc: "+70 de capacidade de rebanho e vaqueiros produzem mais leite, lã e estrume.", cost: { gold: 20, wood: 70, stone: 10 }, days: 12, roof: "#a07c4e", tier: 0, minTier: 0, cat: "comida" },
  { id: "queijaria", name: "Queijaria e laticínios", desc: "Leite vira queijo que dura o inverno: produção do gado rende o dobro.", cost: { gold: 75, wood: 45, stone: 35 }, days: 16, roof: "#d3ae54", tier: 3, minTier: 3, cat: "comida" },
  { id: "torre", name: "Torre de vigia", desc: "Olhos na fronteira: defesa +30% e ameaças são avistadas mais cedo.", cost: { gold: 60, wood: 30, stone: 90 }, days: 18, roof: "#b45f3c", tier: 2, minTier: 2, cat: "defesa" },
  { id: "forja", name: "Forja do ferreiro", desc: "Forno, fole e bigorna: funde minério em barra (com carvão ou lenha) e produz machados, picaretas, foices, martelos, arcos e armaduras. Ferreiros trabalham aqui.", cost: { gold: 30, wood: 45, stone: 60 }, days: 14, roof: "#6b4a3a", tier: 1, minTier: 1, cat: "producao" },
  { id: "ferraria", name: "Ferraria real", desc: "Forja grande da coroa: produção do ferreiro 60% mais rápida, aço liberado e soldados lutam +20%.", cost: { gold: 85, wood: 35, stone: 45, iron: 15 }, days: 18, roof: "#565660", tier: 3, minTier: 3, cat: "producao" },
  { id: "padaria", name: "Padarias da praça", desc: "Pão quente todo dia: o povo come melhor gastando menos grão (-15% de consumo).", cost: { gold: 40, wood: 55, stone: 25 }, days: 13, roof: "#c48a4e", tier: 1, minTier: 1, cat: "comida" },
  { id: "cervejaria", name: "Cervejaria", desc: "Cevada vira cerveja, cerveja vira ouro e alegria nas tavernas.", cost: { gold: 75, wood: 60, stone: 30 }, days: 16, roof: "#a87c3e", tier: 2, minTier: 2, cat: "servicos" },
  { id: "tecelagem", name: "Tecelagem", desc: "Algodão e lã viram tecido fino: comerciantes rendem muito mais.", cost: { gold: 90, wood: 50, stone: 30 }, days: 17, roof: "#7d5a72", tier: 3, minTier: 3, cat: "producao" },
  { id: "farol", name: "Farol do porto", desc: "Navios chegam em segurança, piratas pensam duas vezes: comércio +40%.", cost: { gold: 110, wood: 30, stone: 100 }, days: 24, roof: "#b0503f", tier: 4, minTier: 4, cat: "defesa" },
  { id: "espantalho", name: "Espantalho", desc: "Chapéu velho e braços de palha: espanta corvos e protege a saúde e a qualidade dos campos por perto.", cost: { gold: 2, wood: 14, stone: 0 }, days: 3, roof: "#d9ba6a", tier: 0, minTier: 0, cat: "comida" },
  { id: "composteira", name: "Composteira", desc: "Restos e folhas viram adubo: +estrume todo dia para fertilizar os campos e colher com qualidade.", cost: { gold: 4, wood: 26, stone: 4 }, days: 5, roof: "#7d9a5c", tier: 0, minTier: 0, cat: "comida" },
  { id: "colmeia", name: "Colmeias", desc: "Abelhas mansas: mel no armazém todo dia e polinização que melhora a qualidade das colheitas vizinhas.", cost: { gold: 18, wood: 34, stone: 4 }, days: 7, roof: "#e0b04e", tier: 1, minTier: 1, cat: "comida" },
  { id: "caixa-entregas", name: "Caixa de entregas", desc: "O quadro de pedidos da praça: moradores deixam cartas no sino e pagam melhor por cada entrega cumprida.", cost: { gold: 14, wood: 30, stone: 8 }, days: 6, roof: "#b06a42", tier: 1, minTier: 1, cat: "servicos" },
  { id: "fazenda-galpao", name: "Galpão da fazenda", desc: "Galpão de ferramentas, sementes e carroças no meio dos campos: campos num raio de 300 plantam e colhem 25% mais rápido e crescem melhor, +4 vagas de agricultor, +180 de estoque para sementes e ferramentas, e no outono guarda sementes da colheita. Perto de curral, o esterco vira adubo mais rápido.", cost: { gold: 18, wood: 70, stone: 14 }, days: 11, roof: "#a85638", tier: 1, minTier: 1, cat: "comida" },
  { id: "joalheria", name: "Joalheria e lapidação", desc: "Lapidadores cortam ametista, topázio, rubi, esmeralda e diamante: gemas vendem 25% mais caro no mercado, a fila da forja ganha joias de prestígio e a corte reluz (+aprovação com gema no estoque). +4 vagas de ferreiro (lapidadores).", cost: { gold: 115, wood: 40, stone: 65, iron: 8 }, days: 18, roof: "#7d5a72", tier: 2, minTier: 2, cat: "producao" },
  { id: "estabulo", name: "Estábulo da coroa", desc: "Baias, feno e domadores: +4 vagas de vaqueiro, captura de animais 30% mais rápida e cavalos rendem mais ouro. Animal continua morando só em cercado — o estábulo é base de trabalho, não cercado.", cost: { gold: 60, wood: 85, stone: 20 }, days: 14, roof: "#8a6844", tier: 2, minTier: 2, cat: "comida" },
  { id: "fundicao", name: "Fundição real", desc: "Alto-forno da coroa, evolução da ferraria: forja 90% mais rápida, +9 vagas de ferreiro, barra de platina liberada e barra de aço temperada com níquel pode sair em dobro. É onde metal raro vira lenda.", cost: { gold: 190, wood: 60, stone: 130, iron: 25 }, days: 26, roof: "#4f4038", tier: 4, minTier: 4, cat: "producao" },
  // Cidade viva (fase 2): treino de soldados com patentes, praça com
  // fonte para a vida social, escola para os filhos dos ofícios e o
  // portão que fecha a muralha. Quartel/torre/muralha/taverna/hospital/
  // templo já existiam e não são duplicados.
  { id: "centro-treinamento", name: "Centro de treinamento", desc: "Pátio de treino, bonecos de palha e instrutores veteranos: +18 de capacidade de soldados, recrutas viram soldados e soldados viram guardas reais muito mais rápido, e a patrulha noturna fica mais forte contra ladrões.", cost: { gold: 70, wood: 60, stone: 50, iron: 6 }, days: 18, roof: "#8a5a44", tier: 2, minTier: 2, cat: "defesa" },
  { id: "praca-fonte", name: "Praça da fonte", desc: "Fonte de pedra, bancos e sombra: o coração social do povoado. Aprovação e humor sobem, casamentos e festas acontecem aqui e comerciantes ganham +2 vagas de feira ao redor.", cost: { gold: 35, wood: 40, stone: 45 }, days: 12, roof: "#5f8a94", tier: 1, minTier: 1, cat: "servicos" },
  { id: "escola", name: "Escola do reino", desc: "Letras, contas e ofício: crianças aprendem com os mestres e, ao crescer, herdam o ofício da família com vantagem (skillBonus maior); pesquisa anda 10% mais rápido e a aprovação sobe.", cost: { gold: 55, wood: 55, stone: 35 }, days: 16, roof: "#5d6a8a", tier: 2, minTier: 2, cat: "servicos" },
  { id: "posto-fronteira", name: "Posto de fronteira", desc: "Alfândega e vigia na divisa do território: cobra pedágio das rotas comerciais entre reinos, avisa batedor e ladrão e marca até onde o reino vai. Também pode ser levantado pela aba Vizinhos.", cost: { gold: 25, wood: 40, stone: 30 }, days: 10, roof: "#8a6844", tier: 2, minTier: 2, cat: "defesa" },
  { id: "casa-moeda", name: "Casa da moeda", desc: "Cunha a moeda do reino com lastro em ouro: comércio entre reinos usa câmbio de verdade e moeda forte compra mais barato lá fora. Cunhe pela aba Vizinhos.", cost: { gold: 60, wood: 35, stone: 70, iron: 8 }, days: 16, roof: "#b08d4a", tier: 3, minTier: 3, cat: "servicos" },
  { id: "portao-muralha", name: "Portão da muralha", desc: "Portão de carvalho e ferro com torrezinhas e tochas acesas: defesa e patrulha noturna mais fortes, +8 de capacidade de soldados e ladrão pensa duas vezes antes de escalar.", cost: { gold: 90, wood: 30, stone: 140, iron: 10 }, days: 24, roof: "#6e6258", tier: 3, minTier: 3, cat: "defesa" },
];
export const buildingById = (id: string): BuildingDef | undefined => BUILDINGS.find((b) => b.id === id);

// --------------------------------------------------------------------- leis
export interface LawDef {
  id: string; name: string; desc: string; dark?: boolean; requires?: string;
  onSign: Effects;
}
export const LAWS: LawDef[] = [
  { id: "sopa", name: "Sopa dos pobres", desc: "Cozinhas públicas: esperança sobe, mas o celeiro paga a conta todos os dias.", onSign: { hope: 8 } },
  { id: "racionamento", name: "Racionamento de água", desc: "Cada família recebe sua cota. A Cisterna dura mais; o povo, menos contente.", onSign: { discontent: 6 } },
  { id: "jornada", name: "Jornada longa", desc: "Trabalho do amanhecer ao entardecer: +25% de produção, cansaço e raiva.", onSign: { discontent: 8 } },
  { id: "infantil", name: "Trabalho infantil", desc: "Crianças nos campos e oficinas. Resolve a falta de mãos — e marca o reino para sempre.", dark: true, requires: "jornada", onSign: { hope: -10, discontent: 6 } },
  { id: "quarentena", name: "Quarentena rigorosa", desc: "Bairros doentes isolados: doenças matam menos, famílias se separam.", onSign: { discontent: 5, hope: -3 } },
  { id: "propaganda", name: "Arautos da coroa", desc: "Pregadores e cartazes exaltam o rei: esperança sobe, a verdade desce.", onSign: { hope: 6 } },
  { id: "milicia", name: "Milícia cidadã", desc: "Cidadãos armados defendem a capital: defesa +25%, ruas mais tensas.", onSign: { discontent: 3 } },
  { id: "culto", name: "Culto oficial do Sol", desc: "Uma só fé, um só rei: esperança firme, vizinhos fanáticos aprovam.", onSign: { hope: 5, relation: 5 } },
  { id: "guardas", name: "Guardas da ordem", desc: "Patrulhas em cada esquina: descontentamento contido pelo medo.", dark: true, requires: "milicia", onSign: { hope: -8, discontent: -10 } },
  { id: "refugiados", name: "Portões abertos", desc: "Refugiados são bem-vindos: mais mãos e bocas, e o mundo admira o reino.", onSign: { hope: 6 } },
  { id: "imposto-guerra", name: "Imposto de guerra", desc: "Taxa extraordinária sobre os ricos: ouro agora, ódio depois.", onSign: { gold: 120, discontent: 7 } },
  { id: "festas", name: "Calendário de festas", desc: "Festas a cada estação: o povo lembra por que vale a pena ficar.", onSign: { hope: 7, gold: -40 } },
  { id: "rebanhos", name: "Proteção aos rebanhos", desc: "Cercas, cães e vigias noturnos: o gado reproduz mais e lobos levam menos.", onSign: { hope: 3 } },
  { id: "feiras", name: "Feiras livres", desc: "Feira de gado e grão a cada estação: comerciantes rendem +30% e a praça ferve.", onSign: { hope: 4, gold: -20 } },
  { id: "guardas-floresta", name: "Guardas da floresta", desc: "Patrulhas nas trilhas: bandidos recuam e a madeira rende mais.", onSign: { discontent: -3 } },
  { id: "servico", name: "Serviço militar obrigatório", desc: "Todo jovem serve dois anos. Exército forte, famílias furiosas.", dark: true, requires: "milicia", onSign: { soldiers: 10, hope: -7, discontent: 8 } },
  { id: "imposto-vinho", name: "Imposto sobre vinho e café", desc: "Luxo paga a conta: ouro constante, tavernas resmungando.", onSign: { gold: 80, discontent: 4 } },
  { id: "terras-comuns", name: "Terras comuns", desc: "Pastagens e hortas comunitárias: esperança sobe e o solo agradece.", onSign: { hope: 6, discontent: -4 } },
];
export const lawById = (id: string): LawDef | undefined => LAWS.find((l) => l.id === id);

// ---------------------------------------------------------------- tecnologia
export interface TechDef {
  id: string; name: string; desc: string; cost: number; days: number; requires?: string;
}
export const TECHS: TechDef[] = [
  { id: "sementes", name: "Sementes resistentes", desc: "Culturas sofrem metade do dano da seca.", cost: 60, days: 24 },
  { id: "rodizio", name: "Rodízio de culturas", desc: "O solo cansa metade e se recupera mais rápido.", cost: 50, days: 20 },
  { id: "canais2", name: "Canais revestidos", desc: "Irrigação gasta metade da água.", cost: 90, days: 30, requires: "sementes" },
  { id: "medicina", name: "Medicina das ervas", desc: "Doenças e calor matam metade.", cost: 80, days: 28 },
  { id: "forjas", name: "Forjas melhores", desc: "Mineiros extraem ferro em dobro; soldados lutam melhor.", cost: 100, days: 32 },
  { id: "arados", name: "Arados de ferro", desc: "Plantio e colheita 40% mais rápidos.", cost: 70, days: 24, requires: "forjas" },
  { id: "celeiros2", name: "Celeiros ventilados", desc: "Quase nenhuma perda de comida estocada.", cost: 60, days: 22 },
  { id: "cartografia", name: "Cartografia", desc: "Expedições voltam com o dobro e raramente se perdem.", cost: 75, days: 26 },
  { id: "diplomacia", name: "Corpo diplomático", desc: "Relações com vizinhos melhoram sozinhas com o tempo.", cost: 85, days: 28 },
  { id: "muralhas2", name: "Engenharia de muralhas", desc: "Defesa da capital +30%.", cost: 110, days: 36, requires: "forjas" },
  { id: "cisterna2", name: "Cisterna profunda", desc: "A Grande Cisterna guarda 50% mais água.", cost: 130, days: 40, requires: "canais2" },
  { id: "imprensa", name: "Prensa de tipos", desc: "Livros e decretos para todos: esperança sobe devagar, para sempre.", cost: 120, days: 38, requires: "diplomacia" },
  { id: "criacao", name: "Criação seletiva", desc: "Reprodutores escolhidos: rebanhos crescem 60% mais rápido e rendem mais.", cost: 85, days: 30 },
  { id: "veterinaria", name: "Medicina veterinária", desc: "Doenças do gado quase desaparecem; vaqueiros dormem tranquilos.", cost: 75, days: 26, requires: "medicina" },
  { id: "terracos", name: "Terraceamento", desc: "Melhorar terrenos custa metade e rende o dobro nas colinas.", cost: 90, days: 30, requires: "rodizio" },
  { id: "defumacao", name: "Defumação e salga", desc: "Carne e peixe duram o ano todo: abate e pesca rendem +40%.", cost: 65, days: 22 },
  { id: "navegacao", name: "Navegação de cabotagem", desc: "Barcos maiores e cartas do litoral: porto e pesca rendem muito mais.", cost: 95, days: 30, requires: "cartografia" },
  { id: "polvora", name: "Pólvora e canhões", desc: "O trovão da coroa: defesa +45% e vizinhos recalculam a coragem.", cost: 150, days: 42, requires: "forjas" },
  { id: "moinhos-agua", name: "Moinhos de água", desc: "O rio trabalha por você: colheitas +15% e oficinas mais rápidas.", cost: 80, days: 26 },
  { id: "vidro", name: "Vidro soprado", desc: "Estufas melhores e janelas de verdade: culturas sofrem menos e a esperança sobe.", cost: 85, days: 28 },
];
export const techById = (id: string): TechDef | undefined => TECHS.find((t) => t.id === id);

// ------------------------------------------------------------------ vizinhos
export interface NeighborDef {
  id: string; name: string; ruler: string; personality: string; desc: string;
  x: number; y: number; color: string; baseRelation: number; strength: number;
  island?: boolean; // reino da ilha: o último, acessado só no fim do jogo
}
export const NEIGHBORS: NeighborDef[] = [
  { id: "vesskar", name: "Reino de Vesskar", ruler: "Rei Aldric, o Ambicioso", personality: "Ambicioso", desc: "De olho no seu delta desde antes da seca. Respeita força, despreza fraqueza.", x: 1240, y: 70, color: "#9d2c2c", baseRelation: -25, strength: 78 },
  { id: "salmira", name: "Porto Livre de Salmira", ruler: "Conselho dos Mercadores", personality: "Comerciante", desc: "Compra grão, vinho e ferro; vende tudo o resto. Amizade tem preço — e rende.", x: 170, y: 800, color: "#b7791f", baseRelation: 20, strength: 38 },
  { id: "orun", name: "Teocracia de Orun", ruler: "Sumo Sacerdote Heliodoro", personality: "Fanático", desc: "Vê o Sol Moribundo como castigo. Aprova fé e leis duras; condena festas.", x: 1260, y: 824, color: "#c9a227", baseRelation: -5, strength: 60 },
  { id: "khar", name: "Clãs da Montanha Khar", ruler: "Matriarca Bruxa Yara", personality: "Pacífico e duro", desc: "Pastores e mineiros das alturas. Leais a quem cumpre a palavra.", x: 335, y: 52, color: "#4a6a8a", baseRelation: 10, strength: 55 },
  { id: "lumea", name: "Reino de Lumea", ruler: "Rainha Serafina, a Verde", personality: "Protetora da floresta", desc: "Guardiões da grande floresta do norte. Amam quem planta árvores e odeiam quem desmata.", x: 700, y: 48, color: "#3f7a42", baseRelation: 15, strength: 48 },
  { id: "zhar", name: "Império de Zhar", ruler: "Imperador Kael, o Dourado", personality: "Expansionista", desc: "O império do deserto coleciona oásis e reinos pequenos. O seu é o próximo da lista.", x: 1342, y: 312, color: "#8a4a1f", baseRelation: -35, strength: 95 },
  { id: "piratas", name: "Piratas da Costa Negra", ruler: "Capitã Maré Negra", personality: "Predadora", desc: "Não têm capital, têm velas e um covil escondido na costa. Comércio com eles é possível — e vergonhoso.", x: 1080, y: 812, color: "#3a3a44", baseRelation: -20, strength: 52 },
  { id: "cinzas", name: "Horda das Cinzas", ruler: "Khan Ulgor, o Sem-Rosto", personality: "Devastadora", desc: "Cavaleiros das estepes queimadas. Não negociam: cobram tributo ou passam por cima.", x: 98, y: 56, color: "#5d4a3a", baseRelation: -45, strength: 88 },
  { id: "longinqua", name: "Reino da Ilha Longínqua", ruler: "Rainha Maré Alta", personality: "Soberana do mar", desc: "O último reino: uma ilha-cidade longe da terra firme, rica em pérolas e orgulho. Só recebe quem já dominou o continente — e chegou de navio.", x: 1562, y: 1130, color: "#2e7a8a", baseRelation: -10, strength: 122, island: true },
];


// ------------------------------------------------- reinos por tamanho
// Mundo menor, menos reinos — mas o mesmo jogo: progressão, economia e
// sistemas idênticos; só o tamanho, as proporções e quantos vizinhos e
// regiões cabem no continente mudam. A seed escolhe QUAIS reinos entram
// (um de cada temperamento, para o Pequeno continuar variado) e a Ilha
// Longínqua é sempre a última. Save de antes desta regra guarda o
// conjunto completo (8 + ilha) e continua exatamente como nasceu.
export const ALL_NEIGHBOR_IDS = NEIGHBORS.map((n) => n.id);
export const ALL_REGION_IDS = REGIONS.map((r) => r.id);
const NEIGHBOR_ARCHETYPES: [string, string][] = [
  ["salmira", "orun"],     // comércio / fé
  ["vesskar", "zhar"],     // ambição / império
  ["lumea", "khar"],       // floresta / montanha
  ["piratas", "cinzas"],   // perigo do mar / perigo da estepe
];
const REGION_ARCHETYPES: [string, string][] = [
  ["floresta", "montanha"], // madeira / pedra e ferro
  ["lago", "pantano"],      // peixe / ervas e arroz
  ["planicie", "oasis"],    // rebanhos / sal e tâmaras
  ["costa", "floresta"],    // mar / mata (a floresta só entra uma vez)
];
function pickByArchetype(
  pairs: [string, string][], count: number, seedNum: number, salt: number,
): string[] {
  const rng = seedRng((seedNum ^ salt) >>> 0);
  const chosen: string[] = [];
  const leftovers: string[] = [];
  for (const [a, b] of pairs) {
    const first = rng() < 0.5 ? a : b;
    const other = first === a ? b : a;
    if (!chosen.includes(first)) chosen.push(first);
    if (!leftovers.includes(other) && !chosen.includes(other)) leftovers.push(other);
  }
  // embaralha os que sobraram com a mesma seed e completa a contagem
  for (let i = leftovers.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [leftovers[i], leftovers[j]] = [leftovers[j]!, leftovers[i]!];
  }
  for (const id of leftovers) {
    if (chosen.length >= count) break;
    if (!chosen.includes(id)) chosen.push(id);
  }
  return chosen.slice(0, count);
}
export function worldNeighborIds(size: WorldSizeDef, seedNum: number): string[] {
  if (size.neighborCount >= 8) return [...ALL_NEIGHBOR_IDS];
  return [...pickByArchetype(NEIGHBOR_ARCHETYPES, size.neighborCount, seedNum, 0x4e494748), ISLAND_NEIGHBOR_ID];
}
export function worldRegionIds(size: WorldSizeDef, seedNum: number): string[] {
  if (size.regionCount >= 7) return [...ALL_REGION_IDS];
  return [...pickByArchetype(REGION_ARCHETYPES, size.regionCount, seedNum, 0x52454749), ISLAND_REGION_ID];
}
// Conjuntos ativos do mundo em cena (quem desenha, negocia e funda lê daqui).
export const activeNeighbors = (): NeighborDef[] =>
  NEIGHBORS.filter((n) => WORLD.neighborIds.includes(n.id));
export const activeRegions = (): RegionDef[] =>
  REGIONS.filter((r) => WORLD.regionIds.includes(r.id));

// ------------------------------------------------------- mundo por seed
// Geração de mundo no estilo Minecraft: a seed alimenta campos de ruído
// independentes (continentalidade, erosão, picos-e-vales, temperatura e
// umidade — cada sistema com seu sal, como as "feature seeds" de lá), e
// o relevo nasce do cruzamento deles. Bioma é tabela temperatura ×
// umidade × elevação; rio desce o relevo de verdade (busca de menor
// custo até o mar); lago é depressão que encheu; região, vizinho e
// ameaça são "estruturas" colocadas onde o bioma combina, com distância
// mínima entre elas. Mesma seed = mesmo mundo, célula por célula, em
// qualquer aparelho. Seed vazia/clássica mantém o continente original,
// para saves antigos continuarem no mesmo mapa.
//
// A geografia ativa vive nos objetos mutáveis (RIVERS, LAKE, SEA_Y,
// CAPITAL, REGIONS, NEIGHBORS, THREATS e WORLD.grid): applyWorld troca o
// conteúdo sem trocar as referências, então motor, render e pathfinding
// leem o mundo novo sem precisar saber que ele mudou.
export type StartMode = "aleatorio" | "delta" | "costa" | "montanha";
export interface BiomeBlob { x: number; y: number; rx: number; ry: number }
export interface WorldLabel { name: string; x: number; y: number; kind: "terra" | "agua" }
// Pontos de interesse da seed: ruínas, mina antiga, bosque sagrado e
// companhia espalhados pela fronteira. Descobrir (explorar o lugar)
// rende tesouro/conhecimento uma vez — exploração com recompensa.
export type PoiKind = "ruina" | "mina" | "bosque" | "torre" | "fonte" | "tumulo" | "farol" | "circulo";
export interface PoiDef { id: string; kind: PoiKind; name: string; x: number; y: number }
export const POI_LABELS: Record<PoiKind, string> = {
  ruina: "Ruínas antigas", mina: "Mina abandonada", bosque: "Bosque sagrado",
  torre: "Torre de vigia caída", fonte: "Fonte cristalina", tumulo: "Túmulo de rei antigo",
  farol: "Farol velho", circulo: "Círculo de pedras",
};
export interface WorldGen {
  seedText: string; seedNum: number; classic: boolean; startMode: StartMode;
  sizeId: WorldSizeId; width: number; height: number;
  ox: number; oy: number; gridCols: number; gridRows: number; spread: number;
  start: { x: number; y: number }; startLabel: string; startTraits: string[];
  startBiome: string;
  rivers: [number, number][][]; lake: { x: number; y: number; rx: number; ry: number };
  seaY: number; seaPoint: { x: number; y: number };
  forests: BiomeBlob[]; desert: BiomeBlob; swamp: BiomeBlob;
  meadow: BiomeBlob; dry: BiomeBlob; hills: BiomeBlob; coast: BiomeBlob;
  peaks: [number, number, number][]; oasis: { x: number; y: number };
  regionPos: Record<string, { x: number; y: number }>;
  neighborPos: Record<string, { x: number; y: number }>;
  // Quem existe neste mundo: tamanho menor = menos reinos/regiões no
  // continente (a Ilha Longínqua sempre é a última). Save antigo guarda
  // o conjunto completo de quando nasceu — nunca perde um reino.
  neighborIds: string[];
  regionIds: string[];
  // A ilha do último reino: terra erguida no mar, longe da terra firme.
  island: { x: number; y: number; rx: number; ry: number; distMainland: number };
  threatFrom: Record<string, { x: number; y: number }>;
  pois: PoiDef[];
  grid: WorldGrid;
  labels: WorldLabel[];
  biomeShares: { id: BiomeId; name: string; color: string; share: number }[];
  landShare: number;
}
export const CLASSIC_SEED = "classico";

// Seed no formato Minecraft: número (inclusive negativo, até 19 dígitos)
// é usado como está; palavra vira número por hash, como lá. A mesma
// seed escrita do mesmo jeito gera o mesmo mundo para sempre.
export function parseSeed(text: string): { seedNum: number; label: string; numeric: boolean } {
  const t = text.trim().toLowerCase();
  if (/^[+-]?\d{1,19}$/.test(t)) {
    let v = BigInt(t);
    // splitmix64: espalha os 64 bits para o gerador de 32 bits do jogo
    v = (v + 0x9e3779b97f4a7c15n) & 0xffffffffffffffffn;
    v = ((v ^ (v >> 30n)) * 0xbf58476d1ce4e5b9n) & 0xffffffffffffffffn;
    v = ((v ^ (v >> 27n)) * 0x94d049bb133111ebn) & 0xffffffffffffffffn;
    v = v ^ (v >> 31n);
    const seedNum = Number((v ^ (v >> 32n)) & 0xffffffffn) >>> 0;
    return { seedNum, label: BigInt(t).toString(), numeric: true };
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return { seedNum: h >>> 0, label: t, numeric: false };
}
export function hashSeedText(text: string): number {
  return parseSeed(text).seedNum;
}
function seedRng(seedNum: number) {
  let a = seedNum >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Sortear seed: número de 64 bits com sinal, igual ao Minecraft mostra.
export function randomSeedText(): string {
  const hi = BigInt((Math.random() * 0x100000000) >>> 0);
  const lo = BigInt((Math.random() * 0x100000000) >>> 0);
  let v = (hi << 32n) | lo;
  if (v >= 0x8000000000000000n) v -= 0x10000000000000000n;
  return v.toString();
}
export const blobNorm = (b: BiomeBlob, x: number, y: number) =>
  ((x - b.x) / b.rx) ** 2 + ((y - b.y) / b.ry) ** 2;

const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smoothstep = (a: number, b: number, x: number) => {
  const t = clampN((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const spline = (pts: [number, number][], x: number): number => {
  if (x <= pts[0]![0]) return pts[0]![1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i]![0]) {
      const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return pts[pts.length - 1]![1];
};

// Ruído de gradiente (Perlin) com permutação da seed + fBm: a matéria
// prima de todos os campos. Cada campo usa um sal diferente, então
// mudar a umidade não mexe no relevo — igual aos noises separados do
// Minecraft (continentalness, erosion, weirdness, temperature, humidity).
interface NoiseField { fbm: (x: number, y: number, oct: number) => number }
function makeNoise(seed: number): NoiseField {
  const rng = seedRng(seed);
  const perm = new Uint8Array(512);
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [base[i], base[j]] = [base[j]!, base[i]!];
  }
  for (let i = 0; i < 512; i++) perm[i] = base[i & 255]!;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const grad = (h: number, x: number, y: number) => {
    switch (h & 7) {
      case 0: return x + y; case 1: return x - y;
      case 2: return -x + y; case 3: return -x - y;
      case 4: return x; case 5: return -x;
      case 6: return y; default: return -y;
    }
  };
  const noise2 = (x: number, y: number): number => {
    const xi = Math.floor(x) & 255, yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x), yf = y - Math.floor(y);
    const u = fade(xf), v = fade(yf);
    const aa = perm[perm[xi]! + yi]!, ab = perm[perm[xi]! + yi + 1]!;
    const ba = perm[perm[xi + 1]! + yi]!, bb = perm[perm[xi + 1]! + yi + 1]!;
    const l1 = grad(aa, xf, yf) + u * (grad(ba, xf - 1, yf) - grad(aa, xf, yf));
    const l2 = grad(ab, xf, yf - 1) + u * (grad(bb, xf - 1, yf - 1) - grad(ab, xf, yf - 1));
    return (l1 + v * (l2 - l1)) * 1.4142; // ~[-1, 1]
  };
  return {
    fbm: (x, y, oct) => {
      let amp = 1, freq = 1, sum = 0, norm = 0;
      for (let o = 0; o < oct; o++) {
        sum += amp * noise2(x * freq, y * freq);
        norm += amp;
        amp *= 0.5; freq *= 2.03;
      }
      return sum / norm;
    },
  };
}

// Distância (em células) até a fonte mais perto, BFS multi-fonte com teto.
function distanceField(isSource: (idx: number) => boolean, cap = 40): Uint8Array {
  const dist = new Uint8Array(GRID_COLS * GRID_ROWS).fill(cap);
  const queue = new Int32Array(GRID_COLS * GRID_ROWS);
  let head = 0, tail = 0;
  for (let i = 0; i < dist.length; i++) {
    if (isSource(i)) { dist[i] = 0; queue[tail++] = i; }
  }
  while (head < tail) {
    const i = queue[head++]!;
    const d = dist[i]! + 1;
    if (d >= cap) continue;
    const cx = i % GRID_COLS;
    if (cx > 0 && dist[i - 1]! > d) { dist[i - 1] = d; queue[tail++] = i - 1; }
    if (cx < GRID_COLS - 1 && dist[i + 1]! > d) { dist[i + 1] = d; queue[tail++] = i + 1; }
    if (i >= GRID_COLS && dist[i - GRID_COLS]! > d) { dist[i - GRID_COLS] = d; queue[tail++] = i - GRID_COLS; }
    if (i < dist.length - GRID_COLS && dist[i + GRID_COLS]! > d) { dist[i + GRID_COLS] = d; queue[tail++] = i + GRID_COLS; }
  }
  return dist;
}

// Componentes conexos de um conjunto de biomas (a "mancha" de cada um).
function biomeComponents(biome: Uint8Array, ids: Set<number>): { cells: number[]; cx: number; cy: number }[] {
  const wanted = new Uint8Array(64);
  for (const id of ids) if (id < 64) wanted[id] = 1;
  const seen = new Uint8Array(biome.length);
  const out: { cells: number[]; cx: number; cy: number }[] = [];
  const stack = new Int32Array(biome.length);
  for (let i = 0; i < biome.length; i++) {
    if (seen[i] || !wanted[biome[i]!]) continue;
    const cells: number[] = [];
    let sx = 0, sy = 0, sp = 0;
    stack[sp++] = i;
    seen[i] = 1;
    while (sp > 0) {
      const c = stack[--sp]!;
      cells.push(c);
      const ccx = c % GRID_COLS, ccy = (c - ccx) / GRID_COLS;
      sx += ccx * GRID_CELL - WORLD_OX + GRID_CELL / 2;
      sy += ccy * GRID_CELL - WORLD_OY + GRID_CELL / 2;
      if (ccx > 0 && !seen[c - 1] && wanted[biome[c - 1]!]) { seen[c - 1] = 1; stack[sp++] = c - 1; }
      if (ccx < GRID_COLS - 1 && !seen[c + 1] && wanted[biome[c + 1]!]) { seen[c + 1] = 1; stack[sp++] = c + 1; }
      if (c >= GRID_COLS && !seen[c - GRID_COLS] && wanted[biome[c - GRID_COLS]!]) { seen[c - GRID_COLS] = 1; stack[sp++] = c - GRID_COLS; }
      if (c < biome.length - GRID_COLS && !seen[c + GRID_COLS] && wanted[biome[c + GRID_COLS]!]) { seen[c + GRID_COLS] = 1; stack[sp++] = c + GRID_COLS; }
    }
    out.push({ cells, cx: sx / cells.length, cy: sy / cells.length });
  }
  return out.sort((a, b) => b.cells.length - a.cells.length);
}
function blobFromComponent(comp: { cells: number[]; cx: number; cy: number }): BiomeBlob {
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const c of comp.cells) {
    const p = cellCenter(c);
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return {
    x: Math.round(comp.cx), y: Math.round(comp.cy),
    rx: Math.round(clampN((maxX - minX) / 2 + 30, 70, 360)),
    ry: Math.round(clampN((maxY - minY) / 2 + 24, 52, 260)),
  };
}

// Rio descendo o relevo: Dijkstra da nascente até o mar/lago, pagando
// caro por subir e por atravessar terra alta — o caminho que a água
// faria, com meandro do ruído. Tributário paga barato perto de rio que
// já existe, então deságua nele em vez de cruzar o mapa sozinho.
function traceRiver(
  elev: Float32Array, water: Uint8Array, distToWater: Uint8Array, salt: number,
  source: number, joinRiver: boolean,
): number[] {
  const N = GRID_COLS * GRID_ROWS;
  const cost = new Float32Array(N).fill(Infinity);
  const from = new Int32Array(N).fill(-1);
  const heapIdx: number[] = [];
  const heapCost: number[] = [];
  const push = (idx: number, c: number) => {
    heapIdx.push(idx); heapCost.push(c);
    let i = heapIdx.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapCost[p]! <= heapCost[i]!) break;
      [heapIdx[p], heapIdx[i]] = [heapIdx[i]!, heapIdx[p]!];
      [heapCost[p], heapCost[i]] = [heapCost[i]!, heapCost[p]!];
      i = p;
    }
  };
  const pop = (): number => {
    const top = heapIdx[0]!;
    const lastIdx = heapIdx.pop()!, lastCost = heapCost.pop()!;
    if (heapIdx.length) {
      heapIdx[0] = lastIdx; heapCost[0] = lastCost;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < heapIdx.length && heapCost[l]! < heapCost[m]!) m = l;
        if (r < heapIdx.length && heapCost[r]! < heapCost[m]!) m = r;
        if (m === i) break;
        [heapIdx[m], heapIdx[i]] = [heapIdx[i]!, heapIdx[m]!];
        [heapCost[m], heapCost[i]] = [heapCost[i]!, heapCost[m]!];
        i = m;
      }
    }
    return top;
  };
  cost[source] = 0;
  push(source, (distToWater[source] ?? 40) * 0.85);
  let target = -1;
  let guard = 0;
  while (heapIdx.length && guard++ < N) {
    const cur = pop();
    const cc = cost[cur]!;
    if (cur !== source && (water[cur] === 1 || water[cur] === 2 || (joinRiver && water[cur] === 3))) {
      target = cur;
      break;
    }
    const cx = cur % GRID_COLS, cy = Math.floor(cur / GRID_COLS);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx, ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
        const n = ny * GRID_COLS + nx;
        const stepLen = dx !== 0 && dy !== 0 ? 1.414 : 1;
        const uphill = Math.max(0, elev[n]! - elev[cur]!);
        const grain = ((Math.imul(nx + salt, 374761393) + Math.imul(ny, 668265263)) >>> 9) % 100 / 100;
        let step = stepLen * (1 + Math.max(0, elev[n]!) * 0.055 + uphill * 2.6 + grain * 1.35);
        if (water[n] === 3) step *= joinRiver ? 0.12 : 2.4; // tributário junta; rio principal não se cruza
        if (water[n] === 1 || water[n] === 2) step *= 0.3;
        const nc = cc + step;
        if (nc < cost[n]!) {
          cost[n] = nc;
          from[n] = cur;
          push(n, nc + (distToWater[n] ?? 40) * 0.85);
        }
      }
    }
  }
  if (target < 0) return [];
  const path: number[] = [];
  let cur = target;
  while (cur >= 0) {
    path.push(cur);
    if (cur === source) break;
    cur = from[cur]!;
  }
  return path.reverse();
}

// Suaviza o caminho de células (Chaikin) e simplifica: rio de verdade
// não anda em escadinha de grade.
function smoothRiverPath(cells: number[]): [number, number][] {
  let pts: [number, number][] = cells.map((c) => {
    const p = cellCenter(c);
    return [p.x, p.y];
  });
  for (let iter = 0; iter < 2; iter++) {
    const next: [number, number][] = [pts[0]!];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
  }
  const out: [number, number][] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 26) {
      out.push([p[0], p[1]]);
    }
  }
  const tail = pts[pts.length - 1]!;
  out.push([tail[0], tail[1]]);
  // meandro: o rio serpenteia em vez de descer em canal reto
  const phase = ((Math.imul(Math.round(out[0]![0]) + 7, 374761393) >>> 9) % 628) / 100;
  let dist = 0;
  for (let i = 1; i + 1 < out.length; i++) {
    const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
    dist += Math.hypot(b[0] - a[0], b[1] - a[1]);
    const dx = c[0] - a[0], dy = c[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const amp = Math.min(16, 3 + dist / 64);
    const off = Math.sin(dist / 54 + phase) * amp;
    b[0] += (-dy / len) * off;
    b[1] += (dx / len) * off;
  }
  return out.map(([x, y]) => [Math.round(x), Math.round(y)] as [number, number]);
}

// Continente clássico: a geografia desenhada à mão das primeiras
// versões, agora também em grade (mesmos rios, lago, costa e biomas),
// para save antigo continuar exatamente no mesmo lugar.
function classicWorld(): WorldGen {
  const rivers: [number, number][][] = [
    [[1090, 8], [1000, 110], [930, 240], [890, 380], [868, 520], [822, 670], [768, 800], [728, 905], [714, 962]],
    [[445, 20], [425, 140], [412, 255], [406, 385], [402, 525], [408, 665], [432, 795], [468, 905], [484, 962]],
    [[470, -325], [452, -195], [445, 20], [442, 54]],
    [[1130, -325], [1110, -175], [1090, 8], [1082, 44]],
  ];
  const lake = { x: 330, y: 255, rx: 64, ry: 42 };
  const seaY = 862;
  const forests: BiomeBlob[] = [{ x: 215, y: 190, rx: 250, ry: 175 }, { x: 215, y: 640, rx: 260, ry: 185 }];
  const desert: BiomeBlob = { x: 1180, y: 745, rx: 275, ry: 135 };
  const swamp: BiomeBlob = { x: 215, y: 445, rx: 205, ry: 105 };
  const meadow: BiomeBlob = { x: 215, y: 640, rx: 260, ry: 185 };
  const dry: BiomeBlob = { x: 1130, y: 430, rx: 300, ry: 200 };
  const hills: BiomeBlob = { x: 700, y: 110, rx: 260, ry: 95 };
  const peaks: [number, number, number][] = [[982, 152, 70], [1082, 98, 96], [1192, 132, 86], [1302, 88, 72], [1032, 208, 52], [1152, 198, 58], [-390, -270, 84], [1780, -290, 98], [1900, 70, 76], [-470, 110, 66]];
  const oasis = { x: 1248, y: 752 };
  // A Ilha Longínqua do continente clássico: terra de verdade no Mar do
  // Sul, longe da costa (a borda da terra firme fica em y≈862).
  const island = { x: 1580, y: 1140, rx: 132, ry: 96, distMainland: 278 };
  const N = GRID_COLS * GRID_ROWS;
  const elev = new Float32Array(N), temp = new Float32Array(N), hum = new Float32Array(N);
  const biome = new Uint8Array(N), water = new Uint8Array(N);
  // rios carimbados na grade (amostrar a polilinha, não medir distância
  // de cada célula até cada segmento)
  for (const line of rivers) {
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!, b = line[i + 1]!;
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(seg / 6));
      for (let k = 0; k <= steps; k++) {
        const x = a[0] + ((b[0] - a[0]) * k) / steps;
        const y = a[1] + ((b[1] - a[1]) * k) / steps;
        const ccx = Math.floor((x + WORLD_OX) / GRID_CELL);
        const ccy = Math.floor((y + WORLD_OY) / GRID_CELL);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = ccx + dx, ny = ccy + dy;
            if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
            if (Math.hypot(dx, dy) <= 1.35) water[ny * GRID_COLS + nx] = 3;
          }
        }
      }
    }
  }
  const distRiverClassic = distanceField((i) => water[i] === 3);
  for (let idx = 0; idx < N; idx++) {
    const { x, y } = cellCenter(idx);
    let e = 9 + clampN((430 - y) / 60, -6, 14);
    for (const [px, py, pr] of peaks) {
      const d2 = (x - px) ** 2 + (y - py) ** 2;
      e += 58 * Math.exp(-d2 / (2 * (pr * 0.85) ** 2));
    }
    if (blobNorm(hills, x, y) < 1) e += 13 * (1 - blobNorm(hills, x, y));
    if (y > seaY) e = -8 - (y - seaY) / 14;
    // ilha: perfil de monte suave com praia na borda e mata no miolo
    const islNorm = ((x - island.x) / island.rx) ** 2 + ((y - island.y) / island.ry) ** 2
      + Math.sin(Math.atan2(y - island.y, x - island.x) * 3 + 1.2) * 0.13;
    const onIsland = islNorm < 1;
    if (onIsland) e = 1.1 + (1 - islNorm) * 27;
    elev[idx] = e;
    temp[idx] = clampN(-0.5 + ((y + WORLD_OY) / WORLD_H) * 1.35 - Math.max(0, e) * 0.006, -1, 1);
    const inLakeC = ((x - lake.x) / lake.rx) ** 2 + ((y - lake.y) / lake.ry) ** 2 < 1;
    const inOasis = Math.hypot(x - oasis.x, y - oasis.y) < 26;
    if (onIsland) water[idx] = 0;
    else if (y > seaY + 6) water[idx] = 1;
    else if (inLakeC || inOasis) water[idx] = 2;
    hum[idx] = onIsland ? 0.72 : blobNorm(desert, x, y) < 1 ? 0.16 : blobNorm(swamp, x, y) < 1 ? 0.85
      : forests.some((f) => blobNorm(f, x, y) < 1) ? 0.68 : 0.5;
    let b: BiomeId;
    if (water[idx] === 1) b = "oceano";
    else if (water[idx] === 2) b = "lago";
    else if (water[idx] === 3) b = "rio";
    else if (onIsland) b = e < 3.4 ? "praia" : islNorm < 0.42 ? "floresta" : "pradaria";
    else if (y > seaY - 46) b = "praia";
    else if (blobNorm(desert, x, y) < 1 || (x > 1500 && y > 380)) b = "deserto";
    else if (e > 52) b = "picos-gelados";
    else if (e > 36) b = "montanha";
    else if (blobNorm(swamp, x, y) < 1) b = "pantano";
    else if (forests.some((f) => blobNorm(f, x, y) < 1) || (y < -60 && x < 900)) b = y < 120 ? "taiga" : "floresta";
    else if (blobNorm(meadow, x, y) < 1 || (x < -120 && y >= 380)) b = "delta";
    else if (distRiverClassic[idx]! <= 11 && y > seaY * 0.52) b = "delta";
    else if (blobNorm(dry, x, y) < 1) b = "savana";
    else if (blobNorm(hills, x, y) < 1 || y < 235) b = "colinas";
    else b = "pradaria";
    biome[idx] = BIOME_INDEX[b];
  }
  const grid: WorldGrid = {
    elev, temp, hum, biome, water,
    distWater: distanceField((i) => water[i]! > 0),
    distRiver: distRiverClassic,
  };
  return {
    seedText: CLASSIC_SEED, seedNum: hashSeedText(CLASSIC_SEED), classic: true, startMode: "aleatorio",
    sizeId: "medio-legado", width: 2700, height: 1890, ox: 650, oy: 455,
    gridCols: 270, gridRows: 189, spread: 1,
    start: { x: 700, y: 470 }, startLabel: "Coração do continente",
    startTraits: ["entre os dois rios", "terra boa para plantar", "mata e montanha ao alcance"],
    startBiome: "Pradaria",
    rivers, lake, seaY, seaPoint: { x: 700, y: 1040 },
    forests, desert, swamp, meadow, dry, hills,
    coast: { x: 700, y: seaY - 40, rx: 620, ry: 60 },
    peaks, oasis,
    regionPos: Object.fromEntries(REGIONS.map((r) => [r.id, { x: r.x, y: r.y }])),
    neighborPos: Object.fromEntries(NEIGHBORS.map((n) => [n.id, { x: n.x, y: n.y }])),
    neighborIds: [...ALL_NEIGHBOR_IDS],
    regionIds: [...ALL_REGION_IDS],
    island,
    threatFrom: Object.fromEntries(THREATS.map((t) => [t.id, { x: t.from.x, y: t.from.y }])),
    pois: [
      { id: "poi-classico-0", kind: "ruina", name: "Ruínas de Salmira Velha", x: -260, y: 240 },
      { id: "poi-classico-1", kind: "mina", name: "Mina dos Khar Antigos", x: 1520, y: 120 },
      { id: "poi-classico-2", kind: "bosque", name: "Bosque Sagrado do Norte", x: 120, y: -240 },
      { id: "poi-classico-3", kind: "torre", name: "Torre do Vento Leste", x: 1760, y: 520 },
      { id: "poi-classico-4", kind: "fonte", name: "Fonte Cristalina", x: 520, y: 760 },
      { id: "poi-classico-5", kind: "circulo", name: "Círculo de Pedras da Estepe", x: -420, y: 640 },
    ],
    grid,
    labels: [
      { name: "Floresta do Norte", x: 215, y: 118, kind: "terra" },
      { name: "Montanhas Khar", x: 1180, y: 250, kind: "terra" },
      { name: "Deserto de Sal", x: 1180, y: 650, kind: "terra" },
      { name: "Delta", x: 215, y: 640, kind: "terra" },
      { name: "Colinas do Vento", x: 560, y: 92, kind: "terra" },
      { name: "Planície Dourada", x: 1190, y: 322, kind: "terra" },
      { name: "Lago Espelho", x: lake.x, y: lake.y - lake.ry - 16, kind: "agua" },
      { name: "Costa das Marés", x: 992, y: seaY - 96, kind: "terra" },
      { name: "Floresta Antiga", x: -360, y: -300, kind: "terra" },
      { name: "Cordilheira do Norte", x: 1780, y: -300, kind: "terra" },
      { name: "Estepes do Leste", x: 1880, y: 430, kind: "terra" },
      { name: "Planície dos Rios", x: -440, y: 580, kind: "terra" },
      { name: "Mar do Sul", x: 700, y: seaY + 178, kind: "agua" },
      { name: "Ilha Longínqua", x: island.x, y: island.y - island.ry - 34, kind: "terra" },
    ],
    biomeShares: biomeSharesOf(biome),
    landShare: 0.72,
  };
}

function biomeSharesOf(biome: Uint8Array): WorldGen["biomeShares"] {
  const counts = new Array(BIOMES.length).fill(0) as number[];
  for (const b of biome) counts[b] = (counts[b] ?? 0) + 1;
  return BIOMES
    .map((def, i) => ({ id: def.id, name: def.name, color: def.color, share: (counts[i] ?? 0) / biome.length }))
    .filter((s) => s.share > 0.004)
    .sort((a, b) => b.share - a.share);
}

// ------------------------------------------------------------ geração
// Cache pequeno: prévia, fundo da tela inicial e fundação pedem o mesmo
// mundo em sequência — gerar uma vez basta.
const worldCache = new Map<string, WorldGen>();

export function generateWorld(
  seedTextRaw: string,
  startMode: StartMode = "aleatorio",
  // Save de gerador antigo: a Casa Central já existe num ponto — se ele
  // continua terra firme no mundo novo da seed, a vila fica onde estava.
  forcedStart?: { x: number; y: number },
  // Tamanho do mundo (Pequeno/Médio/Grande). Mesma seed + mesmo tamanho
  // = mesmo mundo; tamanho diferente gera outro mundo da mesma seed.
  sizeId: WorldSizeId = "medio-legado",
  // Save antigo guarda o conjunto de reinos/regiões de quando nasceu
  // (completo); mundo novo deixa a regra do tamanho escolher pela seed.
  forcedSets?: { neighborIds?: string[]; regionIds?: string[] },
): WorldGen {
  const parsed = parseSeed(seedTextRaw);
  const seedText = parsed.label || CLASSIC_SEED;
  const sizeDef = worldSizeDef(sizeId);
  const neighborIds = forcedSets?.neighborIds?.length
    ? [...forcedSets.neighborIds] : worldNeighborIds(sizeDef, parsed.seedNum);
  const regionIds = forcedSets?.regionIds?.length
    ? [...forcedSets.regionIds] : worldRegionIds(sizeDef, parsed.seedNum);
  const cacheKey = `${seedText}|${startMode}|${sizeId}|${neighborIds.join(",")}|${regionIds.join(",")}${forcedStart ? `|@${Math.round(forcedStart.x)},${Math.round(forcedStart.y)}` : ""}`;
  const cached = worldCache.get(cacheKey);
  if (cached) {
    // o tamanho ativo acompanha o mundo pedido (prévia/fundação/save)
    setWorldSize(sizeId);
    return cached;
  }
  setWorldSize(sizeId);
  // O continente clássico desenhado à mão é o Médio legado dos saves
  // antigos; nos tamanhos novos a seed "classico" gera mundo novo.
  const world = seedText === CLASSIC_SEED && sizeId === "medio-legado"
    ? { ...classicWorld(), startMode }
    : generateSeededWorld(seedText, parsed.seedNum, startMode, forcedStart, neighborIds, regionIds);
  worldCache.set(cacheKey, world);
  // teto de memória: grade do Grande passa de 4MB; três mundos bastam
  // (o em cena, a prévia e o fundo) sem segurar o aparelho
  if (worldCache.size > 3) {
    const first = worldCache.keys().next().value;
    if (first) worldCache.delete(first);
  }
  return world;
}

function generateSeededWorld(
  seedText: string, seedNum: number, startMode: StartMode,
  forcedStart?: { x: number; y: number },
  neighborIds: string[] = [...ALL_NEIGHBOR_IDS],
  regionIds: string[] = [...ALL_REGION_IDS],
): WorldGen {
  const rng = seedRng(seedNum ^ 0x51ab3);
  const spread = WORLD_SIZE.spread;
  // Ponto do continente conhecido espalhado pelo tamanho do mundo:
  // no Grande, reinos/regiões/nascentes moram proporcionalmente longe.
  const spreadX = (x: number) => 700 + (x - 700) * spread;
  const spreadY = (y: number) => 470 + (y - 470) * spread;
  const N = GRID_COLS * GRID_ROWS;
  const elev = new Float32Array(N), temp = new Float32Array(N), hum = new Float32Array(N);
  const biome = new Uint8Array(N), water = new Uint8Array(N);

  // Campos de ruído, um sal por sistema (como no Minecraft).
  const nCont = makeNoise(seedNum ^ 0x1a2b3c);
  const nErosion = makeNoise(seedNum ^ 0x4d5e6f);
  const nWeird = makeNoise(seedNum ^ 0x708192);
  const nWarp = makeNoise(seedNum ^ 0xa3b4c5);
  const nTemp = makeNoise(seedNum ^ 0xd6e7f8);
  const nHum = makeNoise(seedNum ^ 0x091a2b);
  const nDetail = makeNoise(seedNum ^ 0x3c4d5e);

  // Campos suaves são amostrados em meia resolução e interpolados —
  // o Minecraft faz o mesmo com biomas em "quart resolution". O detalhe
  // fino entra depois, em resolução cheia, só onde importa (relevo).
  const FC = Math.ceil(GRID_COLS / 3) + 1, FR = Math.ceil(GRID_ROWS / 3) + 1;
  const fCont = new Float32Array(FC * FR), fEro = new Float32Array(FC * FR);
  const fPv = new Float32Array(FC * FR), fRidge = new Float32Array(FC * FR);
  const fTemp = new Float32Array(FC * FR), fHum = new Float32Array(FC * FR);
  for (let fy = 0; fy < FR; fy++) {
    for (let fx = 0; fx < FC; fx++) {
      const x = fx * GRID_CELL * 3 - WORLD_OX, y = fy * GRID_CELL * 3 - WORLD_OY;
      const i = fy * FC + fx;
      // domain warp: a costa entorta como costa de verdade, não como círculo
      const qx = x + nWarp.fbm(x / 540, y / 540, 2) * 190;
      const qy = y + nWarp.fbm(x / 540 + 31.7, y / 540 - 11.3, 2) * 150;
      let cont = nCont.fbm(qx / 760, qy / 760, 4) * 1.12;
      cont += clampN((520 - y) / 980, -0.62, 0.38); // mar ao sul, terra ao norte
      cont -= smoothstep(1120, 1680, Math.abs(x - 700)) * 0.22; // fronteiras respiram
      fCont[i] = cont;
      fEro[i] = nErosion.fbm(x / 620 + 13.7, y / 620 - 7.1, 3);
      const weird = nWeird.fbm(x / 480 - 4.2, y / 480 + 9.3, 3);
      fPv[i] = clampN(1 - Math.abs(3 * Math.abs(weird) - 2), -1, 1); // picos-e-vales
      const r = 1 - Math.abs(nWeird.fbm(x / 290 + 51.2, y / 290 - 23.8, 3));
      fRidge[i] = r * r;
      fTemp[i] = nTemp.fbm(x / 700, y / 700, 2);
      fHum[i] = nHum.fbm(x / 580 + 31.4, y / 580 - 17.9, 3);
    }
  }
  const colX0 = new Int32Array(GRID_COLS), colTx = new Float32Array(GRID_COLS);
  const rowY0 = new Int32Array(GRID_ROWS), rowTy = new Float32Array(GRID_ROWS);
  for (let cx = 0; cx < GRID_COLS; cx++) {
    const gx = clampN(cx / 3, 0, FC - 1.001);
    colX0[cx] = Math.floor(gx); colTx[cx] = gx - colX0[cx]!;
  }
  for (let cy = 0; cy < GRID_ROWS; cy++) {
    const gy = clampN(cy / 3, 0, FR - 1.001);
    rowY0[cy] = Math.floor(gy); rowTy[cy] = gy - rowY0[cy]!;
  }
  const sampleField = (f: Float32Array, cx: number, cy: number): number => {
    const x0 = colX0[cx]!, y0 = rowY0[cy]!, tx = colTx[cx]!, ty = rowTy[cy]!;
    const a = f[y0 * FC + x0]!, b = f[y0 * FC + x0 + 1]!;
    const c = f[(y0 + 1) * FC + x0]!, d = f[(y0 + 1) * FC + x0 + 1]!;
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };

  const CONT_SPLINE: [number, number][] = [
    [-1.1, -40], [-0.62, -27], [-0.36, -11], [-0.21, -2.6], [-0.12, 1.3],
    [0.05, 6.5], [0.3, 13.5], [0.55, 24], [0.82, 38], [1.2, 52],
  ];
  for (let cy = 0; cy < GRID_ROWS; cy++) {
    for (let cx = 0; cx < GRID_COLS; cx++) {
      const idx = cy * GRID_COLS + cx;
      const x = cx * GRID_CELL - WORLD_OX + GRID_CELL / 2;
      const y = cy * GRID_CELL - WORLD_OY + GRID_CELL / 2;
      const cont = sampleField(fCont, cx, cy);
      const erosion = sampleField(fEro, cx, cy);
      const pv = sampleField(fPv, cx, cy);
      const ridge = sampleField(fRidge, cx, cy);
      let e = spline(CONT_SPLINE, cont);
      // montanha onde a erosão é baixa e os picos-e-vales sobem
      const mountain = smoothstep(0.16, -0.56, erosion) * smoothstep(0.04, 0.76, pv);
      e += mountain * (18 + ridge * 54);
      e += nDetail.fbm(x / 235, y / 235, 2) * 6.2 * (0.35 + 0.65 * smoothstep(0.55, -0.25, erosion));
      e += (((Math.imul(cx + 1, 374761393) + Math.imul(cy + 1, 668265263)) >>> 9) % 100) / 100 * 1.6 - 0.8;
      // vale onde os picos-e-vales descem e a erosão manda
      if (e > 3) e -= smoothstep(-0.5, -0.95, pv) * smoothstep(0.05, 0.7, erosion) * 7.5;
      elev[idx] = e;
    }
  }
  // Calibragem do nível do mar: ~70% de terra no continente conhecido,
  // seja qual for a seed (mundo jogável sempre, formato sempre novo).
  {
    const core: number[] = [];
    const coreCx0 = WORLD_OX / GRID_CELL, coreCy0 = WORLD_OY / GRID_CELL;
    for (let cy = coreCy0; cy < coreCy0 + CORE_H / GRID_CELL; cy++) {
      for (let cx = coreCx0; cx < coreCx0 + CORE_W / GRID_CELL; cx++) core.push(elev[cy * GRID_COLS + cx]!);
    }
    core.sort((a, b) => a - b);
    const offset = clampN(core[Math.floor(core.length * 0.3)] ?? 0, -15, 15);
    for (let i = 0; i < N; i++) elev[i] = elev[i]! - offset;
    // a borda sul é sempre Mar do Sul (porto, piratas e rotas moram lá);
    // no Grande a costa desce junto, para a terra crescer também ao sul
    const seaForceY = 1060 + Math.max(0, WORLD_H - 1890) * 0.22;
    for (let cy = 0; cy < GRID_ROWS; cy++) {
      const y = cy * GRID_CELL - WORLD_OY;
      if (y <= seaForceY) continue;
      const t = smoothstep(seaForceY, seaForceY + 220, y);
      for (let cx = 0; cx < GRID_COLS; cx++) {
        const idx = cy * GRID_COLS + cx;
        elev[idx] = elev[idx]! * (1 - t) + (-16 - t * 10) * t;
      }
    }
  }

  // Água: abaixo do nível do mar. O que conecta com a borda sul é mar;
  // depressão cercada de terra é lago (o Lago Espelho é o maior deles).
  for (let i = 0; i < N; i++) if (elev[i]! < 0) water[i] = 2;
  {
    const stack: number[] = [];
    for (let cx = 0; cx < GRID_COLS; cx++) {
      const idx = (GRID_ROWS - 1) * GRID_COLS + cx;
      if (water[idx] === 2) { water[idx] = 1; stack.push(idx); }
    }
    while (stack.length) {
      const cur = stack.pop()!;
      const cx = cur % GRID_COLS;
      const nb = [cx > 0 ? cur - 1 : -1, cx < GRID_COLS - 1 ? cur + 1 : -1,
        cur >= GRID_COLS ? cur - GRID_COLS : -1, cur < N - GRID_COLS ? cur + GRID_COLS : -1];
      for (const n of nb) {
        if (n >= 0 && water[n] === 2) { water[n] = 1; stack.push(n); }
      }
    }
  }
  // ---- A Ilha Longínqua: o último reino mora numa ilha de verdade,
  // erguida no ponto do mar mais longe da terra firme que a seed
  // oferecer (geralmente bem ao sul, afastada da borda do continente).
  // Ela nasce ANTES de rios/clima/biomas, então tudo o resto — praia,
  // mata, umidade, distância da água — trata a ilha como terra normal.
  const island = (() => {
    const distLand = distanceField((i) => water[i] === 0, 60);
    let best = -1, bestScore = -Infinity, bestDist = 0;
    // exige distância de verdade da terra firme; só relaxa se a seed
    // for um oceano apertado (aí fica a ilha mais afastada que houver)
    for (const minDist of [17, 14, 11, 8]) {
      best = -1; bestScore = -Infinity;
      for (let cy = 16; cy < GRID_ROWS - 16; cy += 2) {
        for (let cx = 16; cx < GRID_COLS - 16; cx += 2) {
          const idx = cy * GRID_COLS + cx;
          if (water[idx] !== 1) continue; // só mar aberto
          const dl = distLand[idx]!;
          if (dl < minDist) continue;
          const pt = cellCenter(idx);
          // longe da terra firme manda; sul e longe do centro ajudam,
          // mas sem colar na borda do mundo
          const edge = Math.min(pt.x + WORLD_OX, WORLD_W - (pt.x + WORLD_OX),
            pt.y + WORLD_OY, WORLD_H - (pt.y + WORLD_OY));
          const score = Math.min(dl, 34) * 10
            + clampN((pt.y - 620) / 46, -6, 14)
            + clampN(Math.abs(pt.x - 700) / 130, 0, 7)
            + clampN(edge / 34, 0, 8)
            + rng() * 16;
          if (score > bestScore) { bestScore = score; best = idx; bestDist = dl; }
        }
      }
      if (best >= 0) break;
    }
    // rede de segurança: canto sudeste do Mar do Sul
    const center = best >= 0 ? cellCenter(best) : { x: WORLD_W - WORLD_OX - 220, y: WORLD_H - WORLD_OY - 180 };
    const distMainland = best >= 0 ? bestDist * GRID_CELL : 260;
    // raio cabe no mar aberto ao redor: nunca encosta na terra firme
    const rx = Math.round(clampN(Math.min(118 + rng() * 30, distMainland * 0.62), Math.min(74, distMainland * 0.62), 148));
    const ry = Math.round(rx * (0.68 + rng() * 0.14));
    const cx0 = Math.round(clampN(center.x, -WORLD_OX + rx + 46, WORLD_W - WORLD_OX - rx - 46));
    const cy0 = Math.round(clampN(center.y, -WORLD_OY + ry + 46, WORLD_H - WORLD_OY - ry - 46));
    const peakE = 23 + rng() * 9;
    for (let cy = 0; cy < GRID_ROWS; cy++) {
      for (let cx = 0; cx < GRID_COLS; cx++) {
        const idx = cy * GRID_COLS + cx;
        if (water[idx] !== 1) continue; // só ergue onde era mar
        const pt = cellCenter(idx);
        const dx = pt.x - cx0, dy = pt.y - cy0;
        if (Math.abs(dx) > rx * 1.35 || Math.abs(dy) > ry * 1.35) continue;
        const norm = (dx / rx) ** 2 + (dy / ry) ** 2
          + nDetail.fbm(pt.x / 95, pt.y / 95, 2) * 0.3;
        if (norm >= 1) continue;
        water[idx] = 0;
        elev[idx] = 1.1 + Math.pow(1 - norm, 1.25) * peakE;
      }
    }
    return { x: cx0, y: cy0, rx, ry, distMainland: Math.round(distMainland) };
  })();
  const onIslandAt = (x: number, y: number, pad = 1) =>
    ((x - island.x) / (island.rx * pad)) ** 2 + ((y - island.y) / (island.ry * pad)) ** 2 < 1;

  // Lago principal: maior depressão; se a seed não fez lago decente,
  // escava um na bacia baixa e úmida mais promissora.
  let lakeCells: number[] = [];
  {
    const seen = new Uint8Array(N);
    const stack: number[] = [];
    for (let i = 0; i < N; i++) {
      if (seen[i] || water[i] !== 2) continue;
      const cells: number[] = [];
      stack.length = 0;
      stack.push(i);
      seen[i] = 1;
      while (stack.length) {
        const cur = stack.pop()!;
        cells.push(cur);
        const cx = cur % GRID_COLS;
        const nb = [cx > 0 ? cur - 1 : -1, cx < GRID_COLS - 1 ? cur + 1 : -1,
          cur >= GRID_COLS ? cur - GRID_COLS : -1, cur < N - GRID_COLS ? cur + GRID_COLS : -1];
        for (const n of nb) {
          if (n >= 0 && !seen[n] && water[n] === 2) { seen[n] = 1; stack.push(n); }
        }
      }
      if (cells.length > lakeCells.length) lakeCells = cells;
    }
  }
  if (lakeCells.length < 42) {
    let best = -1, bestScore = -Infinity;
    for (let cy = Math.max(2, Math.floor((25 + WORLD_OY) / GRID_CELL)); cy < Math.min(GRID_ROWS - 2, Math.floor((805 + WORLD_OY) / GRID_CELL)); cy += 2) {
      for (let cx = Math.max(2, Math.floor((30 + WORLD_OX) / GRID_CELL)); cx < Math.min(GRID_COLS - 2, Math.floor((1370 + WORLD_OX) / GRID_CELL)); cx += 2) {
        const idx = cy * GRID_COLS + cx;
        if (water[idx] !== 0) continue;
        const p = cellCenter(idx);
        if (onIslandAt(p.x, p.y, 1.3)) continue;
        const score = -Math.abs(elev[idx]! - 4) * 2 + sampleField(fHum, cx, cy) * 14
          - Math.abs(p.x - 520) / 90 + rng() * 3;
        if (score > bestScore) { bestScore = score; best = idx; }
      }
    }
    if (best >= 0) {
      const c = cellCenter(best);
      const rx = 72 + rng() * 36, ry = 47 + rng() * 24;
      lakeCells = [];
      for (let cy = 0; cy < GRID_ROWS; cy++) {
        for (let cx = 0; cx < GRID_COLS; cx++) {
          const idx = cy * GRID_COLS + cx;
          const p = cellCenter(idx);
          const norm = ((p.x - c.x) / rx) ** 2 + ((p.y - c.y) / ry) ** 2
            + nDetail.fbm(p.x / 90, p.y / 90, 2) * 0.34;
          if (norm < 1 && water[idx] === 0) {
            water[idx] = 2;
            elev[idx] = Math.min(elev[idx]!, -2.5);
            lakeCells.push(idx);
          }
        }
      }
    }
  }
  const lake = (() => {
    let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, sx = 0, sy = 0;
    for (const c of lakeCells) {
      const p = cellCenter(c);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      sx += p.x; sy += p.y;
    }
    const n = Math.max(1, lakeCells.length);
    return {
      x: Math.round(sx / n), y: Math.round(sy / n),
      rx: Math.round(clampN((maxX - minX) / 2, 34, 120)),
      ry: Math.round(clampN((maxY - minY) / 2, 24, 84)),
    };
  })();

  // Rios: duas nascentes principais (oeste e leste) + afluentes.
  const distWater0 = distanceField((i) => water[i]! > 0);
  const riverPaths: [number, number][][] = [];
  const riverBank = new Uint8Array(N);
  const stampRiver = (points: [number, number][]) => {
    const stampAt = (x: number, y: number) => {
      const ccx = Math.floor((x + WORLD_OX) / GRID_CELL);
      const ccy = Math.floor((y + WORLD_OY) / GRID_CELL);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = ccx + dx, ny = ccy + dy;
          if (nx < 0 || ny < 0 || nx >= GRID_COLS || ny >= GRID_ROWS) continue;
          const n = ny * GRID_COLS + nx;
          const d = Math.hypot(dx, dy);
          if (d <= 1.35 && water[n] === 0) {
            water[n] = 3;
            elev[n] = Math.min(elev[n]!, 0.6);
          } else if (d <= 2.3 && water[n] === 0) {
            riverBank[n] = 1;
            elev[n] = elev[n]! * 0.84; // vale escavado nas margens
          }
        }
      }
    };
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!, b = points[i + 1]!;
      const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(seg / 7));
      for (let k = 0; k <= steps; k++) {
        stampAt(a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps);
      }
    }
  };
  const pickSource = (xLo: number, xHi: number, taken: { x: number; y: number }[]): number => {
    let best = -1, bestScore = -Infinity;
    for (let cy = 14; cy < Math.min(GRID_ROWS - 8, Math.floor((650 + WORLD_OY) / GRID_CELL)); cy += 2) {
      for (let cx = 8; cx < GRID_COLS - 8; cx += 2) {
        const idx = cy * GRID_COLS + cx;
        const p = cellCenter(idx);
        if (p.x < xLo || p.x > xHi || water[idx] !== 0) continue;
        if (elev[idx]! < 24 || elev[idx]! > 86) continue;
        if (distWater0[idx]! < 7) continue;
        if (taken.some((t) => Math.hypot(t.x - p.x, t.y - p.y) < 330)) continue;
        const score = elev[idx]! + sampleField(fHum, cx, cy) * 16 - p.y / 26 + rng() * 14;
        if (score > bestScore) { bestScore = score; best = idx; }
      }
    }
    return best;
  };
  // Foz de verdade: o canal continua para dentro do mar/lago (ou do rio
  // que recebe o afluente), cortando qualquer faixa de areia no caminho
  // — água do rio encontra a do oceano sem barreira de textura.
  const extendMouth = (path: [number, number][], joinRiver: boolean): [number, number][] => {
    if (path.length < 2) return path;
    const end = path[path.length - 1]!;
    const before = path[Math.max(0, path.length - 3)]!;
    const dx = end[0] - before[0], dy = end[1] - before[1];
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const reach = joinRiver ? 44 : 86;
    const out = [...path];
    for (const d of [reach * 0.42, reach]) {
      // nunca para fora do mundo: foz na borda norte/oeste do Pequeno
      // terminava fora do mapa, em terra seca na leitura da grade
      const px = Math.round(clampN(end[0] + ux * d, -WORLD_OX + 14, WORLD_W - WORLD_OX - 14));
      const py = Math.round(clampN(end[1] + uy * d, -WORLD_OY + 14, WORLD_H - WORLD_OY - 14));
      if (onIslandAt(px, py, 1.04)) break; // nunca fura a ilha do último reino
      out.push([px, py]);
    }
    return out;
  };
  const sources: { x: number; y: number }[] = [];
  const mainSpecs: [number, number][] = [[spreadX(760), spreadX(1740)], [spreadX(-500), spreadX(660)]]; // leste, depois oeste
  for (const [lo, hi] of mainSpecs) {
    const src = pickSource(lo, hi, sources);
    if (src < 0) continue;
    sources.push(cellCenter(src));
    const cells = traceRiver(elev, water, distWater0, seedNum % 997, src, false);
    if (cells.length > 12) {
      const path = extendMouth(smoothRiverPath(cells), false);
      stampRiver(path);
      riverPaths.push(path);
    }
  }
  // afluentes acompanham a área: Pequeno 2, Médio 3, Grande 7
  // (legado mantém a contagem de nascimento: o mundo salvo não muda)
  const tributaries = WORLD_SIZE.legacy
    ? (WORLD_SIZE.id === "grande-legado" ? 4 : 2)
    : Math.max(2, Math.round(1.3 * worldAreaK()));
  for (let t = 0; t < tributaries; t++) {
    const src = pickSource(spreadX(-560), spreadX(1960), sources);
    if (src < 0) break;
    sources.push(cellCenter(src));
    const cells = traceRiver(elev, water, distWater0, seedNum % 997, src, true);
    if (cells.length > 14) {
      const path = extendMouth(smoothRiverPath(cells), true);
      stampRiver(path);
      riverPaths.push(path);
    }
  }
  if (riverPaths.length === 0) {
    // rede de segurança (não deve acontecer): rio reto ao mar
    riverPaths.push([[700, -200], [680, 200], [710, 560], [690, 980]]);
  }

  // Clima final: latitude + ruído - altitude; umidade com brisa do mar
  // e o leste mais seco (identidade do continente, formato da seed).
  const distWater = distanceField((i) => water[i]! > 0);
  const distRiver = distanceField((i) => water[i] === 3);
  for (let cy = 0; cy < GRID_ROWS; cy++) {
    for (let cx = 0; cx < GRID_COLS; cx++) {
      const idx = cy * GRID_COLS + cx;
      const x = cx * GRID_CELL - WORLD_OX + GRID_CELL / 2;
      const y = cy * GRID_CELL - WORLD_OY + GRID_CELL / 2;
      const e = elev[idx]!;
      temp[idx] = clampN(
        -0.4 + ((y + WORLD_OY) / WORLD_H) * 1.28
        + sampleField(fTemp, cx, cy) * 0.3
        - Math.max(0, e) * 0.006,
        -1, 1,
      );
      hum[idx] = clampN(
        0.5 + sampleField(fHum, cx, cy) * 0.54
        - Math.max(0, temp[idx]! - 0.3) * 0.52
        + clampN(0.24 - distWater[idx]! * 0.018, 0, 0.24)
        - clampN((x - 950) / 900, 0, 0.3)
        + clampN((350 - x) / 900, 0, 0.15)
        - Math.max(0, e - 36) * 0.004,
        0.02, 0.98,
      );
    }
  }

  // Oásis: a água teimosa no lugar mais seco e quente.
  const oasis = (() => {
    let best = -1, bestScore = -Infinity;
    for (let cy = Math.max(2, Math.floor((85 + WORLD_OY) / GRID_CELL)); cy < GRID_ROWS - 14; cy += 2) {
      for (let cx = Math.max(2, Math.floor((150 + WORLD_OX) / GRID_CELL)); cx < GRID_COLS - 10; cx += 2) {
        const idx = cy * GRID_COLS + cx;
        if (water[idx] !== 0 || temp[idx]! < 0.3) continue;
        const p = cellCenter(idx);
        if (onIslandAt(p.x, p.y, 1.2)) continue; // oásis é do deserto, não da ilha
        const score = (0.5 - hum[idx]!) * 60 + temp[idx]! * 18 + p.x / 160
          - Math.max(0, 9 - distWater[idx]!) * 3 + rng() * 4;
        if (score > bestScore) { bestScore = score; best = idx; }
      }
    }
    const c = best >= 0 ? cellCenter(best) : { x: 1248, y: 752 };
    for (let cy = 0; cy < GRID_ROWS; cy++) {
      for (let cx = 0; cx < GRID_COLS; cx++) {
        const idx = cy * GRID_COLS + cx;
        const p = cellCenter(idx);
        const d = Math.hypot(p.x - c.x, p.y - c.y);
        if (d < 27 && water[idx] === 0) { water[idx] = 2; elev[idx] = Math.min(elev[idx]!, -1.5); }
        if (d < 90) hum[idx] = clampN(hum[idx]! + (1 - d / 90) * 0.4, 0, 0.98);
      }
    }
    return { x: Math.round(c.x), y: Math.round(c.y) };
  })();

  // Bioma de cada célula: tabela temperatura × umidade × elevação.
  const slopeAt = (idx: number): number => {
    const cx = idx % GRID_COLS;
    const e = elev[idx]!;
    let m = 0;
    if (cx > 0) m = Math.max(m, Math.abs(e - elev[idx - 1]!));
    if (cx < GRID_COLS - 1) m = Math.max(m, Math.abs(e - elev[idx + 1]!));
    if (idx >= GRID_COLS) m = Math.max(m, Math.abs(e - elev[idx - GRID_COLS]!));
    if (idx < N - GRID_COLS) m = Math.max(m, Math.abs(e - elev[idx + GRID_COLS]!));
    return m;
  };
  for (let idx = 0; idx < N; idx++) {
    const w = water[idx]!;
    if (w === 1) { biome[idx] = BIOME_INDEX.oceano; continue; }
    if (w === 2) { biome[idx] = BIOME_INDEX.lago; continue; }
    if (w === 3) { biome[idx] = BIOME_INDEX.rio; continue; }
    const e = elev[idx]!, t = temp[idx]!, h = hum[idx]!;
    const dw = distWater[idx]!;
    let b: BiomeId;
    if (e >= 60 || (e >= 47 && t < -0.04)) b = "picos-gelados";
    else if (e >= 39 || (e >= 31 && slopeAt(idx) > 6.5)) b = "montanha";
    else if (e < 1.7 && dw <= 2 && t > -0.24) b = "praia";
    else if (e < 7.5 && h > 0.71 && t > 0.0 && dw <= 6) b = "pantano";
    else if (t > 0.33 && h < 0.35 && e < 30) b = "deserto";
    else if (riverBank[idx] && e < 20 && t > -0.12) b = "delta";
    else if (dw <= 2 && e < 5.5 && h > 0.55 && t > 0.08) b = "delta";
    else if (t > 0.29 && h > 0.73) b = "selva";
    else if (t < -0.17 && h > 0.4) b = "taiga";
    else if (t < -0.3) b = "tundra";
    else if (t > 0.25 && h < 0.52) b = "savana";
    else if (h > 0.67 && t > -0.18) b = "floresta-antiga";
    else if (h > 0.54) b = "floresta";
    else if (e >= 20 || slopeAt(idx) > 5) b = "colinas";
    else b = "pradaria";
    biome[idx] = BIOME_INDEX[b];
  }

  // Picos desenháveis: máximos locais altos, espaçados.
  const peaks: [number, number, number][] = [];
  {
    const candidates: { idx: number; e: number }[] = [];
    for (let cy = 4; cy < GRID_ROWS - 4; cy += 2) {
      for (let cx = 4; cx < GRID_COLS - 4; cx += 2) {
        const idx = cy * GRID_COLS + cx;
        if (elev[idx]! < 46 || water[idx] !== 0) continue;
        let isMax = true;
        for (let dy = -4; dy <= 4 && isMax; dy += 2) {
          for (let dx = -4; dx <= 4; dx += 2) {
            if (elev[(cy + dy) * GRID_COLS + cx + dx]! > elev[idx]! + 0.5) { isMax = false; break; }
          }
        }
        if (isMax) candidates.push({ idx, e: elev[idx]! });
      }
    }
    candidates.sort((a, b) => b.e - a.e);
    for (const c of candidates) {
      const p = cellCenter(c.idx);
      if (peaks.some(([px, py]) => Math.hypot(px - p.x, py - p.y) < 125)) continue;
      peaks.push([Math.round(p.x), Math.round(p.y), Math.round(clampN(30 + c.e * 0.72, 46, 104))]);
      if (peaks.length >= (WORLD_SIZE.legacy ? 16 : Math.round(14 * worldAreaK()) + 6)) break;
    }
    if (peaks.length < 3) {
      const sorted: number[] = [];
      for (let i = 0; i < N; i += 2) if (water[i] === 0 && elev[i]! > 26) sorted.push(i);
      sorted.sort((a, b) => elev[b]! - elev[a]!);
      for (const idx of sorted) {
        const p = cellCenter(idx);
        if (peaks.some(([px, py]) => Math.hypot(px - p.x, py - p.y) < 160)) continue;
        peaks.push([Math.round(p.x), Math.round(p.y), 58]);
        if (peaks.length >= 4) break;
      }
    }
  }

  // Manchas (blobs) derivadas dos biomas, para coleta/rótulos/legado.
  // Componentes calculados uma vez e reusados nos rótulos do mapa.
  const compOf = (ids: BiomeId[]) => biomeComponents(biome, new Set(ids.map((id) => BIOME_INDEX[id])));
  const forestCompsAll = compOf(["floresta", "floresta-antiga", "taiga", "selva"]);
  const desertComps = compOf(["deserto"]);
  const swampComps = compOf(["pantano"]);
  const meadowComps = compOf(["delta", "pradaria"]);
  const dryComps = compOf(["savana"]);
  const hillsComps = compOf(["colinas"]);
  const coastComps = compOf(["praia"]);
  const deltaComps = compOf(["delta"]);
  const blobOr = (
    comps: { cells: number[]; cx: number; cy: number }[], fallback: BiomeBlob,
  ): BiomeBlob => (comps[0] && comps[0].cells.length >= 12 ? blobFromComponent(comps[0]) : fallback);
  const forests = forestCompsAll.filter((c) => c.cells.length >= 30).slice(0, WORLD_SIZE.legacy ? 3 : Math.round(3 * worldAreaK()) + 2).map(blobFromComponent);
  if (forests.length === 0) forests.push({ x: 260, y: 260, rx: 220, ry: 160 });
  const desert = blobOr(desertComps, { x: oasis.x, y: oasis.y, rx: 240, ry: 140 });
  const swamp = blobOr(swampComps, { x: lake.x - 160, y: lake.y + 120, rx: 170, ry: 100 });
  const meadow = blobOr(meadowComps, { x: 520, y: 620, rx: 260, ry: 170 });
  const dry = blobOr(dryComps, { x: 1120, y: 440, rx: 260, ry: 180 });
  const hills = blobOr(hillsComps, { x: 700, y: 150, rx: 260, ry: 110 });
  const coast = blobOr(coastComps, { x: 700, y: 800, rx: 500, ry: 70 });

  // Costa média e um ponto de mar de verdade (rótulo, pesca, navios).
  const seaY = (() => {
    const coastYs: number[] = [];
    for (let cx = Math.max(2, Math.floor(WORLD_OX / GRID_CELL)); cx < Math.min(GRID_COLS - 2, Math.floor((1400 + WORLD_OX) / GRID_CELL)); cx += 3) {
      for (let cy = GRID_ROWS - 1; cy >= 0; cy--) {
        if (water[cy * GRID_COLS + cx] !== 1) {
          coastYs.push(cy * GRID_CELL - WORLD_OY);
          break;
        }
      }
    }
    coastYs.sort((a, b) => a - b);
    return Math.round(clampN(coastYs[Math.floor(coastYs.length / 2)] ?? 862, 640, 1040 + Math.max(0, WORLD_H - 1890) * 0.22));
  })();
  const seaPoint = (() => {
    let best = { x: 700, y: seaY + 170 }, bestScore = -Infinity;
    for (let cy = Math.max(2, Math.floor((seaY + 60 + WORLD_OY) / GRID_CELL)); cy < Math.min(GRID_ROWS - 2, Math.floor((seaY + 320 + WORLD_OY) / GRID_CELL)); cy++) {
      for (let cx = Math.max(2, Math.floor((100 + WORLD_OX) / GRID_CELL)); cx < Math.min(GRID_COLS - 2, Math.floor((1300 + WORLD_OX) / GRID_CELL)); cx += 2) {
        const idx = cy * GRID_COLS + cx;
        if (water[idx] !== 1) continue;
        const p = cellCenter(idx);
        const score = -Math.abs(p.x - 700) - Math.abs(p.y - (seaY + 170)) * 0.6 + rng() * 8;
        if (score > bestScore) { bestScore = score; best = { x: Math.round(p.x), y: Math.round(p.y) }; }
      }
    }
    return best;
  })();

  // ---- onde a vila nasce: busca de spawn como no Minecraft, pontuando
  // terra firme, água perto sem molhar o pé, mata ao alcance e o modo.
  const distSea = distanceField((i) => water[i] === 1);
  const forestShareAround = (x: number, y: number): number => {
    let hits = 0;
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2;
      const idx = gridIndexAt(x + Math.cos(ang) * 135, y + Math.sin(ang) * 135);
      const b = BIOMES[biome[idx]!]!;
      if (b.terrain === "floresta") hits++;
    }
    return hits / 12;
  };
  let bestStart: { x: number; y: number; score: number; idx: number } | null = null;
  for (let cy = Math.max(2, Math.floor((45 + WORLD_OY) / GRID_CELL)); cy < Math.min(GRID_ROWS - 2, Math.floor((965 + WORLD_OY) / GRID_CELL)); cy += 2) {
    for (let cx = Math.max(2, Math.floor((50 + WORLD_OX) / GRID_CELL)); cx < Math.min(GRID_COLS - 2, Math.floor((1370 + WORLD_OX) / GRID_CELL)); cx += 2) {
      const idx = cy * GRID_COLS + cx;
      if (water[idx] !== 0) continue;
      if (onIslandAt(cx * GRID_CELL - WORLD_OX, cy * GRID_CELL - WORLD_OY, 1.25)) continue; // a ilha é do último reino
      const e = elev[idx]!;
      if (e < 1.8 || e > 27 || slopeAt(idx) > 4.6) continue;
      const b = BIOMES[biome[idx]!]!;
      if (["deserto", "pantano", "montanha", "picos-gelados", "tundra", "praia"].includes(b.id)) continue;
      const dw = distWater[idx]!;
      if (dw < 3 || dw > 21 || distRiver[idx]! < 3) continue;
      const p = cellCenter(idx);
      let score = rng() * (startMode === "aleatorio" ? 46 : 20);
      score += dw >= 4 && dw <= 10 ? 30 : dw <= 15 ? 20 : 8; // água perto
      score += hum[idx]! * 22 - Math.abs(temp[idx]! - 0.12) * 26; // clima de plantar
      const fs = forestShareAround(p.x, p.y);
      score += fs > 0.12 && fs < 0.62 ? 20 : fs >= 0.62 ? 4 : 0; // beira de mata
      if (b.id === "delta" || b.id === "pradaria") score += 14;
      const peakD = Math.min(...peaks.map(([px, py, pr]) => Math.hypot(p.x - px, p.y - py) - pr));
      if (peakD > 120 && peakD < 380) score += 8; // pedra ao alcance
      if (startMode === "delta") {
        score += (p.y / Math.max(1, seaY)) * 30 + (distRiver[idx]! <= 12 ? 24 : 0) + (b.id === "delta" ? 18 : 0);
      } else if (startMode === "costa") {
        const ds = distSea[idx]!;
        score += ds >= 4 && ds <= 14 ? 52 : ds <= 24 ? 30 : ds <= 40 ? 8 : -24;
      } else if (startMode === "montanha") {
        score += peakD < 200 ? 48 : peakD < 340 ? 30 : peakD < 540 ? 8 : -20;
        score += e * 0.7;
      }
      if (!bestStart || score > bestStart.score) {
        bestStart = { x: Math.round(p.x), y: Math.round(p.y), score, idx };
      }
    }
  }
  let start = bestStart ? { x: bestStart.x, y: bestStart.y } : { x: 700, y: 470 };
  if (forcedStart) {
    const fi = gridIndexAt(forcedStart.x, forcedStart.y);
    const fb = BIOMES[biome[fi]!]!;
    if (water[fi] === 0 && distWater[fi]! >= 2 && elev[fi]! <= 30
      && !["deserto", "pantano", "montanha", "picos-gelados", "praia"].includes(fb.id)) {
      start = { x: Math.round(forcedStart.x), y: Math.round(forcedStart.y) };
    }
  }
  const startIdx = gridIndexAt(start.x, start.y);
  // clareira de fundação: achata o chão ao redor da Casa Central
  {
    const targetE = clampN(elev[startIdx]!, 3, 20);
    for (let dy = -7; dy <= 7; dy++) {
      for (let dx = -7; dx <= 7; dx++) {
        const cx = (startIdx % GRID_COLS) + dx, cy = Math.floor(startIdx / GRID_COLS) + dy;
        if (cx < 0 || cy < 0 || cx >= GRID_COLS || cy >= GRID_ROWS) continue;
        const idx = cy * GRID_COLS + cx;
        if (water[idx] !== 0) continue;
        const d = Math.hypot(dx, dy);
        if (d <= 7) elev[idx] = elev[idx]! * (d / 7) + targetE * (1 - d / 7);
        if (d <= 3.4 && BIOMES[biome[idx]!]!.terrain === "floresta") {
          biome[idx] = BIOME_INDEX.pradaria;
        }
      }
    }
  }
  const startBiomeDef = BIOMES[biome[startIdx]!]!;
  const traits: string[] = [];
  if (distRiver[startIdx]! <= 13) traits.push("margem de rio");
  if (forestShareAround(start.x, start.y) > 0.12) traits.push("beira de mata");
  if (startBiomeDef.id === "delta" || hum[startIdx]! > 0.58) traits.push("terra fértil");
  if (Math.hypot(start.x - lake.x, start.y - lake.y) < 300) traits.push("perto do Lago Espelho");
  if (Math.min(...peaks.map(([px, py]) => Math.hypot(start.x - px, start.y - py))) < 360) traits.push("montanhas à vista");
  if (distSea[startIdx]! <= 18) traits.push("perto do mar");
  if (traits.length === 0) traits.push("planície aberta");
  const startLabel = startMode === "costa" ? "Costa de fundação"
    : startMode === "montanha" ? "Sopé da montanha"
    : startMode === "delta" ? "Delta de fundação"
    : traits[0] === "margem de rio" ? "Margem de rio"
    : traits[0] === "beira de mata" ? "Clareira na beira da mata"
    : traits[0] === "perto do mar" ? "Terra perto do mar"
    : "Vale de fundação";

  // ---- estruturas: regiões, vizinhos e ameaças onde o bioma combina,
  // com distância mínima da vila e entre si (placement estilo Minecraft).
  const placed: { x: number; y: number }[] = [start];
  const candidates: { idx: number; x: number; y: number }[] = [];
  // passo cresce com o mundo: varrer candidatos custa o mesmo no Grande
  const candStep = WORLD_SIZE.legacy ? 3 : WORLD_W > 5000 ? 5 : WORLD_W > 3400 ? 4 : 3;
  for (let cy = 3; cy < GRID_ROWS - 3; cy += candStep) {
    for (let cx = 3; cx < GRID_COLS - 3; cx += candStep) {
      const idx = cy * GRID_COLS + cx;
      candidates.push({
        idx,
        x: cx * GRID_CELL - WORLD_OX + GRID_CELL / 2,
        y: cy * GRID_CELL - WORLD_OY + GRID_CELL / 2,
      });
    }
  }
  const findSpot = (
    scoreFn: (idx: number, p: { x: number; y: number }) => number,
    minStartRaw = 240, minPlacedRaw = 150,
  ): { x: number; y: number } => {
    const minStart = minStartRaw * spread;
    const minPlaced = minPlacedRaw * spread;
    // Tenta com as distâncias ideais e relaxa aos poucos — mas NUNCA
    // devolve um ponto qualquer: reino/região em cima da água era o bug.
    // O último recurso varre a grade inteira atrás de terra firme.
    const attempts: [number, number][] = [
      [minStart, minPlaced],
      [minStart * 0.62, minPlaced * 0.62],
      [130, 80],
      [0, 0],
    ];
    for (const [ms, mp] of attempts) {
      let best: { x: number; y: number } | null = null;
      let bestScore = -Infinity;
      const minStart2 = ms * ms, minPlaced2 = mp * mp;
      for (const cand of candidates) {
        if (onIslandAt(cand.x, cand.y, 1.3)) continue; // a ilha é só do último reino
        const dxs = cand.x - start.x, dys = cand.y - start.y;
        if (dxs * dxs + dys * dys < minStart2) continue;
        let crowded = false;
        for (const q of placed) {
          const dx = cand.x - q.x, dy = cand.y - q.y;
          if (dx * dx + dy * dy < minPlaced2) { crowded = true; break; }
        }
        if (crowded) continue;
        const sc = scoreFn(cand.idx, cand);
        if (sc === -Infinity || !Number.isFinite(sc)) continue;
        const total = sc + rng() * 6;
        if (total > bestScore) { bestScore = total; best = { x: Math.round(cand.x), y: Math.round(cand.y) }; }
      }
      if (best) { placed.push(best); return best; }
    }
    // emergência: a célula de terra firme mais afastada da água e da vila
    let emergency: { x: number; y: number } | null = null;
    let emergencyScore = -Infinity;
    for (let idx = 0; idx < N; idx++) {
      if (water[idx] !== 0 || elev[idx]! <= 0.8) continue;
      const pt = cellCenter(idx);
      if (onIslandAt(pt.x, pt.y, 1.3)) continue;
      const score = distWater[idx]! * 22 + Math.hypot(pt.x - start.x, pt.y - start.y) * 0.14 + rng() * 4;
      if (score > emergencyScore) { emergencyScore = score; emergency = { x: Math.round(pt.x), y: Math.round(pt.y) }; }
    }
    const spot = emergency ?? { x: start.x + 220, y: start.y };
    placed.push(spot);
    return spot;
  };
  // Terra firme de verdade: fora da água E com margem — o castelo/aldeia
  // tem tamanho, não pode ficar com o pé no rio, no lago ou no mar.
  const landOnly = (idx: number) => water[idx] === 0 && elev[idx]! > 1.1 && distWater[idx]! >= 3;
  const shoreLand = (idx: number) => water[idx] === 0 && elev[idx]! > 0.7 && distWater[idx]! >= 2;
  const prior = (p: { x: number; y: number }, x: number, y: number, w = 0.045) =>
    -Math.hypot(p.x - spreadX(x), p.y - spreadY(y)) * (w / spread);
  const B = BIOME_INDEX;
  const biomeIs = (idx: number, a: number, b = -1, c = -1, d = -1) => {
    const v = biome[idx]!;
    return v === a || v === b || v === c || v === d;
  };

  const regionPos: Record<string, { x: number; y: number }> = {};
  if (regionIds.includes("floresta")) regionPos.floresta = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.floresta, B["floresta-antiga"], B.taiga, B.selva)
    ? 40 + prior(p, 300, 300) : -Infinity);
  if (regionIds.includes("lago")) regionPos.lago = findSpot((idx, p) => {
    if (!landOnly(idx)) return -Infinity;
    const d = Math.hypot(p.x - lake.x, p.y - lake.y);
    return d > lake.rx + 34 && d < lake.rx + 190 ? 40 - Math.abs(d - (lake.rx + 80)) * 0.14 : -Infinity;
  }, 200, 130);
  if (regionIds.includes("pantano")) regionPos.pantano = findSpot((idx, p) => landOnly(idx)
    ? (biomeIs(idx, B.pantano) ? 46 : hum[idx]! > 0.72 && elev[idx]! < 9 ? 26 : -Infinity) + prior(p, 180, 460, 0.03)
    : -Infinity);
  if (regionIds.includes("montanha")) regionPos.montanha = findSpot((idx, p) => {
    if (!landOnly(idx) || elev[idx]! < 12 || elev[idx]! > 42) return -Infinity;
    const peakD = Math.min(...peaks.map(([px, py]) => Math.hypot(p.x - px, p.y - py)));
    return peakD > 80 && peakD < 260 ? 42 - Math.abs(peakD - 150) * 0.08 + prior(p, 1150, 200, 0.02) : -Infinity;
  });
  if (regionIds.includes("planicie")) regionPos.planicie = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.savana, B.pradaria)
    ? 38 + prior(p, 1300, 320) : -Infinity);
  // a aldeia do oásis fica na margem, em terra firme — não dentro da água
  if (regionIds.includes("oasis")) regionPos.oasis = findSpot((idx, p) => {
    if (!landOnly(idx)) return -Infinity;
    const d = Math.hypot(p.x - oasis.x, p.y - oasis.y);
    return d > 52 && d < 210 ? 46 - Math.abs(d - 96) * 0.22 : -Infinity;
  }, 170, 120);
  if (regionIds.includes("costa")) regionPos.costa = findSpot((idx, p) => shoreLand(idx) && biomeIs(idx, B.praia, B.delta) && distSea[idx]! <= 7
    ? 40 + prior(p, 1000, seaY - 50) : -Infinity);

  const neighborPos: Record<string, { x: number; y: number }> = {};
  if (neighborIds.includes("vesskar")) neighborPos.vesskar = findSpot((idx, p) => landOnly(idx) ? 30 + prior(p, 1240, 80, 0.06) : -Infinity, 300, 170);
  if (neighborIds.includes("salmira")) neighborPos.salmira = findSpot((idx, p) => shoreLand(idx) && biomeIs(idx, B.praia, B.delta, B.pradaria) && distSea[idx]! <= 8
    ? 36 + prior(p, 200, seaY - 40, 0.05) : -Infinity, 300, 170);
  if (neighborIds.includes("orun")) neighborPos.orun = findSpot((idx, p) => shoreLand(idx) && biomeIs(idx, B.praia, B.deserto, B.savana, B.delta)
    ? 36 + prior(p, 1260, seaY - 30, 0.05) : -Infinity, 300, 170);
  if (neighborIds.includes("khar")) neighborPos.khar = findSpot((idx, p) => landOnly(idx) && elev[idx]! > 14
    ? 34 + prior(p, 340, 60, 0.05) : -Infinity, 300, 170);
  if (neighborIds.includes("lumea")) neighborPos.lumea = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.floresta, B["floresta-antiga"], B.taiga)
    ? 38 + prior(p, 700, 60, 0.05) : -Infinity, 300, 170);
  if (neighborIds.includes("zhar")) neighborPos.zhar = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.deserto, B.savana)
    ? 38 + prior(p, 1340, 340, 0.05) : -Infinity, 300, 170);
  // piratas têm covil em terra firme na costa (velas no mar, pé na areia)
  if (neighborIds.includes("piratas")) neighborPos.piratas = findSpot((idx, p) => shoreLand(idx) && distSea[idx]! <= 6
    ? 36 + prior(p, 1120, seaY - 30, 0.05) : -Infinity, 300, 170);
  // o último reino e a última região moram na ilha, em terra firme dela:
  // procura a célula de terra da ilha mais perto do ponto desejado
  const islandSpot = (wantX: number, wantY: number) => {
    let bestPt = { x: island.x, y: island.y }, bestScore = -Infinity;
    for (let idx = 0; idx < N; idx++) {
      if (water[idx] !== 0 || elev[idx]! <= 1.4) continue;
      const pt = cellCenter(idx);
      if (!onIslandAt(pt.x, pt.y, 0.92)) continue;
      const score = -Math.hypot(pt.x - wantX, pt.y - wantY) + distWater[idx]! * 3;
      if (score > bestScore) { bestScore = score; bestPt = { x: Math.round(pt.x), y: Math.round(pt.y) }; }
    }
    return bestPt;
  };
  neighborPos.longinqua = islandSpot(island.x - island.rx * 0.18, island.y - island.ry * 0.14);
  regionPos.ilha = islandSpot(island.x + island.rx * 0.42, island.y + island.ry * 0.36);
  placed.push(neighborPos.longinqua, regionPos.ilha);
  if (neighborIds.includes("cinzas")) neighborPos.cinzas = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.tundra, B.savana, B.pradaria, B.taiga)
    ? 36 + prior(p, 110, 70, 0.05) : -Infinity, 300, 170);

  const threatFrom: Record<string, { x: number; y: number }> = {};
  threatFrom.bandidos = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.floresta, B["floresta-antiga"], B.taiga, B.selva)
    ? 36 + prior(p, 160, 160, 0.04) : -Infinity, 340, 130);
  threatFrom.lobos = findSpot((idx, p) => landOnly(idx) && elev[idx]! > 20
    ? 36 + prior(p, 1240, 110, 0.04) : -Infinity, 340, 130);
  threatFrom.piratas = findSpot((idx, p) => water[idx] === 1
    ? 34 + prior(p, 1180, seaY + 110, 0.04) : -Infinity, 340, 130);
  threatFrom.saqueadores = findSpot((idx, p) => landOnly(idx) && biomeIs(idx, B.deserto, B.savana)
    ? 36 + prior(p, 1330, 620, 0.04) : -Infinity, 340, 130);
  threatFrom.culto = findSpot((idx, p) => landOnly(idx) ? 32 + prior(p, 700, 36, 0.07) : -Infinity, 340, 130);

  // Pontos de interesse: ruínas e lugares antigos pela fronteira, em
  // terra firme e longe da vila — quanto maior o mundo, mais deles.
  const pois: PoiDef[] = [];
  {
    const poiKinds: PoiKind[] = ["ruina", "mina", "bosque", "torre", "fonte", "tumulo", "farol", "circulo"];
    const poiNames: Record<PoiKind, string[]> = {
      ruina: ["Ruínas da Cidade Morta", "Ruínas do Templo Partido", "Ruínas de Pedra Alta"],
      mina: ["Mina Abandonada dos Anões", "Mina Velha do Ferro", "Poço Fundo da Montanha"],
      bosque: ["Bosque Sagrado", "Bosque das Vozes", "Bosque do Carvalho Rei"],
      torre: ["Torre de Vigia Caída", "Torre do Vento", "Torre Sem Bandeira"],
      fonte: ["Fonte Cristalina", "Fonte do Peregrino", "Olho d'Água Claro"],
      tumulo: ["Túmulo do Rei Antigo", "Câmara do Fundador", "Túmulo da Rainha do Sal"],
      farol: ["Farol Velho da Costa", "Farol Apagado", "Farol dos Náufragos"],
      circulo: ["Círculo de Pedras", "Círculo do Sol Velho", "Pedras em Roda"],
    };
    const poiCount = Math.round(4 * worldAreaK()) + 4;
    for (let i = 0; i < poiCount; i++) {
      const kind = poiKinds[i % poiKinds.length]!;
      const spot = findSpot((idx, p) => {
        if (kind === "farol") return shoreLand(idx) && distSea[idx]! <= 8 ? 34 + prior(p, 900, seaY - 30, 0.02) : -Infinity;
        if (kind === "mina") return landOnly(idx) && elev[idx]! > 13 ? 34 : -Infinity;
        if (kind === "bosque") return landOnly(idx) && biomeIs(idx, B.floresta, B["floresta-antiga"], B.taiga, B.selva) ? 34 : -Infinity;
        if (kind === "fonte") return landOnly(idx) && distWater[idx]! <= 7 && elev[idx]! < 18 ? 34 : -Infinity;
        return landOnly(idx) ? 30 : -Infinity;
      }, 300, 210);
      const names = poiNames[kind];
      pois.push({
        id: `poi-${i}`, kind,
        name: names[Math.floor(rng() * names.length)] ?? POI_LABELS[kind],
        x: spot.x, y: spot.y,
      });
    }
  }

  // Rótulos do mapa nascem das manchas reais deste mundo.
  const labels: WorldLabel[] = [];
  const addLabel = (name: string, x: number, y: number, kind: "terra" | "agua" = "terra") => {
    if (kind === "terra" && Math.hypot(x - start.x, y - start.y) < 200) return;
    if (labels.some((l) => Math.hypot(l.x - x, l.y - y) < 180)) return;
    labels.push({ name, x: Math.round(x), y: Math.round(y), kind });
  };
  const bigComp = (comps: { cells: number[]; cx: number; cy: number }[], min: number) =>
    comps[0] && comps[0].cells.length >= min ? comps[0] : null;
  const forestComp = bigComp(forestCompsAll, 60);
  if (forestComp) addLabel(forestComp.cy < 430 ? "Floresta do Norte" : "Floresta Antiga", forestComp.cx, forestComp.cy - 30);
  const peakCx = peaks.reduce((a, pk) => a + pk[0], 0) / Math.max(1, peaks.length);
  const peakCy = peaks.reduce((a, pk) => a + pk[1], 0) / Math.max(1, peaks.length);
  addLabel("Montanhas Khar", peakCx, peakCy + 96);
  const desertComp = bigComp(desertComps, 55);
  if (desertComp) addLabel("Deserto de Sal", desertComp.cx, desertComp.cy - 26);
  const swampComp = bigComp(swampComps, 40);
  if (swampComp) addLabel("Pântano de Névoa", swampComp.cx, swampComp.cy - 22);
  const savanaComp = bigComp(dryComps, 70);
  if (savanaComp) addLabel("Planície Dourada", savanaComp.cx, savanaComp.cy - 24);
  const hillsComp = bigComp(hillsComps, 70);
  if (hillsComp) addLabel("Colinas do Vento", hillsComp.cx, hillsComp.cy - 24);
  const deltaComp = bigComp(deltaComps, 46);
  if (deltaComp) addLabel("Delta", deltaComp.cx, deltaComp.cy);
  addLabel("Lago Espelho", lake.x, lake.y - lake.ry - 16, "agua");
  if (regionPos.costa) addLabel("Costa das Marés", regionPos.costa.x, regionPos.costa.y - 44);
  addLabel("Mar do Sul", seaPoint.x, seaPoint.y, "agua");
  labels.push({ name: "Ilha Longínqua", x: island.x, y: Math.round(island.y - island.ry - 34), kind: "terra" });

  let landCells = 0;
  for (let i = 0; i < N; i++) if (water[i] === 0) landCells++;
  const grid: WorldGrid = { elev, temp, hum, biome, water, distWater, distRiver };
  return {
    seedText, seedNum, classic: false, startMode,
    sizeId: WORLD_SIZE.id, width: WORLD_W, height: WORLD_H,
    ox: WORLD_OX, oy: WORLD_OY, gridCols: GRID_COLS, gridRows: GRID_ROWS,
    spread: WORLD_SIZE.spread,
    start, startLabel, startTraits: traits.slice(0, 3),
    startBiome: startBiomeDef.name,
    rivers: riverPaths, lake, seaY, seaPoint,
    forests, desert, swamp, meadow, dry, hills, coast,
    peaks, oasis, regionPos, neighborPos, neighborIds, regionIds, threatFrom, island, pois,
    grid, labels: labels.slice(0, 18),
    biomeShares: biomeSharesOf(biome),
    landShare: landCells / N,
  };
}

// Mundo ativo: começa clássico e troca quando um reino (novo ou salvo)
// entra em cena. Quem desenha lê daqui os biomas da seed.
export const WORLD: WorldGen = classicWorld();

export function applyWorld(
  seedText: string, startMode: StartMode = "aleatorio",
  forcedStart?: { x: number; y: number }, sizeId: WorldSizeId = "medio-legado",
  forcedSets?: { neighborIds?: string[]; regionIds?: string[] },
): WorldGen {
  const w = generateWorld(seedText, startMode, forcedStart, sizeId, forcedSets);
  // troca o conteúdo mantendo as referências que o resto do jogo capturou
  while (RIVERS.length < w.rivers.length) RIVERS.push([]);
  RIVERS.length = Math.max(2, w.rivers.length);
  for (let i = 0; i < RIVERS.length; i++) {
    const target = RIVERS[i]!;
    target.length = 0;
    target.push(...(w.rivers[i] ?? []));
  }
  LAKE.x = w.lake.x; LAKE.y = w.lake.y; LAKE.rx = w.lake.rx; LAKE.ry = w.lake.ry;
  SEA_Y = w.seaY;
  CAPITAL.x = w.start.x; CAPITAL.y = w.start.y;
  for (const r of REGIONS) {
    const p = w.regionPos[r.id];
    if (p) { r.x = p.x; r.y = p.y; }
  }
  for (const n of NEIGHBORS) {
    const p = w.neighborPos[n.id];
    if (p) { n.x = p.x; n.y = p.y; }
  }
  for (const t of THREATS) {
    const p = w.threatFrom[t.id];
    if (p) { t.from.x = p.x; t.from.y = p.y; }
  }
  Object.assign(WORLD, w);
  return WORLD;
}


// ------------------------------------------------------------ minérios (15)
// Quinze minérios com cor real, raridade, preço de venda e etapa mínima
// de extração. Comuns sustentam o acampamento (carvão, cobre, estanho,
// ferro, chumbo, zinco); metais nobres e gemas pedem povoado maior,
// montanha alta — e diamante só existe dentro de caverna descoberta.
// A ordem desta lista é a ordem oficial (interface, estoque e testes).
export type OreId =
  | "carvao" | "cobre" | "estanho" | "ferro" | "chumbo" | "zinco" | "niquel"
  | "prata" | "ouro" | "platina" | "ametista" | "topazio" | "rubi"
  | "esmeralda" | "diamante";
export interface OreDef {
  id: OreId; name: string; color: string; accent: string;
  rarity: "comum" | "incomum" | "raro" | "lendario";
  where: string; // onde o veio nasce (texto para o jogador)
  use: string; // para que serve
  price: number; // ouro por unidade ao vender no mercado
  minTier: number; // etapa mínima do povoado para extrair (0..5)
}
export const ORE_DEFS: OreDef[] = [
  { id: "carvao", name: "Carvão mineral", color: "#23201d", accent: "#4a4238", rarity: "comum", where: "Colinas, montanha e taiga, perto da superfície", use: "Combustível da forja: fogo forte sem gastar a floresta", price: 3, minTier: 0 },
  { id: "cobre", name: "Cobre", color: "#b87333", accent: "#43b3a2", rarity: "comum", where: "Colinas, sopé de montanha e beira de mata", use: "Barra macia e bronze (com estanho) para ferramentas e sinos", price: 4, minTier: 0 },
  { id: "estanho", name: "Estanho", color: "#c8ccd0", accent: "#8f979e", rarity: "comum", where: "Colinas e areia de rio e praia", use: "Liga do bronze: cobre + estanho na forja", price: 4, minTier: 0 },
  { id: "ferro", name: "Ferro", color: "#8a4b2a", accent: "#c97b4a", rarity: "comum", where: "Montanha e colinas rochosas", use: "Barra de ferro e aço: ferramentas, arcos e armaduras", price: 4, minTier: 0 },
  { id: "chumbo", name: "Chumbo", color: "#5a6068", accent: "#9aa2ab", rarity: "comum", where: "Colinas, tundra e margem de pântano", use: "Pesos, telha, cano e munição: vende bem para obras", price: 3, minTier: 0 },
  { id: "zinco", name: "Zinco", color: "#9fb4b8", accent: "#d7e4e6", rarity: "comum", where: "Colinas e tundra, junto do chumbo", use: "Galvaniza ferro e entra no latão: proteção contra ferrugem", price: 4, minTier: 0 },
  { id: "niquel", name: "Níquel", color: "#a8b39a", accent: "#e3e8d8", rarity: "incomum", where: "Montanha e picos, veio esverdeado raro", use: "Aço melhor na fundição: tempera barra de ferro com níquel", price: 9, minTier: 1 },
  { id: "prata", name: "Prata", color: "#e8ecf0", accent: "#aeb9c4", rarity: "incomum", where: "Montanha alta e picos gelados", use: "Moeda, joia e prestígio: barra de prata na forja", price: 16, minTier: 1 },
  { id: "ouro", name: "Ouro", color: "#f2c230", accent: "#fff0a8", rarity: "incomum", where: "Montanha alta, picos e deserto raro", use: "Barra de ouro: tesouro, diplomacia e joalheria", price: 24, minTier: 1 },
  { id: "platina", name: "Platina", color: "#dfe6ea", accent: "#ffffff", rarity: "raro", where: "Só nos picos gelados, muito raro", use: "Metal de prestígio da fundição e joia de diamante", price: 48, minTier: 2 },
  { id: "ametista", name: "Ametista", color: "#8e44ad", accent: "#c39bd3", rarity: "incomum", where: "Montanha e floresta antiga rochosa", use: "Gema violeta para joalheria e venda cara", price: 20, minTier: 1 },
  { id: "topazio", name: "Topázio", color: "#e8a020", accent: "#ffd97a", rarity: "incomum", where: "Colina rochosa, montanha e deserto", use: "Gema dourada para joalheria e venda cara", price: 22, minTier: 1 },
  { id: "rubi", name: "Rubi", color: "#c8102e", accent: "#ff7a8a", rarity: "raro", where: "Montanha alta e picos, veio vermelho raro", use: "Gema da coroa: prestígio, presente e venda altíssima", price: 55, minTier: 2 },
  { id: "esmeralda", name: "Esmeralda", color: "#0fa968", accent: "#7fe8bb", rarity: "raro", where: "Só em montanha e picos gelados", use: "Gema verde lendária das alturas: joia de esmeralda e renome", price: 70, minTier: 2 },
  { id: "diamante", name: "Diamante", color: "#eaf6ff", accent: "#9fd8ff", rarity: "lendario", where: "Só dentro de cavernas descobertas, nunca na superfície", use: "A pedra mais rara do reino: joia de diamante e lenda viva", price: 120, minTier: 3 },
];
export const oreDef = (id: OreId): OreDef =>
  ORE_DEFS.find((d) => d.id === id) ?? ORE_DEFS[0]!;

// Nomes sugeridos para reino e governante: listas variadas e charmosas,
// determinísticas quando uma seed é dada (mesma seed, mesmo nome — a tela
// de fundação pode sortear de novo trocando a seed).
const KINGDOM_NAMES = [
  "Alvorada", "Brumavale", "Cedro Alto", "Douraluz", "Estrelume", "Fontelume",
  "Galhoseco", "Horizonte Verde", "Ilha Serena", "Jardim do Rei", "Lumea Nova",
  "Montes Claros", "Nascente", "Ondina", "Pedra Serena", "Queluz do Vale",
  "Rio Manso", "Sol Nascente", "Terras Altas", "Umbraval", "Vale Florido",
  "Ventoluz", "Xerém do Norte", "Zafira", "Arco do Sol", "Boa Esperança",
  "Colina Dourada", "Maré Serena", "Pinheiral", "Três Rios",
];
const KING_NAMES = [
  "Rei Aldemar", "Rainha Beatriz", "Rei Caetano", "Rainha Dulce", "Rei Estevão",
  "Rainha Flora", "Rei Gaspar", "Rainha Helena", "Rei Inácio", "Rainha Joana",
  "Rei Lourenço", "Rainha Madalena", "Rei Nicanor", "Rainha Olívia", "Rei Pascoal",
  "Rainha Quitéria", "Rei Rafael", "Rainha Serena", "Rei Teobaldo", "Rainha Umbelina",
  "Rei Valentim", "Rainha Violeta", "Rei Xavier", "Rainha Yasmin", "Rei Zacarias",
  "Rainha Aurora", "Rei Baltazar", "Rainha Celeste",
];
function nameIndex(seedText: string | undefined, salt: number, len: number): number {
  if (seedText === undefined || seedText === "") return Math.floor(Math.random() * len);
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < seedText.length; i++) {
    h ^= seedText.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % len;
}
export function suggestKingdomName(seedText?: string): string {
  return KINGDOM_NAMES[nameIndex(seedText, 0x4b494e47, KINGDOM_NAMES.length)]!;
}
export function suggestKingName(seedText?: string): string {
  return KING_NAMES[nameIndex(seedText, 0x52454921, KING_NAMES.length)]!;
}

// ------------------------------------------------- recursos do mundo
// Rochas, veios dos 15 minérios, arbustos e mata densa nascem da seed com
// lógica de bioma e espaçamento: montanha/colina concentra pedra e
// minério, floresta concentra árvore e galho, margem guarda argila/sal.
// Perto da Casa Central só minério comum (o acampamento não nasce travado
// nem rico); esmeralda só em montanha/picos; diamante nunca na tabela de
// superfície — só nos veios de caverna (ver caves()). A lista é
// determinística (mesma seed+tamanho, mesmos pontos), tem teto global e
// cada ponto sabe quanto rende e em quantos dias regenera depois de
// esgotado — o motor guarda só os esgotados, nunca a lista inteira.
export type ResourceNodeKind =
  | "rocha" | "mata" | "arbusto" | "sal" | "argila"
  | "veio-carvao" | "veio-cobre" | "veio-estanho" | "veio-ferro" | "veio-chumbo"
  | "veio-zinco" | "veio-niquel" | "veio-prata" | "veio-ouro" | "veio-platina"
  | "veio-ametista" | "veio-topazio" | "veio-rubi" | "veio-esmeralda" | "veio-diamante";
export interface ResourceNode {
  id: string; kind: ResourceNodeKind; x: number; y: number;
  amount: number; // quanto rende ao esgotar (pedra/minério/coletas)
  respawnDays: number; // dias até regenerar depois de esgotado
  biome: BiomeId;
  v: number; // variação visual 0..1
  ore?: OreId; // presente nos veios (kind "veio-<ore>")
  caveId?: string; // presente nos veios dentro de caverna (diamante e extra)
}
const ORE_NODE_LABELS = Object.fromEntries(ORE_DEFS.map((d) => [
  `veio-${d.id}`,
  {
    name: `Veio de ${d.name.toLowerCase()}`,
    desc: `${d.use}. ${d.where}. Vende a ~${d.price} ouro no mercado${d.minTier > 0 ? `; extração a partir de ${["Acampamento", "Aldeia", "Vila", "Cidade", "Capital", "Reino"][d.minTier]}` : ""}.`,
    color: d.color,
  },
])) as Record<`veio-${OreId}`, { name: string; desc: string; color: string }>;
export const RESOURCE_NODE_LABELS: Record<ResourceNodeKind, { name: string; desc: string; color: string }> = {
  rocha: { name: "Rocha", desc: "Pedra quebrável com picareta: vira pedra de construção e regenera devagar.", color: "#9a9284" },
  ...ORE_NODE_LABELS,
  mata: { name: "Mata densa", desc: "Árvores juntas e galhos caídos: madeira e lenha com replantio sustentável.", color: "#43763a" },
  arbusto: { name: "Arbustos de coleta", desc: "Frutas, ervas e castanhas que rebrotam na estação certa.", color: "#7a9a4a" },
  sal: { name: "Salina natural", desc: "Crosta de sal do deserto e da costa: conserva comida e vende bem.", color: "#f2ead8" },
  argila: { name: "Barreiro de argila", desc: "Argila de margem de rio: cerâmica, tijolo e forno de forja.", color: "#b07a52" },
};
const NODE_CELL = 92; // espaçamento mínimo entre pontos de recurso
export const RESOURCE_NODE_CAP = 1100;
function nodeHash(seedNum: number, cx: number, cy: number, salt: number): number {
  let h = (seedNum ^ Math.imul(cx + 1, 374761393) ^ Math.imul(cy + 1, 668265263) ^ Math.imul(salt + 7, 2246822519)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// Probabilidade de cada tipo por bioma (a soma é a chance de existir
// ponto na célula; o sorteio escolhe o tipo). A soma por bioma ficou
// perto da tabela antiga: mais variedade de veio, sem explodir o total.
const NODE_TABLE: Partial<Record<BiomeId, [ResourceNodeKind, number][]>> = {
  montanha: [["rocha", 0.3], ["veio-ferro", 0.11], ["veio-carvao", 0.09], ["veio-cobre", 0.06], ["veio-estanho", 0.035], ["veio-chumbo", 0.03], ["veio-zinco", 0.03], ["veio-niquel", 0.02], ["veio-prata", 0.012], ["veio-ouro", 0.014], ["veio-ametista", 0.01], ["veio-topazio", 0.01], ["veio-rubi", 0.006], ["veio-esmeralda", 0.007]],
  "picos-gelados": [["rocha", 0.27], ["veio-ferro", 0.08], ["veio-carvao", 0.04], ["veio-niquel", 0.025], ["veio-prata", 0.02], ["veio-ouro", 0.028], ["veio-platina", 0.008], ["veio-rubi", 0.008], ["veio-esmeralda", 0.012]],
  colinas: [["rocha", 0.16], ["veio-carvao", 0.06], ["veio-ferro", 0.05], ["veio-cobre", 0.045], ["veio-estanho", 0.04], ["veio-chumbo", 0.03], ["veio-zinco", 0.035], ["arbusto", 0.05], ["mata", 0.04], ["veio-topazio", 0.006], ["veio-ametista", 0.005]],
  tundra: [["rocha", 0.14], ["veio-carvao", 0.05], ["veio-chumbo", 0.02], ["veio-zinco", 0.015], ["arbusto", 0.05]],
  floresta: [["mata", 0.4], ["arbusto", 0.13], ["rocha", 0.04], ["veio-cobre", 0.012]],
  "floresta-antiga": [["mata", 0.52], ["arbusto", 0.11], ["rocha", 0.05], ["veio-ametista", 0.004]],
  taiga: [["mata", 0.42], ["arbusto", 0.07], ["rocha", 0.08], ["veio-carvao", 0.04], ["veio-estanho", 0.015]],
  selva: [["mata", 0.48], ["arbusto", 0.16], ["veio-cobre", 0.01]],
  pantano: [["arbusto", 0.28], ["mata", 0.12], ["argila", 0.1], ["veio-chumbo", 0.012]],
  delta: [["argila", 0.15], ["arbusto", 0.09], ["mata", 0.05], ["veio-estanho", 0.012]],
  pradaria: [["arbusto", 0.08], ["rocha", 0.045], ["mata", 0.035], ["veio-cobre", 0.01], ["veio-estanho", 0.008]],
  savana: [["rocha", 0.07], ["arbusto", 0.06], ["mata", 0.025], ["veio-cobre", 0.02], ["veio-ouro", 0.005]],
  deserto: [["sal", 0.13], ["rocha", 0.08], ["veio-cobre", 0.03], ["veio-ouro", 0.01], ["veio-topazio", 0.008]],
  praia: [["sal", 0.11], ["argila", 0.05], ["veio-estanho", 0.006]],
};
const NODE_AMOUNT: Record<ResourceNodeKind, [number, number, number]> = {
  // [quantidade base, variação, dias para regenerar]
  rocha: [26, 22, 45], mata: [30, 26, 60], arbusto: [10, 8, 24],
  sal: [14, 10, 45], argila: [16, 12, 40],
  "veio-carvao": [20, 16, 60], "veio-cobre": [14, 12, 75],
  "veio-estanho": [12, 10, 75], "veio-ferro": [16, 14, 80],
  "veio-chumbo": [13, 10, 75], "veio-zinco": [12, 10, 75],
  "veio-niquel": [9, 7, 120], "veio-prata": [8, 6, 140],
  "veio-ouro": [7, 6, 150], "veio-platina": [5, 4, 190],
  "veio-ametista": [6, 5, 150], "veio-topazio": [6, 5, 150],
  "veio-rubi": [4, 4, 190], "veio-esmeralda": [4, 3, 210],
  "veio-diamante": [3, 3, 260],
};
const oreOfKind = (kind: ResourceNodeKind): OreId | undefined =>
  kind.startsWith("veio-") ? (kind.slice(5) as OreId) : undefined;
function biomeOfWorldAt(world: WorldGen, x: number, y: number): { biome: BiomeId; water: boolean } {
  const gx = Math.max(0, Math.min(world.gridCols - 1, Math.floor((x + world.ox) / GRID_CELL)));
  const gy = Math.max(0, Math.min(world.gridRows - 1, Math.floor((y + world.oy) / GRID_CELL)));
  const gi = gy * world.gridCols + gx;
  return {
    biome: BIOMES[world.grid.biome[gi] ?? 5]?.id ?? "pradaria",
    water: (world.grid.water[gi] ?? 0) > 0,
  };
}

// ------------------------------------------------------------ cavernas
// Poucas entradas escondidas em montanha/picos/colina rochosa, longe da
// Casa Central e espaçadas entre si. Nascem só da seed (mesma seed,
// mesmas cavernas); o motor guarda quais já foram descobertas
// (s.cavesFound) e só então os veios de diamante de dentro rendem.
export interface Cave { id: string; x: number; y: number; biome: BiomeId; name: string }
const CAVE_NAMES = [
  "Gruta do Eco", "Caverna do Sussurro", "Boca da Montanha", "Gruta das Gotas",
  "Caverna do Vento Frio", "Gruta do Cristal", "Cova do Urso Velho",
  "Gruta da Névoa", "Caverna das Estalactites", "Gruta do Rio Subterrâneo",
  "Boca do Abismo Manso", "Gruta do Morcego Rei", "Caverna da Luz Perdida",
  "Gruta dos Ossos Antigos", "Cova da Serpente de Pedra", "Gruta do Silêncio",
];
let caveCache: { key: string; list: Cave[] } | null = null;
export function caves(world: WorldGen = WORLD): Cave[] {
  const key = `${world.seedText}|${world.sizeId}|${world.start.x},${world.start.y}`;
  if (caveCache?.key === key) return caveCache.list;
  const area = world.width * world.height;
  const target = Math.max(3, Math.min(8, Math.round(area / 1_700_000)));
  const minDistHome = Math.max(520, Math.min(world.width, world.height) * 0.22);
  const spacing = Math.sqrt(area / target) * 0.55;
  interface Cand { x: number; y: number; biome: BiomeId; score: number; cx: number; cy: number }
  const collect = (biomes: BiomeId[], distHome: number): Cand[] => {
    const out: Cand[] = [];
    for (let cy = 3; cy < world.gridRows - 3; cy += 6) {
      for (let cx = 3; cx < world.gridCols - 3; cx += 6) {
        const gi = cy * world.gridCols + cx;
        if ((world.grid.water[gi] ?? 0) > 0) continue;
        const biome = BIOMES[world.grid.biome[gi] ?? 5]?.id ?? "pradaria";
        if (!biomes.includes(biome)) continue;
        const x = cx * GRID_CELL - world.ox + GRID_CELL / 2;
        const y = cy * GRID_CELL - world.oy + GRID_CELL / 2;
        if (Math.hypot(x - world.start.x, y - world.start.y) < distHome) continue;
        const bonus = biome === "picos-gelados" ? 0.16 : biome === "montanha" ? 0.1 : 0;
        out.push({ x, y, biome, cx, cy, score: nodeHash(world.seedNum, cx, cy, 41) + bonus });
      }
    }
    return out.sort((a, b) => b.score - a.score);
  };
  const pick = (cands: Cand[], minSpacing: number, into: Cand[]) => {
    for (const c of cands) {
      if (into.length >= target) break;
      if (into.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < minSpacing)) continue;
      into.push(c);
    }
  };
  const chosen: Cand[] = [];
  pick(collect(["montanha", "picos-gelados", "colinas"], minDistHome), spacing, chosen);
  // mundo pobre em montanha: relaxa distância/espaçamento, nunca o bioma
  // rochoso — e só em último caso aceita qualquer terra firme longe.
  if (chosen.length < target) {
    pick(collect(["montanha", "picos-gelados", "colinas"], Math.max(430, minDistHome * 0.82)), spacing * 0.65, chosen);
  }
  if (chosen.length < target) {
    // piso duro de 400: caverna nunca nasce no quintal da Casa Central
    pick(collect(["montanha", "picos-gelados", "colinas", "tundra", "taiga", "floresta-antiga"], 400), spacing * 0.45, chosen);
  }
  const usedNames = new Set<number>();
  const list: Cave[] = chosen.map((c) => {
    let ni = Math.floor(nodeHash(world.seedNum, c.cx, c.cy, 42) * CAVE_NAMES.length);
    while (usedNames.has(ni)) ni = (ni + 1) % CAVE_NAMES.length;
    usedNames.add(ni);
    return { id: `caverna-${c.cx}-${c.cy}`, x: c.x, y: c.y, biome: c.biome, name: CAVE_NAMES[ni]! };
  });
  caveCache = { key, list };
  return list;
}

let nodeCache: { key: string; nodes: ResourceNode[] } | null = null;
export function resourceNodes(world: WorldGen = WORLD): ResourceNode[] {
  const key = `${world.seedText}|${world.sizeId}|${world.start.x},${world.start.y}`;
  if (nodeCache?.key === key) return nodeCache.nodes;
  const nodes: ResourceNode[] = [];
  // reserva espaço para veios de caverna e garantias sem passar do teto
  const surfaceCap = RESOURCE_NODE_CAP - 48;
  const cols = Math.ceil(world.width / NODE_CELL);
  const rows = Math.ceil(world.height / NODE_CELL);
  for (let cy = 0; cy < rows && nodes.length < surfaceCap; cy++) {
    for (let cx = 0; cx < cols && nodes.length < surfaceCap; cx++) {
      const jx = nodeHash(world.seedNum, cx, cy, 1);
      const jy = nodeHash(world.seedNum, cx, cy, 2);
      const x = Math.round(cx * NODE_CELL + 14 + jx * (NODE_CELL - 28) - world.ox);
      const y = Math.round(cy * NODE_CELL + 14 + jy * (NODE_CELL - 28) - world.oy);
      const { biome, water } = biomeOfWorldAt(world, x, y);
      if (water) continue;
      const table = NODE_TABLE[biome];
      if (!table) continue;
      // perto da Casa Central sempre há o básico para começar (rocha e
      // mata ao alcance, sem estrada): o acampamento não nasce travado
      const distHome = Math.hypot(x - world.start.x, y - world.start.y);
      const nearHome = distHome < 330;
      const roll = nodeHash(world.seedNum, cx, cy, 3);
      let acc = 0;
      let kind: ResourceNodeKind | null = null;
      for (const [k, p] of table) {
        acc += p * (nearHome ? 1.5 : 1);
        if (roll < acc) { kind = k; break; }
      }
      if (!kind) continue;
      // não nasce em cima da Casa Central nem colado nela
      if (distHome < 86) continue;
      // perto de casa só minério comum: veio nobre/gema vira rocha
      const ore = oreOfKind(kind);
      if (nearHome && ore && oreDef(ore).rarity !== "comum") kind = "rocha";
      const v = nodeHash(world.seedNum, cx, cy, 4);
      const [base, spread, respawn] = NODE_AMOUNT[kind];
      nodes.push({
        id: `${cx}:${cy}`, kind, x, y, biome, v,
        amount: Math.round(base + v * spread),
        respawnDays: Math.round(respawn * (0.8 + v * 0.5)),
        ...(oreOfKind(kind) ? { ore: oreOfKind(kind) } : {}),
      });
    }
  }
  // Garantia de começo: pelo menos dois veios comuns ao alcance do
  // acampamento (cobre/carvão/ferro), mesmo se o bioma inicial for pobre.
  const commonNear = nodes.filter((n) =>
    n.ore && oreDef(n.ore).rarity === "comum"
    && Math.hypot(n.x - world.start.x, n.y - world.start.y) < 380).length;
  if (commonNear < 2) {
    const starter: OreId[] = ["cobre", "carvao", "ferro"];
    let placed = commonNear;
    for (let i = 0; i < 72 && placed < 2; i++) {
      const ang = nodeHash(world.seedNum, i, 7, 51) * Math.PI * 2 + i * 2.39996;
      const r = 140 + nodeHash(world.seedNum, i, 8, 52) * 200;
      const x = Math.round(world.start.x + Math.cos(ang) * r);
      const y = Math.round(world.start.y + Math.sin(ang) * r * 0.9);
      const { biome, water } = biomeOfWorldAt(world, x, y);
      if (water) continue;
      if (nodes.some((n) => Math.hypot(n.x - x, n.y - y) < 44)) continue;
      const ore = starter[placed % starter.length]!;
      const v = nodeHash(world.seedNum, i, 9, 53);
      const [base, spread, respawn] = NODE_AMOUNT[`veio-${ore}`];
      nodes.push({
        id: `casa-${placed}`, kind: `veio-${ore}`, x, y, biome, v, ore,
        amount: Math.round(base + v * spread), respawnDays: respawn,
      });
      placed += 1;
    }
  }
  // Garantia de esmeralda: se a seed gerou montanha mas nenhum veio, dois
  // veios nascem em células de montanha/picos longe de casa (determinístico).
  if (!nodes.some((n) => n.ore === "esmeralda")) {
    const cands: { x: number; y: number; biome: BiomeId; score: number }[] = [];
    for (let cy = 2; cy < world.gridRows - 2; cy += 4) {
      for (let cx = 2; cx < world.gridCols - 2; cx += 4) {
        const gi = cy * world.gridCols + cx;
        if ((world.grid.water[gi] ?? 0) > 0) continue;
        const biome = BIOMES[world.grid.biome[gi] ?? 5]?.id ?? "pradaria";
        if (biome !== "montanha" && biome !== "picos-gelados") continue;
        const x = cx * GRID_CELL - world.ox + GRID_CELL / 2;
        const y = cy * GRID_CELL - world.oy + GRID_CELL / 2;
        if (Math.hypot(x - world.start.x, y - world.start.y) < 420) continue;
        cands.push({ x, y, biome, score: nodeHash(world.seedNum, cx, cy, 61) });
      }
    }
    cands.sort((a, b) => b.score - a.score);
    let placed = 0;
    for (const c of cands) {
      if (placed >= 2) break;
      if (nodes.some((n) => Math.hypot(n.x - c.x, n.y - c.y) < 40)) continue;
      if (nodes.some((n) => n.ore === "esmeralda" && Math.hypot(n.x - c.x, n.y - c.y) < 500)) continue;
      const v = c.score;
      const [base, spread, respawn] = NODE_AMOUNT["veio-esmeralda"];
      nodes.push({
        id: `esmeralda-${placed}`, kind: "veio-esmeralda", x: c.x, y: c.y,
        biome: c.biome, v, ore: "esmeralda",
        amount: Math.round(base + v * spread), respawnDays: respawn,
      });
      placed += 1;
    }
  }
  // Veios de caverna: 1–3 de diamante por caverna (só aqui diamante
  // existe) e, às vezes, um veio raro extra junto da entrada.
  for (const cave of caves(world)) {
    const h = nodeHash(world.seedNum, cave.x, cave.y, 71);
    const diamonds = h < 0.45 ? 1 : h < 0.85 ? 2 : 3;
    for (let i = 0; i < diamonds; i++) {
      // ângulo determinístico com espaçamento dos outros pontos (>=36)
      let px = cave.x + 40, py = cave.y;
      for (let attempt = 0; attempt < 16; attempt++) {
        const ang = nodeHash(world.seedNum, cave.x + i, cave.y, 72) * Math.PI * 2
          + attempt * 2.39996;
        const r = 34 + nodeHash(world.seedNum, cave.x, cave.y + i, 73) * 26;
        px = Math.round(cave.x + Math.cos(ang) * r);
        py = Math.round(cave.y + Math.sin(ang) * r);
        if (!nodes.some((n) => Math.hypot(n.x - px, n.y - py) < 36)) break;
      }
      const v = nodeHash(world.seedNum, cave.x + i * 3, cave.y, 74);
      const [base, spread, respawn] = NODE_AMOUNT["veio-diamante"];
      nodes.push({
        id: `${cave.id}:diamante-${i}`, kind: "veio-diamante",
        x: px, y: py,
        biome: cave.biome, v, ore: "diamante", caveId: cave.id,
        amount: Math.round(base + v * spread),
        respawnDays: Math.round(respawn * (0.85 + v * 0.4)),
      });
    }
    const extraRoll = nodeHash(world.seedNum, cave.x, cave.y, 75);
    const extra: OreId | null =
      (cave.biome === "montanha" || cave.biome === "picos-gelados") && extraRoll < 0.55
        ? "esmeralda"
        : extraRoll < 0.3 ? "rubi" : null;
    if (extra) {
      let px = cave.x + 72, py = cave.y;
      for (let attempt = 0; attempt < 16; attempt++) {
        const ang = nodeHash(world.seedNum, cave.x, cave.y, 76) * Math.PI * 2
          + attempt * 2.39996;
        px = Math.round(cave.x + Math.cos(ang) * 72);
        py = Math.round(cave.y + Math.sin(ang) * 72);
        if (!nodes.some((n) => Math.hypot(n.x - px, n.y - py) < 36)) break;
      }
      const v = nodeHash(world.seedNum, cave.x, cave.y, 77);
      const [base, spread, respawn] = NODE_AMOUNT[`veio-${extra}`];
      nodes.push({
        id: `${cave.id}:extra`, kind: `veio-${extra}`,
        x: px, y: py,
        biome: cave.biome, v, ore: extra, caveId: cave.id,
        amount: Math.round(base + v * spread), respawnDays: respawn,
      });
    }
  }
  nodeCache = { key, nodes };
  return nodes;
}
// Pontos de recurso de um chunk GERADO (fora do continente inicial):
// mesma grade de 92, mesma tabela por bioma e mesmo hash da seed dos
// pontos do continente — só que a célula pode ter coordenada negativa
// ou enorme. Determinístico: nada disto vai para o save; o motor guarda
// só nodeStock/depletedNodes dos pontos trabalhados (diferenças).
export function generatedResourceNodesInChunk(
  cx: number, cy: number, world: WorldGen = WORLD,
): ResourceNode[] {
  const out: ResourceNode[] = [];
  const x0 = cx * 320, x1 = (cx + 1) * 320;
  const y0 = cy * 320, y1 = (cy + 1) * 320;
  const nx0 = Math.floor(x0 / NODE_CELL), nx1 = Math.floor((x1 - 1) / NODE_CELL);
  const ny0 = Math.floor(y0 / NODE_CELL), ny1 = Math.floor((y1 - 1) / NODE_CELL);
  for (let ny = ny0; ny <= ny1; ny++) {
    for (let nx = nx0; nx <= nx1; nx++) {
      const jx = nodeHash(world.seedNum, nx, ny, 1);
      const jy = nodeHash(world.seedNum, nx, ny, 2);
      const x = Math.round(nx * NODE_CELL + 14 + jx * (NODE_CELL - 28) - world.ox);
      const y = Math.round(ny * NODE_CELL + 14 + jy * (NODE_CELL - 28) - world.oy);
      // o ponto pertence ao chunk onde ele cai (sem duplicar na emenda)
      if (Math.floor((x + world.ox) / 320) !== cx
        || Math.floor((y + world.oy) / 320) !== cy) continue;
      // dentro do continente inicial quem manda é resourceNodes()
      if (!outsideInitialContinent(x, y)) continue;
      if (isWaterAt(x, y)) continue;
      const biome = biomeInfoAt(x, y).id;
      const table = NODE_TABLE[biome];
      if (!table) continue;
      const roll = nodeHash(world.seedNum, nx, ny, 3);
      let acc = 0;
      let kind: ResourceNodeKind | null = null;
      for (const [k, p] of table) {
        acc += p;
        if (roll < acc) { kind = k; break; }
      }
      if (!kind) continue;
      const v = nodeHash(world.seedNum, nx, ny, 4);
      const [base, spread, respawn] = NODE_AMOUNT[kind];
      out.push({
        id: `gen:${nx}:${ny}`, kind, x, y, biome, v,
        amount: Math.round(base + v * spread),
        respawnDays: Math.round(respawn * (0.8 + v * 0.5)),
        ...(oreOfKind(kind) ? { ore: oreOfKind(kind) } : {}),
      });
    }
  }
  return out;
}
// Pontos gerados ao redor de um lugar (chunk dele + anel pedido), para
// seleção/mineração sem varrer o infinito: custo é do anel, não do mundo.
export function generatedResourceNodesAround(
  x: number, y: number, ring = 1, world: WorldGen = WORLD,
): ResourceNode[] {
  const cx = Math.floor((x + world.ox) / 320);
  const cy = Math.floor((y + world.oy) / 320);
  const out: ResourceNode[] = [];
  for (let dy = -ring; dy <= ring; dy++)
    for (let dx = -ring; dx <= ring; dx++)
      out.push(...generatedResourceNodesInChunk(cx + dx, cy + dy, world));
  return out;
}
export function resourceNodeAt(x: number, y: number, maxDist = 46): ResourceNode | null {
  let best: ResourceNode | null = null;
  let bestDist = maxDist;
  for (const n of resourceNodes()) {
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < bestDist) { bestDist = d; best = n; }
  }
  if (outsideInitialContinent(x, y)) {
    for (const n of generatedResourceNodesAround(x, y, 1)) {
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bestDist) { bestDist = d; best = n; }
    }
  }
  return best;
}

// ------------------------------------------------------------ mapa pintado
// O mundo como imagem: cor do bioma + sombra do relevo (hillshade) +
// profundidade da água, tintado pela estação. É o fundo da tela
// inicial, a prévia da seed e o minimapa usam o raster inteiro (baixo,
// 2px por célula); no jogo, cada chunk pede só o seu recorte
// (worldRasterRegion), então o terreno nunca vira um canvas do mundo todo.
const rasterCache = new WeakMap<WorldGen, Map<string, { width: number; height: number; data: Uint8ClampedArray }>>();
const cellRgbCache = new WeakMap<WorldGen, Map<string, Uint8ClampedArray>>();
const hexRgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
];
const BIOME_RGB = BIOMES.map((b) => hexRgb(b.color));

function worldCellRgb(world: WorldGen, season: number): Uint8ClampedArray {
  let perWorld = cellRgbCache.get(world);
  if (!perWorld) { perWorld = new Map(); cellRgbCache.set(world, perWorld); }
  const key = `${world.seedText}|${world.sizeId}|${world.start.x},${world.start.y}|${season}`; // WORLD muda de conteúdo via Object.assign
  const hit = perWorld.get(key);
  if (hit) return hit;
  const g = world.grid;
  // Cor por célula (51 mil), depois amplia: pintar pixel a pixel com
  // hillshade era 5x mais lento sem ganho visível — quem suaviza é o
  // drawImage com smoothing de quem desenha.
  const cellRgb = new Uint8ClampedArray(world.gridCols * world.gridRows * 3);
  for (let cy = 0; cy < world.gridRows; cy++) {
    for (let cx = 0; cx < world.gridCols; cx++) {
      const idx = cy * world.gridCols + cx;
      const base = BIOME_RGB[g.biome[idx] ?? 5] ?? [156, 196, 94];
      let r = base[0], gg = base[1], b = base[2];
      const e = g.elev[idx] ?? 0;
      const w = g.water[idx] ?? 0;
      // textura de bloco: cada célula tem seu tom, como um bloco do
      // Minecraft — o terreno lê quadrado, não borrado
      const blockHash = ((Math.imul(cx + 1, 374761393) + Math.imul(cy + 1, 668265263)) >>> 9) % 100 / 100;
      const blockShade = 0.93 + blockHash * 0.13 + ((cx + cy) % 2 === 0 ? 0.012 : -0.012);
      if (w === 1 || w === 2) {
        const depth = clampN(-e / 34, 0, 1);
        r = 116 - 86 * depth;
        gg = 184 - 92 * depth;
        b = 188 - 66 * depth;
        if (w === 2) { r += 14; gg += 16; b += 8; }
        // pluma do estuário: perto da foz, o mar clareia com a água do
        // rio — mistura gradual, sem corte de textura no encontro
        const dr = g.distRiver[idx] ?? 40;
        if (dr <= 5) {
          const k = (1 - dr / 6) * 0.55;
          r += (96 - r) * k; gg += (172 - gg) * k; b += (186 - b) * k;
        }
      } else if (w === 3) {
        r = 84; gg = 158; b = 178;
        // e o rio escurece ao chegar: procura mar/lago por perto
        let nearSea = 99;
        for (let dy = -3; dy <= 3 && nearSea > 0; dy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= world.gridCols || ny >= world.gridRows) continue;
            const nw = g.water[ny * world.gridCols + nx] ?? 0;
            if (nw === 1 || nw === 2) nearSea = Math.min(nearSea, Math.hypot(dx, dy));
          }
        }
        if (nearSea <= 3.2) {
          const k = (1 - nearSea / 3.6) * 0.6;
          r += (52 - r) * k; gg += (122 - gg) * k; b += (146 - b) * k;
        }
      } else {
        const eL = g.elev[idx - (cx > 0 ? 1 : 0)] ?? e;
        const eR = g.elev[idx + (cx < world.gridCols - 1 ? 1 : 0)] ?? e;
        const eU = g.elev[idx - (cy > 0 ? world.gridCols : 0)] ?? e;
        const eD = g.elev[idx + (cy < world.gridRows - 1 ? world.gridCols : 0)] ?? e;
        const shade = clampN(1 - ((eR - eL) * 0.014 + (eD - eU) * 0.011), 0.62, 1.32);
        r *= shade; gg *= shade; b *= shade;
        const haze = clampN(e / 90, -0.04, 0.3) * 0.55;
        r += (255 - r) * haze; gg += (255 - gg) * haze; b += (255 - b) * haze;
        if (season === 1) { r *= 1.05; gg *= 1.02; b *= 0.92; }
        else if (season === 2) { r *= 1.1; gg *= 0.9; b *= 0.78; }
        else if (season === 3) {
          const cold = clampN(0.35 - (g.temp[idx] ?? 0), 0, 0.75);
          const snowK = cold * 0.72 + clampN((e - 26) / 60, 0, 0.4);
          r += (242 - r) * snowK; gg += (244 - gg) * snowK; b += (238 - b) * snowK;
        }
      }
      const o = idx * 3;
      cellRgb[o] = r * blockShade; cellRgb[o + 1] = gg * blockShade; cellRgb[o + 2] = b * blockShade;
    }
  }
  perWorld.set(key, cellRgb);
  if (perWorld.size > 4) {
    const first = perWorld.keys().next().value;
    if (first) perWorld.delete(first);
  }
  return cellRgb;
}

function expandRasterRegion(
  world: WorldGen, season: number, cellX: number, cellY: number,
  cellW: number, cellH: number, scale: number,
): { width: number; height: number; data: Uint8ClampedArray } {
  const cellRgb = worldCellRgb(world, season);
  const W = Math.max(1, cellW * scale), H = Math.max(1, cellH * scale);
  const data = new Uint8ClampedArray(W * H * 4);
  const salt = world.seedNum % 997;
  for (let py = 0; py < H; py++) {
    const rawCy = cellY + Math.floor(py / scale);
    const cy = Math.max(0, Math.min(world.gridRows - 1, rawCy));
    const rowBase = cy * world.gridCols;
    const globalY = cellY * scale + py;
    let o = py * W * 4;
    for (let px = 0; px < W; px++, o += 4) {
      const rawCx = cellX + Math.floor(px / scale);
      const cx = Math.max(0, Math.min(world.gridCols - 1, rawCx));
      const globalX = cellX * scale + px;
      const grain = ((Math.imul(globalX + salt, 374761393) + Math.imul(globalY, 668265263)) >>> 8) % 11 - 5;
      // célula fora da grade inicial: cor do bioma gerado do chunk
      // (mapa grande/minimapa pintam o mundo aberto, não a borda esticada)
      if ((rawCx < 0 || rawCy < 0 || rawCx >= world.gridCols || rawCy >= world.gridRows)
        && world === WORLD) {
        const gx = rawCx * GRID_CELL - world.ox + GRID_CELL / 2;
        const gy = rawCy * GRID_CELL - world.oy + GRID_CELL / 2;
        const cell = generatedCellAt(gx, gy);
        const base = BIOME_RGB[BIOME_INDEX[cell.displayBiome]] ?? [156, 196, 94];
        let r = base[0], gg = base[1], b = base[2];
        if (cell.sea) {
          const depth = clampN((SEA_LEVEL - cell.elev) / 0.3, 0, 1);
          r = 116 - 86 * depth; gg = 184 - 92 * depth; b = 188 - 66 * depth;
        } else if (cell.river) {
          r = 84; gg = 158; b = 178;
        } else if (season === 1) { r *= 1.05; gg *= 1.02; b *= 0.92; }
        else if (season === 2) { r *= 1.1; gg *= 0.9; b *= 0.78; }
        else if (season === 3) {
          const snowK = cell.biome === "montanha" || cell.biome === "tundra" ? 0.6 : 0.35;
          r += (242 - r) * snowK; gg += (244 - gg) * snowK; b += (238 - b) * snowK;
        }
        const blockHash = ((Math.imul(rawCx + 1, 374761393) + Math.imul(rawCy + 1, 668265263)) >>> 9) % 100 / 100;
        const blockShade = 0.93 + blockHash * 0.13 + ((rawCx + rawCy) % 2 === 0 ? 0.012 : -0.012);
        data[o] = r * blockShade + grain;
        data[o + 1] = gg * blockShade + grain;
        data[o + 2] = b * blockShade + grain;
        data[o + 3] = 255;
        continue;
      }
      const co = (rowBase + cx) * 3;
      data[o] = (cellRgb[co] ?? 0) + grain;
      data[o + 1] = (cellRgb[co + 1] ?? 0) + grain;
      data[o + 2] = (cellRgb[co + 2] ?? 0) + grain;
      data[o + 3] = 255;
    }
  }
  return { width: W, height: H, data };
}

// Recorte do mapa pintado para um chunk: só as células pedidas viram
// pixels. É o que permite carregar o terreno ao redor da câmera e
// descartar o resto, como nos chunks do Minecraft.
export function worldRasterRegion(
  world: WorldGen, season: number, cellX: number, cellY: number,
  cellW: number, cellH: number, scale = 2,
): { width: number; height: number; data: Uint8ClampedArray } {
  // recorte pode sair da grade inicial (chunk gerado): célula negativa
  // ou além da borda pinta o bioma do worldgen, sem prender na borda.
  const x0 = Math.floor(cellX);
  const y0 = Math.floor(cellY);
  const w = Math.max(1, Math.ceil(cellW));
  const h = Math.max(1, Math.ceil(cellH));
  return expandRasterRegion(world, season, x0, y0, w, h, Math.max(1, Math.floor(scale)));
}

export function worldRaster(
  world: WorldGen, season = 0, scale = 2,
): { width: number; height: number; data: Uint8ClampedArray } {
  let perWorld = rasterCache.get(world);
  if (!perWorld) { perWorld = new Map(); rasterCache.set(world, perWorld); }
  const key = `${world.seedText}|${world.sizeId}|${world.start.x},${world.start.y}|${season}|${scale}`; // WORLD muda de conteúdo via Object.assign
  const hit = perWorld.get(key);
  if (hit) return hit;
  const raster = expandRasterRegion(world, season, 0, 0, world.gridCols, world.gridRows, scale);
  perWorld.set(key, raster);
  if (perWorld.size > 4) {
    const first = perWorld.keys().next().value;
    if (first) perWorld.delete(first);
  }
  return raster;
}

// ------------------------------------------------------------------- eventos
export interface EventChoice { label: string; desc: string; effects: Effects; chronicle: string }
export interface GameEvent {
  id: string; title: string; body: string;
  seasons?: number[]; minYear?: number; weight?: number;
  choices: EventChoice[];
}

export const EVENTS: GameEvent[] = [
  { id: "refugiados", title: "Refugiados no portão", body: "Uma aldeia seca inteira bate no portão ao amanhecer: velhos, crianças e carroças vazias. Pedem água e um canto para dormir.", choices: [
    { label: "Acolher todos", desc: "+18 habitantes, −40 comida, esperança sobe", effects: { pop: 18, food: -40, hope: 8, water: -3 }, chronicle: "Acolheu os sedentos no portão; a cidade ficou mais cheia e mais viva." },
    { label: "Acolher metade", desc: "+9 habitantes, −20 comida", effects: { pop: 9, food: -20, hope: 2 }, chronicle: "Acolheu metade dos refugiados e mandou o resto seguir estrada." },
    { label: "Fechar o portão", desc: "Protege o celeiro, fere a esperança", effects: { hope: -10, discontent: 5 }, chronicle: "Fechou o portão aos refugiados. Ninguém esqueceu os rostos na grade." },
  ]},
  { id: "governador", title: "O governador do delta", body: "O governador dos campos pede imposto menor 'para salvar a lavoura'. Os escrivães juram que ele já separou grão para si.", choices: [
    { label: "Ceder um pouco", desc: "−50 ouro, campos rendem em paz", effects: { gold: -50, hope: 2 }, chronicle: "Cedeu ao governador do delta em nome da colheita." },
    { label: "Prender o governador", desc: "+80 ouro confiscado, descontentamento sobe", effects: { gold: 80, discontent: 7, hope: -2 }, chronicle: "Prendeu o governador ladrão e confiscou seus celeiros." },
    { label: "Auditoria pública", desc: "−20 ouro, esperança sobe", effects: { gold: -20, hope: 6, discontent: -3 }, chronicle: "Expôs as contas do delta em praça pública; o povo aprovou." },
  ]},
  { id: "praga", title: "Febre nos bairros baixos", body: "Uma febre estranha corre pelas ruas perto do rio. Os curandeiros pedem ervas, isolamento e silêncio.", choices: [
    { label: "Isolar e tratar", desc: "−60 ouro, −4 habitantes, esperança estável", effects: { gold: -60, pop: -4, hope: 2 }, chronicle: "Isolou os bairros doentes e pagou curandeiros do próprio cofre." },
    { label: "Deixar correr", desc: "−14 habitantes, esperança cai", effects: { pop: -14, hope: -8, discontent: 6 }, chronicle: "Deixou a febre correr; os sinos tocaram por semanas." },
    { label: "Procissão ao templo", desc: "Esperança sobe, a febre decide", effects: { hope: 5, pop: -8 }, chronicle: "Conduziu a procissão das velas enquanto a febre escolhia suas casas." },
  ]},
  { id: "mercador", title: "O mercador duvidoso", body: "Um mercador de Salmira oferece sementes 'milagrosas do sul' por um preço que cheira a golpe — ou a sorte grande.", choices: [
    { label: "Comprar as sementes", desc: "−70 ouro, +45 sementes", effects: { gold: -70, seeds: 45 }, chronicle: "Apostou nas sementes milagrosas do mercador de Salmira." },
    { label: "Vender grão caro", desc: "+90 ouro, −60 comida", effects: { gold: 90, food: -60 }, chronicle: "Vendeu grão a preço de seca e encheu o cofre." },
    { label: "Expulsar o mercador", desc: "Esperança sobe um pouco", effects: { hope: 3, relation: -4 }, chronicle: "Expulsou o mercador duvidoso diante da feira inteira." },
  ]},
  { id: "espiao", title: "Um espião capturado", body: "Guardas pegaram um homem desenhando os canais da Cisterna. Ele jura ser só um cartógrafo curioso.", choices: [
    { label: "Interrogar e soltar", desc: "Relações esfriam, nada se perde", effects: { relation: -6, hope: 2 }, chronicle: "Soltou o espião com um recado: a Cisterna tem olhos." },
    { label: "Prisão exemplar", desc: "Descontentamento sobe, vizinhos recuam", effects: { discontent: 4, relation: -10, hope: -2 }, chronicle: "Prendeu o espião em praça pública; os vizinhos ouviram o recado." },
    { label: "Contratar o espião", desc: "−50 ouro, ele vira seus olhos", effects: { gold: -50, relation: 4 }, chronicle: "Virou o espião inimigo com uma bolsa de ouro e um juramento." },
  ]},
  { id: "casamento", title: "Proposta de casamento", body: "Uma casa vizinha propõe casar um primo da coroa com sua herdeira. Aliança, dote e sogros poderosos no pacote.", choices: [
    { label: "Aceitar a aliança", desc: "+100 ouro de dote, relação melhora", effects: { gold: 100, relation: 18, hope: 4 }, chronicle: "Selou uma aliança com casamento e vinho do delta." },
    { label: "Recusar com cortesia", desc: "Nada muda, quase", effects: { relation: -4 }, chronicle: "Recusou o casamento com presentes e palavras doces." },
    { label: "Pedir dote maior", desc: "+160 ouro, relação esfria", effects: { gold: 160, relation: -8, discontent: 2 }, chronicle: "Negociou o casamento como quem vende cavalo; o dote veio, o carinho não." },
  ]},
  { id: "seca", title: "O poço antigo secou", body: "O poço mais antigo da capital amanheceu lama rachada. Engenheiros dizem que dá para cavar mais fundo — caro e perigoso.", seasons: [1], choices: [
    { label: "Cavar mais fundo", desc: "−80 ouro, +14% de água", effects: { gold: -80, water: 14, hope: 3 }, chronicle: "Cavou o poço antigo até a água voltar a cantar." },
    { label: "Racionar e esperar", desc: "Descontentamento sobe", effects: { discontent: 6, water: -4 }, chronicle: "Mandou apertar os baldes e esperar a chuva." },
  ]},
  { id: "chuva", title: "Chuva fora de época", body: "Nuvens gordas chegam do mar e desabam sobre o reino por três dias. A Cisterna canta; os caminhos viram lama.", choices: [
    { label: "Abrir os canais", desc: "+16% de água, campos felizes", effects: { water: 16, hope: 5 }, chronicle: "Abriu os canais para a chuva rara e guardou cada gota." },
    { label: "Festival da chuva", desc: "+10 esperança, −30 comida", effects: { hope: 10, food: -30, water: 10 }, chronicle: "Dançou na chuva com o povo inteiro na praça da Cisterna." },
  ]},
  { id: "credores", title: "Os credores batem à porta", body: "Banqueiros de Salmira oferecem um empréstimo generoso. Os juros são 'detalhes para depois', dizem sorrindo.", choices: [
    { label: "Aceitar o empréstimo", desc: "+220 ouro, descontentamento futuro", effects: { gold: 220, discontent: 5 }, chronicle: "Aceitou o ouro dos credores; a conta um dia chega." },
    { label: "Recusar", desc: "A coroa segue livre e pobre", effects: { hope: 4 }, chronicle: "Recusou os credores: a coroa não se vende, nem a prazo." },
  ]},
  { id: "nobre", title: "O nobre ofendido", body: "Um barão antigo exige o comando da guarda 'por direito de sangue'. A guarda, por acaso, prefere o capitão atual.", choices: [
    { label: "Dar um título vazio", desc: "−40 ouro, paz na corte", effects: { gold: -40, hope: 2 }, chronicle: "Comprou a paz da corte com um título e uma faixa bordada." },
    { label: "Humilhar o barão", desc: "Esperança do povo sobe, corte ferve", effects: { hope: 6, discontent: 5 }, chronicle: "Mandou o barão plantar cevada se queria servir ao reino." },
    { label: "Entregar a guarda", desc: "Soldados desmotivados", effects: { soldiers: -4, discontent: 3 }, chronicle: "Entregou a guarda ao barão; os soldados rangeram os dentes." },
  ]},
  { id: "ruina", title: "Ruínas no deserto", body: "Pastores acharam uma cidade morta a três dias daqui: torres de pedra, cisternas seladas e sabe-se lá o quê dentro.", choices: [
    { label: "Mandar escavadores", desc: "−40 ouro, achados incertos", effects: { gold: -40, stone: 60, iron: 15, hope: 3 }, chronicle: "Escavou a cidade morta e voltou com pedra, ferro e histórias." },
    { label: "Selar e esquecer", desc: "Segurança primeiro", effects: { hope: -2 }, chronicle: "Selou as ruínas e proibiu o caminho do deserto." },
  ]},
  { id: "crianca", title: "A criança que sonha com chuva", body: "Uma menina dos bairros baixos desenha chuva em toda parede. O povo começou a deixar flores nos desenhos.", choices: [
    { label: "Adotar como símbolo", desc: "Esperança sobe", effects: { hope: 8 }, chronicle: "Fez da menina da chuva o símbolo da esperança do reino." },
    { label: "Mandar apagar os desenhos", desc: "Ordem fria, esperança cai", effects: { hope: -7, discontent: 4 }, chronicle: "Mandou apagar os desenhos de chuva; o povo desenhou de novo à noite." },
  ]},
  { id: "incendio", title: "Incêndio no celeiro", body: "Fagulha de forja, vento do deserto: um celeiro pega fogo na madrugada. Baldes ou demolição para salvar o resto?", choices: [
    { label: "Corrente de baldes", desc: "−70 comida, −8% água, esperança sobe", effects: { food: -70, water: -8, hope: 5 }, chronicle: "Salvou metade do celeiro com baldes e coragem." },
    { label: "Demolir e isolar", desc: "−110 comida, −40 madeira", effects: { food: -110, wood: -40 }, chronicle: "Derrubou casas para o fogo não comer a cidade." },
  ]},
  { id: "colheita-boa", title: "Sinais de colheita farta", body: "As espigas dobram de pesadas e os velhos juram: ano assim não se via desde antes do Sol adoecer.", seasons: [2], choices: [
    { label: "Guardar tudo", desc: "+90 comida", effects: { food: 90 }, chronicle: "Encheu cada celeiro até a boca na colheita farta." },
    { label: "Vender o excedente", desc: "+130 ouro", effects: { gold: 130, food: 20 }, chronicle: "Vendeu o excedente caro para reinos famintos." },
    { label: "Festa e celeiro", desc: "+8 esperança, +40 comida", effects: { hope: 8, food: 40 }, chronicle: "Celebrou a colheita e ainda guardou para o inverno." },
  ]},
  { id: "gafanhotos", title: "Nuvem de gafanhotos", body: "O céu escurece ao meio-dia: gafanhotos famintos descem sobre os campos verdes.", seasons: [0, 1], choices: [
    { label: "Fumaça e tambores", desc: "−50 comida, campos salvos em parte", effects: { food: -50, hope: 2 }, chronicle: "Espantou os gafanhotos com fumaça, tambores e gritos." },
    { label: "Colher correndo", desc: "−30 comida, −20 sementes", effects: { food: -30, seeds: -20 }, chronicle: "Colheu verde e correndo antes da nuvem pousar." },
    { label: "Rezar e esperar", desc: "−110 comida", effects: { food: -110, hope: -4 }, chronicle: "Rezou enquanto os gafanhotos comiam o futuro." },
  ]},
  { id: "ferreiro", title: "O ferreiro genial", body: "Uma ferreira dos Khar chegou com desenhos de arados e fechaduras que ninguém entende — e funcionam.", choices: [
    { label: "Contratar a ferreira", desc: "−70 ouro, +20 ferro, produção anima", effects: { gold: -70, iron: 20, hope: 3 }, chronicle: "Contratou a ferreira genial; as oficinas nunca mais foram as mesmas." },
    { label: "Comprar só os desenhos", desc: "−35 ouro", effects: { gold: -35, iron: 8 }, chronicle: "Comprou os desenhos e deixou a ferreira seguir viagem." },
  ]},
  { id: "rio", title: "O rio mudou de curso", body: "O rio abandonou uma curva e agora corre longe dos campos do leste. Cavar um desvio custa braços e pedra.", choices: [
    { label: "Cavar o desvio", desc: "−50 pedra, +10% água", effects: { stone: -50, water: 10, hope: 3 }, chronicle: "Trouxe o rio de volta com enxadas e teimosia." },
    { label: "Aceitar o novo rio", desc: "Campos sofrem, esperança cai", effects: { hope: -4, food: -40 }, chronicle: "Aceitou o rio novo e os campos velhos que se virassem." },
  ]},
  { id: "poeta", title: "O poeta da corte", body: "Um poeta famoso quer escrever a saga do seu reinado. Ele cobra caro e exagera bonito.", choices: [
    { label: "Encomendar a saga", desc: "−60 ouro, +9 esperança", effects: { gold: -60, hope: 9 }, chronicle: "Encomendou a própria saga; o poeta exagerou com talento." },
    { label: "Poeta do povo", desc: "Ele canta o que vê: esperança oscila", effects: { hope: 4, discontent: -3 }, chronicle: "Deixou o poeta livre; ele cantou o reino como ele é." },
  ]},
  { id: "desertores", title: "Soldados desertando", body: "Recrutas fogem à noite para as aldeias. O capitão pede castigos; os soldados pedem comida e soldo em dia.", choices: [
    { label: "Pagar soldos atrasados", desc: "−80 ouro, soldados ficam", effects: { gold: -80, hope: 3 }, chronicle: "Pagou os soldos atrasados e os desertores voltaram envergonhados." },
    { label: "Castigo exemplar", desc: "−6 soldados, medo nas fileiras", effects: { soldiers: -6, discontent: 5, hope: -3 }, chronicle: "Puniu desertores em público; o quartel ficou em silêncio." },
  ]},
  { id: "caravana", title: "Caravana perdida", body: "Uma caravana de Salmira se perdeu no deserto e pede escolta até o porto. Pagam bem — se chegarem.", choices: [
    { label: "Escoltar com soldados", desc: "+110 ouro, −2 soldados", effects: { gold: 110, soldiers: -2, relation: 8 }, chronicle: "Escoltou a caravana pelo deserto e cobrou como rei." },
    { label: "Vender água e mapas", desc: "+45 ouro, −4% água", effects: { gold: 45, water: -4 }, chronicle: "Vendeu água e mapas à caravana e desejou boa sorte." },
  ]},
  { id: "eclipse", title: "O sol piscou", body: "Por um minuto, o sol moribundo escureceu em pleno meio-dia. O povo caiu de joelhos; os sacerdotes, de alegria.", minYear: 2, choices: [
    { label: "Proclamar um sinal", desc: "+10 esperança", effects: { hope: 10 }, chronicle: "Proclamou o eclipse como sinal de que o sol ainda escuta." },
    { label: "Explicar a astronomia", desc: "Escribas aprovam, povo nem tanto", effects: { hope: -3, discontent: -2 }, chronicle: "Explicou o eclipse com desenhos; metade do povo preferiu o milagre." },
  ]},
  { id: "herdeiro", title: "O herdeiro pergunta", body: "O herdeiro, já crescido, pergunta por que o povo passa sede se o palácio tem vinho. A corte prende a respiração.", minYear: 3, choices: [
    { label: "Responder com a verdade", desc: "Esperança sobe, corte incomodada", effects: { hope: 6, discontent: 2 }, chronicle: "Respondeu ao herdeiro com a verdade nua diante da corte." },
    { label: "Mandar servir água a todos", desc: "−30 ouro, +8 esperança", effects: { gold: -30, hope: 8, water: -2 }, chronicle: "Mandou abrir as adegas e os barris: naquele dia, todos beberam." },
    { label: "Silenciar a pergunta", desc: "Esperança cai", effects: { hope: -6, discontent: 4 }, chronicle: "Silenciou o herdeiro; a pergunta ecoou mesmo assim." },
  ]},
  { id: "greve", title: "Greve dos aguadeiros", body: "Quem carrega água da Cisterna cruzou os braços: jornada longa, baldes furados e nenhum descanso.", choices: [
    { label: "Negociar melhorias", desc: "−55 ouro, descontentamento cai", effects: { gold: -55, discontent: -8, hope: 4 }, chronicle: "Negociou com os aguadeiros e trocou os baldes furados." },
    { label: "Substituir por soldados", desc: "Descontentamento sobe", effects: { discontent: 8, hope: -4 }, chronicle: "Pôs soldados a carregar água; a cidade entendeu o recado." },
  ]},
  { id: "tesouro", title: "Tesouro na fundação", body: "Operários acharam um baú de moedas antigas sob uma casa velha. O dono da casa, a coroa e o templo reivindicam.", choices: [
    { label: "Ficar com o tesouro", desc: "+150 ouro, descontentamento sobe", effects: { gold: 150, discontent: 5 }, chronicle: "Ficou com o tesouro antigo em nome da coroa." },
    { label: "Dividir com o povo", desc: "+50 ouro, +9 esperança", effects: { gold: 50, hope: 9, discontent: -4 }, chronicle: "Dividiu o tesouro na praça, moeda por moeda." },
    { label: "Doar ao templo", desc: "+7 esperança, relação com Orun melhora", effects: { hope: 7, relation: 6 }, chronicle: "Doou o tesouro ao templo; os sinos tocaram o dia todo." },
  ]},
  { id: "lobo", title: "Lobos na pastagem", body: "Lobos famintos descem da montanha e atacam rebanhos e viajantes na estrada do norte.", seasons: [3, 0], choices: [
    { label: "Caçada real", desc: "−3 soldados, +40 comida, esperança sobe", effects: { soldiers: -3, food: 40, hope: 5 }, chronicle: "Caçou os lobos da montanha com a guarda inteira." },
    { label: "Pagar caçadores Khar", desc: "−50 ouro, relação melhora", effects: { gold: -50, relation: 8 }, chronicle: "Pagou caçadores Khar; eles voltaram com peles e respeito." },
    { label: "Ignorar", desc: "−60 comida", effects: { food: -60, hope: -3 }, chronicle: "Ignorou os lobos; os rebanhos pagaram." },
  ]},
  { id: "vinho", title: "Safra de vinho lendária", body: "O vinho deste ano é tão bom que mercadores de três reinos disputam os barris antes da fermentação acabar.", seasons: [2], choices: [
    { label: "Leiloar os barris", desc: "+170 ouro", effects: { gold: 170 }, chronicle: "Leiloou o vinho lendário para três reinos ao mesmo tempo." },
    { label: "Guardar para a corte", desc: "+6 esperança, −20 ouro em festas", effects: { hope: 6, gold: -20 }, chronicle: "Guardou o vinho lendário para brindar o próprio reino." },
  ]},
  { id: "seca-longa", title: "Avisos de seca longa", body: "Astrônomos e velhos pastores concordam: vem uma seca das grandes. Quem guardar água e grão agora, vive depois.", minYear: 2, choices: [
    { label: "Estoque de emergência", desc: "−90 ouro, +70 comida, +8% água", effects: { gold: -90, food: 70, water: 8 }, chronicle: "Estocou grão e água antes da seca anunciada." },
    { label: "Confiar na sorte", desc: "Nada muda — por enquanto", effects: { hope: -2 }, chronicle: "Ouviu os avisos de seca e confiou na sorte." },
  ]},
  { id: "revolta", title: "Panelas vazias na praça", body: "Mulheres batem panelas vazias diante do palácio. Não é revolta ainda. É um aviso com ritmo.", choices: [
    { label: "Abrir os celeiros", desc: "−90 comida, +10 esperança", effects: { food: -90, hope: 10, discontent: -8 }, chronicle: "Abriu os celeiros ao som das panelas vazias." },
    { label: "Prometer e dispersar", desc: "Descontentamento sobe devagar", effects: { discontent: 6, hope: -4 }, chronicle: "Prometeu pão para amanhã; as panelas voltaram no dia seguinte." },
    { label: "Guardas na praça", desc: "Silêncio forçado", effects: { discontent: 10, hope: -8 }, chronicle: "Calou as panelas com guardas; o silêncio foi pior." },
  ]},
  { id: "estrangeiro", title: "O engenheiro estrangeiro", body: "Um engenheiro de terras distantes oferece desenhos de rodas d'água e moinhos de vento. Pede casa, oficina e respeito.", choices: [
    { label: "Acolher o engenheiro", desc: "−60 ouro, +30 madeira, esperança sobe", effects: { gold: -60, wood: 30, hope: 4 }, chronicle: "Acolheu o engenheiro estrangeiro; as rodas d'água giraram no verão." },
    { label: "Recusar o forasteiro", desc: "A corte aprova, o futuro não", effects: { discontent: -2, hope: -2 }, chronicle: "Recusou o engenheiro; ele foi construir moinhos para Vesskar." },
  ]},
  { id: "geada", title: "Geada tardia", body: "Uma noite de geada fora de hora queima brotos e flores. O inverno mordeu a primavera.", seasons: [0], choices: [
    { label: "Fogueiras nos campos", desc: "−50 madeira, colheita salva em parte", effects: { wood: -50, hope: 3 }, chronicle: "Acendeu fogueiras nos campos contra a geada tardia." },
    { label: "Aceitar a perda", desc: "−70 comida futura", effects: { food: -70, hope: -3 }, chronicle: "Aceitou a geada; os brotos pretos contaram a história." },
  ]},
  { id: "porto-oferta", title: "Oferta pelo porto", body: "Vesskar oferece ouro pelo direito de usar seu porto por um ano. Ouro agora, bandeiras deles na sua costa depois.", minYear: 2, choices: [
    { label: "Aceitar o ouro", desc: "+200 ouro, relação sobe, povo desconfia", effects: { gold: 200, relation: 10, discontent: 6 }, chronicle: "Alugou o porto a Vesskar por um ano de ouro e olhares tortos." },
    { label: "Recusar", desc: "Soberania intacta, relação esfria", effects: { relation: -12, hope: 5 }, chronicle: "Recusou o ouro de Vesskar: o porto é do reino." },
  ]},
  { id: "criancas-rio", title: "Crianças no rio raso", body: "Com o rio baixo, crianças brincam onde antes havia correnteza. Alguém sugere transformar o leito em hortas.", seasons: [1], choices: [
    { label: "Hortas no leito do rio", desc: "+55 comida, −3% água", effects: { food: 55, water: -3, hope: 3 }, chronicle: "Plantou hortas no leito seco do rio, entre risadas de criança." },
    { label: "Deixar o rio em paz", desc: "Esperança sobe um pouco", effects: { hope: 3 }, chronicle: "Deixou o rio raso para as crianças; nem tudo precisa render." },
  ]},
  { id: "sino", title: "O sino rachado", body: "O sino grande do templo rachou ao anunciar o meio-dia. Recastá-lo custa bronze, ouro e orgulho.", choices: [
    { label: "Recastar o sino", desc: "−85 ouro, +8 esperança", effects: { gold: -85, hope: 8 }, chronicle: "Recastou o sino grande; seu som novo acordou a cidade inteira." },
    { label: "Sino de madeira", desc: "−20 madeira, esperança oscila", effects: { wood: -20, hope: -2 }, chronicle: "Pendurou um sino de madeira; o som era oco, como o cofre." },
  ]},
  { id: "cavaleiro", title: "Um cavaleiro sem brasão", body: "Um cavaleiro errante pede pouso e oferece treinar seus soldados em troca de teto e honra.", choices: [
    { label: "Aceitar o cavaleiro", desc: "+6 soldados treinados", effects: { soldiers: 6, hope: 3 }, chronicle: "Acolheu o cavaleiro sem brasão; a guarda ganhou postura e histórias." },
    { label: "Desconfiar e recusar", desc: "Segurança primeiro", effects: { hope: -2 }, chronicle: "Recusou o cavaleiro; ele seguiu estrada sob o sol moribundo." },
  ]},
  { id: "mercado-negro", title: "Mercado negro de água", body: "Guardas descobriram venda clandestina de água da Cisterna nos bairros ricos. Os vendedores têm protetores na corte.", choices: [
    { label: "Punir todos", desc: "+60 ouro, descontentamento cai", effects: { gold: 60, discontent: -6, hope: 6 }, chronicle: "Desmantelou o mercado negro de água, doesse a quem doesse." },
    { label: "Taxar e legalizar", desc: "+110 ouro, esperança cai", effects: { gold: 110, hope: -7, discontent: 5 }, chronicle: "Legalizaram a venda de água; quem tinha ouro, bebeu." },
  ]},
  { id: "sonho", title: "O sonho do rei", body: "Você sonha com o reino verde outra vez: rios cheios, crianças nadando, o sol jovem. Acorda com a boca seca e uma ideia fixa.", choices: [
    { label: "Contar o sonho ao povo", desc: "+7 esperança", effects: { hope: 7 }, chronicle: "Contou o sonho do reino verde na praça; o povo sonhou junto." },
    { label: "Guardar o sonho", desc: "Decisão silenciosa", effects: { hope: 2 }, chronicle: "Guardou o sonho do reino verde como uma semente no bolso." },
  ]},
  { id: "lobos-curral", title: "Lobos no curral", body: "Uivos na madrugada e pegadas enormes ao redor dos cercados. Os vaqueiros pedem cães, cercas altas ou uma caçada.", choices: [
    { label: "Caçada com vaqueiros", desc: "−2 soldados, +35 comida, rebanho salvo", effects: { soldiers: -2, food: 35, hope: 4 }, chronicle: "Caçou os lobos do curral e voltou com peles e histórias." },
    { label: "Cercas e cães de guarda", desc: "−45 madeira, rebanho protegido", effects: { wood: -45, hope: 2 }, chronicle: "Levantou cercas altas e soltou cães de guarda nos cercados." },
    { label: "Deixar os lobos comerem", desc: "Perdas no rebanho e no moral", effects: { food: -50, hope: -5 }, chronicle: "Os lobos jantaram no curral por três noites seguidas." },
  ]},
  { id: "doenca-gado", title: "Doença nos rebanhos", body: "Vacas tossindo, ovelhas deitadas sem levantar. Os vaqueiros temem a febre dos cercados.", choices: [
    { label: "Isolar e tratar com ervas", desc: "−55 ouro, rebanho se recupera", effects: { gold: -55, hope: 2 }, chronicle: "Isolou os animais doentes e salvou o rebanho com ervas e paciência." },
    { label: "Abater os doentes", desc: "+70 comida, tristeza nos cercados", effects: { food: 70, hope: -4 }, chronicle: "Abateu os animais doentes antes que a febre se espalhasse." },
    { label: "Ignorar e rezar", desc: "A febre decide sozinha", effects: { food: -60, hope: -6, discontent: 4 }, chronicle: "A febre dos cercados cobrou seu preço em silêncio." },
  ]},
  { id: "cavalos-selvagens", title: "Cavalos selvagens na planície", body: "Uma manada de cavalos selvagens galopa pela Planície Dourada. Os vaqueiros juram que dá para domar os melhores.", choices: [
    { label: "Mandar domadores", desc: "−40 ouro, cavalos novos no estábulo", effects: { gold: -40, hope: 5 }, chronicle: "Domou cavalos selvagens da planície; o reino ganhou asas de quatro patas." },
    { label: "Deixar a manada livre", desc: "Esperança sobe com a beleza", effects: { hope: 4 }, chronicle: "Deixou a manada selvagem correr livre sob o sol moribundo." },
  ]},
  { id: "feira-gado", title: "Feira de gado e grão", body: "Criadores de três reinos querem montar a grande feira na sua praça: bois, queijos, cavalos e fofoca.", choices: [
    { label: "Abrir a praça para a feira", desc: "+120 ouro, +6 esperança, −30 comida", effects: { gold: 120, hope: 6, food: -30 }, chronicle: "A grande feira de gado encheu a praça de mugidos e moedas." },
    { label: "Taxar pesado os criadores", desc: "+170 ouro, descontentamento sobe", effects: { gold: 170, discontent: 6, relation: -5 }, chronicle: "Taxou a feira até os bois reclamarem." },
    { label: "Recusar a feira", desc: "Praça limpa, cofre vazio", effects: { hope: -3 }, chronicle: "Recusou a feira; os criadores foram gastar em Salmira." },
  ]},
  { id: "piratas-aviso", title: "Velas negras no horizonte", body: "Pescadores avistaram velas negras ao sul. A Capitã Maré Negra está sondando o seu porto.", minYear: 2, choices: [
    { label: "Reforçar o porto", desc: "−60 ouro, soldados de prontidão", effects: { gold: -60, hope: 3 }, chronicle: "Reforçou o porto contra as velas negras; os piratas viraram a proa." },
    { label: "Pagar o 'imposto do mar'", desc: "−110 ouro, piratas somem por um tempo", effects: { gold: -110, relation: 6 }, chronicle: "Pagou o imposto do mar à Capitã Maré Negra, rangendo os dentes." },
    { label: "Ignorar os pescadores", desc: "Pode sair caro", effects: { hope: -3 }, chronicle: "Ignorou o aviso das velas negras. O mar guarda rancor." },
  ]},
  { id: "aldeia-pede", title: "Uma aldeia pede proteção", body: "Famílias de uma aldeia sem senhor pedem para entrar no reino: trazem braços, sementes e um sino de bronze.", choices: [
    { label: "Aceitar a aldeia", desc: "+22 habitantes, +30 sementes, esperança sobe", effects: { pop: 22, seeds: 30, hope: 6, food: -30 }, chronicle: "Uma aldeia inteira jurou lealdade e trouxe seu sino para a praça." },
    { label: "Aceitar só os jovens", desc: "+10 habitantes", effects: { pop: 10, hope: -2 }, chronicle: "Aceitou os jovens da aldeia e deixou os velhos para trás." },
    { label: "Recusar", desc: "O reino não cresce hoje", effects: { hope: -4, relation: -3 }, chronicle: "Recusou a aldeia que pedia proteção; ela achou outro senhor." },
  ]},
  { id: "cafe-preco", title: "O café virou febre", body: "Cortes vizinhas descobriram o café das colinas e pagam qualquer preço. Plantar mais ou vender o estoque?", choices: [
    { label: "Vender o estoque caro", desc: "+150 ouro", effects: { gold: 150 }, chronicle: "Vendeu café a preço de joia para cortes viciadas." },
    { label: "Guardar para negociar", desc: "Relação melhora, ouro depois", effects: { relation: 10, gold: 50 }, chronicle: "Usou o café como moeda diplomática e fez amigos poderosos." },
  ]},
  { id: "rio-peixes", title: "O rio ferve de peixes", body: "Uma piracema rara enche o Rio Sereno de peixes prateados. Quem tem rede, enche o barco.", seasons: [0, 2], choices: [
    { label: "Pesca geral do reino", desc: "+95 comida", effects: { food: 95, hope: 4 }, chronicle: "A piracema encheu redes, barris e mesas do reino inteiro." },
    { label: "Vender peixe defumado", desc: "+80 ouro, +30 comida", effects: { gold: 80, food: 30 }, chronicle: "Defumou a piracema e vendeu para reinos sem rio." },
  ]},
  { id: "culto-eclipse", title: "Pregadores do eclipse", body: "Pregadores de manto negro anunciam que o sol morre por culpa dos reis e pedem a Cisterna 'para purificação'.", minYear: 2, choices: [
    { label: "Expulsar os pregadores", desc: "Esperança oscila, ordem mantida", effects: { hope: -2, discontent: -3 }, chronicle: "Expulsou os pregadores do eclipse antes que a praça pegasse fogo." },
    { label: "Debate público no templo", desc: "Sacerdotes vencem o debate", effects: { hope: 6 }, chronicle: "Os sacerdotes do Sol desmontaram o culto em debate público." },
    { label: "Ouvir e tolerar", desc: "Descontentamento sobe devagar", effects: { discontent: 7, hope: -4 }, chronicle: "Tolerou os pregadores do eclipse; suas palavras criaram raiz." },
  ]},
  { id: "estrada-real", title: "A estrada real", body: "Engenheiros propõem calçar a estrada até o porto e as aldeias: carroças o ano todo, mesmo na lama.", choices: [
    { label: "Calçar a estrada", desc: "−70 pedra, −50 ouro, comércio anima", effects: { stone: -70, gold: -50, hope: 4 }, chronicle: "Calçou a estrada real; as carroças nunca mais atolam." },
    { label: "Só remendar os buracos", desc: "−25 pedra", effects: { stone: -25 }, chronicle: "Remendou a estrada real com pedra e boa vontade." },
  ]},
  { id: "queijo-premio", title: "O queijo premiado", body: "O queijo dos seus cercados venceu o concurso de Salmira. Mercadores fazem fila na queijaria.", choices: [
    { label: "Vender a produção toda", desc: "+110 ouro", effects: { gold: 110, hope: 3 }, chronicle: "O queijo do reino virou lenda gastronômica do continente." },
    { label: "Festa do queijo na praça", desc: "+9 esperança, −25 comida", effects: { hope: 9, food: -25 }, chronicle: "Celebrou o queijo premiado com a praça inteira de boca cheia." },
  ]},
  { id: "seca-poco-aldeia", title: "O poço da aldeia secou", body: "Uma aldeia das colinas pede ajuda: o poço secou e o gado está morrendo de sede na estrada.", seasons: [1], choices: [
    { label: "Mandar água e pedreiros", desc: "−45 ouro, −6% água, esperança sobe", effects: { gold: -45, water: -6, hope: 7 }, chronicle: "Salvou a aldeia das colinas com água, pedra e pressa." },
    { label: "Vender água caro", desc: "+70 ouro, esperança cai", effects: { gold: 70, hope: -7, discontent: 5 }, chronicle: "Vendeu água a preço de seca para quem morria de sede." },
  ]},
];

// ----------------------------------------------------------------- objetivos
export interface Objective { id: string; title: string; hint: string; reward: Effects }
export const OBJECTIVES: Objective[] = [
  { id: "demarcar", title: "Demarcar o primeiro campo", hint: "Abra o menu Construir, escolha Campo e arraste um retângulo em terra livre: você decide onde se planta.", reward: { seeds: 15 } },
  { id: "plantar", title: "Semear a primeira cultura", hint: "Toque no campo demarcado e escolha o que plantar. Agricultores semeiam fileira por fileira.", reward: { hope: 4 } },
  { id: "madeira", title: "Estoque de madeira", hint: "Designe lenhadores na aba Reino e junte 150 de madeira: casas e celeiro saem da floresta.", reward: { hope: 3 } },
  { id: "casa", title: "Construir as primeiras casas", hint: "No menu Construir, escolha Casa de família e toque no mapa onde levantar. Sem teto, ninguém fica.", reward: { hope: 5 } },
  { id: "tres-casas", title: "Um bairro de 3 casas", hint: "Três casas de família prontas: rua nascendo, teto para quem chega pela estrada.", reward: { hope: 4, wood: 25 } },
  { id: "celeiro", title: "Levantar um celeiro", hint: "Sem celeiro a colheita apodrece na chuva. Construa um perto dos campos.", reward: { seeds: 15 } },
  { id: "poco", title: "Cavar um poço", hint: "Poço enche a Cisterna todo dia e é a primeira defesa contra incêndio.", reward: { water: 10, hope: 3 } },
  { id: "estrada", title: "Abrir a primeira estrada", hint: "Ferramenta Estrada no menu Construir: arraste ligando a Casa Central aos campos. Carroças e comércio agradecem.", reward: { gold: 10 } },
  { id: "ponte", title: "Ponte sobre o rio", hint: "Desenhe a estrada cruzando um rio: o trecho sobre a água vira mini ponte de madeira (pede madeira e pedra extras).", reward: { gold: 25, hope: 5 } },
  { id: "cerca", title: "Cercar o rebanho", hint: "Ferramenta Cerca: desenhe um cercado para o gado não fugir e a defesa respirar.", reward: { wood: 20 } },
  { id: "estoque-inverno", title: "Estoque para o inverno", hint: "Antes do frio: comida para o povo todo e lenha no estoque. Inverno come do que foi guardado.", reward: { hope: 6, gold: 15 } },
  { id: "colher", title: "Primeira colheita", hint: "Cuide do campo até os camponeses colherem e encherem o estoque.", reward: { hope: 5, seeds: 20 } },
  { id: "aldeia-etapa", title: "Virar Aldeia", hint: "45 aldeões, 2 casas, celeiro, aprovação de 45% e 4 de cobre ou carvão no estoque: o acampamento vira aldeia e o mercado é liberado.", reward: { gold: 25, hope: 6 } },
  { id: "mercado", title: "Abrir o mercado", hint: "Com mercado, comerciantes vendem o excedente e o ouro começa a circular.", reward: { gold: 30 } },
  { id: "inverno", title: "Sobreviver ao primeiro inverno", hint: "Estoque comida, água e lenha antes do frio. No inverno come-se do que foi guardado.", reward: { hope: 8, gold: 25 } },
  { id: "vila", title: "Virar Vila", hint: "110 aldeões, mercado, 5 casas, aprovação de 50% e 150 ouro vendido em mercadorias/minérios: leis, templo, quartel e aldeias das regiões são liberados.", reward: { gold: 50, hope: 6 } },
  { id: "lei", title: "Assinar a primeira lei", hint: "Vila em diante: abra o Livro de Leis e escolha o rumo do povoado.", reward: { hope: 4 } },
  { id: "gado", title: "Rebanho de 60 cabeças", hint: "Compre animais na aba Terra e cuide dos cercados com vaqueiros.", reward: { gold: 35 } },
  { id: "aldeia", title: "Fundar uma aldeia nas regiões", hint: "Colonize floresta, lago, montanha ou oásis: cada região produz o que a capital não tem.", reward: { hope: 6, gold: 40 } },
  { id: "cidade", title: "Virar Cidade", hint: "220 aldeões, templo ou quartel, 9 casas, aprovação de 55% e 6 barras fundidas na forja: biblioteca, porto, muralha e ciência são liberados.", reward: { gold: 80, hope: 7 } },
  { id: "pesquisa", title: "Começar uma pesquisa", hint: "Biblioteca + escribas viram tecnologia na aba Ciência.", reward: { gold: 35 } },
  { id: "ameaca", title: "Repelir uma ameaça", hint: "Bandidos, lobos ou piratas marcham no mapa: lute ou negocie.", reward: { hope: 7 } },
  { id: "culturas", title: "Seis culturas diferentes", hint: "Diversifique: arroz, café, algodão, girassol… cada solo tem seu tesouro.", reward: { gold: 50 } },
  { id: "capital", title: "Virar Capital", hint: "340 aldeões, muralha ou biblioteca, 12 casas, aprovação de 56% e 2 pesquisas (tesouro de prestígio conta como uma): aqueduto, estufas e farol são liberados.", reward: { gold: 120, hope: 8 } },
  { id: "rota", title: "Abrir uma rota além-mar", hint: "Cidade com porto: na aba Mundo, abra rota com um dos cinco continentes.", reward: { gold: 50 } },
  { id: "mercadorias", title: "Mercador do reino", hint: "Venda 300 de ouro em mercadorias do armazém, em casa ou além-mar.", reward: { gold: 60, hope: 4 } },
  { id: "reino", title: "Virar Reino", hint: "540 aldeões, 2 aldeias fundadas, 18 casas, aprovação de 60% e uma caverna descoberta (ou uma esmeralda/diamante guardado): o povoado virou reino de verdade.", reward: { gold: 300, hope: 10 } },
  { id: "especialista", title: "Contratar um especialista", hint: "NPCs dos continentes podem trabalhar para a coroa: capitães, mestres e curandeiras.", reward: { gold: 45 } },
  { id: "caravana", title: "Primeira caravana", hint: "Com mercado e estrada longa, caravanas de carroças cruzam o reino. Escolte para não serem assaltadas.", reward: { gold: 35 } },
  { id: "festival", title: "Celebrar a estação", hint: "A cada estação o povo pede festa: feira na primavera, colheita no outono, fogueira no inverno. Celebre na praça.", reward: { hope: 8 } },
  { id: "fronteira", title: "Marcar a fronteira", hint: "Reivindique uma região das terras livres (toque nela no mapa) antes que um vizinho a tome.", reward: { gold: 45, hope: 5 } },
  { id: "desastre", title: "Vencer um desastre", hint: "Incêndio, doença ou enchente: responda rápido com poço, hospital e sacos de areia.", reward: { hope: 9, gold: 30 } },
  { id: "coleta", title: "Coletar da natureza", hint: "Pontinhos brilhantes no mapa são coleta da estação: cogumelos, frutas, ervas e conchas. Toque para pegar.", reward: { hope: 3, food: 20 } },
  { id: "pesca", title: "Pescar no rio", hint: "Argolas na água marcam pontos de pesca. Toque, espere a mordida e fisgue na zona verde.", reward: { gold: 15, food: 15 } },
  { id: "pedido", title: "Cumprir um pedido do povo", hint: "Moradores deixam pedidos na central do sino. Entregue o que pedem e ganhe ouro e corações.", reward: { hope: 5, gold: 20 } },
  { id: "amizade", title: "Três corações do povo", hint: "Pedidos cumpridos, festas e coleta compartilhada enchem os corações de amizade na aba Reino.", reward: { hope: 8, gold: 35 } },
  { id: "colheita-ouro", title: "Colheita de ouro ★★", hint: "Solo forte, campo irrigado, espantalho e colmeias por perto: a colheita pode sair com qualidade de ouro.", reward: { gold: 55, hope: 6 } },
  { id: "cartografo", title: "Cartógrafo da coroa", hint: "O mapa grande (toque no minimapa) só revela onde você já esteve: construa estradas para longe, mande caravanas e expedições, e descubra 6 lugares novos.", reward: { gold: 45, hope: 5 } },
  { id: "ilha", title: "A última região: Ilha Longínqua", hint: "Longe da terra firme, no meio do mar, fica o último reino. Para desembarcar: virar Capital, ter porto, dominar Navegação de cabotagem e fundar todas as outras aldeias das regiões.", reward: { gold: 500, hope: 12 } },
  { id: "chuva-guardada", title: "Guardar a chuva", hint: "Construa barris de chuva ou uma cisterna de captação: eles enchem quando chove e seguram o povo na época seca.", reward: { water: 12, hope: 4 } },
  { id: "replantio", title: "Mata que se repõe", hint: "No manejo Sustentável, cada árvore derrubada vira uma muda plantada ao lado. Plante 12 mudas com os lenhadores.", reward: { wood: 30, hope: 5 } },
  { id: "patio", title: "Pátio de abastecimento", hint: "Longe da Casa Central, obra e extração pedem estrada conectada — ou um pátio de armazenamento com raio próprio. Construa um.", reward: { gold: 20, wood: 20 } },
  { id: "lenha-inverno", title: "Lenha empilhada", hint: "Galhos caídos viram lenha: junte 60 de lenha antes do inverno para nenhuma casa passar frio.", reward: { hope: 5, gold: 15 } },
  { id: "forja", title: "Acender a forja", hint: "Na Aldeia, construa a Forja do ferreiro e designe ferreiros: minério vira barra, barra vira ferramenta.", reward: { hope: 5, gold: 25 } },
  { id: "ferramentas", title: "Povo equipado", hint: "Produza 8 ferramentas na forja: machado corta mais rápido, picareta quebra rocha, foice colhe e martelo levanta obra.", reward: { hope: 6, gold: 40 } },
  { id: "reserva", title: "Reserva sob medida", hint: "No estoque, ajuste a meta de reserva de madeira: lenhadores só cortam até cobrir a meta — floresta em pé quando não precisa.", reward: { hope: 5 } },
  { id: "primeiro-cobre", title: "Primeiro cobre", hint: "Veios de cobre (laranja com verde oxidado) nascem nas colinas e perto de casa: designe mineiros e junte o primeiro minério de cobre.", reward: { hope: 4, gold: 15 } },
  { id: "primeira-barra", title: "Primeira barra", hint: "Na forja, funda 2 minérios com carvão e produza a primeira barra de metal do reino.", reward: { hope: 5, gold: 25 } },
  { id: "bronze", title: "Bronze da coroa", hint: "Cobre + estanho na forja viram barra de bronze: o metal dos sinos e das ferramentas que não enferrujam.", reward: { hope: 5, gold: 40 } },
  { id: "galpao-fazenda", title: "Galpão da fazenda", hint: "Na Aldeia, levante o Galpão da fazenda entre os campos: plantio e colheita mais rápidos, sementes guardadas e vagas de agricultor.", reward: { hope: 5, seeds: 25 } },
  { id: "descobrir-caverna", title: "Descobrir uma caverna", hint: "Entradas de caverna se escondem em montanha e colina rochosa, longe de casa. Estradas, obras e exploração revelam a boca da gruta — dentro pode haver diamante.", reward: { hope: 8, gold: 60 } },
  { id: "esmeralda", title: "Esmeralda das alturas", hint: "Esmeralda só nasce em montanha e picos gelados (Vila em diante). Ache o veio verde e traga a primeira pedra para o estoque.", reward: { hope: 9, gold: 90 } },
  { id: "diamante", title: "Diamante da caverna", hint: "Diamante nunca aparece na superfície: descubra uma caverna, vire Cidade e extraia a pedra mais rara do reino.", reward: { hope: 12, gold: 250 } },
];
