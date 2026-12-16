import { describe, expect, it } from "vitest";
import {
  newGame, tickDay, addDrawing, ensureGeo, playerTerritory,
  buildBorderPost, foundDaughterCityAction, mintPlayerCoins,
  openKingdomTrade, migrateSave,
} from "../src/game/engine";
import { CAPITAL } from "../src/game/data";
import { generateChunk } from "../src/game/worldgen";
import { squareNpcFrame } from "../src/game/render";

const game = () => newGame({
  kingdomName: "Teste", kingName: "Rei Teste",
  difficulty: "normal", startPos: "aleatorio", seed: "infinito-1",
});

describe("mundo infinito + geopolítica (v20)", () => {
  it("save novo limpo v20 com geo e só chunks explorados", () => {
    const s = game();
    expect(s.version).toBe(20);
    expect(s.geo?.kingdoms.coroa).toBeTruthy();
    expect(s.geo?.currencies.coroa?.supply).toBeGreaterThan(0);
    expect(Object.keys(s.exploredChunks ?? {}).length).toBeGreaterThan(0);
    expect(Object.keys(s.exploredChunks ?? {}).length).toBeLessThan(200);
    // chunk longe não existe no save até ser explorado
    expect(s.exploredChunks?.["500,500"]).toBeUndefined();
    const far = generateChunk(s.worldSeed, 500, 500);
    expect(far.key).toBe("500,500");
    expect(generateChunk(s.worldSeed, 500, 500)).toEqual(far);
  });

  it("estrada conectada reivindica território e gera chunks", () => {
    const s = game();
    s.wood = 500; s.gold = 200; s.stone = 200;
    const before = playerTerritory(s).length;
    const msg = addDrawing(s, "estrada", [
      [CAPITAL.x, CAPITAL.y], [CAPITAL.x - 210, CAPITAL.y - 210], [CAPITAL.x - 420, CAPITAL.y - 420],
    ]);
    expect(msg).toContain("Estrada");
    expect(playerTerritory(s).length).toBeGreaterThan(before);
  });

  it("moeda, posto, cidade-filha e rota funcionam", () => {
    const s = game();
    s.wood = 500; s.stone = 500; s.gold = 500; s.food = 500; s.pop = 120; s.tier = 3;
    addDrawing(s, "estrada", [[CAPITAL.x, CAPITAL.y], [CAPITAL.x - 420, CAPITAL.y - 420]]);
    const supplyBefore = ensureGeo(s).currencies.coroa!.supply;
    expect(mintPlayerCoins(s, 20)).toContain("moedas");
    expect(ensureGeo(s).currencies.coroa!.supply).toBeGreaterThan(supplyBefore);
    expect(buildBorderPost(s)).toContain("Posto de fronteira");
    expect(foundDaughterCityAction(s)).toContain("fundada");
    const n = s.neighbors[0]!;
    n.trade = true; n.relation = 40;
    expect(openKingdomTrade(s, n.id)).toContain("Rota comercial");
  });

  it("tick semanal roda geopolítica sem quebrar", () => {
    const s = game();
    for (let i = 0; i < 21; i++) tickDay(s);
    expect(s.geo).toBeTruthy();
    expect(playerTerritory(s).length).toBeGreaterThan(0);
  });

  it("NPC quadrado alterna 2 frames andando", () => {
    expect(squareNpcFrame(0.5, true)).toBe(1);
    expect(squareNpcFrame(-0.5, true)).toBe(0);
    expect(squareNpcFrame(0.5, false)).toBe(0);
  });

  it("save v20 recarrega pela migração sem perder geo", () => {
    const s = game();
    const copy = JSON.parse(JSON.stringify(s));
    const back = migrateSave(copy);
    expect(back.version).toBe(20);
    expect(back.geo?.kingdoms.coroa).toBeTruthy();
    expect(Object.keys(back.exploredChunks ?? {}).length)
      .toBe(Object.keys(s.exploredChunks ?? {}).length);
  });
});
