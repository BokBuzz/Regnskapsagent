import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { UserCheck } from "lucide-react";
import { ErrorBox, Loading, Logo, Notice } from "../components/ui";
import { useAuth } from "../lib/auth";
import { ROLE_HELP, ROLE_LABEL } from "../lib/roles";
import { useLoad } from "../lib/useLoad";

/** Lenken fra en invitasjon: viser hvem som inviterer og med hvilken rolle, og blir med på ett trykk. */
export default function AcceptInvitePage() {
  const { token = "" } = useParams();
  const { api } = useAuth();
  const navigate = useNavigate();
  const preview = useLoad(() => api.previewInvitation(token), [api, token]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = preview.data;

  async function accept() {
    setBusy(true); setError(null);
    try {
      const r = await api.acceptInvitation(token);
      navigate(`/c/${r.company_id}`, { replace: true });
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
          <div className="muted small" style={{ textTransform: "uppercase", letterSpacing: "0.14em" }}>Invitasjon</div>
          <h1 style={{ fontSize: "1.9rem", margin: 0 }}>Bli med i <em>{p.company_name}</em></h1>
          <p className="lede" style={{ margin: 0 }}>
            Du er invitert som <strong>{ROLE_LABEL[p.role]}</strong>. {p.role !== "support" && ROLE_HELP[p.role]}.
          </p>
          {p.status === "open" ? (
            <>
              <p className="muted small" style={{ margin: 0 }}>
                Invitasjonen gjelder {p.email}. Du må være logget inn med den adressen.
              </p>
              <ErrorBox error={error} />
              <button className="primary block" disabled={busy} onClick={() => void accept()}>
                <UserCheck size={18} /> Bli med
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
