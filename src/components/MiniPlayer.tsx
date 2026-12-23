import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMatch } from "@tanstack/react-router";
import type { Episode } from "@/data/mockEpisodes";
import { archiveRelease, forgetArchiveRelease } from "@/lib/archive-release";
import { fetchShow, forgetWithdrawn } from "@/lib/fetch-show";
import { isPreviewAudio } from "@/lib/playback-evidence";
import { RELEASE_CHECK_MS } from "@/lib/published-show";
import type { PunditId } from "@/lib/pundit/types";
import { Pause, Play } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { canPause, playerStore, usePlayer, usePlayerControls } from "../lib/player-store";
import { watchProgress } from "../lib/resume";
import { HapticButton } from "./HapticButton";
import { ExpandedPlayer } from "./ExpandedPlayer";
import { PunditCover } from "./PunditCover";

/** Today owns its own refresh. The mini player also needs confirmation
 * when a listener returns to another tab after a match has been held. */
function MiniReleaseCheck({
  id,
  drop,
  pundit,
  onWithdrawn,
}: {
  id: string;
  drop: string;
  pundit: PunditId;
  onWithdrawn: () => void;
}) {
  const client = useQueryClient();
  const check = useQuery({
    queryKey: ["show", drop, pundit],
    queryFn: ({ signal }) => fetchShow(drop, pundit, signal),
    staleTime: RELEASE_CHECK_MS,
    refetchInterval: RELEASE_CHECK_MS,
    retry: false,
  });
  const withdrawn = check.isFetchedAfterMount && check.isSuccess && check.data === null;
  useEffect(() => {
    if (!withdrawn || !playerStore.withdrawDaily(id)) return;
    forgetWithdrawn(client, drop, pundit);
    onWithdrawn();
  }, [withdrawn, client, id, drop, pundit, onWithdrawn]);
  return null;
}

function ArchiveReleaseCheck({
  episode,
  onWithdrawn,
}: {
  episode: Episode;
  onWithdrawn: () => void;
}) {
  const client = useQueryClient();
  const direct = useMatch({
    from: "/episode/$id",
    shouldThrow: false,
    // A failed loader shows the error boundary instead of EpisodePage.
    // Only a mounted recap with data can take over the release checks.
    select: (match) => match.status === "success" && match.loaderData?.id === episode.id,
  });
  const check = useQuery({
    ...archiveRelease(episode.id),
    // The direct recap already checks this same query once a minute.
    refetchInterval: direct ? false : RELEASE_CHECK_MS,
  });
  const withdrawn = check.isSuccess && check.data?.audioUrl !== episode.audioUrl;
  useEffect(() => {
    if (!withdrawn || !playerStore.withdrawArchive(episode)) return;
    forgetArchiveRelease(client, episode.id);
    // The direct page has its own explanation and focus target if the
    // whole recap disappears. Announce an audio-only change here.
    if (!direct || check.data !== null) onWithdrawn();
  }, [check.data, client, direct, episode, onWithdrawn, withdrawn]);
  return null;
}

function MiniProgress() {
  const { progress } = usePlayer();
  return (
    <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/5">
      <div
        className="h-full bg-[var(--lime)] origin-left transition-transform duration-200 motion-reduce:transition-none"
        style={{ transform: `scaleX(${progress})` }}
      />
    </div>
  );
}

/**
 * The show you started, carried onto Teams and Settings. A row of the
 * one-screen frame above the tab bar, not a card floating over content.
 *
 * A pending play stays cancellable off Today. A silent preload stays hidden.
 * Loading an edition (a pundit switch preloads its audio) used to be enough,
 * so Teams showed "AI Pundit show · Now playing" over a show nobody had
 * pressed play on, and named no match. Its cover is the one the AI Pundit
 * printed for this match on Today.
 */
export function MiniPlayer({ onToday = false }: { onToday?: boolean }) {
  const { episode, isPlaying, status, started, pausedUntil } = usePlayerControls();
  useEffect(() => watchProgress(playerStore.expirePaused, pausedUntil), [pausedUntil]);
  useLayoutEffect(() => {
    if (!onToday && episode && !started && status === "paused")
      playerStore.discardUnplayedDaily(episode);
  }, [onToday, episode, started, status]);
  const [expanded, setExpanded] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const [withdrawal, setWithdrawal] = useState<{ focus: boolean; archive: boolean } | null>(null);
  const visible =
    episode != null &&
    (!onToday || episode.format !== "daily") &&
    (started || status === "loading" || status === "error");
  useLayoutEffect(() => {
    // The mini player shortens the scrolling area after Play. Keep the
    // keyboard control and its focus ring above the new lower edge.
    if (!visible) return;
    const screen = document.getElementById("screen");
    const active = screen?.querySelector(":focus-visible");
    if (!screen || !active) return;
    const below = active.getBoundingClientRect().bottom + 6 - screen.getBoundingClientRect().bottom;
    if (below > 0) screen.scrollTop += Math.ceil(below);
  }, [visible]);
  useEffect(() => {
    if (!visible) setExpanded(false);
  }, [visible]);
  useEffect(() => {
    if (visible || (onToday && !withdrawal?.archive)) setWithdrawal(null);
    else if (withdrawal?.focus && document.activeElement === document.body)
      dismiss.current?.focus({ preventScroll: true });
  }, [visible, onToday, withdrawal]);

  if (!visible && withdrawal && (!onToday || withdrawal.archive))
    return (
      <div className="relative z-[1] mx-auto mb-1 flex w-[calc(100%-32px)] max-w-[416px] shrink-0 items-center justify-between gap-3 border-t border-[var(--pitch-line)] text-sm">
        <p id="unavailable-show" role="status">
          {withdrawal.archive
            ? "That recording is no longer available."
            : "That show is no longer available."}
        </p>
        <button
          ref={dismiss}
          type="button"
          aria-describedby="unavailable-show"
          className="tap min-h-11 shrink-0 px-1 font-semibold text-foreground underline underline-offset-4"
          onClick={() => {
            setWithdrawal(null);
            document.getElementById("screen")?.focus({ preventScroll: true });
          }}
        >
          Dismiss
        </button>
      </div>
    );
  if (!episode || !visible) return null;

  const daily = episode.format === "daily";
  function onWithdrawn() {
    // When the focused transport disappears, leave the keyboard at the
    // explanation. A listener editing Settings keeps that focus.
    const inside = expanded || row.current?.contains(document.activeElement);
    setWithdrawal({ focus: !!inside, archive: !daily });
  }
  const headline = daily
    ? (episode.matchLabel ?? episode.title)
    : (episode.matchLabel ??
      `${episode.homeTeam} ${episode.homeScore}-${episode.awayScore} ${episode.awayTeam}`);
  const byline = daily ? episode.punditName : episode.competition;
  const state = isPlaying
    ? "PLAYING"
    : status === "loading"
      ? "LOADING"
      : status === "ended"
        ? "REPLAY"
        : status === "error"
          ? "RETRY"
          : "PAUSED";

  return (
    <Dialog.Root open={expanded} onOpenChange={setExpanded}>
      {daily && episode.coverSeed && episode.punditId && !isPreviewAudio(episode.audioUrl) && (
        <MiniReleaseCheck
          key={episode.id}
          id={episode.id}
          drop={episode.coverSeed}
          pundit={episode.punditId}
          onWithdrawn={onWithdrawn}
        />
      )}
      {episode.format === "match" && !isPreviewAudio(episode.audioUrl) && (
        <ArchiveReleaseCheck key={episode.id} episode={episode} onWithdrawn={onWithdrawn} />
      )}
      <div
        ref={row}
        className="relative z-[1] mx-auto mb-[clamp(8px,1.4dvh,12px)] mt-1 w-[calc(100%-32px)] max-w-[416px] shrink-0 [@media(max-height:440px)]:mt-0 [@media(max-height:440px)]:mb-1"
      >
        <div className="relative flex items-center gap-3 overflow-hidden rounded-[3px] bg-card p-[7px] [@media(max-height:440px)]:py-[3px] shadow-[inset_0_0_0_1px_rgba(241,233,218,0.06)]">
          <MiniProgress />
          <Dialog.Trigger
            type="button"
            className="tap flex min-h-11 min-w-0 flex-1 items-center gap-3 text-left"
            aria-label={`Open player for ${headline}${byline ? `, ${byline}` : ""}`}
          >
            {episode.punditId && episode.coverSeed && (
              <span className="relative h-[clamp(44px,6.3dvh,48px)] w-11 shrink-0 rounded-[2px]">
                <PunditCover
                  punditId={episode.punditId}
                  seed={episode.coverSeed}
                  fixture={
                    episode.homeTeam && episode.scoreKnown !== false
                      ? {
                          homeTeam: episode.homeTeam,
                          awayTeam: episode.awayTeam,
                          homeScore: episode.homeScore,
                          awayScore: episode.awayScore,
                        }
                      : null
                  }
                />
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-[11.5px] font-semibold tracking-[0.06em] text-[#b3a690]">
                {state}
                {byline ? ` · ${byline.toUpperCase()}` : ""}
              </span>
              <span className="serif mt-px block truncate text-[18px] leading-[1.1]">
                {headline}
              </span>
            </span>
          </Dialog.Trigger>
          <HapticButton
            onClick={(e) => {
              e.stopPropagation();
              playerStore.toggle();
            }}
            aria-label={
              canPause({ status })
                ? "Pause"
                : status === "error"
                  ? "Retry"
                  : status === "ended"
                    ? "Replay"
                    : "Play"
            }
            className="transport-button grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--lime)] text-[var(--primary-foreground)]"
          >
            {canPause({ status }) ? (
              <Pause className="h-4 w-4" fill="currentColor" strokeWidth={0} />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px]" fill="currentColor" strokeWidth={0} />
            )}
          </HapticButton>
        </div>
      </div>

      <ExpandedPlayer />
    </Dialog.Root>
  );
}
