import { useEffect, useState } from "react";
import { useOnComplete } from "../lib/player-store";

export function CompletionToast() {
  const [message, setMessage] = useState<string | null>(null);
  useOnComplete((episode) => {
    const match = episode.matchLabel ?? episode.punditName ?? episode.title;
    setMessage(`Finished · ${match}`);
  });
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 3000);
    return () => window.clearTimeout(timer);
  }, [message]);
  return (
    <div role="status" aria-atomic="true" className="completion-slot min-w-0 flex-1 text-right">
      {message && (
        <span key={message} className="player-complete">
          <span className="sr-only">{message}</span>
          <span aria-hidden className="mx-3 text-[13px] font-semibold text-ink-2">
            Finished
          </span>
        </span>
      )}
    </div>
  );
}
