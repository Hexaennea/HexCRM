import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BarChart3, Eye, EyeOff, Handshake, Loader2, Lock, Mail, ShieldCheck, User, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { BRAND_PNG } from "@/legacy/crmEngine";
import { api, authMessage, changeOwnPassword, clearExpiredFlag, issueSessionToken, type AuthState, type AuthUser } from "./session";
import { SessionExpiredModal } from "./SessionExpiredModal";

type Mode = "setup" | "login" | "newPassword" | "recovery";

const PRODUCT = "Hexigo CRM";
const COMPANY = "Hexaennea Technology & Solutions";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Sign-in screen shown before the CRM loads: a brand panel on the left and the
 * form on the right (the panel is hidden on narrow screens). The same layout
 * serves first-run admin setup, sign in, choosing your own password after a
 * temporary one, and setting a new password from a reset email. On success
 * the page reloads, so the CRM starts with the signed-in user.
 */
export function SignIn({ state, sb }: { state: AuthState; sb: SupabaseClient }) {
  const [mode, setMode] = useState<Mode>(
    state.setup ? "setup" : state.recovery && state.user ? "recovery" : state.user?.mustChange ? "newPassword" : "login",
  );
  const [tempPw, setTempPw] = useState(""); // the temporary password just used, if known
  const [user, setUser] = useState<AuthUser | null>(state.user);
  const [showExpired, setShowExpired] = useState(!!state.expired);

  const done = () => { clearExpiredFlag(); history.replaceState(null, "", location.pathname); location.reload(); };
  const signOut = async () => { await sb.auth.signOut().catch(() => {}); done(); };

  return (
    <div className="authPage">
      <BrandPanel />
      <main className="authMain">
        <div className="authBox" key={mode}>
          <img className="authLogo" src={BRAND_PNG} alt={COMPANY} width={222} height={36} />
          {mode === "setup" && <SetupForm sb={sb} onDone={done} />}
          {mode === "login" && (
            <LoginForm
              sb={sb}
              notice={state.notice}
              onDone={(u, pw) => {
                if (u.mustChange) { setUser(u); setTempPw(pw); setMode("newPassword"); }
                else done();
              }}
            />
          )}
          {mode === "newPassword" && <NewPasswordForm user={user} knownCurrent={tempPw} onDone={done} onSignOut={signOut} />}
          {mode === "recovery" && <RecoveryForm sb={sb} user={user} onDone={done} onSignOut={signOut} />}
          {mode !== "setup" && <p className="authHelp"><ShieldCheck aria-hidden />Need help signing in? Contact your administrator.</p>}
        </div>
      </main>
      {showExpired && mode === "login" && (
        <SessionExpiredModal
          onContinue={() => { clearExpiredFlag(); setShowExpired(false); }}
          onCancel={() => { clearExpiredFlag(); setShowExpired(false); }}
        />
      )}
    </div>
  );
}

function BrandPanel() {
  const features: [ReactNode, string, string][] = [
    [<Users key="u" />, "Every customer in one place", "Leads, contacts and accounts with complete activity history."],
    [<Handshake key="h" />, "A pipeline you can see", "Drag deals across stages and never miss a follow-up."],
    [<BarChart3 key="b" />, "Know where you stand", "Live dashboards for open deals, tasks and closings."],
  ];
  return (
    <aside className="authBrand" aria-label={PRODUCT}>
      <span className="authDiamond one" aria-hidden />
      <span className="authDiamond two" aria-hidden />
      <p className="authEyebrow">{COMPANY}</p>
      <div className="authPitch">
        <h2>{PRODUCT}</h2>
        <p className="authTagline">Build stronger customer relationships and close more deals.</p>
        <ul>
          {features.map(([icon, title, text]) => (
            <li key={title}>
              <span className="authFIcon" aria-hidden>{icon}</span>
              <span><b>{title}</b><span>{text}</span></span>
            </li>
          ))}
        </ul>
      </div>
      <p className="authCopy">© {new Date().getFullYear()} {COMPANY}. All rights reserved.</p>
    </aside>
  );
}

// ------------------------------------------------------------ forms

function useForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setError(""); setBusy(true);
    try { await fn(); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return { error, setError, busy, setBusy, run };
}

function Heading({ title, text }: { title: string; text: ReactNode }) {
  return (
    <div className="authHead">
      <h1>{title}</h1>
      <p>{text}</p>
    </div>
  );
}

/** Signs in and checks this person is on the team. */
async function signIn(sb: SupabaseClient, email: string, password: string): Promise<AuthUser> {
  const { data, error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
  if (error || !data.user) throw new Error(authMessage(error));
  const { data: m } = await sb.from("members").select("*").eq("user_id", data.user.id).maybeSingle();
  if (!m || !m.active) {
    await sb.auth.signOut().catch(() => {});
    throw new Error("Your access to this CRM has been removed. Ask your administrator.");
  }
  issueSessionToken(data.user.id);
  try { localStorage.setItem("hex.lastEmail", email.trim()); } catch { /* ignore */ }
  return { id: m.user_id, name: m.name, email: m.email, role: m.role, mustChange: m.must_change };
}

function LoginForm({ sb, notice, onDone }: { sb: SupabaseClient; notice?: string; onDone: (u: AuthUser, password: string) => void }) {
  const [email, setEmail] = useState(() => { try { return localStorage.getItem("hex.lastEmail") ?? ""; } catch { return ""; } });
  const [password, setPassword] = useState("");
  const [forgot, setForgot] = useState(false);
  const [sent, setSent] = useState("");
  const f = useForm();
  const pwRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (email) pwRef.current?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) { f.setError("Enter your email address and password."); return; }
    void f.run(async () => { onDone(await signIn(sb, email, password), password); });
  };

  const sendReset = () => {
    if (!EMAIL_RE.test(email.trim())) { f.setError("Enter your email address above, then choose Send reset link."); return; }
    void f.run(async () => {
      const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${location.origin}/` });
      if (error) throw new Error(authMessage(error));
      setSent(email.trim());
      f.setBusy(false);
    });
  };

  return (
    <>
      <Heading title="Welcome back" text={`Sign in to ${PRODUCT} to continue.`} />
      <form onSubmit={submit} noValidate className="authForm">
        {notice && <p className="authNote" role="status">{notice}</p>}
        <Field id="email" label="Email address">
          <IconInput icon={<Mail />}>
            <Input id="email" type="email" autoComplete="username" placeholder="you@company.com" autoFocus={!email}
              value={email} onChange={e => setEmail(e.target.value)} aria-invalid={!!f.error} />
          </IconInput>
        </Field>
        <Field
          id="password"
          label="Password"
          aside={<button type="button" className="authLink" onClick={() => { setForgot(v => !v); setSent(""); f.setError(""); }} aria-expanded={forgot}>Forgot password?</button>}
        >
          <PasswordInput id="password" ref={pwRef} autoComplete="current-password" placeholder="Enter your password"
            value={password} onChange={setPassword} invalid={!!f.error} />
        </Field>
        {forgot && (
          <div className="authNote" role="status">
            {sent ? (
              <>If <b>{sent}</b> has an account, a link to reset the password is on its way. It can take a few minutes; check spam too.</>
            ) : (
              <>
                We'll email you a link to choose a new password.{" "}
                <button type="button" className="authLink" onClick={sendReset} disabled={f.busy}>Send reset link</button>
              </>
            )}
          </div>
        )}
        <FormError text={f.error} />
        <Submit busy={f.busy}>Sign in</Submit>
      </form>
    </>
  );
}

function SetupForm({ sb, onDone }: { sb: SupabaseClient; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [code, setCode] = useState("");
  const [codeRequired, setCodeRequired] = useState(false);
  const f = useForm();
  useEffect(() => {
    api<{ codeRequired?: boolean }>("setup").then(r => setCodeRequired(!!r.codeRequired)).catch(() => {});
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (codeRequired && !code.trim()) return f.setError("Enter the setup code.");
    if (!name.trim()) return f.setError("Enter your full name.");
    if (!EMAIL_RE.test(email.trim())) return f.setError("Enter a valid email address.");
    if (password.length < 8) return f.setError("Use at least 8 characters for your password.");
    if (password !== confirm) return f.setError("The passwords don't match.");
    void f.run(async () => {
      await api("setup", { name, email, password, code: code.trim() });
      await signIn(sb, email, password);
      onDone();
    });
  };

  return (
    <>
      <Heading title={`Set up ${PRODUCT}`} text="Create the admin account. You can add your team after signing in." />
      <form onSubmit={submit} noValidate className="authForm">
        {codeRequired && (
          <Field id="setupCode" label="Setup code" hint="The SETUP_CODE set where this CRM is hosted.">
            <IconInput icon={<ShieldCheck />}>
              <Input id="setupCode" autoComplete="off" placeholder="Setup code" value={code} onChange={e => setCode(e.target.value)} />
            </IconInput>
          </Field>
        )}
        <Field id="name" label="Full name">
          <IconInput icon={<User />}>
            <Input id="name" autoComplete="name" placeholder="Your full name" autoFocus value={name} onChange={e => setName(e.target.value)} />
          </IconInput>
        </Field>
        <Field id="email" label="Email address">
          <IconInput icon={<Mail />}>
            <Input id="email" type="email" autoComplete="username" placeholder="you@company.com" value={email} onChange={e => setEmail(e.target.value)} />
          </IconInput>
        </Field>
        <Field id="password" label="Password" hint="At least 8 characters.">
          <PasswordInput id="password" autoComplete="new-password" placeholder="Create a password" value={password} onChange={setPassword} />
        </Field>
        <Field id="confirm" label="Confirm password">
          <PasswordInput id="confirm" autoComplete="new-password" placeholder="Enter it again" value={confirm} onChange={setConfirm} />
        </Field>
        <FormError text={f.error} />
        <Submit busy={f.busy}>Create admin account</Submit>
      </form>
    </>
  );
}

function NewPasswordForm({ user, knownCurrent, onDone, onSignOut }: { user: AuthUser | null; knownCurrent: string; onDone: () => void; onSignOut: () => void }) {
  const [current, setCurrent] = useState(knownCurrent);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const f = useForm();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!current) return f.setError("Enter the temporary password you were given.");
    if (password.length < 8) return f.setError("Use at least 8 characters for your new password.");
    if (password !== confirm) return f.setError("The passwords don't match.");
    void f.run(async () => {
      await changeOwnPassword(current, password);
      onDone();
    });
  };

  return (
    <>
      <Heading
        title="Choose your password"
        text={<>{user ? <>Welcome, {user.name}. </> : null}You signed in with a temporary password. Choose your own to continue.</>}
      />
      <form onSubmit={submit} noValidate className="authForm">
        {!knownCurrent && (
          <Field id="current" label="Temporary password">
            <PasswordInput id="current" autoComplete="current-password" placeholder="From your administrator" value={current} onChange={setCurrent} />
          </Field>
        )}
        <Field id="password" label="New password" hint="At least 8 characters.">
          <PasswordInput id="password" autoComplete="new-password" placeholder="Create a password" value={password} onChange={setPassword} autoFocus={!!knownCurrent} />
        </Field>
        <Field id="confirm" label="Confirm new password">
          <PasswordInput id="confirm" autoComplete="new-password" placeholder="Enter it again" value={confirm} onChange={setConfirm} />
        </Field>
        <FormError text={f.error} />
        <Submit busy={f.busy}>Save and continue</Submit>
        <button type="button" className="authLink authCenter" onClick={onSignOut}>Sign out</button>
      </form>
    </>
  );
}

/** Opened from a "reset your password" email: the link has already signed the person in. */
function RecoveryForm({ sb, user, onDone, onSignOut }: { sb: SupabaseClient; user: AuthUser | null; onDone: () => void; onSignOut: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const f = useForm();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password.length < 8) return f.setError("Use at least 8 characters for your new password.");
    if (password !== confirm) return f.setError("The passwords don't match.");
    void f.run(async () => {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw new Error(authMessage(error));
      if (user?.id) issueSessionToken(user.id);
      onDone();
    });
  };

  return (
    <>
      <Heading title="Set a new password" text={<>{user ? <>Hi {user.name}. </> : null}Choose a new password for your account.</>} />
      <form onSubmit={submit} noValidate className="authForm">
        <Field id="password" label="New password" hint="At least 8 characters.">
          <PasswordInput id="password" autoComplete="new-password" placeholder="Create a password" value={password} onChange={setPassword} autoFocus />
        </Field>
        <Field id="confirm" label="Confirm new password">
          <PasswordInput id="confirm" autoComplete="new-password" placeholder="Enter it again" value={confirm} onChange={setConfirm} />
        </Field>
        <FormError text={f.error} />
        <Submit busy={f.busy}>Save password</Submit>
        <button type="button" className="authLink authCenter" onClick={onSignOut}>Cancel and sign out</button>
      </form>
    </>
  );
}

// ------------------------------------------------------------ pieces

function Field({ id, label, hint, aside, children }: { id: string; label: string; hint?: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="authField">
      <div className="authLabelRow"><Label htmlFor={id}>{label}</Label>{aside}</div>
      {children}
      {hint && <span className="authHint">{hint}</span>}
    </div>
  );
}

function IconInput({ icon, children, end }: { icon: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <div className="authInput">
      <span className="authIcon" aria-hidden>{icon}</span>
      {children}
      {end}
    </div>
  );
}

function FormError({ text }: { text: string }) {
  return (
    <div role="alert" aria-live="polite" className={text ? "authError" : "sr-only"}>
      {text}
    </div>
  );
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" size="lg" className="authSubmit" disabled={busy}>
      {busy && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}

interface PasswordInputProps {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  autoFocus?: boolean;
  invalid?: boolean;
  ref?: React.Ref<HTMLInputElement>;
}
function PasswordInput({ id, value, onChange, autoComplete, placeholder, autoFocus, invalid, ref }: PasswordInputProps) {
  const [show, setShow] = useState(false);
  return (
    <IconInput
      icon={<Lock />}
      end={
        <button type="button" className="authEye" onClick={() => setShow(s => !s)} aria-label={show ? "Hide password" : "Show password"} aria-pressed={show}>
          {show ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </button>
      }
    >
      <Input
        id={id}
        ref={ref}
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-invalid={invalid}
        className="pr-11"
      />
    </IconInput>
  );
}
