// Only the isolated runner may seed the sixty test matches and placeholder
// verdicts. All requests stay on loopback. No collection or providers.
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { comparisonFixture, syntheticDraft, useLocalDatabase } from "./editorial-fixture";
import { buildEvaluationCorpus } from "@/lib/pundit/evaluation-corpus.server";
import { idealRehearsal } from "./release-fixture";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { PUNDIT_IDS } from "@/lib/pundit/types";
import { getPunditSpec } from "@/lib/pundit/specs";
import * as model from "@/lib/pundit/model-stub.server";
import { Route } from "@/routes/api/internal/evaluation-run";

const run = (
  Route.options as unknown as {
    server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;
function invoke(query: string, body = "{}") {
  return run({
    request: new Request("http://127.0.0.1/api/internal/evaluation-run?" + query, {
      method: "POST",
      headers: { Authorization: "Bearer local" },
      body,
    }),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.runIf(process.env.FT_TEST_DISPOSABLE_STATE === "true")(
  "never replaces a reviewed script, fills only missing current voices and serialises retries",
  async () => {
    useLocalDatabase();
    vi.stubEnv("ENABLE_EVALUATION_RUNS", "true");
    vi.stubEnv("PRELAUNCH_MODE", "true");
    vi.stubEnv("PUNDIT_MODEL_STUB", "true");
    vi.stubEnv("PUNDIT_MAX_ATTEMPTS", "1");
    vi.stubEnv("CRON_SECRET", "local");
    const used = idealRehearsal().evaluation_matches;
    for (let i = 0; i < 11; i++) {
      const draft = await syntheticDraft("2026-05-" + (i < 6 ? 18 + i : 19 + i));
      used[i].match_id = draft.base.pack.matchId;
    }
    const [a, b, c, d, e, f, ...additional] = used.map((m) => m.match_id);
    await serviceRest("matches", {
      method: "POST",
      body: used.slice(11).map((m) => ({
        id: m.match_id,
        kickoff_at: "2026-05-17T15:00:00Z",
        season: 2026,
        league_id: "af_39",
        home_team_id: a + "_home",
        away_team_id: a + "_away",
        status: "scheduled",
      })),
    });
    await serviceRest("evaluation_matches", {
      method: "POST",
      body: used.map((m) => ({ ...m, source: "isolated-test" })),
    });
    // An existing manifest short-circuits without reading any fixture pool.
    const before = vi.spyOn(globalThis, "fetch");
    expect(await buildEvaluationCorpus()).toEqual({ skipped: true, reason: "existing_manifest" });
    expect(before).toHaveBeenCalledTimes(1);
    expect(String(before.mock.calls[0][0])).toContain("/evaluation_matches?");
    before.mockRestore();
    const stored = [a, b].flatMap((match_id) =>
      PUNDIT_IDS.slice(0, 5).map((pundit_id) => ({
        id: randomUUID(),
        match_id,
        pundit_id,
        spec_version: getPunditSpec(pundit_id).version,
        harness_version: "pundit-v1-stub",
        blind_label: randomUUID(),
        candidate: { text: "Keep this reviewed version." },
        status: "approved",
        hard_gate_pass: true,
        qualitative_scores: { clarity: 5 },
        attempts: 1,
      })),
    );
    stored.push({ ...stored[5], id: randomUUID(), blind_label: randomUUID(), spec_version: 99 });
    await serviceRest("evaluation_runs", { method: "POST", body: stored });
    const prior = stored[0];
    await serviceRest("evaluation_reviews", {
      method: "POST",
      body: {
        evaluation_run_id: prior.id,
        reviewer_panel: "analyst",
        persona_guess: prior.pundit_id,
      },
    });
    const original = model.stubResponse;
    const stub = vi.spyOn(model, "stubResponse").mockImplementation((label, context, user) => {
      if (label === "hard-judge:factual_entailment")
        return { passed: false, failure: "Synthetic hold.", failedBeats: [] };
      return original(label, context, user);
    });
    const writers = () =>
      stub.mock.calls.map(([label]) => label).filter((label) => label.startsWith("writer:"));
    const request = (id: string) => "matchId=" + id;
    const missing = "writer:" + PUNDIT_IDS.at(-1);
    const reference = await comparisonFixture(
      "Short reference solely for an isolated permission test.",
    );
    await reference.expire();
    try {
      const refused = await invoke(request(a));
      expect.soft(refused.status).toBe(409);
      expect.soft(stub.mock.calls.length).toBe(0);
      expect.soft(await serviceRest("evaluation_runs?status=eq.reserved&select=id")).toEqual([]);
    } finally {
      await reference.quarantine();
    }
    // The selected match can become disputed after the manifest is signed.
    const agreement = (match: string, value: boolean | null) =>
      serviceRest("match_context?match_id=eq." + match, {
        method: "PATCH",
        body: { feeds_agree: value },
      });
    await agreement(a, false);
    try {
      const disputed = await invoke(request(a));
      expect.soft(disputed.status).toBe(409);
      expect.soft(stub.mock.calls.length).toBe(0);
      expect
        .soft(await serviceRest("evaluation_runs?match_id=eq." + a + "&select=id"))
        .toHaveLength(5);
    } finally {
      await agreement(a, true);
    }
    const first = await invoke(request(a));
    expect.soft(first.status).toBe(200);
    expect.soft(writers()).toEqual([missing]);
    expect.soft(await first.json()).toMatchObject({
      processed: 1,
      remainingMatches: 59,
      summaries: [{ matchId: a, variants: 1 }],
    });
    expect.soft(await serviceRest("evaluation_runs?id=eq." + prior.id)).toMatchObject([prior]);
    stub.mockClear();
    // Missing confirmation is still part of the poor-data test set.
    await agreement(b, null);
    const second = await invoke(request(b)).finally(() => agreement(b, true));
    expect.soft(second.status).toBe(200);
    expect.soft(writers()).toEqual([missing]);
    expect.soft(await second.json()).toMatchObject({ processed: 1, remainingMatches: 58 });
    stub.mockClear();
    expect
      .soft(await (await invoke(request(b))).json())
      .toMatchObject({ processed: 0, remainingMatches: 58 });
    expect.soft(stub.mock.calls.length).toBe(0);

    const parallel = await Promise.all(Array.from({ length: 4 }, () => invoke(request(c))));
    const results = await Promise.all(
      parallel.map(async (r) => ({ status: r.status, body: await r.json() })),
    );
    expect(results.filter((r) => r.status === 200 && r.body.processed === 1)).toHaveLength(1);
    expect(results.every((r) => r.status === 409 || r.status === 200)).toBe(true);
    expect.soft(writers()).toHaveLength(6);
    expect.soft(await serviceRest("evaluation_runs?match_id=eq." + c)).toHaveLength(6);
    stub.mockClear();
    for (const suffix of ["&limit=0", "&limit=4", "&matchId=x", "&attempts=3", "&limit=2x"]) {
      expect.soft((await invoke(request(d) + suffix)).status).toBe(400);
    }
    expect.soft((await invoke(request(d), '{"limit":2}')).status).toBe(400);
    expect.soft(stub.mock.calls.length).toBe(0);
    // The first case loses the reservation response before a single charge.
    // The second loses a confirmed patch. A repeat sees the stored decision.
    const local = globalThis.fetch;
    let lost: "POST" | "PATCH" | undefined = "POST";
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const response = await local(input, init);
      if (
        lost &&
        new URL(input instanceof Request ? input.url : String(input)).pathname.endsWith(
          "/evaluation_runs",
        ) &&
        init.method === lost &&
        response.ok
      ) {
        lost = undefined;
        await response.arrayBuffer();
        throw Error("Lost local reply");
      }
      return response;
    });
    expect((await invoke(request(d))).status).toBe(409);
    expect((await invoke(request(d))).status).toBe(409);
    expect(stub.mock.calls.length).toBe(0);
    const active = await serviceRest<unknown[]>(
      "evaluation_runs?match_id=eq." + d + "&status=eq.reserved&select=attempts,hard_gate_pass",
    );
    expect(active).toEqual(Array(6).fill({ attempts: 0, hard_gate_pass: false }));
    lost = "PATCH";
    expect((await invoke(request(e))).status).toBe(409);
    expect(writers()).toHaveLength(6);
    stub.mockClear();
    expect(await (await invoke(request(e))).json()).toMatchObject({
      processed: 0,
      remainingMatches: 56,
      reservedScripts: 6,
    });
    expect(stub.mock.calls.length).toBe(0);
    expect(await serviceRest("evaluation_runs?harness_version=eq.pundit-v1&select=id")).toEqual([]);
    await expect(
      serviceRest("evaluation_runs?id=eq." + prior.id, {
        method: "PATCH",
        body: { candidate: { text: "replace under the same review" } },
      }),
    ).rejects.toThrow();
    expect(await serviceRest("evaluation_runs?id=eq." + prior.id)).toMatchObject([prior]);
    // Renewing a licence or moving an approval later cannot retroactively
    // authorise interrupted work. Each case keeps the six original reservations.
    const generators = await import("@/lib/pundit/pundit-generator.server");
    const cases = ["reservation", "claims", "writers", "dispute", "approval"] as const;
    for (const [index, phase] of cases.entries()) {
      const match = additional[index];
      const source = await comparisonFixture("An isolated excerpt for a mid-run change.");
      const approval = (value: boolean) =>
        serviceRest("evaluation_matches?match_id=eq." + match, {
          method: "PATCH",
          body: { founder_approved: value },
        });
      const claim = generators.generateClaimLaboratory;
      const writers = generators.generateEvaluationPundits;
      const onClaim = vi.spyOn(generators, "generateClaimLaboratory");
      const onWrite = vi.spyOn(generators, "generateEvaluationPundits");
      const fetch = globalThis.fetch;
      let changed = false;
      if (phase === "reservation") {
        vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
          const response = await fetch(input, init);
          if (
            !changed &&
            init?.method === "POST" &&
            String(input).includes("/evaluation_runs?") &&
            response.ok
          ) {
            changed = true;
            await source.expire();
          }
          return response;
        });
      } else if (phase === "claims" || phase === "dispute") {
        onClaim.mockImplementationOnce(async (pack) => {
          const result = await claim(pack);
          if (phase === "claims")
            await source.edit("An updated synthetic reference after the claims.");
          else await agreement(match, false);
          changed = true;
          return result;
        });
      } else {
        onWrite.mockImplementationOnce(async (options) => {
          const result = await writers(options);
          if (phase === "writers") await source.expire();
          else await approval(false);
          changed = true;
          return result;
        });
      }
      try {
        stub.mockClear();
        const held = await invoke(request(match));
        expect.soft(changed, phase).toBe(true);
        expect.soft(held.status, phase).toBe(409);
        const expected =
          phase === "reservation" ? 0 : phase === "claims" || phase === "dispute" ? 1 : 91;
        expect.soft(stub.mock.calls.length, phase).toBe(expected);
        const rows = await serviceRest(
          "evaluation_runs?match_id=eq." + match + "&select=status,attempts",
        );
        expect.soft(rows, phase).toEqual(Array(6).fill({ status: "reserved", attempts: 0 }));
        if (phase === "dispute") {
          // Also change the result between an app check and a database write.
          // The database must refuse both a new reservation and an in-flight completion.
          await expect
            .soft(
              serviceRest("evaluation_runs", {
                method: "POST",
                body: {
                  ...prior,
                  id: randomUUID(),
                  match_id: match,
                  spec_version: 99,
                  attempts: 0,
                  status: "reserved",
                  hard_gate_pass: false,
                  candidate: {},
                  qualitative_scores: {},
                },
              }),
            )
            .rejects.toThrow(/disputed/);
          await expect
            .soft(
              serviceRest("evaluation_runs?match_id=eq." + match, {
                method: "PATCH",
                body: { status: "failed", attempts: 1 },
              }),
            )
            .rejects.toThrow(/disputed/);
        }
      } finally {
        vi.stubGlobal("fetch", fetch);
        onClaim.mockRestore();
        onWrite.mockRestore();
        await source.quarantine();
        if (phase === "dispute") await agreement(match, true);
        if (phase === "approval") await approval(true);
      }
      stub.mockClear();
      expect.soft((await invoke(request(match))).status, phase).toBe(409);
      expect.soft(stub.mock.calls.length, phase).toBe(0);
    }
    await serviceRest("evaluation_matches?match_id=eq." + f, {
      method: "PATCH",
      body: { founder_approved: false },
    });
    expect.soft((await invoke(request(f))).ok).toBe(false);
    expect.soft(stub.mock.calls.length).toBe(0);
  },
);
