import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { formatDate } from "../lib/money";
import PayrollRunPage from "./PayrollRunPage";
import VatPage from "./VatPage";

const api = vi.hoisted(() => ({
  company: vi.fn(), vatReturn: vi.fn(), vatSettlement: vi.fn(), postVatSettlement: vi.fn(), payrollRun: vi.fn(),
}));
vi.mock("../lib/auth", () => ({ useAuth: () => ({ api }) }));
const year = new Date().getFullYear();

beforeEach(() => {
  vi.resetAllMocks();
  api.company.mockResolvedValue({ vat_registered: true, vat_term: "bimonthly", role: "owner" });
  api.vatReturn.mockResolvedValue({
    label: "Utvalg", checks: [], due: "2026-04-10", from: "2026-01-01", to: "2026-02-28",
    total_ore: 25000, result: "to_pay", lines: [], submission_available: false,
  });
  api.vatSettlement.mockImplementation(async (_cid, _year, term) => ({
    date: "2026-02-28", lines: [], label: `termin ${term}`, status: "ready", to_pay_ore: 25000, content_hash: "a",
  }));
});

function vat(search = `?year=${year}&term=1`) {
  render(<MemoryRouter initialEntries={[`/c/a/mva${search}`]}>
    <Routes><Route path="/c/:cid/mva" element={<VatPage />} /></Routes>
  </MemoryRouter>);
}

it("ber om riktig år ved årstermin, uten først å hente ordinær termin", async () => {
  api.company.mockResolvedValue({ vat_registered: true, vat_term: "annual", role: "owner" });
  vat("");
  await screen.findByText("Spesifikasjon");
  expect(api.vatReturn).toHaveBeenCalledTimes(1);
  expect(api.vatReturn).toHaveBeenCalledWith("a", year - 1, 1);
  expect(screen.queryByRole("tablist")).toBeNull();
});

it("viser MVA-status før utkast og gjør ingen oppgjørskall for uregistrerte", async () => {
  api.company.mockResolvedValue({ vat_registered: false, role: "owner" });
  vat();
  await screen.findByText(/Foretaket står som ikke MVA-registrert/);
  expect(api.vatReturn).not.toHaveBeenCalled();
  expect(api.vatSettlement).not.toHaveBeenCalled();
});

it("leser kan se beløp uten å få tilbud om å bokføre", async () => {
  api.company.mockResolvedValue({ vat_registered: true, role: "reader" });
  vat();
  await screen.findByText(/En eier eller regnskapsfører/);
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Bokfør MVA-oppgjør" })).toBeNull();
});

it("bytte av termin krever egen bekreftelse", async () => {
  vat();
  fireEvent.click(await screen.findByRole("checkbox", { name: /termin 1/ }));
  expect(screen.getByRole("button", { name: "Bokfør MVA-oppgjør" })).toBeEnabled();
  fireEvent.click(screen.getAllByRole("tab")[1]);
  expect(await screen.findByRole("checkbox", { name: /termin 2/ })).not.toBeChecked();
  expect(screen.getByRole("button", { name: "Bokfør MVA-oppgjør" })).toBeDisabled();
  expect(api.postVatSettlement).not.toHaveBeenCalled();
});

it.each([false, true])("viser separat frist og respekterer filtilgang %s", async (available) => {
  api.payrollRun.mockResolvedValue({
    run: { id: "r", year: 2026, month: 3, pay_date: "2026-03-31", status: "approved", aga_rate_bp: 1410 },
    warnings: [], lines: [], totals: { gross_ore: 20000, net_ore: 15000, tax_ore: 5000, aga_ore: 2820,
      holiday_pay_ore: 0, aga_holiday_ore: 0 },
    a_melding_due: "2026-04-07", withholding_due: "2026-04-01", payment_file_available: available,
  });
  render(<MemoryRouter initialEntries={["/c/a/lonn/r"]}>
    <Routes><Route path="/c/:cid/lonn/:rid" element={<PayrollRunPage />} /></Routes>
  </MemoryRouter>);
  await waitFor(() => expect(screen.getByText(/må betales separat/)).toHaveTextContent(formatDate("2026-04-01")));
  expect(!!screen.queryByRole("button", { name: /Last ned betalingsfil/ })).toBe(available);
  expect(!!screen.queryByText(/Betalingsfilen er sperret/)).toBe(!available);
});
