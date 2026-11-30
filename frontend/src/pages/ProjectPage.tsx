import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Clock, FileText, Trash2 } from "lucide-react";
import { DateField } from "../components/DateField";
import { Amount, ErrorBox, Loading, Notice, PageHead, StatusBadge, YearSelect } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate, formatOre, todayIso } from "../lib/money";
import { formatHours, parseHours } from "../lib/time";
import { useLoad } from "../lib/useLoad";

/** Ett prosjekt: resultat fra hovedboken, timeføring og «Fakturer timer». */
export default function ProjectPage() {
  const { cid = "", pid = "" } = useParams();
  const { api } = useAuth();
  const navigate = useNavigate();
  const [year, setYear] = useState(new Date().getFullYear());
  const report = useLoad(() => api.projectReport(cid, pid, `${year}-01-01`, `${year}-12-31`), [api, cid, pid, year]);
  const entries = useLoad(() => api.timeEntries(cid, pid), [api, cid, pid]);
  const company = useLoad(() => api.company(cid), [api, cid]);
  const canPost = company.data?.role === "owner" || company.data?.role === "accountant";
  const [day, setDay] = useState(todayIso());
  const [hours, setHours] = useState("");
  const [desc, setDesc] = useState("");
  const [billable, setBillable] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const minutes = parseHours(hours);

  async function run(fn: () => Promise<unknown>) {
    setError(null); setBusy(true);
    try {
      await fn();
      await Promise.all([entries.reload(), report.reload()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function invoiceHours() {
    setError(null); setBusy(true);
    try {
      const inv = await api.invoiceHours(cid, pid);
      navigate(`/c/${cid}/faktura/${inv.invoice.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const r = report.data;
  const p = r?.project;
  const unbilled = r?.minutes.unbilled ?? 0;
  return (
    <div className="stack">
      <Link className="back" to={`/c/${cid}/prosjekter`}><ArrowLeft size={18} /> Prosjekter</Link>
      <PageHead eyebrow={p ? `Prosjekt ${p.number}` : "Prosjekt"} title={p ? <em>{p.name}</em> : " "}
        action={<YearSelect year={year} onChange={setYear} />} />
      <ErrorBox error={error ?? report.error} />
      {!r ? <Loading rows={3} /> : (
        <>
          <div className="tiles">
            <div className="tile"><div className="label">Inntekter</div><div className="value"><Amount ore={r.income_ore} /></div></div>
            <div className="tile"><div className="label">Kostnader</div><div className="value"><Amount ore={r.cost_ore} /></div></div>
            <div className="tile"><div className="label">Resultat</div><div className="value"><Amount ore={r.result_ore} /></div></div>
            <div className="tile"><div className="label">Timer</div><div className="value">{formatHours(r.minutes.total)}</div>
              <div className="label" style={{ marginTop: 6 }}>{formatHours(unbilled)} ufakturert</div></div>
          </div>

          {canPost && unbilled > 0 && (
            <section className="card stack-sm">
              <div className="spread">
                <span><strong>{formatHours(unbilled)}</strong> klar til fakturering
                  {p?.hourly_rate_ore ? ` · ${formatOre(Math.round((unbilled / 60) * p.hourly_rate_ore))} kr uten MVA` : ""}</span>
                <button className="primary" disabled={busy || !p?.customer_id || !p?.hourly_rate_ore}
                  onClick={() => void invoiceHours()}><FileText size={18} /> Fakturer timer</button>
              </div>
              {(!p?.customer_id || !p?.hourly_rate_ore) && (
                <Notice kind="warn">Prosjektet trenger kunde og timepris før timene kan faktureres.</Notice>
              )}
              <p className="muted small" style={{ margin: 0 }}>Du får et fakturautkast som du kontrollerer og utsteder selv.</p>
            </section>
          )}

          {(r.income.length > 0 || r.costs.length > 0) && (
            <section className="card" style={{ padding: 0 }}>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Konto</th><th className="right">Beløp</th></tr></thead>
                  <tbody>
                    {[...r.income, ...r.costs].map((a) => (
                      <tr key={a.account}><td><span className="acc-no">{a.account}</span>{a.name}</td>
                        <td className="right"><Amount ore={a.amount_ore} /></td></tr>
                    ))}
                    <tr className="total"><td>Resultat</td><td className="right"><Amount ore={r.result_ore} /></td></tr>
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {canPost && p?.status === "active" && (
        <section className="card stack">
          <h2><Clock size={18} style={{ verticalAlign: -3 }} /> Før timer</h2>
          <div className="form-grid">
            <div><DateField id="t-day" label="Dato" value={day} onChange={setDay} /></div>
            <div>
              <label htmlFor="t-hours">Timer</label>
              <input id="t-hours" inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="1,5 eller 1:30" />
            </div>
            <div style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="t-desc">Hva ble gjort?</label>
              <input id="t-desc" value={desc} maxLength={300} onChange={(e) => setDesc(e.target.value)} placeholder="Rørlegging bad" />
            </div>
            <label className="check" style={{ gridColumn: "1 / -1" }}>
              <input type="checkbox" checked={billable} onChange={(e) => setBillable(e.target.checked)} />
              <span>Fakturerbar</span>
            </label>
          </div>
          <button className="primary block" disabled={busy || minutes === null}
            onClick={() => void run(async () => {
              await api.addTime(cid, { project_id: pid, work_date: day, minutes: minutes!, description: desc.trim() || null, billable });
              setHours(""); setDesc("");
            })}>Lagre {minutes ? formatHours(minutes) : "timer"}</button>
        </section>
      )}

      <section className="card" style={{ padding: 0 }}>
        <h2 style={{ padding: "16px 18px 0" }}>Timeliste</h2>
        {entries.loading ? <Loading rows={2} /> : (entries.data ?? []).length === 0 ? (
          <p className="muted" style={{ padding: "0 18px 16px" }}>Ingen timer ført ennå.</p>
        ) : (
          <div className="list" style={{ padding: "0 18px" }}>
            {entries.data!.map((e) => (
              <div key={e.id} className="item">
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="title" style={{ display: "block", fontSize: "1.05rem" }}>{e.description ?? "Arbeid"}</span>
                  <span className="sub" style={{ display: "block" }}>
                    {formatDate(e.work_date)}{e.user_email ? ` · ${e.user_email}` : ""}
                  </span>
                </span>
                <span className="num" style={{ flex: "none" }}>{formatHours(e.minutes)}</span>
                {e.invoice_id ? (
                  <Link to={`/c/${cid}/faktura/${e.invoice_id}`}><StatusBadge tone="ok">
                    {e.invoice_number ? `Faktura ${e.invoice_number}` : "På utkast"}</StatusBadge></Link>
                ) : !e.billable ? <StatusBadge tone="neutral">Ikke fakturerbar</StatusBadge>
                  : <StatusBadge tone="info">Ufakturert</StatusBadge>}
                {canPost && !e.invoice_id && (
                  <button className="icon" aria-label="Slett timeføring" title="Slett"
                    onClick={() => void run(() => api.deleteTime(cid, e.id))}><Trash2 size={18} /></button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
