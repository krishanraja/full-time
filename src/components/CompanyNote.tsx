import { Link } from "@tanstack/react-router";
import { Fragment } from "react";
import { cn } from "@/lib/utils";

// Ruling (Krish, 2026-10-19): every business site names Mindmaker LLC (USA)
// and Mindmaker Ltd (UK) in a subtle footer note and in its terms and
// privacy. The exact wording is shared across the fleet, so change it here
// and on the legal pages together.
export const COMPANY_NOTE = "Full Time is a Mindmaker LLC company. Mindmaker Ltd in the UK.";

/** The company note, in the smallest text the app sets (14px): one line, or
 *  one line for each sentence where the column is narrow. */
export function CompanyNote({ className }: { className?: string }) {
  return (
    <p className={cn("text-[14px] leading-snug text-ink-2", className)}>
      {COMPANY_NOTE.split(/\s(?=Mindmaker Ltd)/).map((sentence, index) => (
        <Fragment key={sentence}>
          {index > 0 && " "}
          <span className="inline-block">{sentence}</span>
        </Fragment>
      ))}
    </p>
  );
}

/**
 * The footer for pages that are allowed to scroll (legal, archive, waitlist,
 * episode and the other legacy routes). Today, You're on, Teams and Settings are
 * one-screen tabs (Ruling, Krish, 2026-09-27: no scroll), so they get no
 * footer; Settings carries the note beside its own Privacy and Terms links.
 */
export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-[var(--pitch-line)] pb-4 pt-3 text-[14px] text-ink-2">
      <div className="flex gap-4">
        <Link to="/legal/terms" className="inline-flex min-h-11 items-center hover:text-foreground">
          Terms
        </Link>
        <Link
          to="/legal/privacy"
          className="inline-flex min-h-11 items-center hover:text-foreground"
        >
          Privacy
        </Link>
      </div>
      <CompanyNote />
    </footer>
  );
}
