import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from "lucide-react";
import { ErrorBox, Logo, Notice } from "../components/ui";
import { useAuth } from "../lib/auth";
import "./login.css";

export default function LoginPage() {
  const auth = useAuth();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const existing = mode === "in";

  function switchMode(next: typeof mode) {
    if (mode === next) return;
    setMode(next);
    setShown(false);
    setPassword("");
    setError(null);
    setInfo(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setInfo(null);
    setError(null);
    setBusy(true);
    setShown(false);
    try {
      if (existing) await auth.signIn(email, password);
      else setInfo((await auth.signUp(email, password)) || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-layout">
      <header className="login-landscape">
        <Logo size={38} light />
        <div>
          <h1>Ditt regnskap.<br /><em>Din kontroll.</em></h1>
          <p>Ta bilde av bilaget. Bokbuzz foreslår konto og MVA. Du velger hva som bokføres.</p>
        </div>
      </header>
      <main className="login-main">
        {auth.mode === "dev" ? (
          <div className="stack">
            <Notice kind="warn">Lokal modus. Lag et token med <code>python -m bokbuzz.devtoken</code>.</Notice>
            <div>
              <label htmlFor="tok">Utviklertoken</label>
              <textarea id="tok" rows={4} value={token} onChange={(e) => setToken(e.target.value)} />
            </div>
            <button className="primary block" disabled={!token.trim()} onClick={() => auth.devSignIn(token)}>
              Logg inn
            </button>
          </div>
        ) : (
          <>
            <form onSubmit={submit} aria-busy={busy}>
              <div>
                <h2>{existing ? <>Velkommen <em>tilbake</em></> : <>Opprett <em>konto</em></>}</h2>
                <p className="lede">{existing ? "Logg inn for å se regnskapet ditt." : "Kom i gang med regnskapet for ditt ENK eller AS."}</p>
              </div>
              <div className="seg" role="group" aria-label="Logg inn eller opprett konto">
                <button type="button" aria-pressed={existing} className={existing ? "on" : ""}
                  disabled={busy} onClick={() => switchMode("in")}>Logg inn</button>
                <button type="button" aria-pressed={!existing} className={!existing ? "on" : ""}
                  disabled={busy} onClick={() => switchMode("up")}>Ny bruker</button>
              </div>
              <div>
                <label htmlFor="email">E-post</label>
                <div className="login-input">
                  <Mail aria-hidden size={19} />
                  <input id="email" type="email" autoComplete="email" placeholder="navn@firma.no" required
                    value={email} onChange={(e) => setEmail(e.target.value)} />
                </div>
              </div>
              <div>
                <label htmlFor="pw">Passord</label>
                <div className="login-input">
                  <LockKeyhole aria-hidden size={19} />
                  <input id="pw" type={shown ? "text" : "password"} required minLength={existing ? 1 : 12}
                    autoComplete={existing ? "current-password" : "new-password"} value={password}
                    aria-describedby={existing ? undefined : "length-hint"} onChange={(e) => setPassword(e.target.value)} />
                  <button type="button" className="ghost" aria-label={shown ? "Skjul passord" : "Vis passord"}
                    onClick={() => setShown(!shown)}>
                    {shown ? <EyeOff size={19} /> : <Eye size={19} />}
                  </button>
                </div>
                {!existing && <p id="length-hint" className="muted small">Minst 12 tegn.</p>}
              </div>
              <ErrorBox error={error} />
              {info && <Notice kind="ok">{info}</Notice>}
              <button className="primary block" type="submit" disabled={busy}>
                {busy ? (existing ? "Logger inn …" : "Oppretter konto …") : existing ? "Logg inn" : "Opprett konto"}
                <ArrowRight aria-hidden size={19} />
              </button>
            </form>
            <p className="login-safety muted small"><ShieldCheck size={18} aria-hidden /> Beskytt kontoen med tofaktorinnlogging.</p>
            <nav className="login-legal muted small" aria-label="Personvern og vilkår">
              <a href="/personvern">Personvern</a>
              <a href="/vilkar">Vilkår</a>
              <a href="/databehandleravtale">Databehandleravtale</a>
            </nav>
          </>
        )}
      </main>
    </div>
  );
}
