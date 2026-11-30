import { useEffect, useRef, useState } from "react";
import { keeperUrl } from "./chain";
import { POLL_MS, fetchLive, shouldPoll, type LiveView } from "./live";
import type { Phase } from "./round";

export type LiveState = { status: "loading" } | { status: "unavailable" } | { status: "ready"; live: LiveView };

type Slot = { key: string; live: LiveView | undefined; tried: boolean };

/**
 * The keeper's live candles for round id (see live.ts). Asked in the play phase (polled every POLL_MS until all 3
 * candles are complete or POLL_GRACE_SEC after candlesEnd) and once in the settled phase (only for the replay label:
 * the chain's candles are what is shown then). A failed poll keeps the last good answer. No keeper or no answer is
 * "unavailable": the page works without it.
 */
export function useLive(id: bigint | undefined, phase: Phase | undefined, candlesEndSec?: number): LiveState {
  const key = id === undefined ? "none" : id.toString();
  const active = id !== undefined && (phase === "play" || phase === "settled");
  const [slot, setSlot] = useState<Slot>({ key: "", live: undefined, tried: false });
  const endRef = useRef(candlesEndSec);
  endRef.current = candlesEndSec;

  useEffect(() => {
    if (!active || id === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let latest: LiveView | undefined;
    const tick = async () => {
      const v = await fetchLive({ fetch: (input, init) => globalThis.fetch(input, init), baseUrl: keeperUrl, timeoutMs: 8_000 }, id);
      if (cancelled) return;
      if (v !== null) latest = v;
      setSlot((prev) => ({ key, live: v ?? (prev.key === key ? prev.live : undefined), tried: true }));
      const again = shouldPoll({ phase, live: latest, nowSec: Date.now() / 1000, ...(endRef.current !== undefined ? { candlesEndSec: endRef.current } : {}) });
      if (again && keeperUrl !== undefined) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [active, id, key, phase]);

  if (!active || keeperUrl === undefined) return { status: "unavailable" };
  if (slot.key !== key) return { status: "loading" };
  if (slot.live !== undefined) return { status: "ready", live: slot.live };
  return slot.tried ? { status: "unavailable" } : { status: "loading" };
}
