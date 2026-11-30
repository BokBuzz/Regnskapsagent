import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRightLeft, Boxes, CheckCircle2, ChevronDown, ChevronUp, ClipboardCheck, PackagePlus } from "lucide-react";
import { DateField } from "../components/DateField";
import { useToast } from "../components/Toast";
import { Amount, EmptyState, ErrorBox, Loading, Notice, PageHead, StatusBadge } from "../components/ui";
import type { StockItem, StockKind } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, formatOre, formatQuantity, oreToInput, parseKroner, parseQuantity, todayIso } from "../lib/money";
import { useLoad } from "../lib/useLoad";

const KIND_LABEL: Record<StockKind, string> = {
  receipt: "Varemottak", sale: "Salg", credit: "Kreditnota", adjustment: "Justering", count: "Varetelling",
};

/** Antall der «0» er gyldig (varetelling av tomt lager). */
function parseCount(input: string): number | null {
  return input.trim() === "0" ? 0 : parseQuantity(input);
}

/** Lager: antall og verdi per vare, varemottak og varetelling, og bokføring av beholdningsendring. */
export default function InventoryPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const [asOf, setAsOf] = useState(todayIso());
  const inv = useLoad(() => api.inventory(cid, asOf), [api, cid, asOf]);
  const company = useLoad(() => api.company(cid), [api, cid]);
  const canPost = company.data?.role === "owner" || company.data?.role === "accountant";
  const [open, setOpen] = useState<string | null>(null);
  const items = inv.data?.items ?? [];

  return (
    <div className="stack">
      <PageHead eyebrow="Lager" title={<>Varer på <em>lager</em></>}
        action={<div style={{ minWidth: 170 }}><DateField id="inv-asof" label="Per dato" value={asOf} onChange={setAsOf} /></div>} />
      <ErrorBox error={inv.error} />
      {inv.loading && !inv.data ? <Loading rows={3} /> : items.length === 0 ? (
        <EmptyState icon={<Boxes size={34} />} title="Ingen lagerførte varer ennå">
          Merk en vare som «Lagerført» under <Link to={`/c/${cid}/faktura/kunder?vis=varer`}>Varer</Link>. Da trekker
          fakturaene fra lageret, og du ser hva lageret er verdt.
        </EmptyState>
      ) : (
        <>
          <div className="tiles">
            <div className="tile"><div className="label">Lagerverdi</div><div className="value"><Amount ore={inv.data!.value_ore} /></div></div>
            <div className="tile"><div className="label">Bokført på 1460</div><div className="value"><Amount ore={inv.data!.booked_ore} /></div></div>
            <div className="tile"><div className="label">Varer</div><div className="value">{items.length}</div></div>
          </div>
          {inv.data!.negative.length > 0 && (
            <Notice kind="warn">Negativt antall på {inv.data!.negative.join(", ")}. Registrer varemottak eller tell varen.</Notice>
          )}
          <section className="card" style={{ padding: 0 }}>
            <div className="list" style={{ padding: "0 18px" }}>
              {items.map((it) => (
                <StockRow key={it.product_id} cid={cid} item={it} canPost={canPost} open={open === it.product_id}
                  onToggle={() => setOpen(open === it.product_id ? null : it.product_id)}
                  onChanged={() => void inv.reload()} />
              ))}
            </div>
          </section>
          <ChangeCard cid={cid} canPost={canPost} onDone={() => void inv.reload()} data={inv.data!} />
        </>
      )}
    </div>
  );
}

function StockRow({ cid, item, canPost, open, onToggle, onChanged }: {
  cid: string; item: StockItem; canPost: boolean; open: boolean; onToggle: () => void; onChanged: () => void;
}) {
  return (
    <div className="stack-sm" style={{ borderBottom: "1px solid var(--border)", padding: "14px 0" }}>
      <button className="stock-row" style={{ display: "flex", alignItems: "center", gap: 12, border: 0, padding: 0, width: "100%",
        textAlign: "left", background: "none", boxShadow: "none", color: "inherit", minHeight: 0,
        whiteSpace: "normal", justifyContent: "flex-start", fontSize: "inherit", letterSpacing: "normal" }}
        onClick={onToggle} aria-expanded={open}>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: "block", fontWeight: 600 }}>{item.name}</span>
          <span className="muted small" style={{ display: "block" }}>
            Snitt innkjøpspris {formatOre(item.avg_cost_ore)} kr
            {item.last_count ? ` · telt ${formatDate(item.last_count)}` : " · ikke telt"}
          </span>
        </span>
        <span className="stack-sm" style={{ textAlign: "right", flex: "none" }}>
          <span className="num" style={{ display: "block", fontWeight: 600, color: item.quantity_milli < 0 ? "var(--err)" : undefined }}>
            {formatQuantity(item.quantity_milli)} {item.unit}</span>
          <span className="muted small" style={{ display: "block" }}><Amount ore={item.value_ore} /></span>
        </span>
        {open ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>
      {open && <StockDetail cid={cid} item={item} canPost={canPost} onChanged={onChanged} />}
    </div>
  );
}

function StockDetail({ cid, item, canPost, onChanged }: {
  cid: string; item: StockItem; canPost: boolean; onChanged: () => void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const moves = useLoad(() => api.stockMovements(cid, item.product_id), [api, cid, item.product_id]);
  const [kind, setKind] = useState<"receipt" | "count" | "adjustment">("receipt");
  const [day, setDay] = useState(todayIso());
  const [qty, setQty] = useState("");
  const [out, setOut] = useState(false);
  const [cost, setCost] = useState(item.avg_cost_ore ? oreToInput(item.avg_cost_ore) : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = kind === "count" ? parseCount(qty) : parseQuantity(qty);
  const c = cost.trim() ? parseKroner(cost) : null;
  const valid = q !== null && (kind !== "receipt" || (c !== null && c >= 0)) && (kind !== "adjustment" || note.trim() !== "");

  async function save() {
    if (q === null) return;
    setBusy(true); setError(null);
    try {
      await api.addStockMovement(cid, {
        product_id: item.product_id, kind, movement_date: day,
        quantity_milli: kind === "adjustment" && out ? -q : q,
        unit_cost_ore: kind === "receipt" ? c : null, note: note.trim() || null,
      });
      toast(kind === "count" ? "Varetellingen er lagret" : kind === "receipt" ? "Varemottaket er lagret" : "Justeringen er lagret", "ok");
      setQty(""); setNote("");
      await moves.reload();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack" style={{ paddingTop: 6 }}>
      {canPost && (
        <div className="card tinted stack-sm">
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }} role="tablist">
            {(["receipt", "count", "adjustment"] as const).map((k) => (
              <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "primary" : "ghost"}
                onClick={() => setKind(k)}>
                {k === "receipt" ? <PackagePlus size={16} /> : k === "count" ? <ClipboardCheck size={16} /> : <ArrowRightLeft size={16} />}
                {" "}{KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="form-grid">
            <div><DateField id={`m-day-${item.product_id}`} label="Dato" value={day} onChange={setDay} /></div>
            <div>
              <label htmlFor={`m-qty-${item.product_id}`}>{kind === "count" ? `Talt antall (${item.unit})` : `Antall (${item.unit})`}</label>
              <input id={`m-qty-${item.product_id}`} inputMode="decimal" className="num right" value={qty}
                onChange={(e) => setQty(e.target.value)} placeholder={kind === "count" ? formatQuantity(Math.max(item.quantity_milli, 0)) : "1"} />
            </div>
            {kind === "receipt" && (
              <div>
                <label htmlFor={`m-cost-${item.product_id}`}>Innkjøpspris per {item.unit} eks. MVA</label>
                <input id={`m-cost-${item.product_id}`} inputMode="decimal" className="num right" value={cost}
                  onChange={(e) => setCost(e.target.value)} placeholder="0,00" />
              </div>
            )}
            {kind === "adjustment" && (
              <label className="check">
                <input type="checkbox" checked={out} onChange={(e) => setOut(e.target.checked)} />
                <span>Ta ut av lageret (svinn, egen bruk, skade)</span>
              </label>
            )}
            <div style={{ gridColumn: "1 / -1" }}>
              <label htmlFor={`m-note-${item.product_id}`}>{kind === "adjustment" ? "Begrunnelse" : "Merknad (valgfritt)"}</label>
              <input id={`m-note-${item.product_id}`} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)}
                placeholder={kind === "receipt" ? "F.eks. leverandør og fakturanummer" : kind === "count" ? "Årstelling" : "F.eks. knust i transport"} />
            </div>
          </div>
          {kind === "count" && q !== null && (
            <p className="muted small" style={{ margin: 0 }}>Bokbuzz har {formatQuantity(item.quantity_milli)} {item.unit}.
              Tellingen gir en endring på {formatQuantity(q - item.quantity_milli)} {item.unit}.</p>
          )}
          <ErrorBox error={error} />
          <div><button className="primary" disabled={busy || !valid} onClick={() => void save()}>Lagre {KIND_LABEL[kind].toLowerCase()}</button></div>
        </div>
      )}
      {moves.loading ? <Loading rows={2} /> : (
        <table className="dt">
          <thead><tr><th>Dato</th><th>Hva</th><th className="right">Antall</th></tr></thead>
          <tbody>
            {(moves.data ?? []).map((m) => (
              <tr key={m.id}>
                <td>{formatDate(m.movement_date)}</td>
                <td>{KIND_LABEL[m.kind]}
                  {m.invoice_id && <> · <Link to={`/c/${cid}/faktura/${m.invoice_id}`}>
                    {m.invoice_kind === "credit_note" ? "kreditnota" : "faktura"} {m.invoice_number}</Link></>}
                  {m.unit_cost_ore !== null && <span className="muted"> · {formatOre(m.unit_cost_ore)} kr</span>}
                  {m.note && <span className="muted"> · {m.note}</span>}</td>
                <td className="right num">{m.quantity_milli > 0 ? "+" : ""}{formatQuantity(m.quantity_milli)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function ChangeCard({ cid, canPost, data, onDone }: {
  cid: string; canPost: boolean; data: import("../lib/api").Inventory; onDone: () => void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const diff = data.difference_ore;

  async function post() {
    if (!data.content_hash) return;
    setBusy(true); setError(null);
    try {
      await api.postInventoryChange(cid, data.as_of, data.content_hash);
      toast("Beholdningsendringen er bokført", "ok");
      setConfirmed(false);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <div className="spread">
        <div>
          <h2 className="h3"><ArrowRightLeft size={16} style={{ verticalAlign: "-2px" }} /> Lagerverdi i regnskapet</h2>
          <p className="muted small" style={{ margin: 0 }}>Innkjøp føres som varekjøp. Ved årsslutt, eller når du vil, bokføres
            endringen i lagerverdi mellom 1460 Varelager og 4090 Beholdningsendring.</p>
        </div>
        {data.status === "posted" && <StatusBadge tone="ok" icon={<CheckCircle2 size={12} />}>Bokført</StatusBadge>}
        {data.status === "in_balance" && <StatusBadge tone="ok" icon={<CheckCircle2 size={12} />}>Stemmer</StatusBadge>}
      </div>
      {data.status === "future" ? (
        <p className="muted small" style={{ margin: 0 }}>Velg dagens dato eller en dato bak i tid for å bokføre.</p>
      ) : data.status === "ready" ? (
        <>
          <table className="dt">
            <thead><tr><th>Konto</th><th className="right">Beløp</th></tr></thead>
            <tbody>
              <tr><td><span className="acc-no">1460</span>Varelager</td><td className="right"><Amount ore={diff} /></td></tr>
              <tr><td><span className="acc-no">4090</span>Beholdningsendring</td><td className="right"><Amount ore={-diff} /></td></tr>
            </tbody>
          </table>
          {canPost ? (
            <>
              <label className="check confirm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>Bokfør lagerverdi {formatOre(data.value_ore)} kr per {formatDate(data.as_of)}:
                  {diff > 0 ? " økning" : " reduksjon"} på {formatOre(Math.abs(diff))} kr.</span>
              </label>
              <ErrorBox error={error} />
              <div><button className="primary" disabled={!confirmed || busy} onClick={() => void post()}>
                {busy ? "Bokfører …" : "Bokfør beholdningsendring"}</button></div>
            </>
          ) : <Notice>Bare eier og regnskapsfører kan bokføre.</Notice>}
        </>
      ) : data.voucher ? (
        <Link to={`/c/${cid}/bilag/${data.voucher.id}`} className="button ghost" style={{ alignSelf: "flex-start" }}>
          Se bilag {data.voucher.series}{data.voucher.number}</Link>
      ) : null}
    </section>
  );
}
