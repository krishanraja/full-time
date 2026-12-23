import * as Dialog from "@radix-ui/react-dialog";
import { Link, useHydrated } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Gauge, Pause, Play, RefreshCw, X } from "lucide-react";
import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import type {
  PublicFixture,
  PublicMatch,
  PublicProofCard,
  PublicToday,
} from "@/lib/api/editorial-public.server";
import { coverageDateLabel, coverageDateShortLabel } from "@/lib/london-date";
import type { Episode } from "@/data/mockEpisodes";
import { canPause, playerStore, usePlayer, usePlayerControls } from "@/lib/player-store";
import { isPreviewAudio } from "@/lib/playback-evidence";
import { clubDisplayName } from "@/lib/premier-league";
import { PUNDIT_HUES } from "@/lib/pundit-cover";
import type { PunditId } from "@/lib/pundit/types";
import { resumeSeconds, watchProgress } from "@/lib/resume";
import { editionEpisode, matchLabel, type TodayShow } from "@/lib/today-show-model";
import { cn } from "@/lib/utils";
import { Backdrop } from "./Backdrop";
import { CrestDisc } from "./CrestDisc";
import { ExpandedPlayer } from "./ExpandedPlayer";
import { HapticButton } from "./HapticButton";
import { MatchAtmosphere } from "./MatchAtmosphere";
import { MatchSeal } from "./MatchSeal";
import { PERSONALITIES } from "./PersonalitySelector";
import { ShowScript } from "./ShowScript";
import { PunditCover } from "./PunditCover";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "./ui/drawer";

/**
 * Today: one match, on one screen.
 *
 * Ruling (Krish, 2026-09-27): show which game it is, one select thing that
 * shows the novelty, and nothing that needs a scroll. This page used to open
 * on a model-written headline and dek with no team names or score anywhere,
 * then a list of other matches below the player, so a listener could not
 * tell which game they were hearing about.
 *
 * Top to bottom: the match (competition, date, both clubs, the score), the
 * six AI Pundits for that match as the one novel thing, the player, and a
 * quiet "Show me why" that opens the proof in a sheet. Earlier Premier League
 * matches are one tap away on either side of the date, one at a time.
 *
 * Ruling (Krish, 2026-10-02): adopt the premium design. The score sits in an
 * engraved seal woven in the two clubs' colours, the clubs' floodlight comes
 * in from each side, and each AI Pundit is a printed cover for this match.
 */

function fmt(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** Each empty state says what is true. No published show has ever existed
 *  (`prelaunch`), no match was covered on this date (`off_day`), or nothing
 *  passed its checks (`variant_unavailable`). */
function emptyStateCopy(state: PublicToday["state"]) {
  switch (state) {
    case "prelaunch":
      return {
        title: "No show available yet",
        body: "We don’t have a checked recording to play. Try again later.",
      };
    case "off_day":
      return {
        title: "No match to cover",
        body: "No Premier League match finished on this date.",
      };
    default:
      return {
        title: "No edition ready",
        body: "There’s no checked recording available for this match.",
      };
  }
}

function personality(id: PunditId) {
  return PERSONALITIES.find((item) => item.id === id)!;
}

/** The longest word in a club's name, in em of Instrument Serif. Measured
 *  at up to 0.448em a character (Bournemouth); 0.46 keeps a margin for
 *  renderers that round glyph advances. */
function longestWordEm(name: string) {
  return Math.max(...name.split(/\s+/).map((word) => word.length)) * 0.46;
}

function Side({ name, crest, lost }: { name: string; crest?: string | null; lost: boolean }) {
  const display = clubDisplayName(name);
  return (
    // A width container: a long name wraps at its spaces, and its longest
    // word sets a ceiling on the size (cqi), so "Bournemouth" on a 320px
    // phone shrinks to fit rather than pushing the seal off-centre. Both
    // sides start from the same top line, set so a crest and a one-line
    // name sit centred on the seal; a name that wraps hangs below without
    // moving its crest, so the two crests stay level.
    <div
      className="flex min-w-0 flex-col items-center gap-[var(--crest-gap)] text-center [container-type:inline-size]"
      style={{
        paddingTop:
          "max(0px, calc((var(--seal) - var(--crest) - var(--crest-gap) - var(--club) * 1.02) / 2))",
      }}
    >
      <CrestDisc
        club={name}
        crest={crest}
        ringWidth={3}
        className="h-[var(--crest)] w-[var(--crest)]"
      />
      <span
        className={cn(
          "serif max-w-full leading-[1.02] [text-shadow:0_1px_10px_rgba(12,9,7,0.7)] [text-wrap:balance]",
          lost && "text-ink-2",
        )}
        style={{
          fontSize: `min(var(--club), calc(100cqi / ${longestWordEm(display).toFixed(2)}))`,
        }}
      >
        {display}
      </span>
    </div>
  );
}

/** The scoreboard: both clubs either side of the seal that holds the score.
 *  The visible board is decorative; the h1 says the same thing in words.
 *  Memoised: Today re-renders on every playback tick and the board only
 *  changes with the match. */
const Board = memo(function Board({ fixture, seed }: { fixture: PublicFixture; seed: string }) {
  const seal = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // The plain score reserves its own space, even when zoom or a wrapped
  // error uses the room normally available to the seal. Toggling visibility
  // leaves both sizes unchanged, so measuring cannot cause a layout loop.
  useEffect(() => {
    const frame = panel.current;
    const board = frame?.firstElementChild;
    if (!frame || !board || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setCompact(
        frame.clientHeight < 102 ||
          frame.clientWidth < 266 ||
          board.clientHeight > frame.clientHeight ||
          [...board.children].some((side) => side.scrollWidth > side.clientWidth + 1),
      );
    });
    observer.observe(frame);
    observer.observe(board);
    for (const side of board.children) observer.observe(side);
    return () => observer.disconnect();
  }, [fixture.homeTeam, fixture.awayTeam]);
  const { homeScore: home, awayScore: away } = fixture;
  const known = home != null && away != null;
  return (
    <>
      <h1 id="today-match" className="sr-only">
        {known
          ? `${fixture.homeTeam} ${home}, ${fixture.awayTeam} ${away}`
          : `${fixture.homeTeam} against ${fixture.awayTeam}`}
      </h1>
      {/* The seal takes the height the board section was left (cqh), capped
          by the width, so it is as large as the screen allows and never
          pushes the player off a short one. */}
      <div
        ref={panel}
        aria-hidden
        className={cn(
          "today-graphic absolute inset-0 flex items-center [container-type:size]",
          compact && "invisible overflow-clip",
        )}
      >
        <div className="relative grid w-full grid-cols-[minmax(0,1fr)_var(--seal)_minmax(0,1fr)] items-start px-0 [--club:clamp(17px,calc(var(--seal)*0.102),21px)] [--crest-gap:clamp(7px,1.3dvh,11px)] [--crest:max(44px,calc(var(--seal)*0.3))] [--seal:min(47vw,88cqh,248px)]">
          <Side name={fixture.homeTeam} crest={fixture.homeCrest} lost={known && home! < away!} />
          <div ref={seal} className="relative">
            <MatchSeal
              seed={seed}
              homeTeam={fixture.homeTeam}
              awayTeam={fixture.awayTeam}
              homeScore={home}
              awayScore={away}
              className="w-[var(--seal)]"
            />
          </div>
          <Side name={fixture.awayTeam} crest={fixture.awayCrest} lost={known && away! < home!} />
        </div>
      </div>
      {/* Measure the lighting after React attaches the seal ref above. */}
      {!compact && (
        <MatchAtmosphere
          seed={seed}
          homeTeam={fixture.homeTeam}
          awayTeam={fixture.awayTeam}
          homeScore={home}
          awayScore={away}
          sealRef={seal}
        />
      )}
      <p
        className={cn(
          "serif flex w-full flex-wrap items-center justify-center gap-x-[0.4em] py-1 text-center text-[clamp(18px,4.4vw,26px)] leading-tight [overflow-wrap:anywhere]",
          !compact && "invisible",
        )}
        aria-hidden
      >
        <span className="min-w-0 max-w-full">{clubDisplayName(fixture.homeTeam)}</span>
        <span className="text-[1.3em] [font-variant-numeric:lining-nums]">
          {known ? `${home}–${away}` : "v"}
        </span>
        <span className="min-w-0 max-w-full">{clubDisplayName(fixture.awayTeam)}</span>
      </p>
    </>
  );
});

function ShowProgress({
  episode,
  resume,
  ready,
}: {
  episode: Episode;
  resume: number;
  ready: boolean;
}) {
  const player = usePlayer();
  const active = player.episode?.id === episode.id;
  const progress = active ? player.progress : resume ? resume / episode.durationSec : 0;
  const elapsed = progress * episode.durationSec;
  const playerState = !ready
    ? "LOADING"
    : active
      ? {
          playing: "PLAYING",
          paused: player.started ? "PAUSED" : progress > 0 ? "RESUME" : "READY",
          loading: "LOADING",
          error: "RETRY",
          ended: "REPLAY",
          idle: "READY",
        }[player.status]
      : resume > 0
        ? "RESUME"
        : "READY";
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span role="status" className="text-[12.5px] font-semibold tracking-[0.07em]">
          {playerState}
        </span>
        <span className="text-[14px] text-ink-2 [font-variant-numeric:tabular-nums]">
          <b className="font-medium text-foreground">{fmt(elapsed)}</b> / {fmt(episode.durationSec)}
        </span>
      </div>
      <input
        className="today-progress -mb-[13px] -mt-[9px] w-full"
        type="range"
        min="0"
        max={episode.durationSec || 1}
        step={1}
        value={Math.round(elapsed)}
        onChange={(event) => playerStore.seek(Number(event.target.value) / episode.durationSec)}
        aria-label="Show progress"
        aria-valuetext={`${fmt(elapsed)} of ${fmt(episode.durationSec)}`}
        style={progress ? ({ "--progress": `${progress * 100}%` } as CSSProperties) : undefined}
        disabled={!active || !episode.durationSec || player.status === "error"}
      />
    </div>
  );
}

function StepButton({
  target,
  direction,
  disabled,
  onStep,
}: {
  target: PublicMatch | undefined;
  direction: "earlier" | "later";
  disabled: boolean;
  onStep: (match: PublicMatch) => void;
}) {
  const Icon = direction === "earlier" ? ChevronLeft : ChevronRight;
  if (!target) return <span className="h-11 w-11 shrink-0" aria-hidden />;
  const label = matchLabel(target.fixture) ?? "another match";
  return (
    <HapticButton
      hapticPattern="swipe"
      data-match-step={direction}
      onClick={() => {
        if (!disabled) onStep(target);
      }}
      aria-disabled={disabled}
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-2 hover:text-foreground aria-disabled:opacity-40"
      aria-label={`${direction === "earlier" ? "Earlier" : "Later"} match: ${label}, ${coverageDateLabel(target.coverageDate)}`}
    >
      <Icon className="h-[22px] w-[22px]" strokeWidth={1.6} />
    </HapticButton>
  );
}

function ProofSheet({
  cards,
  punditName,
  open,
  setOpen,
  disabled,
  onMissingTrigger,
}: {
  onMissingTrigger: () => void;
  cards: PublicProofCard[];
  punditName: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  disabled: boolean;
}) {
  const [page, setIndex] = useState(0);
  const index = Math.min(page, cards.length - 1);
  const trigger = useRef<HTMLButtonElement>(null);
  const card = cards[index];
  const current = useRef<HTMLDivElement>(null);
  const stepping = useRef(false);
  const step = (next: number) => {
    if (next < 0 || next >= cards.length) return;
    stepping.current = true;
    setIndex(next);
  };
  useEffect(() => {
    if (!stepping.current) return;
    stepping.current = false;
    // Back and Next are disabled at the ends of the list. Move keyboard
    // focus to the new, scrollable evidence before it can fall to the body.
    current.current?.focus({ preventScroll: true });
  }, [index]);
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setIndex(0);
      }}
      shouldScaleBackground={false}
    >
      <DrawerTrigger asChild>
        <button
          ref={trigger}
          type="button"
          disabled={disabled}
          className="serif col-start-2 row-start-1 inline-flex min-h-11 items-center justify-center px-1 text-[clamp(17px,2.5dvh,19px)] italic text-ink-2 hover:text-foreground"
        >
          <span className="border-b border-[rgb(241_233_218/28%)] pb-px">Show me why</span>
        </button>
      </DrawerTrigger>
      <DrawerContent
        onCloseAutoFocus={(event) => {
          // A newly arrived edition might have no licensed proof of its own.
          if (trigger.current?.isConnected) return;
          event.preventDefault();
          onMissingTrigger();
        }}
        className="mx-auto max-h-[86dvh] max-w-[560px] [@media(max-height:420px)]:max-h-[96dvh] rounded-t-[10px] border-[var(--pitch-line)] bg-card px-4 pb-[max(20px,env(safe-area-inset-bottom))]"
      >
        <DrawerHeader className="grid shrink-0 grid-cols-[1fr_44px] items-start gap-3 px-0 pb-3 pt-4 text-left">
          <DrawerTitle className="serif text-[28px] font-normal leading-tight">
            Show me why
          </DrawerTitle>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="grid h-11 w-11 place-items-center rounded-full border border-[var(--pitch-line)]"
            aria-label="Close the proof"
          >
            <X className="h-4 w-4" />
          </button>
        </DrawerHeader>
        {/* On a short phone or at high zoom a
            long card scrolls inside it, so Back and Next stay reachable. */}
        {card && (
          <div
            key={card.id}
            ref={current}
            tabIndex={0}
            data-vaul-no-drag=""
            role="region"
            aria-label={`Evidence ${index + 1} of ${cards.length}`}
            className="min-h-0 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]"
          >
            <DrawerDescription className="mb-3 text-[13px] text-ink-2 [@media(max-height:420px)]:sr-only">
              What {punditName} said, and the match facts behind it.
            </DrawerDescription>
            <article className="rounded-[3px] border border-[var(--pitch-line)] bg-[var(--ground-2)] p-4 text-[14px] leading-[1.45]">
              <p className="text-[12px] font-semibold tracking-[0.06em] text-ink-2">THE CLAIM</p>
              <p className="serif mt-1 text-[19px] leading-snug">{card.claim}</p>
              <p className="mt-3 text-[12px] font-semibold tracking-[0.06em] text-ink-2">
                THE EVIDENCE
              </p>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {card.evidence.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {card.boundary && (
                <>
                  <p className="mt-3 text-[12px] font-semibold tracking-[0.06em] text-ink-2">
                    WHAT THIS CANNOT PROVE
                  </p>
                  <p className="mt-1 text-ink-2">{card.boundary}</p>
                </>
              )}
            </article>
          </div>
        )}
        {cards.length > 1 && (
          <div className="mt-3 flex shrink-0 items-center justify-between">
            <button
              type="button"
              onClick={() => step(index - 1)}
              disabled={index === 0}
              className="min-h-11 px-2 text-sm font-semibold disabled:opacity-30"
            >
              Back
            </button>
            <span
              role="status"
              className="text-[12px] text-ink-2 [font-variant-numeric:tabular-nums]"
            >
              {index + 1} of {cards.length}
            </span>
            <button
              type="button"
              onClick={() => step(index + 1)}
              disabled={index >= cards.length - 1}
              className="min-h-11 px-2 text-sm font-semibold text-foreground disabled:opacity-30"
            >
              Next
            </button>
          </div>
        )}
      </DrawerContent>
    </Drawer>
  );
}

/** Keep an open player honest across London midnight, including a sleeping phone.
 *  The server may be serving yesterday's cached response. Never change the
 *  listener's playing episode just because the date has rolled over. */
function MatchDate({
  date,
  competition,
  due,
}: {
  date: string;
  competition: string;
  due: string | null;
}) {
  const archive = due !== null && date < due;
  return (
    <span
      aria-live="polite"
      className="min-w-0 text-balance text-center text-[14px] leading-snug text-ink-2"
    >
      <b className="font-semibold text-foreground">
        {due === null ? "Match" : archive ? "Archive" : competition}
      </b>
      <span className="px-[0.4em]">·</span>
      <wbr />
      <time dateTime={date}>
        {coverageDateShortLabel(date)}
        {(archive || due === null) && ` ${date.slice(0, 4)}`}
      </time>
    </span>
  );
}

export function TodayShowPlayer({
  show: currentShow,
  opening = false,
  missingMatch = false,
  returnToLink = false,
  replacement = false,
  requested,
  refreshFailed = false,
  matches,
  state,
  due,
  coverageDate,
  checking,
  canRefresh,
  onCheck,
  pending,
  switchError,
  onOpen,
  onPlay,
  onStep,
  onRetry,
}: {
  show: TodayShow | null;
  opening?: boolean;
  missingMatch?: boolean;
  returnToLink?: boolean;
  replacement?: boolean;
  requested?: PunditId;
  refreshFailed?: boolean;
  matches: PublicMatch[];
  state: PublicToday["state"];
  due: string | null;
  coverageDate: string;
  checking: boolean;
  canRefresh: boolean;
  onCheck: () => Promise<string>;
  pending: { dropId: string; pundit: PunditId } | null;
  switchError: string | null;
  /** Open another pundit's show about the match on screen. */
  onOpen: (dropId: string, pundit: PunditId) => void;
  /** The listener pressed play on the show on screen: pin it there. */
  onPlay: (show: TodayShow) => void;
  /** Move to an earlier or later match. */
  onStep: (match: PublicMatch) => void;
  onRetry: () => void;
}) {
  const player = usePlayerControls();
  type Panel = "controls" | "script" | "proof";
  const [panel, setPanel] = useState<{ name: Panel; show: TodayShow } | null>(null);
  const preview =
    currentShow && panel?.show.variant.id === currentShow.variant.id ? currentShow : panel?.show;
  const proofGone = panel?.name === "proof" && !preview?.proofCards.length;
  // A newer edition can arrive while someone is reading or choosing a cue.
  // Keep that match in view unless the edition disappears or native playback
  // resumes a different daily edition. An archive episode has its own
  // visible mini player and should not block any of these controls.
  const expanded =
    !!preview &&
    !proofGone &&
    !!currentShow &&
    (preview.variant.id === currentShow.variant.id ||
      matches.some(
        (match) =>
          match.dropId === preview.variant.drop_id &&
          match.pundits.includes(preview.variant.pundit_id),
      )) &&
    (!canPause(player) ||
      player.episode?.format !== "daily" ||
      preview.variant.id === player.episode.id);
  useEffect(() => {
    if (panel && !expanded) setPanel(null);
  }, [panel, expanded]);
  const show = expanded ? preview : currentShow;
  const hydrated = useHydrated();
  const ready = hydrated && !opening;
  const options = useRef<HTMLButtonElement>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const focusStep = useRef<"earlier" | "later" | null>(null);
  const step = (target: PublicMatch) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && navigation.current?.contains(active)) {
      focusStep.current = active.dataset.matchStep === "earlier" ? "earlier" : "later";
    }
    onStep(target);
  };
  useEffect(() => {
    if (pending || !focusStep.current) return;
    const direction = focusStep.current;
    focusStep.current = null;
    // If the arrow disappeared at the end of the list, keep keyboard
    // navigation in place unless the listener has already moved focus.
    if (document.activeElement === document.body) {
      const bar = navigation.current;
      const next =
        bar?.querySelector<HTMLButtonElement>(`[data-match-step="${direction}"]`) ??
        bar?.querySelector<HTMLButtonElement>("[data-match-step]");
      next?.focus({ preventScroll: true });
    }
  }, [pending, show?.variant.id]);
  const [notice, setNotice] = useState<string | null>(null);
  const episode = useMemo(() => (show ? editionEpisode(show, show.fixture) : null), [show]);
  const saved = useSyncExternalStore(
    watchProgress,
    () => (ready && episode && player.episode?.id !== episode.id ? resumeSeconds(episode) : 0),
    () => 0,
  );
  const play = useRef<HTMLButtonElement>(null);
  const checkButton = useRef<HTMLButtonElement>(null);
  const latestLink = useRef<HTMLAnchorElement>(null);
  const priorShow = useRef(show?.variant.id);
  const focusAfterCheck = useRef(false);
  useEffect(() => {
    const lost = priorShow.current && !show?.variant.id;
    // Pausing a carried show can uncover an unavailable link. The retained
    // recording is still playable and must not be announced as withdrawn.
    const returnedToLink = missingMatch && priorShow.current === playerStore.get().episode?.id;
    priorShow.current = show?.variant.id;
    setNotice(lost && !returnedToLink ? "That show is no longer available." : null);
    if (lost && ready && document.activeElement === document.body)
      (returnedToLink ? latestLink.current : checkButton.current)?.focus();
    if (show?.variant.id && ready && focusAfterCheck.current) {
      if (document.activeElement === document.body) play.current?.focus();
      focusAfterCheck.current = false;
    }
  }, [show?.variant.id, ready, missingMatch]);
  useEffect(() => {
    if (!proofGone) return;
    setNotice("This evidence is no longer available.");
    options.current?.focus({ preventScroll: true });
  }, [proofGone]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (!show || !episode) {
    const empty = missingMatch
      ? { title: "Match unavailable", body: "We couldn’t find a checked show for this link." }
      : emptyStateCopy(state);
    return (
      <main className="flex min-h-0 flex-1 flex-col justify-center py-4 [@media(max-height:440px)]:py-0">
        {!missingMatch && (
          <p className="eyebrow">
            Premier League ·{" "}
            <time dateTime={coverageDate}>
              {coverageDateShortLabel(coverageDate)} {coverageDate.slice(0, 4)}
            </time>
          </p>
        )}
        <h1 className="serif mt-2 max-w-[14ch] text-[clamp(38px,11vw,50px)] leading-[0.98] [@media(max-height:440px)]:max-w-full [@media(max-height:440px)]:text-[32px]">
          {empty.title}
        </h1>
        <p className="mt-4 max-w-[34ch] text-[15px] leading-relaxed text-ink-2 [@media(max-height:440px)]:mt-1 [@media(max-height:440px)]:max-w-full">
          {empty.body}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 [@media(max-height:440px)]:mt-1">
          {missingMatch && (
            <Link
              ref={latestLink}
              to="/"
              search={{ pundit: requested }}
              className="inline-flex min-h-11 items-center rounded-[3px] bg-foreground px-4 font-semibold text-[var(--ground-2)]"
            >
              {matches.length ? "Open latest show" : "Go to Today"}
            </Link>
          )}
          <noscript>
            <a href="" className="inline-flex min-h-11 items-center font-semibold underline">
              Check again
            </a>
          </noscript>
          <button
            ref={checkButton}
            type="button"
            className="min-h-11 font-semibold underline underline-offset-4 aria-disabled:opacity-70"
            onClick={async (event) => {
              if (checking) return;
              focusAfterCheck.current = document.activeElement === event.currentTarget;
              const button = event.currentTarget;
              const message = await onCheck();
              if (button.isConnected) setNotice(message);
            }}
            onBlur={(event) => {
              if (event.relatedTarget) focusAfterCheck.current = false;
            }}
            aria-disabled={checking}
            aria-busy={checking}
            disabled={!ready}
          >
            {checking ? "Checking…" : "Check again"}
          </button>
        </div>
        <p role="status" className="mt-2 min-h-5 text-sm text-ink-2">
          {checking ? "" : refreshFailed ? "Couldn’t refresh matches." : notice}
        </p>
      </main>
    );
  }

  const madeBy = show.variant.pundit_id;
  const index = matches.findIndex((match) => match.dropId === show.variant.drop_id);
  const listed = matches[index];
  // A fresh direct response can restore the selected voice before the
  // match list catches up. Keep the pressed cover and its name consistent.
  const match: PublicMatch = listed
    ? listed.pundits.includes(madeBy)
      ? listed
      : { ...listed, pundits: [...listed.pundits, madeBy] }
    : ({
        dropId: show.variant.drop_id,
        coverageDate: show.coverageDate,
        fixture: show.fixture,
        pundits: [madeBy],
        canonicalPundit: null,
      } satisfies PublicMatch);
  const fixture = show.fixture ?? match.fixture;
  const earlier = index >= 0 ? matches[index + 1] : undefined;
  const later =
    index > 0
      ? matches[index - 1]
      : index < 0
        ? matches.find((item) => item.coverageDate > show.coverageDate)
        : undefined;

  const date = (
    <MatchDate date={show.coverageDate} due={due} competition={fixture?.competition ?? "Match"} />
  );
  const active = player.episode?.id === episode.id;
  const pause = active && canPause(player);
  const resume = active ? player.bookmark : saved;
  const busy = pending !== null || !ready;
  const shown = personality(madeBy);
  const setVisible = (name: Panel) => (open: boolean) => {
    setPanel((current) => (open ? { name, show } : current?.name === name ? null : current));
  };
  const action = pause
    ? "Pause"
    : active && player.status === "error"
      ? "Retry"
      : active && player.status === "ended"
        ? "Replay"
        : resume > 0 || (active && player.status === "paused" && player.started)
          ? "Resume"
          : "Play";
  const toggle = () => {
    if (!pause) onPlay(show);
    if (active) playerStore.toggle();
    else playerStore.play(episode, [episode], resume);
  };
  const status = switchError ? (
    <span className="text-[#ff8877]">
      {switchError}{" "}
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex min-h-11 min-w-11 items-center justify-center font-semibold text-foreground underline"
      >
        Retry
      </button>
    </span>
  ) : pending ? (
    `Loading ${personality(pending.pundit).name}...`
  ) : returnToLink ? (
    "Pause to open the shared link."
  ) : (
    (notice ??
    (replacement
      ? "The previous show is no longer available."
      : requested && !match.pundits.includes(requested)
        ? `No show from ${personality(requested).name} for this match.`
        : shown.tag))
  );

  const partial = match.pundits.length < PERSONALITIES.length;
  const hue = PUNDIT_HUES[madeBy];

  return (
    <main className="today-screen flex min-h-0 flex-1 flex-col" aria-labelledby="today-match">
      {/* The selected AI Pundit's paper washes the lower ground, faintly. */}
      <Backdrop>
        <div
          className="absolute inset-0"
          style={{
            background: `radial-gradient(110% 34% at 50% 80%, color-mix(in srgb, ${hue} 12%, transparent), transparent 72%)`,
          }}
        />
      </Backdrop>

      <div
        ref={navigation}
        className="today-navigation mt-[clamp(0px,0.6dvh,6px)] flex min-h-11 shrink-0 items-center justify-between"
      >
        <StepButton target={earlier} direction="earlier" disabled={busy} onStep={step} />
        {canRefresh && !later && due && show.coverageDate < due ? (
          <button
            type="button"
            aria-disabled={checking || busy}
            aria-busy={checking}
            title="Check for a newer match"
            className="flex min-h-11 min-w-0 items-center gap-1.5 rounded-sm text-ink-2 hover:text-foreground"
            onClick={async () => {
              if (!checking && !busy) setNotice(await onCheck());
            }}
          >
            {date}
            <RefreshCw
              className={cn("size-3.5 shrink-0", checking && "motion-safe:animate-spin")}
              aria-hidden
            />
            <span className="sr-only">
              {checking ? "Checking for a newer match" : "Check for a newer match"}
            </span>
          </button>
        ) : (
          date
        )}
        <StepButton target={later} direction="later" disabled={busy} onStep={step} />
      </div>

      <section className="today-board relative flex flex-auto items-center justify-center">
        {fixture ? (
          <Board fixture={fixture} seed={match.dropId} />
        ) : (
          <div className="text-center">
            <h1 id="today-match" className="serif text-[clamp(20px,3dvh,34px)]">
              {coverageDateLabel(match.coverageDate)}
            </h1>
            <p className="mt-1 text-sm text-ink-2">Match details unavailable</p>
          </div>
        )}
      </section>

      {/* Only the exact released edition in the opening HTML is playable
          without scripting. Never preload, resolve a profile or log a start. */}
      {!hydrated && episode.audioUrl && !isPreviewAudio(episode.audioUrl) && (
        <noscript>
          <section className="native-show pb-4 pt-3" aria-label="Recording">
            <h2 className="serif text-[clamp(24px,4dvh,30px)] leading-tight">
              {episode.punditName}
            </h2>
            {requested && !match.pundits.includes(requested) && (
              <p className="text-sm">No show from {personality(requested).name} for this match.</p>
            )}
            <p className="mt-1 text-sm text-ink-2">
              AI Pundit · Synthetic voice · {fmt(episode.durationSec)}
            </p>
            <audio
              className="mt-3 w-full"
              aria-label={`Play ${episode.punditName} on ${matchLabel(fixture) ?? "this match"}`}
              controls
              preload="none"
            >
              <source src={episode.audioUrl} />
            </audio>
            <div className="mt-2 flow-root">
              <a
                className="float-right ml-3 inline-flex min-h-11 items-center font-semibold underline"
                href={episode.audioUrl}
                rel="noreferrer"
              >
                Open audio
              </a>
              {episode.script && (
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 font-semibold">
                    Read show
                  </summary>
                  <p className="clear-both whitespace-pre-line pb-3 leading-relaxed [overflow-wrap:anywhere]">
                    {episode.script}
                  </p>
                </details>
              )}
            </div>
            <p className="mt-1 text-sm text-ink-2">
              Turn on JavaScript for other voices and match evidence.
            </p>
          </section>
        </noscript>
      )}

      <section aria-labelledby="pundit-rail-label" className="today-rail shrink-0">
        <h2
          id="pundit-rail-label"
          className="serif mb-[clamp(8px,1.4dvh,12px)] text-[clamp(17px,2.6dvh,20px)] italic"
        >
          {match.pundits.length === 1 ? "This match’s AI Pundit" : "Pick your AI Pundit"}
          {partial && match.pundits.length > 1 && (
            <span className="text-[#b3a690] [word-spacing:0.1em]">
              {" · "}
              {match.pundits.length} on this match
            </span>
          )}
        </h2>
        {/* Five gaps share only the space left by six 44px targets. */}
        <div
          role="group"
          aria-labelledby="pundit-rail-label"
          className="grid grid-cols-6 gap-[clamp(4px,20%-53px,7px)]"
        >
          {PERSONALITIES.map((item) => {
            const available = match.pundits.includes(item.id);
            const checked = item.id === madeBy;
            const loading = pending?.pundit === item.id && pending.dropId === match.dropId;
            return (
              <HapticButton
                key={item.id}
                hapticPattern="soft"
                aria-pressed={checked}
                disabled={!ready}
                aria-busy={loading || undefined}
                aria-disabled={!available || busy}
                aria-label={available ? item.name : `${item.name}, no show for this match`}
                onClick={() => {
                  if (busy || checked) return;
                  if (!available) {
                    setNotice(`No show from ${item.name} for this match.`);
                    return;
                  }
                  setNotice(null);
                  onOpen(match.dropId, item.id);
                }}
                className={cn(
                  "relative h-[clamp(48px,8.8dvh,68px)] w-full rounded-[2px]",
                  "after:pointer-events-none after:absolute after:inset-0 after:z-[2] after:rounded-[2px]",
                  checked &&
                    "shadow-[0_8px_20px_rgba(0,0,0,0.4)] after:border-2 after:border-foreground",
                  !available && "after:border after:border-[#3a332c]",
                  loading && "animate-pulse",
                )}
              >
                <PunditCover
                  punditId={item.id}
                  seed={match.dropId}
                  fixture={fixture}
                  className={cn(
                    available && !checked && "[&>svg]:[filter:saturate(0.62)_brightness(0.9)]",
                    !available && "[filter:grayscale(1)_brightness(0.35)]",
                  )}
                />
              </HapticButton>
            );
          })}
        </div>
        <div
          className="mt-[clamp(14px,2.5dvh,22px)] min-h-[52px] [@media(max-height:600px)]:mt-2"
          aria-live="polite"
        >
          <p className="serif text-[clamp(25px,4dvh,31px)] leading-[1.02]">
            {shown.name.startsWith("The ") ? (
              <>
                <i className="pr-[0.04em] text-ink-2">The</i> {shown.name.slice(4)}
              </>
            ) : (
              shown.name
            )}
          </p>
          <p
            className={cn(
              "mt-[clamp(2px,0.5dvh,5px)] text-[clamp(13.5px,2dvh,15px)] leading-[1.3] text-ink-2",
              switchError && "flex items-center",
            )}
          >
            {status}
          </p>
        </div>
      </section>

      <section
        aria-label="Player"
        className="today-transport mt-[clamp(10px,3dvh,26px)] flex shrink-0 items-center gap-4 [@media(max-height:600px)]:mt-2"
      >
        <HapticButton
          ref={play}
          hapticPattern={pause ? "soft" : "tap"}
          onClick={toggle}
          disabled={!ready}
          className="transport-button grid h-[clamp(52px,7.6dvh,58px)] w-[clamp(52px,7.6dvh,58px)] shrink-0 place-items-center rounded-full border-0 bg-[var(--lime)] text-[var(--primary-foreground)] disabled:opacity-60"
          aria-label={
            !ready
              ? "Loading player"
              : resume > 0
                ? `Resume ${shown.name} from ${fmt(resume)}`
                : `${action} ${shown.name} on ${matchLabel(fixture) ?? "this match"}`
          }
        >
          {pause ? (
            <Pause className="h-[38%] w-[38%]" fill="currentColor" strokeWidth={0} />
          ) : (
            <Play
              className="h-[38%] w-[38%] translate-x-[1px]"
              fill="currentColor"
              strokeWidth={0}
            />
          )}
        </HapticButton>
        <ShowProgress episode={episode} resume={resume} ready={ready} />
      </section>
      {active && player.status === "error" && player.error && (
        <p role="alert" className="mt-2 shrink-0 text-xs text-[#ff8877]">
          {player.error}
        </p>
      )}
      <div className="today-options mt-[clamp(2px,1.2dvh,10px)] grid min-h-11 shrink-0 grid-cols-[minmax(min-content,1fr)_minmax(min-content,max-content)_minmax(min-content,1fr)] items-center gap-x-2 [@media(max-height:600px)]:mt-0">
        <ShowScript
          episode={episode}
          open={expanded && panel?.name === "script"}
          onOpenChange={setVisible("script")}
          disabled={busy}
          action={action}
          onToggle={toggle}
          error={active && player.status === "error" ? player.error : null}
        />
        {show.proofCards.length > 0 && (
          <ProofSheet
            onMissingTrigger={() => options.current?.focus()}
            cards={show.proofCards}
            punditName={shown.name}
            open={expanded && panel?.name === "proof"}
            setOpen={setVisible("proof")}
            disabled={busy}
          />
        )}
        <Dialog.Root
          open={expanded && panel?.name === "controls"}
          onOpenChange={setVisible("controls")}
        >
          <Dialog.Trigger
            ref={options}
            type="button"
            disabled={busy}
            className="col-start-3 row-start-1 inline-flex min-h-11 min-w-11 items-center justify-center gap-1 justify-self-end whitespace-nowrap rounded-sm text-[13px] font-semibold tabular-nums text-ink-2 hover:text-foreground disabled:opacity-50"
            title="Playback speed and skip controls"
            aria-label={`${player.playbackRate}× playback speed and skip controls`}
          >
            <Gauge className="size-4" aria-hidden />
            {player.playbackRate}×
          </Dialog.Trigger>
          <ExpandedPlayer
            key={episode.id}
            preview={{
              episode,
              resume,
              start: (at) => {
                onPlay(show);
                playerStore.play(episode, [episode], at);
              },
            }}
          />
        </Dialog.Root>
      </div>
      <div className="today-spacer shrink-0 basis-[clamp(4px,2dvh,18px)] [@media(max-height:600px)]:basis-1" />
    </main>
  );
}
