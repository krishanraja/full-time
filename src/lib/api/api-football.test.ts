import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { apiFootballClient } from "./api-football.server";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function stubFetch(responses: Response[]) {
  const paths: string[] = [];
  const impl = (async (input: RequestInfo | URL) => {
    paths.push(String(input));
    const next = responses.shift();
    if (!next) throw new Error("stub fetch called more times than it was given answers");
    return next;
  }) as typeof fetch;
  return { impl, paths };
}

/** Sleep is a seam so a twenty-five second rate-limit backoff can be proved in
 *  a millisecond. The durations are recorded, because "it retried" and "it
 *  waited before retrying" are different claims. */
function recordingSleep() {
  const waited: number[] = [];
  return { waited, impl: async (ms: number) => void waited.push(ms) };
}

beforeEach(() => {
  process.env.API_FOOTBALL_KEY = "test-key";
});
afterEach(() => {
  delete process.env.API_FOOTBALL_KEY;
});

describe("one client, two failure policies", () => {
  it("returns the response array and counts what the plan was charged", async () => {
    const { impl, paths } = stubFetch([json({ response: [{ fixture: { id: 1 } }] })]);
    const sleep = recordingSleep();
    const client = apiFootballClient({ onError: "empty", fetchImpl: impl, sleepImpl: sleep.impl });

    expect(await client.get("/fixtures?league=39")).toEqual([{ fixture: { id: 1 } }]);
    expect(client.calls()).toBe(1);
    expect(paths[0]).toBe("https://v3.football.api-sports.io/fixtures?league=39");
    // Paced before the request, not after it.
    expect(sleep.waited).toEqual([300]);
  });

  /** The ingest behaviour: one bad endpoint costs one statistic, not the day. */
  it("under empty, reports a provider error as a warning and returns nothing", async () => {
    const { impl } = stubFetch([json({ errors: { token: "invalid" } })]);
    const warnings: string[] = [];
    const client = apiFootballClient({
      onError: "empty",
      fetchImpl: impl,
      sleepImpl: recordingSleep().impl,
      onWarning: (message) => warnings.push(message),
    });

    expect(await client.get("/fixtures/statistics?fixture=1")).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("invalid");
  });

  /** The prediction behaviour: an empty fixture list would be acted on as
   *  "no matches to register", and nobody finds out until a receipt is missing. */
  it("under throw, refuses to turn a provider error into an empty list", async () => {
    const { impl } = stubFetch([json({ errors: { token: "invalid" } })]);
    const client = apiFootballClient({
      onError: "throw",
      fetchImpl: impl,
      sleepImpl: recordingSleep().impl,
    });
    await expect(client.get("/fixtures")).rejects.toThrow(/invalid/);
  });

  it("waits out a rate limit and retries, charging the plan for both", async () => {
    const { impl } = stubFetch([
      json({ errors: { rateLimit: "Too many requests" } }),
      json({ response: [{ fixture: { id: 7 } }] }),
    ]);
    const sleep = recordingSleep();
    const client = apiFootballClient({ onError: "empty", fetchImpl: impl, sleepImpl: sleep.impl });

    expect(await client.get("/fixtures")).toEqual([{ fixture: { id: 7 } }]);
    expect(client.calls()).toBe(2);
    expect(sleep.waited).toEqual([300, 25_000, 300]);
  });

  it("gives up on a rate limit that does not clear, under the caller's policy", async () => {
    const { impl } = stubFetch([
      json({ errors: { rateLimit: "Too many requests" } }),
      json({ errors: { rateLimit: "Too many requests" } }),
    ]);
    const warnings: string[] = [];
    const client = apiFootballClient({
      onError: "empty",
      rateLimitRetries: 1,
      fetchImpl: impl,
      sleepImpl: recordingSleep().impl,
      onWarning: (message) => warnings.push(message),
    });

    expect(await client.get("/fixtures")).toEqual([]);
    expect(warnings[0]).toContain("rateLimit");
  });

  /** The closure this replaced never looked at the status, so a gateway error
   *  returning an HTML page reached JSON.parse and threw - the one failure that
   *  could kill a whole day through a path built to survive one bad endpoint. */
  it("does not let a gateway error page become an exception", async () => {
    const page = () => new Response("<html>502</html>", { status: 502 });
    const { impl } = stubFetch([page(), page(), page()]);
    const warnings: string[] = [];
    const client = apiFootballClient({
      onError: "empty",
      fetchImpl: impl,
      sleepImpl: recordingSleep().impl,
      onWarning: (message) => warnings.push(message),
    });

    expect(await client.get("/fixtures")).toEqual([]);
    expect(warnings[0]).toContain("502");
  });

  /** The provider sends errors as an object when there are some and an empty
   *  array when there are none. An empty array is not an error. */
  it("reads an empty errors array as no error", async () => {
    const { impl } = stubFetch([json({ errors: [], response: [{ fixture: { id: 3 } }] })]);
    const client = apiFootballClient({
      onError: "throw",
      fetchImpl: impl,
      sleepImpl: recordingSleep().impl,
    });
    expect(await client.get("/fixtures")).toEqual([{ fixture: { id: 3 } }]);
  });

  it("refuses to run without a key, whatever the policy", async () => {
    delete process.env.API_FOOTBALL_KEY;
    const client = apiFootballClient({
      onError: "empty",
      fetchImpl: stubFetch([]).impl,
      sleepImpl: recordingSleep().impl,
    });
    await expect(client.get("/fixtures")).rejects.toThrow(/API_FOOTBALL_KEY/);
  });
});

describe("provider outage handling", () => {
  it("does not treat a partial or mismatched response count as rest", async () => {
    for (const body of [
      { results: 1, response: [] },
      { results: "0", response: [] },
      { response: [], paging: { current: 1, total: 2 } },
    ]) {
      const client = apiFootballClient({
        onError: "throw",
        fetchImpl: stubFetch([json(body)]).impl,
        sleepImpl: recordingSleep().impl,
      });
      await expect(client.get("/fixtures")).rejects.toThrow(/incomplete/);
    }
  });
  it("keeps optional transport failures soft and excludes secrets from warnings", async () => {
    const warnings: string[] = [];
    const client = apiFootballClient({
      onError: "empty",
      onWarning: (message) => warnings.push(message),
      fetchImpl: async () => {
        throw new Error("test-key upstream");
      },
      sleepImpl: recordingSleep().impl,
    });
    expect(await client.get("/fixtures/statistics")).toEqual([]);
    expect(warnings[0]).toMatch(/unreachable/);
    expect(warnings[0]).not.toContain("test-key");
    const other = apiFootballClient({
      onError: "empty",
      onWarning: (message) => warnings.push(message),
      fetchImpl: stubFetch([json({ errors: { plan: "test-key " + "x".repeat(1000) } })]).impl,
      sleepImpl: recordingSleep().impl,
    });
    await other.get("/leagues");
    expect(warnings[1]).not.toContain("test-key");
    expect(warnings[1].length).toBeLessThan(500);
  });
  it("shares at most two retries across HTTP and JSON rate limits", async () => {
    const sleep = recordingSleep();
    const client = apiFootballClient({
      onError: "empty",
      rateLimitRetries: 20,
      fetchImpl: stubFetch([
        new Response(null, { status: 429, headers: { "retry-after": "2" } }),
        json({ errors: { rateLimit: "pause" } }),
        json({ response: [1] }),
        new Response(null, { status: 429 }),
      ]).impl,
      sleepImpl: sleep.impl,
    });
    expect(await client.get("/leagues")).toEqual([1]);
    expect(await client.get("/fixtures")).toEqual([]);
    expect(client.calls()).toBe(4);
    expect(sleep.waited).toEqual([300, 2000, 300, 25000, 300, 300]);
  });
  it("does not retry earlier than a long Retry-After or wait beyond the budget", async () => {
    const sleep = recordingSleep();
    const client = apiFootballClient({
      onError: "throw",
      fetchImpl: stubFetch([new Response(null, { status: 429, headers: { "retry-after": "90" } })])
        .impl,
      sleepImpl: sleep.impl,
    });
    await expect(client.get("/fixtures")).rejects.toThrow(/429/);
    expect(sleep.waited).toEqual([300]);
  });
});

describe("limits apply to the run", () => {
  it.each(["90", "garbage", "-4", ""])(
    "respects a refused window across optional calls (%s)",
    async (header) => {
      const sleep = recordingSleep();
      const { impl, paths } = stubFetch([
        new Response(null, { status: 429, headers: { "Retry-After": header } }),
        json({ response: [1] }),
      ]);
      const warnings: string[] = [];
      const client = apiFootballClient({
        onError: "empty",
        fetchImpl: impl,
        sleepImpl: sleep.impl,
        onWarning: (message) => warnings.push(message),
      });
      expect(await client.get("/statistics")).toEqual([]);
      expect(await client.get("/lineups")).toEqual([]);
      expect(paths).toHaveLength(1);
      expect(sleep.waited).toEqual([300]);
      expect(warnings).toEqual([expect.stringContaining("429"), expect.stringMatching(/cooldown/)]);
    },
  );

  it("does not turn an exhausted JSON rate limit into an immediate call to a new endpoint", async () => {
    const { impl, paths } = stubFetch([
      json({ errors: { rateLimit: "pause" } }),
      json({ response: [1] }),
    ]);
    const client = apiFootballClient({
      onError: "throw",
      rateLimitRetries: 0,
      fetchImpl: impl,
      sleepImpl: recordingSleep().impl,
    });
    await expect(client.get("/statistics")).rejects.toThrow(/rateLimit/);
    await expect(client.get("/lineups")).rejects.toThrow(/cooldown/);
    expect(paths).toHaveLength(1);
  });

  it("stops before sleeping past the deadline, even on the soft policy", async () => {
    const sleep = recordingSleep();
    const { impl, paths } = stubFetch([
      new Response(null, { status: 429 }),
      json({ response: [1] }),
    ]);
    const client = apiFootballClient({
      onError: "empty",
      fetchImpl: impl,
      sleepImpl: sleep.impl,
      deadline: Date.now() + 5_000,
    });
    await expect(client.get("/events")).rejects.toThrow(/deadline/i);
    expect(paths).toHaveLength(1);
    expect(sleep.waited).toEqual([300]);
  });
});

describe("a fault that may pass, and a refusal that will not", () => {
  const dropped = () => {
    throw new TypeError("fetch failed: ECONNRESET");
  };
  const timedOut = () => {
    throw new DOMException("The operation timed out.", "TimeoutError");
  };
  const status =
    (code: number, headers = {}) =>
    () =>
      new Response("<html></html>", { status: code, headers });
  const cutShort = () =>
    new Response(
      new ReadableStream({
        start: (stream) => stream.error(new TypeError("terminated")),
      }),
    );
  const good = () => json({ response: [1] });

  function client(answers: Array<() => Response>, onError: "empty" | "throw" = "throw") {
    const sleep = recordingSleep();
    const warnings: string[] = [];
    let asked = 0;
    const api = apiFootballClient({
      onError,
      sleepImpl: sleep.impl,
      onWarning: (message) => warnings.push(message),
      fetchImpl: (async () => answers[Math.min(asked++, answers.length - 1)]()) as typeof fetch,
    });
    return { api, waited: sleep.waited, warnings };
  }

  it.each([
    ["a dropped connection", dropped],
    ["a timeout", timedOut],
    ["a 503", status(503)],
    ["a body cut short", cutShort],
  ])("asks again after %s, and counts every request", async (_, fault) => {
    const { api, waited, warnings } = client([fault, fault, good]);
    expect(await api.get("/fixtures")).toEqual([1]);
    expect(api.calls()).toBe(3);
    expect(waited).toEqual([300, 1_000, 300, 5_000, 300]);
    expect(warnings).toEqual([]);
    expect(api.refusal()).toBeNull();
  });

  it("stops after two repeats of one request", async () => {
    const { api } = client([status(500)]);
    await expect(api.get("/fixtures")).rejects.toThrow(/500/);
    expect(api.calls()).toBe(3);
  });

  it("spends at most six repeats on an outage across the whole run", async () => {
    const { api } = client([dropped], "empty");
    for (let n = 0; n < 10; n++) await api.get(`/fixtures/events?fixture=${n}`);
    expect(api.calls()).toBe(16);
  });

  it("waits as long as a 503 asks, and not at all when that is too long", async () => {
    const short = client([status(503, { "Retry-After": "12" }), good]);
    expect(await short.api.get("/fixtures")).toEqual([1]);
    expect(short.waited).toEqual([300, 12_000, 300]);

    const long = client([status(503, { "Retry-After": "600" }), good], "empty");
    expect(await long.api.get("/fixtures")).toEqual([]);
    expect(await long.api.get("/standings")).toEqual([]);
    expect(long.api.calls()).toBe(1);
    expect(long.warnings[1]).toMatch(/cooldown/);
  });

  it.each([
    [{ plan: "Free plans do not have access to this season, try from 2022 to 2024." }, "plan"],
    [{ plan: "Your subscription ended." }, "plan"],
    [["Your subscription does not have access to this endpoint"], "plan"],
    [{ requests: "You have reached the request limit for the day" }, "quota"],
    [{ token: "Error/Missing application key." }, "account"],
    [{ access: "Your account is suspended" }, "account"],
  ])("names a refusal inside a 200 and never asks again (%j)", async (errors, kind) => {
    const { api, waited } = client([() => json({ errors, response: [] }), good]);
    await expect(api.get("/fixtures")).rejects.toThrow(/provider error/);
    expect(api.calls()).toBe(1);
    expect(waited).toEqual([300]);
    expect(api.refusal()).toMatchObject({ kind, message: expect.stringContaining("/fixtures") });
  });

  it("sends nothing more once the day's requests are spent", async () => {
    const { api, warnings } = client(
      [() => json({ errors: { requests: "You have reached the request limit for the day" } })],
      "empty",
    );
    await api.get("/fixtures");
    await api.get("/standings");
    expect(api.calls()).toBe(1);
    expect(warnings[1]).toMatch(/daily limit/);
  });

  it("does not repeat a 4xx or a page that is not JSON", async () => {
    for (const answer of [status(403), status(200)]) {
      const { api } = client([answer, good]);
      await expect(api.get("/fixtures")).rejects.toThrow();
      expect(api.calls()).toBe(1);
    }
  });

  it("reports what the provider says is left of the day", async () => {
    const { api } = client([
      () => json({ response: [] }),
      () =>
        new Response(JSON.stringify({ response: [] }), {
          headers: { "x-ratelimit-requests-remaining": "7421" },
        }),
    ]);
    await api.get("/status");
    expect(api.remainingToday()).toBeNull();
    await api.get("/status");
    expect(api.remainingToday()).toBe(7421);
  });
});
