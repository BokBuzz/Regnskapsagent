import { useEffect, useState } from "react";
import { Download, Share, Smartphone, X } from "lucide-react";

// Nettleseren sender «beforeinstallprompt» tidlig, ofte før siden er tegnet. Vi tar vare på den her.
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}
let deferred: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    listeners.forEach((l) => l());
  });
}

const KEY = "bokbuzz.install-hint-closed";

function standalone(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

/** Viser hvordan kunden legger Bokbuzz på hjemskjermen, så appen åpner rett på kameraet. */
export function InstallHint() {
  const [, force] = useState(0);
  const [closed, setClosed] = useState(() => {
    try { return localStorage.getItem(KEY) === "1"; } catch { return false; }
  });
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  if (closed || standalone() || (!deferred && !isIos())) return null;

  function close() {
    setClosed(true);
    try { localStorage.setItem(KEY, "1"); } catch { /* privat modus */ }
  }

  return (
    <section className="card install-hint">
      <span className="avatar sm" aria-hidden><Smartphone size={18} /></span>
      <div className="grow stack-sm">
        <strong style={{ display: "block" }}>Legg Bokbuzz på hjemskjermen</strong>
        {deferred ? (
          <>
            <span className="muted small">Da åpner du kameraet med ett trykk, som en vanlig app.</span>
            <button className="primary" style={{ alignSelf: "flex-start" }}
              onClick={() => { void deferred?.prompt(); deferred = null; force((n) => n + 1); }}>
              <Download size={18} /> Installer appen
            </button>
          </>
        ) : (
          <span className="muted small">
            Trykk på <Share size={14} style={{ verticalAlign: -2 }} aria-label="Del" /> nederst i Safari og velg
            «Legg til på Hjem-skjerm». Da åpner du kameraet med ett trykk.
          </span>
        )}
      </div>
      <button className="ghost icon" aria-label="Lukk" title="Lukk" onClick={close}><X size={18} /></button>
    </section>
  );
}
