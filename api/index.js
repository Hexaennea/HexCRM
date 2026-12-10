// Vercel serverless function: every /api/* request is routed here (see vercel.json)
// and handled by the same Express app used locally. Built by `npm run build`.
export { default } from "../dist/server/app.js";
