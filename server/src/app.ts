import fs from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { apiRouter } from "./api.js";
import { securityHeaders } from "./security.js";
import { webFormRouter } from "./webform.js";
import { sheetImportRouter } from "./sheetImport.js";
import { emailRouter } from "./email.js";
import { config } from "./supabase.js";

/**
 * The Express app: /api for the admin actions (see api.ts), and in production
 * on a plain Node host, the built React app. On Vercel the static files are
 * served by Vercel itself and this app only runs as the /api function.
 */
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(securityHeaders(() => config.url));
// public: your website posts form submissions here (own CORS + body limit, so before the JSON parser)
app.use("/api/web-form", webFormRouter());
app.use("/api/import", sheetImportRouter()); // Google Sheet sync (own key + body limit)
app.use("/api/email", emailRouter()); // sending email over SMTP (own body limit for attachments)
app.use(express.json({ limit: "100kb" }));
app.use("/api", apiRouter());

const CLIENT_DIR = path.resolve(process.env.APP_ROOT ?? process.cwd(), "dist", "client");
if (!process.env.VERCEL && fs.existsSync(path.join(CLIENT_DIR, "index.html"))) {
  app.use(express.static(CLIENT_DIR, { index: false, maxAge: "1h" }));
  app.get("/{*splat}", (_req, res) => { res.sendFile(path.join(CLIENT_DIR, "index.html")); });
}

// Anything that slipped through (e.g. a malformed request body): never show internals.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: { status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err?.status && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ code: status === 500 ? "server_error" : "bad_request", message: status === 500 ? "Something went wrong. Please try again." : "That request couldn't be read." });
});

export default app;
