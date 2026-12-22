import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import type { PunditId } from "@/lib/pundit/types";
import { parseToday } from "@/lib/today-show-model";
import { batchEditionReads } from "./edition-batch.server";
import { getPublicToday } from "./editorial-public.server";
import { readPunditCookie } from "./pundit-cookie.server";

async function readEdition(pundit: PunditId, drop?: string) {
  const budget = AbortSignal.timeout(450);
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
  const device = readPunditCookie(getRequest());
  const requested = pundit ?? device ?? "zen";
  const data = await (drop ? readEdition(requested, drop) : latestEdition(requested));
  return { requested, device, drop, at: Date.now(), data };
}
