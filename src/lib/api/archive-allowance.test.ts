import { beforeEach, describe, expect, it, vi } from "vitest";
import { readAllowance, requestRecording } from "./archive-allowance.server";

const { send, pipeline } = vi.hoisted(() => ({ send: vi.fn(), pipeline: vi.fn() }));
vi.mock("./episode-pipeline.functions", () => ({ runEpisodePipeline: pipeline }));
vi.mock("@/integrations/supabase/client.server", async () => {
  const { createClient } = await import("@supabase/supabase-js");
  return {
    supabaseAdmin: createClient("https://archive.invalid", "local-only", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (url, init) => send(new Request(url, init)) },
    }),
  };
});

const owner = "listener";
const match = "one";
const paid = {
  plan: "pro",
  subscription_status: "active",
  current_period_end: "2099-01-01T00:00:00Z",
};
const denied = (code = "42501") =>
  Response.json({ code, message: "private detail" }, { status: 403 });
const count = (n: string) => new Response(null, { headers: { "content-range": "*/" + n } });

beforeEach(() => {
  send.mockReset();
  pipeline.mockReset();
});

describe("legacy archive allowance", () => {
  it.each([
    [{ plan: "free" }, "0", 3, 3],
    [{ plan: "free" }, "9", 3, 0],
    [paid, "4", 25, 21],
  ] as const)(
    "counts nonfailed requests since UTC midnight, profile %o",
    async (row, used, dailyLimit, remainingToday) => {
      send.mockImplementation((r: Request) =>
        r.method === "HEAD" ? count(used) : Response.json([row]),
      );
      expect(await readAllowance(owner)).toEqual({ dailyLimit, remainingToday });
      const calls = send.mock.calls.map(([req]) => req as Request);
      expect(calls).toHaveLength(2);
      const head = calls.find((r) => r.method === "HEAD")!;
      const filter = new URL(head.url).searchParams;
      expect(head.headers.get("prefer")).toContain("count=exact");
      expect(filter.get("created_at")).toMatch(/^gte\.\d{4}-\d\d-\d\dT00:00:00Z$/);
      expect(filter.get("status")).toBe("neq.failed");
      expect(filter.get("user_id")).toBe("eq.listener");
    },
  );
  it.each(["no access", "missing", "invalid", "-1", "9007199254740992"])(
    "refuses an unverified count of %s",
    async (n) => {
      send.mockImplementation((r: Request) => {
        if (r.method !== "HEAD") return Response.json([paid]);
        if (n === "no access") return denied();
        return n === "missing" ? new Response(null) : count(n);
      });
      expect(await readAllowance(owner)).toBeNull();
    },
  );
  it.each([true, false])(
    "keeps browsing available without a profile, denied %s",
    async (blocked) => {
      send.mockImplementation((r: Request) =>
        r.method === "HEAD" ? count("0") : blocked ? denied() : Response.json([]),
      );
      expect(await readAllowance(owner)).toBeNull();
    },
  );
});

const start = { id: "reserved" };
const complete = { id: "reserved", status: "done", episode_id: "heard" };
const returned = { id: "reserved", status: "failed", episode_id: null };
describe("legacy archive reservations", () => {
  it.each([
    ["23514", /No narrations/],
    ["23505", /already/],
    ["42501", /couldn’t confirm/],
  ] as const)("blocks before the pipeline on %s", async (code, reason) => {
    send.mockResolvedValueOnce(denied(code));
    await expect(requestRecording(owner, match)).rejects.toThrow(reason);
    expect(pipeline).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("records a single success against the reserved request", async () => {
    send.mockResolvedValueOnce(Response.json(start)).mockResolvedValueOnce(Response.json(complete));
    pipeline.mockResolvedValueOnce({ episodeId: "heard" });
    await requestRecording(owner, match);
    expect(pipeline).toHaveBeenCalledExactlyOnceWith(match);
    const [insert, update] = send.mock.calls.map(([r]) => r as Request);
    expect(await insert.json()).toEqual({ user_id: owner, match_id: match, status: "running" });
    expect(update.method).toBe("PATCH");
    expect(update.url).toContain("id=eq.reserved");
    expect(update.url).toContain("status=eq.running");
    expect(await update.json()).toMatchObject({ status: "done", episode_id: "heard" });
  });
  it("recovers a committed episode after losing the reply", async () => {
    send
      .mockResolvedValueOnce(Response.json(start))
      .mockResolvedValueOnce(Response.json([{ id: "heard" }]))
      .mockResolvedValueOnce(Response.json(complete));
    pipeline.mockRejectedValueOnce(new Error("unavailable"));
    await requestRecording(owner, match);
    expect(pipeline).toHaveBeenCalledTimes(1);
    expect(await send.mock.calls[2][0].json()).toMatchObject({
      status: "done",
      episode_id: "heard",
    });
  });
  it("never releases the place when the episode lookup fails", async () => {
    send.mockResolvedValueOnce(Response.json(start)).mockResolvedValueOnce(denied());
    pipeline.mockRejectedValueOnce(new Error("lost reply"));
    await expect(requestRecording(owner, match)).rejects.toThrow(/couldn’t confirm/);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it.each([
    [returned, /Nothing was counted/],
    [null, /couldn’t confirm/],
    [complete, /couldn’t confirm/],
    [{ ...returned, id: "unrelated" }, /couldn’t confirm/],
  ] as const)(
    "only promises a restored place with matching confirmation %o",
    async (confirmation, message) => {
      send
        .mockResolvedValueOnce(Response.json(start))
        .mockResolvedValueOnce(Response.json([]))
        .mockResolvedValueOnce(confirmation ? Response.json(confirmation) : denied());
      pipeline.mockRejectedValueOnce(new Error("private detail"));
      await expect(requestRecording(owner, match)).rejects.toThrow(message);
      expect(await send.mock.calls[2][0].json()).toEqual({
        status: "failed",
        episode_id: null,
        error: "No episode recorded",
      });
    },
  );
});
