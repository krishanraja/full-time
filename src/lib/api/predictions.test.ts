import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/public/pundits.$id.predictions";

const get = (
  Route.options as unknown as {
    server: { handlers: { GET: (input: { params: { id: string } }) => Promise<Response> } };
  }
).server.handlers.GET;
const query = (id = "gaffer") => get({ params: { id } });
const read = vi.fn();
const forecast = {
  id: "12222222-0000-4123-8444-000000000001",
  pundit_id: "gaffer",
  match_id: "af_1234",
  kickoff_at: "2026-08-18T15:00:00Z",
  locked_at: "2026-08-18T10:00:00Z",
  shared_probabilities: { home: 0.55, draw: 0.2, away: 0.25 },
  pundit_probabilities: { home: 0.55, draw: 0.2, away: 0.25 },
  thesis: "Home to win",
  measurable_advantage: "Shots",
  indicator: "Attempts",
  expected_turning_point: "Full time",
  falsifier: "Fewer attempts",
  evaluation_rule: { metric: "home_shot_margin", operator: "gte", value: 0 },
  status: "wrong",
  receipt: "The away team won.",
  settled_at: "2026-08-18T17:00:00Z",
};
const scores = {
  brier_score: 0.91,
  log_loss: 1.39,
  settlement: { outcome: "away", rule: forecast.evaluation_rule, observed: -1 },
};
const hidden = { brier_score: null, log_loss: null, settlement: null };

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://database.invalid");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "public-test-key");
  vi.stubEnv("PUBLIC_FORECAST_SCORES_ENABLED", "false");
  vi.stubGlobal("fetch", read);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("the compatibility predictions reader", () => {
  it.each(["false", undefined, "TRUE"])(
    "omits disabled columns when the setting is %s",
    async (value) => {
      vi.stubEnv("PUBLIC_FORECAST_SCORES_ENABLED", value);
      read.mockImplementation((url: string) => {
        const fields = new URL(url).searchParams.get("select")!.split(",");
        if (Object.keys(scores).some((key) => fields.includes(key)))
          return Response.json({ error: "restricted" }, { status: 403 });
        return Response.json([forecast]);
      });
      const response = await query();
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(await response.json()).toEqual([{ ...forecast, ...hidden }]);
      expect(read).toHaveBeenCalledTimes(1);
      expect(read.mock.calls[0][1].headers.apikey).toBe("public-test-key");
    },
  );

  it.each(["false", "true"])(
    "limits the response to the selected fields with scores %s",
    async (value) => {
      vi.stubEnv("PUBLIC_FORECAST_SCORES_ENABLED", value);
      const extra = { internal: "Private note" };
      read.mockResolvedValue(
        Response.json([
          {
            ...forecast,
            ...scores,
            ...extra,
            settlement: { ...scores.settlement, ...extra },
            evaluation_rule: { ...forecast.evaluation_rule, ...extra },
            shared_probabilities: { ...forecast.shared_probabilities, internal: 0.71 },
          },
        ]),
      );
      const response = await query();
      expect(await response.json()).toEqual([
        { ...forecast, ...(value === "true" ? scores : hidden) },
      ]);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      const fields = new URL(read.mock.calls[0][0]).searchParams.get("select")!.split(",");
      const expected = { ...forecast, ...(value === "true" ? scores : {}) };
      expect(fields.sort()).toEqual(Object.keys(expected).sort());
    },
  );

  it("retains open calls under the existing contract without publishing scores", async () => {
    const open = { ...forecast, status: "open", receipt: null, settled_at: null };
    read.mockResolvedValue(Response.json([open]));
    expect(await (await query()).json()).toEqual([{ ...open, ...hidden }]);
  });

  it("preserves a legitimate empty response", async () => {
    read.mockResolvedValue(Response.json([]));
    const response = await query();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([]);
  });

  it.each([
    new Response("Private", { status: 403 }),
    Response.json({ error: "Private" }),
    Response.json([{ ...forecast, pundit_id: "zen" }]),
    Response.json(Array(101).fill(forecast)),
    Response.json([{ pundit_id: "gaffer" }]),
  ])("reports a failed or invalid read without replay or caching", async (source) => {
    read.mockResolvedValue(source);
    const response = await query();
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(await response.json()).toEqual({ error: "Predictions unavailable." });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown pundits before the ledger is read", async () => {
    expect((await query("anonymous")).status).toBe(400);
    expect(read).not.toHaveBeenCalled();
  });
});
