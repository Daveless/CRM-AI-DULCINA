import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { PREVIEW_EMAIL, isPreviewLogin, readPreview, writePreview } from "../lib/preview";
import { Button, Field, Icon } from "../ui/kit";

export interface PanelUser {
  email: string;
  /** Acceso de vista previa (validado en el navegador, sin sesión de Supabase). */
  preview: boolean;
  signOut: () => void;
}

// Protege todo el panel: sin sesión de operador muestra el inicio de sesión.
// No hay registro público; los operadores los crea un administrador
// (Supabase Studio → Authentication → Add user, o scripts/create-operator.mjs).
// Excepción: la cuenta de vista previa de lib/preview.ts.
export default function AuthGate({ children }: { children: (user: PanelUser) => ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [preview, setPreview] = useState(readPreview);
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      // Llegó desde el enlace de "restablecer contraseña" del correo.
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  if (loading) return <div className="auth-page"><span className="muted">Cargando…</span></div>;
  if (recovering && session) return <NewPasswordForm onDone={() => setRecovering(false)} />;
  if (session) {
    return <>{children({ email: session.user.email ?? "", preview: false, signOut: () => supabase.auth.signOut() })}</>;
  }
  if (preview) {
    const exit = () => {
      writePreview(false);
      setPreview(false);
    };
    return <>{children({ email: PREVIEW_EMAIL, preview: true, signOut: exit })}</>;
  }
  return (
    <LoginForm
      onPreview={() => {
        writePreview(true);
        setPreview(true);
      }}
    />
  );
}

function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="auth-page">
      <div className="auth-card card">
        <div className="row" style={{ marginBottom: 18 }}>
          <span className="sidebar__logo">
            <Icon name="flower" size={16} />
          </span>
          <strong style={{ fontSize: 15 }}>Dulcina CRM</strong>
        </div>
        <h1 className="page-header__title" style={{ fontSize: 18 }}>
          {title}
        </h1>
        <p className="page-header__desc" style={{ marginBottom: 18 }}>
          {subtitle}
        </p>
        {children}
      </div>
    </div>
  );
}

function LoginForm({ onPreview }: { onPreview: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    if (await isPreviewLogin(email, password)) {
      setBusy(false);
      onPreview();
      return;
    }
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      setError(error.message === "Invalid login credentials" ? "Correo o contraseña incorrectos." : error.message);
    }
  }

  async function forgot() {
    if (!email.trim()) {
      setError("Escribe tu correo para enviarte el enlace.");
      return;
    }
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
    setBusy(false);
    if (error) setError(error.message);
    else setInfo("Si el correo corresponde a un operador, recibirás un enlace para crear una nueva contraseña.");
  }

  return (
    <AuthCard title="Iniciar sesión" subtitle="Acceso solo para el equipo de Dulcina.">
      <form onSubmit={submit}>
        {error && <div className="alert alert--bad">{error}</div>}
        {info && <div className="alert alert--good">{info}</div>}
        <Field label="Correo">
          <input
            className="input"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Contraseña">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Button variant="primary" type="submit" disabled={busy} style={{ width: "100%", justifyContent: "center", marginTop: 4 }}>
          {busy ? "Ingresando…" : "Ingresar"}
        </Button>
        <button type="button" className="link" style={{ marginTop: 14, fontWeight: 500 }} onClick={forgot} disabled={busy}>
          ¿Olvidaste tu contraseña?
        </button>
      </form>
    </AuthCard>
  );
}

function NewPasswordForm({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) return setError("La contraseña debe tener al menos 8 caracteres.");
    if (password !== confirm) return setError("Las contraseñas no coinciden.");
    setBusy(true);
    setError(null);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(error.message);
    else onDone();
  }

  return (
    <AuthCard title="Nueva contraseña" subtitle="Elige una contraseña para tu cuenta de operador.">
      <form onSubmit={submit}>
        {error && <div className="alert alert--bad">{error}</div>}
        <Field label="Nueva contraseña" hint="Mínimo 8 caracteres.">
          <input className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Repetir contraseña">
          <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        <Button variant="primary" type="submit" disabled={busy} style={{ width: "100%", justifyContent: "center" }}>
          {busy ? "Guardando…" : "Guardar contraseña"}
        </Button>
      </form>
    </AuthCard>
  );
}
