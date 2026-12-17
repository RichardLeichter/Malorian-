// Save da reescrita Rust+PixiJS em localStorage.
//
// Chave nova, separada de qualquer save do jogo atual (nada aqui lê ou
// escreve chaves antigas): o slot padrão ("auto") usa exatamente
// `maloria-rewrite-save`; slots nomeados usam `maloria-rewrite-save:<slot>`.
//
// O conteúdo do save é OPACO para esta camada: é o texto que o núcleo Rust
// devolve na op 5 (save) e que ele mesmo valida na op 6 (load). Aqui só
// embrulhamos num envelope versionado com metadados (slot, data) para
// export/import em texto e para listar slots sem interpretar o jogo.
//
// Nada aqui lança por problema de armazenamento: cota estourada, modo
// privado ou localStorage indisponível viram `false`/`null`, e quem chama
// decide como avisar o jogador.

export const REWRITE_SAVE_KEY = "maloria-rewrite-save";
export const REWRITE_SAVE_KIND = "maloria-rewrite-save";
export const REWRITE_SAVE_VERSION = 1;
export const DEFAULT_SAVE_SLOT = "auto";

/** Slots sugeridos para a UI (qualquer nome válido é aceito). */
export const SUGGESTED_SAVE_SLOTS = ["auto", "1", "2", "3"] as const;

// Teto prático: a cota típica do localStorage é ~5 MB por origem e o jogo
// atual também guarda coisas nela. Recusar antes de tentar evita gravar
// metade e deixar um save truncado no lugar do anterior.
export const MAX_SAVE_TEXT_BYTES = 4_000_000;

const SLOT_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;

/** Subconjunto de Storage usado aqui (facilita mock em teste). */
export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export interface RewriteSaveEnvelope {
  kind: typeof REWRITE_SAVE_KIND;
  version: number;
  slot: string;
  savedAt: string; // ISO 8601
  /** Texto opaco do save (o que a op 5 devolveu / a op 6 espera). */
  data: string;
}

export interface RewriteSaveMeta {
  slot: string;
  key: string;
  savedAt: string | null;
  bytes: number;
}

export function isValidSaveSlot(slot: unknown): slot is string {
  return typeof slot === "string" && SLOT_PATTERN.test(slot);
}

/** Normaliza o slot: vazio/ausente vira o padrão; inválido vira null. */
export function normalizeSaveSlot(slot?: string | null): string | null {
  if (slot === undefined || slot === null || slot === "") return DEFAULT_SAVE_SLOT;
  return isValidSaveSlot(slot) ? slot : null;
}

/** Chave do localStorage para um slot (null se o slot for inválido). */
export function saveKeyForSlot(slot?: string | null): string | null {
  const normalized = normalizeSaveSlot(slot);
  if (normalized === null) return null;
  return normalized === DEFAULT_SAVE_SLOT
    ? REWRITE_SAVE_KEY
    : `${REWRITE_SAVE_KEY}:${normalized}`;
}

function defaultStorage(): SaveStorage | null {
  try {
    const storage = (globalThis as { localStorage?: SaveStorage }).localStorage;
    return storage ?? null;
  } catch {
    // Acessar localStorage pode lançar (cookies bloqueados, iframe etc.).
    return null;
  }
}

function resolveStorage(storage?: SaveStorage | null): SaveStorage | null {
  return storage === undefined ? defaultStorage() : storage;
}

function byteLength(text: string): number {
  // Sem TextEncoder em todo ambiente de teste antigo: aproximação segura
  // para o teto (UTF-8 tem no máximo 3 bytes por unidade UTF-16 fora de
  // pares substitutos; o teto é conservador de propósito).
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 3;
  }
}

/** Aceita texto ou qualquer valor JSON-serializável; devolve texto ou null. */
export function saveDataToText(data: unknown): string | null {
  if (typeof data === "string") return data.length > 0 ? data : null;
  if (data === null || data === undefined) return null;
  try {
    const text = JSON.stringify(data);
    return typeof text === "string" && text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

function parseEnvelope(raw: string): RewriteSaveEnvelope | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const env = value as Partial<RewriteSaveEnvelope>;
    if (env.kind !== REWRITE_SAVE_KIND) return null;
    if (typeof env.data !== "string" || env.data.length === 0) return null;
    if (typeof env.version !== "number" || env.version > REWRITE_SAVE_VERSION) return null;
    return {
      kind: REWRITE_SAVE_KIND,
      version: env.version,
      slot: isValidSaveSlot(env.slot) ? env.slot : DEFAULT_SAVE_SLOT,
      savedAt: typeof env.savedAt === "string" ? env.savedAt : "",
      data: env.data,
    };
  } catch {
    return null;
  }
}

/**
 * Grava o save no slot. Devolve false (sem lançar) se o slot for inválido,
 * o dado estiver vazio/grande demais ou o armazenamento recusar (cota).
 * Em caso de recusa, o save anterior do slot permanece intacto.
 */
export function writeSave(
  data: unknown,
  slot?: string | null,
  storage?: SaveStorage | null,
): boolean {
  const key = saveKeyForSlot(slot);
  const text = saveDataToText(data);
  if (key === null || text === null) return false;
  if (byteLength(text) > MAX_SAVE_TEXT_BYTES) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  const envelope: RewriteSaveEnvelope = {
    kind: REWRITE_SAVE_KIND,
    version: REWRITE_SAVE_VERSION,
    slot: normalizeSaveSlot(slot) ?? DEFAULT_SAVE_SLOT,
    savedAt: new Date().toISOString(),
    data: text,
  };
  try {
    store.setItem(key, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

/**
 * Lê o texto do save do slot (sem o envelope), ou null se não houver.
 * Tolerante: se o que estiver gravado não for um envelope nosso (texto cru
 * gravado por uma versão anterior da reescrita), devolve o texto cru — quem
 * valida de verdade é o Rust na op 6 (load).
 */
export function readSave(
  slot?: string | null,
  storage?: SaveStorage | null,
): string | null {
  const key = saveKeyForSlot(slot);
  if (key === null) return null;
  const store = resolveStorage(storage);
  if (!store) return null;
  let raw: string | null;
  try {
    raw = store.getItem(key);
  } catch {
    return null;
  }
  if (raw === null || raw === "") return null;
  return parseEnvelope(raw)?.data ?? raw;
}

export function hasSave(slot?: string | null, storage?: SaveStorage | null): boolean {
  return readSave(slot, storage) !== null;
}

export function deleteSave(slot?: string | null, storage?: SaveStorage | null): boolean {
  const key = saveKeyForSlot(slot);
  if (key === null) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/** Metadados de todos os slots gravados (varre as chaves da reescrita). */
export function listSaves(storage?: SaveStorage | null): RewriteSaveMeta[] {
  const store = resolveStorage(storage);
  if (!store) return [];
  const metas: RewriteSaveMeta[] = [];
  const seen = new Set<string>();

  const consider = (key: string) => {
    if (seen.has(key)) return;
    seen.add(key);
    let slot: string | null = null;
    if (key === REWRITE_SAVE_KEY) slot = DEFAULT_SAVE_SLOT;
    else if (key.startsWith(`${REWRITE_SAVE_KEY}:`)) {
      const candidate = key.slice(REWRITE_SAVE_KEY.length + 1);
      if (isValidSaveSlot(candidate)) slot = candidate;
    }
    if (slot === null) return;
    let raw: string | null = null;
    try {
      raw = store.getItem(key);
    } catch {
      raw = null;
    }
    if (raw === null || raw === "") return;
    const envelope = parseEnvelope(raw);
    metas.push({
      slot,
      key,
      savedAt: envelope?.savedAt ? envelope.savedAt : null,
      bytes: byteLength(envelope?.data ?? raw),
    });
  };

  // Slots sugeridos primeiro (funciona mesmo sem length/key no mock).
  for (const slot of SUGGESTED_SAVE_SLOTS) {
    const key = saveKeyForSlot(slot);
    if (key) consider(key);
  }
  try {
    if (typeof store.length === "number" && typeof store.key === "function") {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i);
        if (key) consider(key);
      }
    }
  } catch {
    // Varredura é bônus; os slots sugeridos já foram considerados.
  }
  return metas.sort((a, b) => a.slot.localeCompare(b.slot));
}

/**
 * Exporta o slot como texto para copiar/compartilhar (envelope JSON).
 * Null se o slot estiver vazio.
 */
export function exportSaveText(
  slot?: string | null,
  storage?: SaveStorage | null,
): string | null {
  const data = readSave(slot, storage);
  if (data === null) return null;
  const normalized = normalizeSaveSlot(slot) ?? DEFAULT_SAVE_SLOT;
  const envelope: RewriteSaveEnvelope = {
    kind: REWRITE_SAVE_KIND,
    version: REWRITE_SAVE_VERSION,
    slot: normalized,
    savedAt: new Date().toISOString(),
    data,
  };
  return JSON.stringify(envelope, null, 2);
}

export interface ImportSaveResult {
  ok: boolean;
  slot: string | null;
  /** Motivo amigável quando ok=false. */
  error: string | null;
}

/**
 * Importa texto exportado (envelope nosso) ou texto cru de save em JSON.
 * Grava no slot pedido (ou no slot do envelope, se nenhum for pedido).
 * Não interpreta o conteúdo do jogo: a validação final é do Rust (op 6).
 */
export function importSaveText(
  text: string,
  slot?: string | null,
  storage?: SaveStorage | null,
): ImportSaveResult {
  if (typeof text !== "string" || text.trim() === "") {
    return { ok: false, slot: null, error: "Texto de save vazio." };
  }
  if (byteLength(text) > MAX_SAVE_TEXT_BYTES) {
    return { ok: false, slot: null, error: "Texto de save grande demais." };
  }
  const trimmed = text.trim();
  const envelope = parseEnvelope(trimmed);
  let data: string;
  let targetSlot = normalizeSaveSlot(slot);
  if (slot !== undefined && slot !== null && slot !== "" && targetSlot === null) {
    return { ok: false, slot: null, error: `Slot inválido: ${String(slot)}` };
  }
  if (envelope) {
    data = envelope.data;
    if (slot === undefined || slot === null || slot === "") targetSlot = envelope.slot;
  } else if (/^[A-Za-z0-9+/=_-]+$/.test(trimmed) && trimmed.length >= 16) {
    // Texto cru da op 5: o save do Rust é base64. Aceita colar direto.
    data = trimmed;
  } else {
    // Outro texto cru: só aceita se for JSON válido; colar qualquer texto
    // por engano não pode apagar um save bom.
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed !== "object" || parsed === null) {
        return { ok: false, slot: null, error: "O texto não parece um save do Maloria." };
      }
    } catch {
      return { ok: false, slot: null, error: "O texto não parece um save do Maloria." };
    }
    data = trimmed;
  }
  const finalSlot = targetSlot ?? DEFAULT_SAVE_SLOT;
  if (!writeSave(data, finalSlot, storage)) {
    return {
      ok: false,
      slot: null,
      error: "Não consegui gravar o save (armazenamento cheio ou indisponível).",
    };
  }
  return { ok: true, slot: finalSlot, error: null };
}
