import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import type { PunditId } from "@/lib/pundit/types";
import { parseToday } from "@/lib/today-show-model";
import { currentCoverageDate } from "@/lib/london-date";
import { getPublicToday } from "./editorial-public.server";
import { readPunditCookie } from "./pundit-cookie.server";

async function readEdition(pundit: PunditId, drop?: string) {
  const budget = AbortSignal.timeout(450);
  const response = await getPublicToday(pundit, drop, budget);
  budget.throwIfAborted();
  return parseToday(response);
}

// Collapse a burst of opens for the same voice on one server. Share only a
// pending public read. Keep no results across requests, never share a cookie,
// and avoid storing arbitrary drop IDs from links in a process-wide map.
const pending = new Map<string, ReturnType<typeof readEdition>>();
function firstEdition(pundit: PunditId, drop?: string) {
  if (drop) return readEdition(pundit, drop);
  const key = `${currentCoverageDate()}:${pundit}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const request = readEdition(pundit).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

// Only already-public data belongs in the opening HTML. A local voice cookie
// is a hint, never an identity. Never look up an account from this request.
export async function todayOpening(pundit?: PunditId, drop?: string) {
  setResponseHeader("Cache-Control", "private, no-store");
  setResponseHeader("Vary", "Cookie");
  const device = readPunditCookie(getRequest());
  const requested = pundit ?? device ?? "zen";
  const data = await firstEdition(requested, drop);
  return { requested, device, drop, at: Date.now(), data };
}
