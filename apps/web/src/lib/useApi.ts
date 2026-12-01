"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "./api";

interface State<T> {
  key: string | null;
  data: T | null;
  error: ApiError | null;
}

const toError = (e: unknown) => (e instanceof ApiError ? e : new ApiError(0, "unknown", String(e)));

/**
 * Minimal fetch-state hook. Refetches when `deps` change (compared by value);
 * `reload()` refetches on demand and resolves when done.
 */
export function useApi<T>(fetcher: () => Promise<T>, deps: unknown[] = []) {
  const key = JSON.stringify(deps);
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });
  const [state, setState] = useState<State<T>>({ key: null, data: null, error: null });

  useEffect(() => {
    let cancelled = false;
    fetcherRef.current().then(
      (data) => !cancelled && setState({ key, data, error: null }),
      (e) => !cancelled && setState((s) => ({ key, data: s.data, error: toError(e) })),
    );
    return () => {
      cancelled = true;
    };
  }, [key]);

  const reload = useCallback(async () => {
    try {
      const data = await fetcherRef.current();
      setState({ key, data, error: null });
    } catch (e) {
      setState((s) => ({ key, data: s.data, error: toError(e) }));
    }
  }, [key]);

  const setData = useCallback((data: T) => setState((s) => ({ ...s, data })), []);

  return { data: state.data, error: state.error, loading: state.key !== key, reload, setData };
}
