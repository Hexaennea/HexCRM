import type { RequestHandler } from "express";

/**
 * Security headers for every response. The page only loads its own scripts; it talks
 * to this server and to Supabase (HTTPS and the live-update websocket); fonts come from
 * Google Fonts. Vercel serves the same headers for the static files (vercel.json).
 */
export function securityHeaders(supabaseOrigin: () => string): RequestHandler {
  return (_req, res, next) => {
    let sb = "https://*.supabase.co";
    try { sb = supabaseOrigin(); } catch { /* not configured yet: /api/config will say so */ }
    const ws = sb.replace(/^http/, "ws");
    res.set({
      "Content-Security-Policy": [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        `img-src 'self' data: blob: ${sb}`,
        `media-src 'self' blob: ${sb}`,
        `connect-src 'self' ${sb} ${ws}`,
        "frame-src 'none'",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ].join("; "),
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
      "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
      ...(process.env.NODE_ENV === "production" || process.env.VERCEL ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
    });
    next();
  };
}

/**
 * A small per-address rate limit. It counts in memory, so on Vercel each running copy of
 * the function has its own count: enough to slow guessing down, Supabase's own sign-in
 * limits do the rest.
 */
export function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { n: number; until: number }>();
  return (req, res, next) => {
    const now = Date.now(), key = req.ip ?? "?";
    if (hits.size > 5000) for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.until < now) { hits.set(key, { n: 1, until: now + windowMs }); next(); return; }
    if (++h.n > max) {
      res.set("Retry-After", String(Math.ceil((h.until - now) / 1000)));
      res.status(429).json({ code: "too_many", message: "Too many attempts. Please wait a minute and try again." });
      return;
    }
    next();
  };
}
