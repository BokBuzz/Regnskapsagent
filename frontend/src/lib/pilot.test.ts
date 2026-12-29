import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Api } from "./api";
import { useLoad } from "./useLoad";

afterEach(() => vi.unstubAllGlobals());

describe("bilagsliste", () => {
  const page = Array.from({ length: 2000 }, (_, n) => ({ id: String(n) }));
  const api = new Api("https://local.example", async () => null);
  const reply = (rows: object[]) => ({ ok: true, status: 200, json: async () => rows });
  it("henter også nummer 2001 med samme år", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page)).mockResolvedValueOnce(reply([{ id: "siste" }]));
    vi.stubGlobal("fetch", fetch);
    const rows = await api.vouchers("A", 2026);
    expect(rows).toHaveLength(2001);
    expect(rows.at(-1)?.id).toBe("siste");
    expect(fetch.mock.calls[1][0]).toContain("offset=2000&year=2026");
  });
  it.each(["documents", "proposals"] as const)("henter også nummer 501 for %s", async (method) => {
    const fetch = vi.fn().mockResolvedValueOnce(reply(page.slice(0, 500))).mockResolvedValueOnce(reply([{ id: "501" }]));
    vi.stubGlobal("fetch", fetch);
    expect(await api[method]("A")).toHaveLength(501);
    expect(fetch.mock.calls[1][0]).toContain("limit=500&offset=500");
    if (method === "proposals") expect(fetch.mock.calls[1][0]).toContain("status=pending");
  });
  it("stopper hvis en eldre API-versjon gjentar første side", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(page)));
    await expect(api.vouchers("A", 2026)).rejects.toThrow("Bilagslisten");
  });
});

it("skjuler gamle data og ignorerer et sent svar fra et annet selskap", async () => {
  let resume!: (v: string) => void;
  const delay = new Promise<string>(resolve => { resume = resolve; });
  const { result, rerender } = renderHook(({ id }) => useLoad(() => id === "B" ? delay : Promise.resolve(id), [id]),
    { initialProps: { id: "A" } });
  await waitFor(() => expect(result.current.data).toBe("A"));
  rerender({ id: "B" });
  expect(result.current.data).toBeNull();
  rerender({ id: "C" });
  await waitFor(() => expect(result.current.data).toBe("C"));
  await act(async () => { resume("B"); await delay; });
  expect(result.current.data).toBe("C");
});
