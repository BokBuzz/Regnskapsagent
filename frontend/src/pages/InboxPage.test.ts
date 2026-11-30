import { describe, expect, it } from "vitest";
import type { Proposal } from "../lib/api";
import { bulkReady } from "./InboxPage";

const base = {
  id: "p", document_id: "d", status: "pending", model: "x", created_at: "2026-11-30",
  draft: { voucher_date: "2026-11-01", description: "Diesel", lines: [] },
  warnings: [], validation_errors: [],
} as unknown as Proposal;

describe("bulkReady", () => {
  it("tar bare med klare forslag uten merknader", () => {
    expect(bulkReady(base)).toBe(true);
    expect(bulkReady({ ...base, status: "needs_manual" })).toBe(false);
    expect(bulkReady({ ...base, draft: null })).toBe(false);
    expect(bulkReady({ ...base, warnings: [{ code: "x", message: "Sjekk" }] } as unknown as Proposal)).toBe(false);
    expect(bulkReady({ ...base, validation_errors: [{ code: "x", message: "Feil" }] } as unknown as Proposal)).toBe(false);
  });
});
