import { Link, useParams } from "react-router-dom";
import { CalendarClock, Camera, ChevronRight, FileUp, Info, PartyPopper } from "lucide-react";
import { Amount, ErrorBox, PageHead, StatusBadge, type Tone } from "../components/ui";
import { MonthChart } from "../components/MonthChart";
import type { Overview } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, formatDateLong, monthShort } from "../lib/money";
import { useLoad } from "../lib/useLoad";

/**
 * Oversikt for eieren: hva som er trygt å bruke, hva som venter, frister og året så langt.
 * Bare lesing. Tallene kommer fra hovedboken via /overview.
 */
export default function OverviewPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const { data, error, loading } = useLoad(() => api.overview(cid), [api, cid]);

  return (
    <div className="stack">
      <PageHead eyebrow={data ? `Per ${formatDateLong(data.as_of)}` : "Oversikt"} title={<>Status <em>i dag</em></>} />
      <ErrorBox error={error} />
      {loading ? <OverviewSkeleton /> : data ? <OverviewBody cid={cid} d={data} /> : null}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="ov-grid" aria-busy="true" aria-label="Laster">
      <div className="skeleton" style={{ height: 320 }} />
      <div className="stack-sm">
        <div className="skeleton" style={{ height: 150 }} />
        <div className="skeleton" style={{ height: 150 }} />
      </div>
    </div>
  );
}

function OverviewBody({ cid, d }: { cid: string; d: Overview }) {
  const s = d.safe_to_spend;
  const deadlines = d.deadlines.filter(x => x.kind === "vat_return");
  const missing = d.tasks.missing_documents + d.tasks.to_review + d.tasks.needs_manual + d.tasks.bank_matches;
  const shown = s.reserves.filter((r) => r.amount_ore > 0);
  const total = Math.max(1, Math.max(0, s.available_ore) + s.reserved_ore);
  const empty = s.cash_ore === 0 && s.reserved_ore === 0 && d.year.income_ore === 0 && d.year.costs_ore === 0;

  return (
    <div className="ov-grid">
      <section className="sts" aria-labelledby="sts-title">
        <div>
          <div id="sts-title" className="eyebrow">Anslag etter avsetninger</div>
          <div style={{ marginTop: 10 }}><Amount ore={s.available_ore} size="xl" kr /></div>
          <div className="of" style={{ marginTop: 8 }}>
            Basert på bokførte tall. Sjekk nettbanken før du bruker penger.
            {missing > 0 && <Link className="balance-check" to={`/c/${cid}/${d.tasks.to_review + d.tasks.needs_manual > 0 ? "innboks" : "bank"}`}>
              {missing} åpne oppgaver kan påvirke anslaget <ChevronRight size={16} />
            </Link>}
          </div>
        </div>
        <div className="sts-bar" role="img"
          aria-label={`${Math.round((Math.max(0, s.available_ore) / total) * 100)} prosent gjenstår i anslaget`}>
          {s.available_ore > 0 && <span className="free" style={{ width: `${(s.available_ore / total) * 100}%` }} />}
          {s.reserved_ore > 0 && <span className="res" style={{ width: `${(s.reserved_ore / total) * 100}%` }} />}
        </div>
        <div className="sts-list">
          <div className="r"><span>Bokført bank og kontanter</span><Amount ore={s.cash_ore} /></div>
          {shown.map((r) => (
            <div className="r" key={r.key}>
              <span>− {r.label}</span>
              <Amount ore={r.amount_ore} signed={false} />
            </div>
          ))}
          <div className="r total"><span>Beregnet rest</span><Amount ore={s.available_ore} /></div>
        </div>
        <p className="sts-note">
          <Info size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} aria-hidden />
          {s.tax_closed ? "Avsluttet år. Skatt viser bokført gjeld." : <>
            Vi anslår skatt med {(s.tax_rate_bp / 100).toLocaleString("nb-NO")} % av overskuddet før skatt.
            {d.org_form === "ENK" ? " Personlig skatt kan bli høyere. Sjekk forskuddsskatten din." :
              " Vi tar også med bokført skattegjeld."}
          </>}
          {s.vat_receivable_ore > 0 && <> Du har <Amount ore={s.vat_receivable_ore} kr /> MVA til gode, som ikke er regnet med.</>}
          {s.available_ore < 0 && <> Kontroller avsetninger og uregistrerte innbetalinger.</>}
        </p>
      </section>

      <div className="stack">
        <section className="card stack-sm">
          <div className="section-title"><h2>Venter <em>på deg</em></h2></div>
          <Tasks cid={cid} t={d.tasks} />
        </section>
        <section className="card">
          <div className="section-title"><h2>Neste <em>MVA-frist</em></h2></div>
          {deadlines.length === 0 ? (
            <p className="muted" style={{ paddingTop: 8 }}>Ingen MVA-frist å vise. Andre frister må sjekkes separat.</p>
          ) : deadlines.map((x) => <Deadline key={x.kind} cid={cid} x={x} />)}
        </section>
      </div>

      <section className="card stack span-2">
        <div className="section-title">
          <h2>Året <em>så langt</em></h2>
          <Link className="muted small" to={`/c/${cid}/rapport`}>Saldobalanse</Link>
        </div>
        {empty ? (
          <div className="row muted" style={{ gap: 10 }}>
            <PartyPopper size={18} aria-hidden /> Ingen bokføringer ennå i {d.year.year}. Last opp første kvittering for å komme i gang.
          </div>
        ) : (
          <>
            <div className="tiles year-tiles">
              <div className="tile"><div className="label">Inntekter</div><div className="value"><Amount ore={d.year.income_ore} /></div></div>
              <div className="tile"><div className="label">Kostnader</div><div className="value"><Amount ore={d.year.costs_ore} /></div></div>
              <div className="tile"><div className="label">Resultat</div><div className="value"><Amount ore={d.year.result_ore} /></div></div>
            </div>
            <MonthChart months={d.year.months} year={d.year.year} />
          </>
        )}
        <div className="quick">
          <Link className="button primary" to={`/c/${cid}/opplasting`}><Camera size={18} /> Nytt bilag</Link>
          <Link className="button" to={`/c/${cid}/bank`}><FileUp size={18} /> Importer kontoutskrift</Link>
        </div>
      </section>
    </div>
  );
}

function Tasks({ cid, t }: { cid: string; t: Overview["tasks"] }) {
  const items: { n: number; label: string; to: string; tone: Tone }[] = [
    { n: t.to_review, label: "Til kontroll", to: "innboks", tone: "info" },
    { n: t.needs_manual, label: "Må fylles ut", to: "innboks", tone: "warn" },
    { n: t.bank_matches, label: "Koblinger å bekrefte", to: "bank", tone: "ai" },
    { n: t.missing_documents, label: "Mangler bilag", to: "bank", tone: "danger" },
    { n: t.overdue_invoices, label: "Forfalte fakturaer", to: "faktura", tone: "danger" },
  ];
  if (items.every((i) => i.n === 0)) {
    return <div className="row" style={{ gap: 10, paddingTop: 6 }}><StatusBadge tone="ok">Alt er à jour</StatusBadge></div>;
  }
  return (
    <ul className="task-list">
      {items.map((i) => (
        <li key={i.label}>
          <Link className={`t-${i.n === 0 ? "zero" : i.tone}`} to={`/c/${cid}/${i.to}`}>
            <span className="grow">{i.label}</span>
            <span className="n">{i.n}</span>
            <ChevronRight size={18} className="chev" aria-hidden />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Deadline({ cid, x }: { cid: string; x: Overview["deadlines"][number] }) {
  const [, m, day] = x.due.split("-").map(Number);
  const tone: Tone = x.days_left <= 7 ? "danger" : x.days_left <= 21 ? "warn" : "neutral";
  const when = x.days_left === 0 ? "i dag" : x.days_left === 1 ? "i morgen" : `om ${x.days_left} dager`;
  const to = `/c/${cid}/mva?year=${x.year}&term=${x.term}`;
  return (
    <Link className="deadline" to={to} style={{ textDecoration: "none", color: "inherit" }}>
      <span className="cal-chip" aria-hidden><span className="m">{monthShort(m)}</span><span className="d">{day}</span></span>
      <span className="grow">
        <span style={{ display: "block", fontWeight: 650 }}>{x.title}</span>
        <span className="muted small">{x.detail} · frist {formatDate(x.due)}</span>
      </span>
      <StatusBadge tone={tone} icon={<CalendarClock size={12} aria-hidden />}>{when}</StatusBadge>
    </Link>
  );
}
