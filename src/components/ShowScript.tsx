import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { memo, useRef } from "react";
import type { Episode } from "@/data/mockEpisodes";
import { coverageDateShortLabel } from "@/lib/london-date";
import { HapticButton } from "./HapticButton";
import { MatchLine } from "./MatchLine";
import { PauseGlyph, PlayGlyph } from "./TransportGlyphs";

// Only the released reading script belongs here. Raw transcription and
// delivery instructions can contain pronunciation errors or stage directions.
const Text = memo(function Text({ script }: { script: string }) {
  return script ? (
    <article className="space-y-4 text-[17px] leading-[1.5]">
      {script.split(/\n\s*\n/).map((paragraph, index) => (
        <p key={index} className="whitespace-pre-line [overflow-wrap:anywhere]">
          {paragraph}
        </p>
      ))}
    </article>
  ) : (
    <p className="text-[17px] leading-[1.5]">The written version of this show is unavailable.</p>
  );
});

export function ShowScript({
  episode,
  open,
  onOpenChange,
  disabled,
  action,
  onToggle,
  error,
}: {
  episode: Episode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  action: "Pause" | "Retry" | "Replay" | "Resume" | "Play";
  onToggle: () => void;
  error?: string | null;
}) {
  const script = episode.script ?? "";
  const reading = useRef<HTMLDivElement>(null);
  const date = episode.coverageDate;
  const Icon = action === "Pause" ? PauseGlyph : PlayGlyph;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger
        disabled={disabled}
        className="tap inline-flex min-h-11 min-w-11 items-center disabled:opacity-50"
      >
        {/* One word on screen, so four controls keep one line on a phone. */}
        <span className="textlink">
          {script ? "Read" : "About"}
          <span className="sr-only">{script ? " show" : " this show"}</span>
        </span>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80" />
        <Dialog.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            reading.current?.focus({ preventScroll: true });
          }}
          className="player-sheet fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[91dvh] w-full max-w-[560px] flex-col border border-[var(--pitch-line)] bg-card px-[18px] pb-[max(20px,env(safe-area-inset-bottom))]"
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-[var(--pitch-line)] py-3">
            <Dialog.Title className="serif mr-auto text-[28px]">
              {script ? "Show script" : "About this show"}
            </Dialog.Title>
            <HapticButton
              type="button"
              onClick={onToggle}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 text-[16px] font-semibold"
            >
              <Icon className="size-3.5" />
              {action}
            </HapticButton>
            <Dialog.Close
              type="button"
              aria-label="Close"
              className="grid size-11 shrink-0 place-items-center border border-[var(--pitch-line)]"
            >
              <X className="size-4" aria-hidden />
            </Dialog.Close>
          </header>
          {error && (
            <p role="alert" className="mt-2 text-[15px] text-[#ff8877]">
              {error}
            </p>
          )}
          <div
            ref={reading}
            tabIndex={0}
            role="region"
            aria-label="Written show"
            className="-mx-[18px] mt-3 min-h-0 overflow-y-auto overscroll-contain px-[18px] pb-3 focus-visible:outline-offset-[-3px] [overflow-wrap:anywhere]"
          >
            <Dialog.Description className="text-[15px] leading-relaxed text-ink-2">
              {episode.punditName}
              {date && (
                <>
                  ,{" "}
                  <time dateTime={date}>
                    {coverageDateShortLabel(date)} {date.slice(0, 4)}
                  </time>
                </>
              )}
            </Dialog.Description>
            {episode.matchLabel && (
              <h3 className="serif mt-2 text-[32px]"><MatchLine label={episode.matchLabel} /></h3>
            )}
            <p className="my-4 text-[15px] leading-relaxed text-ink-2">
              AI Pundits write from checked match data. The voice is synthetic. We use no broadcast
              audio.
            </p>
            <Text script={script} />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
