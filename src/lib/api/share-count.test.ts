import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/pundit/service-rest.server", () => ({ serviceRpc: db.rpc }));

import { recordShareCount, shareWeek, shareWeekResponse } from "./share-count.server";

const LISTENER = "11111111-1111-4111-8111-111111111111";
const SHOW = "22222222-2222-4222-8222-222222222222";
const POST = "TT_CLASH_CLIP_C01_H01_V1_20261020";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");
const call = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://fulltime.fm/api/public/share-count", {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "user-agent": "Mozilla/5.0 iPhone", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const visit = { action: "visit", listener: LISTENER };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-21T07:30:00Z") });
  vi.stubEnv("VITE_SHARE_COUNTING_SINCE", "2026-12-14");
  vi.stubEnv("CRON_SECRET", "test-only");
  db.rpc.mockReset().mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("recording shared links", () => {
  it.each(["", "yes", "2026-12-22"])("stores nothing while the switch is %j", async (since) => {
    vi.stubEnv("VITE_SHARE_COUNTING_SINCE", since);
    const request = call(visit);
    expect((await recordShareCount(request)).status).toBe(404);
    expect(request.bodyUsed).toBe(false);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("stores no robot, no other site's request and nothing malformed", async () => {
    const robot = { "user-agent": "facebookexternalhit/1.1" };
    expect((await recordShareCount(call(visit, robot))).status).toBe(204);
    expect((await recordShareCount(call(visit, { "sec-fetch-site": "cross-site" }))).status).toBe(
      403,
    );
    for (const bad of [
      "{",
      {},
      { action: "visit", listener: "me" },
      { action: "finish", listener: LISTENER },
    ])
      expect((await recordShareCount(call(bad))).status).toBe(400);
    expect((await recordShareCount(call("x".repeat(2001)))).status).toBe(413);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("stores hashes, and only a well-formed token or post name", async () => {
    const token = "A".repeat(22);
    await recordShareCount(call({ ...visit, token, creative: POST }));
    expect(db.rpc).toHaveBeenLastCalledWith("record_first_visit", {
      p_listener_hash: sha(LISTENER),
      p_token_hash: sha(token),
      p_creative_id: POST,
    });
    await recordShareCount(call({ ...visit, token: "guess", creative: "me@example.com" }));
    expect(db.rpc).toHaveBeenLastCalledWith("record_first_visit", {
      p_listener_hash: sha(LISTENER),
      p_token_hash: null,
      p_creative_id: null,
    });
  });

  it("makes a new unguessable token each time and stores only its hash", async () => {
    db.rpc.mockResolvedValue(true);
    const body = { action: "share", listener: LISTENER, drop: SHOW, pundit: "zen", asset: "show" };
    const tokens = [];
    for (let i = 0; i < 2; i++) {
      const { token } = await (await recordShareCount(call(body))).json();
      expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(db.rpc.mock.lastCall![1].p_token_hash).toBe(sha(token));
      expect(JSON.stringify(db.rpc.mock.lastCall)).not.toContain(token);
      tokens.push(token);
    }
    expect(tokens[0]).not.toBe(tokens[1]);
    db.rpc.mockResolvedValue(false);
    expect((await recordShareCount(call(body))).status).toBe(404);
  });
});

describe("the weekly count", () => {
  const rows = [
    { metric: "attributed_new_completers", creative_id: null, value: 1 },
    { metric: "brand_post_new_listeners", creative_id: null, value: 2 },
    { metric: "brand_post_new_listeners", creative_id: POST, value: 2 },
    { metric: "untokenised_new_listeners", creative_id: null, value: 0 },
    { metric: "shares_created", creative_id: null, value: 3 },
    { metric: "sharing_listeners", creative_id: null, value: 2 },
  ];

  it("reports the row the growth repository reads", async () => {
    db.rpc.mockResolvedValue(rows);
    const week = await shareWeek("2026-12-14");
    expect(week).toMatchObject({ schema_version: 1, product: "fulltime" });
    expect(week.observations[0]).toEqual({
      metric: "attributed_new_completers",
      value: 1,
      source: "fulltime-product",
      query_ref: "fulltime:first-touch-finish-7d:v1",
      window_start: "2026-12-14",
      window_end: "2026-12-20",
      observed_at: "2026-12-21T07:30:00.000+00:00",
      status: "measured",
    });
    expect(week.observations.find((row) => row.metric === "sharing_listeners")).toMatchObject({
      value: 2,
      query_ref: "fulltime:distinct-sharers:v1",
      status: "measured",
    });
    expect(week.observations.filter((row) => "creative_id" in row)).toMatchObject([
      { metric: "brand_post_new_listeners", creative_id: POST, value: 2 },
    ]);
  });

  it.each(["", "2026-12-15"])(
    "calls a week missing, not zero, with counting from %j",
    async (since) => {
      vi.stubEnv("VITE_SHARE_COUNTING_SINCE", since);
      const week = await shareWeek("2026-12-14");
      expect(week.observations).toHaveLength(5);
      for (const row of week.observations)
        expect(row).toMatchObject({ value: null, status: "missing" });
      expect(db.rpc).not.toHaveBeenCalled();
    },
  );

  it("answers only the scheduler, and only for seven finished days", async () => {
    db.rpc.mockResolvedValue(rows);
    const ask = (start: string, secret = "test-only") =>
      shareWeekResponse(
        new Request(`https://fulltime.fm/api/internal/share-week?start=${start}`, {
          headers: { authorization: `Bearer ${secret}` },
        }),
      );
    expect((await ask("2026-12-14", "wrong")).status).toBe(401);
    expect((await ask("2026-12-14")).status).toBe(200);
    for (const bad of ["", "2026-12-15", "2026-02-30", "last week"])
      expect((await ask(bad)).status).toBe(400);
    db.rpc.mockRejectedValue(new Error("down"));
    expect((await ask("2026-12-14")).status).toBe(503);
  });
});
