import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Lock, PencilLine, ShieldCheck, Undo2 } from "lucide-react";
import { Amount, ErrorBox, Loading, Notice } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/money";
import { useLoad } from "../lib/useLoad";

export default function VoucherPage() {
  const { cid = "", vid = "" } = useParams();
  const { api } = useAuth();
  const voucher = useLoad(() => api.voucher(cid, vid), [api, cid, vid]);
  const accounts = useLoad(() => api.accounts(cid), [api, cid]);
  const navigate = useNavigate();
  const [mode, setMode] = useState<"none" | "reverse" | "correct">("none");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  if (voucher.loading) return <Loading />;
  const v = voucher.data;
  if (!v) return <ErrorBox error={voucher.error ?? "Fant ikke bilaget"} />;
  const names = Object.fromEntries((accounts.data ?? []).map((a) => [a.number, a.name]));
  const total = (v.lines ?? []).reduce((s, l) => s + (l.amount_ore > 0 ? l.amount_ore : 0), 0);

  async function reverse() {
    setError(null);
    try {
      if (mode === "correct") {
        const r = await api.correctVoucher(cid, vid, reason);
        navigate(`/c/${cid}/innboks/${r.proposal_id}`);
        return;
      }
      const r = await api.reverse(cid, vid, reason);
      setDone(`Reversert med bilag ${r.series}${r.number}/${r.year}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="stack">
      <Link className="back" to={`/c/${cid}/bilag`}><ArrowLeft size={18} /> Bokførte bilag</Link>
      <section className="card receipt stack">
        <div className="head">
          <span className="stamp"><ShieldCheck size={26} /></span>
          <div className="grow">
            <div className="muted small mono">{formatDate(v.voucher_date)}</div>
            <h1 style={{ fontSize: "1.4rem" }}>Bilag {v.series}{v.number}/{v.year}</h1>
          </div>
          <span className="num" style={{ fontSize: "1.05rem" }}><Amount ore={total} /></span>
        </div>
        <p className="lede" style={{ color: "var(--text)" }}>{v.description}</p>
        <div className="card tinted table-wrap" style={{ padding: "4px 10px" }}>
          <table>
            <thead>
              <tr><th>Konto</th><th className="right">Debet</th><th className="right">Kredit</th></tr>
            </thead>
            <tbody>
              {v.lines?.map((l) => (
                <tr key={l.line_no}>
                  <td>
                    <span className="acc-no">{l.account}{l.vat_code ? ` · MVA-kode ${l.vat_code}` : ""}</span>
                    {names[l.account] ?? ""}
                  </td>
                  <td className="right">{l.amount_ore > 0 && <Amount ore={l.amount_ore} />}</td>
                  <td className="right">{l.amount_ore < 0 && <Amount ore={-l.amount_ore} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small row" style={{ gap: 6, flexWrap: "nowrap", alignItems: "flex-start" }}>
          <Lock size={15} style={{ flex: "none", marginTop: 3 }} />
          Bokførte bilag kan ikke endres eller slettes. Feil rettes med et reverseringsbilag.
        </p>
      </section>
      {done ? (
        <Notice kind="ok">{done}</Notice>
      ) : v.invoice ? (
        <Notice>
          Bilaget hører til {v.invoice.kind === "invoice" ? "faktura" : "kreditnota"} {v.invoice.number} og kan ikke
          reverseres her. {v.invoice.kind === "invoice" ? "Er noe feil, krediterer du fakturaen." : "Var krediteringen feil, lager du en ny faktura."}{" "}
          <Link to={`/c/${cid}/faktura/${v.invoice.id}`}>Åpne {v.invoice.kind === "invoice" ? "fakturaen" : "kreditnotaen"}</Link>
        </Notice>
      ) : v.reverses_voucher_id ? null : mode === "none" ? (
        <div className="stack-sm">
          {v.document_id && (
            <button className="primary block" onClick={() => setMode("correct")}>
              <PencilLine size={18} /> Korriger
            </button>
          )}
          <button className="block" onClick={() => setMode("reverse")}><Undo2 size={18} /> Reverser bilaget</button>
        </div>
      ) : (
        <div className="card stack">
          {mode === "correct" && (
            <p className="muted small" style={{ margin: 0 }}>
              Bilaget reverseres, og du får et nytt forslag med samme innhold og samme kvittering. Rett det som er
              feil, og godkjenn på nytt. Begge bilagene blir stående i regnskapet, slik loven krever.
            </p>
          )}
          <label htmlFor="reason">{mode === "correct" ? "Hva er feil?" : "Begrunnelse for reversering"}</label>
          <input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
          <ErrorBox error={error} />
          <button className={mode === "correct" ? "primary block" : "danger solid block"}
            disabled={reason.trim().length < 3} onClick={() => void reverse()}>
            {mode === "correct" ? "Reverser og rett" : "Bekreft reversering"}
          </button>
          <button className="ghost block" onClick={() => { setMode("none"); setError(null); }}>Avbryt</button>
        </div>
      )}
    </div>
  );
}
