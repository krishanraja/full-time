import { z } from "zod";
import { currentCoverageDate, londonDate } from "@/lib/london-date";
import { PUNDIT_IDS } from "@/lib/pundit/types";

// Validate before allocating a durable run. An empty or misspelled subset
// must never turn a one-voice diagnostic into six writing attempts.
export function editorialRequest(query: URLSearchParams, now = new Date()) {
  if (
    ["date", "matchId", "pundits", "attempts", "token"].some((key) => query.getAll(key).length > 1)
  )
    return null;
  const coverageDate = query.get("date") ?? currentCoverageDate(now);
  const matchId = query.get("matchId") ?? undefined;
  const attempts = query.get("attempts");
  if (
    !z.iso.date().safeParse(coverageDate).success ||
    coverageDate > londonDate(now) ||
    (matchId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(matchId)) ||
    (attempts !== null && !/^([1-9]|10)$/.test(attempts))
  )
    return null;
  const subset = z
    .array(z.enum(PUNDIT_IDS))
    .min(1)
    .max(PUNDIT_IDS.length)
    .optional()
    .safeParse(
      query
        .get("pundits")
        ?.split(",")
        .map((value) => value.trim()),
    );
  if (!subset.success || (subset.data && new Set(subset.data).size !== subset.data.length))
    return null;
  return {
    coverageDate,
    matchId,
    punditIds: subset.data,
    maxAttempts: attempts ? Number(attempts) : undefined,
  };
}
