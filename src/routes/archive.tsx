import { createFileRoute, Link, useLocation } from "@tanstack/react-router";
import { londonDate } from "@/lib/london-date";
import { pageSeo } from "@/lib/seo";
import { readArchiveVisit, rememberArchiveVisit } from "@/lib/archive-visit";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Lock, Play, Pause, Sparkle } from "lucide-react";
import { HapticButton } from "../components/HapticButton";
import { cn } from "../lib/utils";
import { useAuth } from "../hooks/use-auth";
import { canPause, playerStore } from "../lib/player-store";
import { track } from "../lib/analytics";
import {
  getArchive,
  getArchiveOverview,
  requestEpisode,
  DAILY_GENERATION_LIMIT,
  type ArchiveData,
  type ArchiveMatch,
} from "@/lib/api/archive.functions";

export const Route = createFileRoute("/archive")({
  head: () =>
    pageSeo({
      path: "/archive",
      title: "Archive • Full Time",
      description:
        "Labelled archive and demo football audio. New narration is paused in pre-launch.",
    }),
  component: ArchivePage,
});

function dateLabel(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function ArchivePage() {
  const { user, loading: authLoading } = useAuth();
  const entry = useLocation({ select: (location) => location.state.__TSR_key });
  if (authLoading)
    return (
      <div role="status" className="pb-6 pt-4">
        <span className="sr-only">Checking your account…</span>
        <div className="h-4 w-32 animate-pulse rounded bg-white/5" />
      </div>
    );
  return user ? (
    <ArchiveSignedIn key={`${user.id}:${entry}`} account={user.id} entry={entry} />
  ) : (
    <ArchiveLocked />
  );
}

// Signed out: honest teaser, one ask. No dead end.
function ArchiveLocked() {
  const fetchOverview = useServerFn(getArchiveOverview);
  const overview = useQuery({
    queryKey: ["archive-overview"],
    queryFn: () => fetchOverview(),
    retry: false,
    networkMode: "always",
  });

  useEffect(() => {
    track("signin_gate_shown", { surface: "archive" });
  }, []);

  return (
    <div className="pb-6 pt-4">
      <div className="eyebrow">Archive</div>
      <h1 className="serif my-2 text-[36px] leading-tight">Past matches</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Browse older Premier League recaps and demo recordings. You can listen to the latest AI
        Pundit show without an account.
      </p>

      <div className="surface mt-6 rounded-[var(--radius-lg)] p-5">
        <div className="flex items-center gap-2">
          <Lock className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="text-sm font-semibold tracking-tight">Free account</span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          {overview.data
            ? `${overview.data.narrated} of the ${overview.data.finishedMatches} recent matches have audio. `
            : ""}
          Sign in free to browse the archive.
        </p>
        {overview.isError && (
          <p role="alert" className="mt-3 text-sm text-ink-2">
            Match counts are unavailable.{" "}
            <button
              className="min-h-11 underline"
              type="button"
              onClick={() => void overview.refetch()}
            >
              Try again
            </button>
          </p>
        )}
        <Link
          to="/auth"
          search={{ redirect: "/archive" }}
          className="mt-4 flex min-h-11 w-full items-center justify-center rounded-[3px] bg-foreground px-5 py-3 text-sm font-semibold text-[var(--ground-2)]"
        >
          Sign in free
        </Link>
      </div>
      <div className="mt-6 text-center">
        <Link
          to="/"
          className="inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground underline-offset-2 hover:underline"
        >
          Back to Today
        </Link>
      </div>
    </div>
  );
}

function ArchiveSignedIn({ account, entry }: { account: string; entry?: string }) {
  const queryClient = useQueryClient();
  const fetchArchive = useServerFn(getArchive);
  const generate = useServerFn(requestEpisode);
  const key = ["archive", account];
  const archive = useQuery<ArchiveData>({
    queryKey: key,
    queryFn: () => fetchArchive(),
    retry: false,
    networkMode: "always",
  });

  const [generating, setGenerating] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const matches = archive.data?.matches ?? [];
  const [visit] = useState(() => readArchiveVisit(account, entry));
  const [filter, setFilter] = useState(visit.filter);
  const returnTo = useRef(visit.episode);
  const searchBox = useRef<HTMLInputElement>(null);

  // The router can restore scroll before the signed-in list has arrived.
  // Find the actual recording, even if its position has changed since then.
  useEffect(() => {
    const id = returnTo.current;
    if (!id || !archive.isSuccess || archive.isFetching) return;
    const frame = requestAnimationFrame(() => {
      returnTo.current = undefined;
      if (document.activeElement !== document.body) return;
      const link = document.getElementById(`recap-${id}`);
      const target = link ?? searchBox.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [archive.isSuccess, archive.isFetching]);
  const search = filter.trim().toLowerCase();
  const shown = search
    ? matches.filter((item) =>
        [item.matchLabel, londonDate(new Date(item.kickoffAt)), dateLabel(item.kickoffAt)].some(
          (label) => label.toLowerCase().includes(search),
        ),
      )
    : matches;
  const remaining = archive.data?.remainingToday ?? 0;
  // The caller's own allowance, not the free constant: a Pro subscriber
  // must never be told "20 of 3 narrations left".
  const dailyLimit = archive.data?.dailyLimit ?? DAILY_GENERATION_LIMIT;
  // Whether narrating a named game is actually available, which the server
  // decides. Reading prelaunch mode here meant the button appeared the moment
  // prelaunch was turned off to publish the first show, and it spends real
  // money on the superseded episode pipeline.
  const generationEnabled = archive.data?.generationEnabled ?? false;

  const handleGenerate = async (m: ArchiveMatch) => {
    if (generating) return;
    setErr(null);
    setGenerating(m.matchId);
    try {
      const { episode, remainingToday } = await generate({ data: { matchId: m.matchId } });
      track("name_a_game", { generated: "true" });
      queryClient.setQueryData<ArchiveData>(key, (old) =>
        old
          ? {
              ...old,
              remainingToday: remainingToday ?? 0,
              generationEnabled: remainingToday !== null,
              allowanceUnavailable: remainingToday === null,
              matches: old.matches.map((x) =>
                x.matchId === m.matchId ? { ...x, episode, generatable: false } : x,
              ),
            }
          : old,
      );
      if (episode.audioUrl) playerStore.play(episode);
    } catch (e) {
      track("name_a_game", { generated: "false" });
      setErr(e instanceof Error ? e.message : "We couldn’t confirm that request.");
      // Another tab may have used the last place or requested this match.
      await archive.refetch();
    } finally {
      setGenerating(null);
    }
  };

  return (
    <div className="pb-6 pt-4">
      <div className="eyebrow">Archive</div>
      <h1 className="serif my-2 text-[36px] leading-tight">Past matches</h1>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Premier League recaps and demo recordings.{" "}
        {generationEnabled
          ? "Choose a match to hear its recap."
          : "New recordings on request are paused."}
      </p>
      {archive.data?.allowanceUnavailable && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 text-sm">
          <span>Couldn’t check your narration allowance.</span>
          <button
            type="button"
            className="min-h-11 underline underline-offset-4"
            onClick={() => void archive.refetch()}
            disabled={archive.isFetching}
          >
            {archive.isFetching ? "Checking…" : "Check again"}
          </button>
        </div>
      )}
      {generationEnabled && (
        <p className="mt-2 text-xs tabular-nums text-ink-2">
          {remaining} of {dailyLimit} narrations left today
        </p>
      )}

      {matches.length > 0 && (
        <label className="mt-5 block text-sm text-ink-2">
          Find a team or date
          <input
            type="search"
            ref={searchBox}
            value={filter}
            onChange={(event) => {
              const value = event.target.value;
              returnTo.current = undefined;
              setFilter(value);
              rememberArchiveVisit(account, entry, { filter: value });
            }}
            className="mt-2 block min-h-11 w-full rounded-sm border border-[var(--pitch-line)] bg-card px-3 text-base text-foreground"
          />
        </label>
      )}
      {err && (
        <p role="alert" className="mt-4 text-xs text-[color:#ff6b6b]">
          {err}
        </p>
      )}

      {archive.isError ? (
        <div role="alert" className="mt-6">
          <p>We couldn’t load the archive.</p>
          <button
            type="button"
            onClick={() => void archive.refetch()}
            className="mt-2 min-h-11 underline underline-offset-4"
          >
            Try again
          </button>
        </div>
      ) : archive.isLoading ? (
        <div role="status" className="mt-6 flex flex-col gap-2">
          <span className="sr-only">Loading the archive…</span>
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-[var(--radius-lg)] bg-card" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <p role="status" className="mt-10 text-sm text-muted-foreground">
          {search
            ? "No matches found. Try another team or date."
            : "No past matches available yet."}
        </p>
      ) : (
        <div className="mt-5 flex flex-col gap-1.5">
          {shown.map((m) => (
            <ArchiveRow
              key={m.matchId}
              match={m}
              generating={generating === m.matchId}
              generateDisabled={!!generating || remaining <= 0}
              generationEnabled={generationEnabled}
              onGenerate={() => handleGenerate(m)}
              onOpen={(episode) => rememberArchiveVisit(account, entry, { filter, episode })}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ArchiveRow({
  match,
  generating,
  generateDisabled,
  generationEnabled,
  onGenerate,
  onOpen,
}: {
  match: ArchiveMatch;
  generating: boolean;
  generateDisabled: boolean;
  generationEnabled: boolean;
  onGenerate: () => void;
  onOpen: (episode: string) => void;
}) {
  const ep = match.episode;
  // Only the active row needs playback state. Progress ticks must not
  // re-render the entire match archive.
  const status = useSyncExternalStore(
    playerStore.subscribe,
    () => {
      const player = playerStore.get();
      return ep && player.episode?.id === ep.id ? player.status : null;
    },
    () => null,
  );
  const active = status !== null;
  const playing = active && canPause({ status });
  const date = (
    <time dateTime={match.kickoffAt} className="block text-xs text-ink-2">
      {dateLabel(match.kickoffAt)}
    </time>
  );

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-[var(--radius-lg)] border border-transparent p-3 transition-colors",
        active ? "border-foreground/45 bg-card/80" : "hover:bg-card/40",
      )}
    >
      <div className="min-w-24 flex-1">
        {ep ? (
          <Link
            to="/episode/$id"
            params={{ id: ep.id }}
            id={`recap-${ep.id}`}
            onClick={(event) => {
              if (
                !event.defaultPrevented &&
                !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              )
                onOpen(ep.id);
            }}
            className="flex min-h-11 flex-col justify-center gap-1"
          >
            {date}
            <span className="text-sm font-semibold underline decoration-[var(--pitch-line)] underline-offset-4 [overflow-wrap:anywhere]">
              {match.matchLabel}
            </span>
          </Link>
        ) : (
          <>
            {date}
            <p className="mt-1 text-sm font-semibold [overflow-wrap:anywhere]">
              {match.matchLabel}
            </p>
          </>
        )}
        {!match.scoreKnown && <p className="mt-1 text-xs text-ink-2">Score unavailable</p>}
      </div>
      {ep?.audioUrl ? (
        <HapticButton
          onClick={() => (active ? playerStore.toggle() : playerStore.play(ep))}
          aria-label={`${playing ? "Pause" : status === "error" ? "Retry" : "Play"} ${match.matchLabel} · ${dateLabel(match.kickoffAt)}`}
          className={cn(
            "grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--pitch-line)] bg-card text-foreground",
            playing && "border-transparent bg-[var(--lime)] text-[var(--primary-foreground)]",
          )}
        >
          {playing ? (
            <Pause className="h-4 w-4" fill="currentColor" />
          ) : (
            <Play className="h-4 w-4 translate-x-[1px]" fill="currentColor" />
          )}
        </HapticButton>
      ) : match.generatable && generationEnabled ? (
        <HapticButton
          hapticPattern="success"
          onClick={onGenerate}
          disabled={generateDisabled && !generating}
          aria-label="Narrate this match"
          className={cn(
            "flex min-h-11 shrink-0 items-center gap-1.5 rounded-[3px] border border-[var(--pitch-line)] px-3 py-2 text-xs font-semibold tracking-tight hover:border-foreground/30",
            generating && "border-foreground/45",
            generateDisabled && !generating && "opacity-40",
          )}
        >
          {generating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
              <span className="text-xs">Checking facts…</span>
            </>
          ) : (
            <>
              <Sparkle className="h-3.5 w-3.5" />
              Narrate
            </>
          )}
        </HapticButton>
      ) : (
        <span className="max-w-24 shrink-0 text-right text-xs text-ink-2">
          {ep ? "Transcript only" : "No recording"}
        </span>
      )}
    </div>
  );
}
