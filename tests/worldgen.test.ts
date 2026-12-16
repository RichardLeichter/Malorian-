import { describe, expect, it } from "vitest";
import {
  BIOMES, BIOME_RESOURCE_BASE, CHUNK_SIZE, ChunkCache, MOUNTAIN_LEVEL,
  SEA_LEVEL, biomeAt, chunkKey, climateAt, generateChunk, generateChunkRing,
  generateChunksAround, noise2, parseChunkKey, riverAt, seedHash,
  type GeneratedChunk,
} from "../src/game/worldgen";

const SEED = "maloria-teste";

describe("seed e ruído global", () => {
  it("seedHash é determinístico, uint32 e separa seeds", () => {
    expect(seedHash(SEED)).toBe(seedHash(SEED));
    expect(seedHash(SEED)).not.toBe(seedHash("outra-seed"));
    expect(seedHash("")).not.toBe(seedHash(SEED));
    for (const s of [SEED, "a", "reino-123", "çãõ-🌍"]) {
      const h = seedHash(s);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(4294967296);
    }
    // Número = hash já calculado (atalho sem re-hashear a string).
    expect(seedHash(seedHash(SEED))).toBe(seedHash(SEED));
    expect(noise2(seedHash(SEED), 100, 200)).toBe(noise2(SEED, 100, 200));
  });

  it("noise2 fica em [0,1], é determinístico e varia com a distância", () => {
    const values = new Set<number>();
    for (let i = -20; i <= 20; i++) {
      for (let j = -20; j <= 20; j++) {
        const v = noise2(SEED, i * 977, j * 977);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        values.add(Math.round(v * 20));
      }
    }
    expect(values.size).toBeGreaterThan(10); // não é campo chapado
    expect(noise2(SEED, 1234, -5678)).toBe(noise2(SEED, 1234, -5678));
    expect(noise2(SEED, 1234, -5678, 1)).not.toBe(noise2(SEED, 1234, -5678, 2));
  });

  it("ruído e clima são contínuos na borda entre chunks (sem emenda)", () => {
    const eps = 0.001;
    for (let y = -5000; y < 5000; y += 137) {
      // Borda vertical x=320 (entre chunk 0 e 1) e horizontal y=-320.
      expect(Math.abs(noise2(SEED, 320 - eps, y) - noise2(SEED, 320 + eps, y)))
        .toBeLessThan(0.001);
      const a = climateAt(SEED, 320 - eps, y);
      const b = climateAt(SEED, 320 + eps, y);
      expect(Math.abs(a.elev - b.elev)).toBeLessThan(0.001);
      expect(Math.abs(a.moisture - b.moisture)).toBeLessThan(0.001);
      expect(Math.abs(a.temp - b.temp)).toBeLessThan(0.001);
      const c = climateAt(SEED, y, -320 - eps);
      const d = climateAt(SEED, y, -320 + eps);
      expect(Math.abs(c.elev - d.elev)).toBeLessThan(0.001);
    }
    // Centros de chunks vizinhos também não saltam (relevo gradual).
    let maxJump = 0;
    for (let cx = -40; cx < 40; cx++) {
      const a = generateChunk(SEED, cx, 7);
      const b = generateChunk(SEED, cx + 1, 7);
      maxJump = Math.max(maxJump, Math.abs(a.elev - b.elev));
    }
    expect(maxJump).toBeLessThan(0.4);
  });
});

describe("biomas e recursos", () => {
  it("todos os 8 biomas aparecem longe da origem, em qualquer direção", () => {
    const counts = new Map<string, number>();
    for (let i = -30; i <= 30; i++) {
      for (let j = -30; j <= 30; j++) {
        const biome = biomeAt(SEED, i * 5000 + 123, j * 5000 - 456);
        counts.set(biome, (counts.get(biome) ?? 0) + 1);
      }
    }
    for (const biome of BIOMES) expect(counts.get(biome) ?? 0).toBeGreaterThan(0);
    // Nenhum bioma domina o mundo inteiro nem é raridade absoluta.
    for (const biome of BIOMES) {
      const share = (counts.get(biome) ?? 0) / (61 * 61);
      expect(share).toBeGreaterThan(0.01);
      expect(share).toBeLessThan(0.45);
    }
  });

  it("biomeAt concorda com o chunk e montanha/oceano vêm da elevação", () => {
    for (let cy = -15; cy <= 15; cy += 3) {
      for (let cx = -15; cx <= 15; cx += 3) {
        const chunk = generateChunk(SEED, cx, cy);
        const center = biomeAt(
          SEED, (cx + 0.5) * CHUNK_SIZE, (cy + 0.5) * CHUNK_SIZE,
        );
        expect(chunk.biome).toBe(center);
        if (chunk.biome === "montanha") expect(chunk.elev).toBeGreaterThanOrEqual(MOUNTAIN_LEVEL);
        if (chunk.biome === "oceano") expect(chunk.elev).toBeLessThan(SEA_LEVEL);
        expect(chunk.elev).toBeGreaterThanOrEqual(0);
        expect(chunk.elev).toBeLessThanOrEqual(1);
        expect(chunk.moisture).toBeGreaterThanOrEqual(0);
        expect(chunk.moisture).toBeLessThanOrEqual(1);
        expect(chunk.temp).toBeGreaterThanOrEqual(0);
        expect(chunk.temp).toBeLessThanOrEqual(1);
      }
    }
  });

  it("cada bioma tem recurso próprio e o chunk respeita a tabela", () => {
    // Destaques da tabela base.
    expect(BIOME_RESOURCE_BASE.floresta.madeira)
      .toBeGreaterThan(BIOME_RESOURCE_BASE.deserto.madeira * 10);
    expect(BIOME_RESOURCE_BASE.montanha.minerio)
      .toBeGreaterThan(BIOME_RESOURCE_BASE.planicie.minerio * 10);
    expect(BIOME_RESOURCE_BASE.planicie.comida)
      .toBeGreaterThan(BIOME_RESOURCE_BASE.deserto.comida * 10);
    expect(BIOME_RESOURCE_BASE.oceano.madeira).toBe(0);

    const found = new Map<string, GeneratedChunk>();
    for (let cy = -60; cy < 60 && found.size < BIOMES.length; cy++) {
      for (let cx = -60; cx < 60; cx++) {
        const chunk = generateChunk(SEED, cx, cy);
        if (!found.has(chunk.biome)) found.set(chunk.biome, chunk);
      }
    }
    expect(found.size).toBe(BIOMES.length);
    const floresta = found.get("floresta")!;
    const deserto = found.get("deserto")!;
    const montanha = found.get("montanha")!;
    const oceano = found.get("oceano")!;
    expect(floresta.resources.madeira).toBeGreaterThan(deserto.resources.madeira);
    expect(montanha.resources.pedra).toBeGreaterThan(floresta.resources.pedra);
    expect(montanha.resources.minerio).toBeGreaterThan(floresta.resources.minerio);
    expect(oceano.resources).toMatchObject({ madeira: 0, pedra: 0, minerio: 0 });
    for (const chunk of found.values()) {
      for (const value of Object.values(chunk.resources)) {
        expect(Number.isInteger(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe("generateChunk determinístico", () => {
  it("mesma seed + mesmo chunk = mesmo resultado, em qualquer ordem", () => {
    const coords: Array<[number, number]> = [];
    for (let cy = -8; cy <= 8; cy += 2)
      for (let cx = -8; cx <= 8; cx += 2) coords.push([cx, cy]);

    const forward = new Map(coords.map(([cx, cy]) => {
      const chunk = generateChunk(SEED, cx, cy);
      return [chunk.key, chunk] as const;
    }));
    // Ordem invertida/embaralhada não muda nada (sem estado global).
    const shuffled = [...coords].reverse();
    for (const [cx, cy] of shuffled)
      expect(generateChunk(SEED, cx, cy)).toEqual(forward.get(chunkKey(cx, cy)));

    // Seed diferente gera mundo diferente em algum lugar da amostra.
    const differs = coords.some(([cx, cy]) => {
      const a = generateChunk(SEED, cx, cy);
      const b = generateChunk("outra-seed", cx, cy);
      return a.biome !== b.biome || a.elev !== b.elev || a.river !== b.river;
    });
    expect(differs).toBe(true);
  });

  it("retorna exatamente a forma combinada", () => {
    const chunk = generateChunk(SEED, 3, -4);
    expect(Object.keys(chunk).sort()).toEqual([
      "biome", "cx", "cy", "elev", "key", "moisture",
      "resources", "river", "settlement", "temp",
    ]);
    expect(chunk).toMatchObject({ cx: 3, cy: -4, key: "3,-4" });
    expect(typeof chunk.river).toBe("boolean");
    expect(Object.keys(chunk.resources).sort())
      .toEqual(["comida", "madeira", "minerio", "pedra"]);
  });

  it("coordenadas enormes e negativas funcionam sem teto prático", () => {
    const coords: Array<[number, number]> = [
      [1_000_000_000, -1_000_000_000],
      [-1_000_000_000_000, 1_000_000_000_000],
      [2 ** 31, -(2 ** 31)],
      [-(2 ** 40), 2 ** 40],
      [Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER],
      [-1, -1],
    ];
    for (const [cx, cy] of coords) {
      const chunk = generateChunk(SEED, cx, cy);
      expect(chunk.key).toBe(`${cx},${cy}`);
      expect(parseChunkKey(chunk.key)).toEqual({ cx, cy });
      expect(BIOMES).toContain(chunk.biome);
      for (const v of [chunk.elev, chunk.moisture, chunk.temp]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      // Determinístico também lá longe, e vizinho continua gradual.
      expect(generateChunk(SEED, cx, cy)).toEqual(chunk);
    }
    // Biomas continuam variando a 1e9 de chunks da origem.
    const farBiomes = new Set<string>();
    for (let i = 0; i < 40; i++)
      for (let j = 0; j < 40; j++)
        farBiomes.add(generateChunk(SEED, 1_000_000_000 + i * 37, -1_000_000_000 + j * 37).biome);
    expect(farBiomes.size).toBeGreaterThanOrEqual(5);
  });

  it("chunkKey/parse fazem roundtrip e rejeitam chave inválida", () => {
    expect(chunkKey(0, 0)).toBe("0,0");
    expect(chunkKey(-12, 345)).toBe("-12,345");
    expect(parseChunkKey("-12,345")).toEqual({ cx: -12, cy: 345 });
    expect(parseChunkKey("0,0")).toEqual({ cx: 0, cy: 0 });
    for (const bad of ["", "1", "1,2,3", "a,b", "1.5,2", "1,", " 1,2", "1,2 "])
      expect(parseChunkKey(bad)).toBeNull();
  });

  it("coordenada de chunk inválida é erro, não mundo silencioso", () => {
    expect(() => generateChunk(SEED, 1.5, 0)).toThrow(RangeError);
    expect(() => generateChunk(SEED, Number.NaN, 0)).toThrow(RangeError);
    expect(() => generateChunk(SEED, 0, Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => biomeAt(SEED, Number.NaN, 0)).toThrow(RangeError);
  });
});

describe("rio contínuo por crista de ruído", () => {
  it("rio aparece em fração sã da terra e quase nunca isolado", () => {
    const riverKeys = new Set<string>();
    let eligible = 0;
    for (let cy = -40; cy < 40; cy++) {
      for (let cx = -40; cx < 40; cx++) {
        const chunk = generateChunk(SEED, cx, cy);
        if (chunk.biome === "oceano" || chunk.biome === "montanha") {
          expect(chunk.river).toBe(false); // foz/pico não têm rio
          continue;
        }
        eligible++;
        if (chunk.river) riverKeys.add(chunk.key);
      }
    }
    const share = riverKeys.size / eligible;
    expect(share).toBeGreaterThan(0.03);
    expect(share).toBeLessThan(0.3);

    // Continuidade: chunk de rio tem vizinho de rio (a linha atravessa
    // chunks); isolados só nas pontas (foz no oceano, nascente na montanha).
    let isolated = 0;
    for (const key of riverKeys) {
      const { cx, cy } = parseChunkKey(key)!;
      let hasNeighbor = false;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          if ((dx || dy) && riverKeys.has(chunkKey(cx + dx, cy + dy)))
            hasNeighbor = true;
      if (!hasNeighbor) isolated++;
    }
    expect(isolated / riverKeys.size).toBeLessThan(0.1);
    expect(riverAt(SEED, 100, 100)).toBe(riverAt(SEED, 100, 100));
  });
});

describe("assentamentos raros e determinísticos", () => {
  it("são raros, dos três tipos, nunca em oceano/montanha", () => {
    let total = 0;
    let settlements = 0;
    const types = new Set<string>();
    for (let cy = -60; cy < 60; cy++) {
      for (let cx = -60; cx < 60; cx++) {
        const chunk = generateChunk(SEED, cx, cy);
        total++;
        if (!chunk.settlement) continue;
        settlements++;
        types.add(chunk.settlement.type);
        expect(chunk.biome).not.toBe("oceano");
        expect(chunk.biome).not.toBe("montanha");
        expect(chunk.settlement.name.length).toBeGreaterThan(3);
        expect(chunk.settlement.population).toBeGreaterThan(0);
        if (chunk.settlement.type === "reino")
          expect(chunk.settlement.population).toBeGreaterThanOrEqual(800);
        if (chunk.settlement.type === "acampamento")
          expect(chunk.settlement.population).toBeLessThanOrEqual(60);
      }
    }
    expect(settlements).toBeGreaterThan(0);
    expect(settlements / total).toBeLessThan(0.03); // raro: < 3% dos chunks
    expect(types).toEqual(new Set(["reino", "vila", "acampamento"]));
  });

  it("mesmo chunk = mesmo assentamento (nome, tipo, população)", () => {
    let found: GeneratedChunk | undefined;
    outer: for (let cy = -80; cy < 80; cy++) {
      for (let cx = -80; cx < 80; cx++) {
        const chunk = generateChunk(SEED, cx, cy);
        if (chunk.settlement) { found = chunk; break outer; }
      }
    }
    expect(found?.settlement).toBeTruthy();
    expect(generateChunk(SEED, found!.cx, found!.cy)).toEqual(found);
  });

  it("distância mínima da origem é respeitada e configurável", () => {
    // Padrão: nada nasce a menos de 8 chunks da origem, mesmo forçando
    // a chance (distância euclidiana: o canto 7,7 já está fora do raio).
    for (let cy = -7; cy <= 7; cy++)
      for (let cx = -7; cx <= 7; cx++)
        if (Math.hypot(cx, cy) < 8)
          expect(generateChunk(SEED, cx, cy, { settlementChance: 1 }).settlement)
            .toBeNull();

    // minSettlementDist maior empurra os assentamentos para mais longe.
    for (let cy = -30; cy <= 30; cy += 2)
      for (let cx = -30; cx <= 30; cx += 2)
        expect(generateChunk(SEED, cx, cy, {
          settlementChance: 1, minSettlementDist: 100,
        }).settlement).toBeNull();

    // Zerando a distância e forçando a chance, terra firme perto da origem
    // ganha assentamento; chance 0 desliga em qualquer lugar.
    let nearOrigin = 0;
    for (let cy = -3; cy <= 3; cy++) {
      for (let cx = -3; cx <= 3; cx++) {
        const chunk = generateChunk(SEED, cx, cy, {
          settlementChance: 1, minSettlementDist: 0,
        });
        if (chunk.biome !== "oceano" && chunk.biome !== "montanha") {
          expect(chunk.settlement).not.toBeNull();
          nearOrigin++;
        }
        expect(generateChunk(SEED, cx, cy, {
          settlementChance: 0, minSettlementDist: 0,
        }).settlement).toBeNull();
      }
    }
    expect(nearOrigin).toBeGreaterThan(0);
    expect(() => generateChunk(SEED, 50, 50, { minSettlementDist: -1 }))
      .toThrow(RangeError);
    expect(() => generateChunk(SEED, 50, 50, { settlementChance: 2 }))
      .toThrow(RangeError);
  });
});

describe("anel e vizinhança sob demanda", () => {
  it("anel gera só a borda do raio pedido, sem duplicar", () => {
    expect(generateChunkRing(SEED, 5, -5, 0).map((c) => c.key)).toEqual(["5,-5"]);
    const ring = generateChunkRing(SEED, 100, -100, 3);
    expect(ring.length).toBe(24); // 8 * raio
    expect(new Set(ring.map((c) => c.key)).size).toBe(24);
    for (const chunk of ring) {
      expect(Math.max(Math.abs(chunk.cx - 100), Math.abs(chunk.cy + 100))).toBe(3);
      // Anel é só generateChunk sob demanda: mesmo resultado chunk a chunk.
      expect(chunk).toEqual(generateChunk(SEED, chunk.cx, chunk.cy));
    }
    expect(() => generateChunkRing(SEED, 0, 0, -1)).toThrow(RangeError);
  });

  it("vizinhança gera o quadrado cheio ao redor do ponto", () => {
    const around = generateChunksAround(SEED, -1000, 2000, 2);
    expect(around.length).toBe(25);
    expect(around.some((c) => c.key === "-1000,2000")).toBe(true);
    expect(new Set(around.map((c) => c.key)).size).toBe(25);
  });
});

describe("cache LRU de chunks com teto", () => {
  it("respeita teto de entradas e de bytes explorando sem parar", () => {
    const cache = new ChunkCache(SEED, { maxEntries: 10 });
    for (let i = 0; i < 200; i++) cache.get(i, -i);
    expect(cache.size).toBeLessThanOrEqual(10);
    expect(cache.bytes).toBeLessThanOrEqual(10 * 256);

    const byteCapped = new ChunkCache(SEED, { maxEntries: 1000, maxBytes: 256 * 5 });
    for (let i = 0; i < 50; i++) byteCapped.get(i, i);
    expect(byteCapped.size).toBeLessThanOrEqual(5);
    expect(byteCapped.bytes).toBeLessThanOrEqual(256 * 5);
  });

  it("hit devolve a mesma referência; despejado regera idêntico", () => {
    const cache = new ChunkCache(SEED, { maxEntries: 3 });
    const a = cache.get(10, 10);
    expect(cache.get(10, 10)).toBe(a);
    const b = cache.get(11, 10);
    cache.get(12, 10);
    expect(cache.get(10, 10)).toBe(a); // uso recente protege do despejo
    cache.get(13, 10); // estoura o teto: sai o menos usado (11,10)
    expect(cache.size).toBe(3);
    expect(cache.get(10, 10)).toBe(a);
    const regenerated = cache.get(11, 10);
    expect(regenerated).not.toBe(b);
    expect(regenerated).toEqual(b);
    expect(regenerated).toEqual(generateChunk(SEED, 11, 10));
  });

  it("anel/vizinhança pelo cache reusam chunks já gerados", () => {
    const cache = new ChunkCache(SEED, { maxEntries: 100 });
    const first = cache.around(0, 0, 2);
    expect(first.length).toBe(25);
    expect(cache.size).toBe(25);
    const second = cache.around(0, 0, 2);
    second.forEach((chunk, i) => expect(chunk).toBe(first[i]));
    const ring = cache.ring(0, 0, 3);
    expect(ring.length).toBe(24);
    expect(cache.size).toBe(49);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.bytes).toBe(0);
  });
});
