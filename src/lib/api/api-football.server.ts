import { requestTimeout, RunDeadline } from "./request-budget";

/** One client for the match data provider.
 *
 *  There were two. The ingest cron had a closure that paced at 300ms, retried
 *  a rate limit after twenty-five seconds and returned an empty list on a
 *  provider error, so that one bad endpoint could not take down a whole day of
 *  fixtures. The prediction orchestrator had a function that paced at 300ms,
 *  never retried and threw on anything, because a silently empty fixture list
 *  there means predictions are not registered and nobody finds out until a
 *  receipt is missing.
 *
 *  Both of those are correct for their caller, and that is the point: the
 *  difference is a real decision about what a failure means, not drift. So the
 *  client takes it as an argument rather than picking a side. What was drift
 *  is everything around it - two timeouts, two error shapes, two key lookups,
 *  one of which checked the HTTP status and one of which did not.
 *
 *  Server only. The key never reaches a browser. */

const BASE = "https://v3.football.api-sports.io";

/** Pro tier: 300 requests a minute. The 7000 this replaced was tuned for the
 *  free tier and is a twenty-three minute ingest. */
export const PACE_MS = 300;

/** A rate limit is the one provider answer worth waiting out: it says the data
 *  is there and we asked too quickly. */
const RATE_LIMIT_BACKOFF_MS = 25_000;

/** A timeout, a dropped connection or a 5xx says nothing about the data, so it
 *  is asked again: at most twice for one request, after these waits. */
const TRANSIENT_BACKOFF_MS = [1_000, 5_000];

/** Every attempt is charged to the plan's daily allowance, so all the requests
 *  of one client share this many repeats. An outage costs a handful of calls. */
const TRANSIENT_RETRIES_PER_RUN = 6;

/** An answer that asking again cannot change, by who has to act on it. */
export type ProviderRefusal = {
  /** "plan": the account may not read this. "quota": the day's requests are
   *  spent. "account": the key or the account itself was refused. */
  kind: "plan" | "quota" | "account";
  message: string;
};

export type ProviderErrorPolicy =
  /** Warn and return nothing. For a caller where a missing endpoint should
   *  cost one statistic rather than the whole run. */
  | "empty"
  /** Throw. For a caller where an empty list is indistinguishable from a
   *  correct answer and would be acted on as one. */
  | "throw";

export type ApiFootballOptions = {
  onError: ProviderErrorPolicy;
  timeoutMs?: number;
  /** Absolute time in milliseconds shared with the rest of the job. */
  deadline?: number;
  /** A shared budget across the client, capped at two retries per run. */
  rateLimitRetries?: number;
  /** Where a soft failure is reported. Under "empty" a failure that is not
   *  reported anywhere is how a provider withdrawal goes unnoticed. */
  onWarning?: (message: string) => void;
  /** Seams, for tests. A rate-limit retry otherwise takes twenty-five seconds
   *  of real time to prove. */
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
};

export type ApiFootballClient = {
  /** The `response` array of one endpoint, or [] where the policy allows it. */
  get<T = unknown>(path: string): Promise<T[]>;
  /** Requests spent against the plan's quota, retries included. */
  calls(): number;
  /** The first final refusal this client met. Never retried. */
  refusal(): ProviderRefusal | null;
  /** What the provider last said is left of the day's requests. */
  remainingToday(): number | null;
};

type ProviderPayload = {
  errors?: Record<string, unknown> | unknown[];
  response?: unknown[];
  results?: number;
  paging?: { current: number; total: number };
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The provider reports errors in a field that is sometimes an object and
 *  sometimes an empty array, and an empty array of errors is not an error. */
function errorEntries(errors: ProviderPayload["errors"]): string | null {
  if (!errors) return null;
  const keys = Array.isArray(errors) ? errors : Object.keys(errors);
  return keys.length ? JSON.stringify(errors) : null;
}

function isRateLimited(errors: ProviderPayload["errors"]): boolean {
  return Boolean(errors && !Array.isArray(errors) && "rateLimit" in errors);
}

/** The provider answers 200 and puts a refusal in the body. A per-minute limit
 *  is not final, and is handled before this is asked. */
function finalRefusal(errors: ProviderPayload["errors"], message: string): ProviderRefusal | null {
  if (!errors) return null;
  const named = (key: string) => !Array.isArray(errors) && key in errors;
  const text = JSON.stringify(errors);
  if (named("plan") || /do(?:es)? not have access/i.test(text)) return { kind: "plan", message };
  if (named("requests") || /request limit for the day/i.test(text))
    return { kind: "quota", message };
  if (named("token") || named("access")) return { kind: "account", message };
  return null;
}

/** How long a Retry-After header asks for. A header that cannot be read is
 *  never shorter than the caller can wait. */
function retryAfterMs(header: string): number {
  if (/^\d+$/.test(header)) return Number(header) * 1_000;
  const at = header.endsWith(" GMT") ? Date.parse(header) : NaN;
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : Infinity;
}

export function apiFootballClient(options: ApiFootballOptions): ApiFootballClient {
  const {
    onError,
    timeoutMs = 30_000,
    deadline,
    rateLimitRetries = 2,
    onWarning,
    fetchImpl = fetch,
    sleepImpl = defaultSleep,
  } = options;

  let spent = 0;
  let cooldownUntil = 0;
  let refused: ProviderRefusal | null = null;
  let leftToday: number | null = null;
  let transientLeft = TRANSIENT_RETRIES_PER_RUN;
  const wait = async (ms: number) => {
    if (requestTimeout(deadline, Infinity) <= ms) throw new RunDeadline();
    await sleepImpl(ms);
    requestTimeout(deadline);
  };
  let remaining = Math.min(2, Math.max(0, Math.floor(rateLimitRetries)));

  const fail = (message: string): never | [] => {
    if (onError === "throw") throw new Error(message);
    onWarning?.(message);
    return [];
  };

  async function get<T>(path: string): Promise<T[]> {
    return attempt<T>(path, 0);
  }

  async function attempt<T>(path: string, repeats: number): Promise<T[]> {
    const key = process.env.API_FOOTBALL_KEY;
    if (!key) throw new Error("API_FOOTBALL_KEY is missing.");

    requestTimeout(deadline);
    // Once the day's requests are spent, every further call is refused too.
    if (refused?.kind === "quota")
      return fail(`Match data provider daily limit reached. Skipping ${path}.`) as T[];
    if (Date.now() < cooldownUntil)
      return fail(`Match data provider cooldown. Skipping ${path}.`) as T[];
    await wait(PACE_MS);
    const signal = AbortSignal.timeout(requestTimeout(deadline, timeoutMs));
    spent += 1;

    /** Ask the same question again, or null when this one has had its turns. */
    const again = async (askedFor = 0): Promise<T[] | null> => {
      const delay = Math.max(askedFor, TRANSIENT_BACKOFF_MS[repeats] ?? Infinity);
      if (transientLeft <= 0 || delay > RATE_LIMIT_BACKOFF_MS) return null;
      transientLeft--;
      await wait(delay);
      return attempt<T>(path, repeats + 1);
    };

    let response: Response;
    try {
      response = await fetchImpl(`${BASE}${path}`, {
        headers: { "x-apisports-key": key },
        signal,
      });
    } catch {
      requestTimeout(deadline);
      return (await again()) ?? (fail(`Match data provider unreachable for ${path}.`) as T[]);
    }

    requestTimeout(deadline);
    const left = response.headers.get("x-ratelimit-requests-remaining");
    if (left !== null && /^\d+$/.test(left)) leftToday = Number(left);
    const retry = async (delay: number) => {
      remaining--;
      await wait(delay);
      return attempt<T>(path, repeats);
    };
    const header = response.headers.get("retry-after");
    if (response.status === 429) {
      const delay = header === null ? RATE_LIMIT_BACKOFF_MS : retryAfterMs(header);
      // Do not call the feed before the time it gave us. If that is
      // outside the run's budget, leave a visible refusal for recovery.
      if (remaining > 0 && delay <= RATE_LIMIT_BACKOFF_MS) return retry(delay);
      cooldownUntil = Date.now() + delay;
    }

    if (response.status >= 500) {
      const askedFor = header === null ? 0 : retryAfterMs(header);
      const answer = await again(askedFor);
      if (answer) return answer;
      if (askedFor > RATE_LIMIT_BACKOFF_MS) cooldownUntil = Date.now() + askedFor;
    }

    // The ingest closure never checked this, so a gateway error returning an
    // HTML page reached JSON.parse and threw - the one failure that could kill
    // a whole day through a path built to survive one bad endpoint.
    if (!response.ok) {
      return fail(`Match data provider returned ${response.status} for ${path}.`) as T[];
    }

    let payload: ProviderPayload;
    try {
      payload = (await response.json()) as ProviderPayload;
    } catch (error: unknown) {
      requestTimeout(deadline);
      // A body that is not JSON is an answer. Anything else is a connection
      // that dropped or timed out while the body was arriving.
      const dropped = error instanceof SyntaxError ? null : await again();
      if (dropped) return dropped;
      return fail(`Match data provider sent an unreadable body for ${path}.`) as T[];
    }

    requestTimeout(deadline);
    if (
      !payload ||
      typeof payload !== "object" ||
      (payload.errors != null && typeof payload.errors !== "object")
    ) {
      return fail(`Match data provider sent a malformed answer for ${path}.`) as T[];
    }
    if (isRateLimited(payload.errors)) {
      if (remaining > 0) return retry(RATE_LIMIT_BACKOFF_MS);
      cooldownUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
    }

    const reported = errorEntries(payload.errors);
    if (reported) {
      const detail = reported.replaceAll(key, "[redacted]").slice(0, 320);
      const message = `Match data provider error on ${path}: ${detail}`;
      const final = isRateLimited(payload.errors) ? null : finalRefusal(payload.errors, message);
      if (final && (!refused || final.kind === "quota")) refused = final;
      return fail(message) as T[];
    }

    if (!Array.isArray(payload.response)) {
      return fail(`Match data provider omitted the response list for ${path}.`) as T[];
    }
    if (
      (payload.results !== undefined && payload.results !== payload.response.length) ||
      (payload.paging !== undefined &&
        (payload.paging?.current !== 1 || payload.paging?.total !== 1))
    ) {
      return fail(`Match data provider sent an incomplete result for ${path}.`) as T[];
    }
    return payload.response as T[];
  }

  return {
    get,
    calls: () => spent,
    refusal: () => refused,
    remainingToday: () => leftToday,
  };
}
