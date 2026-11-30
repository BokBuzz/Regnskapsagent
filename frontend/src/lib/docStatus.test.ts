import { docStep, stepLabels, whenSent } from "./docStatus";

test("bilagets steg følger statusen", () => {
  expect(docStep(null)).toBe(0);
  expect(docStep("received")).toBe(1);
  expect(docStep("extracted")).toBe(2);
  expect(docStep("proposed")).toBe(3);
  expect(docStep("posted")).toBe(4);
  expect(docStep("approved")).toBe(4);
});

test("opplasteren ser at bilaget er hos regnskapsføreren", () => {
  expect(stepLabels(true)[2]).toBe("Hos regnskapsfører");
  expect(stepLabels(false)[2]).toBe("Til kontroll");
});

test("tidspunkt i norsk tid", () => {
  const now = new Date("2026-11-30T10:00:00Z");
  expect(whenSent("2026-11-30T08:12:00Z", now)).toBe("i dag 09:12");
  expect(whenSent("2026-11-29T13:03:00Z", now)).toBe("i går 14:03");
  expect(whenSent("2026-11-20T09:00:00Z", now)).toBe("20.11. 10:00");
});
