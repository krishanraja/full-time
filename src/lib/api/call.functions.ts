import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";
import { z } from "zod";
import { clubTable, type ClubTable } from "@/lib/call/club-table";
import { londonDate } from "@/lib/london-date";
import { PREMIER_LEAGUE_ID, leagueSeasonFor } from "@/lib/premier-league";

/** One club's line of the latest league table, for the host of a call.
 *
 *  It takes a club and nothing else: no recording, name or opinion is ever
 *  sent here. `table` is null when the stored table is missing, broken or
 *  more than three days old, and the host then says it cannot check. */
export const getClubTable = createServerFn({ method: "GET" })
  .validator(z.object({ teamId: z.string().regex(/^af_[1-9]\d{0,6}$/) }))
  .handler(async ({ data }): Promise<{ table: ClubTable | null }> => {
    setResponseHeader("Cache-Control", "private, no-store");
    const now = new Date();
    // Standings have no public policy, so the server reads them.
    const { serviceRest } = await import("@/lib/pundit/service-rest.server");
    const snapshots = await serviceRest<Array<{ rows: unknown; captured_at: string }>>(
      `standings_snapshots?league_id=eq.${PREMIER_LEAGUE_ID}&season=eq.${leagueSeasonFor(
        londonDate(now),
      )}&captured_at=lte.${encodeURIComponent(
        now.toISOString(),
      )}&select=rows,captured_at&order=captured_at.desc&limit=1`,
      { timeoutMs: 4_000 },
    );
    return { table: clubTable(snapshots[0], data.teamId, now) };
  });
