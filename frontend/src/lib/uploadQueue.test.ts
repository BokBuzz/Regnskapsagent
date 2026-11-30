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

  it("fjerner filer serveren avviser", async () => {
    const q = new UploadQueue(memoryStore(), async () => { throw new Error("Filtypen støttes ikke"); });
    await q.add("c1", file("x.gif"));
    expect(await q.flush()).toEqual({ sent: 0, failed: ["x.gif: Filtypen støttes ikke"] });
    expect(await q.pending()).toEqual([]);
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
