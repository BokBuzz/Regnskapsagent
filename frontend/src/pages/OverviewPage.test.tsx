import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { Overview } from "../lib/api";
import { OverviewBody } from "./OverviewPage";

const empty: Overview = {
  as_of: "2026-03-20",
  org_form: "ENK",
  safe_to_spend: {
    cash_ore: 0, reserved_ore: 0, available_ore: 0, reserves: [], vat_receivable_ore: 0,
    withholding_bank_ore: 0, tax_rate_bp: 3500,
  },
  year: { year: 2026, income_ore: 0, costs_ore: 0, result_ore: 0, months: [] },
  tasks: { to_review: 0, needs_manual: 0, bank_matches: 0, missing_documents: 0, overdue_invoices: 0 },
  receivables: { outstanding_ore: 0, overdue_count: 0 },
  deadlines: [],
};

function show(changes: Partial<Overview>, writer = true) {
  render(
    <MemoryRouter>
      <OverviewBody d={{ ...empty, ...changes }} cid="demo" writer={writer} />
    </MemoryRouter>,
  );
}

test("negativ rest vises før man åpner beregningen og MVA til gode holdes utenfor", () => {
  show({ safe_to_spend: {
    ...empty.safe_to_spend, cash_ore: 10000, reserved_ore: 15000, available_ore: -5000,
    reserves: [{ key: "tax", label: "Skatt (anslag)", amount_ore: 15000 }],
    vat_receivable_ore: 2500,
  } });
  expect(screen.getByText(/Anslaget er negativt/)).toBeVisible();
  expect(screen.getByText("Skatt (anslag)")).not.toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Vis beregning" }));
  expect(screen.getByText("Skatt (anslag)")).toBeVisible();
  expect(screen.getByText(/MVA til gode/)).toHaveTextContent(/25,00.*ikke regnet med/);
  expect(screen.getByRole("button", { name: "Skjul beregning" })).toHaveAttribute("aria-expanded", "true");
});

test("lesetilgang gir ingen snarveier for å skrive i et tomt regnskap", () => {
  show({}, false);
  expect(screen.queryByRole("link", { name: /Last opp/ })).toBeNull();
  expect(screen.queryByRole("navigation", { name: "Snarveier" })).toBeNull();
  expect(screen.getByText("Ingen åpne oppgaver")).toBeVisible();
  expect(screen.getByText(/Ingen MVA-frist/)).toBeVisible();
  expect(screen.queryByRole("img")).toBeNull();
});

test("åpne oppgaver kommer først, og fristen fører til rett termin", () => {
  show({
    tasks: { ...empty.tasks, to_review: 3, overdue_invoices: 1 },
    deadlines: [{ kind: "vat_return", title: "MVA-melding", detail: "januar–februar",
      due: "2026-04-10", days_left: 21, year: 2026, term: 1 }],
  });
  expect(screen.getByText("Bilag til kontroll").closest("a")).toHaveAttribute("href", "/c/demo/innboks");
  expect(screen.getByText("Om 21 dager").closest("a")).toHaveAttribute("href", "/c/demo/mva?year=2026&term=1");
  expect(screen.queryByText("Mangler bilag")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Vis alle kategorier" }));
  expect(screen.getAllByRole("listitem")).toHaveLength(5);
  expect(screen.getByText("Mangler bilag").closest("a")).toHaveAttribute("href", "/c/demo/bank");
});

test("måneder med nullresultat og underskudd beholder alle beløp i tabellen", () => {
  show({ year: { year: 2026, income_ore: 10000, costs_ore: 10900, result_ore: -900, months: [
    { month: 1, income_ore: 10000, costs_ore: 10000, result_ore: 0 },
    { month: 2, income_ore: 0, costs_ore: 900, result_ore: -900 },
  ] } });
  fireEvent.click(screen.getByRole("button", { name: "Vis tabell" }));
  const table = within(screen.getByRole("table"));
  const cells = (i: number) => within(table.getAllByRole("row")[i]).getAllByRole("cell").map(x => x.textContent);
  expect(cells(1)).toEqual(["100,00", "100,00", "0,00"]);
  expect(cells(2)).toEqual(["0,00", "9,00", "−9,00"]);
  fireEvent.click(screen.getByRole("button", { name: "Vis diagram" }));
  expect(screen.getByRole("button", { name: "februar: resultat −9,00 kr" })).toBeVisible();
});

test("bedrifter med ansatte beholder lønnsfristene og MVA-lenken samtidig", () => {
  show({ deadlines: [
    { kind: "a_melding", title: "A-melding", detail: "for 03.2026", due: "2026-04-05", days_left: 16 },
    { kind: "vat_return", title: "MVA-melding", detail: "januar–februar", due: "2026-04-10",
      days_left: 21, year: 2026, term: 1 },
    { kind: "withholding", title: "Arbeidsgiveravgift", detail: "termin 2", due: "2026-05-15",
      days_left: 56, year: 2026, term: 2 },
  ] });
  expect(screen.getByText("A-melding").closest("a")).toHaveAttribute("href", "/c/demo/lonn");
  expect(screen.getByText("Arbeidsgiveravgift").closest("a")).toHaveAttribute("href", "/c/demo/lonn");
  expect(screen.getByText("MVA-melding").closest("a")).toHaveAttribute("href", "/c/demo/mva?year=2026&term=1");
});
