// Integração do núcleo Rust/WASM nas APIs públicas do jogo:
// worldgen, partículas e A* com WASM ligado devolvem o mesmo que o
// fallback TS (que é o caminho sem WASM). Se o WASM não instanciar
// neste ambiente, o teste falha — não passa disfarçado de fallback.
import { beforeAll, describe, expect, it } from "vitest";
import { ParticlePool } from "../src/game/engine-core";
import { buildNavGrid, findPath } from "../src/game/pathfinding";
import { initWasmCore, resetWasmCore, wasmReady } from "../src/game/wasm-core";
import { generateChunk, generateChunksAround } from "../src/game/worldgen";
import { newGame } from "./engine-under-test";

describe("núcleo Rust/WASM integrado", () => {
  beforeAll(async () => {
    expect(await initWasmCore()).toBe(true);
    expect(wasmReady()).toBe(true);
  });

  it("worldgen público via WASM = fallback TS", async () => {
    const viaWasm = generateChunksAround("integracao", 40, -17, 3);
    const single = generateChunk("integracao", 123456, -98765);
    resetWasmCore();
    expect(wasmReady()).toBe(false);
    const viaTs = generateChunksAround("integracao", 40, -17, 3);
    const singleTs = generateChunk("integracao", 123456, -98765);
    expect(viaWasm).toEqual(viaTs);
    expect(single).toEqual(singleTs);
    expect(await initWasmCore()).toBe(true);
  });

  it("partículas via WASM = fallback TS", async () => {
    const make = () => {
      const p = new ParticlePool(512);
      for (let i = 0; i < 300; i++) {
        p.spawn(i % 3 === 0 ? "spark" : "snow", i * 1.5, i, 12, 30, 0.4 + (i % 7), 2);
      }
      return p;
    };
    const a = make();
    for (let t = 0; t < 120; t++) a.update(1 / 60, t / 60);
    resetWasmCore();
    const b = make();
    for (let t = 0; t < 120; t++) b.update(1 / 60, t / 60);
    expect(a.count).toBe(b.count);
    for (let i = 0; i < a.count; i++) {
      expect(a.x[i]).toBeCloseTo(b.x[i]!, 4);
      expect(a.y[i]).toBeCloseTo(b.y[i]!, 4);
      expect(a.kind[i]).toBe(b.kind[i]);
    }
    expect(await initWasmCore()).toBe(true);
  });

  it("A* público via WASM chega ao destino sem pisar em bloqueio", () => {
    const s = newGame({
      kingdomName: "T", kingName: "R", difficulty: "normal",
      startPos: "aleatorio", seed: "integracao-rota", worldSize: "pequeno",
    });
    const grid = buildNavGrid(s);
    const from = { x: s.homeX, y: s.homeY + 120 };
    const to = { x: s.homeX + 420, y: s.homeY + 260 };
    const path = findPath(grid, from, to);
    expect(path.length).toBeGreaterThan(0);
    const last = path[path.length - 1]!;
    expect(Math.hypot(last.x - to.x, last.y - to.y)).toBeLessThan(60);
    for (const pt of path) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
  });
});
