import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect } from "react";
import { useAuth } from "@/hooks/use-auth";
import { getMyFollows, setFollow } from "@/lib/api/follows.functions";
import { track } from "@/lib/analytics";
import { type FollowList, deviceClubs, followKey, initialClubs, saveClub } from "./follow-state";
import { hasClientSupabaseConfig } from "./supabase-availability";

// One subscription for the Teams screen. Only device choices belong in
// localStorage. A real account's favourites are cached under that user id.
export function useTeamFollows() {
  const { user, loading, error } = useAuth();
  const owner = user && !user.is_anonymous ? user.id : null;
  const authFailed = Boolean(error && hasClientSupabaseConfig());
  const load = useServerFn(getMyFollows);
  const commit = useServerFn(setFollow);
  const cache = useQueryClient();
  const state = useQuery({
    queryKey: followKey(owner),
    enabled: !loading && !authFailed,
    queryFn: async () => {
      if (!owner) return deviceClubs();
      const result = await load({ signal: AbortSignal.timeout(5_000) });
      if (result.userId !== owner) throw new Error("The active account changed.");
      return initialClubs(result.ids);
    },
    networkMode: "always",
    gcTime: owner ? 5 * 60_000 : Infinity,
    staleTime: (q) => {
      const data = q.state.data;
      if (data?.tabOnly || (data && Object.keys(data.pending).length)) return Infinity;
      return owner ? 30_000 : 0;
    },
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useEffect(() => {
    if (owner || loading || state.data?.tabOnly) return;
    const refresh = (event: StorageEvent) => {
      if (event.key === null || event.key === "full-time:follows") {
        cache.setQueryData(followKey(null), deviceClubs());
      }
    };
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [cache, loading, owner, state.data?.tabOnly]);

  const data = !loading && !authFailed ? state.data : undefined;
  const canChange = !!data && !state.isError && !state.isFetching;
  function choose(id: string) {
    const current = cache.getQueryData<FollowList>(followKey(owner));
    if (!canChange || !current || current.pending[id] !== undefined) return;
    const following = !current.ids.includes(id);
    // Count the explicit intent once, never a retry or hydration.
    if (current.failed[id] === undefined) {
      track("follow", {
        entity_type: "team",
        entity_id: id.slice(5),
        action: following ? "follow" : "unfollow",
      });
    }
    void saveClub(cache, owner, { id, following }, async (change) => {
      if (!owner) throw new Error("An account is required.");
      return commit({ data: { owner, ...change }, signal: AbortSignal.timeout(5_000) });
    });
  }
  return {
    data,
    choose,
    canChange,
    signedIn: !!owner,
    readFailed: authFailed || state.isError,
    retryRead: () => {
      if (authFailed) window.location.reload();
      else void state.refetch();
    },
  };
}
