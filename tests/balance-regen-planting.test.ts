import { describe, expect, test } from "vitest";
import {
  addDrawing, approval, buildingCount, canUpgradeCentral, collectForage,
  createCustomField, customFieldCheck, extractFromNodes, fieldArea, fieldPhase,
  foodCap, foundVillage, fulfillRequest, harvestForecast, housingCap, jobCap,
  migrateSave, newGame, nodeState, placeBuilding, placementError, plantCrop,
  progressionState, queueForge, saplingStage, sellGoods, sellOre, startResearch,
  storageCap, tickDay, upgradeCentral, workforce, type GameState, type JobId,
} from "./engine-under-test";
import { CAPITAL, resourceNodes } from "../src/game/data";

// Balanceamento / regeneração / plantio (mega update).
// O bot abaixo joga "razoavelmente": demarca campos perto da capital,
// roda culturas por estação, constrói na ordem casa/celeiro/mercado/...,
// guarda madeira/pedra/ouro para a Casa Central quando os requisitos da
// etapa estão quase fechados, vende excedente, forja barras, funda
// aldeias, pesquisa, cumpre pedidos com folga e coleta 1 ponto/dia.
// Não é jogador ótimo nem humano: é a régua honesta dos números do
// PROGRESSAO.md (mundo médio, dificuldade normal, começo aleatório).


function spotBuilding(s: GameState, type: string): boolean {
  for (let r = 90; r <= 540; r += 30) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + r * 0.01;
      const x = Math.round((CAPITAL.x + Math.cos(a) * r) / 40) * 40;
      const y = Math.round((CAPITAL.y + Math.sin(a) * r * 0.85) / 40) * 40;
      if (!placementError(s, type, x, y)) {
        const msg = placeBuilding(s, type, x, y);
        if (msg.startsWith("Obra iniciada")) return true;
        return false; // gate de recurso/etapa
      }
    }
  }
  return false;
}
function spotField(s: GameState): boolean {
  const w = 160, h = 120;
  for (let r = 130; r <= 340; r += 30) {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2 + 0.4 + r * 0.013;
      const x = Math.round((CAPITAL.x + Math.cos(a) * r - w / 2) / 40) * 40;
      const y = Math.round((CAPITAL.y + Math.sin(a) * r * 0.85 - h / 2) / 40) * 40;
      if (customFieldCheck(s, x, y, w, h).ok) {
        createCustomField(s, x, y, w, h);
        return true;
      }
    }
  }
  return false;
}
const ROT: Record<number, string[]> = {
  0: ["legumes", "trigo", "cevada", "batata"],
  1: ["cevada", "milho", "legumes", "sorgo"],
  2: ["batata", "legumes", "trigo", "pastagem"],
  3: [],
};
function allocate(s: GameState) {
  const wf = workforce(s);
  const area = s.fields.reduce((a, f) => a + fieldArea(f), 0);
  const want: Record<JobId, number> = {
    agricultores: Math.min(4 + area * 2.4, wf * 0.3),
    lenhadores: Math.min(5 + s.tier * 2, wf * 0.18),
    mineiros: Math.min(4 + s.tier * 2, wf * 0.14),
    construtores: Math.min(3 + s.tier * 1.5, wf * 0.16),
    ferreiros: buildingCount(s, "forja") + buildingCount(s, "ferraria") > 0 ? Math.min(3 + s.tier, wf * 0.08) : 0,
    escribas: buildingCount(s, "biblioteca") > 0 ? 4 : s.tier >= 2 ? 2 : 0,
    sacerdotes: buildingCount(s, "templo") > 0 ? 3 : 0,
    comerciantes: buildingCount(s, "mercado") > 0 ? Math.min(4 + s.tier * 2, wf * 0.12) : 0,
    vaqueiros: buildingCount(s, "curral") > 0 ? 2 : 0,
    pescadores: Math.min(2 + s.tier, wf * 0.07),
  };
  for (const j of Object.keys(want) as JobId[]) {
    s.jobs[j] = Math.max(0, Math.min(jobCap(s, j), Math.round(want[j])));
  }
  // se passou da força, corta dos menos críticos
  const order: JobId[] = ["pescadores", "vaqueiros", "comerciantes", "mineiros", "lenhadores", "construtores", "agricultores"];
  let total = Object.values(s.jobs).reduce((a, b) => a + b, 0);
  for (const j of order) {
    while (total > wf && s.jobs[j] > 1) { s.jobs[j]--; total--; }
  }
}
const BUILD_ORDER: [string, number][] = [
  ["casa", 2], ["celeiro", 1], ["casa", 3], ["poco", 2], ["barril-chuva", 2], ["curral", 1],
  ["mercado", 1], ["forja", 1], ["fazenda-galpao", 1], ["armazem", 1],
  ["padaria", 1], ["casa", 6], ["templo", 1], ["moinho", 1], ["canais", 1],
  ["joalheria", 1], ["casa", 16], ["poco", 4], ["biblioteca", 1], ["porto", 1],
  ["muralha", 1], ["ferraria", 1], ["hospital", 1], ["casa", 15],
  ["aqueduto", 1], ["estufa", 1], ["farol", 1], ["fundicao", 1], ["casa", 22],
];
function runBot(seed: string, days: number) {
  const s = newGame({ kingdomName: "Sim", kingName: "Rei Sim", difficulty: "normal", startPos: "aleatorio", seed, worldSize: "medio" });
  const tierDay: Record<number, number> = { 0: 0 };
  let minFood = s.food, minFoodWinter = Infinity;
  let roadDone = false;
  for (let d = 0; d < days; d++) {
    if (d % 5 === 0) allocate(s);
    // campo: área alvo cresce com a população
    const area = s.fields.reduce((a, f) => a + fieldArea(f), 0);
    if (area < Math.max(3.2, s.pop / 26) && s.fields.length < 20) spotField(s);
    if (!roadDone && s.fields.length) {
      const f = s.fields[0]!;
      const msg = addDrawing(s, "estrada", [[CAPITAL.x, CAPITAL.y], [f.x + f.w / 2, f.y + f.h / 2]]);
      if (!/insuficiente|pequena|curta/i.test(msg)) roadDone = true;
    }
    // plantar rotação
    s.fields.forEach((f, i) => {
      if ((f.stage === "vazio" || f.stage === "pousio") && ROT[s.season]!.length) {
        const crop = ROT[s.season]![(i + s.year) % ROT[s.season]!.length]!;
        plantCrop(s, f.id, crop);
      }
    });
    // obras: uma de cada vez na ordem, se der para pagar
    if (!s.buildings.some((b) => b.built < 1) && !canUpgradeCentral(s)) {
      const reqs = progressionState(s).reqs;
      const almost = reqs.filter((r) => r.done).length >= 3;
      const essential = new Set(["casa", "celeiro", "mercado", "templo", "quartel", "muralha", "biblioteca"]);
      for (const [type, n] of BUILD_ORDER) {
        const have = s.buildings.filter((b) => b.type === type).length;
        if (have >= n) continue;
        if (almost && !essential.has(type)) continue; // guarda madeira/pedra/ouro p/ Casa Central
        if (spotBuilding(s, type)) break;
        // gate de etapa/recurso: tenta a próxima da lista
        if (almost) continue;
        break;
      }
    }
    if (canUpgradeCentral(s)) upgradeCentral(s);
    // comércio: vende excedente
    if (d % 10 === 0 && buildingCount(s, "mercado") > 0) {
      for (const [id, qty] of Object.entries(s.goods)) {
        if (qty > 10 && id !== "carvao") sellGoods(s, id, Math.floor(qty / 2));
      }
      for (const ore of ["estanho", "chumbo", "zinco", "cobre", "ferro"] as const) {
        const have = Math.floor(s.oreStock[ore] ?? 0);
        if (have > 18) sellOre(s, ore, have - 14);
      }
    }
    // forja: barras quando há minério
    if (d % 7 === 0 && buildingCount(s, "forja") + buildingCount(s, "ferraria") > 0 && s.forgeQueue.length === 0) {
      if ((s.ores.ferro ?? 0) >= 6) queueForge(s, "barra-ferro", 1, 3);
      else if ((s.ores.cobre ?? 0) >= 6 && (s.oreStock.estanho ?? 0) >= 2) queueForge(s, "barra-bronze", 1, 2);
      else if ((s.ores.cobre ?? 0) >= 6) queueForge(s, "barra-cobre", 1, 3);
    }
    if (s.tier >= 2 && s.villages.length < 2 && d % 15 === 0) {
      for (const r of ["lago", "floresta", "costa", "planicie"]) {
        if (!s.villages.includes(r) && s.regionIds.includes(r)) { foundVillage(s, r); break; }
      }
    }
    if (s.tier >= 3 && !s.research && s.techs.length < 3 && buildingCount(s, "biblioteca") > 0) {
      for (const t of ["rodizio", "sementes", "medicina", "forjas"]) {
        if (!s.techs.includes(t)) { startResearch(s, t); break; }
      }
    }
    // pedidos com folga e 1 coleta/dia (clique razoável)
    for (const r of [...s.requests]) {
      const stock = r.kind === "food" ? s.food : r.kind === "wood" ? s.wood : r.kind === "stone" ? s.stone : r.kind === "seeds" ? s.seeds : (s.goods[r.resId ?? ""] ?? 0);
      if (stock > r.qty * 2.5) fulfillRequest(s, r.id);
    }
    if (s.forage.length) collectForage(s, s.forage[0]!.id);
    if (s.tier >= 2) s.soldiers = Math.min(24, Math.max(s.soldiers, 6 + s.tier * 4));
    const beforeTier = s.tier;
    tickDay(s);
    if (s.tier > beforeTier && tierDay[s.tier] === undefined) tierDay[s.tier] = s.totalDays;
    minFood = Math.min(minFood, s.food);
    if (s.year === 1 && s.season === 3) minFoodWinter = Math.min(minFoodWinter, s.food);
    if (s.gameOver) break;
  }
  return {
    seed, days: s.totalDays, tier: s.tier, tierDay, pop: s.pop,
    gold: Math.round(s.gold), food: Math.round(s.food), wood: Math.round(s.wood),
    stone: Math.round(s.stone), seeds: Math.round(s.seeds),
    aprov: approval(s).total, housingFree: housingCap(s) - s.pop,
    fields: s.fields.length, buildings: s.buildings.filter((b) => b.built >= 1).length,
    casas: buildingCount(s, "casa"), villages: s.villages.length,
    goodsSold: Math.round(s.stats.goodsSoldGold), bars: s.stats.barsForged,
    harvests: s.stats.harvests, minFood: Math.round(minFood),
    minFoodWinter: minFoodWinter === Infinity ? null : Math.round(minFoodWinter),
    gameOver: s.gameOver?.title ?? null, hope: Math.round(s.hope),
    ore: Object.fromEntries(Object.entries(s.oreStock).map(([k, v]) => [k, Math.round(v)])),
  };
}

function freshGame(seed = "balanceamento") {
  return newGame({
    kingdomName: "Sim", kingName: "Rei Sim", difficulty: "normal",
    startPos: "aleatorio", seed, worldSize: "medio",
  });
}
function oneField(s: GameState) {
  expect(spotField(s)).toBe(true);
  return s.fields[s.fields.length - 1]!;
}

describe("economia simulada (jogador razoável)", () => {
  test("sem espiral de fome no primeiro inverno e era 2 (Vila) no tempo estimado", () => {
    const r = runBot("bravo", 420);
    expect(r.gameOver).toBeNull();
    // primeiro inverno: despensa nunca zera (medido ~380-570 nas 3 seeds)
    expect(r.minFoodWinter).not.toBeNull();
    expect(r.minFoodWinter!).toBeGreaterThan(40);
    // Aldeia (tier 1) ~50-63 dias; Vila (tier 2) ~123-139 dias medidos
    expect(r.tierDay[1]).toBeLessThanOrEqual(90);
    expect(r.tierDay[2]).toBeLessThanOrEqual(180);
    expect(r.tier).toBeGreaterThanOrEqual(2);
  }, 120_000);

  test("estoque não estoura teto físico nem vira NaN/negativo por bug", () => {
    const s = freshGame();
    for (const k of Object.keys(s.oreStock)) {
      (s.oreStock as Record<string, number>)[k] = 99_999;
    }
    s.bars = { cobre: 99_999, aco: 99_999, ouro: 99_999, bronze: 99_999, prata: 99_999, platina: 99_999 };
    s.wood = 99_999; s.stone = 99_999; s.seeds = 99_999; s.food = 99_999;
    tickDay(s);
    const cap = storageCap(s);
    for (const v of Object.values(s.oreStock)) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeLessThanOrEqual(cap);
      expect(v).toBeGreaterThanOrEqual(0);
    }
    for (const v of Object.values(s.bars)) expect(v).toBeLessThanOrEqual(cap);
    expect(s.wood).toBeLessThanOrEqual(cap);
    expect(s.stone).toBeLessThanOrEqual(cap);
    expect(s.seeds).toBeLessThanOrEqual(cap);
    expect(s.food).toBeLessThanOrEqual(foodCap(s));
    for (const v of [s.gold, s.pop, s.water, s.hope]) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("regeneração determinística", () => {
  test("mesmo estado clonado gera as mesmas mudas, tocos e veios", () => {
    const a = freshGame("regen");
    const b = structuredClone(a);
    for (let i = 0; i < 90; i++) { tickDay(a); tickDay(b); }
    expect(b.saplings).toEqual(a.saplings);
    expect(b.felledTrees).toEqual(a.felledTrees);
    expect(b.nodeStock ?? {}).toEqual(a.nodeStock ?? {});
    expect(b.depletedNodes).toEqual(a.depletedNodes);
    expect(b.bushStock).toBeCloseTo(a.bushStock, 10);
    expect(b.fishStock ?? 0).toBeCloseTo(a.fishStock ?? 0, 10);
  }, 60_000);

  test("veio tem amount/maxAmount, esgota e volta cheio após respawnDays", () => {
    const s = freshGame("veio");
    const node = resourceNodes()
      .filter((n) => n.kind === "veio-cobre")
      .sort((x, y) => Math.hypot(x.x - CAPITAL.x, x.y - CAPITAL.y)
        - Math.hypot(y.x - CAPITAL.x, y.y - CAPITAL.y))[0]!;
    const full = nodeState(s, node);
    expect(full.amount).toBe(full.maxAmount);
    expect(full.pct).toBe(1);
    extractFromNodes(s, ["veio-cobre"], 5, null, node);
    const partial = nodeState(s, node);
    expect(partial.amount).toBeCloseTo(full.maxAmount - 5, 5);
    expect(partial.label).toContain("restam");
    extractFromNodes(s, ["veio-cobre"], full.maxAmount, null, node);
    const empty = nodeState(s, node);
    expect(empty.depleted).toBe(true);
    expect(empty.amount).toBe(0);
    expect(empty.respawnInDays).toBe(node.respawnDays);
    // prazo cumprido: volta cheio no tick (sem mineiros para drenar de novo)
    s.jobs.mineiros = 0; s.jobs.lenhadores = 0;
    s.totalDays += node.respawnDays + 1;
    tickDay(s);
    const back = nodeState(s, node);
    expect(back.depleted).toBe(false);
    expect(back.amount).toBe(back.maxAmount);
  });

  test("muda vira jovem e adulta; toco antigo volta a ser mata", () => {
    const sap = { x: 0, y: 0, ageDays: 0, pine: false, v: 0 };
    expect(saplingStage(sap)).toBe("muda");
    expect(saplingStage({ ...sap, ageDays: 30 })).toBe("jovem");
    expect(saplingStage({ ...sap, ageDays: 90 })).toBe("adulta");
    // toco da seed com dia de queda antigo some (árvore voltou) num lugar livre
    const base = freshGame("toco");
    let regrew = false;
    for (let r = 200; r <= 560 && !regrew; r += 60) {
      for (let i = 0; i < 12 && !regrew; i++) {
        const a = (i / 12) * Math.PI * 2;
        const key = `${Math.round(CAPITAL.x + Math.cos(a) * r)},${Math.round(CAPITAL.y + Math.sin(a) * r * 0.85)}`;
        const s = structuredClone(base);
        s.felledTrees = [key];
        s.felledTreeDays = { [key]: s.totalDays - 400 };
        tickDay(s);
        regrew = !s.felledTrees.includes(key);
      }
    }
    expect(regrew).toBe(true);
  }, 60_000);
});

describe("plantio: ciclo, fadiga, rotação e previsão", () => {
  test("previsão é pura, líquida positiva e fase é legível", () => {
    const s = freshGame("plantio");
    const f = oneField(s);
    f.fatigue = 0.5; // solo cansado: mesmo assim colhe líquido positivo
    const before = JSON.stringify(s);
    const fc = harvestForecast(s, f, "cevada")!;
    expect(JSON.stringify(s)).toBe(before); // não muta nada
    expect(fc.food).toBeGreaterThan(0);
    expect(fc.netSeeds).toBeGreaterThan(0);
    expect(fc.daysToHarvest).not.toBeNull();
    expect(fc.daysToHarvest!).toBeGreaterThan(10);
    expect(fc.warnings.join(" ")).toMatch(/fadiga/i);
    expect(fieldPhase(f).id).toBe("vazio");
    f.stage = "crescendo"; f.growth = 0.5;
    expect(fieldPhase(f).id).toBe("crescendo");
    expect(fieldPhase(f).pct).toBeCloseTo(0.5, 5);
  });

  test("monocultura cansa, rotação e pousio aliviam", () => {
    const s = freshGame("rotacao");
    s.seeds = 500; s.jobs.agricultores = 8;
    const f = oneField(s);
    f.lastCropId = "trigo"; f.fatigue = 0.2; f.pest = 0;
    const msg = plantCrop(s, f.id, "trigo");
    expect(msg).toMatch(/Monocultura/);
    expect(f.fatigue).toBeGreaterThan(0.2);
    expect(f.pest).toBeGreaterThan(0);
    // rotação: outra cultura no mesmo chão descansa
    const s2 = freshGame("rotacao");
    s2.seeds = 500; s2.jobs.agricultores = 8;
    const f2 = oneField(s2);
    f2.lastCropId = "trigo"; f2.fatigue = 0.4;
    plantCrop(s2, f2.id, "cevada");
    expect(f2.fatigue).toBeLessThan(0.4);
    // pousio recupera fadiga e praga com o tempo
    const s3 = freshGame("pousio");
    const f3 = oneField(s3);
    f3.stage = "pousio"; f3.cropId = null; f3.fatigue = 0.6; f3.pest = 0.4;
    for (let i = 0; i < 30; i++) tickDay(s3);
    expect(f3.fatigue!).toBeLessThan(0.35);
    expect(f3.pest!).toBeLessThan(0.2);
  }, 60_000);

  test("ciclo completo devolve mais sementes do que semeou, mesmo com fadiga", () => {
    const s = freshGame("ciclo");
    s.seeds = 200; s.jobs.agricultores = 10; s.food = 400;
    const f = oneField(s);
    f.fatigue = 0.45;
    const fc = harvestForecast(s, f, "cevada")!;
    const seedsBefore = s.seeds;
    plantCrop(s, f.id, "cevada");
    const seedsAfterPlant = s.seeds;
    expect(seedsBefore - seedsAfterPlant).toBe(fc.seedCost);
    let days = 0;
    while (s.stats.harvests === 0 && days < 200) { tickDay(s); days++; }
    expect(s.stats.harvests).toBeGreaterThanOrEqual(1);
    // sementes de volta cobrem o custo (líquido >= 0) apesar da fadiga
    expect(s.seeds).toBeGreaterThanOrEqual(seedsAfterPlant + fc.seedCost - 2);
    expect(f.lastCropId).toBe("cevada");
  }, 60_000);
});

describe("migração de save antigo (v17 -> v18)", () => {
  test("campos novos nascem seguros sem perder etapa nem estoque", () => {
    const s = freshGame("migracao");
    const f = oneField(s);
    const raw = structuredClone(s) as GameState & Record<string, unknown>;
    raw.version = 17;
    raw.tier = 2;
    raw.gold = 777;
    delete raw.nodeStock;
    delete raw.felledTreeDays;
    delete raw.fishStock;
    const rawField = (raw.fields as unknown as Record<string, unknown>[])[0]!;
    delete rawField.fatigue;
    delete rawField.pest;
    delete rawField.lastCropId;
    expect(f.id).toBeTruthy();
    const migrated = migrateSave(raw as GameState);
    expect(migrated.version).toBe(19);
    expect(migrated.tier).toBe(2);
    expect(migrated.gold).toBe(777);
    expect(migrated.nodeStock).toEqual({});
    expect(migrated.fishStock).toBeCloseTo(0.9, 5);
    expect(typeof migrated.fields[0]!.fatigue).toBe("number");
    expect(typeof migrated.fields[0]!.pest).toBe("number");
    // e o jogo migrado continua tickando sem NaN
    tickDay(migrated);
    expect(Number.isFinite(migrated.gold)).toBe(true);
    expect(Number.isFinite(migrated.food)).toBe(true);
  });
});
