import { DateField } from "../components/DateField";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, HelpCircle, Landmark, Plus, Sparkles, Trash2, XCircle } from "lucide-react";
import { Amount, Avatar, ErrorBox, Loading, Notice, StatusBadge } from "../components/ui";
import type { Account, Proposal, Voucher } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  paymentAccounts,
  draftFromForm,
  formErrors,
  formFromDraft,
  formTotal,
  lineVat,
  type FormLine,
  type VoucherForm,
} from "../lib/draft";
import { formatDate, formatOre, parseKroner } from "../lib/money";
import { useLoad } from "../lib/useLoad";

/**
 * Kontroll og bokføring av ett bilag.
 * Klikk 1: å åpne siden starter en gjennomgang (originalen vises ved siden av forslaget).
 * Klikk 2: kunden bekrefter at bilaget er kontrollert og trykker «Bokfør».
 */
export default function ProposalPage() {
  const { cid = "", pid = "" } = useParams();
  const { api } = useAuth();
  const proposal = useLoad(() => api.proposal(cid, pid), [api, cid, pid]);
  const accounts = useLoad(() => api.accounts(cid), [api, cid]);
  const company = useLoad(() => api.company(cid), [api, cid]);

  if (proposal.loading || accounts.loading || company.loading) return <Loading />;
  if (proposal.error || !proposal.data) return <ErrorBox error={proposal.error ?? "Fant ikke bilaget"} />;
  if (accounts.error || company.error) return <ErrorBox error={accounts.error ?? company.error} />;
  if (proposal.data.bank_transaction_id) return <BankReview key={proposal.data.id} cid={cid} proposal={proposal.data} />;
  return <Review key={proposal.data.id} cid={cid} proposal={proposal.data} accounts={accounts.data ?? []} vatRegistered={company.data?.vat_registered === true}
    orgForm={company.data?.org_form ?? "ENK"} />;
}

function Review({ cid, proposal, accounts, vatRegistered, orgForm }: {
  cid: string;
  proposal: Proposal;
  accounts: Account[];
  vatRegistered: boolean;
  orgForm: string;
}) {
  const { api } = useAuth();
  const open = proposal.status === "pending" || proposal.status === "needs_manual";
  const [token, setToken] = useState<string | null>(null);
  const [form, setForm] = useState<VoucherForm>(() => {
    const initial = formFromDraft(proposal.draft);
    if (!vatRegistered && !proposal.draft) initial.lines[0].vatCode = "0";
    return initial;
  });
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [posted, setPosted] = useState<Voucher | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [rejected, setRejected] = useState(false);
  const [remember, setRemember] = useState(false);
  const projects = useLoad(() => api.projects(cid), [api, cid]);
  const activeProjects = (projects.data ?? []).filter((p) => p.status === "active");

  // Klikk 1: gjennomgangen registreres når kunden åpner bilaget.
  useEffect(() => {
    if (!open) return;
    api.openReview(cid, proposal.id).then((r) => setToken(r.review_token), (e) => setError(e.message));
  }, [api, cid, proposal.id, open]);

  // Behold beløpsfeltet ved riktig linje når en annen linje fjernes.
  const ids = useRef(form.lines.map((_, i) => i));
  const nextId = useRef(form.lines.length);
  const vat = useLoad(() => api.vatCodes(form.date || undefined), [api, form.date]);
  const vatCodes = vat.data ?? [];
  const rates = useMemo(() => Object.fromEntries(vatCodes.map((v) => [v.code, v.rate_bp])), [vatCodes]);
  const purchaseCodes = vatCodes.filter((v) => v.direction !== "output");
  const purchaseAccounts = accounts.filter((a) => a.account_type === "expense" || a.account_type === "asset");
  const total = formTotal(form, rates);
  const problems = formErrors(form);
  if (vat.loading) problems.push("Henter satser for bilagsdatoen.");
  else if (vat.error) problems.push("Kunne ikke hente MVA-satser for denne datoen. Sjekk datoen og prøv igjen.");
  else if (form.lines.some(l => !purchaseCodes.some(v => v.code === l.vatCode))) {
    problems.push("Velg en gyldig MVA-kode for bilagsdatoen.");
  }
  if (!vatRegistered && form.lines.some(l => l.vatCode !== "0")) {
    problems.push("Selskapet er ikke registrert for MVA. Velg «Uten MVA» og fyll inn hele beløpet med avgift.");
  }
  const [originalLoaded, setOriginalLoaded] = useState(false);
  if (proposal.document_id && !originalLoaded) problems.push("Vent til originalen er hentet før du godkjenner.");
  const payOptions = paymentAccounts(orgForm);
  if (!payOptions.some((p) => p.number === form.paymentAccount)) {
    const acc = accounts.find((a) => a.number === form.paymentAccount);
    payOptions.push({ number: form.paymentAccount, label: `${form.paymentAccount} ${acc?.name ?? ""}`.trim() });
  }

  function setLine(i: number, patch: Partial<FormLine>) {
    setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
    setChecked(false);
  }

  const ruleSupplier = proposal.document_id ? proposal.extraction?.supplier_name ?? null : null;

  async function post() {
    if (!token || busy || !checked || problems.length) return;
    setBusy(true);
    setError(null);
    try {
      // Uendret forslag sendes ikke på nytt; da bokføres nøyaktig det KI-en foreslo.
      const current = draftFromForm(form, rates);
      const unchanged = JSON.stringify(current) === JSON.stringify(draftFromForm(formFromDraft(proposal.draft), rates));
      setPosted(await api.approve(cid, proposal.id, token, unchanged && proposal.draft ? undefined : current,
        remember && ruleSupplier != null));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    setBusy(true);
    try {
      await api.reject(cid, proposal.id, reason);
      setRejected(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (posted) {
    return (
      <div className="card success">
        <div className="art"><CheckCircle2 size={44} /></div>
        <h1>Bokført!</h1>
        <p className="muted" style={{ marginTop: 6 }}>Bokført som bilag</p>
        <div className="voucher-no num">{posted.series}{posted.number}/{posted.year}</div>
        <p className="muted small" style={{ marginBottom: 20 }}>Originalen og endringsloggen er lagret.</p>
        <div className="stack-sm">
          <Link className="button primary block" to={`/c/${cid}/innboks`}>Neste bilag</Link>
          <Link className="button block" to={`/c/${cid}/bilag/${posted.id}`}>Se bilaget</Link>
        </div>
      </div>
    );
  }
  if (rejected) {
    return (
      <div className="card success declined">
        <div className="art"><XCircle size={44} /></div>
        <h1>Avvist</h1>
        <p className="muted" style={{ margin: "6px 0 20px" }}>Bilaget er avvist og blir ikke bokført.</p>
        <Link className="button block" to={`/c/${cid}/innboks`}>Tilbake til kontroll</Link>
      </div>
    );
  }

  const supplier = proposal.extraction?.supplier_name;
  return (
    <div className="stack">
      <Link className="back" to={`/c/${cid}/innboks`}><ArrowLeft size={18} /> Til kontroll</Link>
      <div className="review">
        <section className="original card stack">
          <div className="spread">
            <h2>Original<em>bilag</em></h2>
            <StatusBadge outline>{proposal.document?.mime_type === "application/pdf" ? "PDF" : "Bilde"}</StatusBadge>
          </div>
          <div className="frame">
            {proposal.document_id && (
              <Original onReady={setOriginalLoaded} cid={cid} documentId={proposal.document_id} mime={proposal.document?.mime_type ?? ""} />
            )}
          </div>
        </section>

        <section className="card stack">
          <div className="ai-head">
            <span className="spark"><Sparkles size={20} /></span>
            <div className="grow">
              <h2>KI-<em>forslag</em></h2>
              <div className="muted small">Foreslått av KI{proposal.escalated ? ", vurdert med en ekstra modell" : ""}. Du bestemmer.</div>
            </div>
          </div>
          {!open && <Notice>Dette bilaget er allerede behandlet.</Notice>}
          {open && proposal.model === "correction" && proposal.explanation && (
            <Notice kind="warn">{proposal.explanation} Rett det som er feil, og bokfør på nytt.</Notice>
          )}
          <div className="review-summary">
            <div><span>KI leste</span>
              <strong>{proposal.extraction?.total_amount_ore != null ? formatOre(proposal.extraction.total_amount_ore) + " kr" : "Ukjent"}</strong></div>
            <div><span>Du bokfører</span><strong>{formatOre(total)} kr</strong></div>
          </div>
          <Why text={proposal.explanation} />
          {proposal.validation_errors.map((f) => (
            <Notice key={f.code} kind="warn">{f.message}</Notice>
          ))}
          {proposal.warnings.map((f) => (
            <Notice key={f.code} kind="warn">{f.message}</Notice>
          ))}
          {supplier && (
            <div className="supplier">
              <Avatar name={supplier} tone="honey" />
              <div className="grow">
                <div className="muted small" style={{ fontWeight: 700 }}>Leverandør</div>
                <strong>{supplier}</strong>
                {proposal.extraction?.supplier_orgnr && (
                  <div className="muted small num">Org.nr. {proposal.extraction.supplier_orgnr}</div>
                )}
              </div>
            </div>
          )}

          <div className="row" style={{ alignItems: "flex-end" }}>
            <div style={{ flex: "1 1 150px" }}>
              <DateField id="date" label="Bilagsdato" value={form.date} disabled={!open}
                onChange={(v) => { setForm({ ...form, date: v }); setChecked(false); }} />
            </div>
            <div style={{ flex: "2 1 220px" }}>
              <label htmlFor="desc">Beskrivelse</label>
              <input id="desc" value={form.description} disabled={!open}
                onChange={(e) => { setForm({ ...form, description: e.target.value }); setChecked(false); }} />
            </div>
          </div>

          {form.lines.map((l, i) => (
            <fieldset key={ids.current[i]} className="line-card stack" disabled={!open}>
              <legend>Linje {i + 1}</legend>
              <div>
                <label htmlFor={`acc${i}`}>Konto</label>
                <select id={`acc${i}`} value={l.account}
                  onChange={(e) => {
                    const acc = purchaseAccounts.find((a) => a.number === e.target.value);
                    setLine(i, { account: e.target.value, vatCode: vatRegistered ? acc?.default_vat_code ?? l.vatCode : l.vatCode, vatOre: null });
                  }}>
                  <option value="">Velg konto</option>
                  {purchaseAccounts.map((a) => (
                    <option key={a.number} value={a.number}>{a.number} {a.name}</option>
                  ))}
                </select>
              </div>
              <div className="row">
                <div style={{ flex: "1 1 120px" }}>
                  <label htmlFor={`amt${i}`}>{l.vatCode === "0" ? "Beløp inkl. ev. avgift" : "Beløp uten MVA"}</label>
                  <MoneyInput id={`amt${i}`} ore={l.netOre} onChange={(v) => setLine(i, { netOre: v, vatOre: null })} />
                </div>
                <div style={{ flex: "2 1 180px" }}>
                  <label htmlFor={`vat${i}`}>MVA</label>
                  <select id={`vat${i}`} value={l.vatCode} onChange={(e) => setLine(i, { vatCode: e.target.value, vatOre: null })}>
                    {!purchaseCodes.some(v => v.code === l.vatCode) && <option value={l.vatCode} disabled>
                      {vat.loading ? "Henter satser" : "Sjekk kode"}
                    </option>}
                    {purchaseCodes.map((v) => (
                      <option key={v.code} value={v.code} disabled={!vatRegistered && v.code !== "0"}>
                        {v.code === "0" ? "Uten MVA" : `${v.rate_bp / 100} % fradrag · ${v.code}`}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <span className="small muted">{purchaseCodes.find(v => v.code === l.vatCode)?.description}</span>
              {(activeProjects.length > 0 || l.projectId) && (
                <div className="stack-sm">
                  <label htmlFor={`proj${i}`}>Prosjekt</label>
                  <select id={`proj${i}`} value={l.projectId ?? ""} onChange={(e) => setLine(i, { projectId: e.target.value || null })}>
                    <option value="">Ingen prosjekt</option>
                    {(projects.data ?? []).filter((p) => p.status === "active" || p.id === l.projectId).map((p) => (
                      <option key={p.id} value={p.id}>{p.number} {p.name}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="spread">
                <span className="badge">MVA <Amount ore={lineVat(l, rates)} /></span>
                {form.lines.length > 1 && (
                  <button type="button" className="danger ghost" style={{ minHeight: 36, padding: "4px 10px" }}
                    onClick={() => { ids.current.splice(i, 1); setChecked(false); setForm({ ...form, lines: form.lines.filter((_, j) => j !== i) }); }}>
                    <Trash2 size={16} /> Fjern linje
                  </button>
                )}
              </div>
            </fieldset>
          ))}
          {open && (
            <button type="button" className="ghost" style={{ alignSelf: "flex-start" }} onClick={() => { setChecked(false);
              ids.current.push(nextId.current++);
              setForm({ ...form, lines: [...form.lines, { account: "", description: "", netOre: null, vatCode: vatRegistered ? "1" : "0", vatOre: null }] }); }}>
              <Plus size={18} /> Legg til MVA-linje
            </button>
          )}

          <div>
            <label htmlFor="pay">Betalt fra</label>
            <select id="pay" value={form.paymentAccount} disabled={!open}
              onChange={(e) => { setForm({ ...form, paymentAccount: e.target.value }); setChecked(false); }}>
              {payOptions.map((p) => (
                <option key={p.number} value={p.number}>{p.label}</option>
              ))}
            </select>
          </div>

          <div className="total-bar">
            <span style={{ fontWeight: 700 }}>Totalt inkl. MVA</span>
            <span className="value num"><Amount ore={total} /></span>
          </div>
          {proposal.extraction?.total_amount_ore != null && proposal.extraction.total_amount_ore !== total && (
            <Notice kind="warn">
              Forslaget avviker fra beløpet KI leste. Kontroller originalen. Lest beløp {formatOre(proposal.extraction.total_amount_ore)} kr.
            </Notice>
          )}

          {open && (
            <>
              {problems.length > 0 && <Notice kind="warn">{problems.join(" ")}</Notice>}
              <label className="check confirm">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)}
                  disabled={problems.length > 0} />
                <span>Jeg har kontrollert bilaget mot originalen, og vil bokføre det.</span>
              </label>
              {ruleSupplier && (
                <label className="check" style={{ padding: "0 15px" }}>
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                  <span>Foreslå samme konto og MVA-kode neste gang for {ruleSupplier}. Du godkjenner fortsatt
                    hvert bilag selv.</span>
                </label>
              )}
              <ErrorBox error={error} />
              <button className="primary block" disabled={!checked || busy || !token || problems.length > 0}
                onClick={() => void post()}>
                {busy ? <span className="spinner" /> : <CheckCircle2 size={20} />} Bokfør {formatOre(total)} kr
              </button>
              {!rejecting ? (
                <button type="button" className="ghost block" onClick={() => setRejecting(true)}>Ikke bokfør dette bilaget</button>
              ) : (
                <div className="card tinted stack">
                  <label htmlFor="reason">Hvorfor? (for eksempel privat kjøp eller duplikat)</label>
                  <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <button className="danger solid block" disabled={busy || reason.trim().length < 3} onClick={() => void reject()}>
                    Avvis bilaget
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function MoneyInput({ id, ore, onChange }: { id: string; ore: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(ore === null ? "" : formatOre(ore));
  const [bad, setBad] = useState(false);
  return (
    <input id={id} inputMode="decimal" value={text} aria-invalid={bad}
      onChange={(e) => {
        setText(e.target.value);
        const v = parseKroner(e.target.value);
        setBad(e.target.value.trim() !== "" && v === null);
        onChange(v);
      }} />
  );
}

function Original({ cid, documentId, mime, onReady }: { cid: string; documentId: string; mime: string; onReady: (ready: boolean) => void }) {
  const { api } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    api.documentBlob(cid, documentId).then(
      (blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        if (mime === "application/pdf" || mime === "image/heic") onReady(true);
        setUrl(objectUrl);
      },
      (e) => setError(e.message),
    );
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, cid, documentId, mime, onReady]);
  if (error) return <ErrorBox error={error} />;
  if (!url) return <Loading />;
  if (mime === "application/pdf") return <object data={url} type="application/pdf" aria-label="Originalbilag (PDF)" />;
  if (mime === "image/heic")
    return <p><a href={url} download>Last ned originalen</a> (HEIC kan ikke vises i alle nettlesere).</p>;
  return <img src={url} alt="Originalbilag" onLoad={() => onReady(true)} onError={() => setError("Bildet kunne ikke vises.")} />;
}

/** «Hvorfor?»: forklaringen på valgt konto og MVA-kode, på enkel norsk. */
function Why({ text }: { text?: string | null }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <div className="card tinted stack-sm">
      <button type="button" className="ghost" style={{ alignSelf: "flex-start", minHeight: 36, padding: "4px 10px" }}
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <HelpCircle size={18} /> Hvorfor denne kontoen?
      </button>
      {open && <p className="small" style={{ margin: 0 }}>{text}</p>}
    </div>
  );
}

/**
 * Forslag laget fra en banklinje (gebyr eller renter). Banklinjen er dokumentasjonen.
 * Samme to klikk som for kvitteringer: siden åpner gjennomgangen, kunden bekrefter og bokfører.
 */
function BankReview({ cid, proposal }: { cid: string; proposal: Proposal }) {
  const { api } = useAuth();
  const open = proposal.status === "pending";
  const [token, setToken] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const tx = proposal.bank_transaction;
  const names = proposal.account_names ?? {};

  useEffect(() => {
    if (!open) return;
    api.openReview(cid, proposal.id).then((r) => setToken(r.review_token), (e) => setError(e.message));
  }, [api, cid, proposal.id, open]);

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      setDone(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="card success">
        <div className="art"><CheckCircle2 size={44} /></div>
        <h1>{done}</h1>
        <div className="stack-sm" style={{ marginTop: 20 }}>
          <Link className="button primary block" to={`/c/${cid}/bank`}>Tilbake til bank</Link>
          <Link className="button block" to={`/c/${cid}/innboks`}>Til kontroll</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <Link className="back" to={`/c/${cid}/innboks`}><ArrowLeft size={18} /> Til kontroll</Link>
      <div className="review">
        <section className="original card stack">
          <div className="spread">
            <h2>Bank<em>linje</em></h2>
            <StatusBadge outline icon={<Landmark size={12} />}>Kontoutskrift</StatusBadge>
          </div>
          {tx && (
            <div className="stack-sm" style={{ padding: "0 20px 20px" }}>
              <div><Amount ore={tx.amount_ore} size="lg" kr /></div>
              <div className="muted small">Bokført i banken {formatDate(tx.booking_date)}</div>
              {tx.description && <div>{tx.description}</div>}
              {tx.counterparty_name && <div className="muted small">{tx.counterparty_name}</div>}
              {tx.bank_tx_code && <div className="muted small num">Bankens kode {tx.bank_tx_code}</div>}
            </div>
          )}
        </section>
        <section className="card stack">
          <div className="ai-head">
            <span className="spark"><Sparkles size={20} /></span>
            <div className="grow">
              <h2>Forslag fra <em>Bokbuzz</em></h2>
              <div className="muted small">Basert på kontoutskriften. Du bestemmer.</div>
            </div>
          </div>
          {!open && <Notice>Dette forslaget er allerede behandlet.</Notice>}
          <Why text={proposal.explanation} />
          {proposal.draft && (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Konto</th><th className="right">Debet / kredit</th></tr></thead>
                <tbody>
                  {proposal.draft.lines.map((l, i) => (
                    <tr key={i}>
                      <td><span className="acc-no">{l.account}</span>{names[l.account] ?? ""}</td>
                      <td className="right"><Amount ore={l.amount_ore} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {open && (
            <>
              <label className="check confirm">
                <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
                <span>Jeg har kontrollert posten mot kontoutskriften, og vil bokføre den.</span>
              </label>
              <ErrorBox error={error} />
              <button className="primary block" disabled={!checked || busy || !token}
                onClick={() => void run(async () => {
                  const v = await api.approve(cid, proposal.id, token!);
                  return `Bokført som ${v.series}${v.number}/${v.year}`;
                })}>
                {busy ? <span className="spinner" /> : <CheckCircle2 size={20} />} Bokfør
              </button>
              {!rejecting ? (
                <button type="button" className="ghost block" onClick={() => setRejecting(true)}>Ikke bokfør dette</button>
              ) : (
                <div className="card tinted stack">
                  <label htmlFor="reason">Hvorfor?</label>
                  <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <button className="danger solid block" disabled={busy || reason.trim().length < 3}
                    onClick={() => void run(async () => { await api.reject(cid, proposal.id, reason); return "Avvist"; })}>
                    Avvis forslaget
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
