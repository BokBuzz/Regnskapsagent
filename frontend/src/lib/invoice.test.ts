import { expect, test } from "vitest";
import { customerFromEntity, defaultIncomeAccount, formatBankAccount, formatKid, INVOICE_STATUS } from "./invoice";

test("customerFromEntity deler Brreg-adressen", () => {
  const c = customerFromEntity({ orgnr: "923609016", name: "Equinor ASA", org_form: "ASA", vat_registered: true,
    deleted: false, address: "Forusbeen 50, 4035, STAVANGER" } as never);
  expect(c).toMatchObject({ name: "Equinor ASA", orgnr: "923609016", address_line: "Forusbeen 50", postcode: "4035", city: "STAVANGER" });
  const none = customerFromEntity({ orgnr: "1", name: "X", address: null } as never);
  expect(none).toMatchObject({ address_line: null, postcode: null, city: null });
});

test("formatering av kontonummer og KID", () => {
  expect(formatBankAccount("12345678903")).toBe("1234.56.78903");
  expect(formatKid("00000018")).toBe("0000 0018");
});

test("salgskonto følger MVA-koden", () => {
  const accounts = [
    { number: "3000", name: "", account_type: "income", default_vat_code: "3" },
    { number: "3020", name: "", account_type: "income", default_vat_code: "31" },
    { number: "3600", name: "", account_type: "income", default_vat_code: "5" },
  ];
  expect(defaultIncomeAccount(accounts, "31")).toBe("3020");
  expect(defaultIncomeAccount(accounts, "5")).toBe("3000");
  expect(defaultIncomeAccount(accounts, null)).toBe("3000");
});

test("alle fakturastatuser har norsk tekst", () => {
  expect(Object.values(INVOICE_STATUS).map((s) => s.label)).toEqual(
    ["Utkast", "Ubetalt", "Forfalt", "Delbetalt", "Betalt", "Kreditert", "Kreditnota"]);
});
