import express, { Router, type NextFunction, type Request, type Response } from "express";
import nodemailer, { type Transporter } from "nodemailer";
import { Fail, signedIn, wrap } from "./api.js";
import { rateLimit } from "./security.js";

/**
 * Sending email from the CRM through the company's Zoho Mail account (support@hexaennea.com), with Nodemailer.
 * Used by the existing Send Email dialog in every module that has one.
 *
 *   GET  /api/email/status   signed in → { enabled }   (is SMTP set up on the server?)
 *   POST /api/email/send     signed in → { messageId, accepted, rejected }
 *
 * Settings come only from the server's environment (never sent to the browser):
 *   EMAIL_HOST    the outgoing server shown in Zoho Mail → Settings → Mail Accounts → Server
 *                 Configuration Details: smtppro.zoho.com / .in / .eu (organization accounts) or
 *                 smtp.zoho.com / .in / .eu (personal accounts)
 *   EMAIL_PORT    465 (SSL) or 587 (STARTTLS); default 465
 *   EMAIL_SECURE  "true" for 465, "false" for 587; default: true when the port is 465
 *   EMAIL_USER    the Zoho mailbox to sign in with, e.g. support@hexaennea.com
 *   EMAIL_PASS    its application-specific password (Zoho Accounts → Security → App Passwords);
 *                 needed when two-factor sign-in is on
 *   EMAIL_FROM    optional sender shown to recipients, e.g. "Hexaennea Support <support@hexaennea.com>";
 *                 default EMAIL_USER. Zoho only allows the mailbox itself or one of its aliases.
 *
 * The email goes to exactly the addresses typed in the dialog's To and Cc fields. Replies go to
 * the signed-in person's own email (Reply-To), so customers answer the salesperson directly.
 * A success response means the SMTP server accepted the message for delivery; it does not
 * prove it reached the recipient's inbox.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 20;
const MAX_ATTACH_BYTES = 7 * 1024 * 1024; // total, after decoding (Zoho's own limit is 20–25 MB)

interface SmtpConfig { host: string; port: number; secure: boolean; user: string; pass: string; from: string }

const DEFAULT_SENDER = "support@hexaennea.com";

function smtpConfig(): SmtpConfig | null {
  const env = process.env;
  const host = env.EMAIL_HOST?.trim(), user = (env.EMAIL_USER?.trim() || DEFAULT_SENDER), pass = env.EMAIL_PASS ?? "";
  if (!host || !pass) return null;
  const port = Number(env.EMAIL_PORT) || 465;
  const sec = env.EMAIL_SECURE?.trim().toLowerCase();
  const secure = sec ? sec === "true" : port === 465;
  console.log(host, port, secure, user, pass)
  return { host, port, secure, user, pass, from: env.EMAIL_FROM?.trim() || user };
}

let cached: { key: string; t: Transporter } | null = null;
function transporter(c: SmtpConfig): Transporter {
  const key = `${c.host}|${c.port}|${c.secure}|${c.user}|${c.pass}`;
  if (!cached || cached.key !== key) {
    cached = {
      key,
      t: nodemailer.createTransport({
        host: c.host, port: c.port, secure: c.secure, auth: { user: c.user, pass: c.pass },
        connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
      }),
    };
  }
  return cached.t;
}

/** "a@x.com, b@y.com" or ["a@x.com"] → checked, de-duplicated list. */
function addresses(v: unknown, field: string): string[] {
  const raw = Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,;\s]+/) : [];
  const list = [...new Set(raw.map(x => String(x ?? "").trim()).filter(Boolean))];
  const bad = list.find(x => x.length > 254 || !EMAIL_RE.test(x));
  if (bad) throw new Fail(400, "bad_address", `“${bad.slice(0, 80)}” in ${field} isn't a valid email address.`);
  if (list.length > MAX_RECIPIENTS) throw new Fail(400, "too_many_recipients", `Send to at most ${MAX_RECIPIENTS} addresses in ${field}.`);
  return list;
}

const escHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** Nodemailer / SMTP error → a sentence for the person who pressed Send. */
function smtpFail(e: unknown): Fail {
  const err = e as { code?: string; responseCode?: number; response?: string; message?: string };
  const code = err?.code || "";
  if (code === "EAUTH" || err?.responseCode === 535)
    return new Fail(502, "smtp_auth", "The email account couldn't sign in to the mail server. An Admin should check EMAIL_USER and EMAIL_PASS (use a Zoho application-specific password).");
  if (/not allowed to relay|sender address/i.test(err?.response || ""))
    return new Fail(502, "smtp_sender", "Zoho refused the sender address. EMAIL_FROM must be the mailbox in EMAIL_USER or one of its aliases.");
  if (code === "EENVELOPE")
    return new Fail(400, "smtp_rejected", "The mail server refused the recipient address: " + oneLine(err.response || err.message || "unknown reason").slice(0, 200));
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ECONNREFUSED", "ENOTFOUND"].includes(code))
    return new Fail(502, "smtp_unreachable", "Couldn't reach the mail server. Check EMAIL_HOST and EMAIL_PORT, or try again in a minute.");
  if (err?.responseCode && err.responseCode >= 400)
    return new Fail(502, "smtp_error", "The mail server refused the email: " + oneLine(err.response || err.message || "").slice(0, 200));
  return new Fail(502, "smtp_error", "The email couldn't be sent: " + oneLine(err?.message || "unknown error").slice(0, 200));
}

export function emailRouter(): Router {
  const r = Router();
  // its own body limit (attachments arrive base64-encoded), so it is mounted before the app's 100 kB JSON parser
  r.use(express.json({ limit: "10mb" }));

  const activeMember = (req: Request, _res: Response, next: NextFunction) => {
    const m = req.member;
    if (!m || !m.active || m.must_change) { next(new Fail(403, "forbidden", "Your account can't send email from the CRM.")); return; }
    next();
  };

  r.get("/status", signedIn, activeMember, (_req, res) => {
    res.json({ enabled: !!smtpConfig() });
  });

  r.post("/send", rateLimit(30, 60_000), signedIn, activeMember, wrap(async (req, res) => {
    const c = smtpConfig();
    if (!c) throw new Fail(503, "email_not_configured", "Email sending isn't set up on the server yet. An Admin needs to add the SMTP settings. Use “Open in mail app” for now.");
    const b = req.body ?? {};
    const to = addresses(b.recipientEmail, "To");
    if (!to.length) throw new Fail(400, "no_recipient", "Add who the email is going to.");
    const cc = addresses(b.cc, "Cc");
    const subject = typeof b.subject === "string" ? oneLine(b.subject).slice(0, 300) : "";
    if (!subject) throw new Fail(400, "no_subject", "Add a subject.");
    const message = typeof b.message === "string" ? b.message.slice(0, 100_000) : "";
    if (!message.trim()) throw new Fail(400, "no_message", "Write a message.");

    let total = 0;
    const attachments = (Array.isArray(b.attachments) ? b.attachments : []).slice(0, 20).map((a: { filename?: unknown; content?: unknown; contentType?: unknown }) => {
      const filename = typeof a?.filename === "string" ? oneLine(a.filename).slice(0, 200) : "";
      const content = typeof a?.content === "string" ? Buffer.from(a.content, "base64") : null;
      if (!filename || !content || !content.length) throw new Fail(400, "bad_attachment", "One of the attachments couldn't be read.");
      total += content.length;
      if (total > MAX_ATTACH_BYTES) throw new Fail(413, "too_big", "The attachments are too large to send (about 7 MB in total). Untick some files.");
      return { filename, content, contentType: typeof a.contentType === "string" ? a.contentType.slice(0, 100) : undefined };
    });

    const m = req.member!;
    try {
      const info = await transporter(c).sendMail({
        from: c.from,
        replyTo: req.userEmail ? { name: m.name, address: req.userEmail } : undefined,
        to, cc: cc.length ? cc : undefined,
        subject,
        text: message,
        html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#1c2533">${escHtml(message).replace(/\r?\n/g, "<br>")}</div>`,
        attachments,
      });
      const accepted = (info.accepted || []).map(String), rejected = (info.rejected || []).map(String);
      if (!accepted.length) throw Object.assign(new Error("No recipient was accepted"), { code: "EENVELOPE", response: rejected.join(", ") });
      console.log(`[email] ${m.name} → ${to.join(", ")}${cc.length ? ` cc ${cc.join(", ")}` : ""} · ${String(b.relatedModule || "-")}/${String(b.relatedRecordId || "-")} · ${info.messageId}`);
      res.json({ messageId: info.messageId, accepted, rejected });
    } catch (e) {
      if (e instanceof Fail) throw e;
      console.warn("[email] send failed:", (e as { code?: string })?.code, (e as Error)?.message);
      throw smtpFail(e);
    }
  }));

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  r.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof Fail) { res.status(err.status).json({ code: err.code, message: err.message }); return; }
    const status = (err as { status?: number; type?: string })?.type === "entity.too.large" ? 413 : 500;
    if (status === 500) console.error(err);
    res.status(status).json(status === 413
      ? { code: "too_big", message: "The attachments are too large to send. Untick some files." }
      : { code: "server_error", message: "Something went wrong. Please try again." });
  });
  return r;
}
