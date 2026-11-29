import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useToast } from "../components/Toast";
import { ErrorBox, Loading, PageHead } from "../components/ui";
import type { InvoiceSettings } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";

const EMPTY: InvoiceSettings = { bank_account: "", due_days: 14, email: null, phone: null, address_line: null,
  postcode: null, city: null, footer_note: null };

/** Kontonummer og avsenderinfo som står på fakturaen. */
export default function InvoiceSettingsPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { data, error: loadError, loading } = useLoad(() => api.invoiceSettings(cid), [api, cid]);
  const [f, setF] = useState<InvoiceSettings>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (data) setF(data); }, [data]);
  const set = (patch: Partial<InvoiceSettings>) => setF((x) => ({ ...x, ...patch }));
  const txt = (v: string) => v.trim() || null;

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.saveInvoiceSettings(cid, f);
      toast("Fakturainnstillingene er lagret", "ok");
      navigate(`/c/${cid}/faktura`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading rows={4} />;
  return (
    <div className="stack">
      <Link to={`/c/${cid}/faktura`} className="back"><ArrowLeft size={16} /> Fakturaer</Link>
      <PageHead eyebrow="Faktura" title={<>Fakturainn<em>stillinger</em></>} />
      <ErrorBox error={loadError} />
      <section className="card form-grid">
        <div>
          <label htmlFor="s-acc">Kontonummer for innbetaling</label>
          <input id="s-acc" inputMode="numeric" className="num" placeholder="11 siffer" value={f.bank_account}
            aria-invalid={f.bank_account.length > 0 && f.bank_account.length !== 11}
            onChange={(e) => set({ bank_account: e.target.value.replace(/\D/g, "").slice(0, 11) })} />
        </div>
        <div>
          <label htmlFor="s-due">Betalingsfrist (dager)</label>
          <input id="s-due" inputMode="numeric" className="num" value={String(f.due_days)}
            onChange={(e) => set({ due_days: Math.min(120, Number(e.target.value.replace(/\D/g, "") || 0)) })} />
        </div>
        <div>
          <label htmlFor="s-email">E-post</label>
          <input id="s-email" type="email" value={f.email ?? ""} onChange={(e) => set({ email: txt(e.target.value) })} />
        </div>
        <div>
          <label htmlFor="s-phone">Telefon</label>
          <input id="s-phone" inputMode="tel" value={f.phone ?? ""} onChange={(e) => set({ phone: txt(e.target.value) })} />
        </div>
        <div className="span-2">
          <label htmlFor="s-addr">Adresse</label>
          <input id="s-addr" value={f.address_line ?? ""} onChange={(e) => set({ address_line: txt(e.target.value) })} />
        </div>
        <div>
          <label htmlFor="s-post">Postnr</label>
          <input id="s-post" inputMode="numeric" maxLength={4} value={f.postcode ?? ""}
            onChange={(e) => set({ postcode: e.target.value.replace(/\D/g, "").slice(0, 4) || null })} />
        </div>
        <div>
          <label htmlFor="s-city">Poststed</label>
          <input id="s-city" value={f.city ?? ""} onChange={(e) => set({ city: txt(e.target.value) })} />
        </div>
        <div className="span-2">
          <label htmlFor="s-foot">Tekst nederst på fakturaen (valgfritt)</label>
          <textarea id="s-foot" rows={2} maxLength={500} value={f.footer_note ?? ""}
            onChange={(e) => set({ footer_note: txt(e.target.value) })} placeholder="F.eks. Takk for handelen!" />
        </div>
      </section>
      <ErrorBox error={error} />
      <div><button className="primary" disabled={busy || f.bank_account.length !== 11} onClick={() => void save()}>
        {busy ? "Lagrer …" : "Lagre"}</button></div>
    </div>
  );
}
