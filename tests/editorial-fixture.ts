// Synthetic identifiers and measurements for a disposable loopback database.
// Tests may not issue any request to a provider or production database.
import { expect, vi } from "vitest";
import { serviceRest, serviceRpc } from "@/lib/pundit/service-rest.server";
import { verifiedOriginality } from "@/lib/pundit/research-originality.server";
import { buildEvidencePack, evidenceHash } from "@/lib/pundit/evidence";
import { compilePersonalityBaseline } from "@/lib/pundit/personality/registry";
import { getPunditSpec } from "@/lib/pundit/specs";
import { REQUIRED_HARNESS_NAMES } from "@/lib/pundit/promise-checks.server";
import {
  deterministicClaimId,
  type GeneratedPunditVariant,
} from "@/lib/pundit/pundit-generator.server";
import type { AnalysisClaim, BeatOutline, PunditId } from "@/lib/pundit/types";

export function useLocalDatabase() {
  const url = process.env.FT_TEST_URL;
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(process.env.FT_TEST_SERVICE_KEY).toBeTruthy();
  vi.stubEnv("SUPABASE_URL", url);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", process.env.FT_TEST_SERVICE_KEY);
  vi.stubEnv("FT_EVIDENCE_INTAKE_ENABLED", "false");
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", (request: RequestInfo | URL, init?: RequestInit) => {
    const resource = new URL(request instanceof Request ? request.url : String(request));
    if (resource.origin !== url || !resource.pathname.startsWith("/rest/v1/"))
      throw Error("Unexpected network access.");
    return realFetch(request, { ...init, redirect: "error" });
  });
}

export async function syntheticDraft(
  coverageDate: string,
  withPeople = false,
  withEstimate = false,
) {
  const matchId = "test_edition_" + coverageDate;
  const [home, away] = [matchId + "_home", matchId + "_away"];
  const kickoffAt = coverageDate + "T15:00:00Z";
  const seed = { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal" } as const;
  await serviceRest("leagues", {
    ...seed,
    body: { id: "af_39", name: "Premier League", country: "England" },
  });
  await serviceRest("teams", {
    ...seed,
    body: [
      { id: home, name: "North Town", short: "NTH", league_id: "af_39" },
      { id: away, name: "South City", short: "STH", league_id: "af_39" },
    ],
  });
  const observedAt = new Date().toISOString();
  const match = {
    id: matchId,
    league_id: "af_39",
    season: 2026,
    home_team_id: home,
    away_team_id: away,
    home_score: 1,
    away_score: 0,
    kickoff_at: kickoffAt,
    importance_score: 3,
  };
  await serviceRpc("observe_finished_scores", { p_results: [match], p_started_at: observedAt });
  await serviceRpc("store_finished_match", {
    p_match: match,
    p_players: withPeople ? [{ id: matchId + "_assist", name: "Ada Steele", team_id: home }] : [],
    p_events: [
      {
        match_id: matchId,
        minute: 12,
        type: "goal",
        team_id: home,
        player_name: "Fixture Forward",
        assist_player_id: withPeople ? matchId + "_assist" : null,
        detail: "Normal Goal",
        source: "api-football",
      },
      ...(withPeople
        ? [
            {
              match_id: matchId,
              minute: 61,
              type: "sub",
              team_id: home,
              player_name: "Taylor Brook",
              detail: "off:Imani Vale",
              source: "api-football",
            },
          ]
        : []),
    ],
    p_stats: withPeople ? { match_id: matchId, source: "api-football", home_saves: 3 } : null,
    p_context: {
      match_id: matchId,
      home_gk_name: withPeople ? "Ellis Ray" : null,
      home_gk_subbed: false,
      away_gk_subbed: false,
      feeds_agree: true,
      crosscheck_src: "football-data.org",
      updated_at: observedAt,
    },
  });
  if (withEstimate)
    await serviceRest("source_match_estimates", {
      ...seed,
      body: {
        match_id: matchId,
        source_id: "localmodel",
        model: "Local estimate",
        rights_basis: "unlicensed",
        home_xg: 1.55,
        away_xg: 0.1,
      },
    });
  return draftForMatch(coverageDate, matchId);
}

export async function draftForMatch(coverageDate: string, matchId: string) {
  const [event] = await serviceRest<{ id: string }[]>(
    `match_events?match_id=eq.${matchId}&type=eq.goal&select=id`,
  );
  const { loadStructuredMatch } = await import("@/lib/pundit/structured-match.server");
  const pack = buildEvidencePack(
    (await loadStructuredMatch(matchId, { forShow: true, requireConfirmation: true })).input,
  );
  const content = {
    type: "fact",
    thesis: "North Town scored the only goal.",
    confidence: 1,
    evidenceRefs: ["event." + event.id],
  } as const;
  const claim: AnalysisClaim = {
    ...content,
    evidenceRefs: [...content.evidenceRefs],
    id: await deterministicClaimId(matchId, await evidenceHash(pack), 0, content),
    matchId,
  };
  const variant = async (
    script: string,
    punditId: PunditId = "zen",
  ): Promise<GeneratedPunditVariant> => {
    const results = REQUIRED_HARNESS_NAMES.map((harness) => ({
      harness,
      passed: true,
      hardGate: true,
    }));
    return {
      candidate: {
        punditId,
        specVersion: getPunditSpec(punditId).version,
        personalityBaseline: await compilePersonalityBaseline(punditId),
        displayScript: script,
        spokenScript: script,
        claimIds: [claim.id],
        performancePlan: [],
        outline: { portable_line: "Local fixture", hook: script } as BeatOutline,
        thesis: {
          punditId,
          headline: script,
          judgment: "Test",
          selectedClaimIds: [claim.id],
          rejectedClaimIds: [],
          counterpoint: "",
          changeMyMind: "",
        },
      },
      results,
      attemptResults: [{ attempt: 1, results }],
      attempts: 1,
      costUsd: 0,
      status: "approved",
    };
  };
  const { version: originalityVersion } = await verifiedOriginality();
  return { base: { coverageDate, claims: [claim], pack, originalityVersion }, variant };
}

/** An invented comparison solely for the loopback originality check. */
export async function comparisonFixture(line: string) {
  const source = crypto.randomUUID(),
    card = crypto.randomUUID();
  const patch = (path: string, body: unknown) => serviceRest(path, { method: "PATCH", body });
  const citations = (text: string) => ({ sourceLanguageSpans: [text] });
  await serviceRest("research_sources", {
    method: "POST",
    body: {
      id: source,
      creator: "Fixture",
      channel: "Fixture",
      source_urls: ["https://example.invalid/fixture"],
      permission_basis: "Local test",
      permitted_uses: ["internal_evaluation"],
      quotation_policy: "concepts_only",
      approved_at: new Date(Date.now() - 86400_000).toISOString(),
      status: "approved",
    },
  });
  await serviceRest("concept_cards", {
    method: "POST",
    body: {
      id: card,
      source_ids: [source],
      kind: "analytical_failure",
      title: "Local test",
      concept: "Local test",
      citations: citations(line),
      status: "accepted",
    },
  });
  return {
    edit: (text: string) => patch("concept_cards?id=eq." + card, { citations: citations(text) }),
    expire: () =>
      patch("research_sources?id=eq." + source, {
        expires_at: new Date(Date.now() - 1000).toISOString(),
      }),
    quarantine: () => patch("concept_cards?id=eq." + card, { status: "quarantined" }),
  };
}
