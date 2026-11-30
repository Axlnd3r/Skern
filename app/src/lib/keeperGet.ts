// A bounded, never-throwing GET of a keeper JSON endpoint (`/context/:id`, `/live/:id`). The answer is untrusted:
// callers validate it. Only a 200 answer with a small JSON body gives a value; everything else is null.

export type KeeperDeps = {
  fetch: typeof fetch;
  /** From `parseKeeperUrl`; undefined means not configured. */
  baseUrl: string | undefined;
  timeoutMs: number;
};

/** Larger answers are ignored without parsing. */
export const MAX_BODY_CHARS = 100_000;

export async function keeperGetJson(deps: KeeperDeps, path: string): Promise<unknown | null> {
  if (deps.baseUrl === undefined) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), deps.timeoutMs);
  try {
    const res = await deps.fetch(`${deps.baseUrl}${path}`, {
      method: "GET",
      headers: { accept: "application/json" },
      credentials: "omit",
      cache: "no-store",
      signal: ctl.signal,
    });
    if (res.status !== 200) return null;
    const text = await res.text();
    if (text.length > MAX_BODY_CHARS) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
