import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { BookCheck, Boxes, CalendarCheck, FolderKanban, CheckCircle2, FileCode2, Landmark, Scale, PieChart, Receipt, TrendingDown, TrendingUp, Users, Wallet, Wand2 } from "lucide-react";
import { DataTable } from "../components/DataTable";
import { Amount, EmptyState, ErrorBox, Loading, PageHead, StatusBadge, YearSelect } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";

const inRange = (acc: string, from: number, to: number) => {
  const n = Number(acc.slice(0, 4));
  return n >= from && n <= to;
};

export default function ReportPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const { data: company } = useLoad(() => api.company(cid), [api, cid]);
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, loading } = useLoad(
    () => api.trialBalance(cid, `${year}-01-01`, `${year}-12-31`),
    [api, cid, year],
  );

  const sum = (from: number, to: number) =>
    (data?.accounts ?? []).filter((a) => inRange(a.account, from, to)).reduce((s, a) => s + a.balance_ore, 0);
  const income = -sum(3000, 3999);
  const costs = sum(4000, 7999);
  const result = -sum(3000, 8799); // Før disponering, som i årsavslutningen.
  const vat = -sum(2700, 2740); // positivt = skyldig, negativt = til gode

  return (
    <div className="stack">
      <PageHead eyebrow={`Regnskapsåret ${year}`} title={<>Året <em>så langt</em></>} action={<YearSelect year={year} onChange={setYear} />} />
      <nav className="links" aria-label="Regnskap">
        <Link className="button m-only-inline" to={`/c/${cid}/bank`}><Landmark size={16} /> Bank</Link>
        <Link className="button" to={`/c/${cid}/bilag`}><BookCheck size={16} /> Bokførte bilag</Link>
        <Link className="button" to={`/c/${cid}/mva`}><Receipt size={16} /> MVA-melding</Link>
        <Link className="button" to={`/c/${cid}/inngaende-balanse`}><Scale size={16} /> Inngående balanse</Link>
        <Link className="button" to={`/c/${cid}/saft`}><FileCode2 size={16} /> SAF-T</Link>
        <Link className="button" to={`/c/${cid}/regler`}><Wand2 size={16} /> Leverandørregler</Link>
        <Link className="button" to={`/c/${cid}/prosjekter`}><FolderKanban size={16} /> Prosjekter</Link>
        <Link className="button" to={`/c/${cid}/lager`}><Boxes size={16} /> Lager</Link>
        {company && !company.via_firm && ["owner", "accountant"].includes(company.role ?? "") &&
          <Link className="button" to={`/c/${cid}/lonn`}><Wallet size={16} /> Lønnsarkiv</Link>}
        <Link className="button" to={`/c/${cid}/arsoppgjor`}><CalendarCheck size={16} /> Årsoppgjør</Link>
        <Link className="button" to={`/c/${cid}/team`}><Users size={16} /> Team og abonnement</Link>
      </nav>
      <ErrorBox error={error} />
      {loading ? (
        <Loading rows={2} />
      ) : !data?.accounts.length ? (
        <EmptyState icon={<PieChart size={34} />} title={`Ingen bokføringer i ${year}`}
          action={<Link className="button primary" to={`/c/${cid}/opplasting`}>Last opp kvittering</Link>}>
          Tallene dine vises her så snart du har bokført det første bilaget.
        </EmptyState>
      ) : (
        <>
          <div className="tiles">
            <div className="tile wide">
              <div className="label">Resultat hittil (foreløpig)</div>
              <div className="value"><Amount ore={result} /> <em>kr</em></div>
            </div>
            <div className="tile">
              <div className="label"><TrendingUp size={14} /> Inntekter</div>
              <div className="value"><Amount ore={income} /></div>
            </div>
            <div className="tile">
              <div className="label"><TrendingDown size={14} /> Kostnader</div>
              <div className="value"><Amount ore={costs} /></div>
            </div>
            <Link className="tile sky" style={{ gridColumn: "1 / -1", textDecoration: "none" }} to={`/c/${cid}/mva`}>
              <div className="label"><Receipt size={14} /> Netto MVA-bevegelse i året · se utkast</div>
              <div className="value"><Amount ore={vat} /></div>
            </Link>
          </div>
          <section className="card stack" style={{ padding: 0 }}>
            <div className="spread" style={{ padding: "16px 18px 0" }}>
              <h2>Konto<em>bevegelser</em></h2>
              {data.total_ore === 0
                ? <StatusBadge tone="ok" icon={<CheckCircle2 size={13} />}>I balanse</StatusBadge>
                : <StatusBadge tone="danger">Ikke i balanse</StatusBadge>}
            </div>
            <DataTable
              caption={`Saldobalanse ${year}`}
              rows={data.accounts}
              rowKey={(a) => a.account}
              initialSort={{ key: "account", dir: "asc" }}
              columns={[
                { key: "account", header: "Konto", width: "90px", mobile: "meta", sortValue: (a) => a.account,
                  render: (a) => <span className="num muted">{a.account}</span> },
                { key: "name", header: "Navn", mobile: "primary", sortValue: (a) => a.name, render: (a) => a.name },
                { key: "balance", header: "Saldo", align: "right", mobile: "right", sortValue: (a) => a.balance_ore,
                  render: (a) => <Amount ore={a.balance_ore} /> },
              ]}
              footer={
                <tr>
                  <td data-hide-mobile />
                  <td className="primary-cell">Sum (skal være 0)</td>
                  <td className="right"><Amount ore={data.total_ore} /></td>
                </tr>
              }
            />
          </section>
        </>
      )}
    </div>
  );
}
