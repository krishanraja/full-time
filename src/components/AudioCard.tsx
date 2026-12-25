import { useHydrated } from "@tanstack/react-router";
import { Pause, Play } from "lucide-react";
import type { Episode } from "../data/mockEpisodes";
import { canPause, playerStore, usePlayer } from "../lib/player-store";
import { cn } from "../lib/utils";
import { HapticButton } from "./HapticButton";
import { MatchSplit } from "./MatchSplit";

function fmt(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function AudioCard({
  episode,
  hero = false,
  queue,
}: {
  episode: Episode;
  hero?: boolean;
  /** The drop to play through when this card starts. Enables continuous playback. */
  queue?: Episode[];
}) {
  const { episode: current, progress, status, error } = usePlayer();
  const ready = useHydrated();
  const active = current?.id === episode.id;
  const playing = active && canPause({ status });

  return (
    // No card frame: the recap sits straight on the ground, under the split
    // board for its match. This page carries no crests, so the board has none.
    <div className="relative [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[15px] text-ink-2">
        <span>
          {episode.competition}, {episode.audioUrl ? fmt(episode.durationSec) : "Transcript"}
        </span>
        {episode.badge && <span>{episode.badge}</span>}
      </div>

      <p className="sr-only">
        {episode.scoreKnown === false
          ? `${episode.homeTeam} against ${episode.awayTeam}. Score unavailable.`
          : `${episode.homeTeam} ${episode.homeScore}, ${episode.awayTeam} ${episode.awayScore}`}
      </p>
      <MatchSplit
        fixture={{
          homeTeam: episode.homeTeam,
          awayTeam: episode.awayTeam,
          homeScore: episode.scoreKnown === false ? null : episode.homeScore,
          awayScore: episode.scoreKnown === false ? null : episode.awayScore,
        }}
        seed={episode.id}
        crests={false}
        className={cn("-mx-4 mt-3", hero ? "h-[clamp(220px,34dvh,300px)]" : "h-[180px]")}
      />
      {episode.scoreKnown === false && (
        <p className="mt-2 text-[15px] text-ink-2">Score unavailable</p>
      )}

      <h2 className={cn("serif mt-5", hero ? "text-[32px]" : "text-[24px]")}>{episode.title}</h2>
      <p className="mt-2 text-[17px] leading-[1.35] text-ink-2">{episode.hook}</p>

      {/* transport */}
      {episode.audioUrl ? (
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <HapticButton
            disabled={!ready}
            onClick={() =>
              active ? playerStore.toggle() : playerStore.play(episode, queue ?? [episode])
            }
            aria-label={playing ? "Pause" : active && status === "error" ? "Retry" : "Play"}
            className="transport-button grid h-[62px] w-[62px] shrink-0 place-items-center bg-primary text-primary-foreground disabled:opacity-60"
          >
            {playing ? (
              <Pause className="h-[44%] w-[44%]" fill="currentColor" strokeWidth={0} />
            ) : (
              <Play
                className="h-[44%] w-[44%] translate-x-[6%]"
                fill="currentColor"
                strokeWidth={0}
              />
            )}
          </HapticButton>

          <div className="min-w-28 flex-1">
            <div className="relative h-2 w-full overflow-hidden bg-[var(--track)]">
              <div
                className="h-full origin-left bg-ink motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-linear"
                style={{
                  transform: `scaleX(${active ? progress : 0})`,
                }}
              />
            </div>
            <div className="mt-2 flex flex-wrap justify-between gap-x-1 text-[15px]">
              <span>{fmt(active ? progress * episode.durationSec : 0)}</span>
              <span>AI · {fmt(episode.durationSec)}</span>
            </div>
          </div>
        </div>
      ) : (
        <p className="mt-5 text-[15px] text-ink-2">Audio unavailable. Read the transcript below.</p>
      )}
      {active && status === "error" && error && (
        <p role="alert" className="mt-3 text-[14px] leading-snug text-[color:#ff8a8a]">
          {error}
        </p>
      )}
    </div>
  );
}
