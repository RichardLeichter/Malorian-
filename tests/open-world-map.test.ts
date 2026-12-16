import { describe, expect, it } from "vitest";
import {
  addDrawing, createCustomField, customFieldCheck, migrateSave, newGame,
  placeBuilding, placementError, playerTerritory, toggleMarkNode,
  worldResourceNodes, type GameState,
} from "../src/game/engine";
import {
  CAPITAL, WORLD_H, WORLD_OX, WORLD_OY, WORLD_W, biomeInfoAt,
  generatedResourceNodesInChunk, isSeaAt, isWaterAt,
  outsideInitialContinent,
} from "../src/game/data";
import {
  chunkCoordAt, chunkRevealedByFog, fogAlphaAt, fogRadiusForTier,
  fogSources, generatedChunkPlan, isGeneratedChunk, territoryPaint,
} from "../src/game/open-world";
import { generateChunk } from "../src/game/worldgen";
import { buildNavGrid, canStand, findPath, worldToCell } from "../src/game/pathfinding";

// Acha, de forma determinística, uma direção de terra firme da capital
// até fora do continente inicial (sem cruzar mar) para a estrada teste.
function expansion(seed: string): {
  s: GameState; target: { x: number; y: number };
  points: [number, number][];
} {
  const s = newGame({
    kingdomName: "Teste", kingName: "Rei Teste",
    difficulty: "normal", startPos: "aleatorio", seed,
  });
  s.wood = 100000; s.stone = 100000; s.gold = 100000; s.food = 100000;
  s.jobs.construtores = Math.max(2, s.jobs.construtores);
  const dirs: [number, number][] = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707],
  ];
  for (const [dx, dy] of dirs) {
    for (let dist = 900; dist <= 5200; dist += 160) {
      const target = { x: CAPITAL.x + dx * dist, y: CAPITAL.y + dy * dist };
      if (!outsideInitialContinent(target.x, target.y)) continue;
      if (isWaterAt(target.x, target.y, 46)) continue;
      let sea = false;
      for (let d = 120; d < dist; d += 60) {
        if (isSeaAt(CAPITAL.x + dx * d, CAPITAL.y + dy * d)) { sea = true; break; }
      }
      if (sea) continue;
      const points: [number, number][] = [[CAPITAL.x, CAPITAL.y]];
      for (let d = 200; d < dist; d += 200) {
        points.push([CAPITAL.x + dx * d, CAPITAL.y + dy * d]);
      }
      points.push([target.x, target.y]);
      return { s, target, points };
    }
  }
  throw new Error(`sem rota de terra firme para fora na seed ${seed}`);
}

describe("geração no mapa do jogo (fora do continente inicial)", () => {
  it("chunk gerado é determinístico e renderizável (plano + bioma + nós)", () => {
    const { s, target } = expansion("mapa-aberto-1");
    const { cx, cy } = chunkCoordAt(target.x, target.y);
    expect(isGeneratedChunk(cx, cy)).toBe(true);
    const plan = generatedChunkPlan(s.worldSeed, cx, cy);
    expect(generatedChunkPlan(s.worldSeed, cx, cy)).toEqual(plan);
    expect(plan.generated).toBe(true);
    expect(plan.rect.x0).toBe(cx * 320 - WORLD_OX);
    // terreno do mapa principal concorda com o worldgen da seed
    const gen = generateChunk(s.worldSeed, cx, cy);
    expect(plan.chunk.biome).toBe(gen.biome);
    expect(biomeInfoAt(target.x, target.y)).toBeTruthy();
    // features dentro do chunk e fora da água
    for (const f of plan.features) {
      expect(f.x).toBeGreaterThanOrEqual(plan.rect.x0 - 1);
      expect(f.x).toBeLessThanOrEqual(plan.rect.x1 + 1);
      expect(isWaterAt(f.x, f.y, 2)).toBe(false);
    }
    // nós gerados determinísticos, com id estável
    const nodes = generatedResourceNodesInChunk(cx, cy);
    expect(generatedResourceNodesInChunk(cx, cy)).toEqual(nodes);
    for (const n of nodes) expect(n.id.startsWith("gen:")).toBe(true);
  });

  it("estrada para fora reivindica território no mapa e fura a névoa", () => {
    const { s, target, points } = expansion("mapa-aberto-2");
    const { cx, cy } = chunkCoordAt(target.x, target.y);
    const key = `${cx},${cy}`;
    // antes: névoa densa no destino, chunk nem é gerado/desenhado
    const before = fogSources(s);
    expect(fogAlphaAt(target.x, target.y, before)).toBeGreaterThan(0.9);
    expect(chunkRevealedByFog(cx, cy, before)).toBe(false);
    expect(playerTerritory(s)).not.toContain(key);

    const msg = addDrawing(s, "estrada", points);
    expect(msg).toContain("Estrada");
    expect(playerTerritory(s)).toContain(key);
    expect(s.exploredChunks?.[key]).toBeTruthy();
    // save guarda só a diferença: nada de bioma/features do chunk
    expect(s.exploredChunks?.[key]).not.toHaveProperty("biome");
    // território pintável no mapa principal, fora do continente
    const paint = territoryPaint(s.geo, "coroa");
    const cell = paint.find((c) => c.key === key);
    expect(cell).toBeTruthy();
    expect(cell!.isPlayer).toBe(true);
    expect(
      cell!.x < -WORLD_OX || cell!.y < -WORLD_OY
      || cell!.x >= WORLD_W - WORLD_OX || cell!.y >= WORLD_H - WORLD_OY,
    ).toBe(true);
    // depois da estrada a névoa recuou no destino
    const after = fogSources(s);
    expect(fogAlphaAt(target.x, target.y, after)).toBeLessThan(0.1);
    expect(chunkRevealedByFog(cx, cy, after)).toBe(true);
  });

  it("construir, plantar e minerar em chunk gerado alcançado por estrada", () => {
    const { s, target, points } = expansion("mapa-aberto-3");
    addDrawing(s, "estrada", points);
    // obra em terra firme gerada, perto da estrada (abastecida)
    let builtAt: { x: number; y: number } | null = null;
    for (let r = 30; r <= 70 && !builtAt; r += 10) {
      for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]] as const) {
        const x = target.x + dx, y = target.y + dy;
        if (!outsideInitialContinent(x, y) || isWaterAt(x, y, 30)) continue;
        if (placementError(s, "casa", x, y) === null) { builtAt = { x, y }; break; }
      }
    }
    expect(builtAt).toBeTruthy();
    const before = s.buildings.length;
    placeBuilding(s, "casa", builtAt!.x, builtAt!.y);
    expect(s.buildings.length).toBe(before + 1);
    expect(outsideInitialContinent(
      s.buildings[s.buildings.length - 1]!.x,
      s.buildings[s.buildings.length - 1]!.y,
    )).toBe(true);

    // campo em terra firme gerada abastecida
    let fieldOk = false;
    const reasons: string[] = [];
    for (let dy = -120; dy <= 60 && !fieldOk; dy += 30) {
      for (let dx = -120; dx <= 60 && !fieldOk; dx += 30) {
      const x = target.x + dx, y = target.y + dy;
      if (!outsideInitialContinent(x + 30, y + 30)) continue;
      const check = customFieldCheck(s, x, y, 60, 60);
      if (!check.ok && check.reason) reasons.push(check.reason);
      if (check.ok) {
        const fieldsBefore = s.fields.length;
        createCustomField(s, x, y, 60, 60);
        fieldOk = s.fields.length === fieldsBefore + 1;
      }
      }
    }
    expect(fieldOk, reasons.slice(0, 3).join(" | ")).toBe(true);

    // nó gerado em chunk reivindicado entra no mundo e pode ser marcado
    const genNodes = worldResourceNodes(s).filter((n) => n.id.startsWith("gen:"));
    expect(genNodes.length).toBeGreaterThan(0);
    const common = genNodes.find((n) => !n.ore) ?? genNodes[0]!;
    const markMsg = toggleMarkNode(s, common.id);
    expect(s.markedNodes).toContain(common.id);
    expect(markMsg.length).toBeGreaterThan(0);
  });

  it("pathfinding funciona fora do continente (célula negativa, rota pela estrada)", () => {
    const { s, target, points } = expansion("mapa-aberto-4");
    addDrawing(s, "estrada", points);
    const cell = worldToCell(-WORLD_OX - 500, -WORLD_OY - 500);
    expect(cell.cx).toBeLessThan(0);
    expect(cell.cy).toBeLessThan(0);
    const grid = buildNavGrid(s);
    expect(canStand(grid, target.x, target.y)).toBe(true);
    const path = findPath(grid, { x: CAPITAL.x, y: CAPITAL.y }, target);
    expect(path.length).toBeGreaterThan(1);
    const last = path[path.length - 1]!;
    expect(Math.hypot(last.x - target.x, last.y - target.y)).toBeLessThan(260);
  });

  it("névoa: raio cresce com a era e com o território, com teto", () => {
    const radii = [0, 1, 2, 3, 4, 5].map((tier) => fogRadiusForTier(tier));
    for (let i = 1; i < radii.length; i++) {
      expect(radii[i]!).toBeGreaterThan(radii[i - 1]!);
    }
    expect(fogRadiusForTier(2, 40)).toBeGreaterThan(fogRadiusForTier(2, 0));
    expect(fogRadiusForTier(2, 100000) - fogRadiusForTier(2, 0)).toBeLessThanOrEqual(240);
    // era maior = névoa mais longe da capital, sem estrada nenhuma
    const { s } = expansion("mapa-aberto-5");
    const probe = { x: CAPITAL.x + 1000, y: CAPITAL.y };
    s.tier = 0;
    const young = fogAlphaAt(probe.x, probe.y, fogSources(s));
    s.tier = 5;
    const grown = fogAlphaAt(probe.x, probe.y, fogSources(s));
    expect(grown).toBeLessThan(young);
  });

  it("save v20 só com diferenças: migração remove bioma gravado e mantém geo", () => {
    const { s, points } = expansion("mapa-aberto-6");
    addDrawing(s, "estrada", points);
    const copy = JSON.parse(JSON.stringify(s));
    // simula save antigo com bioma redundante gravado
    for (const entry of Object.values(copy.exploredChunks ?? {})) {
      (entry as { biome?: string }).biome = "planicie";
    }
    const back = migrateSave(copy);
    expect(back.version).toBe(20);
    expect(back.geo?.kingdoms.coroa).toBeTruthy();
    for (const entry of Object.values(back.exploredChunks ?? {})) {
      expect(entry).not.toHaveProperty("biome");
    }
    const json = JSON.stringify(back.exploredChunks ?? {});
    expect(json).not.toContain("features");
    expect(json).not.toContain("settlement\":{\"");
  });
});
