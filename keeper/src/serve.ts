// Read-only server: the relay's GET routes with NO round loop, NO transaction and NO private key. Use it to show the
// app's Home page (the moving /ticker chart) while no round runs.
//
// Run (needs a TypeScript runner; environment in keeper/.env.example):
//   pnpm dlx tsx keeper/src/serve.ts
//   TWELVEDATA_API_KEY is required. Optional: DEMO_TICKER, DEMO_REPLAY_OFFSET_SEC, TICKER_MIN_INTERVAL_SEC,
//   RELAY_PORT, RELAY_HOST, RELAY_ALLOW_ORIGIN, and (to also serve /context/:id and /live/:id from the state file a
//   loop left behind) KEEPER_STATE_DIR + CHAIN_ID + ARENA_ADDRESS.
//
// What it serves: GET /health, GET /ticker, and, only when the state file of an earlier demo run exists,
// GET /context/:id and GET /live/:id (404 otherwise). POST /reveal is not served: the relay has no chain here, so it
// answers 503 RPC_ERROR and sends nothing. KEEPER_PRIVATE_KEY is never read. Do not run it next to `demo.ts`: both
// listen on RELAY_PORT and would share one Twelve Data quota.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { roundContextFromState } from "./context";
import { createLiveService, liveRoundFromState } from "./live";
import { createRelay, type Relay, type RelayChain } from "./relay";
import { replayFeed, type PriceFeed } from "./source";
import { FileStateStore, type KeeperState } from "./state";
import { createTickerService, tickerSettingsFromEnv } from "./ticker";
import { createTwelveDataSource, loadTwelveDataKey } from "./twelvedata";
import { DEMO_DATA_DELAY_SEC } from "./demo";

export interface ServeOptions {
  env?: Record<string, string | undefined>;
  /** Injected feed (tests); otherwise Twelve Data from the environment. */
  feed?: PriceFeed;
  /** Wall clock in ms (tests). */
  nowMs?: () => number;
  log?: (msg: string) => void;
}

export interface ServeHandle {
  relay: Relay;
  port: number;
  stop(): Promise<void>;
}

/** There is no chain in this process: a reveal reaches `verify`, fails here and is answered 503 (nothing is sent). */
const noChain: RelayChain = {
  chainNow: () => Promise.reject(new Error("serve mode has no chain")),
  roundCount: () => Promise.reject(new Error("serve mode has no chain")),
  getRound: () => Promise.reject(new Error("serve mode has no chain")),
  entryOf: () => Promise.reject(new Error("serve mode has no chain")),
  sendReveal: () => Promise.reject(new Error("serve mode has no chain")),
  waitReveal: () => Promise.resolve("timeout"),
};

/**
 * The keeper state file of an earlier run, re-read when its mtime changes. undefined when it is not configured, does
 * not exist or cannot be read (the last good state is kept after a failed re-read).
 */
function stateReader(env: Record<string, string | undefined>, log: (m: string) => void): () => KeeperState | undefined {
  const chainId = Number(env.CHAIN_ID);
  const arena = (env.ARENA_ADDRESS ?? "").trim();
  if (!Number.isSafeInteger(chainId) || !/^0x[0-9a-fA-F]{40}$/.test(arena)) {
    log("CHAIN_ID / ARENA_ADDRESS not set: /context and /live answer 404");
    return () => undefined;
  }
  const file = join(env.KEEPER_STATE_DIR ?? join(homedir(), ".consensus-path", "keeper"), "keeper-state.json");
  const store = new FileStateStore(file);
  let seen: number | undefined;
  let state: KeeperState | undefined;
  return () => {
    let mtime: number;
    try {
      mtime = statSync(file).mtimeMs;
    } catch {
      return state; // no file (yet)
    }
    if (mtime !== seen) {
      seen = mtime;
      try {
        state = store.load(chainId, arena);
      } catch (e) {
        log(`state file not usable (${e instanceof Error ? e.name : "error"}); /context and /live keep the last good state`);
      }
    }
    return state;
  };
}

export async function startServe(o: ServeOptions = {}): Promise<ServeHandle> {
  const env = o.env ?? process.env;
  const log = o.log ?? ((m: string) => console.log(`[serve] ${m}`));
  const source: PriceFeed = o.feed ?? createTwelveDataSource({ apiKey: loadTwelveDataKey(env), log: () => {} });
  const replayOffset = env.DEMO_REPLAY_OFFSET_SEC ? Number(env.DEMO_REPLAY_OFFSET_SEC) : undefined;
  const feed: PriceFeed = replayOffset !== undefined ? replayFeed(source, replayOffset) : source;
  const settings = tickerSettingsFromEnv(env);
  const getState = stateReader(env, log);

  const relay = createRelay({
    chain: noChain,
    contextOf: (id) => {
      const s = getState();
      return s ? roundContextFromState(s, id) : undefined;
    },
    liveOf: createLiveService({
      feed,
      roundOf: (id) => {
        const s = getState();
        return s ? liveRoundFromState(s, id) : undefined;
      },
      nowMs: o.nowMs,
      delaySec: DEMO_DATA_DELAY_SEC,
      log,
    }).get,
    tickerOf: createTickerService({ feed, nowMs: o.nowMs, log, ...settings }).get,
    flushMs: 0,
    allowOrigins: (env.RELAY_ALLOW_ORIGIN ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    log,
  });
  const { port } = await relay.listen(Number(env.RELAY_PORT ?? 8787), env.RELAY_HOST ?? "127.0.0.1");
  log(`serving /ticker on port ${port}; mode ${feed.mode}; ${settings.ticker}; one provider read per ${settings.minIntervalSec} s at most; no round, no transactions`);
  return { relay, port, stop: () => relay.close() };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startServe().catch((e: unknown) => {
    // Messages from this code never contain a key; print only the message, not the stack of a wrapped cause.
    console.error(`[serve] fatal: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
