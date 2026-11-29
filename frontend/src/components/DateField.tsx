import { useEffect, useId, useState } from "react";
import { CalendarDays } from "lucide-react";
import { formatDate, parseNorwegianDate } from "../lib/money";

/**
 * Datofelt i norsk format (dd.mm.åååå), uansett nettleserens språk.
 * Verdien inn og ut er ISO (åååå-mm-dd), som API-et bruker.
 * Kalenderknappen åpner nettleserens egen datovelger.
 */
export function DateField({ id, value, onChange, disabled, required, label }: {
  id?: string;
  value: string;
  onChange: (iso: string) => void;
  disabled?: boolean;
  required?: boolean;
  label?: string;
}) {
  const auto = useId();
  const fid = id ?? auto;
  const [text, setText] = useState(value ? formatDate(value) : "");
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    if (value && parseNorwegianDate(text) !== value) setText(formatDate(value));
    if (!value && !text) setInvalid(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  function commit(raw: string) {
    if (!raw.trim()) { setInvalid(!!required); return; }
    const iso = parseNorwegianDate(raw);
    setInvalid(!iso);
    if (iso) {
      setText(formatDate(iso));
      if (iso !== value) onChange(iso);
    }
  }

  return (
    <div>
      {label && <label htmlFor={fid}>{label}</label>}
      <div className="datefield">
        <input id={fid} inputMode="numeric" autoComplete="off" placeholder="dd.mm.åååå" value={text}
          disabled={disabled} required={required} aria-invalid={invalid || undefined}
          aria-describedby={invalid ? `${fid}-hint` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const iso = parseNorwegianDate(e.target.value);
            if (iso && /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(e.target.value.trim())) { setInvalid(false); if (iso !== value) onChange(iso); }
          }}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") commit((e.target as HTMLInputElement).value); }} />
        <span className="button ghost cal" aria-hidden={disabled}>
          <CalendarDays size={18} aria-hidden />
          <input type="date" tabIndex={-1} aria-label="Velg dato i kalender" value={value} disabled={disabled}
            onChange={(e) => { if (e.target.value) { onChange(e.target.value); setText(formatDate(e.target.value)); setInvalid(false); } }} />
        </span>
      </div>
      {invalid && <div id={`${fid}-hint`} className="field-hint">Skriv datoen som dd.mm.åååå, for eksempel 23.11.2026.</div>}
    </div>
  );
}
