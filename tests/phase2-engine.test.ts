// Testes da fase 2 (engine/dados): clima com previsão e nevasca, rio
// vivo, famílias nomeadas, ruínas com escolha, soldados/batedores/
// ladrões, caverna por dentro, resumo da estação e migração v18→v19.
import { describe, expect, test } from "vitest";
import { BUILDINGS, CAPITAL, WORLD, buildingById, caves, distToRiver } from "../src/game/data";
import {
  PEOPLE_CAP, approval, caveExpedition, caveInterior, claimExploredPois,
  dismissSeasonSummary, dispatchScout, familyOf, harvestForecast, jobCap,
  migrateSave, newGame, patrolStrength, personById, recruitSoldiers,
  resolveEventChoice, revealAround, riverState, ruinExpedition, soldierCap,
  tickDay, tickThieves, weatherForecast,
  type GameState,
} from "./engine-under-test";

function fresh(seed = "fase2-teste"): GameState {
  const s = newGame({
    kingdomName: "Teste", kingName: "Rei Teste",
    difficulty: "normal", startPos: "aleatorio", seed, worldSize: "pequeno",
  });
  s.gold = 2000; s.wood = 2000; s.stone = 2000; s.food = 1500; s.seeds = 500;
  return s;
}
const clone = (s: GameState): GameState => structuredClone(s);
function building(s: GameState, type: string, x = CAPITAL.x + 160, y = CAPITAL.y + 120) {
  s.buildings.push({ slotId: `b-${type}-${s.buildings.length}`, type, x, y, built: 1, level: 1 });
}

describe("clima: previsão determinística, nevasca, chuva e seca", () => {
  test("previsão não consome rng e acerta as frentes futuras", () => {
    const s = fresh("previsao-coerente");
    const rngBefore = s.rng;
    const forecast = weatherForecast(s, 10);
    expect(s.rng).toBe(rngBefore);
    expect(forecast).toHaveLength(10);
    expect(forecast[0]).toMatchObject({ dayOffset: 0, weather: s.weather });
    for (const day of forecast) {
      expect(day.label.length).toBeGreaterThan(2);
      expect(day.icon.length).toBeGreaterThan(0);
    }
    // o que a previsão mostra é o que o tick entrega, dia a dia
    for (let offset = 1; offset < 10; offset++) {
      tickDay(s);
      expect(s.weather).toBe(forecast[offset]!.weather);
    }
    // mesma seed/estado, mesma previsão
    const a = fresh("previsao-coerente");
    const b = fresh("previsao-coerente");
    expect(weatherForecast(a, 7)).toEqual(weatherForecast(b, 7));
  });

  test("nevasca existe no inverno e atrasa caravana na estrada", () => {
    let sawBlizzard = false;
    for (let start = 0; start < 400 && !sawBlizzard; start += 7) {
      const s = fresh("nevasca-busca");
      s.season = 3; s.day = 0; s.totalDays = start; s.weatherDaysLeft = 1;
      sawBlizzard = weatherForecast(s, 14).some((d) => d.weather === "nevasca"
        && d.label === "Nevasca" && d.icon === "🌨️");
    }
    expect(sawBlizzard).toBe(true);

    const mk = (weather: string) => {
      const s = fresh("nevasca-caravana");
      building(s, "mercado");
      s.drawings.push({
        id: "estrada-1", kind: "estrada",
        points: [[CAPITAL.x, CAPITAL.y], [CAPITAL.x + 1000, CAPITAL.y]],
        length: 1000,
      });
      s.caravans.push({
        id: "car-1", drawingId: "estrada-1", progress: 0, cargo: 50,
        escort: true, robbed: false, name: "Caravana Teste",
      });
      s.weather = weather; s.weatherDaysLeft = 99; s.season = 3;
      tickDay(s);
      return s.caravans.find((c) => c.id === "car-1")!.progress;
    };
    expect(mk("nevasca")).toBeLessThan(mk("sol") * 0.6);
  });

  test("chuva enche reserva/cisterna e seca prolongada corta crescimento", () => {
    const rainy = fresh("chuva-cisterna");
    rainy.rainReserve = 0; rainy.water = 50; // acima do nível em que a reserva drena para a Cisterna
    rainy.weather = "chuva"; rainy.weatherDaysLeft = 99; rainy.season = 0;
    tickDay(rainy);
    expect(rainy.rainReserve).toBeGreaterThan(0);
    expect(rainy.water).toBeGreaterThan(50);

    const mkField = (dryDays: number) => {
      const s = fresh("seca-campo");
      s.jobs.agricultores = 8;
      s.weather = "sol"; s.weatherDaysLeft = 99; s.season = 0;
      s.dryDays = dryDays;
      s.fields.push({
        id: "campo-seca", name: "Campo", x: CAPITAL.x + 220, y: CAPITAL.y + 160,
        w: 120, h: 84, soil: 0.7, cropId: "trigo", stage: "crescendo",
        growth: 0.2, progress: 0, health: 1, irrigated: false,
        terrain: "planicie", level: 0, moisture: 0.2, fatigue: 0, pest: 0,
      });
      for (let d = 0; d < 5; d++) {
        s.weather = "sol"; s.weatherDaysLeft = 99;
        if (dryDays > 0) s.dryDays = dryDays + d;
        tickDay(s);
      }
      return s;
    };
    const wet = mkField(0);
    const dry = mkField(22);
    expect(dry.fields[0]!.growth).toBeLessThan(wet.fields[0]!.growth);
    const fc = harvestForecast(dry, dry.fields[0]!, "trigo")!;
    expect(fc.warnings.some((w) => w.includes("Seca"))).toBe(true);
  });
});

describe("rio vivo: nível, cheia fértil, moinho e pesca", () => {
  test("primavera com chuva enche; verão seco baixa", () => {
    const spring = fresh("rio-nivel");
    spring.season = 0; spring.day = 0; spring.weather = "chuva"; spring.dryDays = 0;
    const summer = clone(spring);
    summer.season = 1; summer.weather = "calor"; summer.dryDays = 25;
    const rSpring = riverState(spring);
    const rSummer = riverState(summer);
    expect(rSpring.level).toBeGreaterThan(rSummer.level);
    expect(rSpring.flood).toBe(true);
    expect(rSpring.level).toBeLessThanOrEqual(1.6);
    expect(rSummer.flood).toBe(false);
    expect(rSpring.flow).toBeGreaterThan(rSummer.flow);
    expect(rSpring.label).toContain("cheia");
  });

  test("cheia inunda campo baixo com dano limitado e solo fértil depois", () => {
    const s = fresh("rio-cheia-campo");
    // acha margem de rio de verdade neste mundo
    let spot: { x: number; y: number } | null = null;
    for (let dx = -900; dx <= 900 && !spot; dx += 30) {
      for (let dy = -600; dy <= 600; dy += 30) {
        const x = CAPITAL.x + dx, y = CAPITAL.y + dy;
        if (distToRiver(x, y) < 70) { spot = { x, y }; break; }
      }
    }
    expect(spot).not.toBeNull();
    s.fields.push({
      id: "campo-margem", name: "Várzea", x: spot!.x - 60, y: spot!.y - 42,
      w: 120, h: 84, soil: 0.5, cropId: "trigo", stage: "crescendo",
      growth: 0.4, progress: 0, health: 1, irrigated: false,
      terrain: "delta", level: 0, moisture: 0.5, fatigue: 0, pest: 0,
    });
    s.season = 0; s.day = 0; s.weather = "chuva"; s.weatherDaysLeft = 99; s.dryDays = 0;
    expect(riverState(s).flood).toBe(true);
    const msgs = tickDay(s);
    const f = s.fields[0]!;
    expect(f.health).toBeLessThan(1);
    expect(f.health).toBeGreaterThanOrEqual(0.35); // dano limitado
    expect(f.soil).toBeGreaterThan(0.5); // lodo fértil
    expect(f.moisture!).toBeGreaterThan(0.5);
    expect(msgs.some((m) => m.includes("Cheia do rio"))).toBe(true);
  });

  test("moinho e pesca escalam com o fluxo", () => {
    const mk = (season: number, weather: string, dryDays: number) => {
      const s = fresh("rio-moinho-pesca");
      building(s, "moinho");
      s.season = season; s.day = 0; s.weather = weather;
      s.weatherDaysLeft = 99; s.dryDays = dryDays;
      s.fields.push({
        id: "campo-rio", name: "Campo", x: CAPITAL.x + 220, y: CAPITAL.y + 160,
        w: 240, h: 168, soil: 0.8, cropId: "trigo", stage: "crescendo",
        growth: 0.5, progress: 0, health: 1, irrigated: false,
        terrain: "planicie", level: 0, moisture: 0.6, fatigue: 0, pest: 0,
      });
      return s;
    };
    const high = mk(0, "chuva", 0);
    const low = mk(1, "calor", 25);
    expect(harvestForecast(high, high.fields[0]!)!.food)
      .toBeGreaterThan(harvestForecast(low, low.fields[0]!)!.food);

    const fishFood = (s: GameState) => {
      s.jobs.pescadores = 8; s.food = 100; s.fishStock = 0.9;
      tickDay(s);
      return s.food;
    };
    expect(fishFood(clone(high))).toBeGreaterThan(fishFood(clone(low)));
  });
});

describe("famílias nomeadas sincronizadas com o pop", () => {
  test("novo jogo tem gente com família, parceiro, humor e ofício", () => {
    const s = fresh("familias-novo");
    expect(s.version).toBe(20);
    expect(s.people).toHaveLength(s.pop);
    const withPartner = s.people.find((p) => p.partnerId);
    expect(withPartner).toBeTruthy();
    expect(personById(s, withPartner!.id)?.name).toBe(withPartner!.name);
    const family = familyOf(s, withPartner!.id);
    expect(family.length).toBeGreaterThanOrEqual(2);
    expect(family.some((p) => p.id === withPartner!.partnerId)).toBe(true);
    for (const p of s.people) {
      expect(p.mood).toBeGreaterThanOrEqual(0);
      expect(p.mood).toBeLessThanOrEqual(100);
      expect(p.familyName.length).toBeGreaterThan(2);
      expect(p.job.length).toBeGreaterThan(2);
    }
  });

  test("migração v18→v19 deriva famílias/patentes sem perder o reinado", () => {
    const s = fresh("migracao-v18");
    s.pop = 80; s.soldiers = 10; s.gold = 777;
    const raw = clone(s) as unknown as Record<string, unknown>;
    raw.version = 18;
    delete raw.people; delete raw.soldierRanks; delete raw.scouts;
    delete raw.thiefEvent; delete raw.caveState; delete raw.seasonSummary;
    delete raw.seasonCounters; delete raw.poisDiscovered;
    const migrated = migrateSave(raw as unknown as GameState);
    expect(migrated.version).toBe(20);
    expect(migrated.gold).toBe(777);
    expect(migrated.people).toHaveLength(80);
    const ranks = migrated.soldierRanks;
    expect(ranks.recrutas + ranks.soldados + ranks.guardasReais).toBe(10);
    expect(migrated.caveState).toEqual({});
    expect(migrated.seasonSummary).toBeNull();
    expect(migrated.scouts).toEqual([]);
    expect(migrated.thiefEvent).toBeNull();
    // amostra com teto quando o pop passa de PEOPLE_CAP
    const big = clone(s);
    big.pop = 500;
    const rawBig = clone(big) as unknown as Record<string, unknown>;
    delete rawBig.people;
    expect(migrateSave(rawBig as unknown as GameState).people).toHaveLength(PEOPLE_CAP);
  });

  test("simulação longa: sem explosão nem extinção, amostra acompanha o pop", () => {
    const s = fresh("familias-longa");
    s.tier = 3;
    for (let i = 0; i < 8; i++) building(s, "casa", CAPITAL.x + 200 + i * 70, CAPITAL.y + 220);
    for (let i = 0; i < 3; i++) building(s, "celeiro", CAPITAL.x - 260, CAPITAL.y + 180 + i * 70);
    building(s, "praca-fonte", CAPITAL.x + 120, CAPITAL.y - 160);
    building(s, "escola", CAPITAL.x - 160, CAPITAL.y - 160);
    s.jobs.agricultores = 8; s.jobs.lenhadores = 5; s.jobs.pescadores = 4;
    s.jobs.construtores = 4; s.jobs.vaqueiros = 2;
    const startPop = s.pop;
    for (let d = 0; d < 480; d++) {
      if (d % 30 === 0) { s.food = 1400; s.water = 90; s.gold = Math.max(s.gold, 800); }
      tickDay(s);
      expect(s.people.length).toBeLessThanOrEqual(PEOPLE_CAP);
    }
    expect(s.gameOver).toBeNull();
    expect(s.pop).toBeGreaterThan(15);
    expect(s.pop).toBeLessThan(420);
    expect(s.pop).not.toBe(startPop); // a vida andou: nasceu, chegou, morreu
    if (s.pop <= PEOPLE_CAP) expect(s.people.length).toBe(s.pop);
    expect(s.people.some((p) => p.memory)).toBe(true);
    expect(s.people.some((p) => p.partnerId)).toBe(true);
  });

  test("aposentadoria, filho de ofício com escola e reclamação nomeada", () => {
    const s = fresh("familias-marcos");
    building(s, "escola", CAPITAL.x - 160, CAPITAL.y - 160);
    s.tier = 2;
    const elder = s.people[0]!;
    elder.ageYears = 61.95; elder.job = "agricultores";
    const parent = s.people.find((p) => p.id !== elder.id && p.ageYears >= 25)!;
    parent.job = "agricultores"; parent.ageYears = 40;
    const child = s.people.find((p) => p.id !== elder.id && p.id !== parent.id)!;
    child.ageYears = 15.99; child.job = "crianca";
    child.familyId = parent.familyId; child.familyName = parent.familyName;
    for (let d = 0; d < 20; d++) tickDay(s);
    const elderNow = personById(s, elder.id);
    if (elderNow) expect(elderNow.job).toBe("aposentado");
    const childNow = personById(s, child.id)!;
    expect(childNow.job).toBe("agricultores");
    expect(childNow.skillBonus).toBeGreaterThanOrEqual(0.12);

    const hungry = fresh("familias-fome");
    hungry.food = 4; hungry.requests = [];
    delete hungry.lastFoodComplaintDay;
    tickDay(hungry);
    const complaint = hungry.requests.find((r) => r.kind === "food"
      && r.text.includes("família"));
    expect(complaint).toBeTruthy();
    expect(hungry.people.some((p) => complaint!.from.includes(p.name))).toBe(true);
  });
});

describe("ruínas com escolha e batedores", () => {
  test("POI descoberto aguarda expedição; cautela rende uma vez só", () => {
    const s = fresh("ruina-expedicao");
    const poi = (WORLD.pois ?? []).find((p) =>
      ["ruina", "tumulo", "mina", "torre", "circulo"].includes(p.kind))!;
    expect(poi).toBeTruthy();
    expect(ruinExpedition(s, poi.id, "cautela")).toContain("descoberto");
    revealAround(s, poi.x, poi.y, 200);
    const goldBefore = s.gold;
    const msgs = claimExploredPois(s);
    expect(s.poisDiscovered).toContain(poi.id);
    expect(s.poisClaimed).not.toContain(poi.id);
    expect(s.gold).toBe(goldBefore); // nada se saqueia sozinho
    expect(msgs.some((m) => m.includes(poi.name))).toBe(true);
    expect(ruinExpedition(s, poi.id, "cautela")).toBeNull();
    expect(s.poisClaimed).toContain(poi.id);
    expect(s.chronicle.some((c) => c.text.includes(poi.name))).toBe(true);
    expect(ruinExpedition(s, poi.id, "ousadia")).toContain("já foi explorado");
  });

  test("batedor parte, volta com relatório e revela o alvo", () => {
    const s = fresh("batedor-relatorio");
    s.tier = 1;
    const msg = dispatchScout(s);
    expect(msg).toContain("batedor");
    expect(s.scouts).toHaveLength(1);
    const scout = s.scouts[0]!;
    expect(scout.etaDays).toBeGreaterThan(0);
    expect(["ruina", "caverna", "veio", "fronteira"]).toContain(scout.targetKind);
    const eta = scout.etaDays;
    for (let d = 0; d < eta + 2; d++) {
      s.food = Math.max(s.food, 900); s.water = 90;
      tickDay(s);
    }
    expect(s.scouts).toHaveLength(0);
    expect(s.chronicle.some((c) => c.text.includes(scout.name))).toBe(true);
  });
});

describe("soldados, construções novas, patrulha e ladrões", () => {
  test("prédios novos sem duplicar, com efeitos reais", () => {
    const ids = BUILDINGS.map((b) => b.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(buildingById("centro-treinamento")?.tier).toBe(2);
    expect(buildingById("praca-fonte")?.tier).toBe(1);
    expect(buildingById("escola")?.tier).toBe(2);
    expect(buildingById("portao-muralha")?.tier).toBe(3);
    for (const old of ["quartel", "torre", "muralha", "taverna", "hospital", "templo"]) {
      expect(ids.filter((id) => id === old)).toHaveLength(1);
    }
    const s = fresh("predios-novos");
    s.tier = 3;
    const capBefore = soldierCap(s);
    const patrolBefore = patrolStrength(s);
    const approvalBefore = approval(s).total;
    building(s, "centro-treinamento");
    building(s, "portao-muralha", CAPITAL.x + 260, CAPITAL.y + 120);
    building(s, "praca-fonte", CAPITAL.x + 120, CAPITAL.y - 160);
    building(s, "escola", CAPITAL.x - 160, CAPITAL.y - 160);
    expect(soldierCap(s)).toBeGreaterThan(capBefore);
    expect(patrolStrength(s)).toBeGreaterThan(patrolBefore);
    expect(approval(s).total).toBeGreaterThan(approvalBefore);
    expect(jobCap(s, "escribas")).toBeGreaterThanOrEqual(3);
  });

  test("recrutar consome arma da forja e gente ociosa; treino promove", () => {
    const s = fresh("recrutar-treino");
    expect(recruitSoldiers(s, 3)).toContain("Vila");
    s.tier = 2; s.pop = 100;
    building(s, "quartel");
    building(s, "centro-treinamento", CAPITAL.x + 260, CAPITAL.y + 120);
    s.jobs = {
      agricultores: 5, lenhadores: 3, mineiros: 2, construtores: 3,
      ferreiros: 0, escribas: 0, sacerdotes: 0, comerciantes: 0,
      vaqueiros: 1, pescadores: 2,
    };
    s.equipment.arco = { tier: 2, count: 5, wear: 0 };
    s.iron = 0;
    const msg = recruitSoldiers(s, 5);
    expect(msg).toContain("recrutas");
    expect(s.soldiers).toBe(5);
    expect(s.soldierRanks.recrutas).toBe(5);
    expect(s.equipment.arco.count).toBe(0); // arma entregue ao recruta
    expect(patrolStrength(s)).toBeGreaterThan(5);
    // sem arma nem barra, a forja é o gargalo
    expect(recruitSoldiers(s, 2)).toContain("armas");
    // treino diário promove recruta a soldado
    s.soldiers = 20;
    s.soldierRanks = { recrutas: 20, soldados: 0, guardasReais: 0 };
    for (let d = 0; d < 40; d++) {
      s.food = Math.max(s.food, 1200); s.water = 90;
      tickDay(s);
    }
    const r = s.soldierRanks;
    expect(r.recrutas + r.soldados + r.guardasReais).toBe(s.soldiers);
    expect(r.soldados + r.guardasReais).toBeGreaterThan(0);
  });

  test("ladrão capturado vira decisão; sucesso rouba pouco; cooldown segura", () => {
    const base = fresh("ladrao-noite");
    base.tier = 2; base.totalDays = 120; base.thiefCooldownUntil = 0;
    base.food = 600; base.gold = 600; base.pendingEvent = null;
    let caught: GameState | null = null;
    let stolen: { s: GameState; msgs: string[] } | null = null;
    for (let i = 0; i < 4000 && (!caught || !stolen); i++) {
      const s = clone(base);
      s.rng = (i * 2654435761) >>> 0;
      const msgs: string[] = [];
      tickThieves(s, msgs);
      if (s.thiefEvent?.kind === "ladrao" && !caught) caught = s;
      if (!s.thiefEvent && msgs.some((m) => m.includes("Ladrões levaram")) && !stolen) {
        stolen = { s, msgs };
      }
    }
    expect(caught).not.toBeNull();
    expect(caught!.pendingEvent?.eventId).toBe("ladrao-capturado");
    expect(caught!.thiefEvent!.choices).toHaveLength(3);
    expect(caught!.thiefCooldownUntil!).toBeGreaterThan(caught!.totalDays);
    const goldBefore = caught!.gold;
    const amount = caught!.thiefEvent!.amount;
    const answer = resolveEventChoice(caught!, 1); // multa
    expect(answer).toContain("Multa");
    expect(caught!.gold).toBe(goldBefore + amount);
    expect(caught!.thiefEvent).toBeNull();
    expect(caught!.pendingEvent).toBeNull();

    expect(stolen).not.toBeNull();
    expect(base.food - stolen!.s.food).toBeLessThanOrEqual(45 + 2 * 12);
    expect(base.gold - stolen!.s.gold).toBeLessThanOrEqual(55);
    expect(stolen!.msgs[0]).toContain("Patrulha");
  });

  test("batedor vizinho ocasional também vira decisão", () => {
    const base = fresh("batedor-vizinho");
    base.tier = 2; base.totalDays = 120; base.thiefCooldownUntil = 0;
    base.pendingEvent = null;
    let found: GameState | null = null;
    for (let i = 0; i < 6000 && !found; i++) {
      const s = clone(base);
      s.rng = (i * 2246822519) >>> 0;
      tickThieves(s, []);
      if (s.thiefEvent?.kind === "batedor-vizinho") found = s;
    }
    expect(found).not.toBeNull();
    expect(found!.pendingEvent?.eventId).toBe("batedor-vizinho");
    const answer = resolveEventChoice(found!, 0);
    expect(answer.length).toBeGreaterThan(10);
    expect(found!.thiefEvent).toBeNull();
  });
});

describe("caverna por dentro", () => {
  test("interior mostra veios/estado; expedição extrai, esfria e pode desabar", () => {
    const s = fresh("caverna-interior");
    const cave = caves()[0]!;
    const before = caveInterior(s, cave.id);
    expect(before.found).toBe(false);
    expect(before.veins.some((v) => v.ore === "diamante")).toBe(true);
    expect(caveExpedition(s, cave.id, 1)).toContain("descoberta");

    s.cavesFound.push(cave.id);
    s.tier = 3; s.jobs.mineiros = 8;
    s.equipment.picareta = { tier: 3, count: 8, wear: 0 };
    const gemsBefore = s.oreStock.ametista + s.oreStock.topazio
      + s.oreStock.rubi + s.oreStock.esmeralda + s.oreStock.diamante;
    const msg = caveExpedition(s, cave.id, 3);
    expect(msg).toContain(cave.name);
    const gemsAfter = s.oreStock.ametista + s.oreStock.topazio
      + s.oreStock.rubi + s.oreStock.esmeralda + s.oreStock.diamante;
    expect(gemsAfter).toBeGreaterThan(gemsBefore);
    expect(s.caveState[cave.id]!.depth).toBe(3);
    expect(s.caveState[cave.id]!.extracted).toBeGreaterThan(0);
    const interior = caveInterior(s, cave.id);
    expect(interior.found).toBe(true);
    expect(interior.cooldownDaysLeft).toBeGreaterThan(0);
    expect(interior.riskByDepth[3]).toBeGreaterThan(interior.riskByDepth[1]!);
    expect(caveExpedition(s, cave.id, 3)).toContain("descansar");

    // profundidade 1 antes de Cidade: gema menor, sem diamante
    const early = fresh("caverna-cedo");
    const cave2 = caves()[0]!;
    early.cavesFound.push(cave2.id);
    early.tier = 2; early.jobs.mineiros = 4;
    expect(caveExpedition(early, cave2.id, 2)).toContain("Cidade");
    caveExpedition(early, cave2.id, 1);
    expect(early.oreStock.diamante).toBe(0);
    expect(early.oreStock.ametista + early.oreStock.topazio).toBeGreaterThan(0);

    // desabamento existe, é limitado e a escolha da profundidade manda
    fresh("caverna-interior"); // reaplica o mundo de `s` (caves() é do mundo ativo)
    let collapsed: GameState | null = null;
    for (let i = 0; i < 300 && !collapsed; i++) {
      const trial = clone(s);
      trial.caveState = {};
      trial.jobs.mineiros = 8;
      trial.rng = (Math.imul(i + 1, 2654435761) ^ 0x9e3779b9) >>> 0;
      const out = caveExpedition(trial, cave.id, 3);
      if (out.includes("desabamento")) collapsed = trial;
    }
    expect(collapsed).not.toBeNull();
    expect(collapsed!.jobs.mineiros).toBeGreaterThanOrEqual(7);
  });
});

describe("resumo da estação e determinismo", () => {
  test("virar estação gera resumo completo e dispensável", () => {
    const s = fresh("resumo-estacao");
    s.day = 29; s.season = 0; s.year = 1;
    s.seasonCounters = { births: 2, arrivals: 3, deaths: 1, departures: 0, harvestedFood: 250 };
    s.seasonStats.harvests = 2;
    s.seasonStats.goldIn = 100; s.seasonStats.goldOut = 40;
    tickDay(s);
    expect(s.season).toBe(1);
    const summary = s.seasonSummary!;
    expect(summary).not.toBeNull();
    expect(summary.season).toBe("Primavera");
    expect(summary.year).toBe(1);
    expect(summary.born).toBeGreaterThanOrEqual(5);
    expect(summary.died).toBeGreaterThanOrEqual(1);
    expect(summary.harvested).toBeGreaterThanOrEqual(250);
    expect(summary.harvests).toBeGreaterThanOrEqual(2);
    expect(typeof summary.goldDelta).toBe("number");
    expect(summary.eraName.length).toBeGreaterThan(2);
    expect(summary.nextGoal.length).toBeGreaterThan(5);
    expect(summary.forecastLabel.length).toBeGreaterThan(5);
    expect(s.seasonCounters!.harvestedFood).toBe(0); // contador zerou
    dismissSeasonSummary(s);
    expect(s.seasonSummary).toBeNull();
  });

  test("mesmo estado clonado, mesmo mês de jogo", () => {
    const a = fresh("determinismo-fase2");
    a.tier = 2;
    const b = clone(a);
    for (let d = 0; d < 35; d++) { tickDay(a); tickDay(b); }
    expect(b.pop).toBe(a.pop);
    expect(b.weather).toBe(a.weather);
    expect(b.people.map((p) => `${p.name}:${p.job}`))
      .toEqual(a.people.map((p) => `${p.name}:${p.job}`));
    expect(b.soldierRanks).toEqual(a.soldierRanks);
  });
});
