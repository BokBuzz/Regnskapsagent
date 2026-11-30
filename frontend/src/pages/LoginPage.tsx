import { useState, type FormEvent } from "react";
import { ShieldCheck } from "lucide-react";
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
    <header className="login-hero">
      <Logo size={26} />
      <h1>Ta bilde av kvitteringen. Bokbuzz gjør resten klart.</h1>
      <p className="lede">Regnskapsprogram for enkeltpersonforetak og aksjeselskap. KI-en foreslår konto og MVA, du kontrollerer og bokfører.</p>
      <div className="login-demo" aria-hidden>
        <div className="stub">
          <div className="stub-head">
            <span className="grow">
              <span className="stub-kicker">Rema 1000 Grünerløkka</span>
              <span className="stub-name">349,00 kr · konto 6800</span>
            </span>
            <span className="stub-when">B-114</span>
          </div>
          <ol className="steps-line">
            {["Sendt", "Lest", "Kontrollert", "Bokført"].map((l, i) => (
              <li key={l} className={i < 3 ? "done" : "now"}><span className="dot" />{l}</li>
            ))}
          </ol>
        </div>
      </div>
    </header>
  );

  if (auth.mode === "dev") {
    return (
      <div className="login">
        {hero}
        <main className="login-main stack">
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
      </div>
    );
  }

  return (
    <div className="login">
      {hero}
      <main className="login-main stack">
        <form className="card stack" onSubmit={submit}>
          <div className="seg login-seg" role="tablist" aria-label="Logg inn eller opprett konto">
            <button type="button" role="tab" aria-selected={mode === "in"} className={mode === "in" ? "on" : ""}
              onClick={() => { setMode("in"); setError(null); }}>Logg inn</button>
            <button type="button" role="tab" aria-selected={mode === "up"} className={mode === "up" ? "on" : ""}
              onClick={() => { setMode("up"); setError(null); }}>Ny bruker</button>
          </div>
          <div>
            <label htmlFor="email">E-postadresse</label>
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
        <p className="muted small row" style={{ gap: 8, flexWrap: "nowrap" }}>
          <ShieldCheck size={16} style={{ flex: "none" }} /> Data lagres i EU. Tofaktor-innlogging er påkrevd.
        </p>
        <p className="muted small legal-links">
          <a href="/personvern">Personvern</a><a href="/vilkar">Vilkår</a><a href="/databehandleravtale">Databehandleravtale</a>
        </p>
      </main>
    </div>
  );
}
