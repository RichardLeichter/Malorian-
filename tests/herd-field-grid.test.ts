// Testes da regra "animal doméstico só em cercado", do check de campo
// demarcado e da grade de construção (BUILD_GRID_STEP).
// Rodar: npx vitest run tests/herd-field-grid.test.ts
import { describe, expect, test } from "vitest";
import { CAPITAL, isWaterAt, rectWaterShare } from "../src/game/data";
import { BUILD_GRID_STEP, snapToBuildGrid } from "../src/game/engine-core";
import {
  addDrawing, buyAnimals, createCustomField, customFieldCheck, enclosuresOf,
  herdCap, herdTotal, herdWaitingTotal, isSupplied, migrateSave, newGame,
  sellAnimals, tickDay, type GameState,
} from "./engine-under-test";

function fresh(seed = "cercado-teste"): GameState {
  const s = newGame({
    kingdomName: "Teste", kingName: "Rei Teste",
    difficulty: "normal", startPos: "aleatorio", seed, worldSize: "pequeno",
  });
  s.gold = 5000; s.wood = 5000; s.stone = 5000; s.food = 2000; s.seeds = 500;
  s.jobs.construtores = 6; s.jobs.agricultores = 6; s.jobs.lenhadores = 6;
  return s;
}
const curral = (s: GameState, built = 1) =>
  s.buildings.push({ slotId: `curral-${s.buildings.length}`, type: "curral", x: CAPITAL.x + 220, y: CAPITAL.y + 180, built, level: 1 });
// procura um retângulo que o próprio check aprova (terra firme, abastecido)
function findFieldSpot(s: GameState, w: number, h: number): { x: number; y: number } {
  for (let dx = -320; dx <= 320; dx += 20) {
    for (let dy = -320; dy <= 320; dy += 20) {
      const x = CAPITAL.x + dx, y = CAPITAL.y + dy;
      if (customFieldCheck(s, x, y, w, h).ok) return { x, y };
    }
  }
  throw new Error("sem lugar válido para campo no mundo de teste");
}

describe("cercado: sem cercado não há animal doméstico", () => {
  test("jogo novo nasce sem rebanho, sem aguardando e com capacidade zero", () => {
    const s = fresh();
    expect(herdTotal(s)).toBe(0);
    expect(herdWaitingTotal(s)).toBe(0);
    expect(herdCap(s)).toBe(0);
    expect(enclosuresOf(s)).toEqual([]);
    s.jobs.vaqueiros = 4;
    for (let d = 0; d < 15; d++) tickDay(s);
    expect(herdTotal(s)).toBe(0); // captura zero sem cercado
    expect(s.estrume).toBe(0); // produção zero
  });

  test("animal solto (save antigo/manual) aguarda: não produz leite, lã nem estrume", () => {
    const s = fresh();
    s.herds = { vacas: 10, ovelhas: 10, cabras: 0, porcos: 0, galinhas: 10, cavalos: 0 };
    s.goods.la = 0;
    s.jobs.vaqueiros = 4;
    tickDay(s);
    expect(herdCap(s)).toBe(0);
    expect(herdTotal(s)).toBe(0);
    expect(herdWaitingTotal(s)).toBeCloseTo(30, 5); // nada se perdeu
    expect(s.estrume).toBe(0);
    expect(s.goods.la).toBe(0);
  });

  test("pastagem sozinha não é cercado", () => {
    const s = fresh();
    s.fields.push({
      id: "pasto", name: "Pasto", x: CAPITAL.x + 160, y: CAPITAL.y + 150, w: 160, h: 120,
      soil: 0.7, cropId: "pastagem", stage: "pronto", growth: 1, progress: 0, health: 1,
      irrigated: false, terrain: "planicie", level: 0, moisture: 0.5,
    });
    expect(herdCap(s)).toBe(0);
    expect(enclosuresOf(s)).toEqual([]);
  });

  test("curral em obra não conta; pronto vira cercado de 70", () => {
    const s = fresh();
    curral(s, 0.5);
    expect(herdCap(s)).toBe(0);
    s.buildings[0]!.built = 1;
    const enc = enclosuresOf(s);
    expect(enc).toHaveLength(1);
    expect(enc[0]).toMatchObject({ source: "curral", cap: 70 });
    expect(herdCap(s)).toBe(70);
    // retângulo ao redor da obra
    expect(enc[0]!.x).toBeLessThan(CAPITAL.x + 220);
    expect(enc[0]!.x + enc[0]!.w).toBeGreaterThan(CAPITAL.x + 220);
  });

  test("vaqueiros capturam aos poucos até o cap; sem vaqueiro, zero", () => {
    const semVaqueiro = fresh("captura-sem-vaqueiro");
    curral(semVaqueiro);
    semVaqueiro.jobs.vaqueiros = 0;
    for (let d = 0; d < 15; d++) tickDay(semVaqueiro);
    expect(herdTotal(semVaqueiro)).toBe(0);

    const s = fresh("captura-gradual");
    curral(s);
    s.jobs.vaqueiros = 2;
    tickDay(s);
    const dia1 = herdTotal(s);
    expect(dia1).toBeGreaterThan(0);
    expect(dia1).toBeLessThan(2); // gradual: 2 vaqueiros ≈ 0,7 cabeça/dia
    for (let d = 0; d < 59; d++) tickDay(s);
    expect(herdTotal(s)).toBeGreaterThan(20);
    for (let d = 0; d < 240; d++) tickDay(s);
    expect(herdTotal(s)).toBeLessThanOrEqual(herdCap(s) + 0.01);
    expect(herdTotal(s)).toBeGreaterThan(55); // encheu rumo ao cap
    expect(s.estrume).toBeGreaterThan(0); // cercado produz
  });
});

describe("cerca desenhada: fechada conta, aberta não", () => {
  const rect = (x: number, y: number, w: number, h: number): [number, number][] =>
    [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];

  test("retângulo fechado vira cercado com cap proporcional à área", () => {
    const s = fresh();
    s.drawings.push({ id: "cerca1", kind: "cerca", points: rect(0, 0, 200, 160), length: 720 });
    const enc = enclosuresOf(s);
    expect(enc).toHaveLength(1);
    expect(enc[0]).toMatchObject({ source: "cerca", x: 0, y: 0, w: 200, h: 160, cap: 36 });
    expect(enc[0]!.points!.length).toBeGreaterThanOrEqual(4);
    expect(herdCap(s)).toBe(36);
  });

  test("ponta perto do começo (dedo impreciso) ainda fecha; U aberto não", () => {
    const s = fresh();
    // fecha com folga de 30 entre a ponta final e a inicial
    s.drawings.push({
      id: "quase", kind: "cerca", length: 700,
      points: [[0, 0], [200, 0], [200, 160], [0, 160], [18, 24]],
    });
    expect(enclosuresOf(s)).toHaveLength(1);

    const aberto = fresh("cerca-aberta");
    aberto.drawings.push({
      id: "u", kind: "cerca", length: 520,
      points: [[0, 0], [200, 0], [200, 160], [0, 160]], // falta voltar ao início
    });
    expect(enclosuresOf(aberto)).toEqual([]);
    expect(herdCap(aberto)).toBe(0);
    aberto.drawings.push({ id: "linha", kind: "cerca", points: [[0, 300], [400, 300]], length: 400 });
    expect(herdCap(aberto)).toBe(0);
  });

  test("traço que passa do ponto e se cruza fecha o laço; cercado minúsculo não", () => {
    const s = fresh();
    s.drawings.push({
      id: "laco", kind: "cerca", length: 800,
      points: [[0, 0], [200, 0], [200, 160], [0, 160], [-30, 60], [60, -30]],
    });
    expect(enclosuresOf(s)).toHaveLength(1);

    const mini = fresh("cerca-mini");
    mini.drawings.push({ id: "mini", kind: "cerca", points: rect(0, 0, 40, 40), length: 160 });
    expect(enclosuresOf(mini)).toEqual([]); // área abaixo do mínimo
  });

  test("addDrawing avisa cerca aberta e celebra cercado fechado com cap", () => {
    const s = fresh();
    // procura terra firme de verdade para o contorno (cerca não cruza rio)
    const dryRect = (x: number, y: number, w: number, h: number) => {
      for (let px = x; px <= x + w; px += 20) {
        if (isWaterAt(px, y, 8) || isWaterAt(px, y + h, 8)) return false;
      }
      for (let py = y; py <= y + h; py += 20) {
        if (isWaterAt(x, py, 8) || isWaterAt(x + w, py, 8)) return false;
      }
      return true;
    };
    let spot: { x: number; y: number } | null = null;
    for (let dx = -420; dx <= 420 && !spot; dx += 40) {
      for (let dy = -420; dy <= 420; dy += 40) {
        const x = CAPITAL.x + dx, y = CAPITAL.y + dy;
        if (dryRect(x, y, 200, 160)) { spot = { x, y }; break; }
      }
    }
    expect(spot).not.toBeNull();
    const { x, y } = spot!;
    const aberta = addDrawing(s, "cerca", [[x, y], [x + 200, y], [x + 200, y + 160]]);
    expect(aberta).toContain("ABERTA");
    expect(herdCap(s)).toBe(0);
    const fechada = addDrawing(s, "cerca", rect(x, y, 200, 160));
    expect(fechada).toContain("Cercado fechado");
    expect(fechada).toContain("36");
    expect(herdCap(s)).toBe(36);
  });
});

describe("migração de save antigo e compra/venda", () => {
  test("save antigo sem cercado: tudo aguarda, nada se perde, entra ao criar cercado", () => {
    const s = fresh("migracao-rebanho");
    s.herds = { vacas: 7, ovelhas: 14, cabras: 8, porcos: 6, galinhas: 24, cavalos: 3 };
    const raw = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
    delete raw.herdsWaiting; // save de antes da regra
    const migrated = migrateSave(raw as unknown as GameState);
    expect(herdTotal(migrated)).toBe(0);
    expect(herdWaitingTotal(migrated)).toBeCloseTo(62, 5);
    expect(migrated.chronicle.some((c) => c.text.includes("aguardando"))).toBe(true);
    // migrar de novo não duplica nem perde
    const again = migrateSave(JSON.parse(JSON.stringify(migrated)) as GameState);
    expect(herdWaitingTotal(again)).toBeCloseTo(62, 5);

    curral(migrated);
    migrated.jobs.vaqueiros = 4;
    for (let d = 0; d < 5; d++) tickDay(migrated);
    expect(herdTotal(migrated)).toBeGreaterThan(10); // conduzindo aos poucos
    expect(herdWaitingTotal(migrated)).toBeLessThan(62);
    expect(herdTotal(migrated) + herdWaitingTotal(migrated)).toBeGreaterThan(58);
    for (let d = 0; d < 40; d++) tickDay(migrated);
    expect(herdWaitingTotal(migrated)).toBeLessThan(0.05); // todos entraram
    expect(herdTotal(migrated)).toBeGreaterThan(55);
  });

  test("save antigo com cercado: mantém até o cap e o excedente aguarda", () => {
    const s = fresh("migracao-excedente");
    curral(s); // cap 70
    s.herds = { vacas: 40, ovelhas: 40, cabras: 20, porcos: 0, galinhas: 0, cavalos: 0 };
    const raw = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
    delete raw.herdsWaiting;
    const migrated = migrateSave(raw as unknown as GameState);
    expect(herdTotal(migrated)).toBeCloseTo(70, 5);
    expect(herdWaitingTotal(migrated)).toBeCloseTo(30, 5);
  });

  test("comprar exige cercado com vaga; vender pode sair de quem aguarda", () => {
    const s = fresh();
    s.tier = 1;
    const semCercado = buyAnimals(s, "vacas", 2);
    expect(semCercado).toContain("cercado");
    expect(herdTotal(s)).toBe(0);
    curral(s);
    const compra = buyAnimals(s, "vacas", 2);
    expect(compra).toContain("cercados");
    expect(s.herds.vacas).toBe(2);

    const aguardando = fresh("venda-aguardando");
    aguardando.herdsWaiting = { vacas: 5, ovelhas: 0, cabras: 0, porcos: 0, galinhas: 0, cavalos: 0 };
    const goldBefore = aguardando.gold;
    const venda = sellAnimals(aguardando, "vacas", 3);
    expect(venda).toContain("aguardava");
    expect(aguardando.herdsWaiting!.vacas).toBe(2);
    expect(aguardando.gold).toBeGreaterThan(goldBefore);
  });
});

describe("customFieldCheck: motivos acionáveis, sem mutar", () => {
  test("40×40 (um quadrado da grade) é válido e o check não muta o estado", () => {
    const s = fresh();
    const spot = findFieldSpot(s, 40, 40);
    const goldBefore = s.gold, woodBefore = s.wood;
    const check = customFieldCheck(s, spot.x, spot.y, 40, 40);
    expect(check.ok).toBe(true);
    expect(check.reason).toBeNull();
    expect(check.area).toBeCloseTo(1600 / (120 * 84), 5);
    expect(check.cost.wood).toBeGreaterThan(0);
    expect(s.fields).toHaveLength(0);
    expect(s.gold).toBe(goldBefore);
    expect(s.wood).toBe(woodBefore);
    // e createCustomField aceita o mesmo retângulo
    const msg = createCustomField(s, spot.x, spot.y, 40, 40);
    expect(msg).toContain("demarcado");
    expect(s.fields).toHaveLength(1);
    expect(s.fields[0]).toMatchObject({ w: 40, h: 40 });
  });

  test("pequeno demais explica o mínimo em grade e hectares", () => {
    const s = fresh();
    const spot = findFieldSpot(s, 40, 40);
    const check = customFieldCheck(s, spot.x, spot.y, 39, 40);
    expect(check.ok).toBe(false);
    expect(check.reason).toContain("40×40");
    expect(check.reason).toContain("hectare");
    expect(createCustomField(s, spot.x, spot.y, 39, 40)).toBe(check.reason);
    expect(s.fields).toHaveLength(0);
  });

  test("água, sobreposição, custo e longe da Casa Central têm motivo próprio", () => {
    const s = fresh();
    // água: procura retângulo com rio/lago dentro
    let waterReason: string | null = null;
    for (let dx = -900; dx <= 900 && !waterReason; dx += 30) {
      for (let dy = -700; dy <= 700; dy += 30) {
        const x = CAPITAL.x + dx, y = CAPITAL.y + dy;
        if (rectWaterShare(x, y, 120, 90) <= 0.2) continue;
        const c = customFieldCheck(s, x, y, 120, 90);
        if (!c.ok && c.reason?.includes("água")) { waterReason = c.reason; break; }
      }
    }
    expect(waterReason).toContain("margem");

    // sobreposição com campo existente
    const spot = findFieldSpot(s, 120, 90);
    expect(createCustomField(s, spot.x, spot.y, 120, 90)).toContain("demarcado");
    const overlap = customFieldCheck(s, spot.x + 10, spot.y + 10, 120, 90);
    expect(overlap.ok).toBe(false);
    expect(overlap.reason).toContain("invade");

    // custo: ouro e madeira insuficientes em lugar válido
    const poor = fresh("campo-sem-ouro");
    const spot2 = findFieldSpot(poor, 200, 160);
    poor.gold = 0;
    const goldCheck = customFieldCheck(poor, spot2.x, spot2.y, 200, 160);
    expect(goldCheck.ok).toBe(false);
    expect(goldCheck.reason).toContain("Ouro insuficiente");
    expect(goldCheck.cost.gold).toBeGreaterThan(0);
    poor.gold = 5000; poor.wood = 0;
    // fora de clareira (que devolve madeira), madeira zero bloqueia
    let woodReason: string | null = null;
    for (let dx = -320; dx <= 320 && !woodReason; dx += 20) {
      for (let dy = -320; dy <= 320; dy += 20) {
        const c = customFieldCheck(poor, CAPITAL.x + dx, CAPITAL.y + dy, 200, 160);
        if (!c.ok && c.reason?.includes("Madeira insuficiente")) { woodReason = c.reason; break; }
      }
    }
    expect(woodReason).toContain("lenhadores");

    // longe sem estrada: motivo de abastecimento
    let farReason: string | null = null;
    for (let dx = -1400; dx <= 1400 && !farReason; dx += 40) {
      for (let dy = -900; dy <= 900; dy += 40) {
        const x = CAPITAL.x + dx, y = CAPITAL.y + dy;
        if (isSupplied(s, x + 60, y + 45)) continue;
        const c = customFieldCheck(s, x, y, 120, 90);
        if (!c.ok && c.reason?.includes("Longe demais")) { farReason = c.reason; break; }
      }
    }
    expect(farReason).toContain("estrada");
  });
});

describe("grade de construção: snapToBuildGrid", () => {
  test("passo de 40 a partir da origem (Casa Central)", () => {
    expect(BUILD_GRID_STEP).toBe(40);
    const ox = 1000, oy = 500;
    expect(snapToBuildGrid(ox, oy, ox, oy)).toEqual({ x: ox, y: oy });
    expect(snapToBuildGrid(ox + 39, oy + 41, ox, oy)).toEqual({ x: ox + 40, y: oy + 40 });
    expect(snapToBuildGrid(ox + 19, oy - 19, ox, oy)).toEqual({ x: ox, y: oy });
    expect(snapToBuildGrid(ox - 39, oy - 41, ox, oy)).toEqual({ x: ox - 40, y: oy - 40 });
  });

  test("meio-passo é determinístico e negativos encaixam", () => {
    // empate arredonda para cima (+infinito): +20 sobe, -20 fica na origem
    expect(snapToBuildGrid(1020, 480, 1000, 500)).toEqual({ x: 1040, y: 500 });
    expect(snapToBuildGrid(-20, -21, 0, 0)).toEqual({ x: 0, y: -40 });
    expect(snapToBuildGrid(-59, -61, 0, 0)).toEqual({ x: -40, y: -80 });
    expect(snapToBuildGrid(-1000, -500, -1000, -500)).toEqual({ x: -1000, y: -500 });
    // origem deslocada: grade anda junto com ela
    expect(snapToBuildGrid(13, 27, 13, 27)).toEqual({ x: 13, y: 27 });
    expect(snapToBuildGrid(33, 47, 13, 27)).toEqual({ x: 53, y: 67 });
  });
});
