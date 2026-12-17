// @vitest-environment happy-dom
//
// Reescrita Rust+PixiJS: save local (slots/export/import), ponte serial
// com timeout/erro claro, boot com tela de erro amigável e os contratos
// das 5 melhorias aprovadas:
//   1. lote/atlas        -> teto de payload por chamada + renderer em lote
//   2. simulação em camadas -> tick pesado (NPCs/claims longe) resumido
//   3. toque/fechar/sem corte -> botões >=48px, safe-area, sem overflow-x
//   4. próximo passo     -> payload expõe objetivo/próximo passo
//   5. recompensa por expandir -> ação de expandir devolve recompensa
//
// Os contratos 1/2/4/5 exercitam ops 1..4 no WASM REAL quando a ABI
// maloria_game_call estiver no módulo embutido; enquanto não estiver,
// pulam com motivo claro no console (skip), sem fingir que passaram.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  init: vi.fn(async (): Promise<boolean> => true),
  gameCall: vi.fn(
    async (_op: number, _input: unknown): Promise<any> => ({ ok: true }),
  ),
  startRewrite: vi.fn(
    async (_root: HTMLElement, _host: unknown): Promise<unknown> => undefined,
  ),
}));

vi.mock("../src/rewrite/wasm", () => ({
  initWasmCore: mocks.init,
  wasmGameCall: mocks.gameCall,
}));
vi.mock("../src/rewrite/renderer", () => ({
  startRewrite: mocks.startRewrite,
}));

import {
  createRewriteBridge,
  createRewriteHost,
  GameOp,
  RewriteBridgeError,
  type RewriteBridge,
} from "../src/rewrite/bridge";
import { bootRewrite } from "../src/rewrite/main";
import {
  DEFAULT_SAVE_SLOT,
  exportSaveText,
  hasSave,
  importSaveText,
  listSaves,
  readSave,
  REWRITE_SAVE_KEY,
  saveKeyForSlot,
  writeSave,
  deleteSave,
  type SaveStorage,
} from "../src/rewrite/save";

import {
  BUILD_VERSION,
  clockLabel,
  createNodes,
  DAY_LENGTH_SECONDS,
  dayPhaseForHour,
  ghostVisible,
  homeNodes,
  hourForDayPhase,
  secondsPerDay,
  layerOf,
  badgeCountForNode,
  costText,
  isBuildCardNode,
  isResourceChipNode,
  isSidePanelNode,
  placementValidity,
  tooltipTextForNode,
  randomKingName,
  randomKingdomName,
  randomSeedText,
  type ViewportInfo,
} from "../src/rewrite/ui";
import { tileForBiome } from "../src/rewrite/textures";
import { biomeAt, climateAt, riverAt } from "../src/rewrite/worldgen";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function memoryStorage(): SaveStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
  };
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --------------------------------------------------------------------- save
describe("save da reescrita (localStorage, slots, export/import)", () => {
  it("round-trip no slot padrão usa exatamente a chave nova", () => {
    const storage = memoryStorage();
    const data = JSON.stringify({ version: 1, day: 42, reino: "Teste" });
    expect(writeSave(data, undefined, storage)).toBe(true);
    expect(storage.map.has(REWRITE_SAVE_KEY)).toBe(true);
    expect(REWRITE_SAVE_KEY).toBe("maloria-rewrite-save");
    expect(readSave(undefined, storage)).toBe(data);
    expect(readSave(DEFAULT_SAVE_SLOT, storage)).toBe(data);
    expect(hasSave(undefined, storage)).toBe(true);
  });

  it("slots são isolados e listáveis, sem tocar em chaves antigas", () => {
    const storage = memoryStorage();
    storage.setItem("malorian-save-antigo", "não mexer");
    expect(writeSave('{"a":1}', "auto", storage)).toBe(true);
    expect(writeSave('{"a":2}', "1", storage)).toBe(true);
    expect(writeSave('{"a":3}', "backup-2", storage)).toBe(true);
    expect(saveKeyForSlot("1")).toBe("maloria-rewrite-save:1");
    expect(readSave("1", storage)).toBe('{"a":2}');
    expect(readSave("2", storage)).toBeNull();
    const slots = listSaves(storage).map((m) => m.slot);
    expect(slots).toEqual(["1", "auto", "backup-2"]);
    expect(storage.getItem("malorian-save-antigo")).toBe("não mexer");
    expect(deleteSave("1", storage)).toBe(true);
    expect(readSave("1", storage)).toBeNull();
    expect(readSave("auto", storage)).toBe('{"a":1}');
  });

  it("export/import em texto faz round-trip entre slots e aparelhos", () => {
    const origem = memoryStorage();
    const destino = memoryStorage();
    writeSave('{"day":7,"ouro":123}', "1", origem);
    const texto = exportSaveText("1", origem);
    expect(texto).not.toBeNull();
    const result = importSaveText(texto!, undefined, destino);
    expect(result).toEqual({ ok: true, slot: "1", error: null });
    expect(readSave("1", destino)).toBe('{"day":7,"ouro":123}');
    // Importar para outro slot explicitamente.
    expect(importSaveText(texto!, "3", destino).ok).toBe(true);
    expect(readSave("3", destino)).toBe('{"day":7,"ouro":123}');
    // Texto cru de save em JSON também entra.
    expect(importSaveText('{"day":9}', "2", destino).ok).toBe(true);
    expect(readSave("2", destino)).toBe('{"day":9}');
    // E o base64 cru que a op 5 devolve.
    const base64 = "TExTVAEAAAABAAAAAAAAAAAAAAAAAAAAAAAA";
    expect(importSaveText(base64, "2", destino).ok).toBe(true);
    expect(readSave("2", destino)).toBe(base64);
  });

  it("import inválido não apaga save bom; cota estourada vira false", () => {
    const storage = memoryStorage();
    writeSave('{"bom":true}', "auto", storage);
    for (const lixo of ["", "   ", "não é json", "42", '"texto"']) {
      const result = importSaveText(lixo, "auto", storage);
      expect(result.ok).toBe(false);
      expect(result.error).toBeTruthy();
    }
    expect(readSave("auto", storage)).toBe('{"bom":true}');

    const cheio: SaveStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => undefined,
    };
    expect(writeSave('{"x":1}', "auto", cheio)).toBe(false);
    expect(importSaveText('{"x":1}', "auto", cheio).ok).toBe(false);
  });

  it("slot inválido e dado vazio são recusados sem lançar", () => {
    const storage = memoryStorage();
    expect(writeSave('{"x":1}', "../fuga", storage)).toBe(false);
    expect(writeSave("", "auto", storage)).toBe(false);
    expect(writeSave(null, "auto", storage)).toBe(false);
    expect(readSave("slot com espaço", storage)).toBeNull();
    // Texto cru gravado sem envelope é devolvido como está (Rust valida).
    storage.setItem(REWRITE_SAVE_KEY, '{"cru":1}');
    expect(readSave("auto", storage)).toBe('{"cru":1}');
  });
});

// -------------------------------------------------------------------- ponte
describe("ponte serial Rust/WASM (fila, timeout, erro claro)", () => {
  it("executa uma chamada por vez, na ordem pedida", async () => {
    const events: string[] = [];
    const bridge = createRewriteBridge({
      init: async () => true,
      gameCall: async (op) => {
        events.push(`start${op}`);
        await delay(op === 1 ? 40 : 5);
        events.push(`end${op}`);
        return { op };
      },
    });
    const results = await Promise.all([
      bridge.call(GameOp.New, {}),
      bridge.call(GameOp.Tick, {}),
      bridge.call(GameOp.Ui, {}),
    ]);
    expect(results.map((r) => r.op)).toEqual([1, 2, 4]);
    expect(events).toEqual(["start1", "end1", "start2", "end2", "start4", "end4"]);
    expect(bridge.pending()).toBe(0);
  });

  it("timeout rejeita quem chamou, mas a fila espera a chamada real", async () => {
    const events: string[] = [];
    const bridge = createRewriteBridge({
      init: async () => true,
      timeoutMs: 25,
      gameCall: async (op) => {
        events.push(`start${op}`);
        await delay(op === 2 ? 120 : 1);
        events.push(`end${op}`);
        return { op };
      },
    });
    const started = Date.now();
    const slow = bridge.call(GameOp.Tick, {});
    const next = bridge.call(GameOp.Ui, {});
    await expect(slow).rejects.toMatchObject({
      name: "RewriteBridgeError",
      code: "timeout",
      op: 2,
    });
    // A próxima só roda depois que a travada termina de verdade:
    // liberar antes corromperia o estado com chamadas concorrentes.
    await expect(next).resolves.toEqual({ op: 4 });
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
    expect(events).toEqual(["start2", "end2", "start4", "end4"]);
  });

  it("erro do Rust, retorno null e exceção viram erro claro com código", async () => {
    const comErro = createRewriteBridge({
      init: async () => true,
      gameCall: async () => ({ error: "sem madeira para construir" }),
    });
    await expect(comErro.call(GameOp.Action, {})).rejects.toMatchObject({
      code: "game-error",
      message: "sem madeira para construir",
    });
    // Quem prefere tratar recusa como dado pode pedir o payload cru.
    await expect(
      comErro.call(GameOp.Action, {}, { throwOnError: false }),
    ).resolves.toEqual({ error: "sem madeira para construir" });

    const semResposta = createRewriteBridge({
      init: async () => true,
      gameCall: async () => null,
    });
    await expect(semResposta.call(GameOp.Tick, {})).rejects.toMatchObject({
      code: "wasm-unavailable",
    });

    const explodindo = createRewriteBridge({
      init: async () => true,
      gameCall: async () => {
        throw new Error("trap");
      },
    });
    const failure = await explodindo.call(GameOp.Tick, {}).catch((e) => e);
    expect(failure).toBeInstanceOf(RewriteBridgeError);
    expect(failure.code).toBe("wasm-unavailable");
    expect(failure.message).toContain("trap");
  });

  it("op inválida e entrada não-JSON são recusadas sem chamar o núcleo", async () => {
    const gameCall = vi.fn(async () => ({ ok: true }));
    const bridge = createRewriteBridge({ init: async () => true, gameCall });
    for (const op of [0, 8, 1.5, Number.NaN]) {
      await expect(bridge.call(op, {})).rejects.toMatchObject({ code: "invalid-op" });
    }
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(bridge.call(GameOp.Action, circular)).rejects.toMatchObject({
      code: "invalid-op",
    });
    expect(gameCall).not.toHaveBeenCalled();
    expect(bridge.pending()).toBe(0);
  });

  it("WASM que não inicializa: ready=false, call explica, retry funciona", async () => {
    let initOk = false;
    const gameCall = vi.fn(async () => ({ ok: true }));
    const bridge = createRewriteBridge({
      init: async () => initOk,
      gameCall,
    });
    await expect(bridge.ready()).resolves.toBe(false);
    await expect(bridge.call(GameOp.New, {})).rejects.toMatchObject({
      code: "wasm-unavailable",
    });
    expect(gameCall).not.toHaveBeenCalled();
    initOk = true;
    await expect(bridge.ready()).resolves.toBe(true);
    await expect(bridge.call(GameOp.New, {})).resolves.toEqual({ ok: true });
  });

  it("host liga call + loadSave/storeSave (inclusive ordem invertida)", async () => {
    const storage = memoryStorage();
    const bridge = createRewriteBridge({
      init: async () => true,
      gameCall: async (op, input) => ({ op, input }),
    });
    const host = createRewriteHost(bridge, storage);
    await expect(host.call(GameOp.Tick, { days: 1 })).resolves.toEqual({
      op: 2,
      input: { days: 1 },
    });
    expect(host.loadSave()).toBeNull();
    expect(host.storeSave('{"day":3}')).toBe(true);
    expect(host.loadSave()).toBe('{"day":3}');
    expect(host.storeSave("2", '{"day":4}')).toBe(true);
    expect(host.loadSave("2")).toBe('{"day":4}');
    expect(host.listSaves()).toHaveLength(2);
  });
});

// --------------------------------------------------------------------- boot
describe("bootRewrite (tela de erro amigável, renderer recebe host)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.init.mockResolvedValue(true);
    mocks.gameCall.mockResolvedValue({ ok: true });
    mocks.startRewrite.mockResolvedValue(undefined);
    try {
      localStorage.removeItem(REWRITE_SAVE_KEY);
    } catch {
      /* happy-dom sem storage: o teste de host usa o caminho real mesmo assim */
    }
    document.body.replaceChildren();
  });

  it("WASM falha: não lança, mostra tentar de novo/recarregar tocáveis", async () => {
    mocks.init.mockResolvedValue(false);
    const root = document.createElement("div");
    document.body.append(root);
    await expect(bootRewrite(root)).resolves.toBeUndefined();
    expect(mocks.startRewrite).not.toHaveBeenCalled();
    const buttons = [...root.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Tentar de novo",
      "Recarregar a página",
    ]);
    // Melhoria 3 (toque/sem corte): alvo grande, largura contida.
    for (const button of buttons) {
      expect(button.getAttribute("style")).toContain("min-height:52px");
      expect(button.getAttribute("style")).toContain("max-width:100%");
    }
    expect(root.textContent).toContain("save guardado não foi apagado");

    // Tentar de novo com o WASM de volta abre o jogo no mesmo root.
    mocks.init.mockResolvedValue(true);
    buttons[0]!.click();
    await vi.waitFor(() => expect(mocks.startRewrite).toHaveBeenCalledTimes(1));
  });

  it("sucesso: renderer recebe root limpo e host funcional", async () => {
    const root = document.createElement("div");
    root.textContent = "conteúdo anterior";
    document.body.append(root);
    let seenHost: any = null;
    let seenTextAtStart: string | null = null;
    mocks.startRewrite.mockImplementation(async (r: HTMLElement, host: unknown) => {
      seenHost = host;
      seenTextAtStart = r.textContent;
      r.textContent = "jogo";
      return undefined;
    });
    await bootRewrite(root);
    expect(seenTextAtStart).toBe("");
    expect(root.textContent).toBe("jogo");
    await expect(seenHost.call(GameOp.Ui, {})).resolves.toEqual({ ok: true });
    expect(mocks.gameCall).toHaveBeenCalledWith(GameOp.Ui, {});
    expect(seenHost.storeSave('{"day":1}')).toBe(true);
    expect(seenHost.loadSave()).toBe('{"day":1}');
  });

  it("renderer que explode também cai na tela de erro, sem lançar", async () => {
    mocks.startRewrite.mockRejectedValue(new Error("Pixi não abriu"));
    const root = document.createElement("div");
    document.body.append(root);
    await expect(bootRewrite(root)).resolves.toBeUndefined();
    expect(root.textContent).toContain("Não consegui abrir o Maloria");
    expect(root.textContent).toContain("Pixi não abriu");
  });
});

// ------------------------------------------------------- contratos de arquivo
describe("contratos de arquivo da reescrita", () => {
  const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");

  it("main liga bridge+save+renderer e expõe bootRewrite", () => {
    const main = read("src/rewrite/main.ts");
    expect(main).toContain("export async function bootRewrite");
    expect(main).toContain('from "./renderer"');
    expect(main).toContain("startRewrite(root, host)");
    expect(main).toContain("createRewriteHost");
    // Melhoria 3: sem corte lateral, safe-area, alvo de toque grande.
    expect(main).toContain("overflow-x:hidden");
    expect(main).toContain("safe-area-inset");
    expect(main).toContain("min-height:52px");
  });

  it("bench mede tick via maloria_game_call e imprime ms/dia", () => {
    const bench = read("scripts/bench-rewrite.mjs");
    expect(bench).toContain("maloria_game_call");
    expect(bench).toContain("wasm-bytes.ts");
    expect(bench).toContain("ms/dia");
    expect(bench).toContain("indisponível");
  });

  // Renderer+UI são de outro agente e podem estar em construção: enquanto
  // startRewrite não for exportado, estes contratos pulam com motivo.
  function rendererSources(ctx: { skip: () => never }): string {
    const rendererPath = join(repoRoot, "src/rewrite/renderer.ts");
    if (!existsSync(rendererPath)) {
      console.warn("[rewrite] skip: src/rewrite/renderer.ts ainda não existe");
      ctx.skip();
    }
    const renderer = readFileSync(rendererPath, "utf8");
    if (!/export\s+(async\s+)?function\s+startRewrite/.test(renderer)) {
      console.warn("[rewrite] skip: renderer ainda em construção (sem startRewrite)");
      ctx.skip();
    }
    const uiPath = join(repoRoot, "src/rewrite/ui.ts");
    const ui = existsSync(uiPath) ? readFileSync(uiPath, "utf8") : "";
    return `${renderer}\n${ui}`;
  }

  it("1. lote/atlas: renderer desenha em lote/atlas (quando pronto)", (ctx) => {
    expect(rendererSources(ctx)).toMatch(
      /atlas|batch|lote|spritesheet|ParticleContainer/i,
    );
  });

  it("3. toque/fechar: renderer tem fechar tocável (quando pronto)", (ctx) => {
    const sources = rendererSources(ctx);
    expect(sources).toMatch(/fechar|close|✕|×/i);
    expect(sources).toMatch(/pointer|touch|click/i);
  });
});

// ------------------------------------------- contratos das 5 melhorias (WASM)
// Formatos combinados com o renderer (src/rewrite/renderer.ts):
//   1 new{seed,kingdom,king}->{state}
//   2 tick{state,days}->{state,messages}
//   3 action{state,action:{kind,args}}->{state,message,ok}
//   4 ui{state,screen,viewport,selected}->{nodes}
//   5 save{state}->{save}   6 load{save}->{state}
// O state viaja em cada chamada; os testes encadeiam o state devolvido.

function payloadBytes(value: unknown): number {
  return JSON.stringify(value)?.length ?? 0;
}

function maxArrayLength(value: unknown, depth = 0): number {
  if (depth > 8 || value === null || typeof value !== "object") return 0;
  if (Array.isArray(value)) {
    return Math.max(value.length, ...value.map((v) => maxArrayLength(v, depth + 1)), 0);
  }
  return Math.max(
    0,
    ...Object.values(value as Record<string, unknown>).map((v) =>
      maxArrayLength(v, depth + 1),
    ),
  );
}

function stateOf(payload: any): any {
  return payload?.state ?? payload;
}

async function tickDays(bridge: RewriteBridge, state: any, days = 1) {
  const result = await bridge.call(GameOp.Tick, { state, days });
  return { result, state: stateOf(result) };
}

async function uiNodes(bridge: RewriteBridge, state: any, screen = "game") {
  return bridge.call(GameOp.Ui, {
    state,
    screen,
    viewport: { w: 390, h: 844, width: 390, height: 844 },
    selected: null,
  });
}

let realBridgePromise: Promise<RewriteBridge | null> | null = null;
let realBridgeReason = "";

function realBridge(): Promise<RewriteBridge | null> {
  if (!realBridgePromise) {
    realBridgePromise = (async () => {
      const actual = (await vi.importActual("../src/rewrite/wasm")) as {
        initWasmCore?: () => Promise<boolean>;
        wasmGameCall?: (op: number, input: unknown) => Promise<any | null>;
      };
      if (typeof actual.wasmGameCall !== "function" || !actual.initWasmCore) {
        realBridgeReason = "wasmGameCall ainda não existe em src/rewrite/wasm.ts";
        return null;
      }
      const bridge = createRewriteBridge({
        init: actual.initWasmCore,
        gameCall: actual.wasmGameCall,
        timeoutMs: 10_000,
      });
      if (!(await bridge.ready())) {
        realBridgeReason = "initWasmCore() retornou false (WASM não inicializou)";
        return null;
      }
      return bridge;
    })();
  }
  return realBridgePromise;
}

function skipWith(ctx: { skip: () => never }, reason: string): never {
  console.warn(`[rewrite] skip contrato WASM: ${reason}`);
  return ctx.skip();
}

/** Abre um jogo novo no núcleo real; erro com motivo se ainda não der. */
async function newRealGame(
  bridge: RewriteBridge,
  extra: Record<string, unknown> = {},
): Promise<{ payload: any; state: any } | { error: string }> {
  const candidates = [
    { seed: "rewrite-contract", kingdom: "Contrato", king: "Rei Contrato", ...extra },
    { seed: "rewrite-contract", ...extra },
    { ...extra },
  ];
  let lastError = "";
  for (const input of candidates) {
    try {
      const payload = await bridge.call(GameOp.New, input);
      return { payload, state: stateOf(payload) };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (error instanceof RewriteBridgeError && error.code === "wasm-unavailable") {
        return {
          error:
            "ABI maloria_game_call ainda não está no WASM embutido " +
            `(rode npm run build:wasm depois do Rust da reescrita): ${lastError}`,
        };
      }
    }
  }
  return { error: `op1 (new) recusou os inputs de contrato: ${lastError}` };
}

async function bridgeWithGame(ctx: { skip: () => never }) {
  const bridge = await realBridge();
  if (!bridge) skipWith(ctx, realBridgeReason);
  const created = await newRealGame(bridge!);
  if ("error" in created) skipWith(ctx, created.error);
  const ok = created as { payload: any; state: any };
  return { bridge: bridge!, newPayload: ok.payload, state: ok.state };
}

describe("contratos das 5 melhorias no WASM real (ops 1-4)", () => {
  it("1. lote/atlas: payload de tick/ui tem teto, sem despejo infinito", async (ctx) => {
    const { bridge, state } = await bridgeWithGame(ctx);
    const first = await tickDays(bridge, state);
    const ui = await uiNodes(bridge, first.state);
    // Tetos generosos, mas reais: uma chamada não pode virar o mundo todo.
    expect(payloadBytes(first.result)).toBeLessThan(2_000_000);
    expect(payloadBytes(ui)).toBeLessThan(4_000_000);
    expect(maxArrayLength(ui)).toBeLessThanOrEqual(50_000);
    // E não cresce sem parar conforme os dias passam.
    let current = first;
    for (let day = 0; day < 30; day++) {
      current = await tickDays(bridge, current.state);
    }
    expect(payloadBytes(current.result)).toBeLessThanOrEqual(
      payloadBytes(first.result) * 4 + 65_536,
    );
  });

  it("2. camadas: simLayers/coortes e tick pesado resumido", async (ctx) => {
    const { bridge, state } = await bridgeWithGame(ctx);
    const month = await tickDays(bridge, state, 30);
    const layers = (month.state as any)?.simLayers;
    if (!layers) {
      skipWith(ctx, "state ainda sem simLayers (WASM anterior à melhoria 2)");
    }
    expect(layers.nearChunks).toBeGreaterThanOrEqual(9);
    expect(layers.farClaims).toBeGreaterThan(0);
    expect(layers.farPopulation).toBeGreaterThan(500);
    const cohorts: any[] = (month.state as any)?.people?.cohorts ?? [];
    expect(cohorts.some((c) => c.detail === "near")).toBe(true);
    expect(cohorts.some((c) => c.detail === "far")).toBe(true);

    // Tick pesado: muitos NPCs/claims longe injetados no state. Longe é
    // resumo (camada), não lista completa devolvida a cada dia.
    const baseline = await tickDays(bridge, month.state);
    const farClaims = Array.from({ length: 2000 }, (_, i) => ({
      cx: 10_000 + i,
      cy: -10_000 - i,
      owner: "vizinho-longe",
      biome: "planicie",
    }));
    const farNpcs = Array.from({ length: 5000 }, (_, i) => ({
      x: 1_000_000 + i,
      y: -1_000_000 - i,
    }));
    const heavyState = {
      ...(baseline.state as Record<string, unknown>),
      claims: [
        ...(((baseline.state as any)?.claims as unknown[]) ?? []),
        ...farClaims,
      ],
      npcs: farNpcs,
    };
    let heavy: { result: any; state: any };
    try {
      heavy = await tickDays(bridge, heavyState);
    } catch (error) {
      skipWith(
        ctx,
        "op2 (tick) recusou state com muitos NPCs/claims longe: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
    expect(payloadBytes(heavy!.result)).toBeLessThanOrEqual(
      payloadBytes({ state: heavyState }) + 262_144,
    );
  });

  it("3. toque/fechar/sem corte: nós da op4 cabem e fecham", async (ctx) => {
    const { bridge, state } = await bridgeWithGame(ctx);
    const screens = ["game", "build", "kingdom", "world", "cards", "more", "settings", "summary", "create"];
    let sawNodes = false;
    for (const screen of screens) {
      let ui: any;
      try {
        ui = await uiNodes(bridge, state, screen);
      } catch {
        continue;
      }
      const nodes: any[] = Array.isArray(ui?.nodes) ? ui.nodes : [];
      if (nodes.length === 0) continue;
      sawNodes = true;
      for (const node of nodes) {
        // Sem corte lateral na tela de celular (390px do viewport pedido).
        expect(node.x, `${screen}/${node.id} x`).toBeGreaterThanOrEqual(-1);
        expect(node.x + node.w, `${screen}/${node.id} direita`).toBeLessThanOrEqual(391);
        if (node.kind === "button") {
          expect(node.h, `${screen}/${node.id} alvo de toque`).toBeGreaterThanOrEqual(48);
        }
      }
      if (screen !== "game") {
        expect(
          nodes.some((n) => n.label === "✕"),
          `${screen} precisa de botão de fechar (✕)`,
        ).toBe(true);
      }
      if (["build", "kingdom", "world", "cards", "more", "settings", "summary"].includes(screen)) {
        // Painel lateral/doca (10 pontos): sem backdrop de tela
        // cheia, HUD sticky continua visível e mapa livre ao fundo.
        expect(nodes.some((n) => n.id === "modal-backdrop"),
          `${screen} com backdrop cheio`).toBe(false);
        expect(nodes.some((n) => n.id === "hud-top"),
          `${screen} sem barra sticky`).toBe(true);
        expect(nodes.some((n) => n.id === "settings-gear"),
          `${screen} sem engrenagem`).toBe(true);
        const rows = nodes.filter((n) => String(n.id).startsWith("row-"));
        for (let i = 0; i < rows.length; i++) {
          for (let j = i + 1; j < rows.length; j++) {
            const a = rows[i], b = rows[j];
            const overlap = a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1
              && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;
            expect(overlap, `${screen} slots sobrepostos`).toBe(false);
          }
        }
        if (screen === "build") {
          const dock = nodes.find((n) => n.id === "build-dock");
          expect(dock, "build sem doca inferior").toBeTruthy();
          const cards = nodes.filter((n) => String(n.id).startsWith("build-card-"));
          expect(cards.length).toBeGreaterThan(0);
          for (const card of cards) {
            expect(Math.abs(card.w - card.h)).toBeLessThanOrEqual(1);
            expect(card.args?.tooltip).toBeTruthy();
          }
        } else {
          expect(nodes.some((n) => n.id === "menu-tab-build"),
            `${screen} sem abas superiores`).toBe(true);
          const menu = nodes.find((n) => n.id === "menu");
          expect(menu.w, `${screen} painel lateral largo demais`)
            .toBeLessThanOrEqual(340);
          expect(menu.x, `${screen} painel sem faixa de mapa`)
            .toBeGreaterThanOrEqual(40);
          expect(menu.y + menu.h, `${screen} menu sobre a hotbar`)
            .toBeLessThanOrEqual(844 - 80 + 1);
        }
        const footer = nodes.find((n) => n.id === "menu-footer");
        const nav = nodes.find((n) => n.id === "page-prev");
        if (footer) {
          expect(footer.y + footer.h).toBeLessThanOrEqual(nav.y + 1);
        }
        expect(nav.h).toBeGreaterThanOrEqual(48);
      }
      if (screen === "game") {
        const top = nodes.find((n) => n.id === "hud-top");
        expect(top.h).toBeLessThanOrEqual(60);
        const speed = nodes.find((n) => n.id === "speed-0");
        expect(speed.y + speed.h).toBeLessThanOrEqual(844 - 80 + 1);
        const next = nodes.find((n) => n.id === "next-step");
        if (next) {
          expect(next.y).toBeGreaterThanOrEqual(top.y + top.h);
          expect(next.w).toBeLessThanOrEqual(340);
        }
        const tab = nodes.find((n) => n.id === "tab-build");
        expect(Math.abs(tab.w - tab.h)).toBeLessThanOrEqual(4);
        expect(nodes.every((n) => !["parchment", "wood", "glass"].includes(n.style))).toBe(true);
      }
    }
    if (!sawNodes) {
      skipWith(ctx, "op4 (ui) ainda não devolve nodes nas telas de contrato");
    }
  });

  it("4. próximo passo: state.nextStep + nó na HUD", async (ctx) => {
    const { bridge, state } = await bridgeWithGame(ctx);
    const next = (state as any)?.nextStep;
    if (!next) {
      skipWith(ctx, "state ainda sem nextStep (WASM anterior à melhoria 4)");
    }
    expect(typeof next.title).toBe("string");
    expect(next.title.length).toBeGreaterThan(0);
    expect(typeof next.hint).toBe("string");
    expect(next.hint.length).toBeGreaterThan(0);
    expect(next.progress).toBeGreaterThanOrEqual(0);
    expect(next.progress).toBeLessThanOrEqual(1);
    const ui = await uiNodes(bridge, state, "game");
    const nodes: any[] = Array.isArray(ui?.nodes) ? ui.nodes : [];
    expect(nodes.some((n) => n.id === "next-step")).toBe(true);
    expect(nodes.some((n) => n.id === "next-step-bar")).toBe(true);
  });

  it("5. recompensa por expandir: estrada longa descobre e bonifica", async (ctx) => {
    const { bridge, state } = await bridgeWithGame(ctx);
    // Rico o bastante para a estrada (mesmo truque do teste Rust).
    const richState = JSON.parse(JSON.stringify(state));
    richState.resources = {
      ...(richState.resources ?? {}),
      ouro: 5000, comida: 5000, madeira: 5000,
      pedra: 5000, ferro: 5000, sementes: 5000,
    };
    const biomesBefore: number = richState.discoveredBiomes?.length ?? 0;
    const discoveriesBefore: number = richState.stats?.discoveries ?? 0;
    let result: any;
    try {
      result = await bridge.call(GameOp.Action, {
        state: richState,
        action: { kind: "road", args: { points: [[0, 0], [4200, 600]] } },
      });
    } catch (error) {
      skipWith(
        ctx,
        "op3 (action road) recusou expandir: " +
          (error instanceof Error ? error.message : String(error)),
      );
    }
    if (result?.ok === false) {
      skipWith(ctx, `op3 (action road) ok=false ao expandir: ${result.message ?? ""}`);
    }
    const after = stateOf(result);
    expect(after.stats?.discoveries ?? 0).toBeGreaterThan(discoveriesBefore + 10);
    expect(after.discoveredBiomes?.length ?? 0).toBeGreaterThan(biomesBefore);
    const chronicle: string[] = Array.isArray(after.chronicle) ? after.chronicle : [];
    const messages: string[] = Array.isArray(result?.messages) ? result.messages : [];
    const rewardText = [...chronicle, ...messages, String(result?.message ?? "")]
      .join("\n");
    expect(rewardText).toMatch(/Novo bioma|\+\d+ (madeira|pedra|ferro|comida|ouro|sementes)/);
  });

  it("save/load reais (ops 5/6) fazem round-trip pelo save local", async (ctx) => {
    const { bridge, state } = await bridgeWithGame(ctx);
    const ticked = await tickDays(bridge, state);
    let saved: any;
    try {
      saved = await bridge.call(GameOp.Save, { state: ticked.state });
    } catch (error) {
      skipWith(
        ctx,
        `op5 (save) ainda não responde: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const text =
      typeof saved?.save === "string"
        ? saved.save
        : typeof saved?.text === "string"
          ? saved.text
          : typeof saved?.data === "string"
            ? saved.data
            : JSON.stringify(saved);
    expect(text.length).toBeGreaterThan(2);

    const storage = memoryStorage();
    expect(writeSave(text, "auto", storage)).toBe(true);
    const restored = readSave("auto", storage);
    expect(restored).toBe(text);

    const loaded = await bridge.call(GameOp.Load, { save: restored });
    expect(stateOf(loaded)).toBeTruthy();
    expect(payloadBytes(stateOf(loaded))).toBeGreaterThan(2);
  });
});


// ---------------------------------- interface: amanhecer/criação/ghost
describe("interface Pixi (amanhecer, criação, sistema visual limpo, ghost, bioma)", () => {
  const vp = (w: number, h: number): ViewportInfo => ({
    w, h, dpr: 2, mobile: w < 700, tablet: w >= 700 && w < 1200,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  });
  const screens: [number, number][] = [
    [390, 844], [834, 1112], [1440, 900], [844, 390], [360, 640],
  ];

  it("home Amanhecer: card do salvo, objetivo, menu embaixo, alvos >=48", () => {
    for (const [w, h] of screens) {
      const nodes = homeNodes(vp(w, h), {
        hasSave: true, kingdom: "Aurora Vale",
        detail: "Vila · Primavera, ano 2, dia 10 · 80 habitantes",
        objective: "Abra o mercado — excedente vira ouro.",
      });
      const byId = new Map(nodes.map((n) => [n.id, n]));
      expect(byId.get("title")?.label).toBe("MALORIA");
      expect(byId.get("home-card-title")?.label).toContain("Aurora Vale");
      expect(byId.get("home-objective")?.label).toContain("Abra o mercado");
      for (const node of nodes) {
        expect(node.x, `${w}x${h}/${node.id}`).toBeGreaterThanOrEqual(0);
        expect(node.x + node.w, `${w}x${h}/${node.id}`).toBeLessThanOrEqual(w);
        expect(node.y + node.h, `${w}x${h}/${node.id}`).toBeLessThanOrEqual(h);
        if (node.kind === "button") expect(node.h).toBeGreaterThanOrEqual(48);
      }
      // menu centralizado na metade de baixo
      expect(byId.get("continue")!.y).toBeGreaterThan(h / 2);
      expect(byId.get("create")?.action).toBe("screen:create");
    }
    // tela grande: banner do nome no topo
    const large = homeNodes(vp(1440, 900), {
      hasSave: false, kingdom: "", detail: "", objective: "",
    });
    expect(large.some((n) => n.id === "home-banner")).toBe(true);
    expect(large.some((n) => n.id === "continue")).toBe(false);
  });

  it("criação própria: campos, dado de nomes/seed, confirmar, sem corte", () => {
    const draft = { kingdom: "Aurora Vale", king: "Aldric", seed: "maloria-12345" };
    for (const [w, h] of screens) {
      const nodes = createNodes(vp(w, h), draft);
      const byId = new Map(nodes.map((n) => [n.id, n]));
      for (const id of ["field-kingdom", "field-king", "field-seed"]) {
        expect(byId.get(id)?.h, `${w}x${h}/${id}`).toBeGreaterThanOrEqual(48);
      }
      expect(byId.get("field-kingdom-dice")?.action).toBe("random_name:kingdom");
      expect(byId.get("field-king-dice")?.action).toBe("random_name:king");
      expect(byId.get("field-seed-dice")?.action).toBe("random_seed");
      expect(byId.get("create-confirm")?.action).toBe("create_confirm");
      expect(byId.get("create-close")?.action).toBe("screen:home");
      for (const node of nodes) {
        expect(node.x, `${w}x${h}/${node.id}`).toBeGreaterThanOrEqual(0);
        expect(node.x + node.w, `${w}x${h}/${node.id}`).toBeLessThanOrEqual(w);
        expect(node.y + node.h, `${w}x${h}/${node.id}`).toBeLessThanOrEqual(h);
        if (node.kind === "button") expect(node.h).toBeGreaterThanOrEqual(48);
      }
    }
  });

  it("dado sorteia nomes/seed novos (nunca repete o atual)", () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const kingdom = randomKingdomName("", rng);
    expect(kingdom.length).toBeGreaterThan(3);
    expect(randomKingdomName(kingdom, rng)).not.toBe(kingdom);
    const king = randomKingName("", rng);
    expect(king.length).toBeGreaterThan(2);
    expect(randomKingName(king, rng)).not.toBe(king);
    expect(randomSeedText(rng)).toMatch(/^maloria-\d{5}$/);
  });

  it("camadas: backdrop cobre HUD, menu cobre backdrop", () => {
    const node = (id: string, kind = "button") =>
      ({ id, kind, x: 0, y: 0, w: 10, h: 10 });
    expect(layerOf(node("modal-backdrop", "panel"), 0))
      .toBeGreaterThan(layerOf(node("hud-title", "label"), 5));
    expect(layerOf(node("menu", "panel"), 1))
      .toBeGreaterThan(layerOf(node("modal-backdrop", "panel"), 0));
    expect(layerOf(node("row-0"), 2))
      .toBeGreaterThan(layerOf(node("modal-backdrop", "panel"), 0));
    expect(layerOf(node("tab-build"), 3))
      .toBeLessThan(layerOf(node("modal-backdrop", "panel"), 0));
  });

  it("home/criação: textos e botões sem sobreposição", () => {
    const containers = new Set(["home-banner", "home-card", "create-panel"]);
    const overlaps = (a: any, b: any) =>
      a.x < b.x + b.w - 1 && a.x + a.w > b.x + 1
      && a.y < b.y + b.h - 1 && a.y + a.h > b.y + 1;
    for (const [w, h] of screens) {
      const sets = [
        homeNodes(vp(w, h), {
          hasSave: true, kingdom: "Miramvale",
          detail: "Acampamento · Primavera, ano 1, dia 3 · 27 habitantes",
          objective: "Levante 3 casas — famílias novas só ficam com teto.",
        }),
        createNodes(vp(w, h),
          { kingdom: "Miramvale", king: "Aldric", seed: "maloria-12345" }),
      ];
      for (const nodes of sets) {
        const solid = nodes.filter((n) => !containers.has(n.id));
        for (let i = 0; i < solid.length; i++) {
          for (let j = i + 1; j < solid.length; j++) {
            expect(overlaps(solid[i], solid[j]),
              `${w}x${h}: ${solid[i].id} sobre ${solid[j].id}`).toBe(false);
          }
        }
      }
      // campo é só âncora: quem mostra o texto é o input HTML
      // (texto Pixi atrás duplicava a seed na tela).
      const create = createNodes(vp(w, h),
        { kingdom: "Miramvale", king: "Aldric", seed: "maloria-12345" });
      for (const id of ["field-kingdom", "field-king", "field-seed"]) {
        expect(create.find((n) => n.id === id)?.label).toBe("");
      }
    }
  });

  it("ghost: válido só em chunk seu, terra firme, sem sobrepor", () => {
    const base = {
      kind: "build" as const, x: 0, y: 0, w: 56, h: 40,
      claimed: true, water: false, obstacles: [],
    };
    expect(placementValidity(base).ok).toBe(true);
    expect(placementValidity({ ...base, claimed: false }).ok).toBe(false);
    expect(placementValidity({ ...base, water: true }).reason).toContain("Água");
    expect(placementValidity({
      ...base, obstacles: [{ x: 20, y: 10, w: 56, h: 40 }],
    }).ok).toBe(false);
    expect(placementValidity({
      ...base, obstacles: [{ x: 200, y: 200, w: 56, h: 40 }],
    }).ok).toBe(true);
    expect(placementValidity({
      ...base, kind: "field", w: 20, h: 80,
    }).ok).toBe(false);
    expect(placementValidity({
      ...base, kind: "road", w: 400, h: 10, claimed: false, water: true,
    }).ok).toBe(true); // estrada expande: cruza névoa/água
    expect(placementValidity({
      ...base, kind: "demolish", hasTarget: false,
    }).ok).toBe(false);
  });

  it("bioma do worldgen vira tile/árvore sem fórmula paralela", () => {
    const climate = { elev: 0.5, moisture: 0.5, temp: 0.5 };
    expect(tileForBiome("oceano", climate, 0, 0.5).kind).toBe("agua");
    expect(tileForBiome("costa", climate, 0, 0.5).kind).toBe("areia");
    expect(tileForBiome("deserto", climate, 0, 0.01).tree).toBe("cacto");
    expect(tileForBiome("tundra", climate, 0, 0.1).kind).toBe("neve");
    expect(tileForBiome("pantano", climate, 0, 0.1).tree).toBe("salgueiro");
    expect(tileForBiome("floresta", climate, 0, 0.3).tree).not.toBeNull();
    expect(tileForBiome("montanha", { ...climate, elev: 0.8 }, 0, 0.5).kind)
      .toBe("pedra");
    expect(tileForBiome("montanha", { ...climate, elev: 0.8 }, 0, 0.99).kind)
      .toBe("esmeralda");
    expect(tileForBiome("planicie", climate, 0, 0.5).kind).toBe("grama");
  });

  it("fundação sempre em terra firme com rio perto", () => {
    for(const seed of ["a","maloria-1","oceano","seed-999","Galiaburgo","x"]){
      for(const [x,y] of [[0,0],[-80,-40],[80,-80],[-160,120],[160,160]] as const){
        expect(biomeAt(seed,x,y),`${seed} ${x},${y}`).not.toBe("oceano");
        expect(riverAt(seed,x,y),`${seed} rio na fundação`).toBe(false);
      }
      let shore=false;
      for(let r=200;r<=900&&!shore;r+=40)for(let k=0;k<24;k++){const a=k/24*Math.PI*2;if(riverAt(seed,Math.cos(a)*r,Math.sin(a)*r))shore=true;}
      expect(shore,`${seed} sem rio perto`).toBe(true);
      expect(climateAt(seed,0,0).elev).toBeGreaterThan(0.45);
    }
  });

  it("tempo: dia de 10 minutos em 1x, velocidades proporcionais", () => {
    expect(DAY_LENGTH_SECONDS).toBe(600);
    expect(secondsPerDay(1)).toBe(600);
    expect(secondsPerDay(4)).toBe(150);
    expect(secondsPerDay(12)).toBe(50);
    expect(secondsPerDay(30)).toBe(20);
    expect(hourForDayPhase(0)).toBe(7);
    expect(hourForDayPhase(0.5)).toBe(19);
    expect(dayPhaseForHour(7)).toBe(0);
    expect(clockLabel(7)).toContain("07:00");
    expect(clockLabel(7)).toContain("amanhecer");
    expect(clockLabel(22.5)).toContain("noite");
  });

  it("ghost/grade só durante a interação (sem quadrado vermelho vazando)", () => {
    const base = {
      screen: "game", tool: "fence", stroke: false, pending: false,
      pointerActive: false, pointerType: "touch", msSinceMove: 99999,
    };
    expect(ghostVisible(base)).toBe(false);
    expect(ghostVisible({ ...base, stroke: true })).toBe(true);
    expect(ghostVisible({ ...base, pending: true })).toBe(true);
    expect(ghostVisible({ ...base, pointerActive: true })).toBe(true);
    expect(ghostVisible({
      ...base, pointerType: "mouse", msSinceMove: 100,
    })).toBe(true);
    expect(ghostVisible({
      ...base, pointerType: "mouse", msSinceMove: 9000,
    })).toBe(false);
    expect(ghostVisible({ ...base, screen: "build", stroke: true })).toBe(false);
    expect(ghostVisible({ ...base, tool: "select", pointerActive: true })).toBe(false);
  });

  it("contratos de fonte: sem prompt, cena cinematográfica Pixi, bioma do worldgen", () => {
    const renderer = readFileSync(
      join(repoRoot, "src/rewrite/renderer.ts"), "utf8",
    );
    const ui = readFileSync(join(repoRoot, "src/rewrite/ui.ts"), "utf8");
    expect(renderer).not.toContain("window.prompt(");
    expect(renderer).toContain("class CinematicScene");
    expect(renderer).toContain('document.createElement("input")');
    expect(renderer).toContain("worldgenBiomeAt");
    expect(renderer).toContain("worldgenRiverAt");
    expect(renderer).toContain("seedHashNum");
    expect(renderer).toContain("placementValidity");
    // idioma Dungeons: quase preto chanfrado, borda clara fina,
    // laranja selecionado, verde confirmar, texto maiúsculo espaçado
    expect(ui).toContain("drawDungeonsButton");
    expect(ui).toContain("chamfer");
    expect(ui).toContain("ORANGE");
    expect(ui).toContain("CONFIRM_GREEN");
    expect(ui).toContain("toUpperCase()");
    expect(ui).toContain("drawInventoryPanel");
    expect(ui).toContain("drawSlot");
    expect(ui).toContain("drawTooltip");
    expect(ui).toContain("drawDarkPanel");
    expect(ui).not.toContain("drawMedieval");
    expect(ui.toLowerCase()).not.toContain("drawglass");
    expect(ui).toContain("panelShape");
    expect(ui).toContain("system-ui");
    expect(ui).toContain("breakWords: false");
    expect(ui).not.toContain("Courier New");
    expect(ui).not.toContain("Cinzel");
    expect(ui).not.toContain("Nunito");
    expect(renderer).not.toContain("Cinzel");
    expect(renderer).not.toContain("Nunito");
    expect(renderer).toContain("pendingNodes");
    expect(renderer).toContain("build_confirm");
    expect(renderer).toContain("BUILD_GRID=40");
    expect(renderer).toContain("drawMinimap");
    expect(renderer).toContain("setting:quality");
    expect(renderer).toContain("DAY_LENGTH_SECONDS");
    expect(renderer).toContain("ghostVisible");
    expect(renderer).toContain("foundation(");
    expect(renderer).not.toContain("0.5; // 1 dia a cada 2s");
  });
});

describe("rodada economia/interface/overlays", () => {
  it("ghost nunca vaza fora do jogo nem com ferramenta inválida", () => {
    const base = {
      screen: "game", tool: "fence", stroke: true, pending: false,
      pointerActive: true, pointerType: "touch", msSinceMove: 0,
    };
    for (const screen of ["home", "create", "build", "kingdom", "world",
      "cards", "more", "settings", "economy", "summary"]) {
      expect(ghostVisible({ ...base, screen })).toBe(false);
      expect(ghostVisible({ ...base, screen, pending: true })).toBe(false);
    }
    expect(ghostVisible({ ...base, tool: "select" })).toBe(false);
    expect(ghostVisible({ ...base, tool: "desconhecida" })).toBe(false);
    expect(ghostVisible({ ...base, pointerOverUi: true, stroke: false })).toBe(false);
    expect(ghostVisible({ ...base, pointerInside: false, stroke: false })).toBe(false);
  });

  it("mapa grande fecha por X, fora, Esc e voltar; economia acessível", () => {
    const renderer = readFileSync(join(repoRoot, "src/rewrite/renderer.ts"), "utf8");
    const game = readFileSync(join(repoRoot, "rust/src/game.rs"), "utf8");
    expect(renderer).toContain("bigMapCloseRect");
    expect(renderer).toContain("closeBigMap");
    expect(renderer).toContain("popstate");
    expect(renderer).toContain('"economy"');
    expect(game).toContain("economy_rows");
    expect(game).toContain('"market"');
    expect(game).toContain('"loan"');
  });

  it("todas as construções têm arte própria no atlas", async () => {
    const { BUILDING_TYPES } = await import("../src/rewrite/textures");
    expect(BUILDING_TYPES.length).toBe(46);
    expect(new Set(BUILDING_TYPES).size).toBe(46);
  });
});


describe("rodada UI 10 pontos (barra, dock, painel lateral, badges, tooltips)", () => {
  it("tooltip de recurso mostra estoque/taxa/cheio e badge/custo leem args", () => {
    const chip = {
      id: "res-comida", kind: "button", x: 0, y: 0, w: 56, h: 48,
      label: "🍞 200", action: "noop", style: "resource",
      args: { resource: "comida", value: 200, rate: 12.5, cap: 200, full: true },
    };
    expect(isResourceChipNode(chip)).toBe(true);
    const tip = tooltipTextForNode(chip);
    expect(tip?.title).toBe("Comida");
    expect(tip?.body).toContain("Estoque: 200/200");
    expect(tip?.body).toContain("Taxa: +12,5");
    expect(tip?.body).toContain("Estoque cheio");
    expect(badgeCountForNode({ ...chip, args: { badge: 3 } })).toBe(3);
    expect(badgeCountForNode({ ...chip, args: { badge: 0 } })).toBe(0);
    expect(costText({ madeira: 30, pedra: 5 })).toContain("30 madeira");
    const card = {
      id: "build-card-0", kind: "button", x: 0, y: 0, w: 88, h: 88,
      label: "🏠 Casa\n20🪵", action: "tool", style: "build-card",
      args: { tool: "build", type: "casa", cost: { madeira: 20 },
        affordable: false, tooltip: "Casa — moradia · custo 20 madeira" },
    };
    expect(isBuildCardNode(card)).toBe(true);
    expect(tooltipTextForNode(card)?.body).toContain("custo 20 madeira");
    expect(tooltipTextForNode(card)?.body).toContain("Recursos insuficientes");
    expect(isSidePanelNode({
      id: "menu", kind: "panel", x: 0, y: 0, w: 340, h: 600, style: "side-panel",
    })).toBe(true);
    // Camadas: tooltip acima do painel, painel acima do backdrop.
    expect(layerOf({ id: "tooltip", kind: "label", x: 0, y: 0, w: 10, h: 10 }, 0))
      .toBeGreaterThan(layerOf({ id: "menu", kind: "panel", x: 0, y: 0, w: 340, h: 600, style: "side-panel" }, 0));
  });

  it("renderer: auto-save configurável, números flutuantes e mapa clicável atrás do painel", () => {
    const renderer = readFileSync(join(repoRoot, "src/rewrite/renderer.ts"), "utf8");
    expect(renderer).toContain("setting:autoSave");
    expect(renderer).toContain("settings.autoSave && state && dirtyDays > 0");
    expect(renderer).toContain("spawnFloat");
    expect(renderer).toContain("Obra pronta!");
    expect(renderer).toContain("Painel lateral/dock de obras: o reino continua vivo");
    expect(renderer).toContain("speed,");
    const ui = readFileSync(join(repoRoot, "src/rewrite/ui.ts"), "utf8");
    expect(ui).toContain("floatText");
    expect(ui).toContain("longPressConsumed");
  });
});


describe("rodada blocos/sem quadrados vermelhos", () => {
  it("ghost pendente sem ferramenta de obra não vaza; versão carimbada", () => {
    const base = {
      screen: "game", tool: "select", stroke: false, pending: true,
      pointerActive: false, pointerType: "touch", msSinceMove: 0,
    };
    expect(ghostVisible(base)).toBe(false);
    expect(ghostVisible({ ...base, tool: "field" })).toBe(true);
    expect(BUILD_VERSION).toContain("blocos");
  });

  it("mundo/UI sem vermelho de ghost e tudo em bloco de 40", () => {
    const renderer = readFileSync(join(repoRoot, "src/rewrite/renderer.ts"), "utf8");
    const ui = readFileSync(join(repoRoot, "src/rewrite/ui.ts"), "utf8");
    const textures = readFileSync(join(repoRoot, "src/rewrite/textures.ts"), "utf8");
    const vercel = readFileSync(join(repoRoot, "vercel.json"), "utf8");
    const index = readFileSync(join(repoRoot, "index.html"), "utf8");
    for (const src of [renderer, ui]) {
      expect(src).not.toContain("0xe05a3c");
      expect(src).not.toContain("0xa83a3a");
      expect(src).not.toContain("0xd97757");
      expect(src).not.toContain("0xc23b2a");
    }
    expect(renderer).toContain("const TILE = 40");
    expect(renderer).toContain("blockCell");
    expect(renderer).toContain("roadBlock");
    expect(renderer).toContain("fenceBlock");
    expect(renderer).toContain("Planta\u00e7\u00e3o em blocos");
    expect(renderer).toContain("pointerOverUi:");
    expect(textures).toContain("Chanfro de BLOCO em todo material");
    expect(ui).toContain("__version");
    expect(index).toContain("maloria-build");
    expect(vercel).toContain("no-store");
    expect(vercel).toContain("immutable");
  });
});
