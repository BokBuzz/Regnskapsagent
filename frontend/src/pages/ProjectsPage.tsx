import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronRight, FolderKanban, Plus } from "lucide-react";
import { Amount, Avatar, EmptyState, ErrorBox, Loading, PageHead, StatusBadge } from "../components/ui";
import { useAuth } from "../lib/auth";
import { parseKroner } from "../lib/money";
import { formatHours } from "../lib/time";
import { useLoad } from "../lib/useLoad";

/** Prosjekter: resultat fra hovedboken og ufakturerte timer per prosjekt. */
export default function ProjectsPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const projects = useLoad(() => api.projects(cid), [api, cid]);
  const customers = useLoad(() => api.customers(cid), [api, cid]);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [rate, setRate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rateOre = rate.trim() ? parseKroner(rate) : null;

  async function create() {
    setError(null);
    try {
      await api.createProject(cid, { name: name.trim(), customer_id: customerId || null, hourly_rate_ore: rateOre });
      setAdding(false); setName(""); setCustomerId(""); setRate("");
      await projects.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const list = projects.data ?? [];
  return (
    <div className="stack">
      <PageHead eyebrow="Prosjekter" title={<>Prosjekter og <em>timer</em></>}
        action={!adding && <button className="primary" onClick={() => setAdding(true)}><Plus size={18} /> Nytt prosjekt</button>} />
      <ErrorBox error={error ?? projects.error} />

      {adding && (
        <section className="card stack">
          <div className="form-grid">
            <div style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="p-name">Navn</label>
              <input id="p-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)}
                placeholder="For eksempel «Bad Storgata 1»" />
            </div>
            <div>
              <label htmlFor="p-cust">Kunde</label>
              <select id="p-cust" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                <option value="">Ingen kunde ennå</option>
                {(customers.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="p-rate">Timepris (kr, uten MVA)</label>
              <input id="p-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="950" />
            </div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="primary" disabled={!name.trim() || (rate.trim() !== "" && rateOre === null)}
              onClick={() => void create()}>Lag prosjekt</button>
            <button className="ghost" onClick={() => setAdding(false)}>Avbryt</button>
          </div>
        </section>
      )}

      {projects.loading ? <Loading /> : list.length === 0 ? (
        <EmptyState icon={<FolderKanban size={34} />} title="Ingen prosjekter ennå">
          Med prosjekter ser du hva hver jobb tjener, fører timer og fakturerer dem på ett trykk.
        </EmptyState>
      ) : (
        <div className="card list">
          {list.map((p) => (
            <Link key={p.id} to={p.id} className="item">
              <Avatar name={p.name} tone={p.status === "active" ? "brand" : "honey"} />
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="title" style={{ display: "block" }}>{p.name}</span>
                <span className="sub" style={{ display: "block" }}>
                  Prosjekt {p.number}{p.customer_name ? ` · ${p.customer_name}` : ""}
                  {p.minutes_unbilled ? ` · ${formatHours(p.minutes_unbilled)} ufakturert` : ""}
                </span>
                {p.status === "closed" && (
                  <span style={{ display: "block", marginTop: 6 }}><StatusBadge tone="neutral">Avsluttet</StatusBadge></span>
                )}
              </span>
              <span className="stack-sm" style={{ textAlign: "right", flex: "none" }}>
                <span className="amount"><Amount ore={p.result_ore ?? 0} /></span>
                <span className="sub">resultat</span>
              </span>
              <ChevronRight className="chev" size={18} />
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
