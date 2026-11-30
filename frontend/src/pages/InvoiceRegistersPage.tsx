import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Package, Plus, Users } from "lucide-react";
import { CustomerForm } from "../components/CustomerForm";
import { DataTable } from "../components/DataTable";
import { useToast } from "../components/Toast";
import { Amount, EmptyState, ErrorBox, Loading, PageHead, StatusBadge } from "../components/ui";
import type { Customer, CustomerInput, Product, ProductInput, Unit } from "../lib/api";
import { useAuth } from "../lib/auth";
import { SALES_VAT, UNITS, customerInput, defaultIncomeAccount, emptyCustomer, formatOrgnr, vatShort } from "../lib/invoice";
import { oreToInput, parseKroner } from "../lib/money";
import { useLoad } from "../lib/useLoad";

/** Kunderegister og vareliste. */
export default function InvoiceRegistersPage() {
  const { cid = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get("vis") === "varer" ? "varer" : "kunder";
  return (
    <div className="stack">
      <Link to={`/c/${cid}/faktura`} className="back"><ArrowLeft size={16} /> Fakturaer</Link>
      <PageHead eyebrow="Faktura" title={tab === "kunder" ? <>Kunde<em>r</em></> : <>Vare<em>r</em></>} />
      <div className="seg" role="tablist" aria-label="Register">
        <button role="tab" aria-selected={tab === "kunder"} className={tab === "kunder" ? "on" : ""}
          onClick={() => setParams({})}><Users size={15} /> Kunder</button>
        <button role="tab" aria-selected={tab === "varer"} className={tab === "varer" ? "on" : ""}
          onClick={() => setParams({ vis: "varer" })}><Package size={15} /> Varer og tjenester</button>
      </div>
      {tab === "kunder" ? <Customers cid={cid} /> : <Products cid={cid} />}
    </div>
  );
}

function Customers({ cid }: { cid: string }) {
  const { api } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(() => api.customers(cid), [api, cid]);
  const [editing, setEditing] = useState<{ id: string | null; value: CustomerInput } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  async function save() {
    if (!editing) return;
    setBusy(true);
    setSaveError(null);
    try {
      const c = editing.id ? await api.updateCustomer(cid, editing.id, editing.value) : await api.createCustomer(cid, editing.value);
      toast(editing.id ? `${c.name} er oppdatert` : `${c.name} er lagt til`, "ok");
      setEditing(null);
      await reload();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ErrorBox error={error} />
      {editing ? (
        <section className="card stack">
          <h2 className="h3">{editing.id ? "Endre kunde" : "Ny kunde"}</h2>
          <CustomerForm value={editing.value} onChange={(value) => setEditing({ ...editing, value })} />
          <ErrorBox error={saveError} />
          <div className="row">
            <button className="primary" disabled={busy || !editing.value.name.trim()} onClick={() => void save()}>Lagre</button>
            <button className="ghost" onClick={() => setEditing(null)}>Avbryt</button>
          </div>
        </section>
      ) : (
        <div><button className="ghost" onClick={() => { setSaveError(null); setEditing({ id: null, value: emptyCustomer() }); }}>
          <Plus size={16} /> Ny kunde</button></div>
      )}
      {loading ? <Loading /> : !data?.length ? (
        !editing && <EmptyState icon={<Users size={34} />} title="Ingen kunder ennå">
          Skriv inn org.nr, så henter vi navn og adresse fra Enhetsregisteret.
        </EmptyState>
      ) : (
        <section className="card" style={{ padding: 0, overflow: "hidden" }}>
          <DataTable<Customer>
            caption="Kunder" rows={data} rowKey={(c) => c.id}
            onOpen={(c) => { setSaveError(null); setEditing({ id: c.id, value: customerInput(c) }); }}
            columns={[
              { key: "no", header: "Nr.", width: "90px", mobile: "hide", sortValue: (c) => c.customer_no,
                render: (c) => <span className="num">{c.customer_no}</span> },
              { key: "name", header: "Navn", mobile: "primary", sortValue: (c) => c.name,
                render: (c) => <span style={{ fontWeight: 550 }}>{c.name}</span> },
              { key: "orgnr", header: "Org.nr", width: "140px", mobile: "meta",
                render: (c) => <span className="num muted">{formatOrgnr(c.orgnr) || "Privat"}</span> },
              { key: "place", header: "Sted", width: "160px", mobile: "hide", render: (c) => <span className="muted">{c.city ?? ""}</span> },
              { key: "bal", header: "Utestående", width: "140px", align: "right", mobile: "right",
                sortValue: (c) => c.balance_ore ?? 0, render: (c) => <Amount ore={c.balance_ore ?? 0} /> },
            ]}
          />
        </section>
      )}
    </>
  );
}

interface ProductForm { name: string; unit: Unit; price: string; vatCode: string | null; active: boolean; stock: boolean; cost: string }

function Products({ cid }: { cid: string }) {
  const { api } = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useLoad(
    () => Promise.all([api.products(cid), api.company(cid), api.accounts(cid)]), [api, cid]);
  const [products, company, accounts] = data ?? [null, null, []];
  const vatRegistered = company?.vat_registered ?? true;
  const [editing, setEditing] = useState<{ id: string | null; f: ProductForm } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const price = editing ? parseKroner(editing.f.price) : null;
  const cost = editing && editing.f.cost.trim() ? parseKroner(editing.f.cost) : null;
  const costInvalid = !!editing && editing.f.cost.trim() !== "" && (cost === null || cost < 0);

  function start(p: Product | null) {
    setSaveError(null);
    setEditing(p ? { id: p.id, f: { name: p.name, unit: p.unit, price: oreToInput(p.unit_price_ore), vatCode: p.vat_code, active: p.active,
      stock: p.stock_item, cost: p.cost_price_ore === null ? "" : oreToInput(p.cost_price_ore) } }
      : { id: null, f: { name: "", unit: "stk", price: "", vatCode: vatRegistered ? "3" : null, active: true, stock: false, cost: "" } });
  }

  async function save() {
    if (!editing || price === null) return;
    const vatCode = vatRegistered ? editing.f.vatCode : null;
    const body: ProductInput = { name: editing.f.name.trim(), unit: editing.f.unit, unit_price_ore: price, vat_code: vatCode,
      account: defaultIncomeAccount(accounts ?? [], vatCode), active: editing.f.active,
      stock_item: editing.f.stock, cost_price_ore: cost };
    setBusy(true);
    setSaveError(null);
    try {
      const p = editing.id ? await api.updateProduct(cid, editing.id, body) : await api.createProduct(cid, body);
      toast(`${p.name} er lagret`, "ok");
      setEditing(null);
      await reload();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const set = (patch: Partial<ProductForm>) => editing && setEditing({ ...editing, f: { ...editing.f, ...patch } });

  return (
    <>
      <ErrorBox error={error} />
      {editing ? (
        <section className="card stack">
          <h2 className="h3">{editing.id ? "Endre vare" : "Ny vare eller tjeneste"}</h2>
          <div className="form-grid">
            <div className="span-2">
              <label htmlFor="p-name">Navn</label>
              <input id="p-name" value={editing.f.name} maxLength={200} onChange={(e) => set({ name: e.target.value })}
                placeholder="F.eks. Konsulenttime" />
            </div>
            <div>
              <label htmlFor="p-price">Pris eks. MVA</label>
              <input id="p-price" inputMode="decimal" className="num right" value={editing.f.price} placeholder="0,00"
                aria-invalid={editing.f.price !== "" && (price === null || price < 0)} onChange={(e) => set({ price: e.target.value })} />
            </div>
            <div>
              <label htmlFor="p-unit">Enhet</label>
              <select id="p-unit" value={editing.f.unit} onChange={(e) => set({ unit: e.target.value as Unit })}>
                {UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
            </div>
            {vatRegistered && (
              <div className="span-2">
                <label htmlFor="p-vat">MVA</label>
                <select id="p-vat" value={editing.f.vatCode ?? "3"} onChange={(e) => set({ vatCode: e.target.value })}>
                  {SALES_VAT.map((v) => <option key={v.code} value={v.code}>{v.label}</option>)}
                </select>
              </div>
            )}
            <label className="check span-2">
              <input type="checkbox" checked={editing.f.stock} onChange={(e) => set({ stock: e.target.checked })} />
              <span>Lagerført vare (Bokbuzz holder oversikt over antall på lager)</span>
            </label>
            {editing.f.stock && (
              <div>
                <label htmlFor="p-cost">Innkjøpspris eks. MVA</label>
                <input id="p-cost" inputMode="decimal" className="num right" value={editing.f.cost} placeholder="0,00"
                  aria-invalid={costInvalid} onChange={(e) => set({ cost: e.target.value })} />
              </div>
            )}
            {editing.id && (
              <label className="check span-2">
                <input type="checkbox" checked={editing.f.active} onChange={(e) => set({ active: e.target.checked })} />
                <span>Aktiv (vises når du lager faktura)</span>
              </label>
            )}
          </div>
          <ErrorBox error={saveError} />
          <div className="row">
            <button className="primary" disabled={busy || !editing.f.name.trim() || price === null || price < 0 || costInvalid}
              onClick={() => void save()}>Lagre</button>
            <button className="ghost" onClick={() => setEditing(null)}>Avbryt</button>
          </div>
        </section>
      ) : (
        <div><button className="ghost" onClick={() => start(null)}><Plus size={16} /> Ny vare</button></div>
      )}
      {loading ? <Loading /> : !products?.length ? (
        !editing && <EmptyState icon={<Package size={34} />} title="Ingen varer ennå">
          Legg inn det du selger ofte, så fylles pris og MVA ut automatisk på fakturaen.
        </EmptyState>
      ) : (
        <section className="card" style={{ padding: 0, overflow: "hidden" }}>
          <DataTable<Product>
            caption="Varer" rows={products} rowKey={(p) => p.id} onOpen={start}
            columns={[
              { key: "name", header: "Navn", mobile: "primary", sortValue: (p) => p.name,
                render: (p) => <span style={{ fontWeight: 550 }}>{p.name}{p.stock_item && <> <StatusBadge outline>Lager</StatusBadge></>}
                  {!p.active && <> <StatusBadge outline>Inaktiv</StatusBadge></>}</span> },
              { key: "unit", header: "Enhet", width: "90px", mobile: "meta", render: (p) => <span className="muted">per {p.unit}</span> },
              { key: "vat", header: "MVA", width: "110px", mobile: "meta", render: (p) => <span className="muted">{vatShort(p.vat_code)}</span> },
              { key: "price", header: "Pris", width: "140px", align: "right", mobile: "right",
                sortValue: (p) => p.unit_price_ore, render: (p) => <Amount ore={p.unit_price_ore} /> },
            ]}
          />
        </section>
      )}
    </>
  );
}
