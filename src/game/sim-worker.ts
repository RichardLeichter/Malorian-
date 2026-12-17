// Web Worker de simulação do Maloria.
//
// Recebe o estado serializável do reino em lote (um dia por pedido no
// ritmo normal do jogo), roda o tick diário fora da thread da tela e
// devolve o estado avançado com as mensagens do dia. Também calcula,
// fora da tela, as rotas dos aldeões em lote e os pixels de terreno
// dos chunks de desenho — resultados em TypedArrays transferíveis,
// sem cópia. Nenhum desenho, nenhum DOM e nenhuma regra nova mora
// aqui: a regra continua sendo o engine.ts + pathfinding.ts,
// compartilhados com o fallback da thread principal.

import {
  advanceDays, computeRasters, computeRoutes, prepareWorld,
  type NavSnapshot, type RasterRequest,
} from "./sim-core";
import type { GameState } from "./engine";
import { initWasmCore } from "./wasm-core";

// Núcleo Rust/WASM também no Worker: worldgen e A* das rotas rodam
// lá dentro; até ficar pronto (ou se falhar), o TS idêntico cobre.
void initWasmCore();

interface TickRequest {
  id: number;
  type: "tick";
  state: GameState;
  days: number;
}
interface PingRequest {
  id: number;
  type: "ping";
}
interface PrepareRequest {
  id: number;
  type: "prepare";
  state: GameState;
}
interface RoutesRequest {
  id: number;
  type: "routes";
  snapshot: NavSnapshot;
  requests: Float32Array;
}
interface RastersRequest {
  id: number;
  type: "rasters";
  snapshot: NavSnapshot;
  requests: RasterRequest[];
}
type SimRequest =
  | TickRequest | PingRequest | PrepareRequest | RoutesRequest | RastersRequest;

const workerSelf = self as unknown as {
  onmessage: ((event: MessageEvent<SimRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

workerSelf.onmessage = (event) => {
  const req = event.data;
  if (!req || typeof req.id !== "number") return;
  if (req.type === "ping") {
    workerSelf.postMessage({ id: req.id, type: "ready" });
    return;
  }
  if (req.type === "prepare") {
    // Geração do mundo da seed fora da tela, antes do primeiro dia:
    // o primeiro tick não paga esse custo na ida e volta. A grade de
    // navegação também nasce aqui, pronta para a primeira leva de rotas.
    try { prepareWorld(req.state); } catch { /* o tick tenta de novo */ }
    workerSelf.postMessage({ id: req.id, type: "ready" });
    return;
  }
  if (req.type === "routes") {
    try {
      const result = computeRoutes(req.snapshot, req.requests);
      workerSelf.postMessage({
        id: req.id,
        type: "routes-result",
        packed: result.packed,
        offsets: result.offsets,
        signature: result.signature,
        ms: result.ms,
        builtChunks: result.builtChunks,
        totalChunks: result.totalChunks,
      }, [result.packed.buffer, result.offsets.buffer]);
    } catch (err) {
      workerSelf.postMessage({
        id: req.id,
        type: "routes-error",
        message: err instanceof Error ? err.message : "erro ao calcular rotas",
      });
    }
    return;
  }
  if (req.type === "rasters") {
    try {
      const result = computeRasters(req.snapshot, req.requests);
      workerSelf.postMessage({
        id: req.id,
        type: "rasters-result",
        rasters: result.rasters,
        ms: result.ms,
      }, result.rasters.map((r) => r.data.buffer));
    } catch (err) {
      workerSelf.postMessage({
        id: req.id,
        type: "rasters-error",
        message: err instanceof Error ? err.message : "erro ao gerar terreno",
      });
    }
    return;
  }
  if (req.type !== "tick") return;
  try {
    const result = advanceDays(req.state, req.days);
    workerSelf.postMessage({
      id: req.id,
      type: "tick-result",
      state: result.state,
      messagesByDay: result.messagesByDay,
      daysApplied: result.daysApplied,
      tickMs: result.tickMs,
    });
  } catch (err) {
    workerSelf.postMessage({
      id: req.id,
      type: "error",
      message: err instanceof Error ? err.message : "erro desconhecido na simulação",
    });
  }
};
