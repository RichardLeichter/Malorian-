// Cliente do Web Worker de simulação (thread principal).
//
// Responsabilidades:
// - criar o Worker real uma única vez e confirmar que ele responde;
// - enviar o tick diário em lote, um pedido por vez, com timeout;
// - segurar comandos do jogador durante os poucos milissegundos do
//   tick, para nenhuma ordem ser sobrescrita pelo estado que volta;
// - se o Worker não existir, cair ou demorar demais, rodar o mesmo
//   tick na thread principal (fallback declarado no diagnóstico,
//   nunca disfarçado de Worker).

import {
  advanceDays, computeRasters, computeRoutes,
  type AdvanceResult, type NavSnapshot, type RasterRequest, type RasterResult,
  type RouteBatchResult,
} from "./sim-core";
import type { GameState } from "./engine";

export type SimBackend = "worker" | "principal" | "iniciando";

export interface SimDiagnostics {
  backend: SimBackend;
  workerReady: boolean;
  ticks: number;
  fallbacks: number;
  lastTickMs: number;
  lastRoundTripMs: number;
  worstRoundTripMs: number;
  pending: boolean;
  lastError: string;
  // rotas dos aldeões e raster de chunks calculados fora da tela
  routeBatches: number;
  routesComputed: number;
  lastRouteMs: number;
  rasterBatches: number;
  rastersComputed: number;
  lastRasterMs: number;
  navBuiltChunks: number;
  navTotalChunks: number;
}

const diagnostics: SimDiagnostics = {
  backend: "iniciando",
  workerReady: false,
  ticks: 0,
  fallbacks: 0,
  lastTickMs: 0,
  lastRoundTripMs: 0,
  worstRoundTripMs: 0,
  pending: false,
  lastError: "",
  routeBatches: 0,
  routesComputed: 0,
  lastRouteMs: 0,
  rasterBatches: 0,
  rastersComputed: 0,
  lastRasterMs: 0,
  navBuiltChunks: 0,
  navTotalChunks: 0,
};

export function simDiagnostics(): SimDiagnostics {
  return { ...diagnostics, pending: pendingTick !== null };
}

export function isSimTickPending(): boolean {
  return pendingTick !== null;
}

// ------------------------------------------------------- fila de comandos
// Enquanto um tick está no Worker, comandos do jogador esperam na fila
// e rodam, na ordem, assim que o estado avançado entra. A espera é de
// milissegundos; a garantia é que nenhuma ordem some.
const commandQueue: (() => void)[] = [];

export function runPlayerCommand(fn: () => void): void {
  if (pendingTick) {
    commandQueue.push(fn);
    return;
  }
  fn();
}

function flushCommands(): void {
  while (commandQueue.length > 0 && !pendingTick) {
    const fn = commandQueue.shift();
    if (fn) fn();
  }
}

// ------------------------------------------------------------- o Worker
let worker: Worker | null = null;
let workerFailed = false;
let nextId = 1;

interface PendingTick {
  id: number;
  resolve: (result: AdvanceResult) => void;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
  fallback: () => AdvanceResult;
}
let pendingTick: PendingTick | null = null;

// Pedidos de rota/raster em voo (vários lotes podem coexistir; o
// Worker processa na ordem e cada resposta casa pelo id).
interface PendingJob<T> {
  resolve: (value: T) => void;
  fallback: () => T;
  timer: ReturnType<typeof setTimeout>;
}
const pendingJobs = new Map<number, PendingJob<unknown>>();

const TICK_TIMEOUT_MS = 8000;
const JOB_TIMEOUT_MS = 6000;

function noteError(message: string): void {
  diagnostics.lastError = message.slice(0, 160);
}

function failWorker(message: string): void {
  noteError(message);
  workerFailed = true;
  diagnostics.workerReady = false;
  diagnostics.backend = "principal";
  if (worker) {
    try { worker.terminate(); } catch { /* já caiu */ }
    worker = null;
  }
  // Tick em voo não se perde: roda o mesmo avanço aqui e entrega.
  const pending = pendingTick;
  if (pending) {
    pendingTick = null;
    clearTimeout(pending.timer);
    diagnostics.fallbacks += 1;
    pending.resolve(pending.fallback());
    flushCommands();
  }
  // Rotas/rasters em voo idem: calculam aqui e o jogo segue.
  for (const [id, job] of pendingJobs) {
    pendingJobs.delete(id);
    clearTimeout(job.timer);
    diagnostics.fallbacks += 1;
    job.resolve(job.fallback());
  }
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (workerFailed || typeof Worker === "undefined") {
    diagnostics.backend = "principal";
    return null;
  }
  try {
    // Worker real empacotado pelo Vite a partir do mesmo engine.ts.
    // Se o navegador bloquear, o erro cai no fallback declarado.
    worker = new Worker(new URL("./sim-worker.ts", import.meta.url), {
      type: "module",
      name: "malorian-simulacao",
    });
  } catch (err) {
    failWorker(err instanceof Error ? err.message : "Worker bloqueado pelo navegador");
    return null;
  }
  worker.onmessage = (event: MessageEvent) => {
    const data = event.data as {
      id?: number; type?: string; state?: GameState;
      messagesByDay?: string[][]; daysApplied?: number; tickMs?: number;
      message?: string;
      packed?: Float32Array; offsets?: Uint32Array; signature?: string;
      ms?: number; builtChunks?: number; totalChunks?: number;
      rasters?: RasterResult[];
    } | null;
    if (!data || typeof data.id !== "number") return;
    if (data.type === "ready") {
      diagnostics.workerReady = true;
      diagnostics.backend = "worker";
      return;
    }
    if (data.type === "routes-result" || data.type === "routes-error"
      || data.type === "rasters-result" || data.type === "rasters-error") {
      const job = pendingJobs.get(data.id);
      if (!job) return; // resposta atrasada de pedido já resolvido
      pendingJobs.delete(data.id);
      clearTimeout(job.timer);
      diagnostics.workerReady = true;
      diagnostics.backend = "worker";
      if (data.type === "routes-result" && data.packed && data.offsets) {
        diagnostics.routeBatches += 1;
        diagnostics.routesComputed += Math.max(0, data.offsets.length - 1);
        diagnostics.lastRouteMs = data.ms ?? 0;
        diagnostics.navBuiltChunks = data.builtChunks ?? diagnostics.navBuiltChunks;
        diagnostics.navTotalChunks = data.totalChunks ?? diagnostics.navTotalChunks;
        (job as unknown as PendingJob<RouteBatchResult>).resolve({
          packed: data.packed,
          offsets: data.offsets,
          signature: data.signature ?? "",
          ms: data.ms ?? 0,
          builtChunks: data.builtChunks ?? 0,
          totalChunks: data.totalChunks ?? 0,
        });
      } else if (data.type === "rasters-result" && data.rasters) {
        diagnostics.rasterBatches += 1;
        diagnostics.rastersComputed += data.rasters.length;
        diagnostics.lastRasterMs = data.ms ?? 0;
        (job as unknown as PendingJob<RasterResult[]>).resolve(data.rasters);
      } else {
        noteError(data.message ?? "erro em pedido ao Worker");
        diagnostics.fallbacks += 1;
        job.resolve(job.fallback());
      }
      return;
    }
    const pending = pendingTick;
    if (!pending || pending.id !== data.id) return; // resposta atrasada: ignora
    pendingTick = null;
    clearTimeout(pending.timer);
    if (data.type === "tick-result" && data.state) {
      const roundTrip = performance.now() - pending.startedAt;
      diagnostics.backend = "worker";
      diagnostics.workerReady = true;
      diagnostics.ticks += 1;
      diagnostics.lastTickMs = data.tickMs ?? 0;
      diagnostics.lastRoundTripMs = roundTrip;
      diagnostics.worstRoundTripMs = Math.max(
        roundTrip, diagnostics.worstRoundTripMs * 0.98,
      );
      pending.resolve({
        state: data.state,
        messagesByDay: data.messagesByDay ?? [],
        daysApplied: data.daysApplied ?? 0,
        tickMs: data.tickMs ?? 0,
      });
    } else {
      // Erro dentro do tick: o estado daqui continua intacto, então o
      // mesmo avanço roda na thread principal sem duplicar o dia.
      noteError(data.message ?? "erro no Worker de simulação");
      diagnostics.fallbacks += 1;
      diagnostics.backend = "principal";
      pending.resolve(pending.fallback());
    }
    flushCommands();
  };
  worker.onerror = (event) => {
    failWorker(event.message || "Worker de simulação caiu");
  };
  worker.onmessageerror = () => {
    failWorker("Mensagem do Worker ilegível");
  };
  // Confirmação de vida: o diagnóstico só diz "Worker" depois do ping.
  try {
    worker.postMessage({ id: 0, type: "ping" });
  } catch (err) {
    failWorker(err instanceof Error ? err.message : "Worker não aceitou mensagem");
    return null;
  }
  return worker;
}

/**
 * Acorda o Worker cedo (ao entrar no mundo) e já gera lá dentro o
 * mundo da seed, para o primeiro dia não pagar a geração na ida e
 * volta. Sem estado, só confirma que o Worker responde.
 */
export function warmSimWorker(state?: GameState): void {
  const w = ensureWorker();
  if (!w || !state) return;
  try {
    w.postMessage({ id: 0, type: "prepare", state: structuredClone(state) });
  } catch { /* o tick prepara de novo se precisar */ }
}

/**
 * Avança o reino `days` dias. O estado enviado é uma cópia: o objeto
 * vivo da tela só é trocado quando o resultado volta (quem chama faz
 * a troca), e comandos durante a espera ficam na fila.
 */
export function advanceGameDays(state: GameState, days: number): Promise<AdvanceResult> {
  const snapshot = structuredClone(state);
  const fallback = (): AdvanceResult => {
    const t0 = performance.now();
    const result = advanceDays(snapshot, days);
    diagnostics.lastTickMs = result.tickMs;
    diagnostics.lastRoundTripMs = performance.now() - t0;
    return result;
  };
  const w = ensureWorker();
  if (!w) {
    diagnostics.fallbacks += 1;
    diagnostics.backend = "principal";
    return Promise.resolve(fallback());
  }
  if (pendingTick) {
    // Um tick por vez: quem chama acumula o tempo e pede de novo.
    return Promise.resolve({
      state, messagesByDay: [], daysApplied: 0, tickMs: 0,
    });
  }
  const id = nextId++;
  return new Promise<AdvanceResult>((resolve) => {
    const timer = setTimeout(() => {
      // Worker travado: mata, avança aqui e segue o jogo. A resposta
      // atrasada, se um dia vier, é ignorada pelo id.
      failWorker("Worker de simulação demorou demais e foi reiniciado");
    }, TICK_TIMEOUT_MS);
    pendingTick = { id, resolve, startedAt: performance.now(), timer, fallback };
    try {
      w.postMessage({ id, type: "tick", state: snapshot, days });
    } catch (err) {
      failWorker(err instanceof Error ? err.message : "Falha ao enviar tick ao Worker");
    }
  });
}

/**
 * Lote de rotas dos aldeões calculado no Worker. `requests` viaja
 * transferível ([fromX,fromY,toX,toY] por pedido) e o resultado volta
 * empacotado do mesmo jeito. Sem Worker (bloqueado/caiu/demorou), o
 * mesmo cálculo roda aqui — declarado no diagnóstico como fallback,
 * nunca disfarçado.
 */
export function requestRoutes(
  snapshot: NavSnapshot, requests: Float32Array,
): Promise<RouteBatchResult> {
  // O buffer enviado é transferido (some daqui); o fallback guarda
  // uma cópia para nunca calcular rota de pedido vazio.
  const fallbackRequests = requests.slice();
  const fallback = (): RouteBatchResult => {
    const result = computeRoutes(snapshot, fallbackRequests);
    diagnostics.routeBatches += 1;
    diagnostics.routesComputed += Math.max(0, result.offsets.length - 1);
    diagnostics.lastRouteMs = result.ms;
    diagnostics.navBuiltChunks = result.builtChunks;
    diagnostics.navTotalChunks = result.totalChunks;
    return result;
  };
  const w = ensureWorker();
  if (!w) {
    diagnostics.fallbacks += 1;
    diagnostics.backend = "principal";
    return Promise.resolve(fallback());
  }
  const id = nextId++;
  return new Promise<RouteBatchResult>((resolve) => {
    const timer = setTimeout(() => {
      if (!pendingJobs.has(id)) return;
      pendingJobs.delete(id);
      noteError("rotas demoraram no Worker; calculadas na thread principal");
      diagnostics.fallbacks += 1;
      resolve(fallback());
    }, JOB_TIMEOUT_MS);
    pendingJobs.set(id, { resolve, fallback, timer } as unknown as PendingJob<unknown>);
    try {
      w.postMessage(
        { id, type: "routes", snapshot, requests },
        [requests.buffer],
      );
    } catch (err) {
      failWorker(err instanceof Error ? err.message : "Falha ao pedir rotas ao Worker");
    }
  });
}

/**
 * Pixels de terreno dos chunks de desenho, gerados no Worker e
 * devolvidos transferíveis. Mesmo contrato de fallback das rotas.
 */
export function requestRasters(
  snapshot: NavSnapshot, requests: RasterRequest[],
): Promise<RasterResult[]> {
  const fallback = (): RasterResult[] => {
    const result = computeRasters(snapshot, requests);
    diagnostics.rasterBatches += 1;
    diagnostics.rastersComputed += result.rasters.length;
    diagnostics.lastRasterMs = result.ms;
    return result.rasters;
  };
  const w = ensureWorker();
  if (!w) {
    diagnostics.fallbacks += 1;
    diagnostics.backend = "principal";
    return Promise.resolve(fallback());
  }
  const id = nextId++;
  return new Promise<RasterResult[]>((resolve) => {
    const timer = setTimeout(() => {
      if (!pendingJobs.has(id)) return;
      pendingJobs.delete(id);
      noteError("terreno demorou no Worker; gerado na thread principal");
      diagnostics.fallbacks += 1;
      resolve(fallback());
    }, JOB_TIMEOUT_MS);
    pendingJobs.set(id, { resolve, fallback, timer } as unknown as PendingJob<unknown>);
    try {
      w.postMessage({ id, type: "rasters", snapshot, requests });
    } catch (err) {
      failWorker(err instanceof Error ? err.message : "Falha ao pedir terreno ao Worker");
    }
  });
}
