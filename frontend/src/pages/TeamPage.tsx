import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Briefcase, Check, Copy, CreditCard, Link2, Trash2, UserPlus, Users } from "lucide-react";
import { DateField } from "../components/DateField";
import { Avatar, ErrorBox, Loading, Notice, PageHead, StatusBadge } from "../components/ui";
import type { Invitation, Role, Subscription } from "../lib/api";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/money";
import { INVITABLE, ROLE_HELP, ROLE_LABEL, endOfDay, inviteLink } from "../lib/roles";
import { useLoad } from "../lib/useLoad";

/** Team og abonnement: hvem har tilgang, med hvilken rolle, og prøveperioden. */
export default function TeamPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const company = useLoad(() => api.company(cid), [api, cid]);
  const members = useLoad(() => api.members(cid), [api, cid]);
  const invites = useLoad(() => api.invitations(cid), [api, cid]);
  const sub = useLoad(() => api.subscription(cid), [api, cid]);
  const firm = useLoad(() => api.companyFirm(cid), [api, cid]);
  const [params] = useSearchParams();
  const isOwner = company.data?.role === "owner";
  // Regnskapskontorets ansatte kan invitere kunden selv (eier, opplaster eller leser).
  const viaFirm = !!company.data?.via_firm;
  const canInvite = isOwner || viaFirm;
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await Promise.all([members.reload(), invites.reload()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="stack">
      <PageHead eyebrow="Innstillinger" title={<>Team og <em>abonnement</em></>} />
      {params.get("ny-kunde") && viaFirm && (
        <Notice kind="ok">
          Kunden er opprettet. Inviter kunden under: som <strong>opplaster</strong> tar kunden bare bilde av bilagene i
          appen, som <strong>eier</strong> ser kunden også regnskapet.
        </Notice>
      )}
      {firm.data && (
        <section className="card tinted stack-sm">
          <div className="spread">
            <span className="row" style={{ gap: 8 }}><Briefcase size={18} /> <strong>{firm.data.name}</strong></span>
            <StatusBadge tone="info">Regnskapskontor</StatusBadge>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Kontorets ansatte er regnskapsfører her siden {formatDate(firm.data.since)}.
          </p>
          {isOwner && (ending ? (
            <div className="row" style={{ gap: 8 }}>
              <span className="small">Kontoret mister tilgangen til regnskapet.</span>
              <button className="danger" onClick={() => void run(() => api.endCompanyFirm(cid)).then(() => firm.reload())}>
                Ja, avslutt
              </button>
              <button className="ghost" onClick={() => setEnding(false)}>Avbryt</button>
            </div>
          ) : (
            <button className="ghost" style={{ alignSelf: "flex-start" }} onClick={() => setEnding(true)}>
              Avslutt samarbeidet
            </button>
          ))}
        </section>
      )}
      {sub.data && <SubscriptionCard s={sub.data} />}
      <ErrorBox error={error ?? members.error ?? invites.error} />

      <section className="card stack" style={{ padding: 0 }}>
        <div className="spread" style={{ padding: "16px 18px 0" }}>
          <h2><Users size={18} style={{ verticalAlign: -3 }} /> Medlemmer</h2>
          <span className="badge neutral">{members.data?.length ?? 0}</span>
        </div>
        {members.loading ? <Loading rows={2} /> : (
          <div className="list" style={{ padding: "0 18px" }}>
            {(members.data ?? []).map((m) => {
              const name = m.email ?? `Bruker ${m.user_id.slice(0, 8)}`;
              return (
                <div key={m.user_id} className="item team-row">
                  <Avatar name={name} tone={m.role === "owner" ? "honey" : "brand"} />
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="title" style={{ display: "block", fontSize: "1.1rem" }}>
                      {name}{m.is_me ? " (deg)" : ""}
                    </span>
                    <span className="sub" style={{ display: "block" }}>
                      {ROLE_LABEL[m.role]}{m.via_firm ? " · via regnskapskontoret" : ""}
                      {m.expires_at ? ` · til ${formatDate(m.expires_at)}` : ""}
                    </span>
                  </span>
                  {isOwner && !m.is_me && m.role !== "support" && !m.via_firm && (
                    <>
                      <select aria-label={`Rolle for ${name}`} value={m.role} className="role-select"
                        onChange={(e) => {
                          const role = e.target.value as Role;
                          const until = role === "auditor"
                            ? endOfDay(new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10)) : null;
                          void run(() => api.updateMember(cid, m.user_id, role, until));
                        }}>
                        {INVITABLE.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      </select>
                      <button className="icon" aria-label={`Fjern ${name}`} title="Fjern fra selskapet"
                        onClick={() => void run(() => api.removeMember(cid, m.user_id))}><Trash2 size={18} /></button>
                    </>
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
                    {ROLE_LABEL[i.role]} · lenken gjelder til {formatDate(i.expires_at)}
                  </span>
                </span>
                <StatusBadge tone="info">Invitert</StatusBadge>
                {canInvite && (
                  <button className="icon" aria-label={`Trekk tilbake invitasjon til ${i.email}`} title="Trekk tilbake"
                    onClick={() => void run(() => api.revokeInvitation(cid, i.id))}><Trash2 size={18} /></button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {canInvite ? <InviteForm cid={cid} roles={isOwner ? INVITABLE : FIRM_INVITABLE}
        onDone={() => void invites.reload()} /> : company.data && (
        <Notice>Bare eieren kan invitere og endre roller.</Notice>
      )}
    </div>
  );
}

function SubscriptionCard({ s }: { s: Subscription }) {
  const label = s.status === "trialing" ? `Prøveperiode, ${s.trial_days_left} dager igjen`
    : s.status === "trial_over" ? "Prøveperioden er over"
    : s.status === "active" ? "Aktivt" : s.status === "past_due" ? "Betaling mangler" : "Avsluttet";
  return (
    <section className="card tinted stack-sm">
      <div className="spread">
        <span className="row" style={{ gap: 8 }}><CreditCard size={18} /> <strong>{s.plan_name}</strong></span>
        <StatusBadge tone={s.status === "active" ? "ok" : s.status === "trialing" ? "info" : "warn"}>{label}</StatusBadge>
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        {s.trial_ends_at && s.status === "trialing" && <>Prøveperioden varer til {formatDate(s.trial_ends_at)}. </>}
        {s.payments_available ? null : "Betaling kobles på senere. Du kan bruke alt i Bokbuzz fram til da."}
      </p>
    </section>
  );
}

const FIRM_INVITABLE: Exclude<Role, "support">[] = ["uploader", "owner", "reader"];

function InviteForm({ cid, roles, onDone }: { cid: string; roles: Exclude<Role, "support">[]; onDone: () => void }) {
  const { api } = useAuth();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<Role, "support">>(roles[0]);
  const [until, setUntil] = useState(() => new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Invitation | null>(null);
  const [copied, setCopied] = useState(false);
  const link = created?.token ? inviteLink(window.location.origin, created.token) : "";

  async function submit() {
    setBusy(true); setError(null); setCopied(false);
    try {
      setCreated(await api.invite(cid, email.trim(), role, role === "auditor" ? endOfDay(until) : null));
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
      <h2><UserPlus size={18} style={{ verticalAlign: -3 }} /> Inviter</h2>
      <div className="form-grid">
        <div className="stack-sm" style={{ gridColumn: "1 / -1" }}>
          <label htmlFor="inv-email">E-postadresse</label>
          <input id="inv-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="navn@firma.no" />
        </div>
        <fieldset className="stack-sm" style={{ gridColumn: "1 / -1", border: 0, padding: 0, margin: 0 }}>
          <legend className="label-legend">Rolle</legend>
          <div className="role-grid">
            {roles.map((r) => (
              <label key={r} className="toggle-card role-card">
                <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
                <span><strong>{ROLE_LABEL[r]}</strong><span className="muted small" style={{ display: "block" }}>{ROLE_HELP[r]}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
        {role === "auditor" && (
          <div style={{ gridColumn: "1 / -1" }}>
            <DateField id="inv-until" label="Tilgang til og med" value={until} onChange={setUntil} />
          </div>
        )}
      </div>
      <ErrorBox error={error} />
      <button className="primary block" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())}
        onClick={() => void submit()}>
        <Link2 size={18} /> Lag invitasjonslenke
      </button>
      {created && link && (
        <div className="stack-sm">
          <Notice kind="ok">
            {created.email_sent
              ? <>Invitasjonen er sendt på e-post til {created.email}. Du kan også kopiere lenken under. </>
              : <>Send lenken til {created.email}. </>}
            Den kan brukes én gang, av den som logger inn med denne e-postadressen,
            fram til {formatDate(created.expires_at)}. Lenken vises bare nå.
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
