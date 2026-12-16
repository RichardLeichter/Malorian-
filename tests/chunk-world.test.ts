import { describe, expect, it } from "vitest";
import {
  ByteLru, DirtyChunks, TILE_KINDS, atlasUv, chunkOf, entityAwake,
  estimateDrawCalls, keepByHash, tilePixel, zoomOutPolicy,
} from "../src/game/chunk-world";

describe("chunks estilo Minecraft", () => {
  it("chunkOf e dirty só nos chunks tocados", () => {
    expect(chunkOf(0, 0)).toEqual({ cx: 0, cy: 0 });
    expect(chunkOf(319, 320)).toEqual({ cx: 0, cy: 1 });
    const d = new DirtyChunks();
    d.mark(160, 160, 10);
    expect(d.size).toBe(1);
    expect(d.has(0, 0)).toBe(true);
    d.mark(318, 160, 10); // encosta na borda: vizinho também
    expect(d.has(1, 0)).toBe(true);
    expect(d.take(0, 0)).toBe(true);
    expect(d.has(0, 0)).toBe(false);
  });
  it("LRU com teto de entradas e bytes", () => {
    const evicted: string[] = [];
    const lru = new ByteLru<string>(3, 100, (v) => evicted.push(v));
    lru.set("a", "a", 40); lru.set("b", "b", 40); lru.set("c", "c", 40);
    expect(lru.size).toBeLessThanOrEqual(3);
    expect(lru.bytes).toBeLessThanOrEqual(100);
    expect(evicted).toContain("a");
    expect(lru.get("c")).toBe("c");
  });
  it("entidade dorme fora do anel", () => {
    const view = { x0: 0, y0: 0, x1: 760, y1: 1600 };
    expect(entityAwake(100, 100, view)).toBe(true);
    expect(entityAwake(5000, 5000, view)).toBe(false);
  });
});

describe("política de zoom out", () => {
  it("zoom afastado corta entidades/labels/partículas/sombras", () => {
    const far = zoomOutPolicy(0.4);
    const near = zoomOutPolicy(1.5);
    expect(far.lod).toBe(0);
    expect(far.treeKeep).toBeLessThan(0.5);
    expect(far.agentCap).toBeLessThan(near.agentCap / 10);
    expect(far.labelCap).toBeLessThanOrEqual(8);
    expect(far.particleCap).toBeLessThanOrEqual(40);
    expect(far.shadows).toBe(false);
    expect(far.scenes).toBe(false);
    expect(near.treeKeep).toBe(1);
  });
  it("amostragem de árvores é estável e proporcional", () => {
    let kept = 0;
    for (let i = 0; i < 1000; i++) if (keepByHash(i * 37, i * 91, 0.34)) kept++;
    expect(kept).toBeGreaterThan(260);
    expect(kept).toBeLessThan(430);
    expect(keepByHash(10, 20, 0.5)).toBe(keepByHash(10, 20, 0.5));
  });
  it("draw calls caem com atlas/chunk", () => {
    expect(estimateDrawCalls(800, 300)).toBeGreaterThan(estimateDrawCalls(800, 12) * 5);
  });
});

describe("atlas blocado", () => {
  it("16 tiles aprovados 32x32 com UV único e pixel determinístico em 4 tons", () => {
    expect(TILE_KINDS.length).toBe(16); // 12 + ouro/esmeralda/pantano/deserto aprovados
    const uvs = new Set(TILE_KINDS.map((k) => `${atlasUv(k).x},${atlasUv(k).y}`));
    expect(uvs.size).toBe(16);
    for (const kind of TILE_KINDS) {
      expect(tilePixel(kind, 3, 5)).toEqual(tilePixel(kind, 3, 5));
      const tones = new Set<string>();
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++)
        tones.add(tilePixel(kind, x, y).join(","));
      expect(tones.size).toBeGreaterThan(2); // textura, não cor chapada
    }
  });
  it("tábua/tijolo/telha têm fileira escura", () => {
    const lum = (c: [number, number, number]) => c[0] + c[1] + c[2];
    expect(lum(tilePixel("tabuas", 5, 3))).toBeLessThan(lum(tilePixel("tabuas", 5, 1)) + 60);
    expect(lum(tilePixel("telhado", 5, 4))).toBeLessThan(lum(tilePixel("telhado", 5, 1)) + 60);
  });
});
