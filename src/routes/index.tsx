import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TodayShowPlayer } from "@/components/TodayShowPlayer";
import { PERSONALITIES, type PersonalityId } from "@/components/PersonalitySelector";
import { useAuth } from "@/hooks/use-auth";
import { useCoverageDay } from "@/hooks/use-coverage-day";
import { usePunditPreference } from "@/hooks/use-pundit-preference";
import { isValidDropId, MATCH_LIMIT, RELEASE_CHECK_MS } from "@/lib/published-show";
import { validPundit } from "@/lib/pundit-preference";
import { editionPunditFor } from "@/lib/edition-pundit";
import { fetchShow, forgetWithdrawn } from "@/lib/fetch-show";
import { canPause, playerStore } from "@/lib/player-store";
import { editionEpisode, parseToday, showFrom, type TodayShow } from "@/lib/today-show-model";
import { pageSeo } from "@/lib/seo";
import { showPreview } from "@/lib/show-preview";
import { PLAYER_RELOAD } from "@/lib/player-reload";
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

/** The show the listener last committed to on Today: switched to, stepped
 *  to, or pressed play on. Module state, so it outlives the page: leaving for
 *  Teams and coming back used to reopen on the server's pick while another
 *  match kept playing, with no pause control on screen. Restored only while
 *  the player is starting or playing that exact show. Bookmarks handle
 *  paused shows without overriding a newer match or a Settings pick. */
type Selection = { show: TodayShow; matches: PublicMatch[]; checked: number };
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
  // A new match or voice in browser history starts a new visit. Keep the
  // in-page selection through ordinary refreshes of the same link.
  remountDeps: ({ loaderDeps }) => loaderDeps,
  validateSearch: (search: Record<string, unknown>): HomeSearch => ({
    pundit: validPundit(search.pundit),
    drop: isValidDropId(search.drop) ? search.drop.toLowerCase() : undefined,
    fixture: import.meta.env.DEV && search.fixture === "today" ? "today" : undefined,
  }),
  // A link to one show previews that show. Every other visit keeps the site's
  // own title, description and picture.
  head: ({ loaderData }) =>
    showPreview(loaderData) ??
    pageSeo({
      path: "/",
      title: "Full Time - Six AI Pundits, one real match",
      description:
        "Pick an AI Pundit and play a complete Premier League show built from checked match facts.",
    }),
  component: Home,
});

// A normal link still works if a script request failed before the app
// attached. The empty href reloads this path and keeps the requested match.
function OpeningHelp({ audioUrl }: { audioUrl?: string | null }) {
  return (
    <>
      <div className="opening-help mx-auto w-full max-w-md bg-card px-[18px] pt-2 text-[15px]">
        <p>Still waiting for the player?</p>
        <div className="flex flex-wrap items-center justify-between gap-x-4">
          {audioUrl && (
            <a
              href={audioUrl}
              rel="noreferrer"
              className="textlink inline-flex min-h-11 items-center"
            >
              Open audio
            </a>
          )}
          <a
            href=""
            className="textlink inline-flex min-h-11 shrink-0 items-center"
          >
            Reload page
          </a>
          <script dangerouslySetInnerHTML={{ __html: PLAYER_RELOAD }} />
        </div>
      </div>
      <noscript>
        <div role="main" className="native-hint my-4 px-[var(--gutter)]">
          <h1 className="serif text-[clamp(32px,8vw,56px)]">We couldn’t open the player</h1>
          <p className="mt-3 text-ink-2">Turn on JavaScript for the full player.</p>
          <a href="" className="textlink mt-2 inline-flex min-h-11 items-center">
            Check again
          </a>
        </div>
      </noscript>
    </>
  );
}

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
  const preference = usePunditPreference(auth, initial?.device, !useFixture);
  const [explicitChoice, setExplicitChoice] = useState<PersonalityId>();
  const preferred = explicitChoice ?? search.pundit ?? (useFixture ? "zen" : preference.choice);
  // What is on screen once the listener has moved: another pundit or another
  // match. Null means "whatever the Today response opened on".
  const [selection, setSelection] = useState(pinnedShow);
  const [carried, setCarried] = useState(() => !!pinnedShow());
  const [replacement, setReplacement] = useState<string>();
  const view = selection?.show;
  const status = useSyncExternalStore(playerStore.subscribe, playbackStatus, () => "idle");
  const matchesRef = useRef<PublicMatch[]>([]);
  const setView = useCallback((show: TodayShow, checked: number) => {
    committed = { show, matches: matchesRef.current, checked };
    setCarried(false);
    setCheckFailed(null);
    setReplacement(undefined);
    setSelection(committed);
  }, []);
  const [pending, setPending] = useState<{ dropId: string; pundit: PersonalityId } | null>(null);
  const [failed, setFailed] = useState<{
    dropId: string;
    pundit: PersonalityId;
    remember: boolean;
  } | null>(null);
  const [checkFailed, setCheckFailed] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const switching = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      switching.current?.abort();
      switching.current = null;
      // The incoming link may not have a player for the prepared take.
      const current = playerStore.get().episode;
      if (current) playerStore.discardUnplayedDaily(current);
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

  // Coming back from another tab can show a new match with a different
  // paused take still on the lock screen. Check it without selecting it.
  const last = playerStore.get().episode;
  const tracked = selection ?? (last && last.id === committed?.show.variant.id ? committed : null);
  const today = useQuery<PublicToday>({
    queryKey: ["today", search.drop ?? "latest", openingPundit],
    queryFn: () => fetchToday(openingPundit!, search.drop),
    initialData: sameOpening ? initial.data : undefined,
    // A fast server clock must not postpone the listener's first check.
    initialDataUpdatedAt: initial ? () => Math.min(initial.at, Date.now()) : undefined,
    retry: false,
    staleTime: RELEASE_CHECK_MS,
    refetchOnWindowFocus: (query) => (query.state.dataUpdatedAt > Date.now() ? "always" : true),
    // Keep checking a retained recording through pause, replay and a
    // silent switch. Before playback refresh visible copy less often.
    refetchInterval: (query) => {
      if (!due || useFixture) return false;
      if (tracked) return RELEASE_CHECK_MS;
      const data = query.state.data;
      if (!data || query.state.status === "error") return false;
      if (search.drop && !data.variant && !data.latest) return false;
      return 5 * 60_000;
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
  const incoming = useMemo(() => (data ? showFrom(data) : null), [data]);
  const show = view ?? incoming;
  // Only a currently audible or starting selection from a previous visit
  // may temporarily displace the explicit match or voice in this URL.
  const returnToLink = !!(
    carried &&
    view &&
    ((search.drop && view.variant.drop_id !== search.drop) ||
      (search.pundit &&
        view.variant.pundit_id !== search.pundit &&
        incoming?.variant.id !== view.variant.id))
  );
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
        // A deliberate switch or retry needs its own release decision. An
        // earlier confirmation (or absence) can change before the next tap.
        const response = useFixture
          ? fixtureVariant(dropId, pundit)
          : await fetchShow(dropId, pundit, controller.signal);
        if (controller.signal.aborted) return;
        if (!response) {
          if (!useFixture) {
            forgetWithdrawn(queryClient, dropId, pundit);
            const last = committed?.show.variant;
            if (last?.drop_id === dropId && last.pundit_id === pundit) {
              playerStore.withdrawDaily(last.id);
              committed = null;
            }
          }
          setFailed({ dropId, pundit, remember });
          setSwitchError("Show unavailable.");
          return;
        }
        const checked = Date.now();
        const found = showFrom(response);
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
        setView(next, checked);
        if (!useFixture) {
          queryClient.setQueryData(["show", dropId, pundit], response, { updatedAt: checked });
          // A recovered voice may have been removed by the previous 404.
          if (
            !matchesRef.current.some((row) => row.dropId === dropId && row.pundits.includes(pundit))
          )
            void queryClient.invalidateQueries({ queryKey: ["today"] });
        }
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
      if (active !== selection) {
        setCarried(true);
        setSelection(active);
      }
      return;
    }
    if (returnToLink) {
      setCarried(false);
      setSelection(null);
      setFailed(null);
      setSwitchError(null);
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
    // The mini player and the device can still replay an ended recording.
    // Keep its identity until the transport changes, so a replay restores
    // Pause, the correct match and its availability checks.
    if (committed === selection && player.episode?.id !== selection.show.variant.id)
      committed = null;
    setFailed(null);
    setSwitchError(null);
  }, [selection, pending, status, latest, search.drop, useFixture, returnToLink]);

  // Transport changes on the same take must not cancel a pending check.
  useEffect(() => {
    const checked = today.isError ? today.errorUpdatedAt : today.dataUpdatedAt;
    if (!tracked || pending || useFixture || !checked || checked === tracked.checked) return;
    // A device may set its clock back while playing. In that case a fresh
    // response can precede our previous check. Verify it again.
    const clockReset = tracked.checked > Date.now();
    if (!clockReset && checked < tracked.checked) return;
    const { id, drop_id: drop, pundit_id: pundit } = tracked.show.variant;
    const key = ["show", drop, pundit];
    const accept = (fresh: TodayShow) => {
      if (committed !== tracked || switching.current || fresh.variant.id !== id) return;
      setCheckFailed(null);
      const show = { ...fresh, fixture: fresh.fixture ?? tracked.show.fixture };
      committed = { ...tracked, show, checked };
      if (selection) setSelection(committed);
    };
    if (today.isSuccess && incoming?.variant.id === id) {
      accept(incoming);
      queryClient.removeQueries({ queryKey: key, exact: true });
      return;
    }
    // A switch and its preference refresh can finish together. A newly
    // verified take still listed on Today doesn't need another fetch.
    const listed = data?.matches.some((row) => row.dropId === drop && row.pundits.includes(pundit));
    if (today.isSuccess && listed && !clockReset && checked - tracked.checked < RELEASE_CHECK_MS)
      return;
    const controller = new AbortController();
    void fetchShow(drop, pundit, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || committed !== tracked || switching.current) return;
        if (result) {
          const fresh = showFrom(result);
          if (!fresh || fresh.variant.id !== id) throw new Error("Unexpected recording.");
          queryClient.removeQueries({ queryKey: key, exact: true });
          accept(fresh);
          return;
        }
        committed = null;
        forgetWithdrawn(queryClient, drop, pundit);
        // Keep the explanation with this exact alternative until the
        // listener makes a choice. A paused take off screen is unrelated.
        setReplacement(selection && incoming?.variant.id !== id ? incoming?.variant.id : undefined);
        setCheckFailed(null);
        playerStore.withdrawDaily(id);
        setSelection(null);
        setFailed(null);
        setSwitchError(null);
      })
      .catch(() => {
        if (!controller.signal.aborted && committed === tracked && !switching.current)
          setCheckFailed(id);
      });
    return () => controller.abort();
  }, [
    selection,
    tracked,
    pending,
    useFixture,
    today.isSuccess,
    today.isError,
    today.errorUpdatedAt,
    today.dataUpdatedAt,
    incoming,
    data,
    queryClient,
  ]);

  // Only when there is nothing to show. A failed background refetch keeps
  // the last good data; replacing it with this screen took away the play
  // control while the audio kept playing.
  if (!useFixture && today.isError && !today.data && !view) {
    return (
      <main className="today-empty">
        <div className="today-empty-band" aria-hidden />
        <h1 className="serif text-[clamp(44px,12vw,104px)] [text-wrap:balance]">
          We couldn’t load the show
        </h1>
        <p className="mt-4 text-ink-2">Check your connection and try again.</p>
        <button
          type="button"
          onClick={() => void today.refetch()}
          className="mt-5 min-h-11 self-start bg-foreground px-5 font-semibold text-[var(--ground)]"
        >
          Try again
        </button>
      </main>
    );
  }

  if (!data && !view) {
    return (
      <>
        {/* The same rows as the loaded screen, so nothing moves when the
            match arrives: the board's box, six covers and a square for play. */}
        <main className="today-screen" aria-label="Loading today's show" aria-busy="true">
          <div className="today-board">
            <div className="today-unknown">
              <div className="aspect-square h-[min(58cqw,24dvh)] animate-pulse rounded-full bg-white/[0.05]" />
            </div>
          </div>
          <div className="today-rail">
            <div className="today-covers mt-[calc(var(--rail-head)*0.95+var(--rail-head-gap))]">
              {PERSONALITIES.map((item) => (
                <div key={item.id} className="animate-pulse bg-white/[0.05]" />
              ))}
            </div>
          </div>
          <div className="today-voice" />
          <div className="today-transport">
            <div className="transport-button animate-pulse bg-white/[0.05]" />
          </div>
          <div className="today-options" />
          <div className="today-spacer" />
        </main>
        {!hydrated && <OpeningHelp />}
      </>
    );
  }

  const refreshFailed = !useFixture && today.isError;
  const unavailableCheck = !!checkFailed && visibleId === checkFailed;
  // Also protect against an older cached API response containing a fallback.
  const missingMatch = !!search.drop && !view && show?.variant.drop_id !== search.drop;

  return (
    <>
      <TodayShowPlayer
        show={missingMatch ? null : show}
        missingMatch={missingMatch}
        returnToLink={returnToLink}
        replacement={!!replacement && replacement === visibleId}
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
          (refreshFailed
            ? "Couldn’t refresh matches."
            : unavailableCheck
              ? "Couldn’t check this show."
              : useFixture
                ? null
                : preference.issue)
        }
        onOpen={(dropId, pundit) => void open(dropId, pundit, true)}
        onPlay={(played) => {
          // Play, resume and replay are not new publication decisions.
          if (committed?.show.variant.id === played.variant.id) {
            setSelection(committed);
            setCarried(false);
            setReplacement(undefined);
          } else setView(played, today.dataUpdatedAt || initial?.at || 0);
        }}
        onStep={(match: PublicMatch) => {
          const pundit = editionPunditFor(match, preferred);
          if (pundit) void open(match.dropId, pundit, false);
        }}
        onRetry={() => {
          if (failed) void open(failed.dropId, failed.pundit, failed.remember);
          else if (refreshFailed || unavailableCheck) void today.refetch();
          else preference.retry();
        }}
      />
      {!hydrated && (
        <OpeningHelp audioUrl={missingMatch || useFixture ? null : show?.variant.audio_url} />
      )}
    </>
  );
}
