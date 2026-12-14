/**
 * Host bridge for the CRM engine.
 *
 * The engine (src/legacy/crmEngine.ts) asks its host for capabilities with
 * `window.claude.use(name)`. When none is present it runs in preview mode on
 * an empty dataset. This module provides them on top of Supabase:
 *
 *   db         one table per module (crm_docs / crm_put / crm_delete), live updates via Realtime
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

/** The app's collections and the table each one lives in (see migration 0005). */
const TABLES: Record<string, string> = {
  leads: "leads", contacts: "contacts", accounts: "accounts", deals: "deals", tasks: "tasks", meetings: "meetings",
  calls: "calls", products: "products", quotes: "quotes", proformas: "proformas", invoices: "invoices",
  campaigns: "campaigns", cases: "cases", notes: "notes", attachments: "attachments", workflows: "workflows",
  reports: "reports", templates: "templates", webforms: "web_forms", invalidleads: "invalid_leads", config: "app_settings",
};
const COLLECTION_OF: Record<string, string> = Object.fromEntries(Object.entries(TABLES).map(([c, t]) => [t, c]));

interface ChangedRow { id?: string; client_id?: string | null; doc?: Doc }

const PAGE = 1000;

const hostError = (code: string, message?: string): HostError => ({ code, message });
/** Postgres / PostgREST errors in the engine's terms. Not "invalid_argument": the engine reads that as view-only. */
function asHostError(e: { code?: string; message?: string } | null): HostError {
  if (!e) return hostError("unknown");
  if (e.code === "42501") return hostError("permission_denied", "Your role doesn't allow this change.");
  if (e.code === "54000" || /too large|payload/i.test(e.message ?? "")) return hostError("quota_exceeded", e.message);
  if (e.code === "23514") return hostError("failed_check", "That value isn't allowed (for example a negative quantity or price).");
  if (e.code === "23502") return hostError("failed_check", "A required field is empty.");
  if (e.code && /^22/.test(e.code)) return hostError("failed_check", `A value isn't in the right format: ${e.message}`);
  return hostError(e.code ?? "unavailable", e.message);
}

const splitPath = (path: string): [string, string] => {
  const i = path.indexOf("/");
  if (i <= 0 || i === path.length - 1) throw hostError("bad_path", `Bad document path: ${path}`);
  return [path.slice(0, i), path.slice(i + 1)];
};

// ---------------------------------------------------------------- db
// Each module has its own table. Records are read with crm_docs and saved with crm_put,
// which turn rows (plus line items, payments and history) into the engine's documents and
// back; row level security applies to both.
export function createDb(sb: SupabaseClient) {
  // this page's id: its own saves come back through Realtime marked with it, and are skipped
  const CLIENT_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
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

  async function fetchDocs(col: string, ids: string[] | null): Promise<{ id: string; doc: Doc }[]> {
    const out: { id: string; doc: Doc }[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await sb.rpc("crm_docs", { p_col: col, p_ids: ids, p_from: from, p_limit: PAGE });
      if (error) throw asHostError(error);
      out.push(...(data as { id: string; doc: Doc }[]));
      if ((data as unknown[]).length < PAGE) return out;
    }
  }

  // Changes made elsewhere arrive through Realtime (filtered by row level security). A change
  // only says which row moved; the full record (with its line items etc.) is then re-read.
  const pending: { col: string; type: string; row: ChangedRow; old: ChangedRow }[] = [];
  const refetch = new Map<string, Set<string>>();
  let refetchTimer: ReturnType<typeof setTimeout> | null = null;
  const flushRefetch = () => {
    refetchTimer = null;
    const jobs = [...refetch.entries()]; refetch.clear();
    for (const [col, idSet] of jobs) {
      const ids = [...idSet];
      fetchDocs(col, ids).then(rows => {
        const found = new Set(rows.map(r => r.id));
        for (const r of rows) (state[col] ??= {})[r.id] = r.doc;
        for (const id of ids) if (!found.has(id) && state[col]?.[id]) delete state[col][id]; // no longer visible to me
        notifyCol(col); ids.forEach(id => notifyDoc(col, id));
      }).catch(e => console.warn("refresh failed", col, e));
    }
  };
  const apply = (p: { col: string; type: string; row: ChangedRow; old: ChangedRow }) => {
    if (p.type === "DELETE") {
      const id = p.old.id;
      if (!id || !state[p.col]?.[id]) return;
      delete state[p.col][id];
      notifyCol(p.col); notifyDoc(p.col, id);
      return;
    }
    const id = p.row.id; if (!id) return;
    // This tab already applied its own write locally; echoing it back could
    // briefly undo a newer edit that is still queued.
    if (p.row.client_id === CLIENT_ID) return;
    if (p.col === "config" && p.row.doc) {
      (state.config ??= {})[id] = p.row.doc;
      notifyCol("config"); notifyDoc("config", id);
      return;
    }
    let set = refetch.get(p.col); if (!set) refetch.set(p.col, (set = new Set()));
    set.add(id);
    refetchTimer ??= setTimeout(flushRefetch, 60);
  };
  const channel = sb.channel("crm-tables");
  for (const [col, table] of Object.entries(TABLES)) {
    channel.on("postgres_changes", { event: "*", schema: "public", table }, (p: RealtimePostgresChangesPayload<ChangedRow>) => {
      const ev = { col: COLLECTION_OF[table] ?? col, type: p.eventType, row: (p.new ?? {}) as ChangedRow, old: (p.old ?? {}) as ChangedRow };
      if (ready) apply(ev); else pending.push(ev);
    });
  }
  // Load only once live updates are connected (or after 5 s), so no change falls in between.
  // If the connection drops and comes back, reload everything: changes made meanwhile were missed.
  let connected!: () => void;
  const live = new Promise<void>(r => { connected = r; });
  let everConnected = false;
  channel.subscribe(status => {
    if (status !== "SUBSCRIBED") return;
    if (everConnected && ready) void loadAll().then(notifyAll);
    everConnected = true; connected();
  });

  async function loadAll() {
    const fresh: DbState = {};
    await Promise.all(Object.keys(TABLES).map(async col => {
      try {
        fresh[col] = {};
        for (const r of await fetchDocs(col, null)) fresh[col][r.id] = r.doc;
      } catch (e) { console.warn("load failed", col, e); delete fresh[col]; }
    }));
    for (const col of Object.keys(fresh)) state[col] = fresh[col];
  }

  (async () => {
    await Promise.race([live, new Promise(r => setTimeout(r, 5000))]);
    await loadAll();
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

  // A refused save or delete: put the screen back to what the database really holds.
  const resync = (col: string, id: string) => {
    let set = refetch.get(col); if (!set) refetch.set(col, (set = new Set()));
    set.add(id);
    refetchTimer ??= setTimeout(flushRefetch, 60);
  };

  // Saves go out one at a time, in the order the engine made them: a new contact is never
  // written before the account it points to.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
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
        set(body: Doc): Promise<void> {
          if (!TABLES[col]) return Promise.reject(hostError("bad_path", `Unknown collection: ${col}`));
          return serial(async () => {
            const { error } = await sb.rpc("crm_put", { p_col: col, p_id: id, p_doc: body, p_client: CLIENT_ID });
            if (error) { resync(col, id); throw asHostError(error); }
            (state[col] ??= {})[id] = structuredClone(body);
          });
        },
        delete(): Promise<void> {
          return serial(async () => {
            const { error } = await sb.rpc("crm_delete", { p_col: col, p_id: id });
            if (error) { resync(col, id); throw asHostError(error); }
            if (state[col]) delete state[col][id];
          });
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
