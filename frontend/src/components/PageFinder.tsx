import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, Search, X, type LucideIcon } from "lucide-react";

export type MenuItem = { path: string; label: string; icon: LucideIcon; terms?: string };

/** Søk bare i lenkene som allerede er tilgjengelige i dette selskapet. */
export function PageFinder({ items }: { items: MenuItem[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const needle = text.toLocaleLowerCase("nb").trim();
  const hits = items.filter(item =>
    `${item.label} ${item.terms ?? ""}`.toLocaleLowerCase("nb").includes(needle));
  const current = Math.min(index, Math.max(0, hits.length - 1));

  function open() {
    dialog.current?.showModal();
    input.current?.focus();
  }

  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "k") return;
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      open();
    }
    document.addEventListener("keydown", shortcut);
    return () => document.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (dialog.current?.open) {
      dialog.current.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
    }
  }, [current, text]);

  return (
    <>
      <button type="button" className="finder-open" aria-label="Søk i menyen" title="Søk i menyen"
        aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={open}>
        <Search size={17} aria-hidden /><span>Søk i menyen</span>
        <kbd aria-hidden>{/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
      <dialog ref={dialog} aria-label="Finn en side" className="finder"
        onClose={() => { setText(""); setIndex(0); }}
        onClick={e => { if (e.target === dialog.current) dialog.current?.close(); }}>
        <div className="finder-inner">
          <div className="finder-field">
            <Search size={20} aria-hidden />
            <input ref={input} role="combobox" aria-label="Søk i menyen" placeholder="Finn en side …"
              autoComplete="off" value={text} aria-autocomplete="list" aria-controls="finder-results"
              aria-expanded="true" aria-activedescendant={hits.length ? `finder-${current}` : undefined}
              onChange={e => { setText(e.target.value); setIndex(0); }}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing || hits.length === 0) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  setIndex((current + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  dialog.current?.close();
                  navigate(hits[current].path);
                }
              }} />
            <button type="button" className="ghost icon" aria-label="Lukk søket" onClick={() => dialog.current?.close()}>
              <X size={18} />
            </button>
          </div>
          <div id="finder-results" role="listbox" aria-label="Sider">
            {hits.map(({ path, label, icon: Icon }, i) => (
              <Link key={path} to={path} role="option" tabIndex={-1} id={`finder-${i}`}
                aria-selected={current === i} onClick={() => dialog.current?.close()}>
                <Icon size={18} aria-hidden /><span>{label}</span><ArrowRight size={16} aria-hidden />
              </Link>
            ))}
          </div>
          {hits.length === 0 && <p role="status">Ingen sider passer til søket.</p>}
        </div>
      </dialog>
    </>
  );
}
