import { inPractice } from "@/lib/local-store";
/**
 * Local project library and autosave (v2.5), in this browser only.
 *
 * Storage choice: IndexedDB. It stores Blobs and typed arrays in every supported browser
 * (including Safari), and a transaction spanning several stores commits completely or not at all
 * — what makes autosave recoverable. OPFS was considered: fast for large files, but its
 * synchronous handles only exist in workers and writable streams aren't available everywhere;
 * nothing here needs streaming writes.
 *
 * Stores: `projects` (saved project files with a small summary), `assets` (autosave geometry,
 * one entry per mesh asset, written once), `autosave` (the latest workspace description that
 * refers to those assets). Autosave therefore rewrites only the small description on each change,
 * never unchanged geometry.
 */

export type StoreName = "projects" | "assets" | "autosave";
export type BatchOp = { store: StoreName; key: string; value?: unknown; del?: boolean };

/** What the library needs from storage (IndexedDB in the browser; memory in tests). */
export interface Backend {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  keys(store: StoreName): Promise<string[]>;
  values<T>(store: StoreName): Promise<T[]>;
  /** All or nothing. */
  batch(ops: BatchOp[]): Promise<void>;
}

export class StorageUnavailable extends Error {}
export class QuotaExceeded extends Error {}

export function memoryBackend(): Backend & { data: Record<StoreName, Map<string, unknown>> } {
  const data: Record<StoreName, Map<string, unknown>> = { projects: new Map(), assets: new Map(), autosave: new Map() };
  return {
    data,
    get: async <T,>(s: StoreName, k: string) => data[s].get(k) as T | undefined,
    keys: async (s) => [...data[s].keys()],
    values: async <T,>(s: StoreName) => [...data[s].values()] as T[],
    batch: async (ops) => {
      // Apply to copies first so a failure leaves nothing half-written.
      const next = Object.fromEntries((Object.keys(data) as StoreName[]).map((s) => [s, new Map(data[s])])) as typeof data;
      for (const o of ops) {
        if (o.del) next[o.store].delete(o.key);
        else next[o.store].set(o.key, o.value);
      }
      for (const s of Object.keys(data) as StoreName[]) data[s] = next[s];
    },
  };
}

export function idbBackend(name = "spoolroom-projects"): Backend {
  let dbp: Promise<IDBDatabase> | null = null;
  const db = () => {
    if (typeof indexedDB === "undefined") return Promise.reject(new StorageUnavailable("This browser can't store projects."));
    dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => { for (const s of ["projects", "assets", "autosave"]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { dbp = null; reject(new StorageUnavailable(r.error?.message ?? "Storage isn't available (private window or blocked site data).")); };
      r.onblocked = () => reject(new StorageUnavailable("Storage is busy in another tab."));
    });
    return dbp;
  };
  const req = <T,>(store: StoreName, f: (s: IDBObjectStore) => IDBRequest<T>) => db().then((d) => new Promise<T>((resolve, reject) => {
    const t = d.transaction(store, "readonly");
    const r = f(t.objectStore(store));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
  return {
    get: <T,>(s: StoreName, k: string) => req<T>(s, (o) => o.get(k) as IDBRequest<T>),
    keys: (s) => req(s, (o) => o.getAllKeys()).then((ks) => ks.map(String)),
    values: <T,>(s: StoreName) => req<T[]>(s, (o) => o.getAll() as IDBRequest<T[]>),
    // A lesson's practice workspace (Spoolroom Learn) never writes to the person's library.
    batch: (ops) => inPractice() ? Promise.reject(new StorageUnavailable("Lessons don't save to your project library.")) : db().then((d) => new Promise<void>((resolve, reject) => {
      const stores = [...new Set(ops.map((o) => o.store))];
      if (!stores.length) return resolve();
      const t = d.transaction(stores, "readwrite");
      for (const o of ops) {
        const s = t.objectStore(o.store);
        if (o.del) s.delete(o.key);
        else s.put(o.value, o.key);
      }
      t.oncomplete = () => resolve();
      t.onabort = t.onerror = () => {
        const e = t.error;
        reject(e?.name === "QuotaExceededError" ? new QuotaExceeded("Not enough space left in this browser's storage.") : e ?? new Error("Saving failed."));
      };
    })),
  };
}

// ---- library --------------------------------------------------------------------------------

export interface ProjectSummary {
  id: string;
  name: string;
  modified: string;
  plates: number;
  objects: number;
  bytes: number;
}
interface StoredProject extends ProjectSummary { data: Blob | Uint8Array }

export class ProjectLibrary {
  constructor(private readonly b: Backend) {}
  async list(): Promise<ProjectSummary[]> {
    const all = await this.b.values<StoredProject>("projects");
    return all.map(({ data: _d, ...m }) => { void _d; return m; }).sort((a, b) => b.modified.localeCompare(a.modified));
  }
  async save(summary: ProjectSummary, data: Uint8Array): Promise<void> {
    await this.b.batch([{ store: "projects", key: summary.id, value: { ...summary, bytes: data.byteLength, data: typeof Blob === "undefined" ? data : new Blob([data as Uint8Array<ArrayBuffer>]) } }]);
  }
  async load(id: string): Promise<Uint8Array | null> {
    const p = await this.b.get<StoredProject>("projects", id);
    if (!p) return null;
    return p.data instanceof Uint8Array ? p.data : new Uint8Array(await p.data.arrayBuffer());
  }
  async rename(id: string, name: string): Promise<void> {
    const p = await this.b.get<StoredProject>("projects", id);
    if (p) await this.b.batch([{ store: "projects", key: id, value: { ...p, name: name.slice(0, 120) } }]);
  }
  async remove(id: string): Promise<void> {
    await this.b.batch([{ store: "projects", key: id, del: true }]);
  }
}

// ---- autosave and recovery ---------------------------------------------------------------------

export interface AutosaveRecord {
  at: string;
  /** The project description (schema of format.ts), with geometry by asset key. */
  project: unknown;
  assets: string[];
}

export class Autosave {
  private known: Set<string> | null = null;
  constructor(private readonly b: Backend) {}

  /** Saves the description and any geometry not stored yet, in one transaction; then drops unused geometry. */
  async write(project: unknown, geometry: Map<string, Float32Array | Uint8Array>): Promise<{ wroteAssets: number }> {
    this.known ??= new Set(await this.b.keys("assets"));
    const missing = [...geometry.keys()].filter((k) => !this.known!.has(k));
    const record: AutosaveRecord = { at: new Date().toISOString(), project, assets: [...geometry.keys()] };
    await this.b.batch([...missing.map((k) => ({ store: "assets" as const, key: k, value: geometry.get(k)!.slice() })), { store: "autosave", key: "current", value: record }]);
    for (const k of missing) this.known.add(k);
    const unused = [...this.known].filter((k) => !geometry.has(k));
    if (unused.length) {
      await this.b.batch(unused.map((k) => ({ store: "assets" as const, key: k, del: true })));
      for (const k of unused) this.known.delete(k);
    }
    return { wroteAssets: missing.length };
  }

  /** The last autosave, if complete (every asset it refers to is present). */
  async read(): Promise<{ at: string; project: unknown; geometry: Map<string, Float32Array | Uint8Array> } | null> {
    const r = await this.b.get<AutosaveRecord>("autosave", "current");
    if (!r || !Array.isArray(r.assets)) return null;
    const geometry = new Map<string, Float32Array | Uint8Array>();
    for (const k of r.assets) {
      // Geometry is Float32Array; v2.6 painting is Uint8Array (one byte per triangle).
      const g = await this.b.get<Float32Array | Uint8Array>("assets", k);
      if (!(g instanceof Float32Array) && !(g instanceof Uint8Array)) return null;
      geometry.set(k, g);
    }
    return { at: r.at, project: r.project, geometry };
  }

  async discard(): Promise<void> {
    const keys = await this.b.keys("assets");
    await this.b.batch([{ store: "autosave", key: "current", del: true }, ...keys.map((k) => ({ store: "assets" as const, key: k, del: true }))]);
    this.known = new Set();
  }
}

/** Bytes used and available for this site, when the browser says. */
export async function storageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    return e && typeof e.usage === "number" && typeof e.quota === "number" ? { usage: e.usage, quota: e.quota } : null;
  } catch {
    return null;
  }
}
