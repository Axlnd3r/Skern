import { useEffect, useState } from "react";
import { keeperUrl } from "./chain";
import { fetchRoundContext, type HistoryState } from "./roundContext";

const RETRY_MS = 8_000;
const MAX_ATTEMPTS = 4;

/**
 * The keeper's price history for round `id` (see `roundContext.ts`). The keeper answers 404 until it has opened the
 * round, so an unavailable answer is retried a few times; after that the chart simply has no history.
 * `id` undefined (practice round, no live round) is unavailable right away and sends no request.
 */
export function useRoundContext(id: bigint | undefined): HistoryState {
  const [state, setState] = useState<{ key: string; value: HistoryState }>({ key: "", value: { status: "loading" } });
  const key = id === undefined ? "none" : id.toString();

  useEffect(() => {
    if (id === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = async (n: number) => {
      const ctx = await fetchRoundContext({ fetch: (input, init) => globalThis.fetch(input, init), baseUrl: keeperUrl, timeoutMs: 8_000 }, id);
      if (cancelled) return;
      if (ctx !== null) return setState({ key, value: { status: "ready", history: ctx.history } });
      if (keeperUrl === undefined || n + 1 >= MAX_ATTEMPTS) return setState({ key, value: { status: "unavailable" } });
      timer = setTimeout(() => void attempt(n + 1), RETRY_MS);
    };
    void attempt(0);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [id, key]);

  if (id === undefined) return { status: "unavailable" };
  return state.key === key ? state.value : { status: "loading" };
}
