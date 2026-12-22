import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { TodayShowPlayer } from "@/components/TodayShowPlayer";
import { PERSONALITIES, type PersonalityId } from "@/components/PersonalitySelector";
import { useAuth } from "@/hooks/use-auth";
import { useCoverageDay } from "@/hooks/use-coverage-day";
import { usePunditPreference } from "@/hooks/use-pundit-preference";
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
 *  the player still holds that exact show. */
let committed: TodayShow | null = null;

function pinnedShow(): TodayShow | null {
  return committed && playerStore.get().episode?.id === committed.variant.id ? committed : null;
}

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>): HomeSearch => ({
    pundit: validPundit(search.pundit),
    drop:
      typeof search.drop === "string" && /^[0-9a-f-]{36}$/i.test(search.drop)
        ? search.drop
        : undefined,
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
  const preference = usePunditPreference(auth);
  const [explicitChoice, setExplicitChoice] = useState<PersonalityId>();
  const preferred = explicitChoice ?? search.pundit ?? preference.choice;
  // What is on screen once the listener has moved: another pundit or another
  // match. Null means "whatever the Today response opened on".
  const [view, setViewState] = useState<TodayShow | null>(pinnedShow);
  const setView = useCallback((show: TodayShow) => {
    committed = show;
    setViewState(show);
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
  // The latest match list, read inside open() without re-creating it.
  const matchesRef = useRef<PublicMatch[]>([]);

  // Keyed on the pundit the page opened with, not on later switches: a switch
  // is a transaction below, and refetching Today under it would yank the
  // listener back to wherever the server opens.
  const [openingPundit, setOpeningPundit] = useState<PersonalityId | null>(search.pundit ?? null);
  useEffect(() => {
    if (preference.ready && openingPundit === null) setOpeningPundit(preferred);
  }, [openingPundit, preference.ready, preferred]);

  const today = useQuery<PublicToday>({
    queryKey: ["today", search.drop ?? "latest", openingPundit],
    queryFn: () => fetchToday(openingPundit!, search.drop),
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    networkMode: "always",
    enabled: !useFixture && openingPundit !== null,
  });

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
    [persistPreference, queryClient, setView, useFixture],
  );

  const data = useFixture ? todayFixture(preferred, search.drop) : today.data;
  matchesRef.current = data?.matches ?? [];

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

  const show = view ?? (data ? showFrom(data) : null);
  const matches = data?.matches ?? [];
  const refreshFailed = !useFixture && today.isError;

  return (
    <TodayShowPlayer
      show={show}
      matches={matches}
      due={due}
      coverageDate={data?.coverageDate ?? show!.coverageDate}
      checking={today.isFetching}
      onCheck={() => void today.refetch()}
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
