import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import type { PunditId } from "@/lib/pundit/types";
import { isLinkPreview } from "@/lib/show-preview";
import { parseToday } from "@/lib/today-show-model";
import { batchEditionReads } from "./edition-batch.server";
import { getPublicToday } from "./editorial-public.server";
import { readPunditCookie } from "./pundit-cookie.server";

async function readEdition(pundit: PunditId, drop?: string, wait = 450) {
  const budget = AbortSignal.timeout(wait);
  const response = await getPublicToday(pundit, drop, budget);
  budget.throwIfAborted();
  return parseToday(response);
}

// Share no device hints or arbitrary IDs from match links.
const latestEdition = batchEditionReads((pundit: PunditId) => readEdition(pundit));

// Only already-public data belongs in the opening HTML. A local voice cookie
// is a hint, never an identity. Never look up an account from this request.
export async function todayOpening(pundit?: PunditId, drop?: string) {
  setResponseHeader("Cache-Control", "private, no-store");
  setResponseHeader("Vary", "Cookie");
  const request = getRequest();
  const device = readPunditCookie(request);
  const requested = pundit ?? device ?? "zen";
  // A messaging app reads the page once to draw a link's preview, and has no
  // second request to fall back on. Give it longer than a person would wait.
  const wait = isLinkPreview(request.headers.get("user-agent")) ? 4_000 : undefined;
  const data = await (drop ? readEdition(requested, drop, wait) : latestEdition(requested));
  return { requested, device, drop, at: Date.now(), data };
}
