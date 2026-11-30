import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, BookCheck, Boxes, ChevronsUpDown, CalendarCheck, Camera, FolderKanban, FileText, Inbox, Landmark, LayoutDashboard, LogOut, PieChart, Receipt, Users, Wallet } from "lucide-react";
import { LogoMark } from "../components/ui";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";

const ORG_FORM_LABEL: Record<string, string> = { ENK: "Enkeltpersonforetak", AS: "Aksjeselskap" };

export default function CompanyLayout() {
  const { cid = "" } = useParams();
  const { pathname } = useLocation();
  const { api, signOut } = useAuth();
  const { data: company } = useLoad(() => api.company(cid), [api, cid]);
  const firmId = company?.via_firm ?? null;
  const uploader = company?.role === "uploader";
  const { data: pending } = useLoad(
    () => (company && !uploader ? api.proposals(cid, "pending") : Promise.resolve([])),
    [api, cid, company, uploader, pathname.includes("/innboks")]);
  const count = pending?.length ?? 0;
  // «Regnskap» i bunnmenyen samler saldobalanse, bank, bokførte bilag, MVA og lønn.
  const inBooks = /\/(rapport|bilag|mva|lonn|bank|inngaende-balanse|saft|regler|team|prosjekter|lager|arsoppgjor)(\/|$)/.test(pathname);

  // Opplasteren ser bare opplastingen, ikke regnskapet.
  if (uploader && !pathname.endsWith("/opplasting")) return <Navigate to={`/c/${cid}/opplasting`} replace />;
  if (uploader) {
    return (
      <div className="shell uploader">
        <div>
          <header className="topbar">
            <div className="inner">
              <Link to="/" className="home-logo" aria-label="Bokbuzz, alle selskaper" style={{ display: "flex" }}><LogoMark size={28} /></Link>
              <span className="company-chip"><span className="name">{company?.name}</span></span>
              <button className="ghost icon" aria-label="Logg ut" title="Logg ut" onClick={() => void signOut()}>
                <LogOut size={20} />
              </button>
            </div>
          </header>
          <main className="page"><Outlet /></main>
        </div>
      </div>
    );
  }

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Sidemeny">
        <Link to="/" className="brand" title="Alle selskaper"><LogoMark size={28} /><span className="serif">Bokbuzz</span></Link>
        {firmId && <Link to={`/kontor/${firmId}`} className="nav back-to-firm"><ArrowLeft size={18} /> Alle kunder</Link>}
        <Link to="opplasting" className="button primary capture-link"><Camera size={18} /> Nytt bilag</Link>
        <NavLink to="oversikt" className="nav"><LayoutDashboard size={18} /> Oversikt</NavLink>
        <NavLink to="innboks" className="nav"><Inbox size={18} /> Til kontroll{count ? <span className="count">{count}</span> : null}</NavLink>
        <NavLink to="faktura" className="nav"><FileText size={18} /> Faktura</NavLink>
        <NavLink to="bank" className="nav"><Landmark size={18} /> Bank</NavLink>
        <NavLink to="prosjekter" className="nav"><FolderKanban size={18} /> Prosjekter</NavLink>
        <NavLink to="lager" className="nav"><Boxes size={18} /> Lager</NavLink>
        <div className="group">Regnskap</div>
        <NavLink to="bilag" className="nav"><BookCheck size={18} /> Bokførte bilag</NavLink>
        <NavLink to="rapport" className="nav"><PieChart size={18} /> Saldobalanse</NavLink>
        <NavLink to="mva" className="nav"><Receipt size={18} /> MVA-melding</NavLink>
        <NavLink to="lonn" className="nav"><Wallet size={18} /> Lønn</NavLink>
        <NavLink to="arsoppgjor" className="nav"><CalendarCheck size={18} /> Årsoppgjør</NavLink>
        {(company?.role === "owner" || company?.role === "accountant") && (
          <NavLink to="team" className="nav"><Users size={18} /> Team</NavLink>
        )}
        <div className="foot">Bokbuzz foreslår. Du bestemmer.</div>
      </aside>

      <div>
        <header className="topbar">
          <div className="inner">
            <Link to="/" className="home-logo" aria-label="Bokbuzz, alle selskaper" style={{ display: "flex" }}><LogoMark size={28} /></Link>
            {firmId ? <ClientSwitch cid={cid} firmId={firmId} /> : (
              <Link to="/" className="company-chip" title="Bytt selskap">
                <span style={{ minWidth: 0 }}>
                  <span className="name" style={{ display: "block" }}>{company?.name ?? " "}</span>
                  <span className="form">{company ? ORG_FORM_LABEL[company.org_form] ?? company.org_form : " "}
                    {company?.modules?.includes("taxi") ? " · Drosje" : ""}</span>
                </span>
              </Link>
            )}
            <button className="ghost icon" aria-label="Logg ut" title="Logg ut" onClick={() => void signOut()}>
              <LogOut size={20} />
            </button>
          </div>
        </header>
        <main className="page">
          <Outlet />
        </main>
      </div>

      <nav className="tabs" aria-label="Hovedmeny">
        <NavLink to="oversikt"><LayoutDashboard size={22} />Oversikt</NavLink>
        <NavLink to="innboks">
          <Inbox size={22} />Til kontroll
          {count ? <span className="count">{count}</span> : null}
        </NavLink>
        <NavLink to="opplasting" className="capture"><Camera size={22} />Nytt bilag</NavLink>
        <NavLink to="faktura"><FileText size={22} />Faktura</NavLink>
        <NavLink to="rapport" className={({ isActive }) => (isActive || inBooks ? "active" : "")}><PieChart size={22} />Regnskap</NavLink>
      </nav>
    </div>
  );
}

/** Regnskapsføreren bytter kunde rett fra toppen og blir på samme side (for eksempel Til kontroll). */
function ClientSwitch({ cid, firmId }: { cid: string; firmId: string }) {
  const { api } = useAuth();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { data } = useLoad(() => api.companies(), [api]);
  const clients = (data ?? []).filter((c) => c.via_firm === firmId);
  const current = clients.find((c) => c.id === cid);
  const section = pathname.split("/")[3] ?? "oversikt";
  return (
    <div className="company-chip client-switch" title="Bytt kunde">
      <span style={{ minWidth: 0, flex: 1 }}>
        <span className="name" style={{ display: "block" }}>{current?.name ?? " "}</span>
        <span className="form">Kunde · {clients.length} i kontoret</span>
      </span>
      <ChevronsUpDown size={18} className="muted" aria-hidden />
      <select aria-label="Bytt kunde" value={cid}
        onChange={(e) => {
          if (e.target.value === "__all") navigate(`/kontor/${firmId}`);
          else navigate(`/c/${e.target.value}/${section}`);
        }}>
        {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        <option value="__all">Alle kunder …</option>
      </select>
    </div>
  );
}
