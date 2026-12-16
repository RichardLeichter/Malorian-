// Saves locais do Maloria (versão web standalone).
//
// Mesma interface que o App usava com as server actions do ambiente
// Muse (listWorlds/saveWorld/loadWorld/renameWorld/duplicateWorld/
// deleteWorld/listBackups/restoreBackup), mas guardada no navegador,
// em IndexedDB: mundos de até ~2 MB + miniatura + 5 backups rotativos
// por mundo não cabem com folga na cota do localStorage.
//
// Sem servidor: os mundos vivem neste navegador/aparelho. Limpar os
// dados do site apaga os mundos (o App mantém ainda uma cópia de
// emergência em localStorage, como antes).

export interface WorldMeta {
  id: number;
  name: string;
  summary: string;
  thumbnail: string | null;
  updatedAt: string;
}

interface WorldRecord extends WorldMeta {
  state: string;
}

interface BackupRecord {
  id: number;
  worldId: number;
  state: string;
  summary: string;
  createdAt: string;
}

// Nome antigo do banco mantido de propósito: é onde os mundos já
// salvos moram — trocar apagaria os saves de quem já joga.
const DB_NAME = "malorian-web";
const DB_VERSION = 1;
const BACKUP_KEEP = 5;
const MAX_STATE_CHARS = 2_000_000;
const MAX_THUMBNAIL_CHARS = 120_000;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB indisponível neste navegador"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("worlds")) {
        db.createObjectStore("worlds", { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains("backups")) {
        const store = db.createObjectStore("backups", {
          keyPath: "id",
          autoIncrement: true,
        });
        store.createIndex("worldId", "worldId", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("falha ao abrir IndexedDB"));
  });
  dbPromise.catch(() => { dbPromise = null; });
  return dbPromise;
}

function tx<T>(
  stores: string[],
  mode: IDBTransactionMode,
  run: (get: (name: string) => IDBObjectStore) => Promise<T> | T,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(stores, mode);
        let settled = false;
        const fail = (err: unknown) => {
          if (!settled) { settled = true; reject(err); }
        };
        transaction.onerror = () =>
          fail(transaction.error ?? new Error("transação IndexedDB falhou"));
        transaction.onabort = () =>
          fail(transaction.error ?? new Error("transação IndexedDB abortada"));
        Promise.resolve(run((name) => transaction.objectStore(name))).then(
          (value) => {
            transaction.oncomplete = () => {
              if (!settled) { settled = true; resolve(value); }
            };
            if (mode === "readonly" && !settled) {
              settled = true;
              resolve(value);
            }
          },
          fail,
        );
      }),
  );
}

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("pedido IndexedDB falhou"));
  });
}

async function allWorlds(): Promise<WorldRecord[]> {
  return tx(["worlds"], "readonly", (get) =>
    req(get("worlds").getAll() as IDBRequest<WorldRecord[]>),
  );
}

async function getWorld(id: number): Promise<WorldRecord | undefined> {
  return tx(["worlds"], "readonly", (get) =>
    req(get("worlds").get(id) as IDBRequest<WorldRecord | undefined>),
  );
}

async function backupsOf(worldId: number): Promise<BackupRecord[]> {
  const rows = await tx(["backups"], "readonly", (get) =>
    req(
      get("backups").index("worldId").getAll(worldId) as IDBRequest<BackupRecord[]>,
    ),
  );
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
}

function cleanSummary(summary: string, name: string): string {
  let out = summary
    .replace(/\s*·\s*seed\s+\S+\s*$/i, "")
    .replace(/\balmas\b/g, "aldeões");
  if (out.startsWith(`${name} · `)) out = out.slice(name.length + 3);
  return out;
}

function validSaveState(state: string): boolean {
  try {
    const v = JSON.parse(state) as Record<string, unknown>;
    return (
      typeof v === "object" && v !== null
      && typeof v.kingdomName === "string" && v.kingdomName.trim().length > 0
      && typeof v.pop === "number" && Number.isFinite(v.pop)
      && typeof v.totalDays === "number" && Number.isFinite(v.totalDays)
      && typeof v.worldSeed === "string" && v.worldSeed.length > 0
      && Array.isArray(v.buildings) && Array.isArray(v.fields)
      && typeof v.jobs === "object" && v.jobs !== null
    );
  } catch {
    return false;
  }
}

function saveTotalDays(state: string): number {
  try {
    const v = JSON.parse(state) as { totalDays?: unknown };
    return typeof v.totalDays === "number" ? v.totalDays : 0;
  } catch {
    return 0;
  }
}

// Backup rotativo: guarda a cópia anterior antes de sobrescrever, no
// máximo uma a cada 10 minutos de relógio ou 5 dias de jogo. Mantém
// as 5 últimas; restaurar também gera backup do estado atual antes.
async function rotateBackup(
  worldId: number,
  prevState: string,
  prevSummary: string,
  force = false,
): Promise<void> {
  const existing = await backupsOf(worldId);
  const last = existing[0];
  if (!force && last) {
    const ageMs = Date.now() - new Date(last.createdAt).getTime();
    const daysDiff = Math.abs(saveTotalDays(prevState) - saveTotalDays(last.state));
    if (ageMs < 10 * 60_000 && daysDiff < 5) return;
    if (last.state === prevState) return;
  }
  await tx(["backups"], "readwrite", async (get) => {
    const store = get("backups");
    await req(
      store.add({
        worldId,
        state: prevState,
        summary: prevSummary,
        createdAt: new Date().toISOString(),
      } satisfies Omit<BackupRecord, "id">),
    );
    const rows = await req(
      store.index("worldId").getAll(worldId) as IDBRequest<BackupRecord[]>,
    );
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    for (const extra of rows.slice(BACKUP_KEEP)) {
      await req(store.delete(extra.id));
    }
  });
}

function checkName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Nome do mundo vazio.");
  return trimmed.slice(0, 60);
}

export const api = {
  async listWorlds(_args: Record<string, never>): Promise<{ worlds: WorldMeta[] }> {
    const rows = await allWorlds();
    rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id);
    return {
      worlds: rows.map((r) => ({
        id: r.id,
        name: r.name,
        summary: cleanSummary(r.summary, r.name),
        thumbnail: r.thumbnail,
        updatedAt: r.updatedAt,
      })),
    };
  },

  async loadWorld(args: { id: number }): Promise<{
    world: {
      id: number; name: string; state: string; summary: string; updatedAt: string;
    } | null;
  }> {
    const row = await getWorld(args.id);
    if (!row) return { world: null };
    return {
      world: {
        id: row.id,
        name: row.name,
        state: row.state,
        summary: row.summary,
        updatedAt: row.updatedAt,
      },
    };
  },

  async saveWorld(args: {
    id?: number;
    name: string;
    state: string;
    summary?: string;
    thumbnail?: string | null;
  }): Promise<{ id: number; updatedAt: string }> {
    if (args.state.length < 2 || args.state.length > MAX_STATE_CHARS) {
      throw new Error("Save fora do tamanho aceito: o mundo guardado não foi alterado.");
    }
    if (
      args.thumbnail !== undefined && args.thumbnail !== null
      && args.thumbnail.length > MAX_THUMBNAIL_CHARS
    ) {
      throw new Error("Miniatura grande demais.");
    }
    if (!validSaveState(args.state)) {
      throw new Error("Save inválido recusado: o mundo guardado não foi alterado.");
    }
    const name = checkName(args.name);
    const summary = (args.summary ?? "").slice(0, 300);
    const now = new Date().toISOString();

    const insert = async (): Promise<number> =>
      tx(["worlds"], "readwrite", (get) =>
        req(
          get("worlds").add({
            name,
            state: args.state,
            summary,
            thumbnail: args.thumbnail ?? null,
            updatedAt: now,
          } satisfies Omit<WorldRecord, "id">) as IDBRequest<number>,
        ),
      );

    if (args.id === undefined) {
      return { id: await insert(), updatedAt: now };
    }
    const prev = await getWorld(args.id);
    if (!prev) {
      return { id: await insert(), updatedAt: now };
    }
    if (prev.state !== args.state) {
      await rotateBackup(args.id, prev.state, prev.summary);
    }
    const record: WorldRecord = {
      ...prev,
      name,
      state: args.state,
      summary,
      updatedAt: now,
      thumbnail: args.thumbnail !== undefined ? args.thumbnail : prev.thumbnail,
    };
    await tx(["worlds"], "readwrite", (get) => req(get("worlds").put(record)));
    return { id: args.id, updatedAt: now };
  },

  async renameWorld(args: { id: number; name: string }): Promise<{ ok: true }> {
    const name = checkName(args.name);
    const row = await getWorld(args.id);
    if (row) {
      await tx(["worlds"], "readwrite", (get) =>
        req(get("worlds").put({ ...row, name })),
      );
    }
    return { ok: true };
  },

  async duplicateWorld(args: { id: number }): Promise<{ id: number | null }> {
    const row = await getWorld(args.id);
    if (!row) return { id: null };
    const id = await tx(["worlds"], "readwrite", (get) =>
      req(
        get("worlds").add({
          name: `${row.name} (cópia)`.slice(0, 60),
          state: row.state,
          summary: row.summary,
          thumbnail: row.thumbnail,
          updatedAt: new Date().toISOString(),
        } satisfies Omit<WorldRecord, "id">) as IDBRequest<number>,
      ),
    );
    return { id };
  },

  async deleteWorld(args: { id: number }): Promise<{ ok: true }> {
    const backups = await backupsOf(args.id);
    await tx(["worlds", "backups"], "readwrite", async (get) => {
      for (const b of backups) await req(get("backups").delete(b.id));
      await req(get("worlds").delete(args.id));
    });
    return { ok: true };
  },

  async listBackups(args: { worldId: number }): Promise<{
    backups: { id: number; summary: string; createdAt: string }[];
  }> {
    const rows = await backupsOf(args.worldId);
    return {
      backups: rows.slice(0, BACKUP_KEEP).map((r) => ({
        id: r.id,
        summary: r.summary,
        createdAt: r.createdAt,
      })),
    };
  },

  async restoreBackup(args: {
    worldId: number;
    backupId: number;
  }): Promise<{ ok: boolean; updatedAt: string }> {
    const backups = await backupsOf(args.worldId);
    const backup = backups.find((b) => b.id === args.backupId);
    if (!backup || !validSaveState(backup.state)) {
      return { ok: false, updatedAt: new Date().toISOString() };
    }
    const current = await getWorld(args.worldId);
    if (!current) return { ok: false, updatedAt: new Date().toISOString() };
    await rotateBackup(args.worldId, current.state, current.summary, true);
    const now = new Date().toISOString();
    await tx(["worlds"], "readwrite", (get) =>
      req(
        get("worlds").put({
          ...current,
          state: backup.state,
          summary: backup.summary,
          updatedAt: now,
        }),
      ),
    );
    return { ok: true, updatedAt: now };
  },
};
