import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, ChevronRight, FileText, LifeBuoy, LogOut, ShieldCheck, Trash2 } from "lucide-react";
import { ErrorBox, Logo, Notice } from "../components/ui";
import { useAuth } from "../lib/auth";
import { isNativeApp, platform } from "../lib/native";
import { useLoad } from "../lib/useLoad";

/** Min konto: logg ut, vilkår og personvern, og sletting av kontoen (krav fra App Store og Google Play). */
export default function AccountPage() {
  const { api, signOut } = useAuth();
  const nav = useNavigate();
  const me = useLoad(() => api.me(), [api]);
  const [deleting, setDeleting] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const email = me.data?.email ?? "";

  async function remove() {
    setBusy(true); setError(null);
    try {
      await api.deleteAccount(typed);
      await signOut();
      nav("/", { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <main className="narrow stack">
      <div className="spread">
        <Link to="/" className="back-link"><ArrowLeft size={18} /> Tilbake</Link>
        <Logo />
      </div>
      <div>
        <div className="muted small eyebrow-line">Min konto</div>
        <h1>{email ? <span className="account-email">{email}</span> : <>Min <em>konto</em></>}</h1>
      </div>
      <ErrorBox error={me.error} />

      <div className="card list">
        <Link className="item" to="/personvern"><ShieldCheck size={20} /><span className="grow title">Personvern</span><ChevronRight className="chev" size={20} /></Link>
        <Link className="item" to="/vilkar"><FileText size={20} /><span className="grow title">Vilkår for bruk</span><ChevronRight className="chev" size={20} /></Link>
        <Link className="item" to="/databehandleravtale"><FileText size={20} /><span className="grow title">Databehandleravtale</span><ChevronRight className="chev" size={20} /></Link>
        <Link className="item" to="/support"><LifeBuoy size={20} /><span className="grow title">Kontakt og hjelp</span><ChevronRight className="chev" size={20} /></Link>
      </div>

      <button className="block" onClick={() => void signOut()}><LogOut size={18} /> Logg ut</button>

      <section className="card stack-sm danger-zone">
        <h2 className="h3">Slett kontoen</h2>
        <p className="muted small" style={{ margin: 0 }}>Du mister tilgangen med en gang. Vi behandler
          sletting av innloggingen separat. Regnskap og bilag blir hos virksomheten.</p>
        <p className="muted small">Er du eneste eier av et regnskap med data, må en ny eier godta
          invitasjonen først. Ved avslutning av virksomheten kan du <Link to="/support">be om hjelp
          med arkivering og sletting</Link>.</p>
        {!deleting ? (
          <div><button className="danger" onClick={() => setDeleting(true)}><Trash2 size={18} /> Slett kontoen min</button></div>
        ) : (
          <>
            <div>
              <label htmlFor="confirm-email">Skriv e-postadressen din for å bekrefte</label>
              <input id="confirm-email" type="email" autoComplete="off" value={typed} placeholder={email}
                onChange={(e) => setTyped(e.target.value)} />
            </div>
            <ErrorBox error={error} />
            <div className="row" style={{ gap: 8 }}>
              <button className="danger solid" disabled={busy || typed.trim().toLowerCase() !== email.toLowerCase()}
                onClick={() => void remove()}>{busy ? "Sletter …" : "Slett for godt"}</button>
              <button className="ghost" onClick={() => { setDeleting(false); setTyped(""); setError(null); }}>Avbryt</button>
            </div>
          </>
        )}
      </section>
      {isNativeApp() && <Notice>Bokbuzz-appen for {platform() === "ios" ? "iPhone" : "Android"}.</Notice>}
    </main>
  );
}
