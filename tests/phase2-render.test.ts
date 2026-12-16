// Fase 2 do render: lógica pura compartilhada Canvas/Pixi — leitura
// defensiva dos campos novos do engine (v19), rio que muda, clima,
// patentes, gerações, feira, batedores/ladrão e tetos de performance.
// Sem DOM/WebGL: só as decisões que os dois renderizadores consomem.
import { describe, expect, it } from "vitest";
import {
  NEW_BUILDING_IDS, buildingAnimBucket, drynessOf, forecastWeatherOf,
  isFairDayOf, isNewBuildingType, lightCapForLod, peopleAgeShares,
  riverVisualOf, routinePhaseOf, scoutCountOf, soldierRankOf,
  thiefSignalOf, weatherParticleCap, weatherVisualOf,
} from "../src/game/render";

describe("clima visual", () => {
  it("mapeia os climas do engine e os novos da fase 2", () => {
    expect(weatherVisualOf("chuva")).toBe("chuva");
    expect(weatherVisualOf("neblina")).toBe("neblina");
    expect(weatherVisualOf("neve", 3)).toBe("neve");
    expect(weatherVisualOf("nevasca", 3)).toBe("nevasca");
    expect(weatherVisualOf("geada", 3)).toBe("neve");
    expect(weatherVisualOf("geada", 0)).toBe("geada");
    expect(weatherVisualOf("tempestade-areia")).toBe("areia");
    expect(weatherVisualOf("sol")).toBe("nenhum");
    expect(weatherVisualOf(undefined)).toBe("nenhum");
    expect(weatherVisualOf(null)).toBe("nenhum");
  });

  it("previsão serve de reserva em qualquer formato", () => {
    expect(forecastWeatherOf(["chuva", "sol"])).toBe("chuva");
    expect(forecastWeatherOf([{ weather: "neve" }])).toBe("neve");
    expect(forecastWeatherOf({ kind: "neblina" })).toBe("neblina");
    expect(forecastWeatherOf([])).toBeNull();
    expect(forecastWeatherOf(undefined)).toBeNull();
  });

  it("teto de partículas cai no LOD longe/médio", () => {
    expect(weatherParticleCap("chuva", 0)).toBe(0);
    expect(weatherParticleCap("chuva", 1)).toBeLessThan(
      weatherParticleCap("chuva", 2),
    );
    expect(weatherParticleCap("nevasca", 2)).toBeGreaterThan(
      weatherParticleCap("neve", 2),
    );
    expect(weatherParticleCap("nenhum", 2)).toBe(0);
    expect(weatherParticleCap("chuva", 2, 0.5)).toBeLessThan(
      weatherParticleCap("chuva", 2, 1),
    );
  });
});

describe("rio que muda", () => {
  it("sem riverState deriva de estação/clima/seca", () => {
    const spring = riverVisualOf({ season: 0, weather: "sol" });
    const summer = riverVisualOf({ season: 1, weather: "sol" });
    expect(spring.level).toBeGreaterThan(summer.level);
    expect(spring.flood).toBeGreaterThan(0);
    expect(spring.fromState).toBe(false);
    const rain = riverVisualOf({ season: 1, weather: "chuva" });
    expect(rain.level).toBeGreaterThan(summer.level);
    const drought = riverVisualOf({ season: 1, weather: "calor", dryDays: 30 });
    expect(drought.level).toBeLessThan(summer.level);
    expect(drought.widthK).toBeLessThan(summer.widthK);
  });

  it("riverState do engine manda (número ou objeto)", () => {
    const high = riverVisualOf({ season: 1, riverState: 0.95 });
    expect(high.fromState).toBe(true);
    expect(high.level).toBeCloseTo(0.95);
    expect(high.flood).toBeGreaterThan(0.5);
    const obj = riverVisualOf({
      season: 3, riverState: { level: 0.4, frozen: true },
    });
    expect(obj.frozen).toBe(true);
    expect(obj.speedK).toBeLessThan(0.3);
    const pct = riverVisualOf({ riverState: { vazao: 80 } });
    expect(pct.level).toBeCloseTo(0.8);
    // escala real do engine: nível 0..1,6, cheia a partir de 1,28
    const cheia = riverVisualOf({ season: 0, riverState: { level: 1.35, flood: true } });
    expect(cheia.level).toBeCloseTo(1.35 / 1.6);
    expect(cheia.flood).toBe(1);
  });

  it("geada de inverno congela e o bucket quantiza o nível", () => {
    expect(riverVisualOf({ season: 3, weather: "geada" }).frozen).toBe(true);
    expect(riverVisualOf({ season: 0, weather: "geada" }).frozen).toBe(false);
    const a = riverVisualOf({ season: 0, weather: "sol" });
    const b = riverVisualOf({ season: 0, weather: "neblina" });
    expect(Number.isInteger(a.bucket)).toBe(true);
    expect(b.bucket).toBeGreaterThanOrEqual(a.bucket);
  });
});

describe("solo seco/molhado", () => {
  it("drynessOf sobe com dias secos e umidade baixa", () => {
    expect(drynessOf(0, 0.8)).toBe(0);
    expect(drynessOf(20, 0.5)).toBeGreaterThan(0.8);
    expect(drynessOf(0, 0.05)).toBeGreaterThan(0.7);
    expect(drynessOf(undefined, null)).toBe(0);
  });
});

describe("prédios novos", () => {
  it("ids reconhecidos e animação em baldes com teto", () => {
    expect(NEW_BUILDING_IDS).toEqual([
      "centro-treinamento", "praca-fonte", "escola", "portao-muralha",
    ]);
    for (const id of NEW_BUILDING_IDS) expect(isNewBuildingType(id)).toBe(true);
    expect(isNewBuildingType("casa")).toBe(false);
    for (let t = 0; t < 10; t += 0.37) {
      expect(buildingAnimBucket("centro-treinamento", t)).toBeLessThan(4);
      expect(buildingAnimBucket("praca-fonte", t)).toBeLessThan(4);
      expect(buildingAnimBucket("escola", t)).toBeLessThan(2);
      expect(buildingAnimBucket("portao-muralha", t)).toBeLessThan(2);
      expect(buildingAnimBucket("casa", t)).toBe(0);
    }
  });
});

describe("patentes e gerações", () => {
  it("soldierRanks ausente = visual de sempre (null)", () => {
    expect(soldierRankOf(0.5, undefined)).toBeNull();
    expect(soldierRankOf(0.5, {})).toBeNull();
    expect(soldierRankOf(0.5, { recruta: 0, soldado: 0 })).toBeNull();
  });

  it("distribui recruta/soldado/guarda-real pelo seed estável", () => {
    const ranks = { recrutas: 10, soldados: 8, guardasReais: 2 };
    expect(soldierRankOf(0.01, ranks)).toBe("guarda-real");
    expect(soldierRankOf(0.3, ranks)).toBe("recruta");
    expect(soldierRankOf(0.95, ranks)).toBe("soldado");
    expect(soldierRankOf(0.3, ranks)).toBe(soldierRankOf(0.3, ranks));
    const list = [{ rank: "guarda-real", count: 1 }, { patente: "recruta", count: 9 }];
    expect(soldierRankOf(0.02, list)).toBe("guarda-real");
    expect(soldierRankOf(0.8, list)).toBe("recruta");
  });

  it("people vira fração de crianças e velhos", () => {
    const shares = peopleAgeShares([
      { ageYears: 5 }, { ageYears: 9 }, { ageYears: 30 }, { ageYears: 44 }, { idade: 71 },
    ]);
    expect(shares?.children).toBe(2);
    expect(shares?.elderly).toBe(1);
    expect(shares?.childShare).toBeCloseTo(0.4);
    expect(peopleAgeShares([{ faixa: "crianca" }, { faixa: "idoso" }])
      ?.elderShare).toBeCloseTo(0.5);
    expect(peopleAgeShares(undefined)).toBeNull();
    expect(peopleAgeShares([])).toBeNull();
    expect(peopleAgeShares([{ name: "sem idade" }])).toBeNull();
  });
});

describe("feira, batedores e ladrão", () => {
  it("campo explícito de feira manda; senão feira semanal/festival", () => {
    expect(isFairDayOf({ fairDay: true, totalDays: 0 })).toBe(true);
    expect(isFairDayOf({ fairDay: false, totalDays: 6 })).toBe(false);
    expect(isFairDayOf({ festival: { kind: "feira" } })).toBe(true);
    expect(isFairDayOf({ festivalDays: 2, totalDays: 0 })).toBe(true);
    expect(isFairDayOf({ totalDays: 6 })).toBe(true);
    expect(isFairDayOf({ totalDays: 5 })).toBe(false);
    expect(isFairDayOf({})).toBe(false);
  });

  it("batedores com teto e formatos variados", () => {
    expect(scoutCountOf(undefined)).toBe(0);
    expect(scoutCountOf([{}, {}])).toBe(2);
    expect(scoutCountOf(3)).toBe(3);
    expect(scoutCountOf(99)).toBe(6);
    expect(scoutCountOf({ count: 4 })).toBe(4);
    expect(scoutCountOf(true)).toBe(2);
  });

  it("ladrão só com sinal explícito no estado", () => {
    expect(thiefSignalOf({})).toBeNull();
    expect(thiefSignalOf({ thief: null })).toBeNull();
    expect(thiefSignalOf({ thief: true }))
      .toEqual({ x: null, y: null, target: null });
    expect(thiefSignalOf({ ladrao: { x: 10, y: 20 } }))
      .toEqual({ x: 10, y: 20, target: null });
    expect(thiefSignalOf({ thieves: [{ x: 1, y: 2 }] }))
      .toEqual({ x: 1, y: 2, target: null });
    // formato real do engine v19
    expect(thiefSignalOf({
      thiefEvent: { kind: "ladrao", target: "celeiro", caught: false },
    })).toEqual({ x: null, y: null, target: "celeiro" });
    expect(thiefSignalOf({ thiefEvent: null })).toBeNull();
    expect(thiefSignalOf({ thief: { active: false } })).toBeNull();
  });
});

describe("rotina e luzes", () => {
  it("fases do dia cobrem trabalho/almoço/taverna/sono", () => {
    expect(routinePhaseOf(3)).toBe("madrugada");
    expect(routinePhaseOf(6.5)).toBe("amanhecer");
    expect(routinePhaseOf(9)).toBe("manha");
    expect(routinePhaseOf(12.5)).toBe("almoco");
    expect(routinePhaseOf(15)).toBe("tarde");
    expect(routinePhaseOf(18.5)).toBe("entardecer");
    expect(routinePhaseOf(20.5)).toBe("taverna");
    expect(routinePhaseOf(23)).toBe("noite");
  });

  it("teto de luzes por LOD", () => {
    expect(lightCapForLod(0)).toBe(40);
    expect(lightCapForLod(1)).toBe(64);
    expect(lightCapForLod(2)).toBe(96);
  });
});
