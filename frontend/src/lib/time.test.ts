import { describe, expect, it } from "vitest";
import { formatHours, parseHours } from "./time";

describe("timer", () => {
  it("tolker vanlige skrivemåter", () => {
    expect(parseHours("1,5")).toBe(90);
    expect(parseHours("1.5")).toBe(90);
    expect(parseHours("1:30")).toBe(90);
    expect(parseHours("45m")).toBe(45);
    expect(parseHours("2t")).toBe(120);
    expect(parseHours("0,25")).toBe(15);
  });
  it("avviser tull og urimelige verdier", () => {
    expect(parseHours("")).toBeNull();
    expect(parseHours("abc")).toBeNull();
    expect(parseHours("0")).toBeNull();
    expect(parseHours("25")).toBeNull();
  });
  it("viser timer med komma", () => {
    expect(formatHours(90)).toBe("1,5 t");
    expect(formatHours(60)).toBe("1 t");
  });
});
