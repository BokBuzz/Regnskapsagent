import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Briefcase } from "lucide-react";
import { ErrorBox, Loading, Logo, Notice } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";
import { TERMS_VERSION } from "./LegalPage";

/** Lenken fra en invitasjon til et regnskapskontor. */
export default function AcceptFirmInvitePage() {
  const { token = "" } = useParams();
  const { api } = useAuth();
  const navigate = useNavigate();
  const preview = useLoad(() => api.previewFirmInvitation(token), [api, token]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const p = preview.data;

  async function accept() {
    setBusy(true); setError(null);
    try {
      const r = await api.acceptFirmInvitation(token, TERMS_VERSION);
      navigate(`/kontor/${r.firm_id}`, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  return (
    <main className="narrow stack">
      <Logo />
      {preview.loading ? <Loading rows={2} /> : !p ? (
        <ErrorBox error={preview.error ?? "Fant ikke invitasjonen"} />
      ) : (
        <section className="card stack" style={{ marginTop: 28 }}>
          <div className="muted small" style={{ textTransform: "uppercase", letterSpacing: "0.14em" }}>Regnskapskontor</div>
          <h1 style={{ fontSize: "1.9rem", margin: 0 }}>Bli med i <em>{p.firm_name}</em></h1>
          <p className="lede" style={{ margin: 0 }}>
            {p.role === "admin"
              ? "Du blir admin: du fører for alle kontorets kunder og styrer hvem som er ansatt."
              : "Du blir regnskapsfører for alle kontorets kunder."}
          </p>
          {p.status === "open" ? (
            <>
              <p className="muted small" style={{ margin: 0 }}>
                Invitasjonen gjelder {p.email}. Du må være logget inn med den adressen.
              </p>
              <label className="check confirm">
                <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
                <span>
                  Jeg godtar <a href="/vilkar" target="_blank" rel="noreferrer">vilkårene</a> og{" "}
                  <a href="/databehandleravtale" target="_blank" rel="noreferrer">databehandleravtalen</a> på vegne av
                  kontoret.
                </span>
              </label>
              <ErrorBox error={error} />
              <button className="primary block" disabled={busy || !terms} onClick={() => void accept()}>
                <Briefcase size={18} /> Bli med i kontoret
              </button>
            </>
          ) : (
            <Notice kind="warn">
              {p.status === "accepted" ? "Invitasjonen er allerede brukt."
                : p.status === "expired" ? "Invitasjonen er utløpt. Be om en ny lenke."
                : "Invitasjonen er trukket tilbake."}
            </Notice>
          )}
          <Link to="/" className="button ghost block">Til mine regnskap</Link>
        </section>
      )}
    </main>
  );
}
