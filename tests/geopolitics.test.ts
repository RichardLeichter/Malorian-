import { describe, expect, it } from "vitest";
import {
  COINS_PER_GOLD,
  EXCHANGE_MAX,
  EXCHANGE_MIN,
  addBorderPost,
  addCurrency,
  addKingdom,
  borderChunks,
  chunkNeighbors,
  claimChunk,
  currencyValue,
  daughterTaxTick,
  emptyGeo,
  exchangeRate,
  expandKingdom,
  foundDaughterCity,
  frontierTension,
  mintCoins,
  openTradeRoute,
  parseChunkKey,
  territoryOf,
  tradeTick,
  type GeoState,
  type KingdomGeo,
} from "../src/game/geopolitics";

/** RNG determinístico (mulberry32) para os testes. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RNG de fila: devolve os valores na ordem (repete o último). */
function queue(values: number[]) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)] ?? 0;
}

const kingdom = (over: Partial<KingdomGeo> = {}): KingdomGeo => ({
  id: "alfa",
  name: "Alfa",
  color: "#c00",
  capitalChunk: "0,0",
  relation: 0,
  treasury: 100,
  currencyId: "alfa-coin",
  tradeOpen: true,
  expansion: 0.5,
  ...over,
});

/** Dois reinos vizinhos com moedas: alfa em 0,0 e beta em 5,0. */
function twoKingdoms(): GeoState {
  const geo = emptyGeo();
  addCurrency(geo, { id: "alfa-coin", name: "Alfim", symbol: "A", supply: 1000, backing: 100 });
  addCurrency(geo, { id: "beta-coin", name: "Betim", symbol: "B", supply: 1000, backing: 100 });
  addKingdom(geo, kingdom());
  addKingdom(
    geo,
    kingdom({ id: "beta", name: "Beta", color: "#00c", capitalChunk: "5,0", currencyId: "beta-coin" }),
  );
  return geo;
}

describe("chaves e estado vazio", () => {
  it("emptyGeo vem zerado e parseChunkKey valida o formato cx,cy", () => {
    expect(emptyGeo()).toEqual({
      claims: {},
      kingdoms: {},
      daughterCities: [],
      borderPosts: [],
      tradeRoutes: [],
      currencies: {},
    });
    expect(parseChunkKey("-3,12")).toEqual({ cx: -3, cy: 12 });
    expect(parseChunkKey("abc")).toBeNull();
    expect(parseChunkKey("1.5,2")).toBeNull();
    expect(chunkNeighbors("0,0").sort()).toEqual(["-1,0", "0,-1", "0,1", "1,0"]);
    expect(chunkNeighbors("lixo")).toEqual([]);
  });
});

describe("claims e território", () => {
  it("reivindica chunk livre, é idempotente e não rouba sem guerra", () => {
    const geo = emptyGeo();
    expect(claimChunk(geo, "1,2", "alfa", 10, { biome: "floresta" })).toBe(true);
    expect(geo.claims["1,2"]).toEqual({ owner: "alfa", day: 10, biome: "floresta" });
    // mesmo dono: ok, mantém dia original
    expect(claimChunk(geo, "1,2", "alfa", 99)).toBe(true);
    expect(geo.claims["1,2"]?.day).toBe(10);
    // outro dono sem guerra: recusa e não muda nada
    expect(claimChunk(geo, "1,2", "beta", 20)).toBe(false);
    expect(geo.claims["1,2"]?.owner).toBe("alfa");
    // com guerra: toma
    expect(claimChunk(geo, "1,2", "beta", 20, { war: true })).toBe(true);
    expect(geo.claims["1,2"]).toMatchObject({ owner: "beta", day: 20 });
    // entradas inválidas
    expect(claimChunk(geo, "não-é-chave", "alfa", 1)).toBe(false);
    expect(claimChunk(geo, "0,0", "", 1)).toBe(false);
  });

  it("territoryOf ordena numericamente e borderChunks exclui o interior", () => {
    const geo = emptyGeo();
    // bloco 3x3 de alfa centrado em 0,0; centro é interior
    for (let cx = -1; cx <= 1; cx++)
      for (let cy = -1; cy <= 1; cy++) claimChunk(geo, `${cx},${cy}`, "alfa", 1);
    claimChunk(geo, "10,0", "beta", 1);
    expect(territoryOf(geo, "alfa")).toHaveLength(9);
    expect(territoryOf(geo, "alfa")[0]).toBe("-1,-1");
    const border = borderChunks(geo, "alfa");
    expect(border).toHaveLength(8);
    expect(border).not.toContain("0,0");
    // chunk isolado é todo fronteira; dono sem território, nada
    expect(borderChunks(geo, "beta")).toEqual(["10,0"]);
    expect(borderChunks(geo, "ninguém")).toEqual([]);
  });

  it("addKingdom clampa valores e reivindica a capital sem roubar", () => {
    const geo = emptyGeo();
    claimChunk(geo, "0,0", "outro", 1);
    const k = addKingdom(geo, kingdom({ relation: 999, expansion: 7, treasury: -5 }));
    expect(k.relation).toBe(100);
    expect(k.expansion).toBe(1);
    expect(k.treasury).toBe(0);
    expect(geo.claims["0,0"]?.owner).toBe("outro"); // capital ocupada: não rouba
  });
});

describe("expansão e tensão de fronteira", () => {
  it("expandKingdom reivindica 1 chunk livre adjacente, determinístico pelo rng", () => {
    const geo = twoKingdoms();
    // capital 0,0: candidatos ordenados = (-1,0),(0,-1),(0,1),(1,0)
    expect(expandKingdom(geo, "alfa", queue([0]), 5)).toBe("-1,0");
    expect(geo.claims["-1,0"]).toMatchObject({ owner: "alfa", day: 5 });
    // rng perto de 1 pega o último candidato da lista ordenada
    const geo2 = twoKingdoms();
    expect(expandKingdom(geo2, "alfa", queue([0.999]), 5)).toBe("1,0");
    // mesma seed => mesma sequência de expansão
    const run = () => {
      const g = twoKingdoms();
      const rng = seeded(42);
      return Array.from({ length: 6 }, () => expandKingdom(g, "alfa", rng));
    };
    expect(run()).toEqual(run());
    expect(territoryOf(twoKingdoms(), "alfa")).toEqual(["0,0"]);
  });

  it("expandKingdom nunca rouba, semeia capital e retorna null sem saída", () => {
    const geo = twoKingdoms();
    // cerca alfa com chunks de beta: sem candidato livre
    for (const n of chunkNeighbors("0,0")) claimChunk(geo, n, "beta", 1);
    expect(expandKingdom(geo, "alfa", seeded(1))).toBeNull();
    expect(territoryOf(geo, "alfa")).toEqual(["0,0"]);
    // reino desconhecido
    expect(expandKingdom(geo, "fantasma", seeded(1))).toBeNull();
    // reino sem território semeia a capital livre
    const geo2 = emptyGeo();
    geo2.kingdoms["novo"] = kingdom({ id: "novo", capitalChunk: "3,3" });
    expect(expandKingdom(geo2, "novo", seeded(1), 7)).toBe("3,3");
    expect(geo2.claims["3,3"]).toMatchObject({ owner: "novo", day: 7 });
    // capital ocupada por outro: não rouba
    const geo3 = emptyGeo();
    claimChunk(geo3, "3,3", "alfa", 1);
    geo3.kingdoms["novo"] = kingdom({ id: "novo", capitalChunk: "3,3" });
    expect(expandKingdom(geo3, "novo", seeded(1))).toBeNull();
  });

  it("frontierTension conta arestas compartilhadas e é simétrica", () => {
    const geo = emptyGeo();
    claimChunk(geo, "0,0", "alfa", 1);
    claimChunk(geo, "0,1", "alfa", 1);
    claimChunk(geo, "1,0", "beta", 1);
    claimChunk(geo, "1,1", "beta", 1);
    claimChunk(geo, "9,9", "beta", 1); // longe: não conta
    expect(frontierTension(geo, "alfa", "beta")).toBe(2);
    expect(frontierTension(geo, "beta", "alfa")).toBe(2);
    expect(frontierTension(geo, "alfa", "alfa")).toBe(0);
    expect(frontierTension(geo, "alfa", "ninguém")).toBe(0);
  });
});

describe("moeda, cunhagem e câmbio", () => {
  it("exchangeRate deriva do lastro relativo, com clamp", () => {
    const geo = emptyGeo();
    addCurrency(geo, { id: "forte", name: "Forte", symbol: "F", supply: 100, backing: 50 }); // 0.5 ouro/moeda
    addCurrency(geo, { id: "fraca", name: "Fraca", symbol: "f", supply: 100, backing: 25 }); // 0.25
    expect(exchangeRate(geo, "forte", "fraca")).toBeCloseTo(2);
    expect(exchangeRate(geo, "fraca", "forte")).toBeCloseTo(0.5);
    expect(exchangeRate(geo, "forte", "forte")).toBe(1);
    expect(exchangeRate(geo, "forte", "inexistente")).toBe(1);
    // extremos clampados
    addCurrency(geo, { id: "papel", name: "Papel", symbol: "P", supply: 1_000_000, backing: 0 });
    addCurrency(geo, { id: "ouro", name: "Ouro", symbol: "O", supply: 1, backing: 10_000 });
    expect(exchangeRate(geo, "ouro", "papel")).toBe(EXCHANGE_MAX);
    expect(exchangeRate(geo, "papel", "ouro")).toBe(EXCHANGE_MIN);
    // sem circulação: par nominal
    addCurrency(geo, { id: "nova", name: "Nova", symbol: "N", supply: 0, backing: 0 });
    expect(currencyValue(geo.currencies["nova"]!)).toBeCloseTo(1 / COINS_PER_GOLD);
  });

  it("mintCoins cunha com lastro e puxa moeda diluída de volta ao par", () => {
    const geo = emptyGeo();
    addCurrency(geo, { id: "dil", name: "Diluída", symbol: "D", supply: 10_000, backing: 100 });
    const before = currencyValue(geo.currencies["dil"]!); // 0.01
    expect(mintCoins(geo, "dil", 100)).toBe(100 * COINS_PER_GOLD);
    expect(geo.currencies["dil"]).toMatchObject({ supply: 11_000, backing: 200 });
    const after = currencyValue(geo.currencies["dil"]!);
    expect(after).toBeGreaterThan(before);
    expect(after).toBeLessThan(1 / COINS_PER_GOLD); // aproxima do par, sem passar
    // entradas inválidas não cunham
    expect(mintCoins(geo, "dil", 0)).toBe(0);
    expect(mintCoins(geo, "dil", -10)).toBe(0);
    expect(mintCoins(geo, "fantasma", 10)).toBe(0);
    expect(geo.currencies["dil"]?.supply).toBe(11_000);
  });
});

describe("comércio e pedágio", () => {
  it("openTradeRoute exige comércio aberto e relação não-hostil; dedup o par", () => {
    const geo = twoKingdoms();
    const route = openTradeRoute(geo, "alfa", "beta", { volume: 20, day: 3 });
    expect(route).toMatchObject({ from: "alfa", to: "beta", volume: 20, active: true });
    // par já tem rota (qualquer direção): retorna a existente
    expect(openTradeRoute(geo, "beta", "alfa")).toBe(route);
    expect(geo.tradeRoutes).toHaveLength(1);
    // inválidos
    expect(openTradeRoute(geo, "alfa", "alfa")).toBeNull();
    expect(openTradeRoute(geo, "alfa", "fantasma")).toBeNull();

    const closed = twoKingdoms();
    closed.kingdoms["beta"]!.tradeOpen = false;
    expect(openTradeRoute(closed, "alfa", "beta")).toBeNull();

    const hostile = twoKingdoms();
    hostile.kingdoms["beta"]!.relation = -80;
    expect(openTradeRoute(hostile, "alfa", "beta")).toBeNull();
  });

  it("tradeTick divide o lucro, converte pelo câmbio e melhora a relação", () => {
    const geo = twoKingdoms();
    // moeda de beta vale metade: lucro de beta vem dobrado em betins
    geo.currencies["beta-coin"]!.backing = 50;
    openTradeRoute(geo, "alfa", "beta", { volume: 100 });
    const alfaBefore = geo.kingdoms["alfa"]!.treasury;
    const betaBefore = geo.kingdoms["beta"]!.treasury;
    // rng 0.5 => fator 1.0, bruto = 100, sem postos
    const res = tradeTick(geo, queue([0.5]));
    expect(res.routesTraded).toBe(1);
    expect(res.totalVolume).toBeCloseTo(100);
    expect(res.profitByKingdom["alfa"]).toBeCloseTo(50);
    expect(res.profitByKingdom["beta"]).toBeCloseTo(100);
    expect(geo.kingdoms["alfa"]!.treasury).toBeCloseTo(alfaBefore + 50);
    expect(geo.kingdoms["beta"]!.treasury).toBeCloseTo(betaBefore + 100);
    expect(geo.kingdoms["alfa"]!.relation).toBe(1);
    expect(geo.kingdoms["beta"]!.relation).toBe(1);
  });

  it("postos de fronteira cobram pedágio do bruto (teto 30%) ao dono", () => {
    const geo = twoKingdoms();
    openTradeRoute(geo, "alfa", "beta", { volume: 100 });
    // posto de alfa na capital dele; posto de terceiro não cobra nesta rota
    expect(addBorderPost(geo, { chunk: "0,0", owner: "alfa", toll: 0.1 })).not.toBeNull();
    addKingdom(geo, kingdom({ id: "gama", capitalChunk: "9,9", currencyId: "alfa-coin" }));
    addBorderPost(geo, { chunk: "9,9", owner: "gama", toll: 0.25 });
    const res = tradeTick(geo, queue([0.5])); // bruto 100
    expect(res.tollByKingdom["alfa"]).toBeCloseTo(10);
    expect(res.tollByKingdom["gama"]).toBeUndefined();
    expect(res.profitByKingdom["alfa"]).toBeCloseTo(45); // (100-10)/2
    expect(res.profitByKingdom["beta"]).toBeCloseTo(45);

    // muitos postos: pedágio total trava em 30% do bruto
    const geo2 = twoKingdoms();
    openTradeRoute(geo2, "alfa", "beta", { volume: 100 });
    claimChunk(geo2, "1,0", "alfa", 1);
    claimChunk(geo2, "2,0", "alfa", 1);
    addBorderPost(geo2, { chunk: "0,0", owner: "alfa", toll: 0.25 });
    addBorderPost(geo2, { chunk: "1,0", owner: "alfa", toll: 0.25 });
    addBorderPost(geo2, { chunk: "2,0", owner: "alfa", toll: 0.25 });
    const res2 = tradeTick(geo2, queue([0.5]));
    expect(res2.tollByKingdom["alfa"]).toBeCloseTo(30);
    expect(res2.profitByKingdom["alfa"]).toBeCloseTo(35);

    // posto exige chunk do dono e reino existente; toll clampado
    expect(addBorderPost(geo2, { chunk: "5,0", owner: "alfa" })).toBeNull();
    expect(addBorderPost(geo2, { chunk: "0,0", owner: "fantasma" })).toBeNull();
    const clamped = addBorderPost(geo2, { chunk: "0,0", owner: "alfa", toll: 9 });
    expect(clamped?.toll).toBe(0.25);
  });

  it("rota com lado fechado não comercia; tick é determinístico pela seed", () => {
    const geo = twoKingdoms();
    openTradeRoute(geo, "alfa", "beta", { volume: 100 });
    geo.kingdoms["beta"]!.tradeOpen = false;
    const res = tradeTick(geo, seeded(7));
    expect(res.routesTraded).toBe(0);
    expect(res.totalVolume).toBe(0);
    expect(geo.kingdoms["alfa"]!.treasury).toBe(100);

    const run = () => {
      const g = twoKingdoms();
      openTradeRoute(g, "alfa", "beta", { volume: 80 });
      tradeTick(g, seeded(123));
      tradeTick(g, seeded(124));
      return [g.kingdoms["alfa"]!.treasury, g.kingdoms["beta"]!.treasury];
    };
    expect(run()).toEqual(run());
  });
});

describe("cidades-filhas e imposto", () => {
  it("foundDaughterCity exige chunk do reino-mãe e um por chunk", () => {
    const geo = twoKingdoms();
    claimChunk(geo, "1,0", "alfa", 1);
    const city = foundDaughterCity(geo, {
      name: "Nova Alfa",
      chunk: "1,0",
      parentId: "alfa",
      mayor: "Beatriz",
      taxRate: 0.2,
      population: 200,
      day: 12,
    });
    expect(city).toMatchObject({
      name: "Nova Alfa",
      mayor: "Beatriz",
      taxRate: 0.2,
      population: 200,
      treasury: 0,
      foundedDay: 12,
    });
    // mesmo chunk de novo, chunk alheio, chunk livre, reino fantasma
    expect(foundDaughterCity(geo, { name: "X", chunk: "1,0", parentId: "alfa", mayor: "Y" })).toBeNull();
    expect(foundDaughterCity(geo, { name: "X", chunk: "5,0", parentId: "alfa", mayor: "Y" })).toBeNull();
    expect(foundDaughterCity(geo, { name: "X", chunk: "3,3", parentId: "alfa", mayor: "Y" })).toBeNull();
    expect(foundDaughterCity(geo, { name: "X", chunk: "0,0", parentId: "fantasma", mayor: "Y" })).toBeNull();
    // taxRate clampado
    claimChunk(geo, "2,0", "alfa", 1);
    const greedy = foundDaughterCity(geo, {
      name: "Cara", chunk: "2,0", parentId: "alfa", mayor: "Z", taxRate: 0.9,
    });
    expect(greedy?.taxRate).toBe(0.5);
  });

  it("daughterTaxTick manda o imposto à mãe, guarda o resto e cresce a cidade", () => {
    const geo = twoKingdoms();
    claimChunk(geo, "1,0", "alfa", 1);
    const city = foundDaughterCity(geo, {
      name: "Nova Alfa", chunk: "1,0", parentId: "alfa",
      mayor: "Beatriz", taxRate: 0.25, population: 200,
    })!;
    const res = daughterTaxTick(geo); // sem rng: renda = 200
    expect(res.totalTax).toBeCloseTo(50);
    expect(res.taxByParent["alfa"]).toBeCloseTo(50);
    expect(geo.kingdoms["alfa"]!.treasury).toBeCloseTo(150);
    expect(city.treasury).toBeCloseTo(150);
    expect(city.population).toBe(202); // +1%
    // com rng a renda varia de forma determinística
    const run = () => {
      const g = twoKingdoms();
      claimChunk(g, "1,0", "alfa", 1);
      foundDaughterCity(g, {
        name: "N", chunk: "1,0", parentId: "alfa", mayor: "M",
        taxRate: 0.1, population: 100,
      });
      return daughterTaxTick(g, seeded(9)).totalTax;
    };
    expect(run()).toBe(run());
    expect(run()).toBeGreaterThanOrEqual(9);
    expect(run()).toBeLessThanOrEqual(11);
  });
});
