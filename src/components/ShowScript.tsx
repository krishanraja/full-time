import * as Dialog from "@radix-ui/react-dialog";
import { Pause, Play, X } from "lucide-react";
import { memo, useRef } from "react";
import type { Episode } from "@/data/mockEpisodes";
import { coverageDateShortLabel } from "@/lib/london-date";
import { HapticButton } from "./HapticButton";

// Only the released reading script belongs here. Raw transcription and
// delivery instructions can contain pronunciation errors or stage directions.
const Text = memo(function Text({ script }: { script: string }) {
  return script ? (
    <article className="space-y-4 text-base leading-relaxed">
      {script.split(/\n\s*\n/).map((paragraph, index) => (
        <p key={index} className="whitespace-pre-line [overflow-wrap:anywhere]">
          {paragraph}
        </p>
      ))}
    </article>
  ) : (
    <p className="text-base leading-relaxed">The written version of this show is unavailable.</p>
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
  const Icon = action === "Pause" ? Pause : Play;
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Trigger
        disabled={disabled}
        className="tap col-start-1 row-start-1 inline-flex min-h-11 min-w-11 items-center justify-self-start rounded-sm text-[13px] font-semibold text-ink-2 hover:text-foreground disabled:opacity-50"
      >
        {script ? "Read show" : "About this show"}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/80" />
        <Dialog.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            reading.current?.focus({ preventScroll: true });
          }}
          className="player-sheet fixed inset-x-0 bottom-0 z-50 mx-auto flex max-h-[91dvh] w-full max-w-[560px] flex-col rounded-t-[10px] border border-[var(--pitch-line)] bg-card px-4 pb-[max(20px,env(safe-area-inset-bottom))]"
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-[var(--pitch-line)] py-3">
            <Dialog.Title className="serif mr-auto text-[24px] font-normal leading-tight">
              {script ? "Show script" : "About this show"}
            </Dialog.Title>
            <HapticButton
              type="button"
              onClick={onToggle}
              className="inline-flex min-h-11 shrink-0 items-center gap-2 text-[14px] font-semibold"
            >
              <Icon className="size-4 text-[var(--lime)]" fill="currentColor" aria-hidden />
              {action}
            </HapticButton>
            <Dialog.Close
              type="button"
              aria-label="Close"
              className="grid size-11 shrink-0 place-items-center rounded-full border border-[var(--pitch-line)]"
            >
              <X className="size-4" aria-hidden />
            </Dialog.Close>
          </header>
          {error && (
            <p role="alert" className="mt-2 text-sm text-[#ff8877]">
              {error}
            </p>
          )}
          <div
            ref={reading}
            tabIndex={0}
            role="region"
            aria-label="Written show"
            className="mt-3 min-h-0 overflow-y-auto overscroll-contain px-1 pb-3 [overflow-wrap:anywhere]"
          >
            <Dialog.Description className="text-[14px] leading-relaxed text-ink-2">
              {episode.punditName}
              {date && (
                <>
                  {" "}
                  ·{" "}
                  <time dateTime={date}>
                    {coverageDateShortLabel(date)} {date.slice(0, 4)}
                  </time>
                </>
              )}
            </Dialog.Description>
            {episode.matchLabel && (
              <h3 className="serif mt-2 text-[28px] font-normal leading-tight">
                {episode.matchLabel}
              </h3>
            )}
            <p className="my-4 text-[14px] leading-relaxed text-ink-2">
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
