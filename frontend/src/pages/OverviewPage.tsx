import { useState } from "react";
import { Link, useOutletContext, useParams } from "react-router-dom";
import {
  ArrowRight, CalendarDays, CheckCheck, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
  FilePlus2, FileQuestion, FileUp, Inbox, Landmark, ListChecks, PenLine, Receipt, Wallet,
} from "lucide-react";
import { Amount, ErrorBox, StatusBadge, type Tone } from "../components/ui";
import { MonthChart } from "../components/MonthChart";
import type { Overview } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, formatDateLong, formatOre, monthShort } from "../lib/money";
import { useLoad } from "../lib/useLoad";
import "./overview.css";

export default function OverviewPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const { writer } = useOutletContext<{ writer: boolean }>();
  const { data, error, loading, reload } = useLoad(() => api.overview(cid), [api, cid]);

  return (
    <div className="overview">
      <div className="overview-heading">
        <h1>Status <em>i dag</em></h1>
        {data && (
          <time dateTime={data.as_of}><CalendarDays size={16} aria-hidden />{formatDateLong(data.as_of)}</time>
        )}
      </div>
      <ErrorBox error={error} />
      {error && <button onClick={() => void reload()}>Prøv igjen</button>}
      {loading ? (
        <div className="overview-loading" aria-busy="true" aria-label="Laster oversikt">
          <div className="skeleton" /><div className="skeleton" />
        </div>
      ) : data && <OverviewBody cid={cid} d={data} writer={writer} />}
    </div>
  );
}

export function OverviewBody({ cid, d, writer }: { cid: string; d: Overview; writer: boolean }) {
  const tasks = d.tasks;
  const missing = tasks.missing_documents + tasks.to_review + tasks.needs_manual + tasks.bank_matches;
  const empty = d.safe_to_spend.cash_ore === 0 && d.safe_to_spend.reserved_ore === 0 &&
    d.year.income_ore === 0 && d.year.costs_ore === 0 && !d.year.months.some(m => m.result_ore);
  const deadlines = d.deadlines.filter(x => writer || x.kind === "vat_return");
  const payroll = deadlines.some(x => x.kind !== "vat_return");
  return (
    <>
      <Balance cid={cid} d={d} missing={missing} />
      <div className="overview-columns">
        <div className="overview-inbox">
          <Tasks cid={cid} t={tasks} />
          <section className="ov-panel ov-deadline" aria-labelledby="deadline-title">
            <h2 id="deadline-title">Neste <em>{payroll ? "frister" : "MVA-frist"}</em></h2>
            {deadlines.length === 0 ? (
              <p className="muted small">Ingen MVA-frist å vise. Sjekk andre frister separat.</p>
            ) : deadlines.map(x => <Deadline key={x.kind + x.due} cid={cid} x={x} />)}
          </section>
        </div>
        <section className="ov-panel year-view" aria-labelledby="year-heading">
          <div className="ov-heading">
            <h2 id="year-heading">Året <em>så langt</em></h2>
            <Link to={`/c/${cid}/rapport`} className="ov-more">Saldobalanse <ArrowRight size={16} /></Link>
          </div>
          {empty ? (
            <div className="year-start">
              <span className="action-icon"><Receipt size={23} aria-hidden /></span>
              <h3>Her får du oversikten for {d.year.year}</h3>
              <p>Inntekter, kostnader og resultat vises etter første bokføring.</p>
              {writer && <Link className="button primary" to={`/c/${cid}/opplasting`}>Last opp første bilag <ArrowRight size={16} /></Link>}
            </div>
          ) : (
            <>
              <dl className="year-totals">
                <div><dt>Inntekter</dt><dd><Amount ore={d.year.income_ore} /></dd></div>
                <div><dt>Kostnader</dt><dd><Amount ore={d.year.costs_ore} /></dd></div>
                <div><dt>Resultat</dt><dd><Amount ore={d.year.result_ore} /></dd></div>
              </dl>
              <MonthChart months={d.year.months} year={d.year.year} />
            </>
          )}
        </section>
      </div>
      {writer && <nav aria-label="Snarveier" className="ov-shortcuts">
        <Link to={`/c/${cid}/opplasting`}><Receipt size={18} /> Nytt bilag</Link>
        <Link to={`/c/${cid}/faktura/ny`}><FilePlus2 size={18} /> Ny faktura</Link>
        <Link to={`/c/${cid}/bank`}><FileUp size={18} /> Importer kontoutskrift</Link>
      </nav>}
    </>
  );
}

function Balance({ cid, d, missing }: { cid: string; d: Overview; missing: number }) {
  const s = d.safe_to_spend;
  const [open, setOpen] = useState(false);
  const digits = formatOre(s.available_ore).length;
  const inbox = d.tasks.to_review + d.tasks.needs_manual > 0;
  return (
    <section aria-labelledby="balance-title" className="balance">
      <div className="balance-sky">
        <h2 id="balance-title"><Wallet size={18} aria-hidden /> Beregnet rest</h2>
        <div className={`balance-value${digits > 15 ? " very-long" : digits > 11 ? " long" : ""}`}>
          <Amount ore={s.available_ore} size="xl" kr />
        </div>
        <p className="balance-context">
          {s.available_ore < 0 ? "Anslaget er negativt. Sjekk avsetninger og innbetalinger."
            : "Anslag etter avsetninger. Sjekk nettbanken før bruk."}
        </p>
        <div className="balance-controls">
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="calculation">
            {open ? "Skjul beregning" : "Vis beregning"} <ChevronDown size={16} aria-hidden />
          </button>
          {missing > 0 && (
            <Link to={`/c/${cid}/${inbox ? "innboks" : "bank"}`}>
              <span>{missing} {missing === 1 ? "oppgave" : "oppgaver"} kan påvirke beløpet</span>
              <ChevronRight size={15} aria-hidden />
            </Link>
          )}
        </div>
      </div>
      <div className="balance-detail" id="calculation" hidden={!open}>
        <dl>
          <div><dt>Bokført bank og kontanter</dt><dd><Amount ore={s.cash_ore} /></dd></div>
          {s.reserves.filter(r => r.amount_ore > 0).map(r => (
            <div key={r.key}><dt>{r.label}</dt><dd>− <Amount ore={r.amount_ore} /></dd></div>
          ))}
          <div><dt>Rest etter avsetninger</dt><dd><Amount ore={s.available_ore} kr /></dd></div>
        </dl>
        <div className="calculation-notes">
          <h3>Slik beregnes anslaget</h3>
          <p>Fra bokført bank og kontanter trekker vi {formatOre(s.reserved_ore)} kr i avsetninger.</p>
          <p>{s.tax_closed ? "Året er avsluttet. Skatt viser bokført gjeld." : <>
            Vi anslår skatt med {(s.tax_rate_bp / 100).toLocaleString("nb-NO")} % av overskuddet før skatt.
            {d.org_form === "ENK" ? " Personlig skatt kan bli høyere. Sjekk forskuddsskatten din."
              : " Vi tar også med bokført skattegjeld."}
          </>}</p>
          {s.vat_receivable_ore > 0 && <p>Du har <Amount ore={s.vat_receivable_ore} kr /> MVA til gode. Dette er ikke regnet med.</p>}
          {s.available_ore < 0 && <p>Kontroller avsetninger og uregistrerte innbetalinger mot nettbanken.</p>}
        </div>
      </div>
    </section>
  );
}

function Tasks({ cid, t }: { cid: string; t: Overview["tasks"] }) {
  const [all, setAll] = useState(false);
  const items = [
    { n: t.overdue_invoices, label: "Forfalte fakturaer", to: "faktura", icon: CircleAlert, tone: "late" },
    { n: t.to_review, label: "Bilag til kontroll", to: "innboks", icon: Inbox, tone: "inbox" },
    { n: t.needs_manual, label: "Må fylles ut", to: "innboks", icon: PenLine, tone: "manual" },
    { n: t.bank_matches, label: "Koblinger å bekrefte", to: "bank", icon: Landmark, tone: "bank" },
    { n: t.missing_documents, label: "Mangler bilag", to: "bank", icon: FileQuestion, tone: "manual" },
  ];
  const pending = items.filter(item => item.n > 0);
  const total = pending.reduce((n, item) => n + item.n, 0);
  const ordered = all ? [...pending, ...items.filter(item => item.n === 0)] : pending;

  return (
    <section className="ov-panel tasks" aria-labelledby="tasks-title">
      <div className="ov-heading">
        <h2 id="tasks-title">Venter <em>på deg</em></h2>
        {total > 0 && <span className="task-total" aria-label={`${total} åpne`}>{total}</span>}
      </div>
      {total === 0 && !all && (
        <div className="all-done"><CheckCheck size={19} /> Ingen åpne oppgaver</div>
      )}
      <ul id="task-categories">
        {ordered.map(({ n, label, to, icon: Icon, tone }) => (
          <li key={label}>
            <Link to={`/c/${cid}/${to}`}>
              <span className={`action-icon ${n ? tone : "done"}`} aria-hidden>{n ? <Icon size={19} /> : <CircleCheck size={18} />}</span>
              <span className="grow">{label}</span>
              <strong>{n}</strong><ChevronRight size={16} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {pending.length < items.length && (
        <button type="button" aria-controls="task-categories" aria-expanded={all} onClick={() => setAll(!all)}>
          <ListChecks size={16} aria-hidden />{all ? "Vis bare åpne" : "Vis alle kategorier"}<ChevronDown size={15} aria-hidden />
        </button>
      )}
    </section>
  );
}

function Deadline({ cid, x }: { cid: string; x: Overview["deadlines"][number] }) {
  const [, m, day] = x.due.split("-").map(Number);
  const tone: Tone = x.days_left <= 7 ? "danger" : x.days_left <= 21 ? "warn" : "neutral";
  const when = x.days_left < 0 ? "Frist passert" : x.days_left === 0 ? "I dag"
    : x.days_left === 1 ? "I morgen" : `Om ${x.days_left} dager`;
  const vatPath = x.year && x.term ? `mva?year=${x.year}&term=${x.term}` : "mva";
  const to = `/c/${cid}/${x.kind === "vat_return" ? vatPath : "lonn"}`;
  return (
    <Link className="due-row" to={to}>
      <span className="due-calendar" aria-hidden><span>{monthShort(m)}</span>{day}</span>
      <span className="grow">
        <strong>{x.title}</strong>
        <span className="due-period">{x.detail}</span>
        <span className="due-date"><time dateTime={x.due}>{formatDate(x.due)}</time> <StatusBadge tone={tone}>{when}</StatusBadge></span>
      </span>
      <ChevronRight size={17} aria-hidden />
    </Link>
  );
}
