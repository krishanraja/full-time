import { createHash } from "node:crypto";
import { currentCoverageDate } from "@/lib/london-date";
import type { PunditId } from "@/lib/pundit/types";
import { getPublicToday, getPublicVariant, getReporterFeed } from "./editorial-public.server";

// These public projections depend only on the London day and the validated
// match and voice. Join simultaneous reads on a server. Never reuse a
// completed read, a failed request or a caller's conditional response.
function sharePending<Args extends (string | undefined)[], Value>(
  load: (...args: Args) => Promise<Value>,
) {
  const pending = new Map<string, Promise<Value>>();
  return (...args: Args) => {
    const key = JSON.stringify([currentCoverageDate(), ...args]);
    const existing = pending.get(key);
    if (existing) return existing;
    if (pending.size >= 64) return load(...args);
    const read = load(...args).finally(() => pending.delete(key));
    pending.set(key, read);
    return read;
  };
}

export const readToday = sharePending((voice: PunditId, drop?: string) =>
  getPublicToday(voice, drop),
);
export const readVariant = sharePending(getPublicVariant);
export const readReporterFeed = sharePending(() => getReporterFeed());

// Check publication first, even on a conditional request. A 304 is valid
// only for the current representation, including any corrections to proof.
export function editionResponse(request: Request, body: string, type = "application/json") {
  const tag = `"${createHash("sha256").update(body).digest("base64url")}"`;
  const headers = new Headers({
    "Cache-Control": "private, no-cache, must-revalidate",
    ETag: `W/${tag}`,
  });
  const match = request.headers.get("If-None-Match")?.trim();
  if (match === "*" || match?.split(",").some((entry) => entry.trim().replace(/^W\//, "") === tag))
    return new Response(null, { status: 304, headers });
  headers.set("Content-Type", type);
  return new Response(body, { headers });
}
