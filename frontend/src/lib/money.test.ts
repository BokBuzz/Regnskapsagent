import { formatDate, formatDateLong, formatOre, parseKroner, parseNorwegianDate, vatAmount } from "./money";

test("formatOre", () => {
  expect(formatOre(123456)).toBe("1 234,56");
  expect(formatOre(-5)).toBe("−0,05");
  expect(formatOre(0)).toBe("0,00");
});

test("parseKroner", () => {
  expect(parseKroner("1 234,50")).toBe(123450);
  expect(parseKroner("625")).toBe(62500);
  expect(parseKroner("-12,5")).toBe(-1250);
  expect(parseKroner("12,345")).toBeNull();
  expect(parseKroner("abc")).toBeNull();
});

test("vatAmount matcher backend", () => {
  expect(vatAmount(10000, 2500)).toBe(2500);
  expect(vatAmount(2, 2500)).toBe(1);
  expect(vatAmount(-2, 2500)).toBe(-1);
  expect(vatAmount(333, 1200)).toBe(40);
});

test("formatDate", () => {
  expect(formatDate("2026-03-15")).toBe("15.03.2026");
});

test("parseNorwegianDate", () => {
  expect(parseNorwegianDate("23.11.2026")).toBe("2026-11-23");
  expect(parseNorwegianDate("1.2.26")).toBe("2026-02-01");
  expect(parseNorwegianDate("23/11/2026")).toBe("2026-11-23");
  expect(parseNorwegianDate("231126")).toBe("2026-11-23");
  expect(parseNorwegianDate("23112026")).toBe("2026-11-23");
  expect(parseNorwegianDate("29.02.2028")).toBe("2028-02-29");
  expect(parseNorwegianDate("29.02.2026")).toBeNull();
  expect(parseNorwegianDate("31.04.2026")).toBeNull();
  expect(parseNorwegianDate("11/23/2026")).toBeNull();
  expect(parseNorwegianDate("")).toBeNull();
});

test("formatDateLong", () => {
  expect(formatDateLong("2026-11-29")).toBe("29. november 2026");
});
