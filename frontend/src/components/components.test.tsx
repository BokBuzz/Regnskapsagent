import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { DataTable } from "./DataTable";
import { DateField } from "./DateField";
import { MonthChart } from "./MonthChart";
import { Amount, StatusBadge } from "./ui";

const rows = [
  { id: "a", name: "Bank", ore: 500 },
  { id: "b", name: "Annonser", ore: -1200 },
  { id: "c", name: "Kontor", ore: 300 },
];

function table(onOpen = vi.fn()) {
  render(
    <DataTable rows={rows} rowKey={(r) => r.id} onOpen={onOpen}
      columns={[
        { key: "name", header: "Navn", sortValue: (r) => r.name, render: (r) => r.name },
        { key: "ore", header: "Beløp", align: "right", sortValue: (r) => r.ore, render: (r) => <Amount ore={r.ore} /> },
      ]} />,
  );
  return onOpen;
}

const names = () => screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);

test("DataTable sorterer stigende, synkende og tilbake", () => {
  table();
  fireEvent.click(screen.getByRole("button", { name: /Beløp/ }));
  expect(names()).toEqual(["Annonser", "Kontor", "Bank"]);
  fireEvent.click(screen.getByRole("button", { name: /Beløp/ }));
  expect(names()).toEqual(["Bank", "Kontor", "Annonser"]);
  expect(screen.getByRole("columnheader", { name: /Beløp/ })).toHaveAttribute("aria-sort", "descending");
  fireEvent.click(screen.getByRole("button", { name: /Beløp/ }));
  expect(names()).toEqual(["Bank", "Annonser", "Kontor"]);
});

test("DataTable: piltast flytter og Enter åpner raden", () => {
  const onOpen = table();
  const [first, second] = screen.getAllByRole("row").slice(1);
  first.focus();
  fireEvent.keyDown(first, { key: "ArrowDown" });
  expect(second).toHaveFocus();
  fireEvent.keyDown(second, { key: "Enter" });
  expect(onOpen).toHaveBeenCalledWith(rows[1]);
});

test("Amount viser minus, valuta og størrelse", () => {
  render(<Amount ore={-123456} size="lg" kr />);
  const el = screen.getByText(/1 234,56/);
  expect(el).toHaveClass("amt", "lg", "neg");
  expect(el).toHaveTextContent("−1 234,56kr");
});

test("StatusBadge bærer tonen som klasse", () => {
  render(<StatusBadge tone="danger">Mangler bilag</StatusBadge>);
  expect(screen.getByText("Mangler bilag")).toHaveClass("status", "danger");
});

function DateHarness({ start = "2026-11-23" }: { start?: string }) {
  const [v, setV] = useState(start);
  return <><DateField id="d" label="Dato" value={v} onChange={setV} /><output data-testid="iso">{v}</output></>;
}

test("DateField viser norsk format og gir ISO tilbake", () => {
  render(<DateHarness />);
  const input = screen.getByLabelText("Dato");
  expect(input).toHaveValue("23.11.2026");
  fireEvent.change(input, { target: { value: "1.2.2027" } });
  expect(screen.getByTestId("iso")).toHaveTextContent("2027-02-01");
  fireEvent.change(input, { target: { value: "311226" } });
  fireEvent.blur(input);
  expect(screen.getByTestId("iso")).toHaveTextContent("2026-12-31");
  expect(input).toHaveValue("31.12.2026");
});

test("DateField avviser ugyldig dato uten å endre verdien", () => {
  render(<DateHarness />);
  const input = screen.getByLabelText("Dato");
  fireEvent.change(input, { target: { value: "31.02.2026" } });
  fireEvent.blur(input);
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByText(/dd\.mm\.åååå/)).toBeInTheDocument();
  expect(screen.getByTestId("iso")).toHaveTextContent("2026-11-23");
});

test("MonthChart har en søyle per måned med resultat og tilgjengelig navn", () => {
  render(<MonthChart year={2026} months={[
    { month: 1, income_ore: 100000, costs_ore: 40000, result_ore: 60000 },
    { month: 2, income_ore: 0, costs_ore: 0, result_ore: 0 },
    { month: 3, income_ore: 0, costs_ore: 25000, result_ore: -25000 },
  ]} />);
  expect(screen.getByRole("img", { name: "Resultat per måned 2026" })).toBeInTheDocument();
  expect(screen.getByLabelText("januar: resultat 600,00 kr")).toBeInTheDocument();
  expect(screen.getByLabelText("mars: resultat −250,00 kr")).toBeInTheDocument();
  expect(screen.queryByLabelText(/februar/)).toBeNull();
});
