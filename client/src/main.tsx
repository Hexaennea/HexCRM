import { createRoot } from "react-dom/client";
import App from "@/App";
import { installHost } from "@/platform/host";
import { connectSupabase } from "@/platform/supabase";
import { getAuthState, installAccountHooks, seedIfEmpty, type AuthState } from "@/auth/session";
import { SignIn } from "@/auth/SignIn";
import "@/styles/index.css";
import "@/styles/crm.css";
import "@/styles/fluid.css";
import "@/styles/auth.css";

// The engine builds the page itself, so swapping modules in place (HMR) would
// leave it half-updated: in development any code change reloads the page.
if (import.meta.hot) import.meta.hot.on("vite:beforeUpdate", () => location.reload());

// A "reset your password" email link lands here with type=recovery in the URL
// (read before the Supabase client consumes it).
const RECOVERY = /type=recovery/.test(location.hash + location.search);

// Start-up:
//  1. Can we reach the server and Supabase? If not, the CRM opens in its
//     original preview mode (nothing saved, no sign-in).
//  2. Signed in and on the team? If not, show the sign-in screen (or first-run
//     setup, or choose-a-password). It reloads the page once done.
//  3. Signed in: give the engine the user and its data back end, then mount
//     the CRM. StrictMode is left out on purpose: the engine owns the DOM
//     inside <CrmShell/> and must not be mounted twice.
async function start() {
  const root = createRoot(document.getElementById("root")!);
  const sb = await connectSupabase();
  if (sb) {
    let state: AuthState;
    try { state = await getAuthState(sb, RECOVERY); } catch { state = { setup: false, user: null, recovery: false }; }
    if (!state.user || state.user.mustChange || state.recovery) {
      document.title = state.setup ? "Set up · Hexigo CRM" : "Sign in · Hexigo CRM";
      root.render(<SignIn state={state} sb={sb} />);
      return;
    }
    installAccountHooks(sb, state.user);
    if (state.user.role === "Admin") await seedIfEmpty(sb);
    installHost(sb);
  }
  root.render(<App />);
}
void start();
