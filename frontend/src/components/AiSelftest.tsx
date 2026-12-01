import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import type { AiSelftest as Result } from "../lib/api";
import { useAuth } from "../lib/auth";
import { ErrorBox, Notice } from "./ui";

const POLL_MS = 3000;
const GIVE_UP_MS = 3 * 60_000;

/** «Test KI-en»: sender et oppdiktet bilag (ingen kundedata) gjennom KI-en og viser svaret. */
export default function AiSelftest({ cid }: { cid: string }) {
  const { api } = useAuth();
  const [result, setResult] = useState<Result | null>(null);
  const [started, setStarted] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = started != null && (result == null || result.status === "queued" || result.status === "running");

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(async () => {
      if (started != null && Date.now() - started > GIVE_UP_MS) {
        setStarted(null);
        setError("Testen fikk ikke svar på tre minutter. Arbeideren som leser bilag kjører trolig ikke.");
        return;
      }
      try { setResult(await api.aiSelftest(cid)); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, started, api, cid]);

  async function start() {
    setError(null); setResult(null);
    try {
      await api.startAiSelftest(cid);
      setStarted(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const done = !running && result && (result.status === "done" || result.status === "failed");
  const [head, ...lines] = (result?.report ?? "").split("\n");
  return (
    <section className="card stack-sm">
      <div className="spread">
        <div>
          <strong>Sjekk at KI-en virker</strong>
          <div className="muted small">Sender en oppdiktet kvittering (ingen av dine bilag) som tekst og PDF.</div>
        </div>
        <button className="ghost" style={{ minHeight: 40 }} disabled={running} onClick={() => void start()}>
          {running ? <span className="spinner" /> : <Sparkles size={18} />} {running ? "Tester …" : "Test KI-en"}
        </button>
      </div>
      <ErrorBox error={error} />
      {done && (
        <Notice kind={result.status === "done" ? "ok" : "error"}>
          <strong>{head || (result.status === "done" ? "KI-en fungerer." : "KI-en fungerer ikke.")}</strong>
          {lines.length > 0 && (
            <ul className="small" style={{ margin: "6px 0 0", paddingLeft: 18, overflowWrap: "anywhere" }}>
              {lines.map((l, i) => <li key={i}>{l}</li>)}
            </ul>
          )}
        </Notice>
      )}
    </section>
  );
}
