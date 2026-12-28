import { Link } from "@tanstack/react-router";
import { CompletionToast } from "./CompletionToast";
import { Wordmark } from "./Wordmark";

/**
 * Persistent app shell header, the first row of the one-screen frame.
 * - Brand mark (public app icon, served from /icon-192.png so it works on any host) + wordmark top-left.
 * - Honors the top safe-area inset.
 * - Full width with the page's gutter, 58px high on a phone and 76px from
 *   768px. Today sets the match date into the middle of this row from its
 *   own tree (`.today-date` in styles.css), so the row itself lets pointer
 *   events through and only its links take them.
 *
 * It used to carry a hard-coded "Pre-launch" status chip that read no flag
 * and stayed on screen for weeks after the founder launch override on
 * 2026-09-04. It said something false and cost a row of attention, so it
 * went rather than being corrected to "Beta".
 */
export function AppHeader() {
  return (
    <header
      className="pointer-events-none relative z-30 shrink-0"
      style={{ paddingTop: "env(safe-area-inset-top)" }}
    >
      <div className="flex h-[var(--header-h)] w-full items-center justify-between px-[var(--gutter)]">
        <Link
          to="/"
          aria-label="Full Time home"
          className="tap pointer-events-auto inline-flex min-h-11 shrink-0 items-center gap-[7px] md:gap-2.5"
        >
          <img
            src="/icon-192.png"
            width={192}
            height={192}
            alt=""
            aria-hidden
            className="h-7 w-7 forced-colors:hidden md:h-9 md:w-9"
            draggable={false}
          />
          <Wordmark className="h-[18px] w-auto forced-colors:hidden md:h-[25px]" />
          <span className="hidden font-bold forced-colors:inline">Full Time</span>
        </Link>
        <CompletionToast />
        <nav
          aria-label="Primary"
          className="pointer-events-auto hidden items-center gap-4 md:flex xl:gap-7 [@media(min-width:500px)_and_(max-height:440px)]:flex [@media(min-width:500px)_and_(max-height:440px)]:gap-4"
        >
          {[
            ["/", "Today"],
            ["/youre-on", "You’re on"],
            ["/following", "Teams"],
            ["/settings", "Settings"],
          ].map(([to, label]) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: to === "/" }}
              className="group inline-flex min-h-11 items-center whitespace-nowrap text-[17px] font-semibold xl:text-[20px] [@media(max-height:480px)]:text-[16px]"
            >
              {/* Every link is underlined; the page you are on has the heavier rule. */}
              <span className="underline decoration-2 underline-offset-[0.3em] group-aria-[current=page]:decoration-4">
                {label}
              </span>
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
