import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Trash2, Wand2 } from "lucide-react";
import { Avatar, EmptyState, ErrorBox, Loading, PageHead } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";

/** Leverandørregler: «neste gang fra denne leverandøren, bruk samme konto og MVA». */
export default function VendorRulesPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const rules = useLoad(() => api.vendorRules(cid), [api, cid]);
  const [error, setError] = useState<string | null>(null);

  async function remove(id: string) {
    setError(null);
    try {
      await api.deleteVendorRule(cid, id);
      await rules.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="stack">
      <Link className="back" to={`/c/${cid}/rapport`}><ArrowLeft size={18} /> Regnskap</Link>
      <PageHead eyebrow="Automatisering" title={<>Leverandør<em>regler</em></>} />
      <p className="lede">
        En regel gjør at KI-en foreslår samme konto og MVA-kode neste gang det kommer et bilag fra leverandøren.
        Du godkjenner fortsatt hvert bilag selv. Regler lages når du krysser av for «Husk for neste gang» ved
        godkjenning.
      </p>
      <ErrorBox error={error ?? rules.error} />
      {rules.loading ? <Loading rows={3} /> : (rules.data ?? []).length === 0 ? (
        <EmptyState icon={<Wand2 size={34} />} title="Ingen regler ennå">
          Kryss av for «Husk for neste gang» når du godkjenner et bilag.
        </EmptyState>
      ) : (
        <div className="card list">
          {rules.data!.map((r) => (
            <div key={r.id} className="item">
              <Avatar name={r.supplier_name} tone="brand" />
              <span className="grow">
                <span className="title" style={{ display: "block", fontSize: "1.15rem" }}>{r.supplier_name}</span>
                <span className="sub" style={{ display: "block" }}>
                  {r.account} {r.account_name}{r.vat_code ? ` · MVA-kode ${r.vat_code}` : ""}
                  {r.supplier_orgnr ? ` · org.nr ${r.supplier_orgnr}` : ""}
                </span>
                <span className="sub" style={{ display: "block" }}>Brukt {r.times_used} {r.times_used === 1 ? "gang" : "ganger"}</span>
              </span>
              <button className="icon" aria-label={`Slett regel for ${r.supplier_name}`} title="Slett regel"
                onClick={() => void remove(r.id)}><Trash2 size={18} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
