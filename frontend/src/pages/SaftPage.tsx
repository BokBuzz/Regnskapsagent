import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Download } from "lucide-react";
import { useToast } from "../components/Toast";
import { Amount, ErrorBox, Loading, Notice, PageHead, YearSelect } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, monthLong } from "../lib/money";
import { useLoad } from "../lib/useLoad";
import { saveBlob } from "./PayrollPage";

const MONTH_NUMBERS = Array.from({ length: 12 }, (_, i) => i + 1);

/** SAF-T Financial: revisjonsfilen Skatteetaten kan be om. Bare lesing fra hovedboken. */
export default function SaftPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const toast = useToast();
  const [year, setYear] = useState(new Date().getFullYear());
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(12);
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { data: s, error: loadError, loading } = useLoad(() => api.saftSummary(cid, year, from, to), [api, cid, year, from, to]);
  const contactOk = /\S+\s+\S+/.test(contact.trim());
  const blocking = s?.checks.some((c) => c.severity === "error");

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const blob = await api.saftXml(cid, year, from, to, contact.trim());
      await saveBlob(blob, `SAF-T_${year}_${String(from).padStart(2, "0")}-${String(to).padStart(2, "0")}.xml`);
      toast("SAF-T-filen er lastet ned", "ok");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <Link to={`/c/${cid}/rapport`} className="back"><ArrowLeft size={16} /> Regnskap</Link>
      <PageHead eyebrow="Revisjonsfil" title={<>SAF-T <em>regnskap</em></>}
        action={<YearSelect year={year} onChange={setYear} />} />
      <Notice>SAF-T er en standard fil med hele regnskapet: kontoplan, saldoer, kunder, MVA-koder og alle
        bilag. Du sender den bare når Skatteetaten ber om det, eller når regnskapet flyttes til et annet system.
        Filen følger versjon 1.40, som gjelder fra 2027 og kan brukes allerede nå.</Notice>

      <section className="card form-grid">
        <div>
          <label htmlFor="m-from">Fra måned</label>
          <select id="m-from" value={from} onChange={(e) => { const v = Number(e.target.value); setFrom(v); if (v > to) setTo(v); }}>
            {MONTH_NUMBERS.map((m) => <option key={m} value={m}>{monthLong(m)}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="m-to">Til måned</label>
          <select id="m-to" value={to} onChange={(e) => { const v = Number(e.target.value); setTo(v); if (v < from) setFrom(v); }}>
            {MONTH_NUMBERS.map((m) => <option key={m} value={m}>{monthLong(m)}</option>)}
          </select>
        </div>
      </section>

      <ErrorBox error={loadError} />
      {loading || !s ? (!loadError && <Loading rows={3} />) : (
        <>
          <div className="kpis">
            <div className="kpi"><span className="label">Bilag</span><span className="amt lg">{s.transactions}</span>
              <span className="muted small">{s.lines} linjer</span></div>
            <div className="kpi"><span className="label">Kontoer</span><span className="amt lg">{s.accounts}</span>
              <span className="muted small">{s.customers} kunder</span></div>
            <div className="kpi"><span className="label">Sum debet = kredit</span>
              <Amount ore={s.total_debit_ore} size="lg" kr />
              <span className="muted small">{formatDate(s.from)}–{formatDate(s.to)}</span></div>
          </div>
          {s.checks.map((c) => (
            <Notice key={c.message} kind={c.severity === "info" ? "info" : "warn"}>{c.message}</Notice>
          ))}
          <section className="card stack">
            <div>
              <label htmlFor="contact">Kontaktperson i selskapet</label>
              <input id="contact" autoComplete="name" placeholder="Fornavn Etternavn" value={contact}
                onChange={(e) => setContact(e.target.value)} />
              <div className="muted small" style={{ marginTop: 6 }}>Skal stå i filen. Lagres ikke.</div>
            </div>
            <ErrorBox error={error} />
            <div><button className="primary" disabled={!contactOk || busy || blocking} onClick={() => void download()}>
              {busy ? <>Lager fil …</> : <><Download size={16} /> Last ned SAF-T (XML)</>}</button></div>
            <p className="muted small" style={{ margin: 0 }}>Filen kontrolleres mot
              Skatteetatens skjema i våre tester. Grupperingskodene bør likevel sjekkes av regnskapsfører før første levering.</p>
          </section>
        </>
      )}
    </div>
  );
}
