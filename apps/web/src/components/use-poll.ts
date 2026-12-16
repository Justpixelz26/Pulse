"use client";
import { useEffect, useRef, useState } from "react";

export type PollState<T> =
  | { kind: "loading" }
  | { kind: "ok"; data: T; at: number; failures: number }
  | { kind: "disconnected"; data?: T; at?: number; failures: number; message: string }
  | { kind: "error"; status: number; message: string };

/**
 * Poll a JSON endpoint. Keeps the last good data through transient failures
 * (marked disconnected), backs off exponentially, pauses while the tab is hidden.
 * 4xx responses are terminal errors, not retried.
 */
export function usePoll<T>(url: string | null, everyMs = 10_000): PollState<T> {
  const [state, setState] = useState<PollState<T>>({ kind: "loading" });
  const last = useRef<{ data?: T; at?: number }>({});

  useEffect(() => {
    if (!url) return;
    let stop = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout>;
    last.current = {};
    setState({ kind: "loading" });

    const tick = async () => {
      if (stop) return;
      if (document.hidden) {
        timer = setTimeout(tick, everyMs);
        return;
      }
      try {
        const res = await fetch(url, { cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (res.status >= 400 && res.status < 500) {
          setState({ kind: "error", status: res.status, message: body.error ?? `Request failed (${res.status}).` });
          return;
        }
        if (!res.ok) throw new Error(body.error ?? `Service returned ${res.status}.`);
        failures = 0;
        last.current = { data: body as T, at: Date.now() };
        setState({ kind: "ok", data: body as T, at: Date.now(), failures: 0 });
      } catch (e) {
        failures++;
        setState({ kind: "disconnected", data: last.current.data, at: last.current.at, failures, message: e instanceof Error ? e.message : "Connection lost." });
      }
      timer = setTimeout(tick, Math.min(everyMs * 2 ** failures, 120_000));
    };
    tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [url, everyMs]);

  return state;
}
