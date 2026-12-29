import { useCallback, useEffect, useRef, useState } from "react";

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const seq = useRef(0);
  const [saved, set] = useState<{ key: typeof run; data: T | null; error: string | null; loading: boolean }>(
    { key: run, data: null, error: null, loading: true },
  );
  const reload = useCallback(async () => {
    const id = ++seq.current;
    set(old => ({ key: run, data: old.key === run ? old.data : null, error: null, loading: true }));
    try {
      const data = await run();
      if (seq.current === id) set({ key: run, data, error: null, loading: false });
    } catch (err) {
      if (seq.current === id) set({ key: run, data: null,
        error: err instanceof Error ? err.message : String(err), loading: false });
    }
  }, [run]);
  useEffect(() => {
    void reload();
    return () => { ++seq.current; };
  }, [reload]);
  if (saved.key !== run) return { data: null, error: null, loading: true, reload };
  const { data, error, loading } = saved;
  return { data, error, loading, reload };
}
