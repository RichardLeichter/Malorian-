// Ponte da reescrita: renderer (PixiJS) ↔ núcleo Rust/WASM.
//
// O estado do jogo vive no Rust (ABI `maloria_game_call`, JSON in/out).
// Este módulo é a única porta de entrada do renderer para ele:
//
//   host.call(op, input)  -> fila SERIAL: uma chamada por vez, na ordem em
//                            que foram pedidas. Duas chamadas concorrentes
//                            nunca disputam o estado do núcleo.
//   host.loadSave(slot?)  -> texto do save gravado (save.ts) ou null.
//   host.storeSave(texto, slot?) -> grava o texto da op 5; true/false.
// loadSave/storeSave são SÍNCRONOS (localStorage é síncrono e é assim que
// o renderer declara o host dele).
//
// Ops: 1=new, 2=tick, 3=action, 4=ui, 5=save, 6=load.
//
// Erros são sempre `RewriteBridgeError` com mensagem clara em pt-BR e um
// `code` estável para a UI decidir o que mostrar:
//   "invalid-op"       op fora de 1..6 ou entrada não-JSON
//   "wasm-unavailable" núcleo não inicializou / ABI ausente / retorno null
//   "game-error"       o Rust respondeu {"error": "..."} (payload em .payload)
//   "timeout"          a chamada demorou demais (ver nota da fila abaixo)
//
// Timeout x fila: o timeout rejeita a promessa de QUEM CHAMOU, mas a fila
// continua esperando a chamada real terminar antes de liberar a próxima —
// liberar antes deixaria duas chamadas mexendo no estado ao mesmo tempo,
// que é exatamente o que a fila existe para impedir. Se uma chamada travar
// para sempre, as seguintes esperam: nesse caso o caminho é recarregar a
// página (a tela de erro do main.ts oferece isso).

import { initWasmCore, wasmGameCall } from "../game/wasm-core";
import {
  deleteSave,
  exportSaveText,
  importSaveText,
  listSaves,
  readSave,
  writeSave,
  type ImportSaveResult,
  type RewriteSaveMeta,
  type SaveStorage,
} from "./save";

export const GameOp = {
  New: 1,
  Tick: 2,
  Action: 3,
  Ui: 4,
  Save: 5,
  Load: 6,
} as const;
export type GameOp = (typeof GameOp)[keyof typeof GameOp];

export const GAME_OP_NAMES: Record<number, string> = {
  1: "new (novo jogo)",
  2: "tick (passar o dia)",
  3: "action (ação do jogador)",
  4: "ui (estado da interface)",
  5: "save (salvar)",
  6: "load (carregar)",
};

export type RewriteBridgeErrorCode =
  | "invalid-op"
  | "wasm-unavailable"
  | "game-error"
  | "timeout";

export class RewriteBridgeError extends Error {
  readonly code: RewriteBridgeErrorCode;
  readonly op: number | null;
  /** Payload original do Rust quando code="game-error". */
  readonly payload: unknown;

  constructor(
    code: RewriteBridgeErrorCode,
    message: string,
    options: { op?: number | null; payload?: unknown; cause?: unknown } = {},
  ) {
    super(message);
    this.name = "RewriteBridgeError";
    this.code = code;
    this.op = options.op ?? null;
    this.payload = options.payload;
    if (options.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export interface RewriteCallOptions {
  /** Prazo para quem chamou (ms). 0/negativo desliga o timeout. */
  timeoutMs?: number;
  /**
   * Se false, um payload {"error": "..."} do Rust é DEVOLVIDO em vez de
   * virar exceção (para o renderer tratar recusa de ação como dado).
   */
  throwOnError?: boolean;
}

export interface RewriteBridge {
  /**
   * Inicializa o WASM (idempotente). Resolve true se o núcleo respondeu;
   * false se indisponível — nunca lança. Depois de um false, uma nova
   * chamada tenta de novo (o integrador pode ter reinicializado o núcleo).
   */
  ready(): Promise<boolean>;
  /** Chamada serializada ao núcleo. Lança RewriteBridgeError em erro. */
  call(op: number, input?: unknown, options?: RewriteCallOptions): Promise<any>;
  /** Quantas chamadas estão na fila ou executando agora. */
  pending(): number;
}

/** Contrato que o renderer recebe (startRewrite(root, host)). */
export interface RewriteHost {
  call(op: number, input?: unknown, options?: RewriteCallOptions): Promise<any>;
  /** Texto do save do slot (padrão "auto") ou null se não houver. Síncrono. */
  loadSave(slot?: string): string | null;
  /**
   * Grava o texto de save (o que a op 5 devolveu) no slot; true se gravou.
   * Síncrono. Aceita também a ordem invertida storeSave(slot, texto).
   */
  storeSave(text: string, slot?: string): boolean;
  // Extras opcionais para menus de save/exportar (o renderer pode ignorar).
  listSaves(): RewriteSaveMeta[];
  deleteSave(slot?: string): boolean;
  exportSave(slot?: string): string | null;
  importSave(text: string, slot?: string): ImportSaveResult;
}

export interface RewriteBridgeDeps {
  init?: () => Promise<boolean>;
  gameCall?: (op: number, input: unknown) => Promise<any | null>;
  /** Timeout padrão de cada chamada (ms). Padrão: 15s. */
  timeoutMs?: number;
}

export const DEFAULT_CALL_TIMEOUT_MS = 15_000;

function opLabel(op: number): string {
  return GAME_OP_NAMES[op] ?? `op ${op}`;
}

function assertValidCall(op: number, input: unknown): void {
  if (!Number.isInteger(op) || op < 1 || op > 7) {
    throw new RewriteBridgeError(
      "invalid-op",
      `Operação inválida (${String(op)}). Use 1=new, 2=tick, 3=action, 4=ui, 5=save, 6=load, 7=validate.`,
      { op: typeof op === "number" ? op : null },
    );
  }
  if (input !== undefined) {
    let serialized: string | undefined;
    try {
      serialized = JSON.stringify(input);
    } catch (cause) {
      throw new RewriteBridgeError(
        "invalid-op",
        `Entrada da operação ${opLabel(op)} não é JSON válido (referência circular ou BigInt?).`,
        { op, cause },
      );
    }
    if (serialized === undefined) {
      throw new RewriteBridgeError(
        "invalid-op",
        `Entrada da operação ${opLabel(op)} não é JSON válido.`,
        { op },
      );
    }
  }
}

export function createRewriteBridge(deps: RewriteBridgeDeps = {}): RewriteBridge {
  const init = deps.init ?? initWasmCore;
  const gameCall = deps.gameCall ?? wasmGameCall;
  const defaultTimeoutMs = deps.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS;

  let readyPromise: Promise<boolean> | null = null;
  let tail: Promise<void> = Promise.resolve();
  let pendingCount = 0;

  function ready(): Promise<boolean> {
    if (!readyPromise) {
      readyPromise = (async () => {
        try {
          return (await init()) === true;
        } catch {
          return false;
        }
      })();
      // Falha não fica grudada: a próxima tentativa pode dar certo.
      void readyPromise.then((ok) => {
        if (!ok) readyPromise = null;
      });
    }
    return readyPromise;
  }

  async function execute(
    op: number,
    input: unknown,
    options: RewriteCallOptions,
  ): Promise<any> {
    if (!(await ready())) {
      throw new RewriteBridgeError(
        "wasm-unavailable",
        "O núcleo do jogo (Rust/WebAssembly) não inicializou neste aparelho/navegador.",
        { op },
      );
    }
    let result: any;
    try {
      result = await gameCall(op, input ?? {});
    } catch (cause) {
      throw new RewriteBridgeError(
        "wasm-unavailable",
        `O núcleo do jogo falhou na operação ${opLabel(op)}: ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
        { op, cause },
      );
    }
    if (result === null || result === undefined) {
      throw new RewriteBridgeError(
        "wasm-unavailable",
        `O núcleo do jogo não respondeu à operação ${opLabel(op)} ` +
          "(ABI maloria_game_call ausente no WASM embutido ou erro interno).",
        { op },
      );
    }
    if (
      options.throwOnError !== false
      && typeof result === "object"
      && typeof (result as { error?: unknown }).error === "string"
      && (result as { error: string }).error.length > 0
    ) {
      throw new RewriteBridgeError("game-error", (result as { error: string }).error, {
        op,
        payload: result,
      });
    }
    return result;
  }

  function call(
    op: number,
    input?: unknown,
    options: RewriteCallOptions = {},
  ): Promise<any> {
    // Validação antes da fila: chamada inválida não bloqueia as boas.
    try {
      assertValidCall(op, input);
    } catch (error) {
      return Promise.reject(error);
    }
    const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
    pendingCount++;

    let resolveCaller!: (value: any) => void;
    let rejectCaller!: (error: unknown) => void;
    const caller = new Promise<any>((resolve, reject) => {
      resolveCaller = resolve;
      rejectCaller = reject;
    });

    const run = async (): Promise<void> => {
      // O relógio do timeout começa quando a chamada SAI da fila e começa
      // a executar, não enquanto ela espera as anteriores.
      let timer: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      const underlying = execute(op, input, options);
      if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => {
          timedOut = true;
          rejectCaller(
            new RewriteBridgeError(
              "timeout",
              `A operação ${opLabel(op)} demorou mais de ${Math.round(timeoutMs)} ms. ` +
                "O jogo pode estar travado; recarregar a página é o caminho seguro.",
              { op },
            ),
          );
        }, timeoutMs);
        // Não segurar o processo (Node/testes) só por este timer.
        (timer as { unref?: () => void }).unref?.();
      }
      try {
        const result = await underlying;
        if (!timedOut) resolveCaller(result);
      } catch (error) {
        if (!timedOut) rejectCaller(error);
      } finally {
        if (timer !== null) clearTimeout(timer);
        pendingCount--;
      }
      // `run` só termina quando a chamada real termina (mesmo após
      // timeout de quem chamou): é isso que mantém a fila serial de
      // verdade e impede duas chamadas no estado ao mesmo tempo.
    };

    tail = tail.then(run, run);
    return caller;
  }

  return {
    ready,
    call,
    pending: () => pendingCount,
  };
}

/** Ponte padrão (WASM real embutido). O main.ts cria a sua por boot. */
export const rewriteBridge: RewriteBridge = createRewriteBridge();

const SLOT_LIKE = /^[a-zA-Z0-9_-]{1,32}$/;

/**
 * Monta o `host` que o renderer recebe, ligando a ponte ao save local.
 * `storage` é injetável para testes; no jogo usa o localStorage real.
 */
export function createRewriteHost(
  bridge: RewriteBridge = rewriteBridge,
  storage?: SaveStorage | null,
): RewriteHost {
  return {
    call: (op, input, options) => bridge.call(op, input, options),

    loadSave: (slot?: string) => readSave(slot, storage),

    storeSave: (text: string, slot?: string) => {
      // Ordem canônica: storeSave(texto, slot?). Se vier invertido
      // (storeSave(slot, texto)), o primeiro argumento parece nome de
      // slot e o segundo não — texto de save JSON nunca parece slot.
      if (
        typeof slot === "string"
        && SLOT_LIKE.test(text)
        && !SLOT_LIKE.test(slot)
      ) {
        return writeSave(slot, text, storage);
      }
      return writeSave(text, slot, storage);
    },

    listSaves: () => listSaves(storage),
    deleteSave: (slot?: string) => deleteSave(slot, storage),
    exportSave: (slot?: string) => exportSaveText(slot, storage),
    importSave: (text: string, slot?: string) =>
      importSaveText(text, slot, storage),
  };
}
