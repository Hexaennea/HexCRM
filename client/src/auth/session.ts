/**
 * Sign-in state (Supabase Auth) and the engine's account hooks.
 *
 * The original CRM already supported a signed-in "deployed" mode through a
 * few globals: HEX_USER (who is signed in), HEX_SIGNOUT, HEX_INVITE (admin
 * adds a teammate), HEX_SETROLE, HEX_SETPROFILE (languages and state) and HEX_SIGN (links to private files). This
 * module provides them, plus HEX_CHANGEPW, HEX_RESETPW and HEX_DELUSER.
 * Admin actions go to the server (/api, which holds the secret key); the team
 * list and roles live in public.members and reach the CRM's settings through
 * a database trigger. Dialogs use the engine's own modal.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as engine from "@/legacy/crmEngine";
import initialData from "@shared/initial-data.json";
import defaultTemplates from "@shared/default-templates.json";
import { signAsset } from "@/platform/host";
import { SessionExpiredModal } from "./SessionExpiredModal";

// the engine is untyped JavaScript; these are its real signatures
const openModal = engine.openModal as (html: string, cls?: string, onClose?: () => void) => void;
const closeModal = engine.closeModal as () => void;
const toast = engine.toast as (msg: string, err?: boolean) => void;

export type Role = "Admin" | "Manager" | "Sales Rep" | "Marketing";
export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  mustChange: boolean;
}
export interface AuthState {
  setup: boolean;          // nobody yet: first-run admin setup
  user: AuthUser | null;   // signed in and on the team
  recovery: boolean;       // arrived from a "reset your password" email
  expired?: boolean;       // 7-day session token expired
  notice?: string;         // why someone was signed out
}

/** What the Send Email dialog hands the server. */
export interface EmailToSend {
  recipientEmail: string[]; cc?: string[]; subject: string; message: string;
  attachments?: { filename: string; content: string; contentType?: string }[];
  relatedModule?: string; relatedRecordId?: string;
}

const SESSION_TOKEN_KEY = "hexigo.session.token";
const SESSION_EXPIRED_KEY = "hexigo.session.expired";
const SESSION_MAX_AGE_MS = 604800000;

export interface SessionTokenRecord {
  token: string;
  userId: string;
  issuedAt: number;
  expiresAt: number;
}

function newTokenId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function readSessionToken(): SessionTokenRecord | null {
  try {
    const raw = localStorage.getItem(SESSION_TOKEN_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<SessionTokenRecord>;
    if (!p || typeof p.token !== "string" || typeof p.userId !== "string") return null;
    if (typeof p.issuedAt !== "number" || typeof p.expiresAt !== "number") return null;
    return p as SessionTokenRecord;
  } catch {
    return null;
  }
}

export function issueSessionToken(userId: string): SessionTokenRecord {
  const issuedAt = Date.now();
  const rec: SessionTokenRecord = { token: newTokenId(), userId, issuedAt, expiresAt: issuedAt + SESSION_MAX_AGE_MS };
  try {
    localStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify(rec));
    sessionStorage.removeItem(SESSION_EXPIRED_KEY);
  } catch { /* ignore */ }
  return rec;
}

export function clearSessionToken(markExpired = false): void {
  try {
    localStorage.removeItem(SESSION_TOKEN_KEY);
    if (markExpired) sessionStorage.setItem(SESSION_EXPIRED_KEY, "1");
    else sessionStorage.removeItem(SESSION_EXPIRED_KEY);
  } catch { /* ignore */ }
}

export function clearExpiredFlag(): void {
  try { sessionStorage.removeItem(SESSION_EXPIRED_KEY); } catch { /* ignore */ }
}

export function hasExpiredFlag(): boolean {
  try { return sessionStorage.getItem(SESSION_EXPIRED_KEY) === "1"; } catch { return false; }
}

function ensureValidSessionToken(userId: string): boolean {
  const tok = readSessionToken();
  if (!tok || tok.userId !== userId) {
    issueSessionToken(userId);
    return true;
  }
  return Date.now() < tok.expiresAt;
}

/** A teammate's spoken languages and the states they cover (stored on public.members). */
export interface MemberProfile { languages?: string[]; states?: string[] }

declare global {
  interface Window {
    HEX_USER?: { name: string; role: string; email: string };
    HEX_SIGNOUT?: () => void;
    HEX_INVITE?: (email: string, name: string, role: string, profile?: MemberProfile) => Promise<void>;
    HEX_SETPROFILE?: (name: string, profile: MemberProfile) => Promise<void>;
    HEX_SETROLE?: (name: string, role: string) => Promise<void>;
    HEX_DELUSER?: (name: string) => Promise<void>;
    HEX_CHANGEPW?: () => void;
    HEX_RESETPW?: (name: string) => void;
    HEX_SIGN?: (assetId: string) => Promise<string>;
    /** Email over the server's SMTP account (server/src/email.ts) */
    HEX_EMAIL?: {
      enabled: () => Promise<boolean>;
      send: (mail: EmailToSend) => Promise<{ messageId: string; accepted: string[]; rejected: string[] }>;
    };
    HEX_ASSIGN_LEADS?: (moves: { id: string; owner: string }[]) => Promise<number>;
  }
}

export class AuthError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

// ------------------------------------------------------------ server API

let sbRef: SupabaseClient | null = null;
let onExpiredHandler: (() => void) | null = null;

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  if (path !== "setup") {
    const tok = readSessionToken();
    if (tok && Date.now() >= tok.expiresAt) {
      onExpiredHandler?.();
      throw new AuthError("session_expired", "The session has expired. Please login again to continue.");
    }
  }
  const token = sbRef ? (await sbRef.auth.getSession()).data.session?.access_token : undefined;
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new AuthError("offline", "Can't reach the server. Check your connection and try again.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new AuthError(data.code ?? `http_${res.status}`, data.message ?? "Something went wrong. Please try again.");
  return data as T;
}

/** Supabase Auth error → a sentence for people. */
/**
 * Changes the signed-in person's password. Supabase ends every session of a user whose
 * password the server changes, including this one, so sign straight back in with the new one.
 */
export async function changeOwnPassword(current: string, next: string) {
  const sess = sbRef ? (await sbRef.auth.getSession()).data.session : null;
  const email = sess?.user.email;
  await api("me/password", { current, next });
  if (!sbRef || !email) return;
  const { data, error } = await sbRef.auth.signInWithPassword({ email, password: next });
  if (error) throw new AuthError("signed_out", "Password changed. Please sign in again with your new password.");
  if (data.user) issueSessionToken(data.user.id);
}

export function authMessage(e: { message?: string; code?: string; status?: number } | null): string {
  const m = e?.message ?? "";
  if (/invalid login credentials/i.test(m)) return "That email and password don't match.";
  if (/email not confirmed/i.test(m)) return "This account hasn't been confirmed yet. Ask your administrator.";
  if (/banned/i.test(m)) return "Your access to this CRM has been removed. Ask your administrator.";
  if (/rate limit|too many/i.test(m) || e?.status === 429) return "Too many attempts. Wait a few minutes and try again.";
  if (/fetch|network/i.test(m)) return "Can't reach the server. Check your connection and try again.";
  return m || "Something went wrong. Please try again.";
}

// ------------------------------------------------------------ state

export async function getAuthState(sb: SupabaseClient, recovery: boolean): Promise<AuthState> {
  sbRef = sb;
  const { data } = await sb.auth.getSession();
  const session = data.session;
  if (!session) {
    const { needed } = await api<{ needed: boolean }>("setup").catch(() => ({ needed: false }));
    return { setup: needed, user: null, recovery: false, expired: hasExpiredFlag() };
  }
  if (!ensureValidSessionToken(session.user.id)) {
    clearSessionToken(true);
    await sb.auth.signOut().catch(() => {});
    return { setup: false, user: null, recovery: false, expired: true };
  }
  const { data: m, error } = await sb.from("members").select("*").eq("user_id", session.user.id).maybeSingle();
  if (error) throw new AuthError("db_error", error.message);
  if (!m || !m.active) {
    await sb.auth.signOut().catch(() => {});
    return { setup: false, user: null, recovery: false, notice: "Your access to this CRM has been removed. Ask your administrator." };
  }
  return {
    setup: false,
    recovery,
    user: { id: m.user_id, name: m.name, email: m.email, role: m.role, mustChange: m.must_change },
  };
}

/** First sign-in after setup: the settings document and starter templates. */
export async function seedIfEmpty(sb: SupabaseClient) {
  const { data } = await sb.from("app_settings").select("id").eq("id", "settings").maybeSingle();
  if (data) return;
  const now = new Date().toISOString().slice(0, 19);
  const me = window.HEX_USER?.name ?? "";
  const puts: [string, string, Record<string, unknown>][] = [
    ["config", "settings", initialData.settings as Record<string, unknown>],
    ...(defaultTemplates as { id: string }[]).map(({ id, ...t }) => ["templates", id, { ...t, createdAt: now, updatedAt: now, owner: me }] as [string, string, Record<string, unknown>]),
  ];
  for (const [col, id, doc] of puts) {
    const { error } = await sb.rpc("crm_put", { p_col: col, p_id: id, p_doc: doc });
    if (error) { console.warn("seeding failed", col, id, error); return; }
  }
}

// ------------------------------------------------------------ dialogs

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const X = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

/** Shows a temporary password once, with a copy button. */
function showTempPassword(title: string, who: string, email: string, password: string) {
  openModal(`<div class="mh"><h2>${esc(title)}</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${X}</button></div>
    <div class="mb" style="padding-top:16px">
      <p style="margin:0 0 12px;line-height:1.55">Give these sign-in details to <b>${esc(who)}</b>. They'll choose their own password when they first sign in.</p>
      <div class="tempPw">
        <div><span class="muted">Email</span><b>${esc(email)}</b></div>
        <div><span class="muted">Temporary password</span><b class="pw" id="tpw">${esc(password)}</b></div>
      </div>
      <p class="hint" style="margin:10px 0 0">This password is shown only once.</p>
    </div>
    <div class="mf"><button class="btn" id="tpwCopy">Copy details</button><button class="btn pri" data-act="closeModal">Done</button></div>`, "sm");
  $("#tpwCopy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(`Sign in at ${location.origin}\nEmail: ${email}\nTemporary password: ${password}`);
      toast("Sign-in details copied");
    } catch {
      const r = document.createRange(); r.selectNodeContents($("#tpw"));
      const s = getSelection(); s?.removeAllRanges(); s?.addRange(r);
      toast("Select and copy the password", true);
    }
  };
}

function changePasswordDialog() {
  openModal(`<div class="mh"><h2>Change password</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${X}</button></div>
    <form class="mb" id="cpwForm" style="padding-top:16px;display:grid;gap:12px" novalidate>
      <div class="fi"><label for="cpwCur">Current password</label><input id="cpwCur" type="password" autocomplete="current-password" required></div>
      <div class="fi"><label for="cpwNew">New password</label><input id="cpwNew" type="password" autocomplete="new-password" minlength="8" required><span class="hint" style="margin:0">At least 8 characters.</span></div>
      <div class="fi"><label for="cpwNew2">Confirm new password</label><input id="cpwNew2" type="password" autocomplete="new-password" required></div>
      <div class="em" id="cpwErr" role="alert" style="color:var(--bad);font-size:13px;min-height:1em"></div>
      <button type="submit" hidden></button>
    </form>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="cpwSave">Change password</button></div>`, "sm");
  const form = $<HTMLFormElement>("#cpwForm"), save = $<HTMLButtonElement>("#cpwSave"), err = $("#cpwErr");
  const submit = async () => {
    const cur = $<HTMLInputElement>("#cpwCur").value, next = $<HTMLInputElement>("#cpwNew").value, next2 = $<HTMLInputElement>("#cpwNew2").value;
    err.textContent = "";
    if (!cur) { err.textContent = "Enter your current password."; return; }
    if (next.length < 8) { err.textContent = "The new password needs at least 8 characters."; return; }
    if (next !== next2) { err.textContent = "The new passwords don't match."; return; }
    save.disabled = true;
    try {
      await changeOwnPassword(cur, next);
      closeModal();
      toast("Password changed");
    } catch (e) {
      err.textContent = (e as Error).message;
      save.disabled = false;
    }
  };
  form.onsubmit = e => { e.preventDefault(); void submit(); };
  save.onclick = () => void submit();
}

function resetPasswordDialog(name: string) {
  openModal(`<div class="mh"><h2>Reset password?</h2><button class="iconBtn" data-act="closeModal" aria-label="Close">${X}</button></div>
    <div class="mb" style="padding-top:16px"><p style="margin:0;line-height:1.55"><b>${esc(name)}</b> gets a new temporary password and loses access until they sign in with it. Their current password stops working.</p></div>
    <div class="mf"><button class="btn" data-act="closeModal">Cancel</button><button class="btn pri" id="rpwYes">Reset password</button></div>`, "sm");
  const yes = $<HTMLButtonElement>("#rpwYes");
  yes.onclick = async () => {
    yes.disabled = true;
    try {
      const r = await api<{ password: string; email: string }>("members/reset", { name });
      showTempPassword("New temporary password", name, r.email, r.password);
    } catch (e) {
      closeModal();
      toast((e as Error).message, true);
    }
  };
}

// ------------------------------------------------------------ engine hooks

export function installAccountHooks(sb: SupabaseClient, user: AuthUser) {
  window.HEX_USER = { name: user.name, role: user.role, email: user.email };
  window.HEX_SIGN = signAsset(sb);
  ensureValidSessionToken(user.id);

  let manualSignOut = false;
  let expiredRoot: Root | null = null;
  let expiredTriggered = false;

  const showSessionExpired = async () => {
    if (expiredTriggered) return;
    expiredTriggered = true;
    clearSessionToken(true);
    await sb.auth.signOut().catch(() => {});
    if (expiredRoot) return;
    const host = document.createElement("div");
    host.id = "hex-session-expired";
    document.body.appendChild(host);
    expiredRoot = createRoot(host);
    const goLogin = () => { clearExpiredFlag(); location.reload(); };
    expiredRoot.render(createElement(SessionExpiredModal, { onContinue: goLogin, onCancel: goLogin }));
  };
  onExpiredHandler = () => { void showSessionExpired(); };

  const checkExpiry = () => {
    const tok = readSessionToken();
    if (tok && tok.userId === user.id && Date.now() >= tok.expiresAt) void showSessionExpired();
  };
  setInterval(checkExpiry, 30_000);
  window.addEventListener("focus", checkExpiry);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) checkExpiry(); });

  window.HEX_SIGNOUT = async () => {
    manualSignOut = true;
    clearSessionToken(false);
    await sb.auth.signOut().catch(() => {});
    location.reload();
  };
  window.HEX_CHANGEPW = changePasswordDialog;
  // email: ask the server once whether SMTP is set up; sending always goes through the server
  let emailOn: Promise<boolean> | null = null;
  window.HEX_EMAIL = {
    enabled: () => (emailOn ??= api<{ enabled: boolean }>("email/status").then(r => !!r.enabled).catch(() => { emailOn = null; return false; })),
    send: mail => api("email/send", mail),
  };

  // Auto-assign for Marketing, who can't edit leads: hands unowned leads to Sales Reps (migration 0021)
  if (["Admin", "Manager", "Marketing"].includes(user.role)) {
    window.HEX_ASSIGN_LEADS = async moves => {
      const { data, error } = await sb.rpc("assign_leads", { p_moves: moves });
      if (error) throw new Error(error.message);
      return Number(data) || 0;
    };
  }

  if (user.role === "Admin") {
    // the engine updates its team list after each of these resolves
    window.HEX_INVITE = async (email, name, role, profile) => {
      const r = await api<{ password: string }>("members", { name, email, role, ...profile });
      showTempPassword(`${name} can now sign in`, name, email.trim().toLowerCase(), r.password);
    };
    window.HEX_SETROLE = async (name, role) => { await api("members/role", { name, role }); };
    window.HEX_SETPROFILE = async (name, profile) => { await api("members/profile", { name, ...profile }); };
    window.HEX_DELUSER = async name => { await api("members/remove", { name }); };
    window.HEX_RESETPW = resetPasswordDialog;
  }

  // If an admin changes this person's access, reload: the page then shows
  // what they may now see (or the sign-in screen).
  sb.channel("crm-me")
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "members", filter: `user_id=eq.${user.id}` }, p => {
      const m = p.new as { active: boolean; must_change: boolean; role: string; name: string };
      if (!m.active || m.must_change || m.role !== user.role || m.name !== user.name) location.reload();
    })
    .subscribe();

  // Signed out in another tab, or the session expired / could not be renewed.
  sb.auth.onAuthStateChange(event => {
    if (event === "SIGNED_OUT" && !manualSignOut && !expiredTriggered) {
      const tok = readSessionToken();
      if (tok && Date.now() >= tok.expiresAt) void showSessionExpired();
      else location.reload();
    }
  });
}
