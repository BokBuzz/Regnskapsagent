import { expect, test } from "vitest";
import { rowAmount } from "./OpeningBalancePage";

test("rowAmount: debet positivt, kredit negativt, ugyldig gir null", () => {
  expect(rowAmount({ debit: "1 500,50", credit: "" })).toBe(150050);
  expect(rowAmount({ debit: "", credit: "200" })).toBe(-20000);
  expect(rowAmount({ debit: "", credit: "" })).toBe(0);
  expect(rowAmount({ debit: "abc", credit: "" })).toBeNull();
  expect(rowAmount({ debit: "-5", credit: "" })).toBeNull();
});
