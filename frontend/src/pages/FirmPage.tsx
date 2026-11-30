import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowLeft, Briefcase, Check, ChevronRight, Copy, Inbox, Link2, Plus, Search, Trash2, UserPlus, Users,
} from "lucide-react";
import { Avatar, EmptyState, ErrorBox, Loading, LogoMark, Notice, StatusBadge } from "../components/ui";
import type { FirmClient, FirmInvitation, FirmRole } from "../lib/api";
import { AccountLink } from "../components/AccountLink";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/money";
import { useLoad } from "../lib/useLoad";
import { Onboarding } from "./CompaniesPage";

const ORG_FORM_LABEL: Record<string, string> = { ENK: "Enkeltpersonforetak", AS: "Aksjeselskap" };
const FIRM_ROLE_LABEL: Record<FirmRole, string> = { admin: "Admin", staff: "Regnskapsfører" };

/** Regnskapskontorets arbeidsflate: alle kunder med det som venter, og kontorets ansatte. */
export default function FirmPage() {
  const { fid = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get("vis") === "ansatte" ? "staff" : "clients";
  const { api } = useAuth();
  const firm = useLoad(() => api.firm(fid), [api, fid]);
  const companies = useLoad(() => api.companies(), [api]);
  const ownCount = (companies.data ?? []).filter((c) => !c.via_firm).length;

  return (
    <div className="firm-shell">
      <header className="topbar">
        <div className="inner">
          <Link to="/" className="home-logo" aria-label="Bokbuzz, alle regnskap" style={{ display: "flex" }}>
            <LogoMark size={28} />
          </Link>
          <span className="company-chip">
            <span style={{ minWidth: 0 }}>
              <span className="name" style={{ display: "block" }}>{firm.data?.name ?? " "}</span>
              <span className="form">Regnskapskontor{firm.data ? ` · ${FIRM_ROLE_LABEL[firm.data.role]}` : ""}</span>
            </span>
          </span>
          <AccountLink />
        </div>
      </header>
      <main className="page firm-page stack">
        {ownCount > 0 && (
          <Link to="/" className="back-link"><ArrowLeft size={16} /> Alle regnskap</Link>
        )}
        <ErrorBox error={firm.error} />
        <div className="seg" role="tablist" aria-label="Visning">
          <button role="tab" aria-selected={tab === "clients"} className={tab === "clients" ? "on" : ""}
            onClick={() => setParams({})}><Briefcase size={16} /> Kunder</button>
          <button role="tab" aria-selected={tab === "staff"} className={tab === "staff" ? "on" : ""}
            onClick={() => setParams({ vis: "ansatte" })}><Users size={16} /> Ansatte</button>
        </div>
        {tab === "clients" ? <Clients fid={fid} /> : <Staff fid={fid} isAdmin={firm.data?.role === "admin"} />}
      </main>
    </div>
  );
}

function Clients({ fid }: { fid: string }) {
  const { api } = useAuth();
  const clients = useLoad(() => api.firmClients(fid), [api, fid]);
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const rows = clients.data ?? [];
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle
      ? rows.filter((c) => c.name.toLowerCase().includes(needle) || c.orgnr.includes(needle.replace(/\s/g, "")))
      : rows;
    // Kundene med mest å gjøre først.
    return [...list].sort((a, b) => (b.to_review - a.to_review) || a.name.localeCompare(b.name, "nb"));
  }, [rows, q]);
  const toReview = rows.reduce((s, c) => s + c.to_review, 0);
  const uploads = rows.reduce((s, c) => s + c.uploads_7d, 0);
  const waitingClients = rows.filter((c) => c.to_review > 0);
  // Kontrollkøen: kunden med flest bilag først, samme rekkefølge som listen.
  const next = [...waitingClients].sort((a, b) => b.to_review - a.to_review)[0];

  if (adding) return <Onboarding firmId={fid} onCancel={() => setAdding(false)} />;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Kunder</div>
          <h1>God <em>arbeidsdag</em></h1>
          {rows.length > 0 && (
            <p className="muted firm-summary">
              {rows.length} kunder. {uploads} nye bilag de siste 7 dagene.
            </p>
          )}
        </div>
        <button className="primary" onClick={() => setAdding(true)}><Plus size={18} /> Ny kunde</button>
      </div>
      {rows.length > 0 && (
        <section className={`queue-card ${next ? "" : "clear"}`}>
          <span className="queue-icon" aria-hidden>{next ? <Inbox size={22} /> : <Check size={22} />}</span>
          <span className="grow">
            <strong>{next ? `${toReview} bilag til kontroll` : "Alle bilag er kontrollert"}</strong>
            <span>{next
              ? `Hos ${waitingClients.length} ${waitingClients.length === 1 ? "kunde" : "kunder"}. Start med ${next.name}, som har ${next.to_review}.`
              : "Nye bilag fra kundene dukker opp her."}</span>
          </span>
          {next && (
            <Link className="button primary" to={`/c/${next.id}/innboks`}>Start kontroll</Link>
          )}
        </section>
      )}
      <ErrorBox error={clients.error} />
      {clients.loading ? <Loading /> : rows.length === 0 ? (
        <EmptyState icon={<Briefcase size={28} />} title="Ingen kunder ennå"
          action={<button className="primary" onClick={() => setAdding(true)}><Plus size={18} /> Legg til første kunde</button>}>
          Legg til en kunde med organisasjonsnummer. Etterpå inviterer du kunden, som tar bilde av bilagene i appen.
        </EmptyState>
      ) : (
        <section className="card stack" style={{ padding: 0 }}>
          {rows.length > 5 && (
            <div className="search-row">
              <Search size={18} className="muted" aria-hidden />
              <input type="search" placeholder="Søk på navn eller orgnr" aria-label="Søk i kunder" value={q}
                onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
          <div className="list" style={{ padding: "0 18px" }}>
            {shown.map((c) => <ClientRow key={c.id} c={c} />)}
            {shown.length === 0 && <p className="muted" style={{ padding: "14px 0" }}>Ingen kunder passer søket.</p>}
          </div>
        </section>
      )}
    </>
  );
}

function ClientRow({ c }: { c: FirmClient }) {
  const to = c.to_review ? `/c/${c.id}/innboks` : `/c/${c.id}/oversikt`;
  return (
    <Link className="item client-row" to={to}>
      <Avatar name={c.name} tone={c.to_review ? "honey" : "brand"} />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="title" style={{ display: "block" }}>{c.name}</span>
        <span className="sub" style={{ display: "block" }}>
          {ORG_FORM_LABEL[c.org_form] ?? c.org_form} · {c.orgnr}
          {c.last_upload_at ? ` · sist opplastet ${formatDate(c.last_upload_at)}` : ""}
        </span>
      </span>
      <span className="client-badges">
        {c.to_review > 0 && <span className="review-count" title="Til kontroll">{c.to_review} til kontroll</span>}
        {!c.has_customer && (
          <StatusBadge tone={c.open_invitations ? "info" : "neutral"} outline>
            {c.open_invitations ? "Kunden er invitert" : "Kunden er ikke invitert"}
          </StatusBadge>
        )}
        {c.to_review === 0 && c.has_customer && <StatusBadge tone="ok">Ajour</StatusBadge>}
      </span>
      <ChevronRight className="chev" size={20} />
    </Link>
  );
}

function Staff({ fid, isAdmin }: { fid: string; isAdmin: boolean }) {
  const { api } = useAuth();
  const nav = useNavigate();
  const members = useLoad(() => api.firmMembers(fid), [api, fid]);
  const invites = useLoad(() => api.firmInvitations(fid), [api, fid]);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setError(null);
    try {
      await fn();
      if (after) after();
      else await Promise.all([members.reload(), invites.reload()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Kontoret</div>
          <h1>Ansatte</h1>
        </div>
      </div>
      <Notice>Alle ansatte er regnskapsfører hos alle kontorets kunder. Admin kan invitere og fjerne ansatte.</Notice>
      <ErrorBox error={error ?? members.error} />
      <section className="card stack" style={{ padding: 0 }}>
        {members.loading ? <Loading rows={2} /> : (
          <div className="list" style={{ padding: "0 18px" }}>
            {(members.data ?? []).map((m) => {
              const name = m.email ?? `Bruker ${m.user_id.slice(0, 8)}`;
              return (
                <div key={m.user_id} className="item team-row">
                  <Avatar name={name} tone={m.role === "admin" ? "honey" : "brand"} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="title" style={{ display: "block", fontSize: "1.1rem" }}>{name}{m.is_me ? " (deg)" : ""}</span>
                    <span className="sub" style={{ display: "block" }}>{FIRM_ROLE_LABEL[m.role]} · siden {formatDate(m.created_at)}</span>
                  </span>
                  {isAdmin && !m.is_me && (
                    <>
                      <select aria-label={`Rolle for ${name}`} className="role-select" value={m.role}
                        onChange={(e) => void run(() => api.setFirmRole(fid, m.user_id, e.target.value as FirmRole))}>
                        <option value="staff">Regnskapsfører</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button className="icon" aria-label={`Fjern ${name}`} title="Fjern fra kontoret"
                        onClick={() => void run(() => api.removeFirmMember(fid, m.user_id))}><Trash2 size={18} /></button>
                    </>
                  )}
                  {m.is_me && !isAdmin && (
                    <button className="ghost" onClick={() => void run(() => api.removeFirmMember(fid, m.user_id), () => nav("/"))}>
                      Forlat kontoret
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
      {(invites.data ?? []).length > 0 && (
        <section className="card stack" style={{ padding: 0 }}>
          <h2 style={{ padding: "16px 18px 0" }}>Venter på svar</h2>
          <div className="list" style={{ padding: "0 18px" }}>
            {invites.data!.map((i) => (
              <div key={i.id} className="item">
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="title" style={{ display: "block", fontSize: "1.05rem" }}>{i.email}</span>
                  <span className="sub" style={{ display: "block" }}>
                    {FIRM_ROLE_LABEL[i.role]} · lenken gjelder til {formatDate(i.expires_at)}
                  </span>
                </span>
                <StatusBadge tone="info">Invitert</StatusBadge>
                {isAdmin && (
                  <button className="icon" aria-label={`Trekk tilbake invitasjon til ${i.email}`} title="Trekk tilbake"
                    onClick={() => void run(() => api.revokeFirmInvitation(fid, i.id))}><Trash2 size={18} /></button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      {isAdmin && <InviteStaff fid={fid} onDone={() => void invites.reload()} />}
    </>
  );
}

export function firmInviteLink(origin: string, token: string): string {
  return `${origin}/kontor-invitasjon/${encodeURIComponent(token)}`;
}

function InviteStaff({ fid, onDone }: { fid: string; onDone: () => void }) {
  const { api } = useAuth();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<FirmRole>("staff");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<FirmInvitation | null>(null);
  const [copied, setCopied] = useState(false);
  const link = created?.token ? firmInviteLink(window.location.origin, created.token) : "";

  async function submit() {
    setBusy(true); setError(null); setCopied(false);
    try {
      setCreated(await api.inviteToFirm(fid, email.trim(), role));
      setEmail("");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <h2><UserPlus size={18} style={{ verticalAlign: -3 }} /> Inviter ansatt</h2>
      <div>
        <label htmlFor="staff-email">E-postadresse</label>
        <input id="staff-email" type="email" autoComplete="off" placeholder="navn@kontor.no" value={email}
          onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div>
        <label htmlFor="staff-role">Rolle</label>
        <select id="staff-role" value={role} onChange={(e) => setRole(e.target.value as FirmRole)}>
          <option value="staff">Regnskapsfører: fører for alle kundene</option>
          <option value="admin">Admin: også ansatte</option>
        </select>
      </div>
      <ErrorBox error={error} />
      <button className="primary block" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())}
        onClick={() => void submit()}><Link2 size={18} /> Lag invitasjonslenke</button>
      {created && link && (
        <div className="stack-sm">
          <Notice kind="ok">
            {created.email_sent ? <>Invitasjonen er sendt på e-post til {created.email}. </> : <>Send lenken til {created.email}. </>}
            Den kan brukes én gang fram til {formatDate(created.expires_at)}, og vises bare nå.
          </Notice>
          <div className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
            <input readOnly value={link} aria-label="Invitasjonslenke" className="mono" style={{ flex: 1, minWidth: 0 }}
              onFocus={(e) => e.target.select()} />
            <button onClick={() => { void navigator.clipboard?.writeText(link); setCopied(true); }}>
              {copied ? <Check size={18} /> : <Copy size={18} />} {copied ? "Kopiert" : "Kopier"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
