import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, BookCheck, Boxes, Building2, CalendarCheck, Camera, ChevronsUpDown, CircleHelp, FilePlus2,
  FileText, FolderKanban, Inbox, Landmark, LayoutDashboard, PieChart, Receipt, Users, Wallet,
} from "lucide-react";
import { PageFinder, type MenuItem } from "../components/PageFinder";
import { ErrorBox, Loading, LogoMark } from "../components/ui";
import { AccountLink } from "../components/AccountLink";
import { useAuth } from "../lib/auth";
import { useLoad } from "../lib/useLoad";

const ORG_FORM_LABEL: Record<string, string> = { ENK: "Enkeltpersonforetak", AS: "Aksjeselskap" };

const DAILY: MenuItem[] = [
  { path: "oversikt", label: "Oversikt", icon: LayoutDashboard, terms: "status økonomi resultat" },
  { path: "innboks", label: "Til kontroll", icon: Inbox, terms: "innboks kvitteringer bilag" },
  { path: "faktura", label: "Faktura", icon: FileText, terms: "kunder salg kreditnota" },
  { path: "bank", label: "Bank", icon: Landmark, terms: "avstemming importer kontoutskrift" },
  { path: "prosjekter", label: "Prosjekter", icon: FolderKanban },
  { path: "lager", label: "Lager", icon: Boxes },
];
const BOOKS: MenuItem[] = [
  { path: "bilag", label: "Bokførte bilag", icon: BookCheck, terms: "kvitteringer" },
  { path: "rapport", label: "Saldobalanse", icon: PieChart, terms: "regnskap rapport konto" },
  { path: "mva", label: "MVA-melding", icon: Receipt, terms: "merverdiavgift termin" },
  { path: "lonn", label: "Lønnsarkiv", icon: Wallet, terms: "lønnsslipp" },
  { path: "arsoppgjor", label: "Årsoppgjør", icon: CalendarCheck, terms: "årsavslutning" },
  { path: "team", label: "Team", icon: Users, terms: "tilgang brukere" },
];

export default function CompanyLayout() {
  const { cid } = useParams();
  return <CompanyView key={cid} />;
}

function CompanyView() {
  const { cid = "" } = useParams();
  const { pathname } = useLocation();
  const { api } = useAuth();
  const { data: company, error, loading, reload } = useLoad(() => api.company(cid), [api, cid]);
  const firmId = company?.via_firm ?? null;
  const uploader = company?.role === "uploader";
  const { data: pending } = useLoad(
    () => (company && !uploader ? api.proposals(cid, "pending") : Promise.resolve([])),
    [api, cid, company, uploader, pathname.includes("/innboks")]);
  const count = pending?.length ?? 0;
  // «Regnskap» i bunnmenyen samler saldobalanse, bank, bokførte bilag, MVA og lønn.
  const inBooks = /\/(rapport|bilag|mva|lonn|bank|inngaende-balanse|saft|regler|team|prosjekter|lager|arsoppgjor)(\/|$)/.test(pathname);

  // Vent med å vise meny og side til vi vet hvilken rolle brukeren har.
  if (loading) return <main className="narrow"><Loading /></main>;
  const onUpload = /\/opplasting\/?$/.test(pathname);
  // Ved nettutfall må kunden fortsatt kunne åpne bilagskøen og hente lokale kopier.
  if (!company && !onUpload) return (
    <main className="narrow stack">
      <ErrorBox error={error ?? "Fant ikke selskapet."} />
      <div className="row"><button onClick={() => void reload()}>Prøv igjen</button><Link to="/">Tilbake</Link></div>
    </main>
  );

  // Opplasteren ser bare opplastingen, ikke regnskapet.
  if (uploader && !onUpload) return <Navigate to={`/c/${cid}/opplasting`} replace />;
  if (uploader || !company) {
    return (
      <div className="shell uploader">
        <div>
          <header className="topbar">
            <div className="inner">
              <Link to="/" className="home-logo" aria-label="Bokbuzz, alle selskaper" style={{ display: "flex" }}><LogoMark size={28} /></Link>
              <span className="company-chip"><span className="name">{company?.name ?? "Bokbuzz"}</span></span>
              <AccountLink />
            </div>
          </header>
          <main className="page"><Outlet /></main>
        </div>
      </div>
    );
  }

  const writer = ["owner", "accountant"].includes(company.role ?? "");
  const books = BOOKS.filter(item => {
    if (item.path === "lonn") return writer && !firmId;
    if (item.path === "team") return writer;
    return true;
  });
  const shortcuts: MenuItem[] = writer ? [
    { path: "opplasting", label: "Nytt bilag", icon: Camera, terms: "last opp bilde kvittering" },
    { path: "faktura/ny", label: "Ny faktura", icon: FilePlus2 },
  ] : [];
  const navItem = ({ path, label, icon: Icon }: MenuItem) => (
    <NavLink key={path} to={path} className="nav">
      <Icon size={18} aria-hidden />{label}
      {path === "innboks" && count > 0 && <span className="count">{count}</span>}
    </NavLink>
  );

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Sidemeny">
        <Link to="/" className="brand" title="Alle selskaper"><LogoMark size={34} /><span className="serif">Bokbuzz</span></Link>
        {firmId && <Link to={`/kontor/${firmId}`} className="nav back-to-firm"><ArrowLeft size={18} /> Alle kunder</Link>}
        {writer && <NavLink to="opplasting" className="button capture-link"><Camera size={19} /> Nytt bilag</NavLink>}
        {DAILY.map(navItem)}
        <div className="group">Regnskap</div>
        {books.map(navItem)}
        <div className="foot">
          <Link to="/support" className="nav"><CircleHelp size={18} /> Hjelp og kontakt</Link>
        </div>
      </aside>

      <div>
        <header className="topbar">
          <div className="inner">
            <Link to="/" className="home-logo" aria-label="Bokbuzz, alle selskaper" style={{ display: "flex" }}><LogoMark size={28} /></Link>
            {firmId ? <ClientSwitch cid={cid} firmId={firmId} /> : (
              <Link to="/" className="company-chip" title="Bytt selskap">
                <span className="office-symbol"><Building2 size={19} aria-hidden /></span>
                <span style={{ minWidth: 0 }}>
                  <span className="name" style={{ display: "block" }}>{company.name}</span>
                  <span className="form">{ORG_FORM_LABEL[company.org_form] ?? company.org_form}
                    {company.modules?.includes("taxi") ? " · Drosje" : ""}</span>
                </span>
                <ChevronsUpDown size={15} className="muted switch-hint" aria-hidden />
              </Link>
            )}
            <PageFinder items={[...DAILY, ...shortcuts, ...books]} />
            <AccountLink />
          </div>
        </header>
        <main className="page">
          <Outlet context={{ writer }} />
        </main>
      </div>

      <nav className={writer ? "tabs" : "tabs reader-tabs"} aria-label="Hovedmeny">
        <NavLink to="oversikt"><LayoutDashboard size={22} />Oversikt</NavLink>
        <NavLink to="innboks">
          <Inbox size={22} />Til kontroll
          {count ? <span className="count">{count}</span> : null}
        </NavLink>
        {writer && <NavLink to="opplasting" className="capture"><Camera size={22} />Nytt bilag</NavLink>}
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
