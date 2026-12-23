// Loopback only. Exercise the script-only route with the real claim and
// persistence RPCs. A fake judge withholds all candidates before narration.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { claimRun, finishRun } from "@/lib/pundit/daily-orchestrator.server";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { recordSpend } from "@/lib/pundit/model-cost";
import * as model from "@/lib/pundit/model-stub.server";
import { syntheticDraft, useLocalDatabase } from "./editorial-fixture";

const day = "2026-12-11";
const fixture = "test_edition_" + day;

beforeEach(async () => {
  useLocalDatabase();
  vi.stubEnv("ENABLE_PRIVATE_REHEARSALS", "true");
  vi.stubEnv("PRELAUNCH_MODE", "true");
  vi.stubEnv("PUNDIT_MODEL_STUB", "true");
  vi.stubEnv("PUNDIT_MAX_ATTEMPTS", "1");
  vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "1.5");
  vi.stubEnv("CRON_SECRET", "local");
  await syntheticDraft(day);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function invoke(query: string, body = "{}") {
  const { Route } = await import("@/routes/api/internal/rehearsal");
  const { POST } = (
    Route.options as unknown as {
      server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
    }
  ).server.handlers;
  return POST({
    request: new Request("http://127.0.0.1/api/internal/rehearsal?" + query, {
      method: "POST",
      headers: { Authorization: "Bearer local" },
      body,
    }),
  });
}

it("validates intent, serialises paid work and records each private attempt exactly once", async () => {
  const original = model.stubResponse;
  const calls = vi.spyOn(model, "stubResponse").mockImplementation((label, context, user) => {
    recordSpend("claude-opus-4-8", { output_tokens: 40 });
    if (label === "hard-judge:factual_entailment")
      return { passed: false, failure: "Unverified fixture.", failedBeats: [] };
    return original(label, context, user);
  });
  const request = "matchId=" + fixture + "&token=" + randomUUID();
  const production = await claimRun({
    coverageDate: day,
    mode: "publication",
    requestId: randomUUID(),
  });
  try {
    const refused = await invoke(request);
    expect(calls).toHaveBeenCalledTimes(0);
    expect(refused.status).toBe(409);
  } finally {
    await finishRun({
      claimToken: production!.claim_token,
      runId: production!.id,
      status: "failed",
    });
  }

  for (const extra of ["&pundits=zen", "&matchId=b", "&token=", "&unknown=x"]) {
    expect((await invoke(request + extra)).status).toBe(400);
  }
  expect((await invoke(request, '{"pundit":"zen"}')).status).toBe(400);
  expect(calls).toHaveBeenCalledTimes(0);
  const results = await Promise.all([invoke(request), invoke(request)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  expect((await invoke(request)).status).toBe(409);
  expect(calls).toHaveBeenCalledTimes(91);
  const [receipt] = await serviceRest<unknown[]>(
    "editorial_runs?mode=eq.editorial&coverage_date=eq." + day + "&select=status,promise_checks",
  );
  expect(receipt).toMatchObject({
    status: "quarantined",
    promise_checks: { passed: false, spend: { totalUsd: 0.091 } },
  });
  expect(await serviceRest("rehearsal_runs?coverage_date=eq." + day + "&select=passed")).toEqual(
    [],
  );

  // An older operator can send a match ID without a retry token. Even
  // after a withheld result, repeating that same intent is read-only.
  const legacy = "matchId=" + fixture;
  const originalCall = await invoke(legacy);
  const repeatCall = await invoke(legacy);
  expect([originalCall.status, repeatCall.status, calls.mock.calls.length]).toEqual([
    200, 409, 182,
  ]);
  const next = await invoke(legacy + "&token=" + randomUUID());
  expect(next.status).toBe(200);
  expect((await invoke(legacy)).status).toBe(409);
  expect(calls).toHaveBeenCalledTimes(273);
});
