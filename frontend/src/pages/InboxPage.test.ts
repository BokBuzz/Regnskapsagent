import { describe, expect, it } from "vitest";
import type { DocumentRow, Proposal } from "../lib/api";
import { aiFailed, aiWaiting, bulkReady } from "./InboxPage";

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

describe("KI-status for bilag", () => {
  const doc = (over: Partial<DocumentRow>): DocumentRow => ({
    id: "d", original_filename: "k.pdf", mime_type: "application/pdf", status: "received",
    scan_status: "clean", scan_signature: null, created_at: "2026-12-01T00:00:00Z", ...over,
  });

  it("viser feil i stedet for evig venting når KI-jobben feilet", () => {
    expect(aiFailed(doc({ ai_status: "failed" }))).toBe(true);
    expect(aiWaiting(doc({ ai_status: "failed" }))).toBe(false);
  });

  it("venter mens jobben står i kø eller kjører", () => {
    expect(aiWaiting(doc({ ai_status: "queued" }))).toBe(true);
    expect(aiWaiting(doc({ ai_status: "running" }))).toBe(true);
    expect(aiFailed(doc({ ai_status: "running" }))).toBe(false);
  });

  it("teller ikke bilag som er lest eller i karantene", () => {
    expect(aiWaiting(doc({ status: "proposed", ai_status: "done" }))).toBe(false);
    expect(aiFailed(doc({ scan_status: "infected", ai_status: "failed" }))).toBe(false);
  });
});
