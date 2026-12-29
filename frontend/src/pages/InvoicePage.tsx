import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, BookCheck, Banknote, FileCode2, Pencil, Printer, Send, Undo2 } from "lucide-react";
import { DateField } from "../components/DateField";
import { useToast } from "../components/Toast";
import { Amount, ErrorBox, Loading, Notice } from "../components/ui";
import type { InvoiceSummary } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatBankAccount, formatKid, formatOrgnr, vatShort } from "../lib/invoice";
import { formatDate, formatOre, formatQuantity, oreToInput, parseKroner, todayIso } from "../lib/money";
import { useLoad } from "../lib/useLoad";
import { InvoiceStatusBadge } from "./InvoicesPage";

type Panel = null | "pay" | "credit";

export default function InvoicePage() {
  const { cid = "", iid = "" } = useParams();
  const { api } = useAuth();
  const toast = useToast();
  const { data: s, error: loadError, reload } = useLoad(() => api.invoice(cid, iid), [api, cid, iid]);
  const [panel, setPanel] = useState<Panel>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(todayIso());
  const [payAccount, setPayAccount] = useState<"1920" | "1900">("1920");
  const [reason, setReason] = useState("");

  if (!s) return loadError ? <ErrorBox error={loadError} /> : <Loading rows={6} />;
  const inv = s.invoice;
  const isDraft = inv.status === "draft";
  const isCredit = inv.kind === "credit_note";
  const blocking = s.warnings.filter((w) => w.blocking);
  const open = ["unpaid", "overdue", "partly_paid"].includes(s.status);

  async function downloadEhf() {
    setError(null);
    try {
      const blob = await api.invoiceEhf(cid, iid);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ehf-${isCredit ? "kreditnota" : "faktura"}-${inv.number}.xml`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function run(fn: () => Promise<InvoiceSummary>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      toast(done, "ok");
      setPanel(null);
      setConfirmed(false);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  function openPanel(p: Panel) {
    setPanel(p);
    setConfirmed(false);
    setError(null);
    if (p === "pay") setPayAmount(oreToInput(s!.outstanding_ore));
  }

  const payOre = parseKroner(payAmount);

  return (
    <div className="stack">
      <div className="spread no-print">
        <Link to={`/c/${cid}/faktura`} className="back" style={{ margin: 0 }}><ArrowLeft size={16} /> Fakturaer</Link>
        <InvoiceStatusBadge status={s.status} />
      </div>

      <div className="no-print stack">
        {isDraft ? (
          <>
            {s.warnings.map((w) => <Notice key={w.code} kind="warn">{w.message}{w.code === "settings_missing" &&
              <> <Link to={`/c/${cid}/faktura/innstillinger`}>Åpne innstillinger</Link></>}</Notice>)}
            <section className="card stack">
              <div className="spread">
                <div>
                  <h2 className="h3">Klar til å sende?</h2>
                  <p className="muted small" style={{ margin: 0 }}>Kontroller forhåndsvisningen under. Når du utsteder får fakturaen
                    nummer og KID, og den bokføres som salg og kundefordring.</p>
                </div>
                <Link to="rediger" className="button ghost"><Pencil size={16} /> Rediger</Link>
              </div>
              <label className="check confirm">
                <input type="checkbox" checked={confirmed} disabled={!!blocking.length}
                  onChange={(e) => setConfirmed(e.target.checked)} />
                <span>Jeg har kontrollert kunde, linjer og beløp ({formatOre(s.totals.gross_ore)} kr). Jeg forstår at
                  fakturaen ikke kan endres etterpå, bare krediteres.</span>
              </label>
              <div><button className="primary" disabled={!confirmed || busy || !!blocking.length}
                onClick={() => void run(() => api.issueInvoice(cid, iid, s.content_hash), "Fakturaen er utstedt og bokført")}>
                <Send size={16} /> {busy ? "Utsteder …" : "Utsted faktura"}</button></div>
            </section>
          </>
        ) : (
          <div className="links">
            <button className="ghost" onClick={() => window.print()}><Printer size={16} /> Skriv ut / lagre PDF</button>
            <button className="ghost" onClick={() => void downloadEhf()}><FileCode2 size={16} /> Last ned EHF</button>
            {open && <button className="ghost" onClick={() => openPanel("pay")}><Banknote size={16} /> Registrer innbetaling</button>}
            {!isCredit && !s.credit_note && <button className="ghost" onClick={() => openPanel("credit")}><Undo2 size={16} /> Krediter</button>}
            {inv.voucher_id && <Link className="button ghost" to={`/c/${cid}/bilag/${inv.voucher_id}`}><BookCheck size={16} /> Se bilaget</Link>}
          </div>
        )}

        {!isCredit && s.paid_ore > 0 && (s.credit_note || panel === "credit") && (
          <Notice>
            Kunden har allerede betalt <Amount ore={s.paid_ore} />. Kreditering utbetaler ingen penger.
            Sjekk kundens saldo og avstem en eventuell tilbakebetaling mot banken.
          </Notice>
        )}
        {s.credit_note && (
          <Notice>Fakturaen er kreditert med <Link to={`/c/${cid}/faktura/${s.credit_note.id}`}>kreditnota {s.credit_note.number}</Link>.</Notice>
        )}
        {s.credits && (
          <Notice>Denne kreditnotaen opphever <Link to={`/c/${cid}/faktura/${s.credits.id}`}>faktura {s.credits.number}</Link>.</Notice>
        )}

        {panel === "pay" && (
          <section className="card stack">
            <h2 className="h3">Registrer innbetaling</h2>
            <p className="muted small" style={{ margin: 0 }}>Bruk dette når kunden har betalt uten KID eller kontant. Betalinger med KID
              kjennes igjen automatisk når du laster inn kontoutskrift.</p>
            <div className="form-grid">
              <div>
                <label htmlFor="pay-amt">Beløp</label>
                <input id="pay-amt" inputMode="decimal" className="num right" value={payAmount}
                  aria-invalid={payOre === null || payOre <= 0} onChange={(e) => setPayAmount(e.target.value)} />
              </div>
              <div><DateField label="Betalt dato" value={payDate} onChange={setPayDate} required /></div>
              <div className="span-2">
                <label htmlFor="pay-acc">Betalt til</label>
                <select id="pay-acc" value={payAccount} onChange={(e) => setPayAccount(e.target.value as "1920" | "1900")}>
                  <option value="1920">Bankkonto (1920)</option>
                  <option value="1900">Kontanter (1900)</option>
                </select>
              </div>
            </div>
            <label className="check confirm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>Bokfør innbetaling på {payOre ? formatOre(payOre) : "–"} kr mot kundefordringen.</span>
            </label>
            <div className="row">
              <button className="primary" disabled={!confirmed || busy || !payOre || payOre <= 0}
                onClick={() => void run(() => api.registerPayment(cid, iid, payOre!, payDate, payAccount), "Innbetalingen er bokført")}>
                Bokfør innbetaling</button>
              <button className="ghost" onClick={() => setPanel(null)}>Avbryt</button>
            </div>
          </section>
        )}

        {panel === "credit" && (
          <section className="card stack">
            <h2 className="h3">Krediter faktura {inv.number}</h2>
            <p className="muted small" style={{ margin: 0 }}>Det lages en kreditnota på hele beløpet som opphever fakturaen i
              regnskapet. Fakturaen selv blir stående uendret, slik loven krever.</p>
            <div>
              <label htmlFor="reason">Årsak</label>
              <textarea id="reason" rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)}
                placeholder="F.eks. feil beløp, kunden avbestilte" />
            </div>
            <label className="check confirm">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>Lag og bokfør kreditnota på {formatOre(s.totals.gross_ore)} kr.</span>
            </label>
            <div className="row">
              <button className="primary danger solid" disabled={!confirmed || busy || reason.trim().length < 3}
                onClick={() => void run(() => api.creditInvoice(cid, iid, reason.trim()), "Kreditnotaen er laget og bokført")}>
                Lag kreditnota</button>
              <button className="ghost" onClick={() => setPanel(null)}>Avbryt</button>
            </div>
          </section>
        )}
        <ErrorBox error={error} />
      </div>

      <InvoiceDocument s={s} />

      {s.payments.length > 0 && (
        <section className="card no-print">
          <h2 className="h3">Innbetalinger</h2>
          <table className="dt">
            <tbody>
              {s.payments.map((p) => (
                <tr key={p.id}>
                  <td className="num">{formatDate(p.paid_date)}</td>
                  <td>{p.method === "bank_kid" ? "Bank, KID" : "Registrert manuelt"} · bilag {p.series}{p.voucher_number}{p.reversed && " · reversert, teller ikke"}</td>
                  <td className="right">{p.reversed ? <s><Amount ore={p.amount_ore} /></s> : <Amount ore={p.amount_ore} />}</td>
                </tr>
              ))}
              <tr><td /><td className="muted">Utestående</td><td className="right"><Amount ore={s.outstanding_ore} /></td></tr>
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

/** Selve fakturaen, slik kunden ser den. Utskriftsvennlig A4. */
export function InvoiceDocument({ s }: { s: InvoiceSummary }) {
  const inv = s.invoice;
  const seller = s.seller;
  const c = s.customer;
  const isCredit = inv.kind === "credit_note";
  const isDraft = inv.status === "draft";
  const title = isCredit ? "Kreditnota" : "Faktura";
  return (
    <article className={`invoice-doc ${isDraft ? "is-draft" : ""}`} aria-label={`${title} ${inv.number ?? "utkast"}`}>
      {isDraft && <div className="watermark" aria-hidden>Utkast</div>}
      <header className="id-head">
        <div>
          <div className="id-seller">{seller.name}</div>
          <div className="muted small">
            {seller.address_line && <>{seller.address_line}<br /></>}
            {(seller.postcode || seller.city) && <>{seller.postcode} {seller.city}<br /></>}
            Org.nr {formatOrgnr(seller.orgnr)}{seller.vat_registered ? " MVA" : ""}
            {seller.org_form === "AS" ? " · Foretaksregisteret" : ""}
          </div>
        </div>
        <div className="id-title">
          <h2>{title}</h2>
          <div className="num">{inv.number ? `Nr. ${inv.number}` : "Utkast"}</div>
        </div>
      </header>

      <div className="id-meta">
        <div className="id-to">
          <div className="label-sm">{isCredit ? "Kreditert til" : "Faktureres til"}</div>
          <strong>{c.name}</strong>
          {c.address_line && <div>{c.address_line}</div>}
          {(c.postcode || c.city) && <div>{c.postcode} {c.city}</div>}
          {c.orgnr && <div className="muted small">Org.nr {formatOrgnr(c.orgnr)}</div>}
        </div>
        <dl className="id-facts">
          <dt>{isCredit ? "Dato" : "Fakturadato"}</dt><dd className="num">{formatDate(inv.issue_date)}</dd>
          {!isCredit && <><dt>Forfallsdato</dt><dd className="num">{formatDate(inv.due_date)}</dd></>}
          <dt>Kundenr.</dt><dd className="num">{c.customer_no}</dd>
          {inv.their_reference && <><dt>Deres ref.</dt><dd>{inv.their_reference}</dd></>}
          {inv.our_reference && <><dt>Vår ref.</dt><dd>{inv.our_reference}</dd></>}
        </dl>
      </div>

      {s.credits && <p className="small">Kreditnota for faktura nr. {s.credits.number}. {inv.credit_reason}</p>}

      <table className="id-lines">
        <thead>
          <tr>
            <th>Beskrivelse</th>
            <th className="right">Antall</th>
            <th className="right">Pris</th>
            {seller.vat_registered && <th className="right">MVA</th>}
            <th className="right">Beløp</th>
          </tr>
        </thead>
        <tbody>
          {s.lines.map((l) => (
            <tr key={l.line_no}>
              <td>{l.description}</td>
              <td className="right num">{formatQuantity(l.quantity_milli)} {l.unit}</td>
              <td className="right"><Amount ore={l.unit_price_ore} /></td>
              {seller.vat_registered && <td className="right num">{vatShort(l.vat_code)}</td>}
              <td className="right"><Amount ore={l.net_ore} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="id-sum">
        <div><span>Sum eks. MVA</span><Amount ore={s.totals.net_ore} /></div>
        {seller.vat_registered && s.totals.vat_by_rate.filter((g) => g.vat_ore !== 0 || g.rate_bp > 0).map((g) => (
          <div key={`${g.vat_code}`}><span>MVA {g.rate_bp / 100} % av {formatOre(g.base_ore)}</span><Amount ore={g.vat_ore} /></div>
        ))}
        <div className="grand"><span>{isCredit ? "Til gode" : "Å betale"}</span><Amount ore={s.totals.gross_ore} kr /></div>
      </div>

      {inv.note && <p className="id-note">{inv.note}</p>}

      {!isCredit && (
        <div className="id-pay">
          <div><span className="label-sm">Kontonummer</span><span className="num">{formatBankAccount(seller.bank_account) || "–"}</span></div>
          <div><span className="label-sm">KID</span><span className="num">{inv.kid ? formatKid(inv.kid) : "Gis ved utstedelse"}</span></div>
          <div><span className="label-sm">Beløp</span><span className="num">{formatOre(s.totals.gross_ore)}</span></div>
          <div><span className="label-sm">Forfall</span><span className="num">{formatDate(inv.due_date)}</span></div>
        </div>
      )}

      <footer className="id-foot muted small">
        {[seller.email, seller.phone].filter(Boolean).join(" · ")}
        {seller.footer_note && <div>{seller.footer_note}</div>}
        {!seller.vat_registered && <div>Ikke merverdiavgiftsregistrert.</div>}
      </footer>
    </article>
  );
}
