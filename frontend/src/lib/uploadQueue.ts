// Kø for bilag som ikke kom fram (dårlig dekning, flymodus). Filene ligger i IndexedDB på telefonen
// og sendes automatisk når nettet er tilbake. Avviste forsøk kan lagres blokkert til brukeren velger ny sending.

export interface Queued {
  id: string;
  cid: string;
  name: string;
  type: string;
  data: Blob;
  added: number;
  tries: number;
  owner?: string;
  problem?: string;
}

export interface QueueStore {
  all(): Promise<Queued[]>;
  put(item: Queued): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Nettverksfeil (ikke svar fra serveren) betyr at bilaget skal i kø. */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const err = e as { code?: string; status?: number } | null;
  if (err && (err.code === "network" || (typeof err.status === "number" && err.status >= 500))) return true;
  return e instanceof TypeError || /network|failed to fetch|load failed|nettverk/i.test(String(e));
}

export class UploadQueue {
  constructor(private store: QueueStore, private send: (cid: string, file: File) => Promise<unknown>,
              private owner?: string, private company?: string) {}

  async add(cid: string, file: File, problem?: string): Promise<void> {
    if (this.company && cid !== this.company) throw new Error("Feil selskap for køen");
    await this.store.put({ id: crypto.randomUUID(), owner: this.owner, cid, name: file.name, type: file.type, data: file,
      added: Date.now(), tries: 0, problem });
  }

  async pending(cid?: string): Promise<Queued[]> {
    const items = await this.store.all();
    return items.filter(i => i.owner === this.owner && (!this.company || i.cid === this.company)
      && (!cid || i.cid === cid)).sort((a, b) => a.added - b.added);
  }

  async discard(id: string) {
    if ((await this.pending()).some(item => item.id === id && item.problem)) await this.store.remove(id);
  }

  async legacyCount(): Promise<number> {
    // Ikke overta gamle, eierløse bilag automatisk.
    return (await this.store.all()).filter(i => !i.owner && i.cid === this.company).length;
  }

  /** Prøver å sende alt i køen. Stopper ved første nettverksfeil. Gir antall sendt. */
  private running: Promise<{ sent: number; failed: string[] }> | null = null;

  /** Bare én sending om gangen, selv om «online», tidsuret og «Prøv nå» slår til samtidig. */
  flush(retryBlocked = false): Promise<{ sent: number; failed: string[] }> {
    this.running ??= this.flushOnce(retryBlocked).finally(() => { this.running = null; });
    return this.running;
  }

  private async flushOnce(retryBlocked: boolean): Promise<{ sent: number; failed: string[] }> {
    let sent = 0;
    const failed: string[] = [];
    for (const item of await this.pending()) {
      if (item.problem && !retryBlocked) continue;
      try {
        await this.send(item.cid, new File([item.data], item.name, { type: item.type }));
        await this.store.remove(item.id);
        sent++;
      } catch (e) {
        // Uten nett eller utløpt innlogging: behold bilaget og prøv igjen senere.
        if (isNetworkError(e) || (e as { status?: number }).status === 401) {
          await this.store.put({ ...item, tries: item.tries + 1 });
          break;
        }
        const problem = e instanceof Error ? e.message : "Opplastingen ble avvist";
        await this.store.put({ ...item, tries: item.tries + 1, problem });
        failed.push(`${item.name}: ${problem}`);
      }
    }
    return { sent, failed };
  }
}

export function memoryStore(): QueueStore {
  const m = new Map<string, Queued>();
  return {
    all: async () => [...m.values()],
    put: async (i) => void m.set(i.id, i),
    remove: async (id) => void m.delete(id),
  };
}

export function indexedDbStore(name = "bokbuzz-upload-queue"): QueueStore {
  const open = () => new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("items", { keyPath: "id" });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });
  async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    return new Promise<T>((ok, fail) => {
      const tx = db.transaction("items", mode);
      const req = fn(tx.objectStore("items"));
      tx.oncomplete = () => { db.close(); ok(req.result); };
      tx.onabort = tx.onerror = () => { db.close(); fail(tx.error); };
    });
  }
  return {
    all: () => run<Queued[]>("readonly", (s) => s.getAll() as IDBRequest<Queued[]>),
    put: async (i) => { await run("readwrite", (s) => s.put(i)); },
    remove: async (id) => { await run("readwrite", (s) => s.delete(id)); },
  };
}

/** Ingen bekreftelse på varig lagring uten IndexedDB. */
export function defaultStore(): QueueStore {
  try {
    if (typeof indexedDB !== "undefined") return indexedDbStore();
  } catch { /* privat modus o.l. */ }
  const unavailable = async (): Promise<never> => { throw new Error("Lokal lagring er utilgjengelig"); };
  return { all: unavailable, put: unavailable, remove: unavailable };
}
