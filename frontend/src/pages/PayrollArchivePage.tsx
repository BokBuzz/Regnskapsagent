import { ArrowLeft, ChevronRight, FileText, Wallet } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { Amount, EmptyState, ErrorBox, Loading, Notice, PageHead, StatusBadge } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/money";
import { useLoad } from "../lib/useLoad";

const label = (y: number, m: number) =>
  new Intl.DateTimeFormat("nb-NO", { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));

export default function PayrollArchivePage() {
  const { cid = "", rid } = useParams();
  const { api } = useAuth();
  const runs = useLoad(() => rid ? Promise.resolve([]) : api.payrollRuns(cid), [api, cid, rid]);
  const detail = useLoad(() => rid ? api.payrollRun(cid, rid) : Promise.resolve(null), [api, cid, rid]);
  const archive = `/c/${cid}/lonn`;
  const error = rid ? detail.error : runs.error;
  const s = detail.data;
  return (
    <div className="stack">
      {rid && <Link to={archive} className="muted row"><ArrowLeft size={16} /> Alle kjøringer</Link>}
      <PageHead eyebrow="Lønn · kun lesing" title={s ? label(s.run.year, s.run.month) : <>Lønns<em>arkiv</em></>} />
      <Notice>Her finner du tidligere kjøringer og lønnsslipper. Bruk eget lønnssystem for ny lønn,
        utbetalinger og rapportering. Bokbuzz sender ingen betalinger.</Notice>
      {error ? <ErrorBox error={error} /> : (rid ? !s : !runs.data) ? <Loading rows={3} /> : null}
      {!rid && runs.data?.length === 0 && (
        <EmptyState icon={<Wallet size={26} />} title="Ingen tidligere lønnskjøringer">Når det finnes historikk for dette firmaet, vises den her.</EmptyState>
      )}
      {!rid && !!runs.data?.length && (
        <section className="card stack">
          {runs.data.map(r => (
            <Link className="spread history-link" key={r.id} to={`${archive}/${r.id}`}>
              <div>
                <strong>{label(r.year, r.month)}</strong>
                <div className="muted small">Lønnsdato {formatDate(r.pay_date)} · {r.employees} ansatte</div>
              </div>
              <div className="row">
                <StatusBadge>{r.status === "approved" ? "Godkjent" : r.status === "reversed" ? "Reversert" : "Utkast"}</StatusBadge>
                <ChevronRight size={16} aria-hidden />
              </div>
            </Link>
          ))}
        </section>
      )}
      {s && (
        <>
          {s.run.status !== "approved" && <Notice kind="warn">
            {s.run.status === "reversed" ? "Kjøringen er reversert." : "Dette er et uavsluttet utkast."}
            {" "}Beløpene skal ikke brukes til betaling.
          </Notice>}
          <section className="card stack">
            <div className="spread"><span>Lønnsdato</span><strong>{formatDate(s.run.pay_date)}</strong></div>
            <div className="spread"><span>Bruttolønn</span><Amount ore={s.totals.gross_ore} /></div>
            <div className="spread"><span>Forskuddstrekk</span><Amount ore={s.totals.tax_ore} /></div>
            <div className="spread"><strong>Netto</strong><Amount ore={s.totals.net_ore} /></div>
            {s.run.voucher_id && <Link to={`/c/${cid}/bilag/${s.run.voucher_id}`}>Åpne lønnsbilaget</Link>}
          </section>
          {s.run.status === "approved" && (
            <section className="card stack">
              <h2>Lønnsslipper</h2>
              {s.lines.map(line => (
                <Link key={line.employee_id} to={`${archive}/${s.run.id}/slipp/${line.employee_id}`}
                  className="spread history-link">
                  <span className="row"><FileText size={16} aria-hidden />{line.name}</span>
                  <span className="row"><Amount ore={line.net_ore} /><ChevronRight size={16} aria-hidden /></span>
                </Link>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
