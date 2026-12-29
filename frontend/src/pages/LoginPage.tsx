import { useState, type FormEvent } from "react";
import { Camera, CheckCheck, ShieldCheck, Sparkles } from "lucide-react";
import { ErrorBox, Logo, Notice } from "../components/ui";
import { useAuth } from "../lib/auth";

export default function LoginPage() {
  const auth = useAuth();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === "in") await auth.signIn(email, password);
      else setInfo((await auth.signUp(email, password)) || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const hero = (
    <header className="hero">
      <div className="stack">
        <Logo />
        <h1 style={{ marginTop: 40 }}>Ditt regnskap.<br /><em>Din kontroll.</em></h1>
        <p className="lede">For deg som driver ENK eller AS.</p>
        <p className="lede">Ta bilde av bilaget. Du får et forslag og velger selv hva som bokføres.</p>
        <div className="dusk-card">
          <span className="mono">Eksempel · Bilag B1 · 625,00 kr</span>
          <span className="serif">Kvittering.<br /><em>Bokført.</em></span>
        </div>
      </div>
    </header>
  );

  if (auth.mode === "dev") {
    return (
      <>
        {hero}
        <main className="narrow stack">
          <div className="card stack">
            <Notice kind="warn">Lokal modus. Lag et token med <code>python -m bokbuzz.devtoken</code>.</Notice>
            <div>
              <label htmlFor="tok">Utviklertoken</label>
              <textarea id="tok" rows={4} value={token} onChange={(e) => setToken(e.target.value)} />
            </div>
            <button className="primary block" disabled={!token.trim()} onClick={() => auth.devSignIn(token)}>
              Logg inn
            </button>
          </div>
        </main>
      </>
    );
  }

  return (
    <div className="login-layout">
      {hero}
      <main className="narrow stack">
        <form className="card stack" onSubmit={submit}>
          <div className="seg login-seg" role="group" aria-label="Logg inn eller opprett konto">
            <button type="button" aria-pressed={mode === "in"} className={mode === "in" ? "on" : ""}
              onClick={() => { setMode("in"); setError(null); }}>Logg inn</button>
            <button type="button" aria-pressed={mode === "up"} className={mode === "up" ? "on" : ""}
              onClick={() => { setMode("up"); setError(null); }}>Ny bruker</button>
          </div>
          <h2>{mode === "in" ? <>Logg <em>inn</em></> : <>Opprett <em>konto</em></>}</h2>
          <div>
            <label htmlFor="email">E-post</label>
            <input id="email" type="email" autoComplete="email" placeholder="navn@firma.no" required value={email}
              onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="pw">Passord</label>
            <input id="pw" type="password" required minLength={mode === "up" ? 12 : 1}
              autoComplete={mode === "in" ? "current-password" : "new-password"} value={password}
              onChange={(e) => setPassword(e.target.value)} />
            {mode === "up" && <p className="muted small" style={{ marginTop: 6 }}>Minst 12 tegn.</p>}
          </div>
          <ErrorBox error={error} />
          {info && <Notice kind="ok">{info}</Notice>}
          <button className="primary block" type="submit" disabled={busy}>
            {mode === "in" ? "Logg inn" : "Opprett konto"}
          </button>
        </form>
        <div className="steps">
          <div className="step"><b>1</b><span className="grow">Ta bilde av kvitteringen</span><Camera size={20} /></div>
          <div className="step"><b>2</b><span className="grow">KI-en foreslår konto og MVA</span><Sparkles size={20} /></div>
          <div className="step"><b>3</b><span className="grow">Du kontrollerer og bokfører</span><CheckCheck size={20} /></div>
        </div>
        <p className="muted small row" style={{ gap: 8 }}>
          <ShieldCheck size={16} /> Beskytt kontoen din med tofaktorinnlogging.
        </p>
        <p className="muted small legal-links">
          <a href="/personvern">Personvern</a> · <a href="/vilkar">Vilkår</a> · <a href="/databehandleravtale">Databehandleravtale</a>
        </p>
      </main>
    </div>
  );
}
