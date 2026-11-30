import { Fragment, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, CalendarCheck, CheckCircle2, Download, Lock, Plus, Truck } from "lucide-react";
import { DateField } from "../components/DateField";
import { useToast } from "../components/Toast";
import { Amount, EmptyState, ErrorBox, Loading, Notice, PageHead, StatusBadge } from "../components/ui";
import type { Account, FixedAsset, GroupingCode, NaeringPost, YearEnd } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate, formatOre, oreToInput, parseKroner, todayIso } from "../lib/money";
import { useLoad } from "../lib/useLoad";

const ACCOUNT_LABEL: Record<string, string> = { "8300": "Betalbar skatt", "2500": "Skyldig betalbar skatt",
  "8960": "Overføringer annen egenkapital", "2050": "Egenkapital" };

function defaultYear(): number {
  const now = new Date();
  return now.getMonth() < 6 ? now.getFullYear() - 1 : now.getFullYear();
}

/** Årsoppgjør: driftsmidler og avskrivninger, sjekkliste, skatt og resultatdisponering, og låsing av året. */
export default function YearEndPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const [year, setYear] = useState(defaultYear());
  const [taxQuery, setTaxQuery] = useState<number | null>(null);
  const status = useLoad(() => api.yearEnd(cid, year, taxQuery), [api, cid, year, taxQuery]);
  const assets = useLoad(() => api.fixedAssets(cid), [api, cid]);
  const company = useLoad(() => api.company(cid), [api, cid]);
  const canPost = company.data?.role === "owner" || company.data?.role === "accountant";
  const now = new Date().getFullYear();
  const reload = () => Promise.all([status.reload(), assets.reload()]);

  return (
    <div className="stack">
      <PageHead eyebrow="Årsoppgjør" title={<>Avslutt <em>året</em></>}
        action={<select aria-label="År" value={year} className="num"
          style={{ width: "auto", minHeight: 42, padding: "6px 12px", fontSize: "0.85rem" }}
          onChange={(e) => { setYear(Number(e.target.value)); setTaxQuery(null); }}>
          {[now, now - 1, now - 2].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>} />
      <ErrorBox error={status.error ?? assets.error} />
      <Assets cid={cid} canPost={canPost} data={assets.data} loading={assets.loading} onChanged={() => void reload()} />
      {!status.data ? <Loading rows={4} /> : (
        <>
          <DepreciationCard cid={cid} canPost={canPost} s={status.data} onDone={() => void reload()} />
          <Checklist s={status.data} />
          <CloseCard cid={cid} canPost={canPost} s={status.data} onTax={setTaxQuery} onDone={() => void reload()} />
          <SpecCard cid={cid} year={year} canPost={canPost} />
        </>
      )}
    </div>
  );
}

function Assets({ cid, canPost, data, loading, onChanged }: {
  cid: string; canPost: boolean; loading: boolean; onChanged: () => void;
  data: { assets: FixedAsset[]; accounts: { number: string; name: string }[] } | null;
}) {
  const [adding, setAdding] = useState(false);
  const list = data?.assets ?? [];
  return (
    <section className="card stack" style={{ padding: 0 }}>
      <div className="spread" style={{ padding: "16px 18px 0" }}>
        <div>
          <h2 className="h3"><Truck size={16} style={{ verticalAlign: "-2px" }} /> Driftsmidler</h2>
          <p className="muted small" style={{ margin: 0 }}>Kjøp på 30 000 kr eller mer som varer minst tre år, skal
            balanseføres og avskrives over levetiden.</p>
        </div>
        {canPost && !adding && <button className="ghost" onClick={() => setAdding(true)}><Plus size={16} /> Nytt</button>}
      </div>
      {adding && data && <AssetForm cid={cid} accounts={data.accounts} onDone={() => { setAdding(false); onChanged(); }}
        onCancel={() => setAdding(false)} />}
      {loading ? <Loading rows={2} /> : list.length === 0 ? (
        !adding && <div style={{ padding: "0 18px 16px" }}>
          <EmptyState icon={<Truck size={30} />} title="Ingen driftsmidler registrert">
            Har du kjøpt bil, maskiner eller utstyr for 30 000 kr eller mer, legg dem inn her.
          </EmptyState></div>
      ) : (
        <div className="table-wrap" style={{ padding: "0 18px 12px" }}>
          <table className="dt">
            <thead><tr><th>Driftsmiddel</th><th className="right">Kostpris</th><th className="right">Avskrevet</th>
              <th className="right">Bokført verdi</th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td><span style={{ fontWeight: 550 }}>{a.name}</span>
                    {a.status === "disposed" && <> <StatusBadge outline>Solgt/utrangert {a.disposed_date && formatDate(a.disposed_date)}</StatusBadge></>}
                    <span className="muted small" style={{ display: "block" }}>
                      {a.account} {a.account_name} · kjøpt {formatDate(a.acquired_date)} · {a.lifetime_months / 12} år
                      {a.tax_group ? ` · saldogruppe ${a.tax_group}` : ""}</span>
                    {canPost && a.status === "active" && <DisposeButton cid={cid} a={a} onDone={onChanged} />}
                  </td>
                  <td className="right"><Amount ore={a.cost_ore} /></td>
                  <td className="right"><Amount ore={a.depreciated_ore} /></td>
                  <td className="right"><Amount ore={a.book_value_ore} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DisposeButton({ cid, a, onDone }: { cid: string; a: FixedAsset; onDone: () => void }) {
  const { api } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  if (!open) return <button className="ghost small-btn" style={{ minHeight: 0, padding: "4px 0", fontSize: "0.8rem" }}
    onClick={() => setOpen(true)}>Registrer salg eller utrangering</button>;
  return (
    <div className="stack-sm" style={{ marginTop: 8, maxWidth: 360 }}>
      <DateField id={`disp-${a.id}`} label="Dato for avgang" value={day} onChange={setDay} />
      <p className="muted small" style={{ margin: 0 }}>Avskrivningen stopper ved denne datoen. Salgssum og eventuell
        gevinst eller tap fører du som et vanlig bilag.</p>
      <ErrorBox error={error} />
      <div className="row" style={{ gap: 8 }}>
        <button className="primary" onClick={() => void (async () => {
          try {
            await api.updateFixedAsset(cid, a.id, { name: a.name, residual_ore: a.residual_ore,
              lifetime_months: a.lifetime_months, tax_group: a.tax_group, note: a.note, disposed_date: day });
            toast(`${a.name} er registrert som avgang`, "ok");
            onDone();
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        })()}>Lagre</button>
        <button className="ghost" onClick={() => setOpen(false)}>Avbryt</button>
      </div>
    </div>
  );
}

function AssetForm({ cid, accounts, onDone, onCancel }: {
  cid: string; accounts: { number: string; name: string }[]; onDone: () => void; onCancel: () => void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [name, setName] = useState("");
  const [account, setAccount] = useState(accounts.find((a) => a.number === "1250")?.number ?? accounts[0]?.number ?? "");
  const [day, setDay] = useState(todayIso());
  const [cost, setCost] = useState("");
  const [years, setYears] = useState("5");
  const [residual, setResidual] = useState("");
  const [group, setGroup] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const costOre = parseKroner(cost);
  const residualOre = residual.trim() ? parseKroner(residual) : 0;
  const months = Math.round(Number(years.replace(",", ".")) * 12);
  const valid = name.trim() && account && costOre !== null && costOre > 0 && residualOre !== null
    && residualOre < costOre && months >= 12 && months <= 600;

  async function save() {
    if (!valid || costOre === null || residualOre === null) return;
    setBusy(true); setError(null);
    try {
      await api.createFixedAsset(cid, { name: name.trim(), account, acquired_date: day, cost_ore: costOre,
        residual_ore: residualOre, lifetime_months: months, tax_group: group || null, note: null });
      toast(`${name.trim()} er lagt til`, "ok");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card tinted stack" style={{ margin: "0 18px" }}>
      <div className="form-grid">
        <div style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="fa-name">Hva er det?</label>
          <input id="fa-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="F.eks. Varebil VW Caddy" />
        </div>
        <div>
          <label htmlFor="fa-acc">Konto</label>
          <select id="fa-acc" value={account} onChange={(e) => setAccount(e.target.value)}>
            {accounts.map((a) => <option key={a.number} value={a.number}>{a.number} {a.name}</option>)}
          </select>
        </div>
        <div><DateField id="fa-date" label="Kjøpt" value={day} onChange={setDay} /></div>
        <div>
          <label htmlFor="fa-cost">Kostpris eks. MVA</label>
          <input id="fa-cost" inputMode="decimal" className="num right" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="0,00" />
        </div>
        <div>
          <label htmlFor="fa-years">Levetid (år)</label>
          <input id="fa-years" inputMode="decimal" className="num right" value={years} onChange={(e) => setYears(e.target.value)} />
        </div>
        <div>
          <label htmlFor="fa-res">Restverdi (valgfritt)</label>
          <input id="fa-res" inputMode="decimal" className="num right" value={residual} onChange={(e) => setResidual(e.target.value)} placeholder="0,00" />
        </div>
        <div>
          <label htmlFor="fa-group">Saldogruppe (skatt)</label>
          <select id="fa-group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">Ikke valgt</option>
            {[["a", "a: kontormaskiner"], ["c", "c: vogntog, lastebiler, varebiler"], ["d", "d: personbiler, maskiner, inventar"],
              ["e", "e: skip"], ["h", "h: bygg og anlegg"], ["i", "i: forretningsbygg"], ["j", "j: tekniske installasjoner"]]
              .map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
      </div>
      {costOre !== null && costOre > 0 && costOre < 3_000_000 && (
        <Notice kind="warn">Under 30 000 kr kan normalt kostnadsføres direkte i stedet for å avskrives.</Notice>
      )}
      {valid && costOre !== null && residualOre !== null && (
        <p className="muted small" style={{ margin: 0 }}>Avskrives med {formatOre(Math.round((costOre - residualOre) / months * 12))} kr
          i året ({formatOre(Math.round((costOre - residualOre) / months))} kr i måneden).</p>
      )}
      <ErrorBox error={error} />
      <div className="row" style={{ gap: 8 }}>
        <button className="primary" disabled={busy || !valid} onClick={() => void save()}>Legg til</button>
        <button className="ghost" onClick={onCancel}>Avbryt</button>
      </div>
    </div>
  );
}

function DepreciationCard({ cid, canPost, s, onDone }: { cid: string; canPost: boolean; s: YearEnd; onDone: () => void }) {
  const { api } = useAuth();
  const toast = useToast();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = s.depreciation;
  if (d.total_ore === 0) return null;
  return (
    <section className="card stack">
      <h2 className="h3">Avskrivninger {s.year}{s.year_over ? "" : " hittil"}</h2>
      <table className="dt">
        <thead><tr><th>Driftsmiddel</th><th className="right">Avskrivning</th></tr></thead>
        <tbody>
          {d.lines.map((l) => <tr key={l.asset_id}><td>{l.name}<span className="muted"> · {l.account}</span></td>
            <td className="right"><Amount ore={l.amount_ore} /></td></tr>)}
          <tr className="total"><td>Til 6000 Avskrivning</td><td className="right"><Amount ore={d.total_ore} /></td></tr>
        </tbody>
      </table>
      {canPost && (
        <>
          <label className="check confirm">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>Bokfør avskrivninger på {formatOre(d.total_ore)} kr datert {formatDate(d.date)}.</span>
          </label>
          <ErrorBox error={error} />
          <div><button className="primary" disabled={!confirmed || busy || !d.content_hash} onClick={() => void (async () => {
            setBusy(true); setError(null);
            try {
              await api.postDepreciation(cid, s.year, d.content_hash!);
              toast("Avskrivningene er bokført", "ok");
              setConfirmed(false);
              onDone();
            } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
          })()}>{busy ? "Bokfører …" : "Bokfør avskrivninger"}</button></div>
        </>
      )}
    </section>
  );
}

function Checklist({ s }: { s: YearEnd }) {
  return (
    <section className="card stack-sm">
      <h2 className="h3"><CalendarCheck size={16} style={{ verticalAlign: "-2px" }} /> Før året lukkes</h2>
      {s.checks.map((c) => (
        <div key={c.key} className="row" style={{ gap: 10, alignItems: "flex-start", flexWrap: "nowrap" }}>
          {c.ok ? <CheckCircle2 size={18} style={{ color: "var(--ok)", flex: "none", marginTop: 2 }} />
            : <AlertTriangle size={18} style={{ color: c.blocking ? "var(--err)" : "var(--warn)", flex: "none", marginTop: 2 }} />}
          <span>{c.text}{!c.ok && !c.blocking && <span className="muted small"> (hindrer ikke avslutning)</span>}</span>
        </div>
      ))}
    </section>
  );
}

function CloseCard({ cid, canPost, s, onTax, onDone }: {
  cid: string; canPost: boolean; s: YearEnd; onTax: (ore: number | null) => void; onDone: () => void;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const [tax, setTax] = useState(oreToInput(s.tax_ore));
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isAs = s.org_form === "AS";
  const taxOre = isAs ? parseKroner(tax) : null;

  if (s.closing) {
    return (
      <section className="card stack-sm">
        <div className="spread">
          <h2 className="h3"><Lock size={16} style={{ verticalAlign: "-2px" }} /> {s.year} er avsluttet</h2>
          <StatusBadge tone="ok" icon={<CheckCircle2 size={12} />}>Låst</StatusBadge>
        </div>
        <p className="muted small" style={{ margin: 0 }}>Årsresultat etter skatt {formatOre(s.closing.result_ore)} kr
          {isAs ? `, betalbar skatt ${formatOre(s.closing.tax_ore)} kr` : ""}. Alle perioder i {s.year} er låst.</p>
        {s.closing.voucher_id && <Link to={`/c/${cid}/bilag/${s.closing.voucher_id}`} className="button ghost"
          style={{ alignSelf: "flex-start" }}>Se bilaget</Link>}
      </section>
    );
  }
  return (
    <section className="card stack">
      <h2 className="h3">Resultat og årsavslutning {s.year}</h2>
      <div className="tiles">
        <div className="tile"><div className="label">Resultat før skatt</div><div className="value"><Amount ore={s.result_before_tax_ore} /></div></div>
        {isAs && <div className="tile"><div className="label">Betalbar skatt</div><div className="value"><Amount ore={s.tax_ore} /></div></div>}
        <div className="tile"><div className="label">Årsresultat</div><div className="value"><Amount ore={s.result_after_tax_ore} /></div></div>
      </div>
      {isAs && (
        <div className="stack-sm" style={{ maxWidth: 360 }}>
          <label htmlFor="ye-tax">Betalbar skatt</label>
          <input id="ye-tax" inputMode="decimal" className="num right" value={tax} onChange={(e) => setTax(e.target.value)}
            onBlur={() => { if (taxOre !== null) onTax(taxOre); }} />
          <p className="muted small" style={{ margin: 0 }}>Forslag: 22 % av resultat før skatt = {formatOre(s.tax_estimate_ore)} kr.
            Dette er et anslag. Regnskapsfører bør sjekke forskjeller mellom regnskap og skatt.</p>
        </div>
      )}
      {s.lines.length > 0 && (
        <table className="dt">
          <thead><tr><th>Konto</th><th className="right">Beløp</th></tr></thead>
          <tbody>{s.lines.map((l, i) => (
            <tr key={i}><td><span className="acc-no">{l.account}</span>{ACCOUNT_LABEL[l.account] ?? l.description}</td>
              <td className="right"><Amount ore={l.amount_ore} /></td></tr>))}</tbody>
        </table>
      )}
      {!s.year_over ? (
        <Notice>Året kan avsluttes fra 1. januar {s.year + 1}. Du kan bokføre avskrivninger og se tallene allerede nå.</Notice>
      ) : !canPost ? <Notice>Bare eier og regnskapsfører kan avslutte året.</Notice> : (
        <>
          <label className="check confirm">
            <input type="checkbox" checked={confirmed} disabled={!s.can_close} onChange={(e) => setConfirmed(e.target.checked)} />
            <span>Avslutt {s.year}: bokfør {isAs ? "skatt og " : ""}overføring til egenkapital, og lås alle perioder i {s.year}.
              Låsingen kan ikke angres.</span>
          </label>
          <ErrorBox error={error} />
          <div><button className="primary" disabled={!confirmed || busy || !s.can_close || (isAs && (taxOre === null || taxOre !== s.tax_ore))}
            onClick={() => void (async () => {
              setBusy(true); setError(null);
              try {
                await api.closeYear(cid, s.year, s.content_hash, isAs ? taxOre : null);
                toast(`${s.year} er avsluttet og låst`, "ok");
                onDone();
              } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
            })()}><Lock size={16} /> {busy ? "Avslutter …" : `Avslutt ${s.year}`}</button></div>
          {isAs && taxOre !== null && taxOre !== s.tax_ore && (
            <p className="muted small" style={{ margin: 0 }}>Gå ut av skattefeltet for å oppdatere tallene før du avslutter.</p>
          )}
        </>
      )}
    </section>
  );
}

const ALLOWED: Record<string, string[]> = {
  asset: ["balanseverdiForAnleggsmiddel", "balanseverdiForOmloepsmiddel"],
  liability: ["egenkapital", "langsiktigGjeld", "kortsiktigGjeld"],
  equity: ["egenkapital", "langsiktigGjeld", "kortsiktigGjeld"],
  income: ["salgsinntekt", "annenDriftsinntekt", "varekostnad", "loennskostnad", "annenDriftskostnad", "finansinntekt",
    "finanskostnad", "skattekostnad", "resultatDisponeringForSAF-T"],
};
ALLOWED.expense = ALLOWED.income;

/** Utkast til næringsspesifikasjonen: beløp per post, kontoene bak, og grupperingskode per konto. */
function SpecCard({ cid, year, canPost }: { cid: string; year: number; canPost: boolean }) {
  const { api } = useAuth();
  const toast = useToast();
  const spec = useLoad(() => api.naeringsspesifikasjon(cid, year), [api, cid, year]);
  const codes = useLoad(() => (canPost ? api.groupingCodes() : Promise.resolve([] as GroupingCode[])), [api, canPost]);
  const accounts = useLoad(() => (canPost ? api.accounts(cid) : Promise.resolve([] as Account[])), [api, cid, canPost]);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const types = new Map((accounts.data ?? []).map((a) => [a.number, a.account_type]));
  const own = new Map((accounts.data ?? []).map((a) => [a.number, a.grouping_code]));
  const s = spec.data;

  async function change(account: string, code: string) {
    setError(null);
    try {
      const r = await api.setGroupingCode(cid, account, code);
      toast(`Konto ${account} er flyttet til post ${r.grouping_code}`, "ok");
      await Promise.all([spec.reload(), accounts.reload()]);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  function section(title: string, posts: NaeringPost[], footer: [string, number][]) {
    if (posts.length === 0) return null;
    return (
      <div className="table-wrap">
        <table className="dt spec">
          <thead><tr><th style={{ width: 64 }}>Post</th><th>{title}</th><th className="right">Beløp</th></tr></thead>
          <tbody>
            {posts.map((p) => {
              const isOpen = open === p.code;
              return (
                <Fragment key={p.code}>
                  <tr className="clickable" tabIndex={0} aria-expanded={isOpen}
                    onClick={() => setOpen(isOpen ? null : p.code)}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(isOpen ? null : p.code); } }}>
                    <td className="tnum muted">{p.code}</td>
                    <td><span style={{ fontWeight: 550 }}>{p.name}</span>
                      <span className="muted small" style={{ display: "block" }}><span className="spec-code">Post {p.code} · </span>{p.heading} · {p.accounts.length === 1
                        ? `konto ${p.accounts[0].account}` : `${p.accounts.length} kontoer`}</span></td>
                    <td className="right"><Amount ore={p.amount_ore} /></td>
                  </tr>
                  {isOpen && p.accounts.map((a) => (
                    <tr key={a.account} className="sub-row">
                      <td />
                      <td>
                        <span className="tnum">{a.account}</span> {a.name}
                        {canPost && codes.data && (
                          <select aria-label={`Post for konto ${a.account}`} value={own.get(a.account) ?? ""}
                            className="spec-select" onClick={(e) => e.stopPropagation()}
                            onChange={(e) => void change(a.account, e.target.value)}>
                            {codes.data.filter((c) => (ALLOWED[types.get(a.account) ?? ""] ?? []).includes(c.category)).map((c) => (
                              <option key={c.code} value={c.code}>{c.code} {c.name}</option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="right muted"><Amount ore={a.amount_ore} /></td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            {footer.map(([label, ore]) => (
              <tr key={label}><td /><td>{label}</td><td className="right"><Amount ore={ore} /></td></tr>
            ))}
          </tfoot>
        </table>
      </div>
    );
  }

  return (
    <section className="card stack">
      <div className="spread">
        <div>
          <h2 className="h3">Næringsspesifikasjon <StatusBadge outline>Utkast</StatusBadge></h2>
          <p className="muted small" style={{ margin: 0, maxWidth: 620 }}>Beløpene per post i næringsspesifikasjonen,
            regnet fra regnskapet for {year}. Du fører dem inn i skattemeldingen selv. Hver konto er knyttet til en post
            ut fra kontonummeret{canPost ? ". Trykk på en post for å se kontoene og flytte en konto" : ""}.</p>
        </div>
        <button className="ghost" onClick={() => void (async () => {
          try {
            const blob = await api.yearSpecificationCsv(cid, year);
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url; a.download = `naeringsspesifikasjon-grunnlag-${year}.csv`; a.click();
            URL.revokeObjectURL(url);
          } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
        })()}><Download size={16} /> CSV</button>
      </div>
      <ErrorBox error={error ?? spec.error} />
      {!s ? <Loading rows={3} /> : s.posts.length === 0 ? (
        <EmptyState icon={<CalendarCheck size={30} />} title={`Ingen føringer i ${year}`}>
          Når regnskapet for året er ført, vises postene her.
        </EmptyState>
      ) : (
        <>
          {s.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
          {section("Resultatregnskap", s.posts.filter((p) => p.section === "resultat"),
            [["Driftsinntekter", s.totals.operating_income_ore], ["Driftskostnader", s.totals.operating_costs_ore],
              ["Årsresultat", s.totals.result_ore]])}
          {section("Balanse", s.posts.filter((p) => p.section === "balanse"),
            [["Sum eiendeler", s.totals.assets_ore], ["Sum egenkapital og gjeld", s.totals.equity_and_debt_ore]])}
          <p className="muted small" style={{ margin: 0 }}>Kontroller postene sammen med regnskapsfører før du sender
            skattemeldingen. Kodene følger Skatteetatens kodeliste for næringsspesifikasjonen.</p>
        </>
      )}
    </section>
  );
}
