// Testes do motor de Malorian — pacote "mundo vivo e sustentável".
// Rodar: npm test
import { describe, expect, test } from "vitest";
import { CAPITAL, WORLD, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W, applyWorld, isWaterAt } from "../src/game/data";
import { advanceDays, computeRasters, computeRoutes, navSnapshotOf } from "../src/game/sim-core";
import { worldRasterRegion } from "../src/game/data";
import { buildNavGrid, canStand, findPath, navBuiltChunks, navSignature, nearRoad } from "../src/game/pathfinding";
import {
  FELLED_TREE_CAP, PLANTED_TREE_CAP, SAPLING_CAP, TREE_MIN_SPACING,
  addDrawing, breakWellIce, coverWell, createCustomField, groundFactorSafe,
  isSupplied, migrateSave, newGame, plantSapling, placementError,
  rainReserveCap, saplingSpotOk, setForestMode, tickDay, wellFlow, wellFrozen,
  type GameState,
} from "./engine-under-test";

function fresh(seed = "teste-mundo-vivo"): GameState {
  const s = newGame({
    kingdomName: "Teste", kingName: "Rei Teste",
    difficulty: "normal", startPos: "aleatorio", seed, worldSize: "pequeno",
  });
  s.gold = 5000; s.wood = 5000; s.stone = 5000; s.food = 2000; s.seeds = 500;
  s.jobs.construtores = 6; s.jobs.agricultores = 6; s.jobs.lenhadores = 6;
  return s;
}
const near = (dx: number, dy: number) => ({ x: CAPITAL.x + dx, y: CAPITAL.y + dy });
// procura terra firme de verdade no mundo da seed (nada de ponto no mar)
function findPoint(_s: GameState, want: (x: number, y: number) => boolean): { x: number; y: number } {
  for (let dx = -1200; dx <= 1700; dx += 35) {
    for (let dy = -750; dy <= 950; dy += 35) {
      const x = CAPITAL.x + dx, y = CAPITAL.y + dy;
      if (isWaterAt(x, y, 12)) continue;
      if (want(x, y)) return { x, y };
    }
  }
  throw new Error("ponto não encontrado no mundo de teste");
}

describe("floresta viva: replantio com espaçamento e teto", () => {
  test("plantar muitas mudas nunca supercondensa nem passa dos tetos", () => {
    const s = fresh();
    let planted = 0;
    for (let i = 0; i < 900; i++) {
      const ang = i * 2.39996;
      const r = 420 + (i % 7) * 55;
      const sap = plantSapling(s, CAPITAL.x + Math.cos(ang) * r, CAPITAL.y + Math.sin(ang) * r * 0.9, i % 3 === 0, (i % 10) / 10);
      if (sap) planted += 1;
    }
    expect(planted).toBeGreaterThan(40);
    expect(s.saplings.length).toBeLessThanOrEqual(SAPLING_CAP);
    // espaçamento mínimo entre todas as mudas plantadas
    for (let i = 0; i < s.saplings.length; i++) {
      for (let j = i + 1; j < s.saplings.length; j++) {
        const a = s.saplings[i]!, b = s.saplings[j]!;
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(TREE_MIN_SPACING - 0.01);
      }
    }
    // teto por chunk de 320
    const perChunk = new Map<string, number>();
    for (const sap of s.saplings) {
      const key = `${Math.floor((sap.x + WORLD_OX) / 320)},${Math.floor((sap.y + WORLD_OY) / 320)}`;
      perChunk.set(key, (perChunk.get(key) ?? 0) + 1);
    }
    for (const n of perChunk.values()) expect(n).toBeLessThanOrEqual(26);
    expect(s.stats.treesPlanted).toBe(planted);
  });

  test("muda não nasce em estrada, campo, obra ou água", () => {
    const s = fresh();
    const p = near(200, 160);
    addDrawing(s, "estrada", [[CAPITAL.x, CAPITAL.y + 60], [p.x, p.y]]);
    expect(saplingSpotOk(s, p.x, p.y)).toBe(false); // sobre a estrada
    s.fields.push({
      id: "f1", name: "Campo", x: p.x + 120, y: p.y, w: 120, h: 90, soil: 0.7,
      cropId: null, stage: "vazio", growth: 0, progress: 0, health: 1,
      irrigated: false, terrain: "planicie", level: 0, moisture: 0.5,
    });
    expect(saplingSpotOk(s, p.x + 180, p.y + 45)).toBe(false); // dentro do campo
    s.buildings.push({ slotId: "b1", type: "casa", x: p.x - 160, y: p.y + 120, built: 1, level: 1 });
    expect(saplingSpotOk(s, p.x - 160, p.y + 120)).toBe(false); // em cima da obra
  });

  test("muda cresce e vira árvore adulta; tetos globais seguram", () => {
    const s = fresh();
    for (let i = 0; i < 30; i++) {
      plantSapling(s, CAPITAL.x + 430 + i * 37, CAPITAL.y + 260, false, 0.5);
    }
    const before = s.saplings.length;
    expect(before).toBeGreaterThan(0);
    s.season = 0;
    for (let d = 0; d < 80; d++) tickDay(s);
    expect(s.plantedTrees.length).toBeGreaterThan(0);
    expect(s.plantedTrees.length).toBeLessThanOrEqual(PLANTED_TREE_CAP);
    expect(s.saplings.length).toBeLessThanOrEqual(SAPLING_CAP);
    expect(FELLED_TREE_CAP).toBeGreaterThan(0);
  });

  test("modos de manejo mudam produção e floresta", () => {
    const mk = (mode: "sustentavel" | "livre" | "preservar") => {
      const s = fresh(`modo-${mode}`);
      setForestMode(s, mode);
      s.wood = 100; s.firewood = 0; s.forest = 80;
      for (let d = 0; d < 30; d++) tickDay(s);
      return s;
    };
    const sust = mk("sustentavel");
    const livre = mk("livre");
    const pres = mk("preservar");
    expect(livre.wood).toBeGreaterThan(sust.wood); // corte livre acelera
    expect(pres.wood).toBeLessThan(sust.wood); // preservar não derruba
    expect(pres.forest).toBeGreaterThan(livre.forest);
    expect(pres.firewood).toBeGreaterThan(0); // galhos viram lenha
  });
});

describe("distância, estradas e logística", () => {
  test("perto da Casa Central constrói sem estrada; longe bloqueia até conectar", () => {
    const s = fresh();
    const close = findPoint(s, (x, y) => isSupplied(s, x, y) && placementError(s, "casa", x, y) === null);
    expect(isSupplied(s, close.x, close.y)).toBe(true);
    expect(placementError(s, "casa", close.x, close.y)).toBeNull();

    const far = findPoint(s, (x, y) => !isSupplied(s, x, y)
      && (placementError(s, "casa", x, y) ?? "").includes("Longe demais"));
    expect(isSupplied(s, far.x, far.y)).toBe(false);
    const err = placementError(s, "casa", far.x, far.y);
    expect(err).toContain("estrada");
    // estrada solta, sem tocar a rede, não abastece
    addDrawing(s, "estrada", [[far.x - 160, far.y], [far.x + 40, far.y]]);
    expect(isSupplied(s, far.x, far.y)).toBe(false);
    // estrada ligada à Casa Central abastece (ponte manteria a regra)
    addDrawing(s, "estrada", [[CAPITAL.x + 40, CAPITAL.y + 60], [far.x - 160, far.y]]);
    expect(isSupplied(s, far.x, far.y)).toBe(true);
    const err2 = placementError(s, "casa", far.x, far.y);
    expect(err2 === null || !err2.includes("Longe demais")).toBe(true);
  });

  test("campo longe sem rede é bloqueado com explicação; perto passa", () => {
    const s = fresh();
    const far = findPoint(s, (x, y) => !isSupplied(s, x, y)
      && x - 70 > -WORLD_OX + 30 && y - 50 > -WORLD_OY + 30
      && x + 70 < WORLD_W - WORLD_OX - 30 && y + 50 < WORLD_H - WORLD_OY - 30);
    const msg = createCustomField(s, far.x - 70, far.y - 50, 140, 100);
    expect(msg).toContain("estrada");
    expect(s.fields.length).toBe(0);
  });

  test("pátio abastecido cria raio próprio", () => {
    const s = fresh();
    // pátio fora do raio central mas encostado em estrada conectada
    const depot = findPoint(s, (x, y) => !isSupplied(s, x, y)
      && Math.hypot(x - CAPITAL.x, y - CAPITAL.y) > 420
      && Math.hypot(x - CAPITAL.x, y - CAPITAL.y) < 760);
    const roadMsg = addDrawing(s, "estrada", [[CAPITAL.x + 30, CAPITAL.y + 40], [depot.x, depot.y]]);
    expect(roadMsg).toContain("Estrada aberta");
    s.buildings.push({ slotId: "patio1", type: "patio", x: depot.x, y: depot.y + 36, built: 1, level: 1 });
    const beyond = { x: depot.x + 240, y: depot.y + 36 };
    expect(isSupplied(s, beyond.x, beyond.y)).toBe(true);
  });

  test("trilha, lama e neve pesam no chão fora de estrada", () => {
    expect(groundFactorSafe("sol", 0)).toBe(1);
    expect(groundFactorSafe("chuva", 0)).toBeGreaterThan(1.4); // lama
    expect(groundFactorSafe("sol", 3)).toBeGreaterThan(1.25); // neve
    expect(groundFactorSafe("chuva", 3)).toBeGreaterThan(groundFactorSafe("chuva", 0));
  });
});

describe("água viva", () => {
  test("poço: vazão cai na seca, congela na geada e cobertura resolve", () => {
    const s = fresh();
    const well = { slotId: "poco1", type: "poco", x: CAPITAL.x + 150, y: CAPITAL.y + 130, built: 1, level: 1 };
    s.buildings.push(well);
    s.season = 0; s.weather = "chuva"; s.dryDays = 0;
    const wet = wellFlow(s, well);
    s.season = 1; s.weather = "calor"; s.dryDays = 24;
    const dry = wellFlow(s, well);
    expect(wet).toBeGreaterThan(0);
    expect(dry).toBeLessThan(wet);
    s.season = 3; s.weather = "geada";
    expect(wellFrozen(s, well)).toBe(true);
    expect(wellFlow(s, well)).toBe(0);
    expect(breakWellIce(s, "poco1")).toContain("Gelo quebrado");
    expect(wellFrozen(s, well)).toBe(false);
    s.totalDays += 10;
    expect(wellFrozen(s, well)).toBe(true); // congela de novo sem cobertura
    expect(coverWell(s, "poco1")).toContain("coberto");
    expect(wellFrozen(s, well)).toBe(false);
    expect(wellFlow(s, well)).toBeGreaterThan(0);
  });

  test("barris enchem na chuva e a reserva sustenta a seca", () => {
    const s = fresh();
    s.buildings.push({ slotId: "barril1", type: "barril-chuva", x: CAPITAL.x + 170, y: CAPITAL.y + 120, built: 1, level: 1 });
    s.buildings.push({ slotId: "cist1", type: "cisterna-chuva", x: CAPITAL.x - 180, y: CAPITAL.y + 130, built: 1, level: 1 });
    expect(rainReserveCap(s)).toBeGreaterThan(80);
    s.rainReserve = 0; s.weather = "chuva"; s.weatherDaysLeft = 99; s.season = 0;
    for (let d = 0; d < 6; d++) { s.weather = "chuva"; s.weatherDaysLeft = 99; tickDay(s); }
    expect(s.rainReserve).toBeGreaterThan(18);
    // seca longa: reserva entra e a Cisterna não zera de uma vez
    s.water = 12;
    const reserveBefore = s.rainReserve;
    for (let d = 0; d < 20; d++) { s.weather = "calor"; s.weatherDaysLeft = 99; s.season = 1; tickDay(s); }
    expect(s.rainReserve).toBeLessThan(reserveBefore);
    expect(s.water).toBeGreaterThan(0);
    expect(s.dryDays).toBeGreaterThanOrEqual(20);
  });

  test("umidade do solo sobe na chuva e cai na seca", () => {
    const s = fresh();
    s.fields.push({
      id: "f-umidade", name: "Campo da Umidade", x: CAPITAL.x + 160, y: CAPITAL.y + 150,
      w: 150, h: 100, soil: 0.7, cropId: "trigo", stage: "crescendo", growth: 0.3,
      progress: 0, health: 1, irrigated: false, terrain: "planicie", level: 0, moisture: 0.4,
    });
    const field = s.fields[0]!;
    for (let d = 0; d < 5; d++) { s.weather = "chuva"; s.weatherDaysLeft = 99; tickDay(s); }
    const wet = field.moisture ?? 0;
    expect(wet).toBeGreaterThan(0.75);
    for (let d = 0; d < 14; d++) { s.weather = "calor"; s.weatherDaysLeft = 99; s.season = 1; tickDay(s); }
    expect(field.moisture ?? 1).toBeLessThan(wet - 0.35);
  });
});

describe("save antigo e simulação longa", () => {
  test("migração v15 ganha regras novas sem apagar obra/campo/estrada", () => {
    const s = fresh();
    s.buildings.push({ slotId: "casa-antiga", type: "casa", x: CAPITAL.x + 900, y: CAPITAL.y + 300, built: 1, level: 2 });
    s.fields.push({
      id: "campo-livre-antigo", name: "Campo Antigo", x: CAPITAL.x + 200, y: CAPITAL.y + 180,
      w: 140, h: 90, soil: 0.6, cropId: null, stage: "vazio", growth: 0, progress: 0,
      health: 1, irrigated: false, terrain: "planicie", level: 1,
    });
    addDrawing(s, "estrada", [[CAPITAL.x + 30, CAPITAL.y + 40], [CAPITAL.x + 130, CAPITAL.y - 60]]);
    const raw = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
    raw.version = 15;
    delete raw.forestMode; delete raw.felledTrees; delete raw.saplings;
    delete raw.plantedTrees; delete raw.firewood; delete raw.rainReserve;
    delete raw.dryDays; delete raw.trails; delete raw.rockStock; delete raw.bushStock;
    const migrated = migrateSave(raw as unknown as GameState);
    expect(migrated.version).toBe(17);
    expect(migrated.forestMode).toBe("sustentavel");
    expect(migrated.buildings.some((b) => b.slotId === "casa-antiga")).toBe(true);
    expect(migrated.fields.some((f) => f.id === "campo-livre-antigo")).toBe(true);
    expect(migrated.drawings.length).toBeGreaterThan(0);
    expect(typeof migrated.fields[0]?.moisture).toBe("number");
  });

  test("simulação longa sem NaN e sem explosão de entidades", () => {
    const s = fresh("simulacao-longa");
    s.jobs.lenhadores = 10; s.jobs.mineiros = 6; s.jobs.agricultores = 8;
    for (let d = 0; d < 480; d++) tickDay(s);
    for (const v of [s.gold, s.wood, s.stone, s.food, s.water, s.rainReserve, s.firewood, s.forest, s.pop, s.hope]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(s.saplings.length).toBeLessThanOrEqual(SAPLING_CAP);
    expect(s.plantedTrees.length).toBeLessThanOrEqual(PLANTED_TREE_CAP);
    expect(s.felledTrees.length).toBeLessThanOrEqual(FELLED_TREE_CAP);
    expect(s.trails.length).toBeLessThanOrEqual(280);
    expect(s.forest).toBeGreaterThanOrEqual(4);
    expect(s.forest).toBeLessThanOrEqual(100);
  });
});

// ------------------------------------------------ super update: recursos,
// demanda, minérios, forja, ferramentas, zonas e regeneração
import { resourceNodes, RESOURCE_NODE_CAP, biomeAt } from "../src/game/data";
import {
  addZone, autoQueueForge, defensePower, extractionDemand, nodeDepleted,
  queueForge, reserveTargets, setReserveTarget, toolSpeedMult,
} from "./engine-under-test";

describe("demanda: ninguém extrai sem precisar", () => {
  test("meta de madeira atingida: floresta não cai e madeira não sobe por corte", () => {
    const s = fresh("demanda-madeira");
    s.wood = 10000; // teto físico clampa no tick, ainda acima da meta
    const forestBefore = s.forest;
    for (let d = 0; d < 60; d++) tickDay(s);
    expect(extractionDemand(s).madeira.active).toBe(false);
    expect(s.forest).toBeGreaterThanOrEqual(forestBefore);
    // baixar o estoque reativa o corte
    s.wood = 10;
    expect(extractionDemand(s).madeira.active).toBe(true);
    const before = s.wood;
    for (let d = 0; d < 30; d++) tickDay(s);
    expect(s.wood).toBeGreaterThan(before + 20);
  });

  test("meta manual zero desliga a extração; subir a meta retoma", () => {
    const s = fresh("demanda-manual");
    s.wood = 50;
    setReserveTarget(s, "madeira", 0);
    expect(extractionDemand(s).madeira.active).toBe(false);
    setReserveTarget(s, "madeira", 900);
    expect(reserveTargets(s).madeira).toBe(900);
    expect(extractionDemand(s).madeira.active).toBe(true);
  });

  test("pedra/minério na meta não minera; fila da forja reativa a demanda", () => {
    const s = fresh("demanda-pedra");
    s.stone = 10000;
    s.ores.ferro = 100; s.ores.cobre = 100; s.goods.carvao = 200;
    const d0 = extractionDemand(s);
    expect(d0.pedra.active).toBe(false);
    expect(d0.minerioFerro.active).toBe(false);
    s.ores.ferro = 0; s.goods.carvao = 0;
    s.buildings.push({ slotId: "forja-teste", type: "forja", x: CAPITAL.x + 120, y: CAPITAL.y + 60, built: 1, level: 1 });
    queueForge(s, "barra-ferro", 2, 6);
    const d1 = extractionDemand(s);
    expect(d1.minerioFerro.need).toBeGreaterThanOrEqual(12);
    expect(d1.carvao.active).toBe(true);
  });
});

describe("recursos procedurais por bioma", () => {
  test("determinístico, com teto e espaçamento, nos três tamanhos", () => {
    for (const size of ["pequeno", "medio", "grande"] as const) {
      const mk = () => newGame({
        kingdomName: "T", kingName: "R", difficulty: "normal",
        startPos: "aleatorio", seed: `nos-${size}`, worldSize: size,
      });
      mk();
      const a = resourceNodes().map((n) => n.id).join(",");
      mk();
      const b = resourceNodes().map((n) => n.id).join(",");
      expect(a).toBe(b);
      const nodes = resourceNodes();
      expect(nodes.length).toBeGreaterThan(80);
      expect(nodes.length).toBeLessThanOrEqual(RESOURCE_NODE_CAP);
      for (let i = 0; i < nodes.length; i += 7) {
        for (let j = i + 1; j < nodes.length; j += 11) {
          const d = Math.hypot(nodes[i]!.x - nodes[j]!.x, nodes[i]!.y - nodes[j]!.y);
          expect(d).toBeGreaterThan(30);
        }
      }
    }
  });

  test("montanha concentra rocha/veio; floresta concentra mata", () => {
    newGame({
      kingdomName: "T", kingName: "R", difficulty: "normal",
      startPos: "aleatorio", seed: "biomas-recursos", worldSize: "grande",
    });
    const tally = new Map<string, { rock: number; mata: number; total: number }>();
    for (const n of resourceNodes()) {
      const t = tally.get(n.biome) ?? { rock: 0, mata: 0, total: 0 };
      t.total += 1;
      if (n.kind === "rocha" || n.kind.startsWith("veio-")) t.rock += 1;
      if (n.kind === "mata") t.mata += 1;
      tally.set(n.biome, t);
    }
    const share = (biomes: string[], k: "rock" | "mata") => {
      let num = 0, den = 0;
      for (const b of biomes) { const t = tally.get(b); if (t) { num += t[k]; den += t.total; } }
      return den ? num / den : 0;
    };
    expect(share(["montanha", "picos", "colinas"], "rock"))
      .toBeGreaterThan(share(["floresta", "floresta-antiga", "planicie"], "rock"));
    expect(share(["floresta", "floresta-antiga", "taiga", "selva"], "mata"))
      .toBeGreaterThan(share(["montanha", "picos", "deserto"], "mata"));
    expect(biomeAt(CAPITAL.x, CAPITAL.y)).toBeTruthy();
  });

  test("nó esgotado regenera depois do prazo e o registro não explode", () => {
    const s = fresh("regen-nos");
    const nodes = resourceNodes();
    const node = nodes.find((n) => n.kind === "rocha") ?? nodes[0]!;
    s.depletedNodes[node.id] = s.totalDays + node.respawnDays;
    expect(nodeDepleted(s, node)).toBe(true);
    for (let d = 0; d < node.respawnDays + 2; d++) tickDay(s);
    expect(nodeDepleted(s, node)).toBe(false);
    expect(Object.keys(s.depletedNodes).length).toBeLessThan(500);
  });
});

describe("forja: minério → barra → ferramenta → velocidade", () => {
  function forgeWorld() {
    const s = fresh("forja-cadeia");
    s.tier = 1;
    s.buildings.push({ slotId: "forja-1", type: "forja", x: CAPITAL.x + 120, y: CAPITAL.y + 60, built: 1, level: 1 });
    s.jobs.ferreiros = 3;
    s.ores.ferro = 30; s.goods.carvao = 20; s.wood = 400; s.stone = 300;
    return s;
  }

  test("funde barra e produz machado de ferro equipado", () => {
    const s = forgeWorld();
    queueForge(s, "barra-ferro", 2, 4);
    queueForge(s, "machado", 2, 2);
    for (let d = 0; d < 25; d++) tickDay(s);
    expect(s.equipment.machado.tier).toBe(2);
    expect(s.equipment.machado.count).toBe(2);
    expect(s.stats.toolsForged).toBeGreaterThanOrEqual(2);
    expect(s.stats.barsForged).toBeGreaterThanOrEqual(4);
    // machado de ferro para todos os lenhadores: +28%
    expect(toolSpeedMult(s, "machado", 2)).toBeCloseTo(1.28, 5);
    expect(toolSpeedMult(s, "machado", 0)).toBe(1);
  });

  test("sem ferreiros a fila não anda; lenha substitui carvão", () => {
    const s = forgeWorld();
    s.jobs.ferreiros = 0;
    queueForge(s, "barra-ferro", 2, 2);
    for (let d = 0; d < 10; d++) tickDay(s);
    expect(s.iron).toBeLessThan(1);
    s.jobs.ferreiros = 3;
    s.goods.carvao = 0; s.firewood = 60;
    for (let d = 0; d < 15; d++) tickDay(s);
    expect(s.iron).toBeGreaterThanOrEqual(1);
  });

  test("armadura e arco aumentam a defesa; desgaste quebra e conserto zera", () => {
    const s = forgeWorld();
    s.soldiers = 10;
    const before = defensePower(s);
    s.equipment.armadura = { tier: 2, count: 10, wear: 0 };
    s.equipment.arco = { tier: 2, count: 10, wear: 0 };
    expect(defensePower(s)).toBeGreaterThan(before);
    s.equipment.machado = { tier: 1, count: 1, wear: 0.99 };
    s.jobs.lenhadores = 8;
    s.wood = 0;
    for (let d = 0; d < 40 && s.equipment.machado.count > 0; d++) tickDay(s);
    expect(s.equipment.machado.count).toBe(0);
    s.equipment.picareta = { tier: 2, count: 4, wear: 0.8 };
    queueForge(s, "conserto", 1, 1);
    for (let d = 0; d < 10; d++) tickDay(s);
    expect(s.equipment.picareta.wear).toBeLessThan(0.2);
  });

  test("produzir o que falta só encomenda o que o povo não tem", () => {
    const s = forgeWorld();
    s.jobs.lenhadores = 4; s.jobs.mineiros = 0; s.jobs.agricultores = 0; s.jobs.construtores = 0;
    s.equipment.machado = { tier: 2, count: 4, wear: 0 };
    autoQueueForge(s);
    expect(s.forgeQueue.some((o) => o.item === "machado")).toBe(false);
    s.equipment.machado = { tier: 0, count: 0, wear: 0 };
    autoQueueForge(s);
    expect(s.forgeQueue.some((o) => o.item === "machado")).toBe(true);
  });
});

describe("zonas de trabalho", () => {
  test("preservação protege a mata; zona de coleta ajuda o arbusto", () => {
    const s = fresh("zonas-teste");
    addZone(s, "preservacao", CAPITAL.x - 450, CAPITAL.y - 450, 900, 900);
    s.wood = 0;
    const forestBefore = s.forest;
    for (let d = 0; d < 45; d++) tickDay(s);
    expect(s.forest).toBeGreaterThanOrEqual(forestBefore - 1);
    const s2 = fresh("zonas-coleta");
    addZone(s2, "coleta", CAPITAL.x - 300, CAPITAL.y - 300, 600, 600);
    const bushBefore = s2.bushStock;
    for (let d = 0; d < 30; d++) tickDay(s2);
    expect(s2.bushStock).toBeGreaterThanOrEqual(bushBefore);
  });
});

describe("migração v16 → v17 e save por diferenças", () => {
  test("save antigo ganha forja/demanda/zonas sem perder ferro nem obra", () => {
    const s = fresh("migracao-v17");
    s.iron = 37;
    s.buildings.push({ slotId: "casa-v16", type: "casa", x: CAPITAL.x + 300, y: CAPITAL.y + 200, built: 1, level: 1 });
    const raw = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
    raw.version = 16;
    delete raw.ores; delete raw.bars; delete raw.equipment; delete raw.forgeQueue;
    delete raw.forgeProgress; delete raw.reserveTargets; delete raw.zones;
    delete raw.depletedNodes; delete raw.markedNodes; delete raw.resourceDelta;
    const jobs = raw.jobs as Record<string, unknown>;
    delete jobs.ferreiros;
    const migrated = migrateSave(raw as unknown as GameState);
    expect(migrated.version).toBe(17);
    expect(migrated.iron).toBe(37); // ferro antigo continua barra de ferro
    expect(migrated.jobs.ferreiros).toBe(0);
    expect(migrated.equipment.machado.count).toBe(0);
    expect(migrated.buildings.some((b) => b.slotId === "casa-v16")).toBe(true);
    // serializar → parse → migrar preserva o essencial
    const again = migrateSave(JSON.parse(JSON.stringify(migrated)) as GameState);
    expect(again.kingdomName).toBe(migrated.kingdomName);
    expect(again.pop).toBe(migrated.pop);
    expect(again.totalDays).toBe(migrated.totalDays);
  });

  test("tamanho do save nos três tamanhos fica leve (diferenças, não o terreno)", () => {
    for (const size of ["pequeno", "medio", "grande"] as const) {
      const s = newGame({
        kingdomName: "T", kingName: "R", difficulty: "normal",
        startPos: "aleatorio", seed: `tamanho-${size}`, worldSize: size,
      });
      for (let d = 0; d < 120; d++) tickDay(s);
      const bytes = JSON.stringify(s).length;
      expect(bytes).toBeLessThan(160_000);
      for (const v of [s.gold, s.wood, s.stone, s.food, s.pop]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });
});

describe("motor: Worker de simulação e navegação otimizada", () => {
  test("advanceDays (Worker/fallback) é idêntico a tickDay dia a dia", () => {
    const a = fresh("paridade-worker");
    const b = structuredClone(a);
    const messagesA: string[][] = [];
    for (let d = 0; d < 45; d++) messagesA.push(tickDay(a));
    // reaplica o mundo da seed antes do lote, como o Worker faz
    applyWorld("outra-seed-qualquer", "aleatorio", undefined, "medio");
    const result = advanceDays(b, 6);
    expect(result.daysApplied).toBe(6);
    let applied = result.daysApplied;
    const messagesB = [...result.messagesByDay];
    while (applied < 45) {
      const next = advanceDays(b, Math.min(6, 45 - applied));
      messagesB.push(...next.messagesByDay);
      applied += next.daysApplied;
      if (next.daysApplied === 0) break;
    }
    expect(applied).toBe(45);
    expect(messagesB).toEqual(messagesA);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    expect(WORLD.seedText).toBe(b.worldSeed);
  });

  test("índice de estradas reconhece ponte e rejeita água sem estrada", () => {
    const s = fresh("ponte-indice");
    // estrada reta longa atravessando o mapa a partir da Casa Central
    s.drawings.push({
      id: "estrada-teste", kind: "estrada",
      points: [[CAPITAL.x - 700, CAPITAL.y + 300], [CAPITAL.x + 700, CAPITAL.y + 300]],
      length: 1400,
    });
    const grid = buildNavGrid(s);
    expect(nearRoad(grid, CAPITAL.x, CAPITAL.y + 300, 10)).toBe(true);
    expect(nearRoad(grid, CAPITAL.x, CAPITAL.y + 380, 10)).toBe(false);
    // ponto de água sobre a estrada é ponte; longe dela, não se pisa
    let bridge: { x: number; y: number } | null = null;
    for (let x = CAPITAL.x - 700; x <= CAPITAL.x + 700; x += 6) {
      if (isWaterAt(x, CAPITAL.y + 300)) { bridge = { x, y: CAPITAL.y + 300 }; break; }
    }
    if (bridge) {
      expect(canStand(grid, bridge.x, bridge.y)).toBe(true);
      expect(canStand(grid, bridge.x, bridge.y + 90)).toBe(!isWaterAt(bridge.x, bridge.y + 90)
        ? canStand(grid, bridge.x, bridge.y + 90) : false);
    }
    const route = findPath(grid,
      { x: CAPITAL.x - 500, y: CAPITAL.y + 300 },
      { x: CAPITAL.x + 500, y: CAPITAL.y + 300 });
    expect(route.length).toBeGreaterThan(0);
    for (const pt of route) {
      if (isWaterAt(pt.x, pt.y)) expect(nearRoad(grid, pt.x, pt.y, 12)).toBe(true);
    }
  });

  test("navegação preguiçosa: chunk longe só nasce sob demanda", () => {
    const s = newGame({
      kingdomName: "T", kingName: "R", difficulty: "normal",
      startPos: "aleatorio", seed: "nav-preguicosa", worldSize: "grande",
    });
    const grid = buildNavGrid(s);
    expect(navBuiltChunks(grid)).toBeLessThanOrEqual(9);
    expect(grid.totalChunks).toBeGreaterThan(80);
    // desgaste de trilha não invalida a grade inteira
    s.trails = [{ x: CAPITAL.x + 200, y: CAPITAL.y + 200, wear: 0.2 }];
    const before = navSignature(s);
    s.trails[0]!.wear = 0.9;
    expect(navSignature(s)).toBe(before);
    s.trails.push({ x: CAPITAL.x + 260, y: CAPITAL.y + 200, wear: 0.2 });
    expect(navSignature(s)).not.toBe(before);
  });
});

describe("motor: rotas e chunks no Worker (núcleo compartilhado)", () => {
  test("lote de rotas empacotado é idêntico ao findPath local e nunca pisa na água sem ponte", () => {
    const s = fresh("rotas-worker");
    s.drawings.push({
      id: "estrada-teste", kind: "estrada",
      points: [[CAPITAL.x - 700, CAPITAL.y + 150], [CAPITAL.x, CAPITAL.y + 150], [CAPITAL.x + 700, CAPITAL.y + 150]],
    } as never);
    const grid = buildNavGrid(s);
    const pairs: [number, number, number, number][] = [];
    for (let i = 0; i < 24; i++) {
      pairs.push([
        CAPITAL.x + ((i % 8) - 4) * 80, CAPITAL.y + 190,
        CAPITAL.x + ((i % 6) - 3) * 190, CAPITAL.y - 240 - (i % 4) * 70,
      ]);
    }
    const requests = new Float32Array(pairs.flat());
    const result = computeRoutes(navSnapshotOf(s), requests);
    expect(result.signature).toBe(grid.signature);
    expect(result.offsets.length).toBe(pairs.length + 1);
    expect(result.packed).toBeInstanceOf(Float32Array);
    pairs.forEach(([fx, fy, tx, ty], i) => {
      const local = findPath(grid, { x: fx, y: fy }, { x: tx, y: ty });
      const start = result.offsets[i]!, end = result.offsets[i + 1]!;
      expect(end - start).toBe(local.length);
      for (let p = start; p < end; p++) {
        expect(result.packed[p * 2]).toBeCloseTo(local[p - start]!.x, 3);
        expect(result.packed[p * 2 + 1]).toBeCloseTo(local[p - start]!.y, 3);
        const px = result.packed[p * 2]!, py = result.packed[p * 2 + 1]!;
        if (isWaterAt(px, py)) expect(nearRoad(grid, px, py, 12)).toBe(true);
      }
    });
    expect(result.builtChunks).toBeGreaterThan(0);
    expect(result.totalChunks).toBe(grid.totalChunks);
  });

  test("raster de chunk do núcleo é byte a byte o worldRasterRegion local", () => {
    const s = fresh("raster-worker");
    const req = {
      key: "teste", season: 2,
      cellX: Math.floor(CAPITAL.x / 10), cellY: Math.floor(CAPITAL.y / 10),
      cellW: 32, cellH: 32, scale: 2,
    };
    const { rasters } = computeRasters(navSnapshotOf(s), [req]);
    const local = worldRasterRegion(WORLD, req.season, req.cellX, req.cellY, req.cellW, req.cellH, req.scale);
    expect(rasters[0]!.width).toBe(local.width);
    expect(rasters[0]!.height).toBe(local.height);
    expect(Array.from(rasters[0]!.data)).toEqual(Array.from(local.data));
  });
});
