import { describe, expect, it } from "vitest";
import { INVITABLE, ROLE_HELP, ROLE_LABEL, endOfDay, inviteLink } from "./roles";

describe("roller", () => {
  it("har etikett og forklaring for alle som kan inviteres", () => {
    for (const r of INVITABLE) {
      expect(ROLE_LABEL[r]).toBeTruthy();
      expect(ROLE_HELP[r]).toBeTruthy();
    }
  });
  it("lager lenke og sluttidspunkt", () => {
    expect(inviteLink("https://app.bokbuzz.no", "a b")).toBe("https://app.bokbuzz.no/invitasjon/a%20b");
    expect(new Date(endOfDay("2027-01-31")).getDate()).toBe(31);
  });
});
