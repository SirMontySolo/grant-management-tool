import { useCallback, useEffect, useRef, useState } from 'react';

const BASE = '/api';

/** Bumped by every successful mutation so open views refetch. */
let revision = 0;
const listeners = new Set<() => void>();
export const bumpRevision = () => {
  revision += 1;
  listeners.forEach((fn) => fn());
};

export class ApiError extends Error {
  status: number;
  payload: any;
  constructor(status: number, payload: any) {
    super(payload?.message || payload?.error || `Request failed (${status})`);
    this.status = status;
    this.payload = payload;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'x-actor': 'Jordan Reyes', ...(init?.headers || {}) },
  });
  const text = await res.text();
  const body = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export const api = {
  get: <T,>(path: string) => request<T>(path),
  post: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) }).then((r) => {
      bumpRevision();
      return r;
    }),
  patch: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }).then((r) => {
      bumpRevision();
      return r;
    }),
  del: <T,>(path: string, body?: unknown) =>
    request<T>(path, { method: 'DELETE', body: JSON.stringify(body ?? {}) }).then((r) => {
      bumpRevision();
      return r;
    }),
};

export interface QueryState<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  refetch: () => void;
}

/** Minimal data hook: fetch on mount, refetch on path change and after any mutation. */
export function useQuery<T>(path: string | null, deps: unknown[] = []): QueryState<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(!!path);
  const [rev, setRev] = useState(revision);
  const latest = useRef(0);

  useEffect(() => {
    const fn = () => setRev(revision);
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  }, []);

  const run = useCallback(() => {
    if (!path) { setLoading(false); return; }
    const ticket = ++latest.current;
    setLoading(true);
    api
      .get<T>(path)
      .then((d) => { if (ticket === latest.current) { setData(d); setError(undefined); } })
      .catch((e) => { if (ticket === latest.current) setError(e as Error); })
      .finally(() => { if (ticket === latest.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(run, [path, rev, ...deps]);

  return { data, error, loading, refetch: run };
}

export const downloadUrl = (path: string) => `${BASE}${path}`;
