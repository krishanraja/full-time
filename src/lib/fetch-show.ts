import type { QueryClient } from "@tanstack/react-query";
import type { PunditId } from "./pundit/types";
import { parseToday, showFrom } from "./today-show-model";

/** Only the public variant endpoint can confirm the take is unavailable.
 * A missing match in a short list or an intermediary 404 cannot. */
export async function fetchShow(drop: string, pundit: PunditId, recheck?: AbortSignal) {
  const timeout = AbortSignal.timeout(15_000);
  const response = await fetch(`/api/public/drops/${encodeURIComponent(drop)}/variants/${pundit}`, {
    signal: recheck ? AbortSignal.any([timeout, recheck]) : timeout,
    cache: recheck ? "no-store" : "default",
    redirect: "error",
  });
  if (response.status === 404 && (await response.json())?.code === "variant_unavailable")
    return null;
  if (!response.ok) throw new Error("We could not fetch that checked show.");
  const data = parseToday(await response.json());
  const found = showFrom(data);
  if (!found || found.variant.drop_id !== drop || found.variant.pundit_id !== pundit)
    throw new Error("We could not verify this match and voice.");
  return data;
}

export function forgetWithdrawn(client: QueryClient, drop: string, pundit: PunditId) {
  client.removeQueries({ queryKey: ["show", drop, pundit], exact: true });
  // A cached preference or shared link must not restore this take on return.
  client.removeQueries({ queryKey: ["today"], type: "inactive" });
}
