// Ponte mínima com o núcleo Rust/WebAssembly da reescrita.
// Só duas operações: inicializar e chamar o jogo (JSON entra, JSON sai).
// Nada aqui lança: falha vira false/null e o boot mostra tela de erro.
import { WASM_BASE64, WASM_BYTE_LENGTH } from "./wasm-bytes";

interface Exports {
  memory: WebAssembly.Memory;
  maloria_version(): number;
  maloria_alloc(size: number, align: number): number;
  maloria_dealloc(ptr: number, size: number, align: number): void;
  maloria_game_call?(op: number, input: number, inputLen: number, out: number, outCap: number): number;
}

let exports_: Exports | null = null;
let initPromise: Promise<boolean> | null = null;
let inPtr = 0, inCap = 0, outPtr = 0, outCap = 0;

function ensure(which: "in" | "out", need: number): number {
  const cap = which === "in" ? inCap : outCap;
  if (cap >= need) return which === "in" ? inPtr : outPtr;
  const next = Math.max(need, cap * 2, 65536);
  const ptr = exports_!.maloria_alloc(next, 1);
  if (!ptr) return 0;
  const oldPtr = which === "in" ? inPtr : outPtr;
  if (oldPtr) exports_!.maloria_dealloc(oldPtr, cap, 1);
  if (which === "in") { inPtr = ptr; inCap = next; } else { outPtr = ptr; outCap = next; }
  return ptr;
}

export function initWasmCore(): Promise<boolean> {
  if (exports_) return Promise.resolve(true);
  initPromise ??= (async () => {
    try {
      const bin = atob(WASM_BASE64.replace(/\s+/g, ""));
      if (bin.length !== WASM_BYTE_LENGTH) return false;
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports as unknown as Exports;
      if (!ex.memory || typeof ex.maloria_game_call !== "function") return false;
      exports_ = ex;
      return true;
    } catch {
      return false;
    }
  })();
  return initPromise;
}

// op: 1=new 2=tick 3=action 4=ui 5=save 6=load 7=validate. Null = indisponível.
export async function wasmGameCall(op: number, input: unknown): Promise<any | null> {
  if (!exports_ && !(await initWasmCore())) return null;
  try {
    const inBytes = new TextEncoder().encode(JSON.stringify(input ?? {}));
    const ip = ensure("in", Math.max(inBytes.length, 1));
    if (!ip) return null;
    new Uint8Array(exports_!.memory.buffer, ip, inBytes.length).set(inBytes);
    let cap = Math.max(inBytes.length * 2, 65536);
    for (let attempt = 0; attempt < 4; attempt++) {
      const op_ = ensure("out", cap);
      if (!op_) return null;
      const rc = exports_!.maloria_game_call!(op, ip, inBytes.length, op_, cap);
      if (rc >= 0) {
        const bytes = new Uint8Array(exports_!.memory.buffer, op_, rc).slice();
        return JSON.parse(new TextDecoder().decode(bytes));
      }
      if (rc === -1) return null;
      cap = -rc;
    }
    return null;
  } catch {
    exports_ = null;
    initPromise = null;
    return null;
  }
}
