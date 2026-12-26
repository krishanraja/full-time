import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { applyAnalyticsAnswer } from "@/lib/analytics-switch";
import { answerConsent, watchConsent, type ConsentAnswer } from "@/lib/consent";
import { cn } from "@/lib/utils";

// Counsel has not checked this wording yet (docs/11-legal.md). Neither answer is favoured: the
// two buttons look the same, and no answer is treated as a no.
const CHOICES: { answer: ConsentAnswer; label: string }[] = [
  { answer: "no", label: "No, thanks" },
  { answer: "yes", label: "Allow" },
];

function useConsent() {
  // The server cannot know the answer, so it draws nothing until the page is live.
  const [answer, setAnswer] = useState<ConsentAnswer | null | undefined>(undefined);
  useEffect(() => watchConsent(setAnswer), []);
  return answer;
}

function Choices({
  current,
  onAnswer,
  className,
}: {
  current?: ConsentAnswer | null;
  onAnswer?: () => void;
  className?: string;
}) {
  return (
    <div className={cn("grid grid-cols-2 gap-2", className)}>
      {CHOICES.map(({ answer, label }) => (
        <button
          key={answer}
          type="button"
          aria-pressed={current === undefined ? undefined : current === answer}
          onClick={() => {
            answerConsent(answer);
            onAnswer?.();
          }}
          className="min-h-11 whitespace-nowrap border border-foreground/40 px-4 text-[15px] font-semibold text-foreground hover:border-foreground aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-[var(--ground)]"
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Asks once, at the foot of the screen. It is a row of the frame, not a layer
 *  over it, so it never covers the player: Today gives up some of the board.
 *  The words run beside the buttons where there is room. */
export function ConsentBanner() {
  const answer = useConsent();
  // Also runs for an answer given in another tab.
  useEffect(() => {
    if (answer) applyAnalyticsAnswer(answer);
  }, [answer]);
  const onPrivacy = useRouterState({
    select: (state) => state.location.pathname === "/legal/privacy",
  });
  if (answer !== null || onPrivacy) return null;
  return (
    <section
      aria-label="Analytics choice"
      className="consent-banner relative z-40 shrink-0 border-t border-[var(--pitch-line)] bg-[var(--ground)] px-[var(--gutter)] py-2.5"
    >
      <div className="consent-row">
        <p className="text-[14px] leading-snug text-ink-2">
          May we use Google Analytics and PostHog to see which shows people play and finish? They
          set cookies. Shows play the same either way. You can change your answer in{" "}
          <Link to="/legal/privacy" className="textlink">
            Privacy
          </Link>
          .
        </p>
        {/* The banner goes when it is answered. Keyboard focus moves to the
            screen it sat under, not back to the top of the document. */}
        <Choices
          onAnswer={() => document.getElementById("screen")?.focus({ preventScroll: true })}
        />
      </div>
    </section>
  );
}

/** The same choice on the Privacy page, where an answer can be changed. */
export function ConsentChoice() {
  const answer = useConsent();
  return (
    <section aria-label="Analytics choice" className="not-prose mb-5 mt-3">
      <p role="status" className="text-foreground">
        {answer === "yes"
          ? "You have allowed analytics on this device."
          : answer === "no"
            ? "You have said no to analytics on this device."
            : "You have not answered, so analytics is off on this device."}
      </p>
      <Choices current={answer ?? null} className="mt-3 max-w-md" />
    </section>
  );
}
