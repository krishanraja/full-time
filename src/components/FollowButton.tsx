import { clubGrounds } from "../lib/match-split";
import { cn, curly } from "../lib/utils";
import { CrestDisc } from "./CrestDisc";
import { HapticButton } from "./HapticButton";

/**
 * One club on Teams: its crest, its name, and whether you follow it. A
 * followed club's tile fills with that club's own ground and ink (the same
 * colour its half of the board takes on Today), with a tick in the ink; one
 * you do not follow stays on the umber ground. It keeps its name either way
 * (it used to swap to "Following", which hid which clubs you had picked).
 * The state is also carried by `aria-pressed`. The crest keeps its cream
 * plate at this small size, ringed only where the ground is umber.
 */
export function FollowButton({
  on,
  pending,
  disabled,
  onChange,
  label,
  crest,
}: {
  on: boolean;
  pending: boolean;
  disabled: boolean;
  onChange: () => void;
  label: string;
  crest?: string | null;
}) {
  const ground = clubGrounds(label)[0]!;
  return (
    <HapticButton
      hapticPattern={on ? "soft" : "double"}
      onClick={() => {
        if (!pending) onChange();
      }}
      disabled={disabled}
      aria-disabled={disabled || pending}
      aria-busy={pending}
      aria-pressed={on}
      className={cn(
        "team-choice relative flex h-full min-h-11 w-full flex-col items-center justify-center gap-[clamp(3px,calc(2.2dvh-9px),8px)] px-0 pb-1 pt-1 text-center [@media(max-height:440px)]:py-0.5 disabled:opacity-60 aria-busy:opacity-65",
      )}
      style={on ? { background: ground.bg, color: ground.ink } : undefined}
    >
      {on && (
        <span
          className="absolute right-1 top-1 [@media(max-height:440px)]:hidden"
          aria-hidden
        >
          <svg viewBox="0 0 14 14" className="h-4 w-4">
            <path
              d="M3 7.4l2.6 2.6L11 4.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      )}
      <CrestDisc
        club={label}
        crest={crest}
        ringWidth={2}
        ring={!on}
        plain
        className="[@media(max-height:440px)]:hidden h-[clamp(28px,5.1dvh,40px)] w-[clamp(28px,5.1dvh,40px)] [--ring-gap:1.5px]"
      />
      <span
        className={cn(
          "team-name w-full text-balance font-medium [@media(max-width:382px)]:min-h-[2.28em] text-[clamp(12.5px,3.35vw,14px)] leading-[1.14] [overflow-wrap:anywhere] [@media(max-height:440px)]:text-[14px]",
          label.length >= 11 &&
            !label.includes(" ") &&
            "[@media(max-width:355px)]:tracking-[-0.05em]",
          // Two words may take two lines; one long word needs the whole tile.
          label.includes(" ") && "px-[3px]",
          !on && "text-ink-2",
        )}
      >
        {curly(label)}
      </span>
    </HapticButton>
  );
}
