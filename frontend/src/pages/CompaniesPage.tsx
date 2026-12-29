import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Briefcase, Building2, CarTaxiFront, ChevronRight, Plus, Search, User } from "lucide-react";
import { Avatar, ErrorBox, Loading, Logo, Notice, StatusBadge } from "../components/ui";
import type { Entity, Module, OrgForm } from "../lib/api";
import { AccountLink } from "../components/AccountLink";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";
import { TERMS_VERSION } from "./LegalPage";

const ORG_FORM_LABEL: Record<string, string> = { ENK: "Enkeltpersonforetak", AS: "Aksjeselskap" };

export default function CompaniesPage() {
  const { api } = useAuth();
  const { data, error, loading } = useLoad(() => api.companies(), [api]);
  const firms = useLoad(() => api.firms(), [api]);
  const [adding, setAdding] = useState(false);

  if (loading || firms.loading) return <main className="narrow"><Loading /></main>;
  // Kunder hos et regnskapskontor vises på kontorets side, ikke her.
  const own = (data ?? []).filter((c) => !c.via_firm);
  const myFirms = firms.data ?? [];
  if (myFirms.length === 1 && own.length === 0 && !adding) return <Navigate to={`/kontor/${myFirms[0].id}`} replace />;
  if (myFirms.length === 0 && own.length === 1 && !adding) return <Navigate to={`/c/${own[0].id}`} replace />;
  const first = own.length === 0 && myFirms.length === 0;

  return (
    <main className="narrow stack">
      <div className="spread">
        <Logo />
        <AccountLink />
      </div>
      <div style={{ marginTop: 28 }}>
        <div className="muted small" style={{ textTransform: "uppercase", letterSpacing: "0.14em", marginBottom: 10 }}>
          {first ? "Steg 1 av 1" : "Dine regnskap"}
        </div>
        <h1>{first ? <>Kom <em>i gang</em></> : <>Velg <em>regnskap</em></>}</h1>
        {first && <p className="lede" style={{ marginTop: 12 }}>Det tar under ett minutt. Vi henter opplysningene fra Brønnøysund.</p>}
      </div>
      <ErrorBox error={error ?? firms.error} />
      {myFirms.length > 0 && (
        <div className="card list">
          {myFirms.map((f) => (
            <Link key={f.id} className="item" to={`/kontor/${f.id}`}>
              <span className="avatar firm-mark" aria-hidden><Briefcase size={20} /></span>
              <span className="grow">
                <span className="title" style={{ display: "block" }}>{f.name}</span>
                <span className="sub">Regnskapskontor · {f.clients ?? 0} {f.clients === 1 ? "kunde" : "kunder"}</span>
              </span>
              <ChevronRight className="chev" size={20} />
            </Link>
          ))}
        </div>
      )}
      {own.length > 0 && (
        <div className="card list">
          {own.map((c) => (
            <Link key={c.id} className="item" to={`/c/${c.id}`}>
              <Avatar name={c.name} />
              <span className="grow">
                <span className="title" style={{ display: "block" }}>{c.name}</span>
                <span className="sub">{ORG_FORM_LABEL[c.org_form] ?? c.org_form} · {c.orgnr}</span>
              </span>
              <ChevronRight className="chev" size={20} />
            </Link>
          ))}
        </div>
      )}
      {data && (first || adding) ? (
        <Onboarding />
      ) : (
        <button className="block" onClick={() => setAdding(true)}><Plus size={18} /> Legg til eget selskap</button>
      )}
    </main>
  );
}

/** Registrering av et foretak. Med `firmId` oppretter regnskapskontoret en kunde. */
export function Onboarding({ firmId, onCancel }: { firmId?: string; onCancel?: () => void } = {}) {
  const { api } = useAuth();
  const nav = useNavigate();
  const [orgnr, setOrgnr] = useState("");
  const [entity, setEntity] = useState<Entity | null>(null);
  const [looked, setLooked] = useState(false);
  const [vatChoice, setVatChoice] = useState<"" | "yes" | "no">("");
  const [name, setName] = useState("");
  const [orgForm, setOrgForm] = useState<OrgForm>("ENK");
  const [taxi, setTaxi] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const known = entity?.org_form === "ENK" || entity?.org_form === "AS";
  const unsupported = !!entity && !known;

  async function lookup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setVatChoice("");
    setLooked(false);
    setBusy(true);
    try {
      const found = await api.lookup(orgnr.replace(/\s/g, ""));
      setEntity(found);
      setName(found.name);
      if (found.org_form === "ENK" || found.org_form === "AS") setOrgForm(found.org_form);
    } catch (err) {
      // Oppslaget er en hjelp, ikke et krav: brukeren kan fylle ut selv.
      setEntity(null);
      setError(err instanceof Error ? err.message : String(err));
      setName("");
    } finally {
      setLooked(true);
      setBusy(false);
    }
  }

  async function create() {
    if (!looked || unsupported || entity?.deleted || (!entity && !vatChoice)) return;
    setBusy(true);
    setError(null);
    try {
      const modules: Module[] = taxi ? ["taxi"] : [];
      const input = {
        orgnr: orgnr.replace(/\s/g, ""), name, org_form: orgForm, modules,
        vat_registered: entity ? entity.vat_registered : vatChoice === "yes",
        accepted_terms: TERMS_VERSION,
      };
      if (firmId) {
        const c = await api.createFirmClient(firmId, input);
        nav(`/c/${c.id}/team?ny-kunde=1`);
      } else {
        const c = await api.createCompany(input);
        nav(`/c/${c.id}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <div className="spread">
        <h2>{firmId ? <>Ny <em>kunde</em></> : <>Registrer <em>foretaket</em></>}</h2>
        {onCancel && <button type="button" className="ghost" onClick={onCancel}>Avbryt</button>}
      </div>
      <form onSubmit={lookup}>
        <p className="muted small">Bruk en invitasjon hvis selskapet finnes fra før. Ved ny registrering
          må Bokbuzz kontrollere at du kan representere foretaket.</p>
        <label htmlFor="orgnr">Organisasjonsnummer</label>
        <input id="orgnr" inputMode="numeric" placeholder="9 siffer" required value={orgnr}
          disabled={busy} onChange={(e) => {
            setOrgnr(e.target.value);
            setEntity(null); setLooked(false); setError(null); setName("");
            setVatChoice(""); setAccepted(false); setTerms(false); setTaxi(false); setOrgForm("ENK");
          }} />
        <button disabled={busy} className="block" style={{ marginTop: 10 }}>
          {busy ? <span className="spinner" /> : <Search size={18} />}
          Hent fra Brønnøysund
        </button>
      </form>
      {entity && (
        <div className="supplier">
          <Avatar name={entity.name} tone="honey" />
          <div className="grow">
            <strong>{entity.name}</strong>
            <div className="muted small">
              {ORG_FORM_LABEL[entity.org_form] ?? entity.org_form}
              {entity.address ? ` · ${entity.address}` : ""}
            </div>
            <div className="row" style={{ marginTop: 6, gap: 6 }}>
              <StatusBadge tone={entity.vat_registered ? "ok" : "neutral"}>
                {entity.vat_registered ? "MVA-registrert" : "Ikke MVA-registrert"}
              </StatusBadge>
              {entity.deleted && <StatusBadge tone="danger">Slettet</StatusBadge>}
            </div>
          </div>
        </div>
      )}
      {unsupported && (
        <Notice kind="warn">
          Bokbuzz støtter foreløpig enkeltpersonforetak (ENK) og aksjeselskap (AS). Denne enheten er {entity?.org_form}.
        </Notice>
      )}
      {error && <Notice kind="warn">{error}{!entity && " Du kan fylle ut opplysningene selv."}</Notice>}
      {entity?.deleted && <Notice kind="warn">Enheten er slettet. Kontroller organisasjonsnummeret.</Notice>}
      {looked && !entity?.deleted && (
        <div className="stack">
          {!entity && (
            <div>
              <label htmlFor="vat-status">Er foretaket registrert i Merverdiavgiftsregisteret?</label>
              <select id="vat-status" value={vatChoice} required
                onChange={e => setVatChoice(e.target.value === "yes" ? "yes" : e.target.value === "no" ? "no" : "")}>
                <option value="">Velg MVA-status</option>
                <option value="yes">Ja, MVA-registrert</option>
                <option value="no">Nei, ikke MVA-registrert</option>
              </select>
            </div>
          )}
          <div>
            <label htmlFor="name">Navn</label>
            <input id="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label id="orgform-label">Selskapsform</label>
            <div className="choice-grid" role="group" aria-labelledby="orgform-label">
              {(["ENK", "AS"] as const).map((f) => (
                <button key={f} type="button" className="choice" aria-pressed={orgForm === f}
                  data-orgform={f} disabled={known && orgForm !== f} onClick={() => setOrgForm(f)}>
                  <span className="ico">{f === "ENK" ? <User size={18} /> : <Building2 size={18} />}</span>
                  <strong>{f === "ENK" ? "ENK" : "AS"}</strong>
                  <span className="muted">{ORG_FORM_LABEL[f]}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <label>Bransjetillegg (valgfritt)</label>
            <label className="toggle-card check">
              <input type="checkbox" checked={taxi} onChange={(e) => setTaxi(e.target.checked)} />
              <span className="grow">
                <strong style={{ display: "block" }}>Drosje</strong>
                <span className="muted small">Kontoer for kjøreinntekter, taxisentral og oppgjør</span>
              </span>
              <CarTaxiFront size={22} className="muted" />
            </label>
          </div>
          <label className="check confirm">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            {firmId ? (
              <span>Kunden har gitt kontoret oppdraget, og vi har avtale med kunden om å behandle regnskapsdata
                i Bokbuzz. Kontoret kontrollerer og bokfører hvert bilag.</span>
            ) : (
              <span>Jeg forstår at jeg selv kontrollerer og bokfører hvert bilag. Bokbuzz foreslår, men fører
                ikke regnskapet for meg.</span>
            )}
          </label>
          <label className="check confirm">
            <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
            <span>
              {firmId ? "Kontoret godtar" : "Jeg godtar"} <a href="/vilkar" target="_blank" rel="noreferrer">vilkårene</a> og{" "}
              <a href="/databehandleravtale" target="_blank" rel="noreferrer">databehandleravtalen</a>
              {firmId ? " for denne kunden" : ""}.
            </span>
          </label>
          <button className="primary block" disabled={busy || !name.trim() || !accepted || !terms || unsupported || (!entity && !vatChoice)}
            onClick={() => void create()}>
            {firmId ? "Opprett kunde" : "Opprett regnskap"}
          </button>
        </div>
      )}
    </section>
  );
}
