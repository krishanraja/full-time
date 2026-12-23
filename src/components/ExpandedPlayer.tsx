import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, Pause, Play, RotateCcw, RotateCw } from "lucide-react";
import { useMemo, useState } from "react";
import type { Episode } from "@/data/mockEpisodes";
import { coverageDateShortLabel } from "@/lib/london-date";
import { canPause, playerStore, usePlayer } from "../lib/player-store";
import { HapticButton } from "./HapticButton";

// A time scale, with longer marks at each skip interval. We have the
// recording duration but no amplitude data for a real waveform.
function timeline(duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const step =
    [1, 3, 5, 15, 30, 60].find((unit) => duration <= unit * 60) ?? Math.ceil(duration / 60);
  return Array.from({ length: Math.ceil(duration / step) }, (_, i) => i * step);
}

function fmt(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

type Preview = { episode: Episode; resume: number; start: (at: number) => void };

// Opening from Today should neither replace a different episode nor start
// audio. Until Play, a seek here is a proposed starting position.
export function ExpandedPlayer({ preview }: { preview?: Preview } = {}) {
  return (
    <Dialog.Portal>
      <Dialog.Content
        aria-describedby={undefined}
        className="player-sheet fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-background px-4 text-foreground"
        style={{
          paddingTop: "max(env(safe-area-inset-top), 16px)",
          paddingBottom: "max(env(safe-area-inset-bottom), 24px)",
        }}
      >
        <PlayerControls preview={preview} />
      </Dialog.Content>
    </Dialog.Portal>
  );
}

// Radix mounts these controls only while the dialog is in use. Closing it
// discards any unplayed seek and restores focus to the original trigger.
function PlayerControls({ preview }: { preview?: Preview }) {
  const player = usePlayer();
  const [position, setPosition] = useState(preview?.resume ?? 0);
  const [previewRate, setPreviewRate] = useState<number>();
  const waiting = preview && preview.episode.id !== player.episode?.id ? preview : null;
  const episode = waiting?.episode ?? player.episode;
  const ticks = useMemo(() => timeline(episode?.durationSec ?? 0), [episode?.durationSec]);
  if (!episode) return null;
  const { error } = player;
  // A different match can still be playing in the mini player. Like the
  // starting position, a speed chosen here belongs to this show only.
  const playbackRate = waiting && previewRate !== undefined ? previewRate : player.playbackRate;
  const setRate = (rate: number) => {
    if (waiting && player.episode) setPreviewRate(rate);
    else playerStore.setPlaybackRate(rate);
  };
  const toggle = () => {
    if (!waiting) return playerStore.toggle();
    waiting.start(position);
    if (previewRate !== undefined) playerStore.setPlaybackRate(previewRate);
  };
  const status =
    waiting || (player.status === "paused" && !player.started) ? "idle" : player.status;
  const bookmark = waiting
    ? waiting.resume > 0 && position > 0
    : status === "idle" && player.progress > 0;
  const isPlaying = !waiting && player.isPlaying;
  const elapsed = waiting ? position : player.progress * episode.durationSec;
  const progress = episode.durationSec > 0 ? elapsed / episode.durationSec : 0;
  const end = waiting ? Math.max(0, episode.durationSec - 1) : episode.durationSec;
  const seek = (seconds: number) => {
    if (waiting) setPosition(Math.max(0, Math.min(seconds, end)));
    else playerStore.seek(seconds / episode.durationSec);
  };
  const skip = (by: number) => (waiting ? seek(position + by) : playerStore.skip(by));

  return (
    <>
      <Dialog.Title className="sr-only">
        {episode.matchLabel ?? episode.title}
        {episode.punditName && `, ${episode.punditName}`}
      </Dialog.Title>
      <div className="expanded-player mx-auto flex min-h-full w-full max-w-md flex-col">
        <div className="player-heading flex shrink-0 items-center justify-between">
          <Dialog.Close asChild>
            <HapticButton
              hapticPattern="soft"
              className="grid h-11 w-11 place-items-center rounded-full border border-[var(--pitch-line)]"
              aria-label="Close"
            >
              <ChevronDown className="h-5 w-5" />
            </HapticButton>
          </Dialog.Close>
          <div role="status" className="text-[12px] font-semibold tracking-[0.07em] text-ink-2">
            {isPlaying
              ? "NOW PLAYING"
              : status === "loading"
                ? "LOADING"
                : status === "ended"
                  ? "FINISHED"
                  : status === "error"
                    ? "RETRY"
                    : bookmark
                      ? "RESUME"
                      : status === "idle"
                        ? "READY"
                        : "PAUSED"}
          </div>
          <div className="h-11 w-11" />
        </div>

        <div className="player-fixture mb-3 mt-[clamp(8px,calc(9dvh-30px),48px)] shrink-0">
          <div className="text-[14px] font-semibold text-ink-2">
            {episode.competition}
            {episode.coverageDate && (
              <>
                {" "}
                ·{" "}
                <time dateTime={episode.coverageDate}>
                  {coverageDateShortLabel(episode.coverageDate)} {episode.coverageDate.slice(0, 4)}
                </time>
              </>
            )}
          </div>
          {/* The match first, the same as Today. An AI Pundit edition used to
            show only "{pundit} edition" and a model-written headline. */}
          {(episode.format !== "daily" || episode.matchLabel) && (
            <>
              {episode.scoreKnown !== false && (
                <div className="mt-[clamp(6px,1.5dvh,12px)] flex items-baseline gap-3">
                  <div className="serif text-[clamp(44px,9dvh,72px)] leading-none [font-variant-numeric:lining-nums]">
                    {episode.homeScore}
                    <span className="text-muted-foreground/70">·</span>
                    <span className="text-muted-foreground">{episode.awayScore}</span>
                  </div>
                </div>
              )}
              <div className="serif mt-[clamp(6px,1.5dvh,12px)] text-[clamp(18px,3.6dvh,26px)] leading-tight">
                {episode.homeTeam} <span className="text-ink-2">v</span> {episode.awayTeam}
              </div>
            </>
          )}
          {episode.format === "daily" ? (
            <div className="serif mt-[clamp(8px,2dvh,20px)] text-[clamp(17px,3.4dvh,24px)] italic text-ink-2">
              {episode.punditName}
            </div>
          ) : (
            <>
              <div className="mt-6 line-clamp-2 text-2xl font-semibold leading-tight tracking-tight">
                {episode.title}
              </div>
              <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-muted-foreground">
                {episode.hook}
              </p>
            </>
          )}
        </div>

        <div className="player-controls mt-auto min-w-0 shrink-0">
          <div className="relative rounded-sm focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-foreground">
            <div aria-hidden className="relative h-[clamp(48px,10dvh,80px)]">
              {ticks.map((second) => (
                <div
                  key={second}
                  className={
                    "absolute bottom-0 w-0.5 rounded-full " +
                    (second < elapsed ? "bg-lime" : "bg-ink-3")
                  }
                  style={{
                    height: second % 15 === 0 ? "68%" : second % 5 === 0 ? "46%" : "30%",
                    left: `${(second / episode.durationSec) * 100}%`,
                  }}
                />
              ))}
              <span
                className="absolute inset-y-0 w-1 -translate-x-1/2 rounded-full bg-ink"
                style={{ left: `${progress * 100}%` }}
              />
            </div>

            <input
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default forced-colors:opacity-100"
              aria-label="Show progress"
              type="range"
              min="0"
              max={end || 1}
              step={1}
              value={Math.round(elapsed)}
              aria-valuetext={`${fmt(elapsed)} of ${fmt(episode.durationSec)}`}
              onChange={(event) => seek(Number(event.target.value))}
              disabled={!episode.durationSec || status === "error"}
            />
          </div>
          <div className="mt-3 flex justify-between text-[12px] text-ink-2">
            <span className="tabular-nums">{fmt(elapsed)}</span>
            <span className="tabular-nums">−{fmt(Math.max(0, episode.durationSec - elapsed))}</span>
          </div>

          <div className="mt-[clamp(8px,4dvh,32px)] flex items-center justify-center gap-[clamp(16px,8vw,40px)]">
            <HapticButton
              hapticPattern="swipe"
              disabled={status === "error"}
              onClick={() => skip(-15)}
              className="grid h-12 w-12 place-items-center rounded-full border border-[var(--pitch-line)]"
              aria-label="Back 15 seconds"
            >
              <RotateCcw
                aria-hidden
                className="col-start-1 row-start-1 h-8 w-8"
                strokeWidth={1.4}
              />
              <span aria-hidden className="col-start-1 row-start-1 pt-px text-[11px] font-semibold">
                15
              </span>
            </HapticButton>
            <HapticButton
              onClick={toggle}
              aria-label={
                canPause({ status })
                  ? "Pause"
                  : status === "error"
                    ? "Retry"
                    : bookmark
                      ? "Resume"
                      : "Play"
              }
              className="transport-button grid h-[clamp(60px,12dvh,80px)] w-[clamp(60px,12dvh,80px)] place-items-center rounded-full bg-[var(--lime)] text-[var(--primary-foreground)]"
            >
              {canPause({ status }) ? (
                <Pause className="h-8 w-8" fill="currentColor" />
              ) : (
                <Play className="h-8 w-8 translate-x-[2px]" fill="currentColor" />
              )}
            </HapticButton>
            <HapticButton
              hapticPattern="swipe"
              disabled={status === "error"}
              onClick={() => skip(15)}
              className="grid h-12 w-12 place-items-center rounded-full border border-[var(--pitch-line)]"
              aria-label="Forward 15 seconds"
            >
              <RotateCw aria-hidden className="col-start-1 row-start-1 h-8 w-8" strokeWidth={1.4} />
              <span aria-hidden className="col-start-1 row-start-1 pt-px text-[11px] font-semibold">
                15
              </span>
            </HapticButton>
          </div>

          <div
            role="group"
            aria-label="Playback speed"
            className="mt-[clamp(8px,3dvh,20px)] flex flex-wrap items-center justify-center gap-[clamp(2px,1vw,8px)]"
          >
            {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setRate(rate)}
                aria-pressed={playbackRate === rate}
                className={
                  "speed-choice min-h-11 min-w-11 rounded-full border px-2.5 text-[12px] tabular-nums " +
                  (playbackRate === rate
                    ? "border-foreground text-foreground"
                    : "border-[var(--pitch-line)] text-ink-2")
                }
              >
                {rate}x
              </button>
            ))}
          </div>

          {status === "error" && error && (
            <p role="alert" className="mt-4 text-center text-xs text-[color:#ff8a8a]">
              {error}
            </p>
          )}
        </div>
        <div className="player-credit mt-[clamp(12px,3dvh,32px)] text-center text-[12px] text-ink-2">
          {episode.format === "daily"
            ? "AI Pundits write from checked match data. Synthetic voice. No broadcast audio."
            : "Archive recording. Synthetic voice. No broadcast audio."}
        </div>
      </div>
    </>
  );
}
