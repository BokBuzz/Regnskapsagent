import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { CheckCheck, ChevronRight, Inbox, Loader2, PartyPopper, RefreshCw, Search, SlidersHorizontal, X } from "lucide-react";
import AiSelftest from "../components/AiSelftest";
import { Amount, Avatar, EmptyState, ErrorBox, Loading, Notice, PageHead, STATUS_LABEL, STATUS_TONE, StatusBadge } from "../components/ui";
import type { BulkResult, BulkSummary, DocumentRow, Proposal } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/money";
import { useLoad } from "../lib/useLoad";

/** Bilag KI-en ikke klarte å lese (siste forsøk feilet). */
export function aiFailed(d: DocumentRow): boolean {
  return d.status === "received" && d.scan_status !== "infected" && d.ai_status === "failed";
}

/** Bilag som fortsatt står i kø hos KI-en. */
export function aiWaiting(d: DocumentRow): boolean {
  return d.status === "received" && d.scan_status !== "infected" && d.ai_status !== "failed";
}

const POLL_MS = 5000;
const SLOW_AFTER_MS = 2 * 60_000;

/** Kan bokføres sammen med andre: klart forslag uten merknader eller feil. */
export function bulkReady(p: Proposal): boolean {
  return p.status === "pending" && p.draft != null && p.warnings.length === 0
    && p.validation_errors.length === 0;
}

/** Varsel, ikke bevis. Ingen automatisk avvisning av to like kjøp. */
export function duplicateIds(items: Proposal[]): Set<string> {
  const first = new Map<string, string>();
  const result = new Set<string>();
  for (const p of items) {
    const name = p.extraction?.supplier_name?.trim().toLocaleLowerCase("nb-NO").replace(/\s+/g, " ");
    const amount = p.extraction?.total_amount_ore;
    if (!name || !p.draft?.voucher_date || amount == null) continue;
    const key = JSON.stringify([name, p.draft.voucher_date, amount]);
    const id = first.get(key);
    if (id) { result.add(id); result.add(p.id); }
    else first.set(key, p.id);
  }
  return result;
}

export default function InboxPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const company = useLoad(() => api.company(cid), [api, cid]);
  const canRunAi = ["owner", "accountant"].includes(company.data?.role ?? "");
  const pending = useLoad(() => api.proposals(cid, "pending"), [api, cid]);
  const manual = useLoad(() => api.proposals(cid, "needs_manual"), [api, cid]);
  const docs = useLoad(() => api.documents(cid), [api, cid]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [summary, setSummary] = useState<BulkSummary | null>(null);
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const items = [...(pending.data ?? []), ...(manual.data ?? [])].sort((a, b) =>
    a.created_at.localeCompare(b.created_at),
  );
  const duplicates = duplicateIds(items);
  const ready = items.filter(p => bulkReady(p) && !duplicates.has(p.id));
  const [search, setSearch] = useState("");
  const [exceptions, setExceptions] = useState(false);
  const visible = items.filter(p => (!exceptions || !bulkReady(p) || duplicates.has(p.id))
    && [p.extraction?.supplier_name, p.draft?.description, p.draft?.voucher_date, p.extraction?.supplier_orgnr]
      .join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const quarantined = (docs.data ?? []).filter((d) => d.scan_status === "infected");
  const waiting = (docs.data ?? []).filter(aiWaiting).length;
  const failed = (docs.data ?? []).filter(aiFailed);
  const reload = () => { void pending.reload(); void manual.reload(); void docs.reload(); };
  const [retrying, setRetrying] = useState(false);

  // Mens KI-en leser, sjekkes det jevnlig. Blir et bilag ferdig, hentes forslagene på nytt.
  const waitingSince = useRef<number | null>(null);
  const [slow, setSlow] = useState(false);
  const lastWaiting = useRef(waiting);
  useEffect(() => {
    if (waiting < lastWaiting.current) { void pending.reload(); void manual.reload(); }
    lastWaiting.current = waiting;
    if (waiting === 0) { waitingSince.current = null; setSlow(false); return; }
    waitingSince.current ??= Date.now();
    const timer = window.setTimeout(() => {
      setSlow(Date.now() - (waitingSince.current ?? Date.now()) > SLOW_AFTER_MS);
      void docs.reload();
    }, POLL_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, docs.data]);

  async function retryFailed() {
    setError(null); setRetrying(true);
    try {
      for (const d of failed) await api.retryAi(cid, d.id);
      void docs.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRetrying(false);
    }
  }

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function stopSelecting() {
    setSelecting(false); setSelected(new Set()); setSummary(null); setError(null);
  }
  async function review() {
    setError(null); setBusy(true);
    try {
      setSummary(await api.bulkReview(cid, ready.filter(p => selected.has(p.id)).map(p => p.id)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (summary) {
    return (
      <BulkReview summary={summary} result={result} onCancel={stopSelecting}
        onDone={() => { setResult(null); stopSelecting(); reload(); }}
        onApprove={async () => {
          const r = await api.bulkApprove(cid, summary.items.map((i) => ({
            proposal_id: i.proposal_id, review_token: i.review_token })));
          setResult(r);
        }} />
    );
  }

  return (
    <div className="stack">
      <PageHead
        eyebrow={items.length ? `${items.length} venter` : "Innboks"}
        title={<>Til <em>kontroll</em></>}
        action={
          <div className="row" style={{ gap: 8 }}>
            {ready.length > 1 && !selecting && !search && !exceptions && (
              <button className="ghost" style={{ minHeight: 40 }} onClick={() => setSelecting(true)}>
                <CheckCheck size={18} /> Velg flere
              </button>
            )}
            <button className="icon" aria-label="Oppdater" title="Oppdater" onClick={reload}>
              <RefreshCw size={18} />
            </button>
          </div>
        }
      />
      <ErrorBox error={error ?? pending.error ?? manual.error ?? docs.error} />
      {!selecting && items.length > 0 && <div className="inbox-tools">
        <div className="inbox-search">
          <Search size={18} aria-hidden />
          <input type="search" aria-label="Søk i bilag" placeholder="Søk etter leverandør eller tekst"
            value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <button aria-pressed={exceptions} className={exceptions ? "primary" : ""}
          onClick={() => setExceptions(x => !x)}>
          <SlidersHorizontal size={17} aria-hidden /> Må sjekkes ({items.length - ready.length})
        </button>
      </div>}
      {duplicates.size > 0 && <Notice kind="warn"><strong>{duplicates.size} bilag kan være dobbeltregistrert.</strong> Sammenlign dato,
        beløp og kvitteringsnummer. Kontroller disse enkeltvis.</Notice>}
      {quarantined.length > 0 && (
        <Notice kind="error">
          <strong>{quarantined.length === 1 ? "Ett bilag" : `${quarantined.length} bilag`} er stoppet av virusskanningen</strong>
          {" "}og blir ikke lest eller vist: {quarantined.map((d) => d.original_filename ?? "uten navn").join(", ")}.
          Be avsenderen sende bilaget på nytt, gjerne som bilde eller ny PDF.
        </Notice>
      )}
      {failed.length > 0 && (
        <Notice kind="error">
          <strong>KI-en klarte ikke å lese {failed.length === 1 ? "ett bilag" : `${failed.length} bilag`}</strong>
          {" "}({failed.map((d) => d.original_filename ?? "uten navn").join(", ")}).
          {failed[0].ai_error && <div className="small" style={{ marginTop: 6, overflowWrap: "anywhere" }}>{failed[0].ai_error}</div>}
          {canRunAi && <div className="row" style={{ gap: 8, marginTop: 10 }}>
            <button className="ghost" style={{ minHeight: 40 }} disabled={retrying} onClick={() => void retryFailed()}>
              <RefreshCw size={16} /> Prøv igjen
            </button>
          </div>}
        </Notice>
      )}
      {waiting > 0 && (
        <div className="alert">
          <Loader2 size={18} className="spinner" style={{ border: 0 }} />
          <span>
            {waiting} bilag leses av KI-en.{" "}
            {slow && canRunAi ? "Dette tar lenger tid enn vanlig. Bruk «Test KI-en» nederst for å se om KI-en svarer." : "Siden oppdateres av seg selv."}
          </span>
        </div>
      )}
      {selecting && (
        <div className="card bulk-bar">
          <div className="grow">
            <strong>{selected.size} valgt</strong>
            <div className="muted small">Bilag med merknader kontrolleres enkeltvis.</div>
          </div>
          <button className="ghost" style={{ minHeight: 40 }}
            onClick={() => setSelected(selected.size === ready.length ? new Set() : new Set(ready.map((p) => p.id)))}>
            {selected.size === ready.length ? "Fjern alle" : `Velg alle klare (${ready.length})`}
          </button>
          <button className="primary" disabled={selected.size === 0 || busy} onClick={() => void review()}>
            Se oppsummering
          </button>
          <button className="icon" aria-label="Avbryt valg" title="Avbryt" onClick={stopSelecting}><X size={18} /></button>
        </div>
      )}
      {pending.error || manual.error || docs.error ? null : pending.loading || manual.loading ? (
        <Loading />
      ) : items.length === 0 ? (
        <EmptyState
          icon={waiting ? <Inbox size={34} /> : <PartyPopper size={34} />}
          title={waiting ? "Snart klart" : "Alt er kontrollert"}
          action={canRunAi && <Link className="button primary" to={`/c/${cid}/opplasting`}>Last opp kvittering</Link>}
        >
          Nye bilag dukker opp her når KI-en har lest dem.
        </EmptyState>
      ) : (
        <div className="card list inbox-results">
          {visible.length === 0 && <p role="status">Ingen bilag passer til søket eller filteret.</p>}
          {visible.map((p) => {
            const name = p.extraction?.supplier_name ?? p.draft?.description ?? "Bilag uten forslag";
            const body = (
              <>
                <span className="grow">
                  <span className="title" style={{ display: "block" }}>{name}</span>
                  <span className="sub" style={{ display: "block" }}>
                    {p.draft ? formatDate(p.draft.voucher_date) : "Mangler opplysninger"}
                    {p.draft?.description && !p.draft.description.startsWith(name) ? ` · ${p.draft.description}` : ""}
                  </span>
                  {duplicates.has(p.id) && <span style={{ display: "block", marginTop: 8 }}>
                    <StatusBadge tone="warn">Mulig duplikat</StatusBadge>
                  </span>}
                  {(p.status !== "pending" || p.warnings.length > 0) && (
                    <span style={{ display: "block", marginTop: 8 }}>
                      {p.status !== "pending"
                        ? <StatusBadge tone={STATUS_TONE[p.status]}>{STATUS_LABEL[p.status]}</StatusBadge>
                        : <StatusBadge tone="warn">{p.warnings.length} merknad{p.warnings.length > 1 ? "er" : ""}</StatusBadge>}
                    </span>
                  )}
                </span>
                {p.extraction?.total_amount_ore != null && (
                  <span className="amount"><Amount ore={p.extraction.total_amount_ore} kr /></span>
                )}
              </>
            );
            if (selecting) {
              const ok = bulkReady(p) && !duplicates.has(p.id);
              return (
                <label key={p.id} className={`item check select-item${ok ? "" : " disabled"}`}>
                  <input type="checkbox" checked={selected.has(p.id)} disabled={!ok}
                    aria-label={`Velg ${name}`} onChange={() => toggle(p.id)} />
                  {body}
                </label>
              );
            }
            return (
              <Link key={p.id} to={p.id} className="item">
                <span aria-hidden><Avatar name={name} tone={duplicates.has(p.id) ? "honey" : "brand"} /></span>
                {body}
                <ChevronRight className="chev" size={18} />
              </Link>
            );
          })}
        </div>
      )}
      {canRunAi && (failed.length > 0 || slow || items.length === 0) && <AiSelftest cid={cid} />}
    </div>
  );
}

function BulkReview({ summary, result, onApprove, onCancel, onDone }: {
  summary: BulkSummary;
  result: BulkResult | null;
  onApprove: () => Promise<void>;
  onCancel: () => void;
  onDone: () => void;
}) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const n = summary.items.length;
  const label = Object.fromEntries(summary.items.map((i) => [i.proposal_id, i.label]));

  if (result) {
    const failed = result.results.filter((r) => !r.ok);
    return (
      <div className="stack">
        <PageHead eyebrow="Massegodkjenning" title={<><em>{result.approved}</em> bilag bokført</>} />
        {failed.length === 0
          ? <Notice kind="ok">Alle de valgte bilagene er bokført.</Notice>
          : <Notice kind="warn">{failed.length} bilag ble ikke bokført og ligger fortsatt i innboksen.</Notice>}
        <div className="card list">
          {result.results.map((r) => (
            <div key={r.proposal_id} className="item">
              <span className="grow">
                <span className="title" style={{ display: "block", fontSize: "1.1rem" }}>{label[r.proposal_id] ?? "Bilag"}</span>
                <span className="sub" style={{ display: "block" }}>{r.ok ? `Bilag ${r.voucher}` : r.message}</span>
              </span>
              <StatusBadge tone={r.ok ? "ok" : "warn"}>{r.ok ? "Bokført" : "Ikke bokført"}</StatusBadge>
            </div>
          ))}
        </div>
        <button className="primary block" onClick={onDone}>Tilbake til innboksen</button>
      </div>
    );
  }

  return (
    <div className="stack">
      <PageHead eyebrow="Massegodkjenning" title={<>Kontroller <em>{n}</em> bilag</>} />
      <section className="card tinted stack-sm">
        <div className="spread">
          <span className="muted small">Sum som bokføres</span>
          <span className="num" style={{ fontSize: "1.4rem" }}><Amount ore={summary.total_ore} /> <em>kr</em></span>
        </div>
        {summary.by_account.map((a) => (
          <div key={a.account} className="spread small">
            <span><span className="acc-no">{a.account}</span>{a.name}</span>
            <Amount ore={a.amount_ore} />
          </div>
        ))}
      </section>

      {summary.excluded.length > 0 && (
        <Notice kind="warn">
          {summary.excluded.length} bilag er ikke med: {summary.excluded.map((e) => `${e.label ?? "Bilag"} (${e.reason.toLowerCase()})`).join(", ")}.
        </Notice>
      )}

      <div className="card list">
        {summary.items.map((i) => (
          <div key={i.proposal_id} className="item" style={{ alignItems: "flex-start" }}>
            <span className="grow">
              <span className="title" style={{ display: "block", fontSize: "1.1rem" }}>{i.label}</span>
              <span className="sub" style={{ display: "block" }}>{formatDate(i.voucher_date)} · {i.description}</span>
              <span className="sub mono" style={{ display: "block", marginTop: 6 }}>
                {i.lines.map((l) => `${l.account}${l.vat_code && !l.is_vat ? ` (MVA ${l.vat_code})` : ""}`).join(" · ")}
              </span>
            </span>
            <span className="amount" style={{ flex: "none" }}><Amount ore={i.total_ore} /></span>
          </div>
        ))}
      </div>

      {n > 0 ? (
        <section className="card stack">
          <label className="check confirm">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>Jeg har kontrollert oppsummeringen og vil bokføre {n} bilag. Bokførte bilag kan ikke endres,
              bare reverseres.</span>
          </label>
          <ErrorBox error={error} />
          <button className="primary block" disabled={!checked || busy} onClick={async () => {
            setBusy(true); setError(null);
            try { await onApprove(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
            finally { setBusy(false); }
          }}>
            <CheckCheck size={18} /> Bokfør {n} bilag
          </button>
          <button className="ghost block" onClick={onCancel}>Avbryt</button>
        </section>
      ) : (
        <button className="block" onClick={onCancel}>Tilbake</button>
      )}
    </div>
  );
}
