import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FilePlus2, FileText, Settings, Users } from "lucide-react";
import { DataTable } from "../components/DataTable";
import { Amount, EmptyState, ErrorBox, Loading, Notice, PageHead, StatusBadge } from "../components/ui";
import type { InvoiceRow, InvoiceStatus } from "../lib/api";
import { useAuth } from "../lib/auth";
import { INVOICE_STATUS } from "../lib/invoice";
import { formatDate } from "../lib/money";
import { useLoad } from "../lib/useLoad";

type Filter = "all" | "open" | "overdue" | "draft" | "paid";
const FILTERS: { key: Filter; label: string; match: (s: InvoiceStatus) => boolean }[] = [
  { key: "all", label: "Alle", match: () => true },
  { key: "open", label: "Ubetalte", match: (s) => s === "unpaid" || s === "overdue" || s === "partly_paid" },
  { key: "overdue", label: "Forfalte", match: (s) => s === "overdue" },
  { key: "draft", label: "Utkast", match: (s) => s === "draft" },
  { key: "paid", label: "Betalte", match: (s) => s === "paid" },
];

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const s = INVOICE_STATUS[status];
  return <StatusBadge tone={s.tone} outline={s.outline}>{s.label}</StatusBadge>;
}

export default function InvoicesPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, loading } = useLoad(() => Promise.all([api.invoices(cid), api.invoiceSettings(cid)]), [api, cid]);
  const [rows, settings] = data ?? [null, null];

  const totals = useMemo(() => {
    const all = rows ?? [];
    const open = all.filter((r) => FILTERS[1].match(r.derived_status));
    const overdue = all.filter((r) => r.derived_status === "overdue");
    return {
      outstanding: open.reduce((s, r) => s + r.outstanding_ore, 0),
      openCount: open.length,
      overdue: overdue.reduce((s, r) => s + r.outstanding_ore, 0),
      overdueCount: overdue.length,
      drafts: all.filter((r) => r.derived_status === "draft").length,
    };
  }, [rows]);
  const shown = (rows ?? []).filter((r) => FILTERS.find((f) => f.key === filter)!.match(r.derived_status));

  return (
    <div className="stack">
      <PageHead eyebrow="Salg" title={<>Faktura<em>er</em></>}
        action={<Link className="button primary" to="ny"><FilePlus2 size={18} /> Ny faktura</Link>} />
      <div className="links">
        <Link className="button ghost" to="kunder"><Users size={16} /> Kunder og varer</Link>
        <Link className="button ghost" to="innstillinger"><Settings size={16} /> Innstillinger</Link>
      </div>
      <ErrorBox error={error} />
      {data && !settings && (
        <Notice kind="warn">
          Før du kan sende første faktura trenger vi kontonummeret kunden skal betale til.{" "}
          <Link to="innstillinger">Legg inn fakturainnstillinger</Link>.
        </Notice>
      )}
      {loading ? <Loading /> : !rows?.length ? (
        <EmptyState icon={<FileText size={34} />} title="Ingen fakturaer ennå"
          action={<Link className="button primary" to="ny">Lag første faktura</Link>}>
          Fakturaen får KID automatisk. Når kunden betaler med KID, kjenner banken igjen innbetalingen og
          foreslår å markere fakturaen som betalt.
        </EmptyState>
      ) : (
        <>
          <div className="kpis">
            <button className={`kpi ${filter === "open" ? "on" : ""}`} onClick={() => setFilter("open")}>
              <span className="label">Utestående</span>
              <Amount ore={totals.outstanding} size="lg" kr />
              <span className="muted small">{totals.openCount} {totals.openCount === 1 ? "faktura" : "fakturaer"}</span>
            </button>
            <button className={`kpi ${filter === "overdue" ? "on" : ""} ${totals.overdueCount ? "danger" : ""}`}
              onClick={() => setFilter("overdue")}>
              <span className="label">Forfalt</span>
              <Amount ore={totals.overdue} size="lg" kr />
              <span className="muted small">{totals.overdueCount ? `${totals.overdueCount} må purres` : "Ingen forfalte"}</span>
            </button>
            <button className={`kpi ${filter === "draft" ? "on" : ""}`} onClick={() => setFilter("draft")}>
              <span className="label">Utkast</span>
              <span className="amt lg">{totals.drafts}</span>
              <span className="muted small">ikke sendt</span>
            </button>
          </div>
          <div className="seg" role="tablist" aria-label="Filter">
            {FILTERS.map((f) => (
              <button key={f.key} role="tab" aria-selected={filter === f.key} className={filter === f.key ? "on" : ""}
                onClick={() => setFilter(f.key)}>{f.label}</button>
            ))}
          </div>
          <section className="card" style={{ padding: 0, overflow: "hidden" }}>
            <DataTable<InvoiceRow>
              caption="Fakturaer"
              rows={shown}
              rowKey={(r) => r.id}
              onOpen={(r) => navigate(r.derived_status === "draft" ? `${r.id}/rediger` : r.id)}
              empty={<div className="muted" style={{ padding: 24 }}>Ingen fakturaer i dette utvalget.</div>}
              columns={[
                { key: "no", header: "Nr.", width: "80px", mobile: "hide",
                  sortValue: (r) => r.number ?? Number.MAX_SAFE_INTEGER,
                  render: (r) => <span className="num">{r.number ?? "–"}</span> },
                { key: "customer", header: "Kunde", mobile: "primary", sortValue: (r) => r.customer_name,
                  render: (r) => (
                    <span>
                      <span style={{ fontWeight: 550 }}>{r.customer_name}</span>
                      {r.kind === "credit_note" && <span className="muted"> · kreditnota</span>}
                      <span className="muted m-only"> · {r.number ? `nr. ${r.number}` : "utkast"}</span>
                    </span>
                  ) },
                { key: "date", header: "Fakturadato", width: "120px", mobile: "hide", sortValue: (r) => r.issue_date,
                  render: (r) => <span className="tnum muted">{formatDate(r.issue_date)}</span> },
                { key: "due", header: "Forfall", width: "120px", mobile: "meta", sortValue: (r) => r.due_date,
                  render: (r) => <span className="tnum muted"><span className="m-only">Forfall </span>{formatDate(r.due_date)}</span> },
                { key: "status", header: "Status", width: "130px", mobile: "meta",
                  render: (r) => <InvoiceStatusBadge status={r.derived_status} /> },
                { key: "amount", header: "Beløp", width: "140px", align: "right", mobile: "right",
                  sortValue: (r) => r.amount_ore ?? 0,
                  render: (r) => <Amount ore={r.amount_ore ?? 0} /> },
                { key: "out", header: "Utestående", width: "140px", align: "right", mobile: "hide",
                  sortValue: (r) => r.outstanding_ore,
                  render: (r) => r.outstanding_ore ? <Amount ore={r.outstanding_ore} /> : <span className="muted">–</span> },
              ]}
            />
          </section>
        </>
      )}
    </div>
  );
}
