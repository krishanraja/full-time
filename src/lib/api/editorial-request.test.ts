import { expect, it, vi } from "vitest";
import { editorialRequest } from "./editorial-request";
import { showBlocker } from "../pundit/show-eligibility";

const input = (query: string) =>
  editorialRequest(new URLSearchParams(query), new Date("2026-12-21T04:45:00Z"));
it.each([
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
  expect(showBlocker({ ...match, context: { feeds_agree: null } })).toBeNull();
});

const start = vi.hoisted(() => vi.fn(async () => ({ runId: "fixture-only" })));
vi.mock("workflow/api", () => ({ start }));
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
    expect((await invoke("pundits=unknown")).status).toBe(400);
    expect((await invoke("date=2026-11-31")).status).toBe(400);
    expect(start).not.toHaveBeenCalled();
    expect((await invoke("pundits=zen&attempts=1")).status).toBe(202);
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
