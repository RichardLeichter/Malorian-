import { beforeAll, describe, expect, it } from "vitest";
import { zoomOutPolicy } from "../src/game/chunk-world";
import { approval, progressionState, riverState, weatherForecast } from "../src/game/engine";
import {
  addCurrency, addKingdom, claimChunk, currencyValue, emptyGeo,
  exchangeRate, frontierTension,
} from "../src/game/geopolitics";
import { fogAlphaAt, fogRadiusForTier } from "../src/game/open-world";
import {
  initWasmCore, resetWasmCore, wasmDiagnostics, wasmNumericBatch,
} from "../src/game/wasm-core";
import { clampPopoverPosition, popoverWidth } from "../src/ui-menus";
import { newGame } from "./engine-under-test";

describe("migração Rust ABI v2", () => {
  beforeAll(async () => {
    expect(await initWasmCore()).toBe(true);
    expect(wasmDiagnostics().version).toBe(2);
  });

  it("regras, política, UI, névoa e geopolítica via Rust = fallback TS", async () => {
    const s = newGame({
      kingdomName: "T", kingName: "R", difficulty: "normal",
      startPos: "aleatorio", seed: "rust-migracao", worldSize: "pequeno",
    });
    const geo = emptyGeo();
    addKingdom(geo, {
      id: "a", name: "A", color: "#111", capitalChunk: "0,0", relation: 0,
      treasury: 0, currencyId: "ca", tradeOpen: true, expansion: 0,
    });
    addKingdom(geo, {
      id: "b", name: "B", color: "#222", capitalChunk: "2,0", relation: 0,
      treasury: 0, currencyId: "cb", tradeOpen: true, expansion: 0,
    });
    claimChunk(geo, "1,0", "a", 0);
    addCurrency(geo, { id: "ca", name: "A", symbol: "a", supply: 100, backing: 20 });
    addCurrency(geo, { id: "cb", name: "B", symbol: "b", supply: 50, backing: 20 });

    const viaRust = {
      approval: approval(s),
      progression: progressionState(s),
      river: riverState(s),
      forecast: weatherForecast(s, 7),
      policy: [0.3, 0.5, 0.8, 1.4].map((scale) => zoomOutPolicy(scale, 1)),
      popoverWidth: popoverWidth(300, 360),
      popover: clampPopoverPosition(
        { left: 250, right: 340, top: 700, bottom: 744 },
        { width: 300, height: 220 },
        { width: 360, height: 740 },
      ),
      fogRadius: fogRadiusForTier(2, 25),
      fogAlpha: fogAlphaAt(900, 470, [{ x: 700, y: 470, r: 540 }]),
      currency: currencyValue(geo.currencies.ca!),
      exchange: exchangeRate(geo, "ca", "cb"),
      tension: frontierTension(geo, "a", "b"),
      numeric: wasmNumericBatch(6, [2, 100, 1, 4, 1.1, 1, 0.5, 83, 41, 700, 470, 0.5, 1], 7),
    };

    resetWasmCore();
    const viaTs = {
      approval: approval(s),
      progression: progressionState(s),
      river: riverState(s),
      forecast: weatherForecast(s, 7),
      policy: [0.3, 0.5, 0.8, 1.4].map((scale) => zoomOutPolicy(scale, 1)),
      popoverWidth: popoverWidth(300, 360),
      popover: clampPopoverPosition(
        { left: 250, right: 340, top: 700, bottom: 744 },
        { width: 300, height: 220 },
        { width: 360, height: 740 },
      ),
      fogRadius: fogRadiusForTier(2, 25),
      fogAlpha: fogAlphaAt(900, 470, [{ x: 700, y: 470, r: 540 }]),
      currency: currencyValue(geo.currencies.ca!),
      exchange: exchangeRate(geo, "ca", "cb"),
      tension: frontierTension(geo, "a", "b"),
      numeric: null,
    };

    expect(viaRust.approval).toEqual(viaTs.approval);
    expect(viaRust.progression).toEqual(viaTs.progression);
    expect(viaRust.river).toEqual(viaTs.river);
    expect(viaRust.forecast).toEqual(viaTs.forecast);
    expect(viaRust.policy).toEqual(viaTs.policy);
    expect(viaRust.popoverWidth).toBe(viaTs.popoverWidth);
    expect(viaRust.popover).toEqual(viaTs.popover);
    expect(viaRust.fogRadius).toBe(viaTs.fogRadius);
    expect(viaRust.fogAlpha).toBeCloseTo(viaTs.fogAlpha, 12);
    expect(viaRust.currency).toBe(viaTs.currency);
    expect(viaRust.exchange).toBe(viaTs.exchange);
    expect(viaRust.tension).toBe(viaTs.tension);
    expect(viaRust.numeric).not.toBeNull();
    expect(await initWasmCore()).toBe(true);
  });
});
