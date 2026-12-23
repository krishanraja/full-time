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
    const key = process.env.API_FOOTBALL_KEY;
    if (!key) throw new Error("API_FOOTBALL_KEY is missing.");

    requestTimeout(deadline);
    if (Date.now() < cooldownUntil)
      return fail(`Match data provider cooldown. Skipping ${path}.`) as T[];
    await wait(PACE_MS);
    const signal = AbortSignal.timeout(requestTimeout(deadline, timeoutMs));
    spent += 1;

    let response: Response;
    try {
      response = await fetchImpl(`${BASE}${path}`, {
        headers: { "x-apisports-key": key },
        signal,
      });
    } catch {
      requestTimeout(deadline);
      return fail(`Match data provider unreachable for ${path}.`) as T[];
    }

    requestTimeout(deadline);
    const retry = async (delay: number) => {
      remaining--;
      await wait(delay);
      return get<T>(path);
    };
    if (response.status === 429) {
      const header = response.headers.get("retry-after");
      const delay =
        header === null
          ? RATE_LIMIT_BACKOFF_MS
          : /^\d+$/.test(header)
            ? Number(header) * 1_000
            : header.endsWith(" GMT") && Number.isFinite(Date.parse(header))
              ? Math.max(0, Date.parse(header) - Date.now())
              : Infinity;
      // Do not call the feed before the time it gave us. If that is
      // outside the run's budget, leave a visible refusal for recovery.
      if (remaining > 0 && delay <= RATE_LIMIT_BACKOFF_MS) return retry(delay);
      cooldownUntil = Date.now() + delay;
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
    } catch {
      requestTimeout(deadline);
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
      return fail(`Match data provider error on ${path}: ${detail}`) as T[];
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

  return { get, calls: () => spent };
}
