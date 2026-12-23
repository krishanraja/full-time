import { createHash } from "node:crypto";
import { batchEditionReads } from "./edition-batch.server";
import type { PunditId } from "@/lib/pundit/types";
import { getPublicToday, getPublicVariant, getReporterFeed } from "./editorial-public.server";

export const readToday = batchEditionReads((voice: PunditId, drop?: string) =>
  getPublicToday(voice, drop),
);
export const readVariant = batchEditionReads(getPublicVariant);
export const readReporterFeed = batchEditionReads(() => getReporterFeed());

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
