import { CrestDisc } from "./CrestDisc";
import { HapticButton } from "./HapticButton";
import { cn } from "../lib/utils";

/**
 * One club on Teams: its crest ringed in its colour, its name, and whether
 * you follow it. A followed club becomes a cream card with a tick, and keeps
 * its name (it used to swap to "Following", which hid which clubs you had
 * picked). The state is also carried by `aria-pressed`.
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
      aria-label={label}
      className={cn(
        "team-choice relative flex h-full min-h-11 w-full flex-col items-center justify-center gap-[clamp(3px,calc(2.2dvh-9px),8px)] px-0 pb-1 pt-1 text-center [@media(max-height:440px)]:py-0.5 disabled:opacity-60 aria-busy:opacity-65",
        on && "rounded-[2px] bg-[#efe6d6]",
      )}
    >
      {on && (
        <span
          className="absolute right-1.5 top-1.5 [@media(max-height:440px)]:hidden grid h-3.5 w-3.5 place-items-center rounded-full bg-[#16110d]"
          aria-hidden
        >
          <svg viewBox="0 0 14 14" className="h-3.5 w-3.5">
            <path
              d="M4 7.2l2 2 4-4.4"
              fill="none"
              stroke="#F1E9DA"
              strokeWidth="1.6"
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
        plain={on}
        className="[@media(max-height:440px)]:hidden h-[clamp(28px,5.1dvh,40px)] w-[clamp(28px,5.1dvh,40px)] [--ring-gap:1.5px] shadow-[0_1px_2px_rgba(0,0,0,0.22)]"
      />
      <span
        className={cn(
          "w-full text-balance [@media(max-width:382px)]:min-h-[2.28em] text-[clamp(11.5px,3.2vw,13.5px)] leading-[1.14] [overflow-wrap:anywhere] [@media(max-height:440px)]:text-[12px]",
          label.length >= 11 &&
            !label.includes(" ") &&
            "[@media(max-width:355px)]:tracking-[-0.035em]",
          on ? "font-semibold text-[#1c1611]" : "font-medium text-ink-2",
        )}
      >
        {label}
      </span>
    </HapticButton>
  );
}
