import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Plus, Trash2, UserPlus, X } from "lucide-react";
import { CustomerForm } from "../components/CustomerForm";
import { DateField } from "../components/DateField";
import { useToast } from "../components/Toast";
import { Amount, ErrorBox, Loading, Notice, PageHead } from "../components/ui";
import type { CustomerInput, InvoiceInput, InvoiceSummary, Product, Unit } from "../lib/api";
import { useAuth } from "../lib/auth";
import { SALES_VAT, UNITS, emptyCustomer } from "../lib/invoice";
import { addDaysIso, formatQuantity, lineNet, oreToInput, parseKroner, parseQuantity, todayIso, vatAmount } from "../lib/money";
import { useLoad } from "../lib/useLoad";

interface FormLine {
  key: number;
  productId: string | null;
  description: string;
  qty: string;
  unit: Unit;
  price: string;
  vatCode: string | null;
}

let nextKey = 1;
const blankLine = (vatCode: string | null): FormLine =>
  ({ key: nextKey++, productId: null, description: "", qty: "1", unit: "stk", price: "", vatCode });

/** Ny faktura eller endring av utkast. Utstedelse skjer på fakturasiden etter forhåndsvisning. */
export default function InvoiceEditPage() {
  const { cid = "", iid } = useParams();
  const { api } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const { data, error: loadError } = useLoad(() => Promise.all([
    api.company(cid), api.customers(cid), api.products(cid), api.invoiceSettings(cid),
    iid ? api.invoice(cid, iid) : Promise.resolve(null as InvoiceSummary | null),
  ]), [api, cid, iid]);
  const [company, customersLoaded, products, settings, existing] = data ?? [];
  const vatRegistered = company?.vat_registered ?? true;
  const defaultVat = vatRegistered ? "3" : null;

  const [customers, setCustomers] = useState(customersLoaded ?? []);
  const [customerId, setCustomerId] = useState("");
  const [newCustomer, setNewCustomer] = useState<CustomerInput | null>(null);
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState("");
  const [dueTouched, setDueTouched] = useState(false);
  const [theirRef, setTheirRef] = useState("");
  const [ourRef, setOurRef] = useState("");
  const [note, setNote] = useState("");
  const [projectId, setProjectId] = useState("");
  const projectList = useLoad(() => api.projects(cid), [api, cid]);
  const [lines, setLines] = useState<FormLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fyll skjemaet når data er lastet.
  useEffect(() => {
    if (!data) return;
    setCustomers(customersLoaded ?? []);
    if (existing) {
      const inv = existing.invoice;
      setCustomerId(inv.customer_id);
      setIssueDate(inv.issue_date);
      setDueDate(inv.due_date);
      setDueTouched(true);
      setTheirRef(inv.their_reference ?? "");
      setOurRef(inv.our_reference ?? "");
      setNote(inv.note ?? "");
      setProjectId(existing.lines.find((l) => l.project_id)?.project_id ?? "");
      setLines(existing.lines.map((l) => ({
        key: nextKey++, productId: l.product_id ?? null, description: l.description, qty: formatQuantity(l.quantity_milli),
        unit: l.unit, price: oreToInput(l.unit_price_ore), vatCode: l.vat_code,
      })));
    } else {
      setLines([blankLine(defaultVat)]);
      if ((customersLoaded ?? []).length === 0) setNewCustomer(emptyCustomer());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const dueDays = settings?.due_days ?? 14;
  useEffect(() => {
    if (!dueTouched && issueDate) setDueDate(addDaysIso(issueDate, dueDays));
  }, [issueDate, dueDays, dueTouched]);

  const { data: vatCodes } = useLoad(() => api.vatCodes(issueDate || undefined), [api, issueDate]);
  const rates = useMemo(() => Object.fromEntries((vatCodes ?? []).map((v) => [v.code, v.rate_bp])), [vatCodes]);

  const priced = lines.map((l) => {
    const q = parseQuantity(l.qty);
    const p = parseKroner(l.price);
    const net = q !== null && p !== null && p >= 0 ? lineNet(q, p) : null;
    const vat = net !== null && l.vatCode ? vatAmount(net, rates[l.vatCode] ?? 0) : 0;
    return { line: l, q, p, net, vat };
  });
  const net = priced.reduce((s, x) => s + (x.net ?? 0), 0);
  const vat = priced.reduce((s, x) => s + x.vat, 0);
  const lineErrors = priced.flatMap((x, i) => [
    !x.line.description.trim() ? `Linje ${i + 1}: skriv hva du fakturerer` : null,
    x.q === null ? `Linje ${i + 1}: antall er ugyldig` : null,
    x.p === null || x.p < 0 ? `Linje ${i + 1}: pris er ugyldig` : null,
  ].filter((e): e is string => !!e));

  const setLine = (key: number, patch: Partial<FormLine>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  function pickProduct(key: number, p: Product | undefined) {
    if (!p) { setLine(key, { productId: null }); return; }
    setLine(key, { productId: p.id, description: p.name, unit: p.unit, price: oreToInput(p.unit_price_ore),
      vatCode: vatRegistered ? p.vat_code : null });
  }

  async function saveCustomer() {
    if (!newCustomer) return;
    setBusy(true);
    setError(null);
    try {
      const c = await api.createCustomer(cid, newCustomer);
      setCustomers((cs) => [...cs, c].sort((a, b) => a.name.localeCompare(b.name, "nb")));
      setCustomerId(c.id);
      setNewCustomer(null);
      toast(`${c.name} er lagt til som kunde`, "ok");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setError(null);
    if (!customerId) { setError("Velg kunde"); return; }
    if (lineErrors.length) { setError(lineErrors[0]); return; }
    const body: InvoiceInput = {
      customer_id: customerId, issue_date: issueDate, due_date: dueDate || null,
      their_reference: theirRef.trim() || null, our_reference: ourRef.trim() || null, note: note.trim() || null,
      lines: priced.map(({ line, q, p }) => ({
        product_id: line.productId, description: line.description.trim(), quantity_milli: q!, unit: line.unit,
        unit_price_ore: p!, vat_code: vatRegistered ? line.vatCode : null, project_id: projectId || null,
      })),
    };
    setBusy(true);
    try {
      const s = iid ? await api.updateInvoice(cid, iid, body) : await api.createInvoice(cid, body);
      toast("Utkastet er lagret", "ok");
      navigate(`/c/${cid}/faktura/${s.invoice.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!iid) return;
    setBusy(true);
    try {
      await api.deleteInvoice(cid, iid);
      toast("Utkastet er slettet");
      navigate(`/c/${cid}/faktura`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  if (!data) return loadError ? <ErrorBox error={loadError} /> : <Loading rows={5} />;
  if (existing && existing.invoice.status !== "draft") {
    return <Notice kind="warn">Fakturaen er utstedt og kan ikke endres. <Link to={`/c/${cid}/faktura/${iid}`}>Åpne den</Link> og lag kreditnota om noe er feil.</Notice>;
  }
  const activeProducts = (products ?? []).filter((p) => p.active);

  return (
    <div className="stack">
      <Link to={`/c/${cid}/faktura`} className="back"><ArrowLeft size={16} /> Fakturaer</Link>
      <PageHead eyebrow={iid ? "Utkast" : "Ny faktura"} title={iid ? <>Endre <em>utkast</em></> : <>Ny <em>faktura</em></>} />
      {!settings && (
        <Notice kind="warn">Du kan lagre utkast nå, men må legge inn kontonummer under{" "}
          <Link to={`/c/${cid}/faktura/innstillinger`}>fakturainnstillinger</Link> før fakturaen kan sendes.</Notice>
      )}

      <section className="card stack">
        <h2 className="h3">Kunde</h2>
        {newCustomer ? (
          <div className="stack">
            <CustomerForm value={newCustomer} onChange={setNewCustomer} />
            <div className="row">
              <button className="primary" disabled={busy || !newCustomer.name.trim()} onClick={() => void saveCustomer()}>
                <UserPlus size={16} /> Lagre kunde
              </button>
              {customers.length > 0 && (
                <button className="ghost" onClick={() => setNewCustomer(null)}><X size={16} /> Avbryt</button>
              )}
            </div>
          </div>
        ) : (
          <div className="row" style={{ flexWrap: "nowrap", alignItems: "stretch" }}>
            <select aria-label="Kunde" value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="grow">
              <option value="">Velg kunde …</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="ghost" onClick={() => setNewCustomer(emptyCustomer())}><UserPlus size={16} /> Ny</button>
          </div>
        )}
      </section>

      <section className="card form-grid">
        <div><DateField label="Fakturadato" value={issueDate} onChange={setIssueDate} required /></div>
        <div><DateField label={`Forfall (${dueDays} dager)`} value={dueDate}
          onChange={(v) => { setDueDate(v); setDueTouched(true); }} required /></div>
        <div>
          <label htmlFor="theirref">Deres referanse</label>
          <input id="theirref" value={theirRef} maxLength={100} onChange={(e) => setTheirRef(e.target.value)}
            placeholder="Kontaktperson eller bestillingsnr." />
        </div>
        <div>
          <label htmlFor="ourref">Vår referanse</label>
          <input id="ourref" value={ourRef} maxLength={100} onChange={(e) => setOurRef(e.target.value)} />
        </div>
        {((projectList.data ?? []).some((p) => p.status === "active") || projectId) && (
          <div>
            <label htmlFor="project">Prosjekt</label>
            <select id="project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Ingen prosjekt</option>
              {(projectList.data ?? []).filter((p) => p.status === "active" || p.id === projectId).map((p) => (
                <option key={p.id} value={p.id}>{p.number} {p.name}</option>
              ))}
            </select>
          </div>
        )}
      </section>

      <section className="card stack">
        <h2 className="h3">Linjer</h2>
        {priced.map(({ line: l, net: lineNetOre }, i) => (
          <fieldset key={l.key} className="inv-line">
            <legend className="sr-only">Linje {i + 1}</legend>
            {activeProducts.length > 0 && (
              <div className="f-prod">
                <label htmlFor={`p-${l.key}`}>Vare</label>
                <select id={`p-${l.key}`} value={l.productId ?? ""}
                  onChange={(e) => pickProduct(l.key, activeProducts.find((p) => p.id === e.target.value))}>
                  <option value="">Fritekst</option>
                  {activeProducts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
            )}
            <div className="f-desc">
              <label htmlFor={`d-${l.key}`}>Beskrivelse</label>
              <input id={`d-${l.key}`} value={l.description} maxLength={300}
                onChange={(e) => setLine(l.key, { description: e.target.value })} />
            </div>
            <div className="f-qty">
              <label htmlFor={`q-${l.key}`}>Antall</label>
              <input id={`q-${l.key}`} inputMode="decimal" className="num right" value={l.qty}
                aria-invalid={parseQuantity(l.qty) === null}
                onChange={(e) => setLine(l.key, { qty: e.target.value })} />
            </div>
            <div className="f-unit">
              <label htmlFor={`u-${l.key}`}>Enhet</label>
              <select id={`u-${l.key}`} value={l.unit} onChange={(e) => setLine(l.key, { unit: e.target.value as Unit })}>
                {UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            </div>
            <div className="f-price">
              <label htmlFor={`pr-${l.key}`}>Pris eks. MVA</label>
              <input id={`pr-${l.key}`} inputMode="decimal" className="num right" value={l.price} placeholder="0,00"
                aria-invalid={l.price !== "" && parseKroner(l.price) === null}
                onChange={(e) => setLine(l.key, { price: e.target.value })} />
            </div>
            {vatRegistered && (
              <div className="f-vat">
                <label htmlFor={`v-${l.key}`}>MVA</label>
                <select id={`v-${l.key}`} value={l.vatCode ?? "3"} onChange={(e) => setLine(l.key, { vatCode: e.target.value })}>
                  {SALES_VAT.map((v) => <option key={v.code} value={v.code}>{v.label}</option>)}
                </select>
              </div>
            )}
            <div className="f-sum">
              <span className="muted small">Beløp</span>
              <Amount ore={lineNetOre ?? 0} />
            </div>
            {lines.length > 1 && (
              <button className="ghost icon f-del" aria-label={`Fjern linje ${i + 1}`} title="Fjern linje"
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={16} /></button>
            )}
          </fieldset>
        ))}
        <div>
          <button className="ghost" onClick={() => setLines((ls) => [...ls, blankLine(defaultVat)])}><Plus size={16} /> Legg til linje</button>
        </div>
        <div className="inv-totals">
          <div><span>Sum eks. MVA</span><Amount ore={net} /></div>
          {vatRegistered && <div><span>MVA</span><Amount ore={vat} /></div>}
          <div className="grand"><span>Å betale</span><Amount ore={net + vat} size="md" kr /></div>
        </div>
      </section>

      <section className="card">
        <label htmlFor="note">Melding til kunden (valgfritt)</label>
        <textarea id="note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </section>

      <ErrorBox error={error} />
      <div className="row sticky-actions">
        <button className="primary" disabled={busy || !!newCustomer} onClick={() => void save()}>
          {busy ? "Lagrer …" : "Lagre og forhåndsvis"}
        </button>
        {iid && <button className="ghost danger" disabled={busy} onClick={() => void remove()}><Trash2 size={16} /> Slett utkast</button>}
      </div>
    </div>
  );
}
