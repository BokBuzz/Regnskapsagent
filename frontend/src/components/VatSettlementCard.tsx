import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRightLeft, CheckCircle2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { formatDate, formatOre } from "../lib/money";
import { useLoad } from "../lib/useLoad";
import { useToast } from "./Toast";
import { Amount, ErrorBox, Loading, StatusBadge } from "./ui";

/**
 * MVA-oppgjør for terminen: flytter terminens MVA fra 2700/2710 til oppgjørskontoen 2740,
 * slik at saldoen der er det som skal betales. Brukeren ser posteringene og bekrefter.
 */
export function VatSettlementCard({ cid, year, term, canPost }: {
  cid: string; year: number; term: number; canPost: boolean;
}) {
  const { api } = useAuth();
  const toast = useToast();
  const { data: s, error, loading, reload } = useLoad(() => api.vatSettlement(cid, year, term), [api, cid, year, term]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);

  async function post() {
    if (!canPost || !confirmed || !s?.content_hash || s.status !== "ready") return;
    setBusy(true);
    setPostError(null);
    try {
      await api.postVatSettlement(cid, year, term, s.content_hash);
      toast("MVA-oppgjøret er bokført", "ok");
      setConfirmed(false);
      await reload();
    } catch (e) {
      setPostError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <div className="spread">
        <div>
          <h2 className="h3"><ArrowRightLeft size={16} style={{ verticalAlign: "-2px" }} /> MVA-oppgjør</h2>
          <p className="muted small" style={{ margin: 0 }}>Flytter terminens MVA til oppgjørskontoen 2740. Da viser 2740 hva som
            skal betales, og banklinjen for MVA-betalingen kan føres mot den.</p>
        </div>
        {s?.status === "posted" && <StatusBadge tone="ok" icon={<CheckCircle2 size={12} />}>Bokført</StatusBadge>}
      </div>
      <ErrorBox error={error} />
      {loading || !s ? (!error && <Loading rows={2} />) : s.status === "term_not_ended" ? (
        <p className="muted small" style={{ margin: 0 }}>Terminen er ikke over. Oppgjøret kan bokføres fra {formatDate(nextDay(s.date))}.</p>
      ) : s.status === "nothing" ? (
        <p className="muted small" style={{ margin: 0 }}>Ingen MVA å gjøre opp i terminen.</p>
      ) : (
        <>
          <table className="dt">
            <thead><tr><th>Konto</th><th className="right">Beløp</th></tr></thead>
            <tbody>
              {s.lines.map((l) => (
                <tr key={l.account}><td><span className="acc-no">{l.account}</span>{l.name}</td>
                  <td className="right"><Amount ore={l.amount_ore} /></td></tr>
              ))}
            </tbody>
          </table>
          <div className="spread">
            <span className="muted">{s.to_pay_ore >= 0 ? "Skal betales" : "Til gode"}, datert {formatDate(s.date)}</span>
            <Amount ore={Math.abs(s.to_pay_ore)} size="md" kr />
          </div>
          {s.status === "posted" && s.voucher ? (
            <Link to={`/c/${cid}/bilag/${s.voucher.id}`} className="button ghost" style={{ alignSelf: "flex-start" }}>
              Se bilag {s.voucher.series}{s.voucher.number}</Link>
          ) : !canPost ? (
            <p className="muted small">En eier eller regnskapsfører kan bokføre oppgjøret.</p>
          ) : (
            <>
              <label className="check confirm">
                <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>Bokfør oppgjøret for {s.label}: {formatOre(Math.abs(s.to_pay_ore))} kr
                  {s.to_pay_ore >= 0 ? " til betaling" : " til gode"} på 2740.</span>
              </label>
              <ErrorBox error={postError} />
              <div><button className="primary" disabled={!confirmed || busy} onClick={() => void post()}>
                {busy ? "Bokfører …" : "Bokfør MVA-oppgjør"}</button></div>
            </>
          )}
        </>
      )}
    </section>
  );
}

function nextDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
