import type { QueryClient } from "@tanstack/react-query";
import type { PublicToday } from "./api/editorial-public.server";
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
  // A failed refresh leaves the last success in an active query. Retire
  // only the confirmed recording and its proof, even if that list is down.
  client.setQueriesData<PublicToday>({ queryKey: ["today"], type: "active" }, (data) => {
    if (!data) return;
    const take = showFrom(data)?.variant;
    const selected = take?.drop_id === drop && take.pundit_id === pundit;
    const listed = data.matches.some((m) => m.dropId === drop && m.pundits.includes(pundit));
    if (!selected && !listed) return;
    const matches = data.matches.flatMap((match) => {
      if (match.dropId !== drop) return [match];
      const pundits = match.pundits.filter((id) => id !== pundit);
      const canonicalPundit = match.canonicalPundit === pundit ? null : match.canonicalPundit;
      return pundits.length ? [{ ...match, pundits, canonicalPundit }] : [];
    });
    if (!selected) return { ...data, matches };
    return {
      coverageDate: data.coverageDate,
      state: "variant_unavailable",
      drop: null,
      variant: null,
      latest: null,
      matchId: null,
      teamIds: [],
      fixture: null,
      proofCards: [],
      matches,
    };
  });
}
