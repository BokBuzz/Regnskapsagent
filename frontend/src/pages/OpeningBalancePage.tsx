import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Plus, Scale, Trash2 } from "lucide-react";
import { useToast } from "../components/Toast";
import { Amount, ErrorBox, Loading, Notice, PageHead, StatusBadge, YearSelect } from "../components/ui";
import type { OpeningLine } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatOre, oreToInput, parseKroner } from "../lib/money";
import { useLoad } from "../lib/useLoad";

interface Row { key: number; account: string; debit: string; credit: string }
let nextKey = 1;
const blank = (account = ""): Row => ({ key: nextKey++, account, debit: "", credit: "" });

/** Signert øre fra én rad: debet positivt, kredit negativt. null hvis ugyldig. */
export function rowAmount(r: { debit: string; credit: string }): number | null {
  const d = r.debit.trim() ? parseKroner(r.debit) : 0;
  const c = r.credit.trim() ? parseKroner(r.credit) : 0;
  if (d === null || c === null || d < 0 || c < 0) return null;
  return d - c;
}

/**
 * Inngående balanse: saldoene fra forrige system ved starten av året.
 * Bokføres som ett bilag i serie IB datert 1. januar, etter kontroll og bekreftelse.
 */
export default function OpeningBalancePage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const toast = useToast();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, loading, reload } = useLoad(() => api.openingBalance(cid, year), [api, cid, year]);
  const [rows, setRows] = useState<Row[]>([]);
  const [preview, setPreview] = useState<{ hash: string; lines: OpeningLine[] } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setRows([blank("1920"), blank(), blank(data?.equity_account ?? "2050")]);
    setPreview(null);
    setConfirmed(false);
  }, [data]);

  const amounts = rows.map(rowAmount);
  const debit = amounts.reduce<number>((s, a) => s + (a && a > 0 ? a : 0), 0);
  const credit = amounts.reduce<number>((s, a) => s + (a && a < 0 ? -a : 0), 0);
  const diff = debit - credit;
  const equity = data?.equity_account ?? "2050";

  const setRow = (key: number, patch: Partial<Row>) => {
    setPreview(null);
    setConfirmed(false);
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  function balanceToEquity() {
    if (diff === 0) return;
    const existing = rows.find((r) => r.account === equity);
    const current = existing ? rowAmount(existing) ?? 0 : 0;
    const next = current - diff;
    const patch = { debit: next > 0 ? oreToInput(next) : "", credit: next < 0 ? oreToInput(-next) : "" };
    if (existing) setRow(existing.key, patch);
    else setRows((rs) => [...rs, { ...blank(equity), ...patch }]);
  }

  function lines(): OpeningLine[] | null {
    const out: OpeningLine[] = [];
    for (const [i, r] of rows.entries()) {
      const a = amounts[i];
      if (a === null) { setFormError(`Rad ${i + 1}: beløpet er ugyldig`); return null; }
      if (!a) continue;
      if (!r.account) { setFormError(`Rad ${i + 1}: velg konto`); return null; }
      out.push({ account: r.account, amount_ore: a });
    }
    return out;
  }

  async function check() {
    setFormError(null);
    const ls = lines();
    if (!ls) return;
    setBusy(true);
    try {
      const p = await api.previewOpeningBalance(cid, year, ls);
      setPreview({ hash: p.content_hash, lines: ls });
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function post() {
    if (!preview) return;
    setBusy(true);
    setFormError(null);
    try {
      await api.postOpeningBalance(cid, year, preview.lines, preview.hash);
      toast("Inngående balanse er bokført", "ok");
      await reload();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const accounts = data?.accounts ?? [];
  const name = (n: string) => accounts.find((a) => a.number === n)?.name ?? "";

  return (
    <div className="stack">
      <Link to={`/c/${cid}/rapport`} className="back"><ArrowLeft size={16} /> Regnskap</Link>
      <PageHead eyebrow={`Per 1. januar ${year}`} title={<>Inngående <em>balanse</em></>}
        action={<YearSelect year={year} onChange={setYear} />} />
      <ErrorBox error={error} />
      {loading || !data ? (!error && <Loading rows={4} />) : data.voucher ? (
        <section className="card stack">
          <div className="spread">
            <h2 className="h3">Bokført som {data.voucher.series}{data.voucher.number}</h2>
            <StatusBadge tone="ok">Bokført</StatusBadge>
          </div>
          <table className="dt">
            <thead><tr><th>Konto</th><th className="right">Debet</th><th className="right">Kredit</th></tr></thead>
            <tbody>
              {data.lines.map((l) => (
                <tr key={l.account}>
                  <td><span className="acc-no">{l.account}</span>{l.name}</td>
                  <td className="right">{l.amount_ore > 0 ? <Amount ore={l.amount_ore} /> : ""}</td>
                  <td className="right">{l.amount_ore < 0 ? <Amount ore={-l.amount_ore} /> : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small" style={{ margin: 0 }}>Er noe feil? Åpne <Link to={`/c/${cid}/bilag/${data.voucher.id}`}>bilaget</Link>,
            reverser det og legg inn balansen på nytt.</p>
        </section>
      ) : (
        <>
          <Notice>Bruk dette når du flytter regnskapet fra et annet system. Skriv inn saldoene fra forrige
            års balanse (eller fra regnskapsføreren) per 31.12.{year - 1}. Eiendeler står normalt i debet,
            gjeld og egenkapital i kredit.</Notice>
          {!data.period_open && <Notice kind="warn">Januar {year} er ikke åpen for bokføring.</Notice>}
          <section className="card stack">
            {rows.map((r, i) => (
              <div key={r.key} className="ob-row">
                <div className="ob-acc">
                  <label htmlFor={`a-${r.key}`}>Konto</label>
                  <select id={`a-${r.key}`} value={r.account} onChange={(e) => setRow(r.key, { account: e.target.value })}>
                    <option value="">Velg konto …</option>
                    <optgroup label="Eiendeler">
                      {accounts.filter((a) => a.number < "2000").map((a) =>
                        <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}
                    </optgroup>
                    <optgroup label="Egenkapital og gjeld">
                      {accounts.filter((a) => a.number >= "2000").map((a) =>
                        <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}
                    </optgroup>
                  </select>
                </div>
                <div>
                  <label htmlFor={`d-${r.key}`}>Debet</label>
                  <input id={`d-${r.key}`} inputMode="decimal" className="num right" placeholder="0,00" value={r.debit}
                    aria-invalid={r.debit !== "" && parseKroner(r.debit) === null}
                    onChange={(e) => setRow(r.key, { debit: e.target.value, credit: e.target.value ? "" : r.credit })} />
                </div>
                <div>
                  <label htmlFor={`c-${r.key}`}>Kredit</label>
                  <input id={`c-${r.key}`} inputMode="decimal" className="num right" placeholder="0,00" value={r.credit}
                    aria-invalid={r.credit !== "" && parseKroner(r.credit) === null}
                    onChange={(e) => setRow(r.key, { credit: e.target.value, debit: e.target.value ? "" : r.debit })} />
                </div>
                <button className="ghost icon" aria-label={`Fjern rad ${i + 1}`} disabled={rows.length <= 2}
                  onClick={() => { setPreview(null); setRows((rs) => rs.filter((x) => x.key !== r.key)); }}>
                  <Trash2 size={16} /></button>
              </div>
            ))}
            <div className="row">
              <button className="ghost" onClick={() => setRows((rs) => [...rs, blank()])}><Plus size={16} /> Legg til konto</button>
              {diff !== 0 && (
                <button className="ghost" onClick={balanceToEquity}><Scale size={16} /> Før differansen på {equity}</button>
              )}
            </div>
            <div className="inv-totals">
              <div><span>Sum debet</span><Amount ore={debit} /></div>
              <div><span>Sum kredit</span><Amount ore={credit} /></div>
              <div className="grand"><span>Differanse</span>
                {diff !== 0 ? <Amount ore={diff} /> : debit > 0 ? <StatusBadge tone="ok">Går opp</StatusBadge> : <Amount ore={0} />}</div>
            </div>
          </section>

          {preview ? (
            <section className="card stack">
              <label className="check confirm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>Bokfør inngående balanse per 1.1.{year} med {preview.lines.length} kontoer og
                  {" "}{formatOre(debit)} kr i debet og kredit. {preview.lines.some((l) => l.account === equity)
                    ? `Egenkapital (${equity} ${name(equity)}) er med.` : ""}</span>
              </label>
              <ErrorBox error={formError} />
              <div><button className="primary" disabled={!confirmed || busy} onClick={() => void post()}>
                {busy ? "Bokfører …" : "Bokfør inngående balanse"}</button></div>
            </section>
          ) : (
            <>
              <ErrorBox error={formError} />
              <div><button className="primary" disabled={busy || diff !== 0 || debit === 0 || !data.period_open}
                onClick={() => void check()}>Kontroller</button></div>
            </>
          )}
        </>
      )}
    </div>
  );
}
