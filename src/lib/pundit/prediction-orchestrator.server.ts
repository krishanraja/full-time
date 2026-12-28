import { createHash } from "node:crypto";
import { adjustedTeamRating, forecastMatch, initialTeamRating, type TeamRating } from "./forecast";
import { loadActiveForecastModel } from "./forecast-training.server";
import { registerPrediction, type PredictionDraft } from "./prediction-registration.server";
import { applyPersonaRiskTilt, mostLikelyOutcome } from "./predictions";
import { serviceRest } from "./service-rest.server";
import { PUNDIT_IDS, type AnalysisClaim, type EvidencePack, type PunditId } from "./types";
import { apiFootballClient } from "@/lib/api/api-football.server";
import { configuredSeason, PREMIER_LEAGUE } from "@/lib/premier-league";
import { upcomingFixtures } from "@/lib/api/ingest-validation";
import { addCalendarDays, londonDate } from "@/lib/london-date";

type UpcomingMatch = {
  id: string;
  status: string;
  kickoff_at: string;
  league_id: string;
  season: number;
  home_team_id: string;
  away_team_id: string;
  home: { name: string } | null;
  away: { name: string } | null;
};

const PERSPECTIVES: Record<PunditId, string> = {
  zen: "The responsible call is the most likely outcome, with the uncertainty left visible.",
  gaffer: "A sound pre-match decision starts with the result the evidence makes most defensible.",
  stats: "The favourite is a probability, not an appointment with destiny.",
  romantic:
    "The underdog still owns the part of the probability chart where football keeps its magic.",
  doomer: "Even the favourite carries a clearly measured route to disappointment.",
  banter: "Reputation can make noise; the registered probability is the part that has to pay rent.",
};

function shortName(name: string) {
  return (
    name
      .replace(/[^A-Za-z ]/g, "")
      .trim()
      .slice(0, 3)
      .toUpperCase() || "CLB"
  );
}

/** "throw", not "empty": here an empty fixture list is indistinguishable from
 *  a correct answer and would be acted on as "no matches to register". Nobody
 *  finds out until a receipt is missing, and by then kickoff has passed and the
 *  prediction can no longer be registered honestly. */
const scheduleProvider = () => apiFootballClient({ onError: "throw", timeoutMs: 20_000 });

export async function syncUpcomingFixtures(now = new Date()) {
  // One client a run: its retries and refusals must not outlive the run in a
  // warm server.
  const provider = scheduleProvider();
  const from = londonDate(now);
  const to = addCalendarDays(from, 3);
  const { season, ignored } = configuredSeason(from, process.env.FT_SEASON);
  if (ignored) console.warn(`FT_SEASON does not cover ${from} and was not used.`);
  const league = PREMIER_LEAGUE;
  const rows = await provider.get(
    `/fixtures?league=${league.providerId}&season=${season}&from=${from}&to=${to}&timezone=Europe%2FLondon`,
  );
  const fixtures = upcomingFixtures(rows, from, to, season, now);
  const period = { from, to, season };
  if (!fixtures.length) return { ...period, synced: 0, schedule: [] as UpcomingMatch[] };

  // This path can discover fixtures. Only finished-match intake can replace
  // a score. A late scheduling replay must never reset a match to scheduled.
  const create = (table: "leagues" | "teams" | "matches", body: unknown) =>
    serviceRest<null>(`${table}?on_conflict=id`, {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=minimal",
      body,
    });
  await create("leagues", { id: league.id, name: league.name, country: league.country });
  const teams = new Map<
    string,
    { id: string; name: string; short: string; league_id: string; crest_url: string | null }
  >();
  for (const { teams: sides } of fixtures) {
    for (const team of [sides.home, sides.away]) {
      const id = `af_${team.id}`;
      teams.set(id, {
        id,
        name: team.name,
        short: shortName(team.name),
        league_id: league.id,
        crest_url: team.logo ?? null,
      });
    }
  }
  await create("teams", [...teams.values()]);
  const expected = fixtures.map(({ fixture, teams }) => ({
    id: `af_${fixture.id}`,
    league_id: league.id,
    home_team_id: `af_${teams.home.id}`,
    away_team_id: `af_${teams.away.id}`,
    kickoff_at: fixture.date,
    status: "scheduled",
    season,
  }));
  await create("matches", expected);
  const ids = expected.map(({ id }) => id).join(",");
  const schedule = await serviceRest<UpcomingMatch[]>(
    `matches?id=in.(${ids})&select=id,status,kickoff_at,league_id,season,home_team_id,away_team_id,home:home_team_id(name),away:away_team_id(name)&order=kickoff_at.asc`,
  );
  if (
    schedule.length !== expected.length ||
    !expected.every((item) =>
      schedule.some(
        (row) =>
          row.id === item.id &&
          row.status === "scheduled" &&
          row.league_id === league.id &&
          row.season === season &&
          row.home_team_id === item.home_team_id &&
          row.away_team_id === item.away_team_id &&
          Date.parse(row.kickoff_at) === Date.parse(item.kickoff_at),
      ),
    )
  ) {
    throw new Error("Stored schedule disagrees with the confirmed Premier League fixtures.");
  }
  return { ...period, synced: schedule.length, schedule };
}

function rounded(value: number) {
  return Math.round(value * 1_000) / 1_000;
}

function predictionPack(input: {
  match: UpcomingMatch;
  version: string;
  shared: { home: number; draw: number; away: number };
  homeRating: TeamRating;
  awayRating: TeamRating;
  homeAdvantage: number;
}): EvidencePack {
  const { match, shared } = input;
  return {
    id: `prematch:${match.id}:${input.version}`,
    matchId: match.id,
    version: 0,
    createdAt: new Date().toISOString(),
    facts: [
      {
        id: "match.home_team",
        kind: "fact",
        label: "Home team",
        value: match.home?.name ?? match.home_team_id,
        source: "database-verified",
        provenance: match.id,
      },
      {
        id: "match.away_team",
        kind: "fact",
        label: "Away team",
        value: match.away?.name ?? match.away_team_id,
        source: "database-verified",
        provenance: match.id,
      },
      {
        id: "match.kickoff_at",
        kind: "fact",
        label: "Kickoff",
        value: match.kickoff_at,
        source: "api-football",
        provenance: match.id,
      },
      {
        id: "forecast.model_version",
        kind: "fact",
        label: "Forecast model",
        value: input.version,
        source: "held-out-backtested-model",
        provenance: input.version,
      },
    ],
    derivations: [
      {
        id: "forecast.home_probability",
        kind: "derived",
        label: "Home win probability",
        value: rounded(shared.home),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "rating model probability",
      },
      {
        id: "forecast.draw_probability",
        kind: "derived",
        label: "Draw probability",
        value: rounded(shared.draw),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "rating model probability",
      },
      {
        id: "forecast.away_probability",
        kind: "derived",
        label: "Away win probability",
        value: rounded(shared.away),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "rating model probability",
      },
      {
        id: "forecast.home_rating",
        kind: "derived",
        label: "Home strength rating",
        value: rounded(input.homeRating.rating),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "recency-weighted result, xG and shot model",
      },
      {
        id: "forecast.away_rating",
        kind: "derived",
        label: "Away strength rating",
        value: rounded(input.awayRating.rating),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "recency-weighted result, xG and shot model",
      },
      {
        id: "forecast.home_adjusted_strength",
        kind: "derived",
        label: "Home adjusted strength",
        value: rounded(adjustedTeamRating(input.homeRating) + input.homeAdvantage),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "rating + home advantage + 18*xG-delta EMA + 0.7*shot-delta EMA",
      },
      {
        id: "forecast.away_adjusted_strength",
        kind: "derived",
        label: "Away adjusted strength",
        value: rounded(adjustedTeamRating(input.awayRating)),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "rating + 18*xG-delta EMA + 0.7*shot-delta EMA",
      },
      {
        id: "forecast.home_xg_trend",
        kind: "derived",
        label: "Home xG-delta trend",
        value: rounded(input.homeRating.xgDeltaEma),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "recency-weighted exponential moving average of xG difference",
      },
      {
        id: "forecast.away_xg_trend",
        kind: "derived",
        label: "Away xG-delta trend",
        value: rounded(input.awayRating.xgDeltaEma),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "recency-weighted exponential moving average of xG difference",
      },
      {
        id: "forecast.home_shot_trend",
        kind: "derived",
        label: "Home shot-delta trend",
        value: rounded(input.homeRating.shotDeltaEma),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "recency-weighted exponential moving average of shot difference",
      },
      {
        id: "forecast.away_shot_trend",
        kind: "derived",
        label: "Away shot-delta trend",
        value: rounded(input.awayRating.shotDeltaEma),
        source: "held-out-backtested-model",
        provenance: input.version,
        formula: "recency-weighted exponential moving average of shot difference",
      },
    ],
    unavailableEvidence: [
      "film and tracking data",
      "coaching intent",
      "unlicensed injury or team-news context",
    ],
  };
}

function evidenceHash(pack: EvidencePack) {
  return createHash("sha256")
    .update(JSON.stringify({ facts: pack.facts, derivations: pack.derivations }))
    .digest("hex");
}

async function persistPredictionEvidence(pack: EvidencePack) {
  const hash = evidenceHash(pack);
  const existing = await serviceRest<Array<{ id: string }>>(
    `evidence_packs?match_id=eq.${encodeURIComponent(pack.matchId)}&version=eq.0&select=id&limit=1`,
  );
  if (existing[0]) return existing[0].id;
  const rows = await serviceRest<Array<{ id: string }>>("evidence_packs", {
    method: "POST",
    prefer: "return=representation",
    body: {
      match_id: pack.matchId,
      version: 0,
      facts: pack.facts,
      derivations: pack.derivations,
      provenance: [...pack.facts, ...pack.derivations].map((item) => ({
        evidence_id: item.id,
        source: item.source,
        provenance: item.provenance,
      })),
      unavailable_evidence: pack.unavailableEvidence,
      content_hash: hash,
      sealed_at: new Date().toISOString(),
    },
  });
  if (!rows[0]) throw new Error("Pre-match evidence persistence returned no row.");
  return rows[0].id;
}

function predictionClaim(input: {
  punditId: PunditId;
  match: UpcomingMatch;
  shared: { home: number; draw: number; away: number };
  homeRating: TeamRating;
  awayRating: TeamRating;
  homeAdvantage: number;
}) {
  const punditProbabilities = applyPersonaRiskTilt(input.shared, input.punditId);
  const outcome = mostLikelyOutcome(punditProbabilities);
  const homeName = input.match.home?.name ?? "the home side";
  const awayName = input.match.away?.name ?? "the away side";
  const outcomeName = outcome === "home" ? homeName : outcome === "away" ? awayName : "the draw";
  const homeStrength = adjustedTeamRating(input.homeRating) + input.homeAdvantage;
  const awayStrength = adjustedTeamRating(input.awayRating);
  const strengthSide = homeStrength >= awayStrength ? "home" : "away";
  const strengthTeam = strengthSide === "home" ? homeName : awayName;
  const strengthGap = Math.abs(homeStrength - awayStrength);
  const xgTrendEdge = input.homeRating.xgDeltaEma - input.awayRating.xgDeltaEma;
  const shotTrendEdge = input.homeRating.shotDeltaEma - input.awayRating.shotDeltaEma;
  const usesXg = Math.abs(xgTrendEdge * 18) >= Math.abs(shotTrendEdge * 0.7);
  const processEdge = usesXg ? xgTrendEdge : shotTrendEdge;
  const processSide = processEdge >= 0 ? "home" : "away";
  const processTeam = processSide === "home" ? homeName : awayName;
  const processMetric = `${processSide}_${usesXg ? "xg" : "shot"}_margin`;
  const processLabel = usesXg ? "xG" : "shot";
  const processValue = Math.abs(processEdge);
  const probability = punditProbabilities[outcome];
  const measurableAdvantage = `${strengthTeam} hold a ${Math.round(strengthGap)}-point adjusted team-strength edge in the shared model.`;
  const indicator = `${processTeam} carry the stronger recent ${processLabel} differential by ${processValue.toFixed(2)} per match.`;
  const expectedTurningPoint = `Expect that process edge to show in the full-time ${processLabel} margin before treating the score as proof of the pre-match thesis.`;
  const thesis = `${PERSPECTIVES[input.punditId]} The registered call is ${outcomeName} at ${Math.round(probability * 100)} percent. ${measurableAdvantage}`;
  const digest = createHash("sha256")
    .update(`${input.match.id}:${input.punditId}:${thesis}`)
    .digest("hex")
    .slice(0, 32);
  const claim: AnalysisClaim = {
    id: `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20)}`,
    matchId: input.match.id,
    type: "prediction",
    thesis,
    evidenceRefs: [
      "forecast.home_probability",
      "forecast.draw_probability",
      "forecast.away_probability",
      "forecast.home_adjusted_strength",
      "forecast.away_adjusted_strength",
      ...(usesXg
        ? ["forecast.home_xg_trend", "forecast.away_xg_trend"]
        : ["forecast.home_shot_trend", "forecast.away_shot_trend"]),
    ],
    confidence: probability,
    alternativeExplanation: `The other outcomes retain ${(1 - probability).toFixed(3)} combined probability, and the structured data cannot establish the tactical reason in advance.`,
    falsifier: `The process claim fails if ${processTeam} finish with a negative ${processLabel} margin. The result probability is scored separately.`,
    evaluationRule: { metric: processMetric, operator: "gte", value: 0 },
  };
  return {
    claim,
    punditProbabilities,
    measurableAdvantage,
    indicator,
    expectedTurningPoint,
  };
}

export async function registerUpcomingPredictions(now = new Date()) {
  const { schedule, ...sync } = await syncUpcomingFixtures(now);
  const { row: forecastRow, model } = await loadActiveForecastModel();
  const from = now.getTime() + 15 * 60_000;
  const to = now.getTime() + 36 * 60 * 60_000;
  // A fixture absent from the current confirmed list is not eligible, even
  // if a previous schedule in storage still has an upcoming kickoff.
  const matches = schedule.filter(({ kickoff_at }) => {
    const kickoff = Date.parse(kickoff_at);
    return kickoff >= from && kickoff < to;
  });
  let registered = 0;
  let skipped = 0;
  for (const match of matches) {
    const existing = await serviceRest<Array<{ pundit_id: PunditId }>>(
      `prediction_ledger?match_id=eq.${encodeURIComponent(match.id)}&select=pundit_id`,
    );
    const existingPundits = new Set(existing.map((row) => row.pundit_id));
    if (existingPundits.size === PUNDIT_IDS.length) {
      skipped += PUNDIT_IDS.length;
      continue;
    }
    const homeName = match.home?.name ?? match.home_team_id;
    const awayName = match.away?.name ?? match.away_team_id;
    const promoted = await serviceRest<Array<{ team_id: string }>>(
      `team_season_status?league_id=eq.${encodeURIComponent(match.league_id)}&season=eq.${match.season}&promoted=eq.true&team_id=in.(${encodeURIComponent(match.home_team_id)},${encodeURIComponent(match.away_team_id)})&select=team_id`,
    );
    const promotedTeams = new Set(promoted.map((row) => row.team_id));
    const homePromoted = promotedTeams.has(match.home_team_id);
    const awayPromoted = promotedTeams.has(match.away_team_id);
    const shared = forecastMatch(model, {
      homeTeam: homeName,
      awayTeam: awayName,
      homePromoted,
      awayPromoted,
    });
    const homeRating = model.ratings.get(homeName) ?? initialTeamRating(homePromoted);
    const awayRating = model.ratings.get(awayName) ?? initialTeamRating(awayPromoted);
    const pack = predictionPack({
      match,
      version: forecastRow.version,
      shared,
      homeRating,
      awayRating,
      homeAdvantage: model.homeAdvantage,
    });
    const evidencePackId = await persistPredictionEvidence(pack);
    for (const punditId of PUNDIT_IDS) {
      if (existingPundits.has(punditId)) {
        skipped += 1;
        continue;
      }
      const prediction = predictionClaim({
        punditId,
        match,
        shared,
        homeRating,
        awayRating,
        homeAdvantage: model.homeAdvantage,
      });
      const claim = prediction.claim;
      await serviceRest<null>("analysis_claims?on_conflict=id", {
        method: "POST",
        prefer: "resolution=ignore-duplicates,return=minimal",
        body: {
          id: claim.id,
          evidence_pack_id: evidencePackId,
          match_id: match.id,
          pundit_id: punditId,
          type: claim.type,
          thesis: claim.thesis,
          evidence_refs: claim.evidenceRefs,
          confidence: claim.confidence,
          alternative_explanation: claim.alternativeExplanation,
          missing_evidence: [],
          falsifier: claim.falsifier,
          evaluation_rule: claim.evaluationRule,
          status: "licensed",
        },
      });
      const draft: PredictionDraft = {
        punditId,
        matchId: match.id,
        kickoffAt: match.kickoff_at,
        shared,
        pundit: prediction.punditProbabilities,
        thesis: claim.thesis,
        measurableAdvantage: prediction.measurableAdvantage,
        indicator: prediction.indicator,
        expectedTurningPoint: prediction.expectedTurningPoint,
        evidenceRefs: claim.evidenceRefs,
        falsifier: claim.falsifier!,
        settlementRule: claim.evaluationRule!,
      };
      await registerPrediction({ draft, evidencePack: pack });
      registered += 1;
    }
  }
  return {
    ...sync,
    modelVersion: forecastRow.version,
    matches: matches.length,
    registered,
    skipped,
  };
}
