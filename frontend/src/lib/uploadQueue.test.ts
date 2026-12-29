import { describe, expect, it } from "vitest";
import { fitWithin } from "./compress";
import { isNetworkError, memoryStore, UploadQueue } from "./uploadQueue";
import { ApiError } from "./api";

const file = (name: string) => new File(["x"], name, { type: "image/jpeg" });

describe("opplastingskø", () => {
  it("sender i rekkefølge og stopper ved nettverksfeil", async () => {
    const sent: string[] = [];
    let online = false;
    const q = new UploadQueue(memoryStore(), async (_cid, f) => {
      if (!online) throw new TypeError("Failed to fetch");
      sent.push(f.name);
    });
    await q.add("c1", file("a.jpg"));
    await q.add("c1", file("b.jpg"));
    expect(await q.flush()).toEqual({ sent: 0, failed: [] });
    expect((await q.pending("c1")).map((i) => [i.name, i.tries])).toEqual([["a.jpg", 1], ["b.jpg", 0]]);
    online = true;
    expect(await q.flush()).toEqual({ sent: 2, failed: [] });
    expect(sent).toEqual(["a.jpg", "b.jpg"]);
    expect(await q.pending()).toEqual([]);
  });

  it.each([403, 404, 409, 413])("beholder bilaget ved %s og venter på kunden", async status => {
    let calls = 0;
    const q = new UploadQueue(memoryStore(), async () => {
      if (++calls === 1) throw new ApiError(status, "rejected", "Avvist");
    });
    await q.add("c1", file("original.jpg"));
    expect((await q.flush()).failed).toHaveLength(1);
    await q.flush();
    expect(calls).toBe(1);
    expect((await q.pending())[0].data.size).toBe(1);
    expect((await q.flush(true)).sent).toBe(1);
    expect(await q.pending()).toEqual([]);
  });

  it("bytter aldri eier eller selskap på lokale bilag", async () => {
    const store = memoryStore();
    const names: string[] = [];
    const send = async (_: string, f: File) => names.push(f.name);
    const a = new UploadQueue(store, send, "Ola", "c1");
    await a.add("c1", file("min.jpg"));
    await new UploadQueue(store, send).add("c1", file("ukjent.jpg"));
    await new UploadQueue(store, send, "Kari", "c1").flush();
    await new UploadQueue(store, send, "Ola", "c2").flush();
    expect(names).toEqual([]);
    expect(await a.legacyCount()).toBe(1);
    await a.flush();
    expect(names).toEqual(["min.jpg"]);
    expect(await store.all()).toHaveLength(1);
  });

  it("sender bare én gang når flere prøver samtidig, og beholder bilaget ved utløpt innlogging", async () => {
    let calls = 0;
    let authed = false;
    const q = new UploadQueue(memoryStore(), async () => {
      calls++;
      if (!authed) throw new ApiError(401, "unauthorized", "Ugyldig innlogging");
    });
    await q.add("c1", file("a.jpg"));
    await Promise.all([q.flush(), q.flush()]);
    expect(calls).toBe(1);
    expect(await q.pending()).toHaveLength(1);
    authed = true;
    await Promise.all([q.flush(), q.flush(), q.flush()]);
    expect(calls).toBe(2);
    expect(await q.pending()).toEqual([]);
  });

  it("skiller nettverksfeil fra svar fra serveren", () => {
    expect(isNetworkError(new TypeError("Load failed"))).toBe(true);
    expect(isNetworkError(new Error("Filen er tom"))).toBe(false);
  });

  it("krymper store bilder og beholder forholdet", () => {
    expect(fitWithin(4032, 3024)).toEqual({ w: 2400, h: 1800 });
    expect(fitWithin(1000, 800)).toEqual({ w: 1000, h: 800 });
  });
});


it("et direkte avvist bilde blir liggende til brukeren selv ber om ny sending", async () => {
  let calls = 0;
  const q = new UploadQueue(memoryStore(), async () => { calls++; }, "Ola", "c1");
  await q.add("c1", file("kamera.jpg"), "Avvist ved opplasting");
  await q.flush();
  expect(calls).toBe(0);
  expect((await q.pending())[0].problem).toBe("Avvist ved opplasting");
  await q.flush(true);
  expect(calls).toBe(1);
  expect(await q.pending()).toEqual([]);
});
