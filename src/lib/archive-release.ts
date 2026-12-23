import { queryOptions, type QueryClient } from "@tanstack/react-query";
import { regexes } from "zod/v4/core";
import type { ArchiveData } from "./api/archive.functions";
import { getEpisode } from "./api/feed.functions";
import { RELEASE_CHECK_MS, safePublishedUrl } from "./published-show";

// The loader is in Today's startup graph even for someone who never
// opens an archive page. Use Zod's UUID pattern here. The server still
// validates the complete request independently.
const episodeId = regexes.uuid();
export function isEpisodeId(id: unknown): id is string {
  return typeof id === "string" && episodeId.test(id);
}

/** The direct link and the player share one check for the requested
 * archive item. Only an explicit reply for this ID can withdraw it. */
export function archiveRelease(id: string) {
  const key = id.toLowerCase();
  return queryOptions({
    queryKey: ["archive-episode", key],
    queryFn: async ({ signal }) => {
      const result = await getEpisode({
        data: { id: key },
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
      if (
        result?.id !== key ||
        (result.episode !== null &&
          (result.episode?.id !== key ||
            result.episode.format !== "match" ||
            (result.episode.audioUrl === null
              ? !result.episode.script?.trim()
              : !safePublishedUrl(result.episode.audioUrl))))
      )
        throw new Error("We couldn’t confirm this archive recording.");
      return result.episode;
    },
    staleTime: RELEASE_CHECK_MS,
    networkMode: "always",
    retry: false,
  });
}

/** Remove the old match and score even when a replacement list fails.
 * Rechecking this one ID must not require loading everyone's archive. */
export function forgetArchiveRelease(client: QueryClient, id: string) {
  const lists = { queryKey: ["archive"] };
  void client.cancelQueries(lists);
  client.removeQueries({ ...lists, type: "inactive" });
  client.setQueriesData<ArchiveData>({ ...lists, type: "active" }, (data) => {
    if (!data?.matches.some((match) => match.episode?.id === id)) return data;
    return { ...data, matches: data.matches.filter((match) => match.episode?.id !== id) };
  });
  void client.invalidateQueries(lists);
  void client.invalidateQueries({ queryKey: ["archive-overview"] });
}
