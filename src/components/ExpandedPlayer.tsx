import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, RotateCcw, RotateCw } from "lucide-react";
import { useMemo, useState } from "react";
import type { Episode } from "@/data/mockEpisodes";
import { coverageDateShortLabel } from "@/lib/london-date";
import { canPause, playerStore, usePlayer } from "../lib/player-store";
import { HapticButton } from "./HapticButton";
import { MatchSplit } from "./MatchSplit";
import { PauseGlyph, PlayGlyph } from "./TransportGlyphs";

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
        className="player-sheet fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-background px-[18px] text-foreground"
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
              className="grid h-11 w-11 place-items-center border border-[var(--pitch-line)]"
              aria-label="Close"
            >
              <ChevronDown className="h-6 w-6" />
            </HapticButton>
          </Dialog.Close>
          <div role="status" className="text-[16px] font-medium">
            {isPlaying
              ? "Now playing"
              : status === "loading"
                ? "Loading"
                : status === "ended"
                  ? "Finished"
                  : status === "error"
                    ? "Retry"
                    : bookmark
                      ? "Resume"
                      : status === "idle"
                        ? "Ready"
                        : "Paused"}
          </div>
          <div className="h-11 w-11" />
        </div>

        <div className="player-fixture mb-3 mt-[clamp(8px,calc(11dvh-62px),32px)] shrink-0">
          <div className="text-[15px] text-ink-2">
            {episode.competition}
            {episode.coverageDate && (
              <>
                ,{" "}
                <time dateTime={episode.coverageDate}>
                  {coverageDateShortLabel(episode.coverageDate)} {episode.coverageDate.slice(0, 4)}
                </time>
              </>
            )}
          </div>
          {/* The match first, the same as Today: a short band of the split
              board. An AI Pundit edition used to show only "{pundit} edition"
              and a model-written headline. */}
          {(episode.format !== "daily" || episode.matchLabel) && (
            <>
              <p className="sr-only">
                {episode.scoreKnown !== false && episode.homeScore != null
                  ? `${episode.homeTeam} ${episode.homeScore}, ${episode.awayTeam} ${episode.awayScore}`
                  : `${episode.homeTeam} against ${episode.awayTeam}`}
              </p>
              <MatchSplit
                fixture={{
                  homeTeam: episode.homeTeam,
                  awayTeam: episode.awayTeam,
                  homeScore: episode.scoreKnown === false ? null : episode.homeScore,
                  awayScore: episode.scoreKnown === false ? null : episode.awayScore,
                }}
                seed={episode.coverSeed ?? episode.id}
                crests={false}
                className="player-band -mx-[18px] mt-[clamp(8px,2dvh,16px)] h-[clamp(112px,26dvh,240px)] [@media(max-height:600px)]:h-[clamp(108px,21dvh,120px)]"
              />
            </>
          )}
          {episode.format === "daily" ? (
            <div className="serif mt-[clamp(10px,2.6dvh,24px)] text-[clamp(28px,5.4dvh,46px)]">
              {episode.punditName}
            </div>
          ) : (
            <>
              <div className="serif mt-6 line-clamp-2 text-[28px]">{episode.title}</div>
              <p className="mt-3 line-clamp-3 text-[15px] leading-relaxed text-ink-2">
                {episode.hook}
              </p>
            </>
          )}
        </div>

        <div className="player-controls mt-auto min-w-0 shrink-0">
          <div className="relative focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-foreground">
            <div aria-hidden className="relative h-[clamp(44px,calc(18dvh-72px),80px)]">
              {ticks.map((second) => (
                <div
                  key={second}
                  className={
                    "absolute bottom-0 w-0.5 " + (second < elapsed ? "bg-ink" : "bg-[var(--track)]")
                  }
                  style={{
                    height: second % 15 === 0 ? "68%" : second % 5 === 0 ? "46%" : "30%",
                    left: `${(second / episode.durationSec) * 100}%`,
                  }}
                />
              ))}
              <span
                className="absolute inset-y-0 w-1 -translate-x-1/2 bg-ink"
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
          <div className="mt-3 flex justify-between text-[15px]">
            <span>{fmt(elapsed)}</span>
            <span>−{fmt(Math.max(0, episode.durationSec - elapsed))}</span>
          </div>

          <div className="mt-[clamp(8px,calc(10dvh-52px),32px)] flex items-center justify-center gap-[clamp(16px,8vw,40px)]">
            <HapticButton
              hapticPattern="swipe"
              disabled={status === "error"}
              onClick={() => skip(-15)}
              className="grid h-12 w-12 place-items-center"
              aria-label="Back 15 seconds"
            >
              <RotateCcw
                aria-hidden
                className="col-start-1 row-start-1 h-11 w-11"
                strokeWidth={1.2}
              />
              <span aria-hidden className="col-start-1 row-start-1 pt-px text-[14px] font-semibold">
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
              className="transport-button grid h-[clamp(60px,12dvh,80px)] w-[clamp(60px,12dvh,80px)] place-items-center bg-primary text-primary-foreground"
            >
              {canPause({ status }) ? (
                <PauseGlyph className="size-[41%]" />
              ) : (
                <PlayGlyph className="size-[41%]" />
              )}
            </HapticButton>
            <HapticButton
              hapticPattern="swipe"
              disabled={status === "error"}
              onClick={() => skip(15)}
              className="grid h-12 w-12 place-items-center"
              aria-label="Forward 15 seconds"
            >
              <RotateCw
                aria-hidden
                className="col-start-1 row-start-1 h-11 w-11"
                strokeWidth={1.2}
              />
              <span aria-hidden className="col-start-1 row-start-1 pt-px text-[14px] font-semibold">
                15
              </span>
            </HapticButton>
          </div>

          <div
            role="group"
            aria-label="Playback speed"
            className="mt-[clamp(8px,3dvh,20px)] flex flex-wrap items-center justify-center gap-[clamp(2px,1vw,8px)] [@media(max-width:767px)_and_(max-height:480px)]:gap-1"
          >
            {[0.75, 1, 1.25, 1.5, 2].map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setRate(rate)}
                aria-pressed={playbackRate === rate}
                className={
                  "speed-choice min-h-11 min-w-[52px] border-2 px-2 text-[15px] [@media(max-width:767px)_and_(max-height:480px)]:px-0.5 " +
                  (playbackRate === rate
                    ? "border-foreground font-semibold"
                    : "border-[var(--pitch-line)] text-ink-2")
                }
              >
                {rate}x
              </button>
            ))}
          </div>

          {status === "error" && error && (
            <p role="alert" className="mt-4 text-center text-[15px] text-[color:#ff8a8a]">
              {error}
            </p>
          )}
        </div>
        <div className="player-credit mt-[clamp(8px,calc(9dvh-50px),32px)] text-balance text-center text-[14px] text-ink-2">
          <span className="inline-block">
            {episode.format === "daily"
              ? "AI Pundits write from checked match data."
              : "Archive recording."}
          </span>{" "}
          <span className="inline-block">Synthetic voice. No broadcast audio.</span>
        </div>
      </div>
    </>
  );
}
