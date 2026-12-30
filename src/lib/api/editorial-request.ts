import { z } from "zod";
import { currentCoverageDate } from "@/lib/london-date";
import { PUNDIT_IDS } from "@/lib/pundit/types";

// Validate before allocating a durable run. An empty or misspelled subset
// must never turn a one-voice diagnostic into six writing attempts.
export function editorialRequest(query: URLSearchParams, now = new Date()) {
  const allowed = new Set(["date", "matchId", "pundits", "attempts", "budget", "token"]);
  for (const key of query.keys()) {
    if (!allowed.has(key) || query.getAll(key).length !== 1) return null;
  }
  const token = query.get("token");
  // A retryable request cannot recompute yesterday after London midnight.
  if (token !== null && (!query.has("date") || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(token)))
    return null;
  const coverageDate = query.get("date") ?? currentCoverageDate(now);
  const matchId = query.get("matchId") ?? undefined;
  const attempts = query.get("attempts");
  // Dollars. It can only lower the run's own limit, which the workflow checks.
  const budget = query.get("budget");
  if (
    !z.iso.date().safeParse(coverageDate).success ||
    coverageDate > currentCoverageDate(now) ||
    (matchId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(matchId)) ||
    (attempts !== null && !/^([1-9]|10)$/.test(attempts)) ||
    (budget !== null &&
      (!/^\d(\.\d{1,2})?$/.test(budget) || Number(budget) <= 0 || Number(budget) > 6))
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
    budgetUsd: budget ? Number(budget) : undefined,
  };
}

// Operator tokens cannot contain a slash, so an automatic key cannot
// impersonate a named repair. The same request must survive a changed
// launch mode, a lost reply or a harmless reordering of the pundits.
export function manualRunToken(
  input: NonNullable<ReturnType<typeof editorialRequest>>,
  token: string | null,
) {
  if (token) return `manual:${token}`;
  const { coverageDate, matchId, punditIds, maxAttempts, budgetUsd } = input;
  const voices = punditIds?.slice().sort().join(",");
  const key = ["manual:daily", coverageDate, matchId, voices, maxAttempts].join("/");
  return budgetUsd === undefined ? key : `${key}/budget-${budgetUsd}`;
}

export function editorialMode(
  request: { punditIds?: readonly string[]; maxAttempts?: number },
  prelaunchMode: boolean,
) {
  return prelaunchMode || request.punditIds || request.maxAttempts !== undefined
    ? "full_rehearsal"
    : "publication";
}

async function boundedText(request: Request, limit: number) {
  if (!request.body) return "";
  if (Number(request.headers.get("content-length")) > limit) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

// The manual wrapper historically posts {}. No input is read from a body.
// Reject a caller's misplaced options rather than running with defaults.
export async function emptyDispatchBody(request: Request) {
  const text = await boundedText(request, 128);
  return text !== null && /^\s*(\{\s*\})?\s*$/.test(text);
}

const uuid = z.uuid().transform((id) => id.toLowerCase());
export const publicationRequest = z.strictObject({
  dropId: uuid,
  revision: uuid,
  reviewIds: z
    .array(uuid)
    .min(1)
    .max(PUNDIT_IDS.length)
    .refine((ids) => new Set(ids).size === ids.length),
});

// Keep the exact decisions out of URLs, access logs and status responses.
export async function readPublicationRequest(request: Request) {
  if (
    request.method !== "POST" ||
    new URL(request.url).search ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  )
    return null;
  const text = await boundedText(request, 1024);
  if (!text) return null;
  try {
    const result = publicationRequest.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

// A completed Workflow may still have withheld an edition. Only the
// outcome belongs in a status response, never a draft, gate text or asset.
export function publicRunOutcome(value: unknown) {
  if (typeof value !== "object" || !value) return "unknown";
  const result = value as {
    skipped?: boolean;
    published?: boolean;
    awaitingReview?: boolean;
    promise?: { passed?: boolean };
  };
  if (result.skipped === true) return "skipped";
  if (result.promise?.passed === false && result.published === false) return "withheld";
  if (result.promise?.passed !== true) return "unknown";
  if (result.awaitingReview === true)
    return result.published === false ? "awaiting_review" : "unknown";
  if (result.published === true) return "published";
  return result.published === false ? "private_pass" : "unknown";
}
