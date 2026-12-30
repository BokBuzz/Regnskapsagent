import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { isNativeApp } from "./lib/native";
import BankPage from "./pages/BankPage";
import CompaniesPage from "./pages/CompaniesPage";
import CompanyLayout from "./pages/CompanyLayout";
import InboxPage from "./pages/InboxPage";
import InvoiceEditPage from "./pages/InvoiceEditPage";
import InvoicePage from "./pages/InvoicePage";
import InvoiceRegistersPage from "./pages/InvoiceRegistersPage";
import InvoiceSettingsPage from "./pages/InvoiceSettingsPage";
import InvoicesPage from "./pages/InvoicesPage";
import LoginPage from "./pages/LoginPage";
import MfaPage from "./pages/MfaPage";
import OpeningBalancePage from "./pages/OpeningBalancePage";
import OverviewPage from "./pages/OverviewPage";
import PayrollPage from "./pages/PayrollPage";
import PayrollRunPage from "./pages/PayrollRunPage";
import PayslipPage from "./pages/PayslipPage";
import ProposalPage from "./pages/ProposalPage";
import ReportPage from "./pages/ReportPage";
import SaftPage from "./pages/SaftPage";
import VendorRulesPage from "./pages/VendorRulesPage";
import TeamPage from "./pages/TeamPage";
import ProjectsPage from "./pages/ProjectsPage";
import ProjectPage from "./pages/ProjectPage";
import InventoryPage from "./pages/InventoryPage";
import YearEndPage from "./pages/YearEndPage";
import AcceptInvitePage from "./pages/AcceptInvitePage";
import AccountPage from "./pages/AccountPage";
import AcceptFirmInvitePage from "./pages/AcceptFirmInvitePage";
import FirmPage from "./pages/FirmPage";
import LegalPage from "./pages/LegalPage";
import UploadPage from "./pages/UploadPage";
import VatPage from "./pages/VatPage";
import VoucherPage from "./pages/VoucherPage";
import VouchersPage from "./pages/VouchersPage";

export default function App() {
  const { state } = useAuth();
  const { pathname } = useLocation();
  // Vilkårene kan leses uten å være logget inn.
  if (pathname === "/vilkar") return <LegalPage kind="terms" />;
  if (pathname === "/databehandleravtale") return <LegalPage kind="dpa" />;
  if (pathname === "/personvern") return <LegalPage kind="privacy" />;
  if (pathname === "/support") return <LegalPage kind="support" />;
  if (state.status === "loading") return <div className="center muted">Laster …</div>;
  if (state.status === "signed_out") return <LoginPage />;
  if (state.status === "needs_mfa_enroll" || state.status === "needs_mfa_verify") return <MfaPage />;
  return (
    <Routes key={state.userId}>
      <Route path="/" element={<CompaniesPage />} />
      <Route path="/konto" element={<AccountPage />} />
      <Route path="/invitasjon/:token" element={<AcceptInvitePage />} />
      <Route path="/kontor-invitasjon/:token" element={<AcceptFirmInvitePage />} />
      <Route path="/kontor/:fid" element={<FirmPage />} />
      <Route path="/c/:cid" element={<CompanyLayout />}>
        <Route index element={<Navigate to={isNativeApp() ? "opplasting" : "oversikt"} replace />} />
        <Route path="oversikt" element={<OverviewPage />} />
        <Route path="opplasting" element={<UploadPage />} />
        <Route path="innboks" element={<InboxPage />} />
        <Route path="innboks/:pid" element={<ProposalPage />} />
        <Route path="bilag" element={<VouchersPage />} />
        <Route path="bilag/:vid" element={<VoucherPage />} />
        <Route path="faktura" element={<InvoicesPage />} />
        <Route path="faktura/ny" element={<InvoiceEditPage />} />
        <Route path="faktura/kunder" element={<InvoiceRegistersPage />} />
        <Route path="faktura/innstillinger" element={<InvoiceSettingsPage />} />
        <Route path="faktura/:iid" element={<InvoicePage />} />
        <Route path="faktura/:iid/rediger" element={<InvoiceEditPage />} />
        <Route path="bank" element={<BankPage />} />
        <Route path="rapport" element={<ReportPage />} />
        <Route path="mva" element={<VatPage />} />
        <Route path="inngaende-balanse" element={<OpeningBalancePage />} />
        <Route path="saft" element={<SaftPage />} />
        <Route path="regler" element={<VendorRulesPage />} />
        <Route path="team" element={<TeamPage />} />
        <Route path="prosjekter" element={<ProjectsPage />} />
        <Route path="prosjekter/:pid" element={<ProjectPage />} />
        <Route path="lager" element={<InventoryPage />} />
        <Route path="arsoppgjor" element={<YearEndPage />} />
        <Route path="lonn" element={<PayrollPage />} />
        <Route path="lonn/:rid" element={<PayrollRunPage />} />
        <Route path="lonn/:rid/slipp/:eid" element={<PayslipPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
