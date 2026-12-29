import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowRight, Camera, CheckCircle2, CloudOff, FileUp, Lightbulb, XCircle } from "lucide-react";
import { InstallHint } from "../components/InstallHint";
import { ErrorBox, LogoMark, Notice, PageHead, StatusBadge, type Tone } from "../components/ui";
import { docStep, stepLabels, whenSent } from "../lib/docStatus";
import { useAuth } from "../lib/auth";
import type { Queued } from "../lib/uploadQueue";
import { isNativeApp, nativePhoto } from "../lib/native";
import { defaultStore, isNetworkError, UploadQueue } from "../lib/uploadQueue";
import { useLoad } from "../lib/useLoad";

interface Result {
  name: string;
  ok: boolean;
  queued?: boolean;
  text: string;
}

let autoOpened = false; // kameraet åpnes automatisk bare én gang per oppstart av appen
const AUTO_KEY = "bokbuzz.auto-camera";
function downloadLocal(item: Queued) {
  const url = URL.createObjectURL(item.data);
  const a = document.createElement("a");
  a.href = url;
  a.download = item.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function readAuto(defaultOn: boolean): boolean {
  try {
    const v = localStorage.getItem(AUTO_KEY);
    return v === null ? defaultOn : v === "1";
  } catch { return defaultOn; }
}

export default function UploadPage() {
  const { cid = "" } = useParams();
  const { api, state } = useAuth();
  const owner = state.status === "ready" ? state.userId : "";
  const queue = useMemo(() => new UploadQueue(defaultStore(), (id, file) => api.upload(id, file), owner, cid),
    [api, owner, cid]);
  const [blocked, setBlocked] = useState<Queued[]>([]);
  const [legacy, setLegacy] = useState(0);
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
  const [dragging, setDragging] = useState(false);
  // På PC med mus: dra og slipp i søkeren, og klikk velger filer i stedet for kamera.
  const desk = !native && typeof window !== "undefined" && !!window.matchMedia?.("(pointer: fine) and (min-width: 760px)").matches;

  const refreshQueue = useCallback(async () => {
    try {
      const pending = await queue.pending();
      setWaiting(pending.filter(i => !i.problem).length);
      setBlocked(pending.filter(i => !!i.problem));
      setLegacy(await queue.legacyCount());
    } catch {
      setError("Kan ikke lese lokal kø. Behold kvitteringen og kontroller at den er mottatt.");
    }
  }, [queue]);

  const flush = useCallback(async (retry = false) => {
    try {
      const result = await queue.flush(retry);
      if (result.sent || result.failed.length) {
        setResults(prev => [
          ...(result.sent ? [{ name: `${result.sent} bilag fra køen`, ok: true, text: "Mottatt." }] : []),
          ...prev.filter(row => !row.queued),
        ]);
        void sent.reload();
      }
      await refreshQueue();
    } catch {
      setError("Lokal lagring er utilgjengelig. Ta vare på kvitteringen og kontroller mottak.");
    }
  }, [queue, refreshQueue, sent.reload]);

  useEffect(() => {
    void flush();
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    const timer = window.setInterval(() => void flush(), 30_000);
    return () => { window.removeEventListener("online", onOnline); window.clearInterval(timer); };
  }, [flush]);

  async function send(list: File[]) {
    if (!list.length) return;
    setBusy(true);
    setError(null);
    const out: Result[] = [];
    // Originalen brukes til både arkivering og duplikatkontroll. Behold byteinnholdet.
    for (const file of list) {
      try {
        const doc = await api.upload(cid, file);
        out.push({
          name: file.name,
          ok: true,
          text: doc.duplicate ? "Allerede lastet opp tidligere" : "Mottatt. KI-en leser bilaget nå.",
        });
      } catch (e) {
        if (isNetworkError(e)) {
          try { await queue.add(cid, file); }
          catch {
            out.push({ name: file.name, ok: false, text: "Ikke lagret. Behold originalen og prøv med nett." });
            continue;
          }
          out.push({ name: file.name, ok: true, queued: true, text: "Lagret lokalt. Åpne Nytt bilag når du har nett." });
        } else {
          const reason = (e instanceof Error ? e.message : String(e)) || "Opplastingen ble avvist.";
          // Et kamerabilde kan være den eneste kopien. Ingen automatisk ny sending ved avvisning.
          if (["image/jpeg", "image/png", "image/heic", "image/webp"].includes(file.type)) {
            try {
              await queue.add(cid, file, reason);
              out.push({ name: file.name, ok: false, queued: true, text: "Ikke sendt. Bilde lagret lokalt på enheten." });
              continue;
            } catch { /* Be kunden beholde originalen nedenfor. */ }
          }
          out.push({ name: file.name, ok: false, text: reason + " Ikke lagret. Behold originalen." });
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
  const docs = sent.data ?? [];
  const latest = docs[0];
  const labels = stepLabels(uploader);
  // Bilag som venter på nett vises som «siste» til de er sendt.
  const queuedLatest = results[0]?.queued && results[0].ok ? results[0] : null;
  // Når listen over sendte bilag vises, står vellykkede opplastinger der. Her vises bare det som trenger blikk.
  const earlier = queuedLatest ? docs.slice(0, 9) : docs.slice(1, 10);
  const shownResults = results.filter((r) => r !== queuedLatest && (!r.queued || r.ok)
    && (!showSent || !r.ok || r.queued || r.text.startsWith("Allerede")));

  return (
    <div className="stack upload">
      <PageHead eyebrow={uploader ? company.data?.name : "Nytt bilag"} title={<>Hva har du <em>kjøpt?</em></>} />

      {legacy > 0 && <Notice kind="warn">Det finnes eldre bilag uten eier på enheten. Kontakt brukerstøtte før du sletter nettleserdata.</Notice>}
      {blocked.map(item => <div key={item.id} className="card local-copy" role="alert">
        <strong>Ikke sendt · {item.name}</strong><span>{item.problem}</span>
        <span className="small">En kopi ligger på denne enheten. Last den ned før du sletter den.</span>
        <div className="row">
          <button onClick={() => downloadLocal(item)}>Last ned kopi</button>
          <button onClick={() => void flush(true)}>Prøv køen igjen</button>
          <button className="ghost" onClick={async () => {
            if (!window.confirm("Har du tatt vare på bilaget? Fjerne den lokale kopien?")) return;
            try { await queue.discard(item.id); await refreshQueue(); }
            catch { setError("Kunne ikke fjerne kopien."); }
          }}>Fjern kopi</button>
        </div>
      </div>)}

      <button type="button" className={`viewfinder ${dragging ? "drag" : ""}`} disabled={busy}
        onClick={() => (desk ? files.current?.click() : void takePhoto())}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void send(Array.from(e.dataTransfer.files)); }}>
        <span className="vf-corners" aria-hidden><i /><i /><i /><i /></span>
        <span className="vf-lens" aria-hidden>
          {busy ? <span className="spinner" /> : desk ? <FileUp size={30} strokeWidth={1.75} /> : <Camera size={30} strokeWidth={1.75} />}
        </span>
        <span className="vf-bill" aria-hidden>
          <span><LogoMark size={28} /><i /><i /><i /></span>
        </span>
        <span className="vf-title">
          {busy ? <>Sender <em>…</em></> : desk ? <>Slipp bilag <em>her.</em></>
            : lastOk ? <>Ta bilde av <em>neste.</em></> : <>Ta bilde av<br /><em>kvitteringen.</em></>}
        </span>
        <span className="vf-sub">
          {desk ? "Eller klikk for å velge bilder og PDF. Vi leser dato, beløp, leverandør og MVA."
            : "Få med hele lappen. Vi leser dato, beløp, leverandør og MVA."}
        </span>
      </button>
      {!desk && (
        <button type="button" className="block" disabled={busy} onClick={() => files.current?.click()}>
          <FileUp size={20} /> Velg bilder eller PDF
        </button>
      )}
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => void send(Array.from(e.target.files ?? []))} />
      <input ref={files} type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
        multiple hidden onChange={(e) => void send(Array.from(e.target.files ?? []))} />

      <p className="muted">PDF, JPG, PNG, HEIC eller WebP. Maks 15 MB per fil. Behold originalen til du ser at bilaget er mottatt.</p>
      <ErrorBox error={error} />
      {uploader && !native && <InstallHint />}
      {waiting > 0 && (
        <div className="queue-bar" role="status">
          <CloudOff size={20} aria-hidden />
          <span className="grow">
            <strong>{waiting === 1 ? "Ett bilag" : `${waiting} bilag`} venter på nett</strong>
            <span>La denne siden stå åpen. Behold originalen til du ser «Mottatt».</span>
          </span>
          <button className="small-btn" onClick={() => void flush()}>Prøv nå</button>
        </div>
      )}

      {(queuedLatest || latest) && (
        <section className="stub" aria-label="Siste bilag">
          <div className="stub-head">
            <span className="grow">
              <span className="stub-kicker">Siste bilag</span>
              <span className="stub-name">{queuedLatest ? queuedLatest.name : latest!.original_filename ?? "Bilag"}</span>
            </span>
            <span className="stub-when">{queuedLatest ? "venter på nett" : whenSent(latest!.created_at)}</span>
          </div>
          {!queuedLatest && latest!.scan_status === "infected" ? (
            <StatusBadge tone="danger">Stoppet: mulig virus</StatusBadge>
          ) : (
            <Steps step={queuedLatest ? 0 : docStep(latest!.status)} labels={labels} />
          )}
        </section>
      )}

      {shownResults.length > 0 && (
        <ul className="sent-now" aria-label="Sendt nå">
          {shownResults.map((r, i) => (
            <li key={i} className={r.queued ? "queued" : r.ok ? "ok" : "bad"}>
              {r.queued ? <CloudOff size={18} aria-hidden /> : r.ok ? <CheckCircle2 size={18} aria-hidden /> : <XCircle size={18} aria-hidden />}
              <span className="grow"><strong>{r.name}</strong><span>{r.text}</span></span>
            </li>
          ))}
        </ul>
      )}
      {results.some((r) => r.ok && !r.queued) && uploader && (
        <Notice kind="ok">Takk! Regnskapsføreren ser bilagene i sin innboks.</Notice>
      )}
      {results.some((r) => r.ok) && !uploader && !native && (
        <Link className="button primary block" to={`/c/${cid}/innboks`}>
          Gå til kontroll <ArrowRight size={18} />
        </Link>
      )}

      {showSent && earlier.length > 0 && (
        <section className="earlier">
          <h2 className="h3">{uploader ? "Sendt til regnskapsfører" : "Tidligere bilag"}</h2>
          <ul>
            {earlier.map((d) => {
              const [label, tone]: [string, Tone] = d.scan_status === "infected" ? ["Stoppet: mulig virus", "danger"]
                : docTone(d.status, uploader);
              return (
                <li key={d.id}>
                  <span className="grow">
                    <span className="name">{d.original_filename ?? "Bilag"}</span>
                    <span className="when">{whenSent(d.created_at)}</span>
                  </span>
                  <StatusBadge tone={tone}>{label}</StatusBadge>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <p className="upload-tip">
        <Lightbulb size={18} aria-hidden />
        <span>Legg kvitteringen på et mørkt underlag. Ta vare på originalen til du har sjekket at alt er lesbart og mottatt.</span>
      </p>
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

function docTone(status: string, uploader: boolean): [string, Tone] {
  const step = docStep(status);
  const label = stepLabels(uploader)[Math.max(step, 1) - 1];
  return [label, step === 4 ? "ok" : step === 3 ? "info" : "neutral"];
}

/** Fire steg fra sendt til bokført. Steget bilaget står på er markert, de neste er tomme. */
function Steps({ step, labels }: { step: number; labels: string[] }) {
  return (
    <ol className="steps-line" aria-label={step === 0 ? "Venter på nett" : `Status: ${labels[step - 1]}`}>
      {labels.map((l, i) => (
        <li key={l} className={i + 1 < step ? "done" : i + 1 === step ? "now" : ""}
          aria-current={i + 1 === step ? "step" : undefined}>
          <span className="dot" aria-hidden />{l}
        </li>
      ))}
    </ol>
  );
}
