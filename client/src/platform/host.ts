/**
 * Host bridge for the CRM engine.
 *
 * The engine (src/legacy/crmEngine.ts) asks its host for capabilities with
 * `window.claude.use(name)`. When none is present it runs in preview mode on
 * an empty dataset. This module provides them on top of Supabase:
 *
 *   db         collections + docs in public.records, live updates via Realtime
 *   assets     file attachments in the private "attachments" Storage bucket
 *   downloads  saves generated files (CSV, XLSX, PDF, backups) to disk
 *   user       permission checks
 *
 * Row level security decides what each person sees and may change (see
 * supabase/migrations). "mcp" (Gmail sending through Claude connectors) is not
 * offered; the engine then shows its own "Use Open in mail app" message.
 */
import type { RealtimePostgresChangesPayload, SupabaseClient } from "@supabase/supabase-js";

type Doc = Record<string, unknown>;
type DbState = Record<string, Record<string, Doc>>; // collection -> id -> doc

interface DocSnapshot {
  id: string;
  exists: boolean;
  data(): Doc | undefined;
}
interface QuerySnapshot {
  docs: DocSnapshot[];
  metadata: { fromCache: boolean };
}
interface HostError {
  code: string;
  message?: string;
}
type ErrorCb = (err: HostError) => void;

interface RecordRow {
  col: string;
  id: string;
  doc: Doc;
  client_id: string | null;
}

const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
const PAGE = 1000;

const hostError = (code: string, message?: string): HostError => ({ code, message });
/** Postgres / PostgREST errors in the engine's terms. Not "invalid_argument": the engine reads that as view-only. */
function asHostError(e: { code?: string; message?: string } | null): HostError {
  if (!e) return hostError("unknown");
  if (e.code === "42501") return hostError("permission_denied", "Your role doesn't allow this change.");
  if (e.code === "54000" || /too large|payload/i.test(e.message ?? "")) return hostError("quota_exceeded", e.message);
  return hostError(e.code ?? "unavailable", e.message);
}

const splitPath = (path: string): [string, string] => {
  const i = path.indexOf("/");
  if (i <= 0 || i === path.length - 1) throw hostError("bad_path", `Bad document path: ${path}`);
  return [path.slice(0, i), path.slice(i + 1)];
};

// ---------------------------------------------------------------- db
function createDb(sb: SupabaseClient) {
  const state: DbState = {};
  let ready = false;
  const colListeners = new Map<string, Set<(s: QuerySnapshot) => void>>();
  const docListeners = new Map<string, Set<(s: DocSnapshot) => void>>();

  const docSnap = (col: string, id: string): DocSnapshot => {
    const d = state[col]?.[id];
    return { id, exists: d !== undefined, data: () => (d === undefined ? undefined : structuredClone(d)) };
  };
  const colSnap = (col: string): QuerySnapshot => ({
    docs: Object.keys(state[col] ?? {}).map(id => docSnap(col, id)),
    metadata: { fromCache: false },
  });
  const notifyCol = (col: string) => colListeners.get(col)?.forEach(cb => cb(colSnap(col)));
  const notifyDoc = (col: string, id: string) => docListeners.get(`${col}/${id}`)?.forEach(cb => cb(docSnap(col, id)));
  const notifyAll = () => {
    colListeners.forEach((_, col) => notifyCol(col));
    docListeners.forEach((_, path) => { const [c, i] = splitPath(path); notifyDoc(c, i); });
  };

  // Changes made elsewhere arrive through Realtime (filtered by the same row
  // level security as reads). Subscribe first, then load, so nothing is missed.
  const pending: RealtimePostgresChangesPayload<RecordRow>[] = [];
  const apply = (p: RealtimePostgresChangesPayload<RecordRow>) => {
    if (p.eventType === "DELETE") {
      const o = p.old as Partial<RecordRow>;
      if (!o.col || !o.id || !state[o.col]?.[o.id]) return;
      delete state[o.col][o.id];
      notifyCol(o.col); notifyDoc(o.col, o.id);
      return;
    }
    const n = p.new as RecordRow;
    (state[n.col] ??= {})[n.id] = n.doc;
    // This tab already applied its own write locally; echoing it back could
    // briefly undo a newer edit that is still queued.
    if (n.client_id === CLIENT_ID) return;
    notifyCol(n.col); notifyDoc(n.col, n.id);
  };
  sb.channel("crm-records")
    .on<RecordRow>("postgres_changes", { event: "*", schema: "public", table: "records" }, p => {
      if (ready) apply(p); else pending.push(p);
    })
    .subscribe();

  (async () => {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb.from("records").select("col,id,doc").order("col").order("id").range(from, from + PAGE - 1);
      if (error) { console.warn("load failed", error); break; }
      for (const r of data as RecordRow[]) (state[r.col] ??= {})[r.id] = r.doc;
      if (data.length < PAGE) break;
    }
    ready = true;
    pending.splice(0).forEach(apply);
    notifyAll();
  })();

  const subscribe = <T>(map: Map<string, Set<(s: T) => void>>, key: string, cb: (s: T) => void, first: () => T) => {
    let set = map.get(key);
    if (!set) map.set(key, (set = new Set()));
    set.add(cb);
    if (ready) queueMicrotask(() => set!.has(cb) && cb(first()));
    return () => { set!.delete(cb); };
  };

  return {
    collection(col: string) {
      return {
        onSnapshot(cb: (s: QuerySnapshot) => void, _onError?: ErrorCb) {
          return subscribe(colListeners, col, cb, () => colSnap(col));
        },
      };
    },
    doc(path: string) {
      const [col, id] = splitPath(path);
      return {
        onSnapshot(cb: (s: DocSnapshot) => void, _onError?: ErrorCb) {
          return subscribe(docListeners, path, cb, () => docSnap(col, id));
        },
        async get(): Promise<DocSnapshot> {
          return docSnap(col, id);
        },
        async set(body: Doc): Promise<void> {
          const { error } = await sb.from("records").upsert({ col, id, doc: body, client_id: CLIENT_ID });
          if (error) throw asHostError(error);
          (state[col] ??= {})[id] = structuredClone(body);
        },
        async delete(): Promise<void> {
          const { error } = await sb.from("records").delete().eq("col", col).eq("id", id);
          if (error) throw asHostError(error);
          if (state[col]) delete state[col][id];
        },
      };
    },
  };
}

// ---------------------------------------------------------------- assets
const BUCKET = "attachments";
function createAssets(sb: SupabaseClient) {
  return {
    async upload(file: File, opts: { type?: string } = {}): Promise<{ id: string; sizeBytes: number }> {
      const id = crypto.randomUUID().replace(/-/g, "");
      const { error } = await sb.storage.from(BUCKET).upload(id, file, {
        contentType: opts.type || file.type || "application/octet-stream",
        upsert: false,
      });
      if (error) throw hostError(/size/i.test(error.message) ? "quota_exceeded" : "upload_failed", error.message);
      return { id, sizeBytes: file.size };
    },
    async delete(id: string): Promise<void> {
      const { error } = await sb.storage.from(BUCKET).remove([id]);
      if (error) throw hostError("delete_failed", error.message);
    },
  };
}
/** Short-lived link to a private file (the engine's HEX_SIGN hook). */
export function signAsset(sb: SupabaseClient) {
  return async (id: string): Promise<string> => {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(id, 60 * 10);
    if (error || !data) throw new Error(error?.message ?? "Couldn't open the file");
    return data.signedUrl;
  };
}

// ---------------------------------------------------------------- downloads
const downloads = {
  async save({ filename, data }: { filename: string; data: Blob | string }): Promise<void> {
    const blob = data instanceof Blob ? data : new Blob([data], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  },
};

// ---------------------------------------------------------------- user
const user = {
  // what each role may do is enforced by the database; the CRM screens hide what isn't allowed
  async can(_permission: string): Promise<boolean> {
    return true;
  },
};

declare global {
  interface Window {
    claude?: { use(name: string): Promise<unknown> };
  }
}

/** Gives the engine its capabilities, backed by this signed-in Supabase client. */
export function installHost(sb: SupabaseClient): void {
  let db: ReturnType<typeof createDb> | null = null;
  const assets = createAssets(sb);
  window.claude = {
    async use(name: string) {
      switch (name) {
        case "db": return (db ??= createDb(sb));
        case "assets": return assets;
        case "downloads": return downloads;
        case "user": return user;
        default: throw hostError("not_granted", `${name} is not available`);
      }
    },
  };
}
