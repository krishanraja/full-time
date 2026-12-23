import { z } from "zod";
import {
  MATCH_LIMIT,
  completedMatchDay,
  hasReleasedAt,
  isValidDropId,
  hasReleasedAudio,
  type PublishedMedia,
} from "@/lib/published-show";
import { currentCoverageDate } from "@/lib/london-date";
import { editionPunditFor } from "@/lib/edition-pundit";
import { crestUrl, isPremierLeague } from "@/lib/premier-league";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { historyFailure } from "@/lib/pundit/dated-results";
import { expectedGoalsFailure, expectedGoalsId } from "@/lib/pundit/expected-goals";
import { inconsistentMeasurements } from "@/lib/pundit/measurement-integrity";
import { checkedReceipt, publicReceiptColumns } from "@/lib/pundit/settled-receipt.server";
import { RECEIPT_PAGE_SIZE } from "@/lib/public-receipt";
import { PUNDIT_IDS, type EvidenceItem, type PunditId } from "@/lib/pundit/types";
import { evidenceLine, isResultContext } from "./proof-evidence";

function publicConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Public Supabase configuration is missing.");
  return { url, key };
}

// Evidence is optional for the public transport. Give a slow pack lookup
// a smaller budget than the player so a verified recording can still open.
const evidenceRead = <T>(path: string, signal?: AbortSignal) =>
  serviceRest<T>(path, { timeoutMs: 2_000, signal });

async function publicRest<T>(path: string, signal?: AbortSignal): Promise<T> {
  const timer = AbortSignal.timeout(5_000);
  const { url, key } = publicConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
  });
  if (!response.ok) {
    throw new Error(`Editorial API ${response.status}`);
  }
  return (await response.json()) as T;
}

export function parsePunditId(value: string | null | undefined): PunditId | null {
  return PUNDIT_IDS.includes(value as PunditId) ? (value as PunditId) : null;
}

export { isValidDropId };

export type PublicDrop = {
  id: string;
  coverage_date: string;
  canonical_pundit: PunditId;
  status: "published" | "off_day";
  published_at: string | null;
};

export type PublicVariant = {
  id: string;
  drop_id: string;
  pundit_id: PunditId;
  spec_version: number;
  thesis: Record<string, unknown>;
  title: string;
  description: string;
  display_script: string;
  performance_plan: Array<Record<string, unknown>>;
  audio_url: string;
  audio_bytes: number | null;
  audio_duration_sec: number | null;
  share_image_url: string | null;
  transcript: string | null;
  published_at: string;
};

export type PublicProofCard = {
  id: string;
  claim: string;
  evidence: string[];
  boundary?: string;
};

/** Who was playing, and what it finished.
 *
 *  The surface carried neither. editionDetails returned teamIds - af_50,
 *  af_746 - which name nothing to a listener, and the score was nowhere at
 *  all, so a show about Manchester City beating Sunderland five-three opened
 *  with a headline and no fixture.
 *
 *  It costs no query. The sealed evidence pack is already loaded to build the
 *  proof cards and it holds both sides and both scores as first-class facts,
 *  because the writer is refused for naming a team the pack does not carry.
 *  The same guarantee that keeps the script honest makes this safe to show. */
export type PublicFixture = {
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  competition: string | null;
  /** Club crests, from the provider's public imagery via `teams.crest_url`.
   *  Not in the pack: the pack is what the writer may say, and a crest is
   *  not a claim. Absent when the team row has none. */
  homeCrest?: string | null;
  awayCrest?: string | null;
};

export type PublicEdition = {
  coverageDate: string;
  variant: PublicVariant;
};

/** One match Today can show: the drop, its date, who played, and which AI
 *  Pundits published a show about it.
 *
 *  Today used to fall back to "the most recent edition anyone published",
 *  ordered by publication time. On 2026-09-27 that meant four of six pundits
 *  opened on Tottenham v Aston Villa from the 19th while the newer Man City v
 *  Sunderland show sat in a list below it, and switching pundit could quietly
 *  switch match. A listener could not tell which game they were looking at.
 *  So the unit is now the match: newest first by the day it was played, and
 *  the pundit choice happens inside it. */
export type PublicMatch = {
  dropId: string;
  /** A match ID is absent during the evidence-service fallback. */
  matchId?: string;
  coverageDate: string;
  fixture: PublicFixture | null;
  /** In the fixed six-pundit order, so the rail never reshuffles. */
  pundits: PunditId[];
  canonicalPundit: PunditId | null;
};

/** What the Today endpoint returns.
 *
 *  `variant` is today's edition for the requested pundit, and `latest` is the
 *  edition shown when there is none: the most recent Premier League match,
 *  by the requested pundit when they made it and by whoever did when they did
 *  not. The player names who made it. */
export type PublicToday = {
  coverageDate: string;
  state: "prelaunch" | "off_day" | "variant_unavailable" | "published";
  drop: PublicDrop | { id: string } | null;
  variant: PublicVariant | null;
  latest: PublicEdition | null;
  matchId: string | null;
  teamIds: string[];
  fixture: PublicFixture | null;
  proofCards: PublicProofCard[];
  /** Premier League matches with at least one published show, newest first. */
  matches: PublicMatch[];
};

type EvidencePackRow = {
  id: string;
  match: MatchIdentityRow | null;
  match_id: string;
  facts: EvidenceItem[];
  derivations: EvidenceItem[];
  unavailable_evidence: string[];
  sealed_at: string;
};

type LicensedClaimRow = {
  id: string;
  thesis: string;
  type: string;
  evidence_refs: string[];
  alternative_explanation: string | null;
  missing_evidence: string[];
};

type MatchIdentityRow = {
  id: string;
  league_id: string;
  home_team_id: string;
  away_team_id: string;
  home: { crest_url: string | null } | null;
  away: { crest_url: string | null } | null;
};

type DropSummaryRow = {
  published_at?: string | null;
  id: string;
  coverage_date: string;
  canonical_pundit: string | null;
};

type VariantPresenceRow = { drop_id: string; pundit_id: string };

type PackMatchRow = { drop_id: string; match_id: string; sealed_at: string };

// Rehearsals may seal more than one version of a pack. If those
// revisions no longer describe one fixture, never choose a league or
// scoreboard based on whichever version happens to sort first.
function matchByDrop(packs: readonly Pick<PackMatchRow, "drop_id" | "match_id">[]) {
  const byDrop = new Map<string, string | null>();
  for (const { drop_id: drop, match_id: match } of packs) {
    const seen = byDrop.get(drop);
    byDrop.set(drop, seen === undefined || seen === match ? match : null);
  }
  return byDrop;
}

type MatchSummaryRow = {
  id: string;
  league_id: string | null;
  home_score: number | null;
  away_score: number | null;
  home: { name: string; crest_url: string | null } | null;
  away: { name: string; crest_url: string | null } | null;
  league: { name: string } | null;
};

const VARIANT_SELECT =
  "id,drop_id,pundit_id,spec_version,title,description,display_script,audio_url,audio_bytes,audio_duration_sec,share_image_url,published_at";

type RecordingRow = Omit<PublicVariant, "performance_plan" | "transcript" | "thesis">;
type ProofSource = Pick<RecordingRow, "id" | "drop_id" | "pundit_id" | "published_at"> & {
  proof_ids: unknown;
  daily_drops: Pick<PublicDrop, "id" | "published_at" | "coverage_date"> & {
    review_pack_id: string | null;
  };
};
type ReleasedEdition = {
  drop: PublicDrop;
  variant: PublicVariant;
  proof: ProofSource | undefined;
};

// A vendor transcript can disagree with the approved words. A performance
// plan includes directions. Retain the old response keys for readers while
// keeping both, the writer's notes and any unexpected fields out of the page.
function listenerVariant(row: RecordingRow): PublicVariant {
  return {
    id: row.id,
    drop_id: row.drop_id,
    pundit_id: row.pundit_id,
    spec_version: row.spec_version,
    title: row.title,
    description: row.description,
    display_script: row.display_script,
    audio_url: row.audio_url,
    audio_bytes: row.audio_bytes,
    audio_duration_sec: row.audio_duration_sec,
    share_image_url: row.share_image_url,
    published_at: row.published_at,
    thesis: {},
    performance_plan: [],
    transcript: null,
  };
}

function selectedClaimIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && isValidDropId(item));
}

export function projectProofCards(
  claims: LicensedClaimRow[],
  evidence: EvidenceItem[],
): PublicProofCard[] {
  const byId = new Map<string, EvidenceItem | null>();
  for (const item of evidence) {
    // A repeated id cannot unambiguously support a public statement.
    byId.set(item.id, byId.has(item.id) ? null : item);
  }
  const counts = new Map<string, unknown>();
  for (const [id, item] of byId) if (id.startsWith("stats.")) counts.set(id, item?.value);
  const unsafe = new Set(inconsistentMeasurements(counts).flatMap((issue) => issue.ids));
  return claims
    .flatMap((claim): PublicProofCard[] => {
      if (
        !claim.thesis?.trim() ||
        historyFailure(claim.thesis) ||
        claim.evidence_refs.some((id) => unsafe.has(id))
      )
        return [];
      const estimates = new Set<string>();
      const facts = new Set<string>();
      for (const id of claim.evidence_refs) {
        const item = byId.get(id);
        const line = item && evidenceLine(item, byId);
        if (isResultContext(id) && !line) return [];
        if (expectedGoalsId(id)) {
          if (!line) return [];
          estimates.add(line);
        } else if (line) facts.add(line);
      }
      // Keep the attributed lines in view. Truncating a source can turn a
      // model comparison into a statement apparently backed by the score.
      if (estimates.size > 3 || expectedGoalsFailure(claim.thesis, estimates.size > 0)) return [];
      const supporting = [...estimates, ...facts];
      if (!supporting.length) return [];
      const boundary = claim.missing_evidence.length
        ? "This leaves out some facts we could not check."
        : claim.alternative_explanation
          ? `This cannot rule out: ${claim.alternative_explanation}`
          : claim.type === "fact"
            ? "This shows what happened, not why it happened."
            : "The match facts support this idea, but they cannot prove it on their own.";
      return [
        {
          id: claim.id,
          claim: claim.thesis,
          evidence: supporting.slice(0, 3),
          boundary,
        },
      ];
    })
    .slice(0, 3);
}

const NO_DETAILS = {
  matchId: null,
  teamIds: [] as string[],
  fixture: null as PublicFixture | null,
  proofCards: [] as PublicProofCard[],
};

/** The pack a published edition was written from.
 *
 *  A drop can hold several sealed packs for the same match, one per repair
 *  run: 2026-09-04 has four. This used to take `limit=1` with no order, so the
 *  scoreboard and the proof cards could come from different packs on
 *  different requests, and a proof card vanished whenever the pack returned
 *  was not the one its claims were licensed against. Now it is the pack the
 *  edition's own claims name, and failing that the latest sealed one. */
export function editionPack<T extends { id: string }>(
  packsNewestFirst: readonly T[],
  claims: ReadonlyArray<{ evidence_pack_id?: string | null }>,
): T | null {
  const votes = new Map<string, number>();
  for (const claim of claims) {
    if (!claim.evidence_pack_id) continue;
    votes.set(claim.evidence_pack_id, (votes.get(claim.evidence_pack_id) ?? 0) + 1);
  }
  // Stable ordering lets the newest sealed pack win a tie.
  return (
    [...packsNewestFirst].sort((a, b) => (votes.get(b.id) ?? 0) - (votes.get(a.id) ?? 0))[0] ?? null
  );
}

async function editionDetails({ variant, proof }: ReleasedEdition, signal?: AbortSignal) {
  if (!proof) throw new Error("Review references unavailable.");
  const reviewed = proof.daily_drops.review_pack_id;
  const ids = selectedClaimIds(proof.proof_ids);
  // New releases pin one sealed version even when a claim is withdrawn or
  // the proof projection times out. Only historical editions need a vote.
  const version = reviewed ? `&id=eq.${encodeURIComponent(reviewed)}` : "";
  const [packs, claims] = await Promise.all([
    evidenceRead<EvidencePackRow[]>(
      `evidence_packs?drop_id=eq.${encodeURIComponent(variant.drop_id)}${version}&sealed_at=not.is.null&select=id,match_id,match:matches(id,league_id,home_team_id,away_team_id,home:home_team_id(crest_url),away:away_team_id(crest_url)),facts,derivations,unavailable_evidence,sealed_at&order=sealed_at.desc,id.desc&limit=8`,
      signal,
    ),
    ids.length
      ? evidenceRead<Array<LicensedClaimRow & { evidence_pack_id: string }>>(
          `analysis_claims?id=in.(${ids.join(",")})&status=eq.licensed&select=id,evidence_pack_id,thesis,type,evidence_refs,alternative_explanation,missing_evidence`,
          signal,
        ).catch((error: unknown) => {
          signal?.throwIfAborted();
          console.error(
            JSON.stringify({
              level: "error",
              message: "public_claims_unavailable",
              variantId: variant.id,
              error: error instanceof Error ? error.name : "Unknown",
            }),
          );
          return [];
        })
      : Promise.resolve([]),
  ]);
  const pack = reviewed ? packs.find((entry) => entry.id === reviewed) : editionPack(packs, claims);
  if (!pack) return reviewed ? null : NO_DETAILS;

  const match = pack.match;
  if (
    !match ||
    !isPremierLeague(match.league_id) ||
    packs.some(
      (row) =>
        row.match_id !== match.id ||
        row.match?.id !== match.id ||
        !isPremierLeague(row.match.league_id),
    )
  )
    return null;
  const order = new Map(ids.map((id, index) => [id, index]));
  const orderedClaims = claims
    .filter((claim) => order.has(claim.id) && claim.evidence_pack_id === pack.id)
    .sort(
      (a, b) =>
        (order.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  return {
    matchId: pack.match_id,
    teamIds: [match.home_team_id, match.away_team_id],
    fixture: withCrests(fixtureFromPack(pack.facts), match),
    proofCards: projectProofCards(orderedClaims, [...pack.facts, ...pack.derivations]),
  };
}

/** The fixture, read from the facts the pack already states.
 *
 *  Returns null rather than a half-filled card when either side is missing: a
 *  scoreboard that names one team is worse than no scoreboard, because the
 *  reader cannot tell whether the other side is absent or the layout broke. */
export function fixtureFromPack(facts: readonly EvidenceItem[]): PublicFixture | null {
  const value = (id: string) => facts.find((item) => item.id === id)?.value;
  const text = (id: string) => {
    const found = value(id);
    return typeof found === "string" && found.trim() ? found.trim() : null;
  };
  const number = (id: string) => {
    const found = value(id);
    return typeof found === "number" && Number.isSafeInteger(found) && found >= 0 ? found : null;
  };
  const homeTeam = text("match.home_team");
  const awayTeam = text("match.away_team");
  if (!homeTeam || !awayTeam) return null;
  // structured-match.server.ts writes these placeholders when a team or
  // league join misses. "Home 0, Away 0" on a scoreboard is a broken layout
  // that looks like a result.
  if (homeTeam === "Home" || awayTeam === "Away" || homeTeam === awayTeam) return null;
  const competition = text("match.competition");
  return {
    homeTeam,
    awayTeam,
    homeScore: number("match.home_score"),
    awayScore: number("match.away_score"),
    competition: competition === "Competition" ? null : competition,
  };
}

function withCrests(
  fixture: PublicFixture | null,
  match: Pick<MatchIdentityRow, "home" | "away"> | null,
): PublicFixture | null {
  if (!fixture) return null;
  return {
    ...fixture,
    homeCrest: crestUrl(match?.home?.crest_url),
    awayCrest: crestUrl(match?.away?.crest_url),
  };
}

async function safeEditionDetails(edition: ReleasedEdition, signal?: AbortSignal) {
  try {
    return await editionDetails(edition, signal);
  } catch (error) {
    signal?.throwIfAborted();
    console.error(
      JSON.stringify({
        level: "error",
        message: "public_edition_details_failed",
        variantId: edition.variant.id,
        error: error instanceof Error ? error.name : "Unknown",
      }),
    );
    return NO_DETAILS;
  }
}

/** The Premier League matches Today can show, newest first.
 *
 *  Pure, so the rules are tested without a database: a match needs a sealed
 *  pack naming it, a stored match in the Premier League, and at least one
 *  published show. Anything else is left out rather than shown half-built. */
export function assemblePremierLeagueMatches(input: {
  drops: readonly DropSummaryRow[];
  variants: readonly VariantPresenceRow[];
  packs: readonly PackMatchRow[];
  matches: readonly MatchSummaryRow[];
}): PublicMatch[] {
  const matchById = new Map(input.matches.map((match) => [match.id, match]));
  const matchIds = matchByDrop(input.packs);
  return input.drops
    .flatMap((drop): PublicMatch[] => {
      const id = matchIds.get(drop.id);
      const match = id ? matchById.get(id) : undefined;
      if (!match || !isPremierLeague(match.league_id)) return [];
      const published = new Set(
        input.variants.filter((row) => row.drop_id === drop.id).map((row) => row.pundit_id),
      );
      const pundits = PUNDIT_IDS.filter((id) => published.has(id));
      if (!pundits.length) return [];
      return [
        {
          dropId: drop.id,
          matchId: match.id,
          coverageDate: drop.coverage_date,
          fixture:
            match.home?.name && match.away?.name
              ? {
                  homeTeam: match.home.name,
                  awayTeam: match.away.name,
                  homeScore: match.home_score,
                  awayScore: match.away_score,
                  competition: match.league?.name ?? null,
                  homeCrest: crestUrl(match.home.crest_url),
                  awayCrest: crestUrl(match.away.crest_url),
                }
              : null,
          pundits,
          canonicalPundit: parsePunditId(drop.canonical_pundit),
        },
      ];
    })
    .sort((a, b) => b.coverageDate.localeCompare(a.coverageDate));
}

export { editionPunditFor };

const mediaColumns = "drop_id,pundit_id,published_at,audio_url,audio_bytes,audio_duration_sec";
const listingColumns = "id,coverage_date,canonical_pundit,status,published_at";

function releasedDropFilter(through: string, now: Date, prefix = "") {
  return `${prefix}status=eq.published&${prefix}coverage_date=lte.${through}&${prefix}published_at=lte.${now.toISOString()}`;
}

// A JSON path still requires public access to its entire source column.
// Keep the claim IDs and the review pointer in the private evidence read.
// Only the public role can supply a recording, reading script or player URL.
function proofSource(query: string, signal?: AbortSignal) {
  return evidenceRead<ProofSource[]>(
    `${query}&select=id,drop_id,pundit_id,published_at,proof_ids:thesis->selectedClaimIds,daily_drops!inner(id,coverage_date,published_at,review_pack_id)`,
    signal,
  ).catch(() => undefined);
}

// Read both publication states in a single database snapshot. A published
// variant alone is insufficient if its parent was held or was an off day.
async function publishedEdition(
  dropId: string,
  pundit: PunditId,
  now: Date,
  listed?: { signal: AbortSignal },
): Promise<ReleasedEdition | null> {
  if (!isValidDropId(dropId)) return null;
  const filter = releasedDropFilter(currentCoverageDate(now), now, "daily_drops.");
  const query = `pundit_variants?drop_id=eq.${dropId}&pundit_id=eq.${pundit}&status=eq.published&published_at=lte.${now.toISOString()}&${filter}&limit=1`;
  // Today already checked the public list. Overlap its final public check and
  // evidence references. A direct link must pass the public check first.
  const pending = listed ? proofSource(query, listed.signal) : undefined;
  const rows = await publicRest<Array<RecordingRow & { daily_drops: PublicDrop | null }>>(
    `${query}&select=${VARIANT_SELECT},daily_drops!inner(${listingColumns})`,
    listed?.signal,
  );
  if (!rows[0]) return null;
  const { daily_drops: drop, ...variant } = rows[0];
  if (
    drop?.id !== dropId ||
    drop.status !== "published" ||
    !completedMatchDay(drop.coverage_date, now) ||
    !hasReleasedAt(drop.published_at, now, drop.coverage_date) ||
    variant.drop_id !== dropId ||
    variant.pundit_id !== pundit ||
    !hasReleasedAudio(variant, now, drop.coverage_date)
  )
    return null;
  const references = await (pending ?? proofSource(query));
  listed?.signal.throwIfAborted();
  const proof = references?.[0];
  // Absence or a changed record is evidence of a race. An unavailable
  // evidence service merely loses the cards on a single-league release.
  if (
    references &&
    (!proof ||
      proof.id !== variant.id ||
      proof.drop_id !== dropId ||
      proof.pundit_id !== pundit ||
      proof.published_at !== variant.published_at ||
      proof.daily_drops?.id !== dropId ||
      proof.daily_drops.coverage_date !== drop.coverage_date ||
      proof.daily_drops.published_at !== drop.published_at)
  )
    return null;
  return { drop: publicDay(drop), variant: listenerVariant(variant), proof };
}

function publicDay(row: PublicDrop): PublicDrop {
  return {
    id: row.id,
    coverage_date: row.coverage_date,
    canonical_pundit: row.canonical_pundit,
    status: row.status,
    published_at: row.published_at,
  };
}

type PublicListing = PublicDrop & {
  voices: Array<VariantPresenceRow & PublishedMedia & { status: string }>;
};
type EvidenceListing = {
  id: string;
  packs: Array<PackMatchRow & { match: MatchSummaryRow | null }>;
};

// Fetch two bounded lists in parallel. The public role alone determines
// release and availability. The evidence read can only narrow that result.
// Recheck the chosen take with its parent before sending any script or URL.
async function releaseWindow(now: Date, signal?: AbortSignal, id?: string) {
  const through = currentCoverageDate(now);
  const size = MATCH_LIMIT + 4;
  const published = releasedDropFilter(through, now);
  const scope = id ? `id=eq.${id}&limit=1` : `order=coverage_date.desc&limit=${size}`;
  // An explicit off day may take the first row. Leave room for it without
  // reducing the number of published dates available to the selector.
  const listing = id
    ? `${published}&${scope}`
    : `or=(and(status.eq.published,coverage_date.lte.${through},published_at.lte.${now.toISOString()}),and(status.eq.off_day,coverage_date.eq.${through}))&order=coverage_date.desc&limit=${size + 1}`;
  const [rows, evidence] = await Promise.all([
    publicRest<PublicListing[]>(
      `daily_drops?${listing}&select=${listingColumns},voices:pundit_variants(status,${mediaColumns})&voices.status=eq.published`,
      signal,
    ),
    evidenceRead<EvidenceListing[]>(
      `daily_drops?${published}&${scope}&select=id,packs:evidence_packs!evidence_packs_drop_id_fkey(drop_id,match_id,sealed_at,match:matches(id,league_id,home_score,away_score,home:home_team_id(name,crest_url),away:away_team_id(name,crest_url),league:league_id(name)))&packs.sealed_at=not.is.null`,
      signal,
    ).catch((error: unknown) => {
      signal?.throwIfAborted();
      console.error(
        JSON.stringify({
          level: "error",
          message: "public_today_matches_failed",
          error: error instanceof Error ? error.name : "Unknown",
        }),
      );
      return null;
    }),
  ]);
  const drops = rows
    .filter(
      (row) =>
        (!id || row.id === id) &&
        row.status === "published" &&
        hasReleasedAt(row.published_at, now, row.coverage_date),
    )
    .slice(0, size);
  const daily =
    rows.find((row) => row.status === "off_day" && row.coverage_date === through) ??
    drops.find((row) => row.coverage_date === through);
  const drop = daily ? publicDay(daily) : null;
  const variants = drops.flatMap((row) =>
    row.voices.filter(
      (voice) =>
        voice.drop_id === row.id &&
        voice.status === "published" &&
        hasReleasedAudio(voice, now, row.coverage_date),
    ),
  );
  // The spare row for a possible off day can be another published date.
  // Only dates covered by both query limits can count as already considered.
  const seen = new Set(drops.map((row) => row.id));
  if (!evidence) return { drop, seen, matches: unverifiedMatches(drops, variants) };
  const packs = evidence.flatMap((row) =>
    seen.has(row.id) ? row.packs.filter((pack) => pack.drop_id === row.id) : [],
  );
  const matches = packs.flatMap(({ match }) => (match ? [match] : []));
  return { drop, seen, matches: assemblePremierLeagueMatches({ drops, variants, packs, matches }) };
}

/** Every published drop covering this date or later is a Premier League
 *  match. The last one that was not, Barcelona v Rayo Vallecano, covers
 *  2026-08-31 (read from the database on 2026-09-27), and the daily pick is
 *  Premier League only from then on. Used only when the league cannot be
 *  checked, so the degraded list cannot bring that show back. */
const PREMIER_LEAGUE_ONLY_SINCE = "2026-09-01";

/** The match list when the service-role pack lookup fails.
 *
 *  Drops and published variants are public; the pack that maps a drop to its
 *  match is not. Without this, a service-role outage turned Today into a 503
 *  although every show was still playable. The league is taken on trust from
 *  the date, the scoreboard waits for the pack, and the show still plays. */
function unverifiedMatches(rows: PublicListing[], variants: VariantPresenceRow[]): PublicMatch[] {
  const drops = rows.filter((row) => row.coverage_date >= PREMIER_LEAGUE_ONLY_SINCE);
  return drops.flatMap((drop): PublicMatch[] => {
    const published = new Set(
      variants.filter((row) => row.drop_id === drop.id).map((row) => row.pundit_id),
    );
    const pundits = PUNDIT_IDS.filter((id) => published.has(id));
    return pundits.length
      ? [
          {
            dropId: drop.id,
            coverageDate: drop.coverage_date,
            fixture: null,
            pundits,
            canonicalPundit: parsePunditId(drop.canonical_pundit),
          },
        ]
      : [];
  });
}

// Most links are already in the recent list. If that initial lookup is
// unusually slow, overlap the exact lookup with it. Otherwise a valid older
// link could take three five-second reads plus two seconds of evidence.
async function sharedMatch(
  recent: ReturnType<typeof releaseWindow>,
  id: string | undefined,
  now: Date,
  signal: AbortSignal,
) {
  if (!isValidDropId(id)) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const page = await Promise.race([
      recent,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 1000);
      }),
    ]);
    if (page?.seen.has(id)) return page.matches.find((match) => match.dropId === id);
    signal.throwIfAborted();
    return (await releaseWindow(now, signal, id)).matches[0];
  } finally {
    clearTimeout(timer);
  }
}

async function selectEdition(
  pundit: PunditId,
  dropId: string | undefined,
  now: Date,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const recent = releaseWindow(now, signal);
  const [page, extra] = await Promise.all([recent, sharedMatch(recent, dropId, now, signal)]);
  const matches = page.matches.slice(0, MATCH_LIMIT);
  if (extra && !matches.some((row) => row.dropId === extra.dropId)) matches.push(extra);
  // Keep the public list as an explicit way back. An unavailable shared
  // match cannot silently borrow another game's recording or evidence.
  const featured = dropId ? matches.find((match) => match.dropId === dropId) : matches[0];
  const voice = featured ? editionPunditFor(featured, pundit) : null;
  const selected =
    featured && voice ? await publishedEdition(featured.dropId, voice, now, { signal }) : null;
  if (featured && (!selected || selected.drop.coverage_date !== featured.coverageDate)) return null;
  return { drop: page.drop, matches, featured, selected };
}

export async function getPublicToday(
  pundit: PunditId,
  dropId?: string,
  opening?: AbortSignal,
): Promise<PublicToday> {
  const now = new Date();
  const coverageDate = currentCoverageDate(now);
  // Leave time inside the browser's 15-second deadline. The shorter
  // opening-document budget and any cancellation still take precedence.
  const budget = AbortSignal.timeout(13_500);
  const signal = opening ? AbortSignal.any([opening, budget]) : budget;
  const select = () => selectEdition(pundit, dropId, now, signal);
  // A hold can commit between a listing and its joined release check. Retry
  // that entire selection once. Never send stale controls on a second change.
  const selection = (await select()) ?? (await select());
  if (!selection) throw new Error("The release changed. Refresh the edition.");
  const { drop, matches, featured, selected } = selection;
  const edition: PublicEdition | null = selected
    ? { coverageDate: selected.drop.coverage_date, variant: selected.variant }
    : null;
  const details = selected ? await safeEditionDetails(selected, signal) : NO_DETAILS;
  // A repair that changed the match after the list was read requires a
  // fresh selection. Never attach its score or proof to this recording.
  if (!details || (featured?.matchId && details.matchId && details.matchId !== featured.matchId))
    throw new Error("The published match changed. Refresh the edition.");
  const isToday =
    edition != null &&
    drop?.status === "published" &&
    edition.coverageDate === coverageDate &&
    edition.variant.drop_id === drop.id &&
    edition.variant.pundit_id === pundit;
  const state = !drop
    ? "prelaunch"
    : drop.status === "off_day"
      ? "off_day"
      : isToday
        ? "published"
        : "variant_unavailable";
  return {
    coverageDate,
    state,
    drop,
    variant: isToday ? edition!.variant : null,
    latest: isToday ? null : edition,
    matchId: details.matchId,
    teamIds: details.teamIds,
    fixture: details.fixture ?? featured?.fixture ?? null,
    proofCards: details.proofCards,
    matches,
  };
}

export async function getPublicVariant(
  dropId: string,
  pundit: PunditId,
): Promise<PublicToday | null> {
  const selected = await publishedEdition(dropId, pundit, new Date());
  if (!selected) return null;
  const { variant, drop } = selected;
  // Before the single-league cutoff this lookup is required. An outage is
  // inconclusive and must not send a withdrawal to a player that is listening.
  const needsLeague = drop.coverage_date < PREMIER_LEAGUE_ONLY_SINCE;
  const details = needsLeague ? await editionDetails(selected) : await safeEditionDetails(selected);
  if (!details || (needsLeague && !details.matchId)) return null;
  return {
    coverageDate: drop.coverage_date,
    state: "published" as const,
    drop,
    variant,
    latest: null,
    matchId: details.matchId,
    teamIds: details.teamIds,
    fixture: details.fixture,
    proofCards: details.proofCards,
    matches: [],
  };
}

export type ReporterFeedItem = Pick<
  PublicVariant,
  | "drop_id"
  | "pundit_id"
  | "title"
  | "description"
  | "audio_url"
  | "audio_bytes"
  | "audio_duration_sec"
  | "share_image_url"
  | "published_at"
> & {
  daily_drops: { coverage_date: string; published_at: string | null } | null;
};

export async function getReporterFeed(limit = 100) {
  const safeLimit = Number.isFinite(limit) ? Math.min(100, Math.max(1, Math.trunc(limit))) : 100;
  const now = new Date();
  const filter = releasedDropFilter(currentCoverageDate(now), now, "daily_drops.");
  const rows = await publicRest<ReporterFeedItem[]>(
    `pundit_variants?pundit_id=eq.zen&status=eq.published&${filter}&published_at=lte.${now.toISOString()}&select=${mediaColumns},title,description,share_image_url,daily_drops!inner(coverage_date,published_at)&order=daily_drops(coverage_date).desc,published_at.desc,id.desc&limit=${safeLimit}`,
  );
  const released = rows.filter(
    (row) =>
      row.pundit_id === "zen" &&
      isValidDropId(row.drop_id) &&
      row.daily_drops &&
      completedMatchDay(row.daily_drops.coverage_date, now) &&
      hasReleasedAt(row.daily_drops.published_at, now, row.daily_drops.coverage_date) &&
      hasReleasedAudio(row, now, row.daily_drops.coverage_date),
  );
  if (!released.length) return [];

  // One bounded league lookup for the entire feed. If this check fails
  // the handler returns a temporary error so readers can keep the last feed.
  const ids = released.map((row) => row.drop_id).join(",");
  const packs = await evidenceRead<
    Array<
      Pick<PackMatchRow, "drop_id" | "match_id"> & {
        match: { id: string; league_id: string | null } | null;
      }
    >
  >(
    `evidence_packs?drop_id=in.(${ids})&sealed_at=not.is.null&select=drop_id,match_id,match:matches(id,league_id)&limit=1000`,
  );
  if (packs.length >= 1000) throw new Error("Could not verify all podcast matches.");
  const fixtures = matchByDrop(packs);
  const eligible = new Set(
    packs
      .filter(
        ({ match, match_id, drop_id }) =>
          match?.id === match_id &&
          isPremierLeague(match.league_id) &&
          fixtures.get(drop_id) === match_id,
      )
      .map(({ drop_id }) => drop_id),
  );
  return released.filter((row) => eligible.has(row.drop_id));
}

// Compatibility fields only. Derive the database selection and the response
// from the same schema so a disabled score never needs a read grant here.
const forecastTime = z.iso.datetime({ offset: true });
const forecastRule = z.object({
  metric: z.string(),
  operator: z.enum(["gt", "gte", "lt", "lte", "eq", "between"]),
  value: z.union([z.number(), z.string(), z.tuple([z.number(), z.number()])]),
  window: z.string().optional(),
});
const probabilities = z.object({ home: z.number(), draw: z.number(), away: z.number() });
const publicPrediction = z.object({
  id: z.uuid(),
  pundit_id: z.enum(PUNDIT_IDS),
  match_id: z.string(),
  kickoff_at: forecastTime,
  locked_at: forecastTime,
  shared_probabilities: probabilities,
  pundit_probabilities: probabilities,
  thesis: z.string(),
  measurable_advantage: z.string(),
  indicator: z.string(),
  expected_turning_point: z.string(),
  falsifier: z.string(),
  evaluation_rule: forecastRule,
  settlement: z
    .object({
      outcome: z.enum(["home", "draw", "away"]).optional(),
      rule: forecastRule.optional(),
      observed: z.union([z.number(), z.string()]).nullish(),
    })
    .nullable(),
  status: z.enum(["open", "correct", "partly_correct", "wrong", "unjudgeable"]),
  brier_score: z.number().nullable(),
  log_loss: z.number().nullable(),
  receipt: z.string().nullable(),
  settled_at: forecastTime.nullable(),
});
const unscored = publicPrediction.omit({ brier_score: true, log_loss: true, settlement: true });
export type PublicPrediction = z.infer<typeof publicPrediction>;

export async function getPublicReceipts(pundit: PunditId, id: string | null, offset: number) {
  const filter = id ? `&id=eq.${id}&limit=1` : `&offset=${offset}&limit=${RECEIPT_PAGE_SIZE + 1}`;
  const rows = await publicRest<unknown[]>(
    `prediction_ledger?pundit_id=eq.${pundit}&status=in.(correct,partly_correct,wrong)${filter}&select=${publicReceiptColumns}&order=kickoff_at.desc,id.desc`,
  );
  if (!Array.isArray(rows) || (id && rows.length > 1)) throw new Error("Invalid results.");
  const page = rows.slice(0, RECEIPT_PAGE_SIZE);
  const now = Date.now();
  const items = page.flatMap((row) => {
    const item = checkedReceipt(row, pundit, now);
    return item && (!id || item.id === id) ? [item] : [];
  });
  return { items, more: !id && rows.length > page.length, withheld: items.length < page.length };
}

export async function getPublicPredictions(pundit: PunditId): Promise<PublicPrediction[]> {
  const scores = process.env.PUBLIC_FORECAST_SCORES_ENABLED === "true";
  const schema = scores ? publicPrediction : unscored;
  const fields = Object.keys(schema.shape).join(",");
  const rows = await publicRest<unknown>(
    `prediction_ledger?pundit_id=eq.${pundit}&select=${fields}&order=kickoff_at.desc&limit=100`,
  );
  if (!Array.isArray(rows) || rows.length > 100) throw new Error("Invalid predictions.");
  return rows.map((row) => {
    const prediction = schema.parse(row);
    if (prediction.pundit_id !== pundit) throw new Error("Unexpected pundit.");
    return { brier_score: null, log_loss: null, settlement: null, ...prediction };
  });
}
