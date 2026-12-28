import { PREMIER_LEAGUE_CLUBS } from "@/lib/premier-league";
import { londonDate } from "@/lib/london-date";

/** One club's place in the stored league table: everything the host of a call
 *  may state as fact. The table is the provider's, saved once a day by the
 *  ingest (`standings_snapshots`). */
export type ClubTable = {
  /** The London day the table was saved, YYYY-MM-DD. */
  day: string;
  rank: number;
  points: number;
  played: number;
  win: number | null;
  draw: number | null;
  lose: number | null;
  goalsDiff: number | null;
  /** Points above the club in 18th, or behind the club in 17th. */
  safety: number;
  /** Points ahead of 2nd for the leaders, or behind the leaders. */
  top: number;
  /** Points behind the club in 4th. Zero for a club inside the top four. */
  fourth: number;
};

/** A table is saved every day, so one older than this means the ingest has
 *  stopped and the host should say it cannot check. */
export const MAX_TABLE_AGE_DAYS = 3;

type Row = {
  team_id: string;
  rank: number;
  points: number;
  played: number;
  win?: unknown;
  draw?: unknown;
  lose?: unknown;
  goalsDiff?: unknown;
};

const whole = (value: unknown): value is number => Number.isInteger(value);
const count = (value: unknown) => (whole(value) && value >= 0 ? value : null);

/** Every club once, every place once. Anything else is not a table. */
function wholeTable(rows: unknown): Row[] | null {
  if (!Array.isArray(rows) || rows.length !== PREMIER_LEAGUE_CLUBS) return null;
  const table = rows as Row[];
  const sound = table.every(
    (row) =>
      typeof row?.team_id === "string" && whole(row.rank) && whole(row.points) && whole(row.played),
  );
  if (!sound || new Set(table.map((row) => row.team_id)).size !== table.length) return null;
  const byRank = [...table].sort((a, b) => a.rank - b.rank);
  return byRank.every((row, index) => row.rank === index + 1) ? byRank : null;
}

/** A club's line of the latest table, or null when there is no sound, recent
 *  one. Pure, so it can be tested without a database. */
export function clubTable(
  snapshot: { rows: unknown; captured_at: string } | undefined,
  teamId: string,
  now = new Date(),
): ClubTable | null {
  if (!snapshot) return null;
  const captured = Date.parse(snapshot.captured_at);
  const age = now.getTime() - captured;
  if (!(age >= 0 && age <= MAX_TABLE_AGE_DAYS * 86_400_000)) return null;
  const table = wholeTable(snapshot.rows);
  const row = table?.find((entry) => entry.team_id === teamId);
  if (!table || !row) return null;
  const at = (rank: number) => table[rank - 1]!.points;
  return {
    day: londonDate(new Date(captured)),
    rank: row.rank,
    points: row.points,
    played: row.played,
    win: count(row.win),
    draw: count(row.draw),
    lose: count(row.lose),
    goalsDiff: whole(row.goalsDiff) ? row.goalsDiff : null,
    safety: row.rank <= 17 ? row.points - at(18) : at(17) - row.points,
    top: row.rank === 1 ? row.points - at(2) : at(1) - row.points,
    fourth: row.rank <= 4 ? 0 : at(4) - row.points,
  };
}
