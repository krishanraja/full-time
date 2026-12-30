import { describe, expect, it, vi } from "vitest";
import {
  editorialMode,
  editorialRequest,
  manualRunToken,
  publicRunOutcome,
} from "./editorial-request";
import { showBlocker } from "../pundit/show-eligibility";

const input = (query: string) =>
  editorialRequest(new URLSearchParams(query), new Date("2026-12-21T04:45:00Z"));
it.each([
  "runId=",
  "runId=run-1",
  "pundit=zen",
  "attempt=1",
  "pundits=zen&unexpected=yes",
  "pundits=zen&attempts=1&attempts=1",
  "token=",
  "token=contains%0Anewline",
  "date=2026-12-21",
  "date=2026-11-31",
  "date=2026-12-22",
  "date=2026-12-17&date=2026-12-20",
  "attempts=1x",
  "attempts=0",
  "attempts=11",
  "matchId=test%26attempts%3D9",
  "pundits=zen,unknown",
  "pundits=zen,zen",
  "pundits=",
])("rejects a bad run before dispatch (%s)", (q) => expect(input(q)).toBeNull());
it("preserves the daily schedule and a small explicit diagnostic", () => {
  expect(input("")).toMatchObject({
    coverageDate: "2026-12-20",
    punditIds: undefined,
    maxAttempts: undefined,
  });
  expect(input("date=2026-12-19&matchId=af_21&pundits=zen&attempts=1")).toEqual({
    coverageDate: "2026-12-19",
    matchId: "af_21",
    punditIds: ["zen"],
    maxAttempts: 1,
  });
});
const match = {
  id: "a",
  league_id: "af_39",
  kickoff_at: "2026-12-20T15:00:00Z",
  status: "finished",
  home_team_id: "home",
  away_team_id: "away",
  home_score: 1,
  away_score: 0,
  context: { feeds_agree: true },
  events: [{ type: "own_goal", team_id: "home" }],
};
it.each([
  { league_id: "other" },
  { home_score: 0 },
  { events: [{ type: "goal", team_id: "away" }] },
  { context: null },
  { context: { feeds_agree: false } },
  { kickoff_at: "2026-12-21T15:00:00Z" },
  { events: [], home_score: 0 },
  { status: "live" },
])("holds an ineligible manual selection (%j)", (patch) =>
  expect(showBlocker({ ...match, ...patch }, "2026-12-20")).toBeTruthy(),
);
it("checks goals by side and preserves an unconfirmed score as unknown", () => {
  expect(showBlocker(match, "2026-12-20")).toBeNull();
  const singleSource = { ...match, context: { feeds_agree: null } };
  expect(showBlocker(singleSource)).toBeNull();
  expect(showBlocker(singleSource, "2026-12-20", true)).toMatch(/agreement/);
  expect(showBlocker(match, "2026-12-20", true)).toBeNull();
});

const start = vi.hoisted(() =>
  vi.fn<(_flow: unknown, _args: { runToken: string }[]) => Promise<{ runId: string }>>(
    async () => ({ runId: "fixture-only" }),
  ),
);
const getRun = vi.hoisted(() =>
  vi.fn(() => ({
    exists: true,
    status: "running",
    workflowName: "daily",
    createdAt: new Date("2026-12-21T04:45:00Z"),
  })),
);
vi.mock("workflow/api", () => ({ start, getRun }));
vi.mock("@/workflows/daily-pundit", () => ({ dailyPunditWorkflow: vi.fn() }));
it("dispatches only a validated subset and keeps the scheduled default", async () => {
  const { Route } = await import("@/routes/api/internal/daily-rehearsal");
  const handlers = (
    Route.options as unknown as {
      server: {
        handlers: Record<"GET" | "POST", (input: { request: Request }) => Promise<Response>>;
      };
    }
  ).server.handlers;
  vi.stubEnv("CRON_SECRET", "synthetic");
  vi.stubEnv("PRELAUNCH_MODE", "true");
  vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "true");
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T04:45:00Z"));
  const invoke = (query: string, method: "GET" | "POST" = "POST") =>
    handlers[method]({
      request: new Request("http://127.0.0.1/api/internal/daily-rehearsal?" + query, {
        method,
        headers: { Authorization: "Bearer synthetic" },
      }),
    });
  try {
    expect((await invoke("date=2026-12-20&pundits=unknown")).status).toBe(400);
    expect((await invoke("date=2026-11-31")).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
    expect((await invoke("date=2026-12-20&pundits=zen&attempts=1")).status).toBe(202);
    expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
      expect.objectContaining({
        coverageDate: "2026-12-20",
        mode: "full_rehearsal",
        punditIds: ["zen"],
        maxAttempts: 1,
      }),
    ]);
    expect((await invoke("", "GET")).status).toBe(202);
    expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
      expect.objectContaining({ coverageDate: "2026-12-20", punditIds: undefined }),
    ]);
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});

const invoke = async (method: "GET" | "POST", query: string, body?: string) => {
  const { Route } = await import("@/routes/api/internal/daily-rehearsal");
  const handlers = (
    Route.options as unknown as {
      server: { handlers: Record<typeof method, (arg: { request: Request }) => Promise<Response>> };
    }
  ).server.handlers;
  return handlers[method]({
    request: new Request("http://127.0.0.1/api/internal/daily-rehearsal?" + query, {
      method,
      headers: { Authorization: "Bearer synthetic" },
      body,
    }),
  });
};

async function livePosture(check: () => Promise<void>) {
  start.mockClear();
  getRun.mockClear();
  vi.stubEnv("CRON_SECRET", "synthetic");
  vi.stubEnv("PRELAUNCH_MODE", "false");
  vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "true");
  vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "true");
  try {
    await check();
  } finally {
    vi.unstubAllEnvs();
  }
}

it.each([
  ["GET", "runId="],
  ["GET", "runId=x&runId=y"],
  ["GET", "runId=invalid%20id"],
  ["GET", "runId=run_test&date=2026-01-01"],
  ["POST", "runId=run_test"],
  ["GET", "pundits=zen"],
  ["POST", "date=2026-12-20&pundit=zen"],
  ["POST", "date=2026-12-20&token=daily/2026-12-20"],
  ["POST", "date=2026-12-20&token=script/af_21"],
  ["POST", "date=2026-12-20&attempt=1"],
  ["POST", "date=2026-12-20", '{"pundits":["zen"]}'],
  ["POST", "date=2026-12-20&pundits=zen", "unexpected"],
  ["POST", "date=2026-12-20", " ".repeat(512)],
] as const)("cannot widen %s %s into work", (method, query, body?: string) =>
  livePosture(async () => {
    expect((await invoke(method, query, body)).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
    expect(getRun).not.toHaveBeenCalled();
  }),
);

it("can observe an existing run even when new work is paused", () =>
  livePosture(async () => {
    vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "false");
    vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "false");
    const status = await invoke("GET", "runId=wrun_demo-1");
    expect(status.status).toBe(200);
    expect((await status.json()).status).toBe("running");
    expect(status.headers.get("cache-control")).toMatch(/no-store/);
    expect(getRun).toHaveBeenCalledWith("wrun_demo-1");
    expect(start).not.toHaveBeenCalled();
  }));

it("keeps an explicit diagnostic private, even on an enabled publisher", () =>
  livePosture(async () => {
    const result = await invoke("POST", "date=2026-12-20&pundits=stats&attempts=1", "{}");
    expect(result.status).toBe(202);
    expect(start).toHaveBeenCalledWith(expect.any(Function), [
      expect.objectContaining({
        mode: "full_rehearsal",
        punditIds: ["stats"],
        maxAttempts: 1,
      }),
    ]);
  }));

it("refuses diagnostics when the private path is paused", () =>
  livePosture(async () => {
    vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "false");
    expect((await invoke("POST", "date=2026-12-20&attempts=1", "{}")).status).toBe(409);
    expect((await invoke("POST", "date=2026-12-20&pundits=gaffer")).status).toBe(409);
    expect(start).not.toHaveBeenCalled();
  }));

it("keeps ordinary scheduled publication separate from diagnostics", () =>
  livePosture(async () => {
    expect((await invoke("GET", "")).status).toBe(202);
    expect(start).toHaveBeenCalledWith(expect.any(Function), [
      expect.objectContaining({
        mode: "publication",
        punditIds: undefined,
        maxAttempts: undefined,
      }),
    ]);
  }));

it.each([
  [{ skipped: true }, "skipped"],
  [{ published: false, promise: { passed: false } }, "withheld"],
  [{ published: false, promise: { passed: true } }, "private_pass"],
  [{ published: true, promise: { passed: true } }, "published"],
  [{ published: true, promise: { passed: false } }, "unknown"],
  [{}, "unknown"],
  [null, "unknown"],
] as const)("keeps workflow completion distinct from the editorial result %#", (payload, want) => {
  expect(publicRunOutcome(payload)).toBe(want);
});

it("uses the same scheduled ID all day and a separate namespace for deliberate retries", () =>
  livePosture(async () => {
    vi.useFakeTimers();
    try {
      for (const hour of ["04", "05"]) {
        vi.setSystemTime(new Date("2026-12-21T" + hour + ":45:00Z"));
        expect((await invoke("GET", "")).status).toBe(202);
        expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
          expect.objectContaining({ runToken: "scheduled:2026-12-20:publication" }),
        ]);
      }
      for (const token of ["gh-123", "gh-123", "gh-124"]) {
        expect((await invoke("POST", "date=2026-12-20&token=" + token, "{}")).status).toBe(202);
        expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
          expect.objectContaining({ runToken: "manual:" + token }),
        ]);
      }
      expect((await invoke("POST", "token=gh-123", "{}")).status).toBe(400);
      vi.setSystemTime(new Date("2026-12-22T04:45:00Z"));
      expect((await invoke("POST", "token=gh-123", "{}")).status).toBe(400);
      expect((await invoke("POST", "date=2026-12-20&token=gh-123", "{}")).status).toBe(202);
      expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
        expect.objectContaining({ runToken: "manual:gh-123", coverageDate: "2026-12-20" }),
      ]);
      await invoke("GET", "");
      expect(start).toHaveBeenLastCalledWith(expect.any(Function), [
        expect.objectContaining({ runToken: "scheduled:2026-12-21:publication" }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  }));

it("never retargets an undated manual dispatch after midnight", () =>
  livePosture(async () => {
    for (const query of ["", "matchId=af_21", "pundits=zen", "attempts=1"]) {
      expect((await invoke("POST", query, "{}")).status).toBe(400);
    }
    expect(start).not.toHaveBeenCalled();
  }));

it("keeps an unkeyed manual dispatch stable across equivalent requests and a change of mode", () =>
  livePosture(async () => {
    async function key(query: string) {
      expect((await invoke("POST", query, "{}")).status).toBe(202);
      return start.mock.lastCall![1][0].runToken;
    }
    const day = "date=2026-12-20";
    const release = await key(day);
    expect(release).toMatch(/^manual:/);
    const two = await key(day + "&pundits=zen,gaffer&attempts=1");
    expect(await key("attempts=1&pundits=gaffer,%20zen&" + day)).toBe(two);
    expect(two).not.toBe(release);
    expect(await key(day + "&pundits=zen")).not.toBe(two);
    expect(await key(day + "&matchId=af_21")).not.toBe(release);
    expect(await key("date=2026-12-19")).not.toBe(release);
    vi.stubEnv("PRELAUNCH_MODE", "true");
    expect(await key(day)).toBe(release);
  }));

describe("a lower model budget for one manual run", () => {
  const read = (budget: string) =>
    editorialRequest(new URLSearchParams({ date: "2026-12-19", budget }), new Date("2026-12-30"));
  it("is read in dollars and leaves the run able to reach review", () => {
    const parsed = read("1.30");
    expect(parsed?.budgetUsd).toBe(1.3);
    expect(editorialMode(parsed!, false)).toBe("publication");
    expect(manualRunToken(parsed!, null)).toMatch(/budget-1\.3$/);
  });
  it.each(["", "0", "0.00", "6.01", "9", "-1", "1e1", "1.305"])("refuses %j", (budget) => {
    expect(read(budget)).toBeNull();
  });
});
