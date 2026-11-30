import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, Camera, CheckCircle2, FileUp, Lightbulb, XCircle } from "lucide-react";
import { InstallHint } from "../components/InstallHint";
import { ErrorBox, Notice, PageHead, StatusBadge, type Tone } from "../components/ui";
import { formatDate } from "../lib/money";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";

interface Result {
  name: string;
  ok: boolean;
  text: string;
}

const DOC_STATUS: Record<string, [string, Tone]> = {
  received: ["Mottatt", "neutral"],
  extracted: ["Lest", "info"],
  proposed: ["Hos regnskapsfører", "info"],
  approved: ["Godkjent", "ok"],
  posted: ["Bokført", "ok"],
};

export default function UploadPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const company = useLoad(() => api.company(cid), [api, cid]);
  const uploader = company.data?.role === "uploader";
  // Kunden (opplaster) ser hva som er sendt og hvor langt regnskapsføreren har kommet.
  const sent = useLoad(() => (uploader ? api.documents(cid) : Promise.resolve([])), [api, cid, uploader]);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function send(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setError(null);
    const out: Result[] = [];
    for (const file of Array.from(list)) {
      try {
        const doc = await api.upload(cid, file);
        out.push({
          name: file.name,
          ok: true,
          text: doc.duplicate ? "Allerede lastet opp tidligere" : "Mottatt. KI-en leser bilaget nå.",
        });
      } catch (e) {
        out.push({ name: file.name, ok: false, text: e instanceof Error ? e.message : String(e) });
      }
    }
    setResults((prev) => [...out, ...prev]);
    setBusy(false);
    if (uploader) void sent.reload();
    if (camera.current) camera.current.value = "";
    if (files.current) files.current.value = "";
  }

  return (
    <div className="stack">
      <PageHead eyebrow={uploader ? company.data?.name : "Nytt bilag"} title={<>Hva har du <em>kjøpt?</em></>} />
      {uploader && <InstallHint />}
      <section className="capture-card stack">
        <span className="avatar honey" style={{ width: 52, height: 52, borderRadius: 16, background: "var(--honey)", color: "var(--ink)" }}>
          <Camera size={26} />
        </span>
        <h2>Ta bilde av<br /><em>kvitteringen.</em></h2>
        <p>Eller velg PDF og bilder fra telefonen. Vi leser dato, beløp, leverandør og MVA for deg.</p>
        <div className="row">
          <button className="honey" disabled={busy} onClick={() => camera.current?.click()}>
            {busy ? <span className="spinner" /> : <Camera size={20} />} Ta bilde
          </button>
          <button disabled={busy} onClick={() => files.current?.click()}>
            <FileUp size={20} /> Velg filer
          </button>
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden
          onChange={(e) => void send(e.target.files)} />
        <input ref={files} type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
          multiple hidden onChange={(e) => void send(e.target.files)} />
      </section>
      <ErrorBox error={error} />
      {results.length > 0 && (
        <div className="card list">
          {results.map((r, i) => (
            <div key={i} className="item" style={{ display: "flex", gap: 12, alignItems: "center", padding: 12 }}>
              <span className={`avatar sm ${r.ok ? "" : "honey"}`} style={r.ok ? { background: "var(--ok-bg)", color: "var(--ok)" } : undefined}>
                {r.ok ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
              </span>
              <span className="grow">
                <span className="title" style={{ display: "block" }}>{r.name}</span>
                <span className="sub">{r.text}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {results.some((r) => r.ok) && uploader && (
        <Notice kind="ok">Takk! Regnskapsføreren ser bilagene i sin innboks.</Notice>
      )}
      {results.some((r) => r.ok) && !uploader && (
        <Link className="button primary block" to={`/c/${cid}/innboks`}>
          Gå til kontroll <ArrowRight size={18} />
        </Link>
      )}
      {uploader && (sent.data ?? []).length > 0 && (
        <section className="card stack" style={{ padding: 0 }}>
          <h2 style={{ padding: "16px 18px 0" }}>Sendt til regnskapsfører</h2>
          <div className="list" style={{ padding: "0 18px" }}>
            {sent.data!.slice(0, 10).map((d) => {
              const [label, tone]: [string, Tone] = d.scan_status === "infected" ? ["Stoppet: mulig virus", "danger"]
                : DOC_STATUS[d.status] ?? ["Mottatt", "neutral"];
              return (
                <div key={d.id} className="item">
                  <span className="grow" style={{ minWidth: 0 }}>
                    <span className="title" style={{ display: "block", fontSize: "1rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {d.original_filename ?? "Bilag"}
                    </span>
                    <span className="sub">{formatDate(d.created_at)}</span>
                  </span>
                  <StatusBadge tone={tone}>{label}</StatusBadge>
                </div>
              );
            })}
          </div>
        </section>
      )}
      <div className="card tinted row" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
        <Lightbulb size={20} style={{ color: "var(--warn)", flex: "none", marginTop: 2 }} />
        <p className="small muted" style={{ lineHeight: 1.7 }}>
          <strong style={{ color: "var(--text)" }}>Tips:</strong> Legg kvitteringen på et mørkt underlag og få med hele
          lappen. Originalen lagres i fem år, slik bokføringsloven krever.
        </p>
      </div>
    </div>
  );
}
