// Testes da cadeia de progressão, dos 15 minérios, das cavernas e das
// construções novas (galpão da fazenda, joalheria, estábulo, fundição).
// Rodar: npm test
import { describe, expect, test } from "vitest";
import {
  BUILDINGS, ORE_DEFS, RESOURCE_NODE_LABELS, buildingById, caves,
  generateWorld, oreDef, resourceNodes, suggestKingName, suggestKingdomName,
  type OreId,
} from "../src/game/data";
import {
  creditOre, discoverCaves, jobCap, migrateSave, newGame, oreGateNote,
  progressionState, queueForge, sellOre, storageCap, tickDay, toggleMarkNode,
  type GameState,
} from "./engine-under-test";

function fresh(seed = "teste-progressao"): GameState {
  const s = newGame({
    kingdomName: "Teste", kingName: "Rei Teste",
    difficulty: "normal", startPos: "aleatorio", seed, worldSize: "pequeno",
  });
  s.gold = 5000; s.wood = 5000; s.stone = 5000; s.food = 2000; s.seeds = 500;
  return s;
}
const clone = (s: GameState): GameState =>
  JSON.parse(JSON.stringify(s)) as GameState;

describe("15 minérios: definições e cores reais", () => {
  test("são 15, na ordem oficial, com cores distintas e rótulo de veio", () => {
    expect(ORE_DEFS.map((d) => d.id)).toEqual([
      "carvao", "cobre", "estanho", "ferro", "chumbo", "zinco", "niquel",
      "prata", "ouro", "platina", "ametista", "topazio", "rubi",
      "esmeralda", "diamante",
    ]);
    expect(new Set(ORE_DEFS.map((d) => d.color)).size).toBe(15);
    expect(new Set(ORE_DEFS.map((d) => d.accent)).size).toBe(15);
    for (const def of ORE_DEFS) {
      const label = RESOURCE_NODE_LABELS[`veio-${def.id}`];
      expect(label).toBeDefined();
      expect(label.color).toBe(def.color);
      expect(oreDef(def.id)).toBe(def);
      expect(def.price).toBeGreaterThan(0);
      expect(def.minTier).toBeGreaterThanOrEqual(0);
      expect(def.minTier).toBeLessThanOrEqual(5);
    }
    // cores reconhecíveis pedidas pelo Richard
    expect(oreDef("carvao").color).toBe("#23201d");
    expect(oreDef("cobre").accent).toBe("#43b3a2"); // oxidação verde
    expect(oreDef("ouro").color).toBe("#f2c230");
    expect(oreDef("esmeralda").color).toBe("#0fa968");
    expect(oreDef("diamante").price).toBe(120);
    expect(oreDef("diamante").minTier).toBe(3);
    expect(RESOURCE_NODE_LABELS.rocha).toBeDefined();
    expect(RESOURCE_NODE_LABELS.mata).toBeDefined();
    expect("veio-gemas" in RESOURCE_NODE_LABELS).toBe(false);
  });
});

describe("distribuição procedural por seed", () => {
  const seeds = ["alfa", "bravo", "charlie", "delta-7", "eco"];
  test("esmeralda só montanha/picos; diamante só com caveId; comuns perto de casa", () => {
    for (const seed of seeds) {
      const world = generateWorld(seed, "aleatorio", undefined, "pequeno");
      const nodes = resourceNodes(world);
      expect(nodes.length).toBeLessThanOrEqual(1100);
      for (const n of nodes) {
        expect(n.kind).not.toBe("veio-gemas" as never);
        if (n.ore === "esmeralda") {
          expect(["montanha", "picos-gelados"]).toContain(n.biome);
        }
        if (n.ore === "diamante") {
          expect(n.caveId).toBeTruthy();
          expect(n.kind).toBe("veio-diamante");
        }
        if (n.caveId) expect(["diamante", "esmeralda", "rubi"]).toContain(n.ore);
        // perto da Casa Central só minério comum
        const distHome = Math.hypot(n.x - world.start.x, n.y - world.start.y);
        if (n.ore && distHome < 330) {
          expect(oreDef(n.ore).rarity).toBe("comum");
        }
      }
      const commonNear = nodes.filter((n) =>
        n.ore && oreDef(n.ore).rarity === "comum"
        && Math.hypot(n.x - world.start.x, n.y - world.start.y) < 380);
      expect(commonNear.length).toBeGreaterThanOrEqual(2);
      // diamante existe (nas cavernas) e esmeralda existe (montanha)
      expect(nodes.some((n) => n.ore === "diamante")).toBe(true);
      expect(nodes.some((n) => n.ore === "esmeralda")).toBe(true);
    }
  });

  test("determinismo: mesma seed, mesmos nós e cavernas", () => {
    const a = generateWorld("determinista", "aleatorio", undefined, "pequeno");
    const nodesA = resourceNodes(a).map((n) => `${n.id}:${n.kind}:${n.x},${n.y}`);
    const cavesA = caves(a).map((c) => `${c.id}:${c.x},${c.y}:${c.name}`);
    const b = generateWorld("outra-seed", "aleatorio", undefined, "pequeno");
    resourceNodes(b); caves(b);
    const a2 = generateWorld("determinista", "aleatorio", undefined, "pequeno");
    expect(resourceNodes(a2).map((n) => `${n.id}:${n.kind}:${n.x},${n.y}`)).toEqual(nodesA);
    expect(caves(a2).map((c) => `${c.id}:${c.x},${c.y}:${c.name}`)).toEqual(cavesA);
  });

  test("cavernas: poucas, em rocha, longe de casa e espaçadas", () => {
    for (const seed of seeds) {
      const world = generateWorld(seed, "aleatorio", undefined, "pequeno");
      const list = caves(world);
      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(list.length).toBeLessThanOrEqual(8);
      for (const cave of list) {
        expect(["montanha", "picos-gelados", "colinas"]).toContain(cave.biome);
        expect(Math.hypot(cave.x - world.start.x, cave.y - world.start.y))
          .toBeGreaterThan(300);
        expect(cave.name.length).toBeGreaterThan(3);
      }
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          expect(Math.hypot(list[i]!.x - list[j]!.x, list[i]!.y - list[j]!.y))
            .toBeGreaterThan(180);
        }
      }
      // cada caverna guarda 1–3 veios de diamante
      const nodes = resourceNodes(world);
      for (const cave of list) {
        const diamonds = nodes.filter(
          (n) => n.caveId === cave.id && n.ore === "diamante");
        expect(diamonds.length).toBeGreaterThanOrEqual(1);
        expect(diamonds.length).toBeLessThanOrEqual(3);
      }
    }
  });
});

describe("migração de save antigo", () => {
  test("sem oreStock/cavesFound: semeia do legado, preserva gemas e tier", () => {
    const s = fresh("migracao-ores");
    s.tier = 3;
    s.ores = { ferro: 7, cobre: 3, ouro: 2 };
    s.goods.carvao = 11;
    s.goods.gemas = 5;
    const raw = clone(s) as unknown as Record<string, unknown>;
    delete raw.oreStock;
    delete raw.cavesFound;
    delete raw.orePrestige;
    raw.version = 17;
    const migrated = migrateSave(raw as unknown as GameState);
    expect(migrated.tier).toBe(3);
    expect(migrated.oreStock.ferro).toBe(7);
    expect(migrated.oreStock.cobre).toBe(3);
    expect(migrated.oreStock.ouro).toBe(2);
    expect(migrated.oreStock.carvao).toBe(11);
    expect(migrated.oreStock.diamante).toBe(0);
    expect(migrated.goods.gemas).toBe(5);
    expect(migrated.cavesFound).toEqual([]);
    expect(migrated.bars.bronze).toBe(0);
    expect(migrated.version).toBe(19);
  });

  test("tier alto gravado nunca rebaixa, mesmo sem cumprir requisito novo", () => {
    const s = fresh("migracao-tier");
    s.tier = 5;
    s.pop = 40; // despovoou depois: continua Reino
    const migrated = migrateSave(clone(s));
    expect(migrated.tier).toBe(5);
    const prog = progressionState(migrated);
    expect(prog.stage).toBe(5);
    expect(prog.nextStageName).toBeNull();
    expect(prog.reqs).toEqual([]);
  });

  test("save sem tier entra pela régua clássica, sem requisito temático", () => {
    const s = fresh("migracao-sem-tier");
    s.pop = 700;
    s.hope = 95; s.food = 5000; s.water = 100; s.tax = 0; s.ration = 0;
    s.friendship = 100; s.discontent = 0;
    s.villages = ["floresta", "lago"];
    s.buildings = [
      ...Array.from({ length: 20 }, (_, i) => ({
        slotId: `casa-${i}`, type: "casa", x: s.homeX + i * 30, y: s.homeY + 200,
        built: 1, level: 1,
      })),
      { slotId: "cel", type: "celeiro", x: s.homeX, y: s.homeY + 260, built: 1, level: 1 },
      { slotId: "mer", type: "mercado", x: s.homeX + 60, y: s.homeY + 260, built: 1, level: 1 },
      { slotId: "tem", type: "templo", x: s.homeX + 120, y: s.homeY + 260, built: 1, level: 1 },
      { slotId: "bib", type: "biblioteca", x: s.homeX + 180, y: s.homeY + 260, built: 1, level: 1 },
    ];
    // nenhum requisito temático cumprido (sem venda, barra, pesquisa, caverna)
    const raw = clone(s) as unknown as Record<string, unknown>;
    delete raw.tier;
    const migrated = migrateSave(raw as unknown as GameState);
    expect(migrated.tier).toBe(5);
  });
});

describe("progressão estruturada", () => {
  test("reqs com current/target, desbloqueios, gargalo e objetivo curto", () => {
    const s = fresh("progressao-reqs");
    const prog = progressionState(s);
    expect(prog.stage).toBe(0);
    expect(prog.stageName).toBe("Acampamento");
    expect(prog.nextStageName).toBe("Aldeia");
    expect(prog.reqs.length).toBe(5);
    for (const r of prog.reqs) {
      expect(typeof r.current).toBe("number");
      expect(typeof r.target).toBe("number");
      expect(r.done).toBe(r.current >= r.target);
      expect(r.label.length).toBeGreaterThan(3);
    }
    expect(prog.reqs.some((r) => r.id === "tema-minerio")).toBe(true);
    expect(prog.unlocks).toContain("Galpão da fazenda");
    expect(prog.unlocks.some((u) => u.includes("ouro"))).toBe(true);
    expect(prog.bottleneck.length).toBeGreaterThan(10);
    expect(prog.shortGoal.length).toBeGreaterThan(10);
  });

  test("gate de minTier e de caverna explica e libera", () => {
    const s = fresh("gate-ores");
    expect(oreGateNote(s, "cobre")).toBeNull();
    expect(oreGateNote(s, "ouro")).toContain("Aldeia");
    expect(oreGateNote(s, "esmeralda")).toContain("Vila");
    expect(oreGateNote(s, "diamante")).toContain("Cidade");
    s.tier = 3;
    expect(oreGateNote(s, "diamante")).toContain("caverna");
    s.cavesFound = ["caverna-qualquer"];
    expect(oreGateNote(s, "diamante")).toBeNull();
  });
});

describe("venda, prestígio e descoberta", () => {
  test("sellOre exige mercado, paga o preço e joalheria valoriza gema", () => {
    const s = fresh("venda-ores");
    creditOre(s, "ametista", 3);
    const goldBefore = s.gold;
    expect(sellOre(s, "ametista", 2)).toContain("Sem mercado");
    expect(s.gold).toBe(goldBefore);
    s.tier = 2;
    s.buildings.push({ slotId: "mer", type: "mercado", x: s.homeX + 80, y: s.homeY, built: 1, level: 1 });
    const msg = sellOre(s, "ametista", 2);
    expect(msg).toContain("+40 ouro"); // 2 × 20
    expect(s.oreStock.ametista).toBe(1);
    s.buildings.push({ slotId: "joa", type: "joalheria", x: s.homeX + 140, y: s.homeY, built: 1, level: 1 });
    expect(sellOre(s, "ametista", 1)).toContain("+25 ouro"); // 20 × 1,25
    expect(s.stats.oresSoldGold).toBe(65);
  });

  test("primeira esmeralda/diamante dá prestígio uma vez só", () => {
    const s = fresh("prestigio-ores");
    s.hope = 50;
    creditOre(s, "esmeralda", 1);
    expect(s.hope).toBe(54);
    expect(s.orePrestige).toContain("esmeralda");
    creditOre(s, "esmeralda", 2);
    expect(s.hope).toBe(54);
    creditOre(s, "diamante", 1);
    expect(s.hope).toBe(62);
  });

  test("caverna descoberta por obra perto; diamante só extrai depois", () => {
    const s = fresh("caverna-descoberta");
    const cave = caves()[0]!;
    const diamondNode = resourceNodes().find(
      (n) => n.caveId === cave.id && n.ore === "diamante")!;
    s.tier = 3;
    // antes de descobrir: marcar o veio explica e não marca
    expect(toggleMarkNode(s, diamondNode.id)).toContain("caverna");
    expect(s.markedNodes).not.toContain(diamondNode.id);
    // obra perto da entrada revela a caverna
    s.buildings.push({ slotId: "perto", type: "casa", x: cave.x + 40, y: cave.y, built: 1, level: 1 });
    const msgs = discoverCaves(s);
    expect(s.cavesFound).toContain(cave.id);
    expect(msgs.some((m) => m.includes(cave.name))).toBe(true);
    // agora marca e extrai: isola o veio de diamante dos demais
    expect(toggleMarkNode(s, diamondNode.id)).toContain("Marcado");
    for (const n of resourceNodes()) {
      if (n.ore && n.id !== diamondNode.id) s.depletedNodes[n.id] = s.totalDays + 999;
    }
    s.jobs.mineiros = 8;
    s.stone = 0;
    for (let d = 0; d < 6; d++) tickDay(s);
    expect(s.oreStock.diamante).toBeGreaterThan(0);
  });
});

describe("nomes sugeridos", () => {
  test("determinísticos com seed e nunca os nomes antigos", () => {
    expect(suggestKingdomName("abc")).toBe(suggestKingdomName("abc"));
    expect(suggestKingName("abc")).toBe(suggestKingName("abc"));
    const kingdoms = new Set<string>();
    for (let i = 0; i < 80; i++) {
      const kingdom = suggestKingdomName(`seed-${i}`);
      const king = suggestKingName(`seed-${i}`);
      expect(kingdom).not.toContain("Val" + "dora");
      expect(king).not.toContain("To" + "mas");
      kingdoms.add(kingdom);
    }
    expect(kingdoms.size).toBeGreaterThan(10);
    const s = newGame({
      kingdomName: "", kingName: "", difficulty: "normal",
      startPos: "aleatorio", seed: "nomes-novos", worldSize: "pequeno",
    });
    expect(s.kingdomName).toBe(suggestKingdomName("nomes-novos"));
    expect(s.kingName).not.toContain("To" + "mas");
    expect(s.oreStock.cobre).toBe(0);
    expect(s.cavesFound).toEqual([]);
  });
});

describe("construções novas e cadeia do ferreiro", () => {
  test("ids, desbloqueio por etapa e minTier espelhado em todas", () => {
    expect(buildingById("fazenda-galpao")?.tier).toBe(1);
    expect(buildingById("joalheria")?.tier).toBe(2);
    expect(buildingById("estabulo")?.tier).toBe(2);
    expect(buildingById("fundicao")?.tier).toBe(4);
    for (const def of BUILDINGS) expect(def.minTier).toBe(def.tier);
    // as que já existiam não foram duplicadas
    for (const id of ["forja", "ferraria", "serraria", "torre", "moinho", "mercado"]) {
      expect(BUILDINGS.filter((b) => b.id === id).length).toBe(1);
    }
  });

  test("galpão da fazenda: estoque, vagas e plantio mais rápido perto", () => {
    const mk = (withShed: boolean) => {
      const s = fresh("galpao-efeito");
      s.tier = 1;
      s.jobs.agricultores = 1;
      s.fields.push({
        id: "campo-1", name: "Campo", x: s.homeX + 120, y: s.homeY + 60,
        w: 120, h: 84, soil: 0.7, cropId: "trigo", stage: "plantando",
        growth: 0, progress: 0, health: 1, irrigated: false,
        terrain: "planicie", level: 0, moisture: 0.55,
      });
      if (withShed) {
        s.buildings.push({
          slotId: "galpao", type: "fazenda-galpao",
          x: s.homeX + 180, y: s.homeY + 100, built: 1, level: 1,
        });
      }
      return s;
    };
    const sem = mk(false);
    const com = mk(true);
    expect(storageCap(com) - storageCap(sem)).toBe(180);
    expect(jobCap(com, "agricultores") - jobCap(sem, "agricultores")).toBe(4);
    tickDay(sem);
    tickDay(com);
    expect(com.fields[0]!.progress).toBeGreaterThan(sem.fields[0]!.progress);
  });

  test("bronze cobre+estanho, joia pede joalheria, platina pede fundição", () => {
    const s = fresh("cadeia-ferreiro");
    s.tier = 4;
    s.jobs.ferreiros = 6;
    s.buildings.push({ slotId: "forja", type: "forja", x: s.homeX + 90, y: s.homeY, built: 1, level: 1 });
    // bronze
    s.ores.cobre = 4;
    creditOre(s, "estanho", 2);
    s.goods.carvao = 6;
    expect(queueForge(s, "barra-bronze", 1, 1)).toContain("fila da forja");
    for (let d = 0; d < 4 && (s.bars.bronze ?? 0) < 1; d++) tickDay(s);
    expect(s.bars.bronze).toBeGreaterThanOrEqual(1);
    // joia sem joalheria é recusada com explicação
    creditOre(s, "esmeralda", 1);
    s.bars.prata = 1;
    expect(queueForge(s, "joia-esmeralda", 1, 1)).toContain("Joalheria");
    s.buildings.push({ slotId: "joa", type: "joalheria", x: s.homeX + 150, y: s.homeY, built: 1, level: 1 });
    const goldBefore = s.gold;
    expect(queueForge(s, "joia-esmeralda", 1, 1)).toContain("fila da forja");
    for (let d = 0; d < 5 && s.forgeQueue.length > 0; d++) tickDay(s);
    expect(s.gold).toBeGreaterThan(goldBefore);
    // platina sem fundição é recusada; com fundição, funde
    creditOre(s, "platina", 4);
    expect(queueForge(s, "barra-platina", 1, 1)).toContain("Fundição");
    s.buildings.push({ slotId: "fun", type: "fundicao", x: s.homeX + 210, y: s.homeY, built: 1, level: 1 });
    expect(queueForge(s, "barra-platina", 1, 1)).toContain("fila da forja");
    for (let d = 0; d < 6 && (s.bars.platina ?? 0) < 1; d++) tickDay(s);
    expect(s.bars.platina).toBeGreaterThanOrEqual(1);
  });
});

// referência para o tipo não ficar órfão em refatorações
const _oreIds: OreId[] = ORE_DEFS.map((d) => d.id);
void _oreIds;
