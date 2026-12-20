import { readSnapshot, productFacts } from "../../../scripts/pl-evidence/snapshot.mjs";
import { londonDate } from "@/lib/london-date";
import type { StructuredMatchInput } from "./evidence";

/** Read-only, opt-in. No persistence, publishing, or model calls. A configured
 * but invalid snapshot fails closed before any writer can receive its facts. */
export async function loadIntakeEvidence(
  match: StructuredMatchInput["match"],
  options: { end?: string } = {},
): Promise<{
  facts: import("./types").EvidenceItem[];
  unavailable: string[];
}> {
  if (process.env.FT_EVIDENCE_INTAKE_ENABLED !== "true") return { facts: [], unavailable: [] };
  const encoded = process.env.GOOGLE_DRIVE_OAUTH_JSON;
  const folderId = process.env.FT_DRIVE_FOLDER_ID;
  if (!encoded || !folderId)
    throw new Error("Evidence intake enabled without configured Drive access");
  let credentials: Record<string, unknown>;
  try {
    credentials = JSON.parse(encoded);
  } catch {
    throw new Error("Evidence intake credentials are invalid JSON");
  }
  const date = londonDate(new Date(match.kickoffAt));
  // Use the newest sealed covering window. A diagnostic can pin one exact
  // archived window; earlier published packs remain sealed and unchanged.
  for (const offset of options.end ? [0] : [2, 1, 0]) {
    const end = new Date(`${date}T12:00:00Z`);
    end.setUTCDate(end.getUTCDate() + offset);
    const snapshot = await readSnapshot(options.end ?? end.toISOString().slice(0, 10), {
      credentials,
      folderId,
    });
    if (snapshot)
      return { facts: productFacts(snapshot.raw, snapshot.normal, match), unavailable: [] };
  }
  return {
    facts: [],
    unavailable: ["Scheduled independent evidence snapshot is not available for this match yet"],
  };
}

// Only the authenticated intake diagnostic accepts pl_ identifiers. Never
// insert these into the API-Football match table or pass them to a writer.
export async function loadLeagueReadback(matchId: string, end: string) {
  const { finalResult, leagueBase } = await import("../../../scripts/pl-evidence/league.mjs");
  if (!/^pl_\d+$/.test(matchId)) throw new Error("Invalid league ID");
  const response = await fetch(leagueBase + "/" + matchId.slice(3), {
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw new Error("Official match unavailable");
  const row = finalResult(await response.json());
  if ("pl_" + row.provider_id !== matchId) throw new Error("Official ID conflict");
  const [homeScore, awayScore] = row.score.split("-").map(Number);
  const match = {
    id: matchId,
    homeTeam: row.home,
    awayTeam: row.away,
    homeScore,
    awayScore,
    competition: "Premier League",
    kickoffAt: row.kickoffAt,
    source: "premierleague.com",
  };
  const input: StructuredMatchInput = {
    match,
    events: [],
    intakeEvidence: await loadIntakeEvidence(match, { end }),
  };
  return { input, coverageDate: row.date };
}
