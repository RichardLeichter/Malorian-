// Geopolítica pura do Maloria: território por chunks, reinos vizinhos,
// moedas com lastro/câmbio, rotas comerciais com pedágio em postos de
// fronteira e cidades-filhas com prefeito e imposto.
//
// Módulo standalone e testável: não importa engine/render/worldgen (sem
// ciclo). Tipos próprios mínimos; a chave de chunk segue a convenção do
// jogo ("cx,cy", igual a chunkKey de chunk-world.ts), mas é parseada aqui.
//
// Convenções:
// - As funções MUTAM o GeoState recebido (estilo tick de simulação) e
//   retornam o resultado da operação (boolean/chave/objeto/resumo).
// - Aleatoriedade sempre via rng injetado () => [0,1): determinístico
//   para uma dada sequência de rng.
// - relation: -100 (hostil) .. 100 (aliado). expansion: 0..1, propensão
//   do reino a expandir — quem chama decide a frequência (ex.: a cada
//   estação, se rng() < expansion, chama expandKingdom).

import { wasmFrontierTension, wasmNumericBatch } from "./wasm-core";
export type Rng = () => number;

export interface ChunkClaim {
  owner: string;
  biome?: string;
  /** Dia da simulação em que o chunk foi reivindicado. */
  day: number;
}

export interface KingdomGeo {
  id: string;
  name: string;
  color: string;
  capitalChunk: string;
  /** -100..100 em relação ao jogador/parceiros. */
  relation: number;
  /** Tesouro na moeda do próprio reino (currencyId). */
  treasury: number;
  currencyId: string;
  tradeOpen: boolean;
  /** 0..1: propensão a expandir (frequência decidida por quem chama). */
  expansion: number;
}

export interface Currency {
  id: string;
  name: string;
  symbol: string;
  /** Moedas em circulação. */
  supply: number;
  /** Ouro de lastro guardado. Valor da moeda = backing/supply (ouro/moeda). */
  backing: number;
}

export interface DaughterCity {
  id: string;
  name: string;
  chunk: string;
  /** Reino-mãe que recebe o imposto. */
  parentId: string;
  mayor: string;
  /** 0..0.5: fração da renda da cidade enviada ao reino-mãe. */
  taxRate: number;
  population: number;
  /** Cofre local (o que sobra depois do imposto). */
  treasury: number;
  foundedDay: number;
}

export interface BorderPost {
  id: string;
  chunk: string;
  owner: string;
  /** 0..0.25: fração do volume da rota cobrada de pedágio. */
  toll: number;
  level: number;
}

export interface TradeRoute {
  id: string;
  from: string;
  to: string;
  /** Volume base por tick, denominado na moeda de `from`. */
  volume: number;
  active: boolean;
  openedDay: number;
}

export interface GeoState {
  claims: Record<string, ChunkClaim>;
  kingdoms: Record<string, KingdomGeo>;
  daughterCities: DaughterCity[];
  borderPosts: BorderPost[];
  tradeRoutes: TradeRoute[];
  currencies: Record<string, Currency>;
}

/** Moedas cunhadas por unidade de ouro depositada como lastro. */
export const COINS_PER_GOLD = 10;
/** Limites do câmbio (unidades de `to` por 1 de `from`). */
export const EXCHANGE_MIN = 0.01;
export const EXCHANGE_MAX = 100;
/** Abaixo disto o reino é hostil demais para abrir rota comercial. */
export const TRADE_MIN_RELATION = -50;
/** Renda por habitante de cidade-filha por tick de imposto. */
export const CITY_INCOME_PER_CAPITA = 1;

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

// ---------- chaves de chunk ----------

export function parseChunkKey(key: string): { cx: number; cy: number } | null {
  const m = /^(-?\d+),(-?\d+)$/.exec(key);
  if (!m) return null;
  return { cx: Number(m[1]), cy: Number(m[2]) };
}

const keyOf = (cx: number, cy: number) => `${cx},${cy}`;

/** Vizinhos ortogonais (N/S/L/O) de um chunk; [] se a chave é inválida. */
export function chunkNeighbors(key: string): string[] {
  const p = parseChunkKey(key);
  if (!p) return [];
  return [
    keyOf(p.cx + 1, p.cy),
    keyOf(p.cx - 1, p.cy),
    keyOf(p.cx, p.cy + 1),
    keyOf(p.cx, p.cy - 1),
  ];
}

/** Ordenação determinística de chaves: por cx, depois cy (numérico). */
function sortKeys(keys: string[]): string[] {
  return keys.sort((a, b) => {
    const pa = parseChunkKey(a);
    const pb = parseChunkKey(b);
    if (!pa || !pb) return a < b ? -1 : a > b ? 1 : 0;
    return pa.cx - pb.cx || pa.cy - pb.cy;
  });
}

// ---------- estado / cadastro ----------

export function emptyGeo(): GeoState {
  return {
    claims: {},
    kingdoms: {},
    daughterCities: [],
    borderPosts: [],
    tradeRoutes: [],
    currencies: {},
  };
}

export function addCurrency(geo: GeoState, currency: Currency): Currency {
  const c: Currency = {
    ...currency,
    supply: Math.max(0, currency.supply),
    backing: Math.max(0, currency.backing),
  };
  geo.currencies[c.id] = c;
  return c;
}

/**
 * Cadastra um reino e reivindica a capital para ele (se estiver livre ou
 * já for dele; não rouba capital alheia). Valores são clampados.
 */
export function addKingdom(geo: GeoState, kingdom: KingdomGeo, day = 0): KingdomGeo {
  const k: KingdomGeo = {
    ...kingdom,
    relation: clamp(kingdom.relation, -100, 100),
    treasury: Math.max(0, kingdom.treasury),
    expansion: clamp(kingdom.expansion, 0, 1),
  };
  geo.kingdoms[k.id] = k;
  claimChunk(geo, k.capitalChunk, k.id, day);
  return k;
}

/**
 * Posto de fronteira: exige reino existente e chunk reivindicado pelo dono.
 * Retorna o posto ou null se inválido. toll é clampado a 0..0.25.
 */
export function addBorderPost(
  geo: GeoState,
  post: Omit<BorderPost, "id" | "toll" | "level"> &
    Partial<Pick<BorderPost, "id" | "toll" | "level">>,
): BorderPost | null {
  if (!geo.kingdoms[post.owner]) return null;
  if (geo.claims[post.chunk]?.owner !== post.owner) return null;
  const p: BorderPost = {
    id: post.id ?? `post:${post.chunk}`,
    chunk: post.chunk,
    owner: post.owner,
    toll: clamp(post.toll ?? 0.05, 0, 0.25),
    level: Math.max(1, Math.floor(post.level ?? 1)),
  };
  geo.borderPosts.push(p);
  return p;
}

// ---------- território ----------

/**
 * Reivindica um chunk. Chunk livre ou já do próprio dono: ok (idempotente,
 * atualiza bioma se informado). Chunk de outro dono só muda de mãos com
 * opts.war === true; sem guerra retorna false e não altera nada.
 */
export function claimChunk(
  geo: GeoState,
  key: string,
  owner: string,
  day: number,
  opts: { war?: boolean; biome?: string } = {},
): boolean {
  if (!owner || !parseChunkKey(key)) return false;
  const current = geo.claims[key];
  if (current && current.owner !== owner && !opts.war) return false;
  geo.claims[key] = {
    owner,
    day: current?.owner === owner ? current.day : day,
    ...(opts.biome ?? current?.biome
      ? { biome: opts.biome ?? current?.biome }
      : {}),
  };
  return true;
}

/** Chunks do dono, em ordem determinística (cx, cy). */
export function territoryOf(geo: GeoState, owner: string): string[] {
  return sortKeys(
    Object.keys(geo.claims).filter((k) => geo.claims[k]?.owner === owner),
  );
}

/**
 * Chunks de fronteira do dono: chunks dele adjacentes (ortogonal) a chunk
 * de outro dono ou sem dono. Chunk interior (4 vizinhos do próprio dono)
 * fica de fora.
 */
export function borderChunks(geo: GeoState, owner: string): string[] {
  return territoryOf(geo, owner).filter((key) =>
    chunkNeighbors(key).some((n) => geo.claims[n]?.owner !== owner),
  );
}

/**
 * Expande o reino em 1 chunk: escolhe, via rng injetado, um chunk livre
 * adjacente ao território (candidatos ordenados deterministicamente).
 * Reino sem território tenta semear a capital. Nunca rouba chunk alheio.
 * Retorna a chave reivindicada ou null se não há para onde expandir.
 * A frequência é de quem chama (ver `expansion`); aqui sempre reivindica
 * se houver candidato.
 */
export function expandKingdom(
  geo: GeoState,
  id: string,
  rng: Rng,
  day = 0,
): string | null {
  const kingdom = geo.kingdoms[id];
  if (!kingdom) return null;
  const territory = territoryOf(geo, id);
  if (territory.length === 0) {
    return claimChunk(geo, kingdom.capitalChunk, id, day)
      ? kingdom.capitalChunk
      : null;
  }
  const candidates = new Set<string>();
  for (const key of territory) {
    for (const n of chunkNeighbors(key)) {
      if (!geo.claims[n]) candidates.add(n);
    }
  }
  if (candidates.size === 0) return null;
  const sorted = sortKeys([...candidates]);
  const idx = Math.min(sorted.length - 1, Math.floor(clamp(rng(), 0, 0.999999) * sorted.length));
  const chosen = sorted[idx];
  if (!chosen) return null;
  // Herda o bioma de um vizinho próprio (primeiro em ordem determinística).
  const biome = sortKeys(chunkNeighbors(chosen))
    .map((n) => geo.claims[n])
    .find((c) => c?.owner === id && c.biome)?.biome;
  claimChunk(geo, chosen, id, day, biome ? { biome } : {});
  return chosen;
}

/**
 * Tensão de fronteira entre dois donos: número de adjacências ortogonais
 * (arestas compartilhadas) entre chunks de `a` e chunks de `b`. Simétrica;
 * 0 se os territórios não se tocam.
 */
export function frontierTension(geo: GeoState, a: string, b: string): number {
  if (a === b) return 0;
  const owners = new Map<string, number>([[a, 1], [b, 2]]);
  const packed: number[] = [];
  for (const [key, claim] of Object.entries(geo.claims)) {
    const owner = owners.get(claim.owner);
    const parsed = owner ? parseChunkKey(key) : null;
    if (owner && parsed) packed.push(parsed.cx, parsed.cy, owner);
  }
  const rust = wasmFrontierTension(packed, 1, 2);
  if (rust !== null) return rust;
  let tension = 0;
  for (const key of territoryOf(geo, a)) {
    for (const n of chunkNeighbors(key)) {
      if (geo.claims[n]?.owner === b) tension++;
    }
  }
  return tension;
}

// ---------- moeda ----------

/** Valor de 1 moeda em ouro: backing/supply, clampado. Sem circulação,
 *  vale o par nominal (1/COINS_PER_GOLD); sem lastro, cai ao piso. */
export function currencyValue(currency: Currency): number {
  const rust = wasmNumericBatch(5, [currency.supply, currency.backing, 0, 0], 3);
  if (rust) return rust[0]!;
  if (currency.supply <= 0) return 1 / COINS_PER_GOLD;
  return clamp(currency.backing / currency.supply, 0.0001, 100);
}

/**
 * Câmbio: quantas unidades de `to` vale 1 unidade de `from`, derivado do
 * lastro relativo (backing/supply de cada uma), clampado a
 * [EXCHANGE_MIN, EXCHANGE_MAX]. Mesma moeda ou moeda desconhecida: 1.
 */
export function exchangeRate(geo: GeoState, from: string, to: string): number {
  if (from === to) return 1;
  const a = geo.currencies[from];
  const b = geo.currencies[to];
  if (!a || !b) return 1;
  const rust = wasmNumericBatch(5, [a.supply, a.backing, b.supply, b.backing], 3);
  if (rust) return rust[1]!;
  return clamp(currencyValue(a) / currencyValue(b), EXCHANGE_MIN, EXCHANGE_MAX);
}

/**
 * Cunha moedas com lastro: deposita `goldIn` de ouro e emite
 * goldIn * COINS_PER_GOLD moedas. Moeda diluída (supply alto, lastro
 * baixo) valoriza em direção ao par; moeda forte é puxada ao par.
 * Retorna quantas moedas foram cunhadas (0 se entrada inválida).
 */
export function mintCoins(geo: GeoState, currencyId: string, goldIn: number): number {
  const currency = geo.currencies[currencyId];
  if (!currency || !(goldIn > 0)) return 0;
  const minted = Math.floor(goldIn * COINS_PER_GOLD);
  if (minted <= 0) return 0;
  currency.backing += goldIn;
  currency.supply += minted;
  return minted;
}

// ---------- comércio ----------

/**
 * Abre rota comercial entre dois reinos. Exige: reinos distintos e
 * existentes, ambos com tradeOpen e relation acima do limiar de
 * hostilidade. Se já existe rota ativa entre o par (qualquer direção),
 * retorna a existente. Retorna null se não pode abrir.
 */
export function openTradeRoute(
  geo: GeoState,
  from: string,
  to: string,
  opts: { volume?: number; day?: number } = {},
): TradeRoute | null {
  if (from === to) return null;
  const a = geo.kingdoms[from];
  const b = geo.kingdoms[to];
  if (!a || !b) return null;
  if (!a.tradeOpen || !b.tradeOpen) return null;
  if (a.relation <= TRADE_MIN_RELATION || b.relation <= TRADE_MIN_RELATION) {
    return null;
  }
  const existing = geo.tradeRoutes.find(
    (r) =>
      r.active &&
      ((r.from === from && r.to === to) || (r.from === to && r.to === from)),
  );
  if (existing) return existing;
  const route: TradeRoute = {
    id: `route:${from}->${to}`,
    from,
    to,
    volume: Math.max(1, opts.volume ?? 10),
    active: true,
    openedDay: opts.day ?? 0,
  };
  geo.tradeRoutes.push(route);
  return route;
}

export interface TradeTickResult {
  /** Rotas que efetivamente comerciaram neste tick. */
  routesTraded: number;
  /** Lucro creditado por reino (na moeda de cada um). */
  profitByKingdom: Record<string, number>;
  /** Pedágio creditado por reino dono de posto (na moeda dele). */
  tollByKingdom: Record<string, number>;
  /** Volume bruto total movimentado (moeda de origem de cada rota). */
  totalVolume: number;
}

/**
 * Um tick de comércio: cada rota ativa com os dois lados de comércio aberto
 * movimenta volume * (0.8..1.2 via rng). Postos de fronteira dos dois
 * reinos da rota cobram pedágio sobre o bruto (soma clampada a 30%),
 * creditado ao dono do posto convertido para a moeda dele. O líquido é
 * dividido meio a meio: `from` recebe na própria moeda, `to` convertido
 * pelo câmbio. Comerciar melhora a relation dos dois (+1, teto 100).
 * Rota com algum lado fechado não comercia (mas continua existindo).
 */
export function tradeTick(geo: GeoState, rng: Rng): TradeTickResult {
  const result: TradeTickResult = {
    routesTraded: 0,
    profitByKingdom: {},
    tollByKingdom: {},
    totalVolume: 0,
  };
  const credit = (bag: Record<string, number>, id: string, amount: number) => {
    bag[id] = (bag[id] ?? 0) + amount;
  };

  for (const route of geo.tradeRoutes) {
    if (!route.active) continue;
    const a = geo.kingdoms[route.from];
    const b = geo.kingdoms[route.to];
    if (!a || !b || !a.tradeOpen || !b.tradeOpen) continue;

    const gross = route.volume * (0.8 + 0.4 * clamp(rng(), 0, 1));
    result.routesTraded++;
    result.totalVolume += gross;

    // Pedágio: postos dos dois reinos da rota, teto de 30% do bruto.
    const posts = geo.borderPosts.filter(
      (p) => p.owner === a.id || p.owner === b.id,
    );
    const tollRate = Math.min(
      0.3,
      posts.reduce((sum, p) => sum + p.toll, 0),
    );
    const tollTotal = gross * tollRate;
    if (tollTotal > 0 && posts.length > 0) {
      const rateSum = posts.reduce((sum, p) => sum + p.toll, 0);
      for (const post of posts) {
        const owner = geo.kingdoms[post.owner];
        if (!owner || rateSum <= 0) continue;
        const share =
          tollTotal *
          (post.toll / rateSum) *
          exchangeRate(geo, a.currencyId, owner.currencyId);
        owner.treasury += share;
        credit(result.tollByKingdom, owner.id, share);
      }
    }

    const net = gross - tollTotal;
    const profitA = net / 2;
    const profitB = (net / 2) * exchangeRate(geo, a.currencyId, b.currencyId);
    a.treasury += profitA;
    b.treasury += profitB;
    credit(result.profitByKingdom, a.id, profitA);
    credit(result.profitByKingdom, b.id, profitB);

    a.relation = clamp(a.relation + 1, -100, 100);
    b.relation = clamp(b.relation + 1, -100, 100);
  }
  return result;
}

// ---------- cidades-filhas ----------

/**
 * Funda cidade-filha num chunk do reino-mãe, com prefeito nomeado e
 * imposto. Exige reino existente, chunk reivindicado por ele e nenhuma
 * outra cidade-filha no mesmo chunk. taxRate clampado a 0..0.5.
 */
export function foundDaughterCity(
  geo: GeoState,
  opts: {
    name: string;
    chunk: string;
    parentId: string;
    mayor: string;
    id?: string;
    taxRate?: number;
    population?: number;
    day?: number;
  },
): DaughterCity | null {
  if (!geo.kingdoms[opts.parentId]) return null;
  if (geo.claims[opts.chunk]?.owner !== opts.parentId) return null;
  if (geo.daughterCities.some((c) => c.chunk === opts.chunk)) return null;
  const city: DaughterCity = {
    id: opts.id ?? `city:${opts.chunk}`,
    name: opts.name,
    chunk: opts.chunk,
    parentId: opts.parentId,
    mayor: opts.mayor,
    taxRate: clamp(opts.taxRate ?? 0.1, 0, 0.5),
    population: Math.max(0, Math.floor(opts.population ?? 50)),
    treasury: 0,
    foundedDay: opts.day ?? 0,
  };
  geo.daughterCities.push(city);
  return city;
}

export interface DaughterTaxResult {
  /** Imposto creditado por reino-mãe (na moeda dele; a cidade usa a mesma). */
  taxByParent: Record<string, number>;
  totalTax: number;
}

/**
 * Um tick de imposto das cidades-filhas: renda = população *
 * CITY_INCOME_PER_CAPITA (com variação 0.9..1.1 se rng for passado);
 * taxRate da renda vai ao tesouro do reino-mãe, o resto fica no cofre
 * local. População cresce ~1% por tick (mínimo +1 se houver moradores).
 */
export function daughterTaxTick(geo: GeoState, rng?: Rng): DaughterTaxResult {
  const result: DaughterTaxResult = { taxByParent: {}, totalTax: 0 };
  for (const city of geo.daughterCities) {
    const parent = geo.kingdoms[city.parentId];
    if (!parent || city.population <= 0) continue;
    const factor = rng ? 0.9 + 0.2 * clamp(rng(), 0, 1) : 1;
    const income = city.population * CITY_INCOME_PER_CAPITA * factor;
    const tax = income * city.taxRate;
    parent.treasury += tax;
    city.treasury += income - tax;
    result.taxByParent[parent.id] = (result.taxByParent[parent.id] ?? 0) + tax;
    result.totalTax += tax;
    city.population += Math.max(1, Math.round(city.population * 0.01));
  }
  return result;
}
