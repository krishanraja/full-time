import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TodayShowPlayer } from "@/components/TodayShowPlayer";
import { PERSONALITIES, type PersonalityId } from "@/components/PersonalitySelector";
import { useAuth } from "@/hooks/use-auth";
import { useCoverageDay } from "@/hooks/use-coverage-day";
import { usePunditPreference } from "@/hooks/use-pundit-preference";
import { isValidDropId, MATCH_LIMIT } from "@/lib/published-show";
import { validPundit } from "@/lib/pundit-preference";
import { editionPunditFor } from "@/lib/edition-pundit";
import { canPause, playerStore } from "@/lib/player-store";
import { editionEpisode, parseToday, showFrom, type TodayShow } from "@/lib/today-show-model";
import { pageSeo } from "@/lib/seo";
import type { PublicMatch, PublicToday } from "@/lib/api/editorial-public.server";
import { fixtureVariant, todayFixture } from "@/fixtures/today";

type HomeSearch = { pundit?: PersonalityId; drop?: string; fixture?: "today" };

async function fetchToday(pundit: PersonalityId, drop: string | undefined) {
  const query = new URLSearchParams({ pundit });
  if (drop) query.set("drop", drop);
  const response = await fetch(`/api/public/drops/today?${query}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("We could not fetch today's show.");
  return parseToday(await response.json());
}

/** One pundit's show about one match. A 404 means that pundit published
 *  nothing for it, which Today prevents by only offering pundits who did. */
async function fetchShow(drop: string, pundit: PersonalityId) {
  const response = await fetch(`/api/public/drops/${encodeURIComponent(drop)}/variants/${pundit}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error("We could not fetch that checked show.");
  return parseToday(await response.json());
}

/** The show the listener last committed to on Today: switched to, stepped
 *  to, or pressed play on. Module state, so it outlives the page: leaving for
 *  Teams and coming back used to reopen on the server's pick while another
 *  match kept playing, with no pause control on screen. Restored only while
 *  the player is starting or playing that exact show. Bookmarks handle
 *  paused shows without overriding a newer match or a Settings pick. */
type Selection = { show: TodayShow; matches: PublicMatch[] };
let committed: Selection | null = null;

function pinnedShow() {
  const state = playerStore.get();
  return committed && canPause(state) && state.episode?.id === committed.show.variant.id
    ? committed
    : null;
}

// Subscribe to transport changes without rerendering on every timeupdate.
function playbackStatus() {
  return playerStore.get().status;
}

// Carry the first public match with the document only when it is quick.
// Subsequent navigation, a timeout or an unconfigured server use the
// ordinary Today request. Never carry a server-only client into the browser.
const firstMatch = createIsomorphicFn()
  .client((_search: HomeSearch) => null)
  .server(async (search: HomeSearch) => {
    if (search.fixture) return null;
    try {
      const { todayOpening } = await import("@/lib/api/today-opening.server");
      return await todayOpening(search.pundit, search.drop);
    } catch {
      return null;
    }
  });

export const Route = createFileRoute("/")({
  // The router serializes this key in HTML. Never include the full search
  // object, which can carry an email sign-in code or other private values.
  loaderDeps: ({ search: { pundit, drop, fixture } }) => ({ pundit, drop, fixture }),
  loader: ({ deps }) => firstMatch(deps),
  validateSearch: (search: Record<string, unknown>): HomeSearch => ({
    pundit: validPundit(search.pundit),
    drop: isValidDropId(search.drop) ? search.drop.toLowerCase() : undefined,
    fixture: import.meta.env.DEV && search.fixture === "today" ? "today" : undefined,
  }),
  head: () =>
    pageSeo({
      path: "/",
      title: "Full Time - Six AI Pundits, one real match",
      description:
        "Pick an AI Pundit and play a complete Premier League show built from checked match facts.",
    }),
  component: Home,
});

function Home() {
  const search = Route.useSearch();
  const hydrated = useHydrated();
  const first = Route.useLoaderData();
  // A loader result from a previous mount or a different shared link must
  // never replace the listener's deliberate selection.
  const [opening, setOpening] = useState(() => (hydrated ? null : first));
  const initial =
    opening?.drop === search.drop && (!search.pundit || opening?.requested === search.pundit)
      ? opening
      : null;
  const queryClient = useQueryClient();
  const auth = useAuth();
  const useFixture = search.fixture === "today";
  const due = useCoverageDay();
  const lastDay = useRef<string | null>(null);
  useEffect(() => {
    if (lastDay.current && due !== lastDay.current && !useFixture) {
      void queryClient.invalidateQueries({ queryKey: ["today"] });
    }
    lastDay.current = due;
  }, [due, queryClient, useFixture]);
  const preference = usePunditPreference(auth, initial?.device);
  const [explicitChoice, setExplicitChoice] = useState<PersonalityId>();
  const preferred = explicitChoice ?? search.pundit ?? preference.choice;
  // What is on screen once the listener has moved: another pundit or another
  // match. Null means "whatever the Today response opened on".
  const [selection, setSelection] = useState(pinnedShow);
  const view = selection?.show;
  const status = useSyncExternalStore(playerStore.subscribe, playbackStatus, () => "idle");
  const matchesRef = useRef<PublicMatch[]>([]);
  const setView = useCallback((show: TodayShow) => {
    committed = { show, matches: matchesRef.current };
    setSelection(committed);
  }, []);
  const [pending, setPending] = useState<{ dropId: string; pundit: PersonalityId } | null>(null);
  const [failed, setFailed] = useState<{
    dropId: string;
    pundit: PersonalityId;
    remember: boolean;
  } | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const switching = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      switching.current?.abort();
      switching.current = null;
    },
    [],
  );
  // A late profile read or a successful retry can correct a device fallback.
  // An explicit match or voice stays in view throughout that refresh.
  const openingPundit = search.pundit || preference.ready || explicitChoice ? preferred : null;

  const sameOpening = initial && initial.requested === openingPundit;
  useEffect(() => {
    // Only the first selection can use this document. Renew if midnight
    // fell during loading even if the server response is seconds old.
    if (!opening || !openingPundit || !due) return;
    if (sameOpening && opening.data.coverageDate !== due && !search.drop) {
      void queryClient.invalidateQueries({
        queryKey: ["today", "latest", openingPundit],
        exact: true,
      });
    }
    setOpening(null);
  }, [opening, openingPundit, due, sameOpening, search.drop, queryClient]);

  const today = useQuery<PublicToday>({
    queryKey: ["today", search.drop ?? "latest", openingPundit],
    queryFn: () => fetchToday(openingPundit!, search.drop),
    initialData: sameOpening ? initial.data : undefined,
    initialDataUpdatedAt: initial?.at,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    // Only a visible tab without a current match needs another look.
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!due || !data || search.drop || useFixture || query.state.status === "error")
        return false;
      const newest = data.matches[0]?.coverageDate;
      return !newest || newest < due ? 5 * 60_000 : false;
    },
    refetchOnReconnect: true,
    networkMode: "always",
    enabled: !useFixture && openingPundit !== null,
  });

  const data = useFixture
    ? todayFixture(preferred, search.drop)
    : (today.data ?? (!openingPundit ? initial?.data : undefined));
  // A different preference may need a fresh Today query. Preserve the
  // last confirmed match list if it fails while this show is still here.
  const show = useMemo(() => view ?? (data ? showFrom(data) : null), [view, data]);
  const visibleId = show?.variant.id;
  const persistPreference = preference.choose;

  /** Load the requested show before committing to it: the show on screen
   *  stays playable until the new one's audio is ready, and play or pause
   *  carries over. The same transaction serves a pundit switch and a match
   *  step, so what is on screen is always what the player holds. */
  const open = useCallback(
    async (dropId: string, pundit: PersonalityId, remember: boolean) => {
      if (switching.current) return;
      const controller = new AbortController();
      switching.current = controller;
      setPending({ dropId, pundit });
      setFailed(null);
      setSwitchError(null);
      try {
        const response = useFixture
          ? fixtureVariant(dropId, pundit)
          : await queryClient.fetchQuery({
              queryKey: ["show", dropId, pundit],
              queryFn: () => fetchShow(dropId, pundit),
              staleTime: 60_000,
              networkMode: "always",
              retry: false,
            });
        if (controller.signal.aborted) return;
        const found = response ? showFrom(response) : null;
        if (!found || found.variant.drop_id !== dropId || found.variant.pundit_id !== pundit)
          throw new Error("That show is not available.");
        // The variant endpoint loses the fixture when its pack lookup fails;
        // the match list still knows who played.
        const next: TodayShow = found.fixture
          ? found
          : {
              ...found,
              fixture: matchesRef.current.find((match) => match.dropId === dropId)?.fixture ?? null,
            };
        // Already loaded: keep its place rather than restart it from 0:00.
        if (playerStore.get().episode?.id !== next.variant.id) {
          await playerStore.switchEpisode(editionEpisode(next, next.fixture), {
            autoplay: canPause(playerStore.get()),
            fromId: visibleId,
            signal: controller.signal,
          });
        }
        if (controller.signal.aborted) return;
        setView(next);
        if (remember) {
          setExplicitChoice(pundit);
          if (!useFixture) persistPreference(pundit);
        }
      } catch {
        if (controller.signal.aborted) return;
        setFailed({ dropId, pundit, remember });
        setSwitchError("Couldn’t switch shows.");
      } finally {
        if (switching.current === controller) {
          switching.current = null;
          setPending(null);
        }
      }
    },
    [persistPreference, queryClient, setView, useFixture, visibleId],
  );

  const recent = data?.matches ?? selection?.matches ?? [];
  // The server lists the last eight matches. A playing edition may
  // outlive that window. Keep its verified choices while it is here.
  const retained = selection?.matches.find((match) => match.dropId === view?.variant.drop_id);
  const matches =
    retained &&
    recent.length >= MATCH_LIMIT &&
    retained.coverageDate < recent[recent.length - 1].coverageDate
      ? [...recent, retained]
      : recent;
  matchesRef.current = matches;
  const latest = data?.matches[0]?.coverageDate;
  useEffect(() => {
    if (pending) return;
    // Native controls may resume the last show while Today is displaying
    // a new Settings choice. Bring back the controls for what is audible.
    const active = pinnedShow();
    if (active) {
      if (active !== selection) setSelection(active);
      return;
    }
    const player = playerStore.get();
    if (
      !selection ||
      search.drop ||
      useFixture ||
      !latest ||
      latest <= (selection.matches[0]?.coverageDate ?? selection.show.coverageDate) ||
      (status === "paused" && player.started && selection.show.variant.id === player.episode?.id)
    )
      return;
    // Only a genuinely newer match displaces this selection. An intentional
    // step into the archive must survive a background refresh of the list.
    setSelection(null);
    if (committed === selection) committed = null;
    setFailed(null);
    setSwitchError(null);
  }, [selection, pending, status, latest, search.drop, useFixture]);

  // Only when there is nothing to show. A failed background refetch keeps
  // the last good data; replacing it with this screen took away the play
  // control while the audio kept playing.
  if (!useFixture && today.isError && !today.data && !view) {
    return (
      <main className="flex min-h-0 flex-1 flex-col justify-center py-4">
        <h1 className="serif text-[clamp(38px,11vw,50px)] leading-[0.98] [text-wrap:balance]">
          We couldn’t load the show
        </h1>
        <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
          Check your connection and try again.
        </p>
        <button
          type="button"
          onClick={() => void today.refetch()}
          className="mt-5 min-h-11 self-start rounded-[3px] bg-foreground px-5 text-sm font-semibold text-[var(--ground-2)]"
        >
          Try again
        </button>
      </main>
    );
  }

  if (!data && !view) {
    return (
      <main
        className="flex min-h-0 flex-1 flex-col items-center justify-center gap-[clamp(16px,4dvh,40px)] py-4"
        aria-label="Loading today's show"
        aria-busy="true"
      >
        <div className="h-[min(47vw,26.4dvh,206px)] w-[min(47vw,26.4dvh,206px)] animate-pulse rounded-full bg-white/[0.04]" />
        <div className="grid w-full grid-cols-6 gap-[7px]">
          {PERSONALITIES.map((item) => (
            <div
              key={item.id}
              className="h-[clamp(48px,8.8dvh,68px)] animate-pulse rounded-[2px] bg-white/[0.04]"
            />
          ))}
        </div>
        <div className="h-[clamp(52px,7.6dvh,58px)] w-full animate-pulse rounded-full bg-white/[0.04]" />
      </main>
    );
  }

  const refreshFailed = !useFixture && today.isError;
  // Also protect against an older cached API response containing a fallback.
  const missingMatch = !!search.drop && !view && show?.variant.drop_id !== search.drop;

  return (
    <TodayShowPlayer
      show={missingMatch ? null : show}
      missingMatch={missingMatch}
      requested={explicitChoice ?? search.pundit}
      refreshFailed={refreshFailed}
      opening={!useFixture && !view && !openingPundit}
      matches={matches}
      due={due}
      coverageDate={data?.coverageDate ?? show!.coverageDate}
      checking={today.isFetching}
      canRefresh={!search.drop && !useFixture}
      onCheck={async () => {
        const next = await today.refetch();
        if (next.isError) return "Couldn’t refresh matches.";
        if (missingMatch && (!next.data || showFrom(next.data)?.variant.drop_id !== search.drop))
          return "This match is still unavailable.";
        return (next.data?.matches[0]?.coverageDate ?? "") > (latest ?? "")
          ? "A newer match is available."
          : "No newer show yet.";
      }}
      state={data?.state ?? "published"}
      pending={pending}
      switchError={
        switchError ??
        (refreshFailed ? "Couldn’t refresh matches." : useFixture ? null : preference.issue)
      }
      onOpen={(dropId, pundit) => void open(dropId, pundit, true)}
      onPlay={(played) => setView(played)}
      onStep={(match: PublicMatch) => {
        const pundit = editionPunditFor(match, preferred);
        if (pundit) void open(match.dropId, pundit, false);
      }}
      onRetry={() => {
        if (failed) void open(failed.dropId, failed.pundit, failed.remember);
        else if (refreshFailed) void today.refetch();
        else preference.retry();
      }}
    />
  );
}
