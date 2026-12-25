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
    <div role="status" aria-atomic="true" className="completion-slot min-w-0 flex-1 text-right md:text-center">
      {message && (
        <span key={message} className="player-complete">
          <span className="sr-only">{message}</span>
          <span aria-hidden className="text-[16px] font-semibold md:text-[17px]">
            Finished
          </span>
        </span>
      )}
    </div>
  );
}
