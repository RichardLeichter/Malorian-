// Núcleo Rust→WASM instanciado de verdade em Node, comparado com o TS:
// worldgen vs generateChunk (vários chunks/seeds, coordenadas enormes),
// A* em grade sintética, scene collect, partículas vs ParticlePool,
// agentes e o fallback (bytes inválidos / núcleo desligado -> null).
import { beforeAll, describe, expect, it } from "vitest";
import { ParticlePool } from "../src/game/engine-core";
import {
  BIOMES, generateChunk, seedHash, type GeneratedChunk,
} from "../src/game/worldgen";
import {
  SCENE_FLAG_EXCLUDE, SCENE_FLAG_FORCE, WASM_BIOME_NAMES,
  WASM_SETTLEMENT_TYPE_NAMES, WORLDGEN_FIELD, WORLDGEN_STRIDE,
  decodeWasmBase64, initWasmCore, instantiateWasmCore, resetWasmCore,
  settlementNameFromRow, wasmAgentsStep, wasmDiagnostics, wasmFindPath,
  wasmParticlesUpdate, wasmReady, wasmSceneCollect, wasmSeedHash,
  wasmWorldgenBatch,
} from "../src/game/wasm-core";
import { WASM_BASE64, WASM_BYTE_LENGTH } from "../src/game/wasm-bytes";

const F = WORLDGEN_FIELD;

function expectRowMatchesChunk(row: ArrayLike<number>, chunk: GeneratedChunk) {
  expect(WASM_BIOME_NAMES[row[F.biome]!]).toBe(chunk.biome);
  expect(row[F.elev]).toBeCloseTo(chunk.elev, 12);
  expect(row[F.moisture]).toBeCloseTo(chunk.moisture, 12);
  expect(row[F.temp]).toBeCloseTo(chunk.temp, 12);
  expect(row[F.river]).toBe(chunk.river ? 1 : 0);
  expect(row[F.madeira]).toBe(chunk.resources.madeira);
  expect(row[F.pedra]).toBe(chunk.resources.pedra);
  expect(row[F.minerio]).toBe(chunk.resources.minerio);
  expect(row[F.comida]).toBe(chunk.resources.comida);
  if (chunk.settlement === null) {
    expect(row[F.settlementType]).toBe(-1);
    expect(row[F.population]).toBe(0);
    expect(settlementNameFromRow(row)).toBeNull();
  } else {
    expect(WASM_SETTLEMENT_TYPE_NAMES[row[F.settlementType]!])
      .toBe(chunk.settlement.type);
    expect(row[F.population]).toBe(chunk.settlement.population);
    expect(settlementNameFromRow(row)).toBe(chunk.settlement.name);
  }
}

beforeAll(async () => {
  expect(await initWasmCore()).toBe(true);
});

describe("init, diagnósticos e fallback", () => {
  it("instancia o WASM embutido e reporta versão/tamanhos", () => {
    expect(wasmReady()).toBe(true);
    const diag = wasmDiagnostics();
    expect(diag.ready).toBe(true);
    expect(diag.version).toBe(1);
    expect(diag.wasmBytes).toBe(WASM_BYTE_LENGTH);
    expect(diag.wasmBytes).toBeGreaterThan(0);
    expect(diag.base64Chars).toBe(WASM_BASE64.length);
    expect(diag.memoryBytes).toBeGreaterThan(0);
    // Idempotente.
    return expect(initWasmCore()).resolves.toBe(true);
  });

  it("decode base64: válido round-trip, inválido vira null sem lançar", () => {
    const bytes = decodeWasmBase64(WASM_BASE64);
    expect(bytes).not.toBeNull();
    expect(bytes!.length).toBe(WASM_BYTE_LENGTH);
    expect([...bytes!.subarray(0, 4)]).toEqual([0x00, 0x61, 0x73, 0x6d]); // \0asm
    expect(decodeWasmBase64("")).toBeNull();
    expect(decodeWasmBase64("!!!não-é-base64!!!")).toBeNull();
    expect(decodeWasmBase64("abc")).toBeNull(); // comprimento não múltiplo de 4
    expect(decodeWasmBase64("ab=c")).toBeNull(); // padding no meio
  });

  it("instantiate com bytes inválidos devolve null e não derruba o núcleo", async () => {
    expect(await instantiateWasmCore(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(await instantiateWasmCore(new Uint8Array(0))).toBeNull();
    const garbage = decodeWasmBase64("aGVsbG8gd29ybGQ="); // "hello world"
    expect(garbage).not.toBeNull();
    expect(await instantiateWasmCore(garbage!)).toBeNull();
    // Bytes válidos instanciam (handle puro, sem tocar no global).
    const handle = await instantiateWasmCore(decodeWasmBase64(WASM_BASE64)!);
    expect(handle?.version).toBe(1);
    expect(handle?.byteLength).toBe(WASM_BYTE_LENGTH);
    expect(wasmReady()).toBe(true);
  });

  it("núcleo desligado: kernels devolvem null (fallback TS), religa depois", async () => {
    resetWasmCore();
    expect(wasmReady()).toBe(false);
    expect(wasmSeedHash("maloria")).toBeNull();
    expect(wasmWorldgenBatch(1, [0, 0])).toBeNull();
    expect(wasmFindPath(new Float32Array(4).fill(1), 2, 2, 0, 0, 1, 1)).toBeNull();
    expect(wasmSceneCollect({
      x: new Float32Array([0]), y: new Float32Array([0]),
      kind: new Uint8Array([0]), flags: new Uint8Array([0]),
      view: { x0: -1, y0: -1, x1: 1, y1: 1 },
      caps: new Uint32Array([10]), keep: new Float32Array([1]),
    })).toBeNull();
    expect(await initWasmCore()).toBe(true);
    expect(wasmReady()).toBe(true);
  });
});

describe("worldgen WASM vs TS", () => {
  it("seedHash idêntico (inclusive unicode e vazia)", () => {
    for (const seed of ["maloria-teste", "", "a", "reino-123", "çãõ-🌍", "Valdora"]) {
      expect(wasmSeedHash(seed)).toBe(seedHash(seed));
    }
  });

  it("batch bate com generateChunk em grade, várias seeds", () => {
    for (const seed of ["maloria-teste", "outra-seed", "reino-123"]) {
      const coords: number[] = [];
      for (let cy = -25; cy < 25; cy++) {
        for (let cx = -25; cx < 25; cx++) coords.push(cx, cy);
      }
      const rows = wasmWorldgenBatch(seedHash(seed), coords);
      expect(rows).not.toBeNull();
      expect(rows!.length).toBe(2500 * WORLDGEN_STRIDE);
      let settlements = 0;
      for (let i = 0; i < 2500; i++) {
        const chunk = generateChunk(seed, coords[i * 2]!, coords[i * 2 + 1]!);
        expectRowMatchesChunk(rows!.subarray(i * WORLDGEN_STRIDE, (i + 1) * WORLDGEN_STRIDE), chunk);
        if (chunk.settlement) settlements++;
      }
      expect(settlements).toBeGreaterThan(0); // a grade exercita assentamento
    }
  });

  it("chance 1 / distância 0: assentamentos, tipos, população e nomes batem", () => {
    const seed = "assentamentos";
    const coords: number[] = [];
    for (let cy = 0; cy < 40; cy++) for (let cx = 0; cx < 40; cx++) coords.push(cx, cy);
    const rows = wasmWorldgenBatch(seedHash(seed), coords, {
      minSettlementDist: 0, settlementChance: 1,
    })!;
    const types = new Set<string>();
    for (let i = 0; i < 1600; i++) {
      const chunk = generateChunk(seed, coords[i * 2]!, coords[i * 2 + 1]!, {
        minSettlementDist: 0, settlementChance: 1,
      });
      expectRowMatchesChunk(rows.subarray(i * WORLDGEN_STRIDE, (i + 1) * WORLDGEN_STRIDE), chunk);
      if (chunk.settlement) types.add(chunk.settlement.type);
    }
    expect(types.size).toBeGreaterThanOrEqual(2);
  });

  it("coordenadas enormes e negativas batem (hi/lo i32)", () => {
    const seed = "longe";
    const coords = [
      1_000_000, -999_999,
      2 ** 40, -(2 ** 40),
      -(2 ** 40) - 12345, 2 ** 40 + 6789,
      2 ** 32, -1,
      -1, 2 ** 32,
      2 ** 53 - 1, -(2 ** 53 - 1),
    ];
    const rows = wasmWorldgenBatch(seedHash(seed), coords)!;
    for (let i = 0; i < coords.length / 2; i++) {
      const chunk = generateChunk(seed, coords[i * 2]!, coords[i * 2 + 1]!);
      expectRowMatchesChunk(rows.subarray(i * WORLDGEN_STRIDE, (i + 1) * WORLDGEN_STRIDE), chunk);
    }
  });

  it("entrada inválida devolve null; batch vazio devolve view vazia", () => {
    expect(wasmWorldgenBatch(1, [0])).toBeNull(); // ímpar
    expect(wasmWorldgenBatch(1, [0.5, 0])).toBeNull(); // não inteiro
    expect(wasmWorldgenBatch(1, [0, 0], { settlementChance: 2 })).toBeNull();
    expect(wasmWorldgenBatch(1, [])!.length).toBe(0);
    expect(BIOMES).toEqual([...WASM_BIOME_NAMES]);
  });
});

describe("A* WASM", () => {
  const grid = (w: number, h: number, fill = 1) => new Float32Array(w * h).fill(fill);

  it("rota livre, contorno por vão e caminho válido passo a passo", () => {
    const costs = grid(11, 11);
    for (let y = 0; y < 11; y++) if (y !== 8) costs[y * 11 + 5] = 0;
    const result = wasmFindPath(costs, 11, 11, 1, 5, 9, 5)!;
    expect(result.reached).toBe(true);
    expect(result.cells[result.cells.length - 1]).toBe(5 * 11 + 9);
    expect([...result.cells]).toContain(8 * 11 + 5);
    let prev = { x: 1, y: 5 };
    for (const cell of result.cells) {
      const x = cell % 11;
      const y = Math.floor(cell / 11);
      expect(costs[cell]).toBeGreaterThan(0);
      expect(Math.abs(x - prev.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(y - prev.y)).toBeLessThanOrEqual(1);
      if (x !== prev.x && y !== prev.y) {
        expect(costs[prev.y * 11 + x]).toBeGreaterThan(0); // sem cortar quina
        expect(costs[y * 11 + prev.x]).toBeGreaterThan(0);
      }
      prev = { x, y };
    }
  });

  it("sem rota: melhor alcançável encostado na parede, sem atravessar", () => {
    const costs = grid(11, 11);
    for (let y = 0; y < 11; y++) costs[y * 11 + 5] = 0;
    const result = wasmFindPath(costs, 11, 11, 1, 5, 9, 5)!;
    expect(result.reached).toBe(false);
    expect(result.best % 11).toBe(4);
    for (const cell of result.cells) expect(cell % 11).toBeLessThan(5);
  });

  it("prefere estrada barata, respeita teto e valida entrada", () => {
    const costs = grid(21, 7, 0.32);
    for (let x = 1; x < 20; x++) costs[3 * 21 + x] = 5;
    const result = wasmFindPath(costs, 21, 7, 0, 3, 20, 3)!;
    expect(result.reached).toBe(true);
    const expensive = [...result.cells].filter((c) => costs[c]! > 1).length;
    expect(expensive).toBeLessThanOrEqual(1);

    const capped = wasmFindPath(grid(50, 50), 50, 50, 0, 0, 49, 49, 18, 5)!;
    expect(capped.expanded).toBeLessThanOrEqual(5);
    expect(capped.reached).toBe(false);

    expect(wasmFindPath(grid(5, 5), 5, 5, -1, 0, 4, 4)).toBeNull();
    const blockedStart = grid(5, 5);
    blockedStart[0] = 0;
    expect(wasmFindPath(blockedStart, 5, 5, 0, 0, 4, 4)).toBeNull();
    const same = wasmFindPath(grid(5, 5), 5, 5, 2, 2, 2, 2)!;
    expect(same.reached).toBe(true);
    expect(same.cells.length).toBe(0);
  });
});

describe("scene collect WASM", () => {
  it("viewport+anel, ordem por y estável, caps e contagens", () => {
    const result = wasmSceneCollect({
      x: new Float32Array([50, 50, 50, 500, 50, -10, -10.1]),
      y: new Float32Array([30, 10, 20, 50, 20, 50, 50]),
      kind: new Uint8Array(7),
      flags: new Uint8Array(7),
      view: { x0: 0, y0: 0, x1: 100, y1: 100 },
      pad: 10,
      caps: new Uint32Array([100]),
      keep: new Float32Array([1]),
      seed: 7,
    })!;
    expect([...result.indices]).toEqual([1, 2, 4, 0, 5]);
    expect(result.total).toBe(5);
    expect([...result.counts]).toEqual([5]);
  });

  it("caps por kind, keep-fraction determinística e flags", () => {
    const n = 2000;
    const input = {
      x: new Float32Array(n).fill(50),
      y: new Float32Array(n).fill(50),
      kind: new Uint8Array(n),
      flags: new Uint8Array(n),
      view: { x0: 0, y0: 0, x1: 100, y1: 100 },
      caps: new Uint32Array([100_000]),
      keep: new Float32Array([0.5]),
      seed: 1234,
    };
    const a = [...wasmSceneCollect(input)!.indices];
    const b = [...wasmSceneCollect(input)!.indices];
    expect(a).toEqual(b);
    expect(a.length / n).toBeGreaterThan(0.42);
    expect(a.length / n).toBeLessThan(0.58);

    const flagged = wasmSceneCollect({
      x: new Float32Array([500, 50, 50]),
      y: new Float32Array([500, 10, 20]),
      kind: new Uint8Array([0, 0, 0]),
      flags: new Uint8Array([SCENE_FLAG_FORCE, SCENE_FLAG_EXCLUDE, 0]),
      view: { x0: 0, y0: 0, x1: 100, y1: 100 },
      caps: new Uint32Array([0]),
      keep: new Float32Array([0]),
    })!;
    expect([...flagged.indices]).toEqual([0]);
  });

  it("double-buffer alterna o índice ativo a cada collect", () => {
    const input = {
      x: new Float32Array([50, 50]),
      y: new Float32Array([10, 20]),
      kind: new Uint8Array([0, 0]),
      flags: new Uint8Array([0, 0]),
      view: { x0: 0, y0: 0, x1: 100, y1: 100 },
      caps: new Uint32Array([10]),
      keep: new Float32Array([1]),
    };
    const first = wasmSceneCollect(input)!;
    const firstIndices = [...first.indices];
    const second = wasmSceneCollect({ ...input, caps: new Uint32Array([1]) })!;
    expect(second.activeIndex).toBe(1 - first.activeIndex);
    expect([...second.indices]).toEqual([0]);
    // O resultado anterior (cópia conferida) era o collect completo.
    expect(firstIndices).toEqual([0, 1]);
    const third = wasmSceneCollect(input)!;
    expect(third.activeIndex).toBe(first.activeIndex);
  });
});

describe("partículas e agentes WASM", () => {
  it("partículas batem com ParticlePool.update do TS", () => {
    const kinds = ["rain", "leaf", "snow", "petal", "heat", "spark", "dust", "burst"] as const;
    const make = () => {
      const pool = new ParticlePool(512);
      for (let i = 0; i < 300; i++) {
        pool.spawn(
          kinds[i % 8]!, (i * 37) % 400, (i * 53) % 300,
          ((i % 7) - 3) * 4, ((i % 5) - 2) * 6,
          0.2 + (i % 10) * 0.15, 2, i * 1000,
        );
      }
      return pool;
    };
    const ts = make();
    const wasm = make();
    const bounds = { x0: -50, y0: -50, x1: 450, y1: 350 };
    for (let tick = 0; tick < 60; tick++) {
      const diedTs = ts.update(1 / 60, tick / 60, bounds);
      const result = wasmParticlesUpdate(wasm, wasm.count, 1 / 60, tick / 60, bounds)!;
      expect(result.died).toBe(diedTs);
      wasm.count = result.count;
      expect(wasm.count).toBe(ts.count);
    }
    for (let i = 0; i < ts.count; i++) {
      expect(wasm.x[i]).toBeCloseTo(ts.x[i]!, 4);
      expect(wasm.y[i]).toBeCloseTo(ts.y[i]!, 4);
      expect(wasm.vy[i]).toBeCloseTo(ts.vy[i]!, 4);
      expect(wasm.kind[i]).toBe(ts.kind[i]);
      expect(wasm.color[i]).toBe(ts.color[i]);
    }
  });

  it("agentes andam, encaixam no alvo e marcam chegada", () => {
    const x = new Float32Array([0, 0, 5]);
    const y = new Float32Array([0, 0, 5]);
    const arrived = new Uint8Array(3);
    const count = wasmAgentsStep(
      x, y,
      new Float32Array([30, 3, 5]),
      new Float32Array([40, 4, 5]),
      new Float32Array([50, 50, 50]),
      3, 0.1, 0, arrived,
    );
    expect(count).toBe(2);
    expect([...arrived]).toEqual([0, 1, 1]);
    expect(x[0]).toBeCloseTo(3, 5);
    expect(y[0]).toBeCloseTo(4, 5);
    expect([x[1], y[1]]).toEqual([3, 4]);
  });
});
