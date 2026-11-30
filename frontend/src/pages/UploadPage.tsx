import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, Camera, CheckCircle2, CloudOff, FileUp, Lightbulb, XCircle } from "lucide-react";
import { InstallHint } from "../components/InstallHint";
import { ErrorBox, Notice, PageHead, StatusBadge, type Tone } from "../components/ui";
import { formatDate } from "../lib/money";
import { useAuth } from "../lib/auth";
import type { Api } from "../lib/api";
import { compressImage } from "../lib/compress";
import { isNativeApp, nativePhoto } from "../lib/native";
import { defaultStore, isNetworkError, UploadQueue } from "../lib/uploadQueue";
import { useLoad } from "../lib/useLoad";

interface Result {
  name: string;
  ok: boolean;
  queued?: boolean;
  text: string;
}

const DOC_STATUS: Record<string, [string, Tone]> = {
  received: ["Mottatt", "neutral"],
  extracted: ["Lest", "info"],
  proposed: ["Hos regnskapsfører", "info"],
  approved: ["Godkjent", "ok"],
  posted: ["Bokført", "ok"],
};

let autoOpened = false; // kameraet åpnes automatisk bare én gang per oppstart av appen
const AUTO_KEY = "bokbuzz.auto-camera";
const queue = new UploadQueue(defaultStore(), (cid, file) => apiRef.current!.upload(cid, file));
const apiRef: { current: Api | null } = { current: null };

function readAuto(defaultOn: boolean): boolean {
  try {
    const v = localStorage.getItem(AUTO_KEY);
    return v === null ? defaultOn : v === "1";
  } catch { return defaultOn; }
}

export default function UploadPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  apiRef.current = api;
  const native = isNativeApp();
  const company = useLoad(() => api.company(cid), [api, cid]);
  const uploader = company.data?.role === "uploader";
  // I appen og for kunden (opplaster): se hva som er sendt og hvor langt regnskapsføreren har kommet.
  const showSent = uploader || native;
  const sent = useLoad(() => (showSent ? api.documents(cid) : Promise.resolve([])), [api, cid, showSent]);
  const camera = useRef<HTMLInputElement>(null);
  const files = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [auto, setAuto] = useState(() => readAuto(true));

  const refreshQueue = useCallback(async () => {
    setWaiting((await queue.pending(cid)).length);
  }, [cid]);

  const flush = useCallback(async () => {
    const r = await queue.flush();
    const left = (await queue.pending(cid)).length;
    if (r.sent || r.failed.length) {
      setResults((prev) => {
        // «Lagret på telefonen»-radene for bilag som nå er sendt (de eldste først) tas bort.
        let gone = Math.max(0, prev.filter((x) => x.queued).length - left);
        const kept = [...prev].reverse().filter((x) => !(x.queued && gone-- > 0)).reverse();
        return [
          ...r.failed.map((f) => ({ name: f.split(":")[0], ok: false, text: f.slice(f.indexOf(":") + 2) })),
          ...(r.sent ? [{ name: `${r.sent} bilag fra køen`, ok: true, text: "Sendt nå som nettet er tilbake." }] : []),
          ...kept];
      });
      void sent.reload();
    }
    setWaiting(left);
  }, [cid, sent]);

  useEffect(() => {
    void flush();
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => void flush(), 30_000);
    return () => { window.removeEventListener("online", onOnline); window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);

  async function send(list: File[]) {
    if (!list.length) return;
    setBusy(true);
    setError(null);
    const out: Result[] = [];
    for (const original of list) {
      const file = await compressImage(original);
      try {
        const doc = await api.upload(cid, file);
        out.push({
          name: file.name,
          ok: true,
          text: doc.duplicate ? "Allerede lastet opp tidligere" : "Mottatt. KI-en leser bilaget nå.",
        });
      } catch (e) {
        if (isNetworkError(e)) {
          await queue.add(cid, file);
          out.push({ name: file.name, ok: true, queued: true, text: "Lagret på telefonen. Sendes når du har nett." });
        } else {
          out.push({ name: file.name, ok: false, text: e instanceof Error ? e.message : String(e) });
        }
      }
    }
    setResults((prev) => [...out, ...prev]);
    setBusy(false);
    await refreshQueue();
    if (showSent) void sent.reload();
    if (camera.current) camera.current.value = "";
    if (files.current) files.current.value = "";
  }

  async function takePhoto() {
    if (!native) return camera.current?.click();
    setError(null);
    try {
      const photo = await nativePhoto();
      if (photo) await send([photo]);
    } catch (e) {
      setError(e instanceof Error && /denied|permission/i.test(e.message)
        ? "Bokbuzz har ikke tilgang til kameraet. Slå det på under Innstillinger for Bokbuzz på telefonen."
        : e instanceof Error ? e.message : String(e));
    }
  }

  // I appen åpner kameraet seg med en gang (kan slås av nederst på siden).
  useEffect(() => {
    if (native && auto && !autoOpened && company.data) {
      autoOpened = true;
      void takePhoto();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, company.data]);

  const lastOk = results.find((r) => r.ok);

  return (
    <div className="stack">
      <PageHead eyebrow={uploader ? company.data?.name : "Nytt bilag"} title={<>Hva har du <em>kjøpt?</em></>} />
      {uploader && !native && <InstallHint />}
      <section className="capture-card stack">
        <span className="avatar honey" style={{ width: 52, height: 52, borderRadius: 16, background: "var(--honey)", color: "var(--ink)" }}>
          <Camera size={26} />
        </span>
        <h2>Ta bilde av<br /><em>kvitteringen.</em></h2>
        <p>Eller velg PDF og bilder fra telefonen. Vi leser dato, beløp, leverandør og MVA for deg.</p>
        <div className="row">
          <button className="honey" disabled={busy} onClick={() => void takePhoto()}>
            {busy ? <span className="spinner" /> : <Camera size={20} />} {lastOk ? "Ta bilde av neste" : "Ta bilde"}
          </button>
          <button disabled={busy} onClick={() => files.current?.click()}>
            <FileUp size={20} /> Velg filer
          </button>
        </div>
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden
          onChange={(e) => void send(Array.from(e.target.files ?? []))} />
        <input ref={files} type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
          multiple hidden onChange={(e) => void send(Array.from(e.target.files ?? []))} />
      </section>
      <ErrorBox error={error} />
      {waiting > 0 && (
        <div className="alert warn queue-bar">
          <CloudOff size={18} aria-hidden />
          <span className="grow">{waiting === 1 ? "Ett bilag venter" : `${waiting} bilag venter`} på nett og sendes automatisk.</span>
          <button className="ghost small-btn" onClick={() => void flush()}>Prøv nå</button>
        </div>
      )}
      {results.length > 0 && (
        <div className="card list">
          {results.map((r, i) => (
            <div key={i} className="item" style={{ display: "flex", gap: 12, alignItems: "center", padding: 12 }}>
              <span className={`avatar sm ${r.ok ? "" : "honey"}`}
                style={r.queued ? { background: "var(--warn-bg)", color: "var(--warn)" } : r.ok ? { background: "var(--ok-bg)", color: "var(--ok)" } : undefined}>
                {r.queued ? <CloudOff size={18} /> : r.ok ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
              </span>
              <span className="grow">
                <span className="title" style={{ display: "block" }}>{r.name}</span>
                <span className="sub">{r.text}</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {results.some((r) => r.ok && !r.queued) && uploader && (
        <Notice kind="ok">Takk! Regnskapsføreren ser bilagene i sin innboks.</Notice>
      )}
      {results.some((r) => r.ok) && !uploader && !native && (
        <Link className="button primary block" to={`/c/${cid}/innboks`}>
          Gå til kontroll <ArrowRight size={18} />
        </Link>
      )}
      {showSent && (sent.data ?? []).length > 0 && (
        <section className="card stack" style={{ padding: 0 }}>
          <h2 style={{ padding: "16px 18px 0" }}>{uploader ? "Sendt til regnskapsfører" : "Siste bilag"}</h2>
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
      {native && (
        <label className="check">
          <input type="checkbox" checked={auto} onChange={(e) => {
            setAuto(e.target.checked);
            try { localStorage.setItem(AUTO_KEY, e.target.checked ? "1" : "0"); } catch { /* ignorer */ }
          }} />
          <span>Åpne kameraet med en gang når appen starter</span>
        </label>
      )}
    </div>
  );
}
