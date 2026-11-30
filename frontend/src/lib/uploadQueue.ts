// Kø for bilag som ikke kom fram (dårlig dekning, flymodus). Filene ligger i IndexedDB på telefonen
// og sendes automatisk når nettet er tilbake. Feil fra serveren (for eksempel feil filtype) køes ikke.

export interface Queued {
  id: string;
  cid: string;
  name: string;
  type: string;
  data: Blob;
  added: number;
  tries: number;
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
  constructor(private store: QueueStore, private send: (cid: string, file: File) => Promise<unknown>) {}

  async add(cid: string, file: File): Promise<void> {
    await this.store.put({ id: crypto.randomUUID(), cid, name: file.name, type: file.type, data: file,
      added: Date.now(), tries: 0 });
  }

  async pending(cid?: string): Promise<Queued[]> {
    const items = await this.store.all();
    return items.filter((i) => !cid || i.cid === cid).sort((a, b) => a.added - b.added);
  }

  /** Prøver å sende alt i køen. Stopper ved første nettverksfeil. Gir antall sendt. */
  private running: Promise<{ sent: number; failed: string[] }> | null = null;

  /** Bare én sending om gangen, selv om «online», tidsuret og «Prøv nå» slår til samtidig. */
  flush(): Promise<{ sent: number; failed: string[] }> {
    this.running ??= this.flushOnce().finally(() => { this.running = null; });
    return this.running;
  }

  private async flushOnce(): Promise<{ sent: number; failed: string[] }> {
    let sent = 0;
    const failed: string[] = [];
    for (const item of await this.pending()) {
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
        // Serveren avviste filen: fjern den fra køen og si fra.
        await this.store.remove(item.id);
        failed.push(`${item.name}: ${e instanceof Error ? e.message : String(e)}`);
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
      tx.onerror = () => { db.close(); fail(tx.error); };
    });
  }
  return {
    all: () => run<Queued[]>("readonly", (s) => s.getAll() as IDBRequest<Queued[]>),
    put: async (i) => { await run("readwrite", (s) => s.put(i)); },
    remove: async (id) => { await run("readwrite", (s) => s.delete(id)); },
  };
}

/** Én kø for hele appen; IndexedDB der den finnes, ellers i minnet. */
export function defaultStore(): QueueStore {
  try {
    if (typeof indexedDB !== "undefined") return indexedDbStore();
  } catch { /* privat modus o.l. */ }
  return memoryStore();
}
