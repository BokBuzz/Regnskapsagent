import { useState } from "react";
import { Search } from "lucide-react";
import type { CustomerInput } from "../lib/api";
import { useAuth } from "../lib/auth";
import { customerFromEntity } from "../lib/invoice";

/** Kundeskjema. Org.nr kan slås opp i Enhetsregisteret og fyller ut navn og adresse. */
export function CustomerForm({ value, onChange }: { value: CustomerInput; onChange: (c: CustomerInput) => void }) {
  const { api } = useAuth();
  const [looking, setLooking] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const set = (patch: Partial<CustomerInput>) => onChange({ ...value, ...patch });
  const orgnr = value.orgnr ?? "";

  async function lookup() {
    setLooking(true);
    setHint(null);
    try {
      const e = await api.lookup(orgnr);
      onChange({ ...customerFromEntity(e), email: value.email });
      if (e.deleted) setHint("Enheten er slettet i Enhetsregisteret.");
    } catch (err) {
      setHint(err instanceof Error ? err.message : "Fant ikke organisasjonsnummeret.");
    } finally {
      setLooking(false);
    }
  }

  return (
    <div className="form-grid">
      <div className="span-2">
        <label htmlFor="c-orgnr">Org.nr (valgfritt for privatpersoner)</label>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <input id="c-orgnr" inputMode="numeric" autoComplete="off" placeholder="9 siffer" maxLength={11}
            value={orgnr} onChange={(e) => set({ orgnr: e.target.value.replace(/\D/g, "").slice(0, 9) || null })} />
          <button type="button" className="ghost" disabled={orgnr.length !== 9 || looking} onClick={() => void lookup()}>
            <Search size={16} /> {looking ? "Henter …" : "Hent"}
          </button>
        </div>
        {hint && <div className="field-hint">{hint}</div>}
      </div>
      <div className="span-2">
        <label htmlFor="c-name">Navn</label>
        <input id="c-name" required value={value.name} onChange={(e) => set({ name: e.target.value })} />
      </div>
      <div className="span-2">
        <label htmlFor="c-email">E-post for faktura</label>
        <input id="c-email" type="email" value={value.email ?? ""} onChange={(e) => set({ email: e.target.value || null })} />
      </div>
      <div className="span-2">
        <label htmlFor="c-addr">Adresse</label>
        <input id="c-addr" value={value.address_line ?? ""} onChange={(e) => set({ address_line: e.target.value || null })} />
      </div>
      <div>
        <label htmlFor="c-post">Postnr</label>
        <input id="c-post" inputMode="numeric" maxLength={4} value={value.postcode ?? ""}
          onChange={(e) => set({ postcode: e.target.value.replace(/\D/g, "").slice(0, 4) || null })} />
      </div>
      <div>
        <label htmlFor="c-city">Poststed</label>
        <input id="c-city" value={value.city ?? ""} onChange={(e) => set({ city: e.target.value || null })} />
      </div>
    </div>
  );
}
