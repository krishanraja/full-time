import * as Dialog from "@radix-ui/react-dialog";
import { Link, useHydrated } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Gauge, RefreshCw, X } from "lucide-react";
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
import { shareShowPath } from "@/lib/share-count";
import { shareSiteLink } from "@/lib/share-link";
import { splitGrounds } from "@/lib/match-split";
import { clubDisplayName } from "@/lib/premier-league";
import type { PunditId } from "@/lib/pundit/types";
import { resumeSeconds, watchProgress } from "@/lib/resume";
import { editionEpisode, matchLabel, type TodayShow } from "@/lib/today-show-model";
import { cn } from "@/lib/utils";
import { ExpandedPlayer } from "./ExpandedPlayer";
import { HapticButton } from "./HapticButton";
import { MatchSplit } from "./MatchSplit";
import { PERSONALITIES } from "./PersonalitySelector";
import { ShowScript } from "./ShowScript";
import { PunditCover } from "./PunditCover";
import { PauseGlyph, PlayGlyph } from "./TransportGlyphs";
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
 * engraved seal woven in the two clubs' colours, and each AI Pundit is a
 * printed cover for this match.
 *
 * Ruling (Krish, 2026-12-25): upgrade Full Time to the club-colour split
 * look. The match is a board split into the two clubs' colours, edge to edge
 * under the header, with the date in the header row. Below it the covers,
 * then the chosen AI Pundit and a cream play square: stacked on a phone,
 * side by side from 960px. Play and progress are cream, not lime.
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

/** Each AI Pundit's name and one-line description in em of the face it is
 *  set in, measured (the serif at 760 and -0.022em; the sans at 480), so the
 *  longest of each shrinks to its column instead of wrapping and the rows
 *  under the board never change height from one AI Pundit to the next. */
const PUNDIT_LINE_EM: Record<PunditId, { name: number; tag: number }> = {
  zen: { name: 5.35, tag: 16.4 },
  gaffer: { name: 4.25, tag: 19.57 },
  stats: { name: 7.35, tag: 19.5 },
  romantic: { name: 5.72, tag: 19.83 },
  doomer: { name: 5.03, tag: 17.24 },
  banter: { name: 5.5, tag: 21.12 },
};

/** The board: the two clubs' colours either side of the seal that holds the
 *  score. The visible board is decorative; the h1 says the same thing in
 *  words. Memoised: Today re-renders on every playback tick and the board
 *  only changes with the match. */
const Board = memo(function Board({ fixture, seed }: { fixture: PublicFixture; seed: string }) {
  const panel = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  // The plain score reserves its own space, even when zoom or a wrapped
  // error uses the room normally available to the board. Toggling
  // visibility leaves both sizes unchanged, so measuring cannot cause a
  // layout loop.
  useEffect(() => {
    const frame = panel.current;
    if (!frame || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      setCompact(
        frame.clientHeight < 102 ||
          frame.clientWidth < 266 ||
          [...frame.querySelectorAll<HTMLElement>(".match-split-name")].some(
            (name) => name.offsetWidth > (name.parentElement?.clientWidth ?? 0),
          ),
      );
    });
    observer.observe(frame);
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
      {/* The board takes the height the section was left, so it is as large
          as the screen allows and never pushes the player off a short one. */}
      <div ref={panel} className={cn("today-graphic", compact && "invisible overflow-clip")}>
        <MatchSplit fixture={fixture} seed={seed} className="h-full" />
      </div>
      {/* Too small for the board: the plain score, under a bar in the two
          clubs' colours. */}
      <p className={cn("serif", !compact && "invisible")} aria-hidden>
        <span className="min-w-0 max-w-full">{clubDisplayName(fixture.homeTeam)}</span>
        <span className="text-[1.3em]">{known ? `${home}–${away}` : "v"}</span>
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
    ? "Loading"
    : active
      ? {
          playing: "Playing",
          paused: player.started ? "Paused" : progress > 0 ? "Resume" : "Ready",
          loading: "Loading",
          error: "Retry",
          ended: "Replay",
          idle: "Ready",
        }[player.status]
      : resume > 0
        ? "Resume"
        : "Ready";
  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span role="status">{playerState}</span>
        <span>
          {fmt(elapsed)} / {fmt(episode.durationSec)}
        </span>
      </div>
      <input
        className="today-progress -mb-[18px] -mt-[8px] w-full"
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
  if (!target) return null;
  const label = matchLabel(target.fixture) ?? "another match";
  return (
    <HapticButton
      hapticPattern="swipe"
      data-match-step={direction}
      onClick={() => {
        if (!disabled) onStep(target);
      }}
      aria-disabled={disabled}
      className="grid h-11 w-11 place-items-center aria-disabled:opacity-40"
      aria-label={`${direction === "earlier" ? "Earlier" : "Later"} match: ${label}, ${coverageDateLabel(target.coverageDate)}`}
    >
      <Icon className="h-[26px] w-[26px] lg:h-10 lg:w-10" strokeWidth={2.25} />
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
          className="tap inline-flex min-h-11 items-center disabled:opacity-50"
        >
          <span className="textlink">Show me why</span>
        </button>
      </DrawerTrigger>
      <DrawerContent
        onCloseAutoFocus={(event) => {
          // A newly arrived edition might have no licensed proof of its own.
          if (trigger.current?.isConnected) return;
          event.preventDefault();
          onMissingTrigger();
        }}
        className="mx-auto max-h-[86dvh] max-w-[560px] [@media(max-height:420px)]:max-h-[96dvh] rounded-none border-[var(--pitch-line)] bg-card px-[18px] pb-[max(20px,env(safe-area-inset-bottom))]"
      >
        <DrawerHeader className="grid shrink-0 grid-cols-[1fr_44px] items-start gap-3 px-0 pb-3 pt-4 text-left">
          <DrawerTitle className="serif text-[32px] font-[760] leading-[0.95] tracking-[-0.022em]">
            Show me why
          </DrawerTitle>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="grid h-11 w-11 place-items-center border border-[var(--pitch-line)]"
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
            <DrawerDescription className="mb-4 text-[15px] leading-snug text-ink-2 [@media(max-height:420px)]:sr-only">
              What {punditName} said, and the match facts behind it.
            </DrawerDescription>
            <article className="border-t border-[var(--pitch-line)] pt-4 text-[16px] leading-[1.45]">
              <h3 className="text-[15px] font-semibold">The claim</h3>
              <p className="serif-reading mt-1 text-[22px]">{card.claim}</p>
              <h3 className="mt-4 text-[15px] font-semibold">The evidence</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5">
                {card.evidence.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {card.boundary && (
                <>
                  <h3 className="mt-4 text-[15px] font-semibold">What this cannot prove</h3>
                  <p className="mt-1 text-ink-2">{card.boundary}</p>
                </>
              )}
            </article>
          </div>
        )}
        {cards.length > 1 && (
          <div className="mt-3 flex shrink-0 items-center justify-between border-t border-[var(--pitch-line)] pt-1">
            <button
              type="button"
              onClick={() => step(index - 1)}
              disabled={index === 0}
              className="min-h-11 pr-2 text-[15px] font-semibold disabled:opacity-30"
            >
              Back
            </button>
            <span
              role="status"
              className="text-[15px] text-ink-2 [font-variant-numeric:tabular-nums]"
            >
              {index + 1} of {cards.length}
            </span>
            <button
              type="button"
              onClick={() => step(index + 1)}
              disabled={index >= cards.length - 1}
              className="min-h-11 pl-2 text-[15px] font-semibold text-foreground disabled:opacity-30"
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
    <span aria-live="polite" className="min-w-0 text-balance">
      {due === null ? "Match" : archive ? "Archive" : competition},{" "}
      <time dateTime={date} className="whitespace-nowrap">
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
  const navigation = useRef<HTMLElement>(null);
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
      <main className="today-empty">
        {/* The board's place, with no club named: the two grounds an
            unlisted club would take. */}
        <div className="today-empty-band" aria-hidden />
        {!missingMatch && (
          <p className="eyebrow">
            Premier League,{" "}
            <time dateTime={coverageDate}>
              {coverageDateShortLabel(coverageDate)} {coverageDate.slice(0, 4)}
            </time>
          </p>
        )}
        <h1 className="serif mt-3 text-[clamp(44px,12vw,104px)] [@media(max-height:440px)]:mt-1 [@media(max-height:440px)]:text-[32px]">
          {empty.title}
        </h1>
        <p className="mt-4 max-w-[34ch] text-ink-2 [@media(max-height:440px)]:mt-1 [@media(max-height:440px)]:max-w-full">
          {empty.body}
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 [@media(max-height:440px)]:mt-1">
          {missingMatch && (
            <Link
              ref={latestLink}
              to="/"
              search={{ pundit: requested }}
              className="inline-flex min-h-11 items-center bg-foreground px-5 font-semibold text-[var(--ground)]"
            >
              {matches.length ? "Open latest show" : "Go to Today"}
            </Link>
          )}
          <noscript>
            <a href="" className="textlink inline-flex min-h-11 items-center">
              Check again
            </a>
          </noscript>
          <button
            ref={checkButton}
            type="button"
            className="textlink min-h-11 aria-disabled:opacity-70"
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
        <p role="status" className="mt-2 min-h-6 text-[15px] text-ink-2">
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
  const share = async () => {
    const path = await shareShowPath({ drop: match.dropId, pundit: madeBy, asset: "show" });
    const { result } = await shareSiteLink(
      path,
      `${shown.name} on ${matchLabel(fixture) ?? "this match"}`,
    );
    if (result === "copied") setNotice("Link copied");
    if (result === "failed") setNotice("Couldn’t share it. Try again.");
  };
  const status = switchError ? (
    <span className="text-[#ff8877]">
      {switchError}{" "}
      <button
        type="button"
        onClick={onRetry}
        className="textlink inline-flex min-h-11 min-w-11 items-center justify-center"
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
  // The arrows sit on the two halves of the board and take each half's ink.
  const split = fixture ? splitGrounds(fixture.homeTeam, fixture.awayTeam) : null;

  return (
    <main className="today-screen" aria-labelledby="today-match">
      {/* In the header row: centred beside the navigation, or at the right
          on a phone. Fixed there from this tree, so the server sends it with
          the match and the header needs to know nothing about Today. */}
      <div className="today-date">
        {canRefresh && !later && due && show.coverageDate < due ? (
          <button
            type="button"
            aria-disabled={checking || busy}
            aria-busy={checking}
            title="Check for a newer match"
            className="inline-flex min-h-11 min-w-0 items-center gap-2"
            onClick={async () => {
              if (!checking && !busy) setNotice(await onCheck());
            }}
          >
            {date}
            <RefreshCw
              className={cn("size-4 shrink-0", checking && "motion-safe:animate-spin")}
              aria-hidden
            />
            <span className="sr-only">
              {checking ? "Checking for a newer match" : "Check for a newer match"}
            </span>
          </button>
        ) : (
          date
        )}
      </div>

      <section
        ref={navigation}
        className="today-board"
        style={
          split
            ? ({
                "--home-bg": split.home.bg,
                "--home-ink": split.home.ink,
                "--away-bg": split.away.bg,
                "--away-ink": split.away.ink,
              } as CSSProperties)
            : undefined
        }
      >
        {fixture ? (
          <Board fixture={fixture} seed={match.dropId} />
        ) : (
          <div className="today-unknown">
            <h1 id="today-match" className="serif text-[clamp(26px,5.4dvh,56px)]">
              {coverageDateLabel(match.coverageDate)}
            </h1>
            <p className="mt-2 text-ink-2">Match details unavailable</p>
          </div>
        )}
        <StepButton target={earlier} direction="earlier" disabled={busy} onStep={step} />
        <StepButton target={later} direction="later" disabled={busy} onStep={step} />
      </section>

      {/* Only the exact released edition in the opening HTML is playable
          without scripting. Never preload, resolve a profile or log a start. */}
      {!hydrated && episode.audioUrl && !isPreviewAudio(episode.audioUrl) && (
        <noscript>
          <section className="native-show pb-4 pt-3" aria-label="Recording">
            <h2 className="serif text-[clamp(28px,5dvh,46px)]">{episode.punditName}</h2>
            {requested && !match.pundits.includes(requested) && (
              <p className="mt-2">No show from {personality(requested).name} for this match.</p>
            )}
            <p className="mt-2 text-ink-2">
              AI Pundit, Synthetic voice, {fmt(episode.durationSec)}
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
                className="textlink float-right ml-3 inline-flex min-h-11 items-center"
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
            <p className="mt-1 text-[15px] text-ink-2">
              Turn on JavaScript for other voices and match evidence.
            </p>
          </section>
        </noscript>
      )}

      <section aria-labelledby="pundit-rail-label" className="today-rail">
        <h2 id="pundit-rail-label" className={cn("serif", partial && "today-rail-counted")}>
          {match.pundits.length === 1 ? "This match’s AI Pundit" : "Pick your AI Pundit"}
          {partial && match.pundits.length > 1 && <>, {match.pundits.length} on this match</>}
        </h2>
        <div role="group" aria-labelledby="pundit-rail-label" className="today-covers">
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
                  "relative after:pointer-events-none after:absolute after:inset-0 after:z-[2]",
                  !available && "after:border after:border-[#3a332c]",
                  loading && "animate-pulse",
                )}
              >
                <PunditCover
                  punditId={item.id}
                  seed={match.dropId}
                  fixture={fixture}
                  className={cn(!available && "[filter:grayscale(1)_brightness(0.35)]")}
                />
              </HapticButton>
            );
          })}
        </div>
      </section>

      <div className="today-voice" aria-live="polite">
        <p
          className="serif"
          style={{ "--em": (PUNDIT_LINE_EM[madeBy].name + 0.1).toFixed(2) } as CSSProperties}
        >
          {shown.name}
        </p>
        <p
          className={cn(switchError && "flex items-center")}
          style={
            status === shown.tag
              ? ({ "--em": (PUNDIT_LINE_EM[madeBy].tag + 0.2).toFixed(2) } as CSSProperties)
              : undefined
          }
        >
          {status}
        </p>
      </div>

      <section aria-label="Player" className="today-transport">
        <HapticButton
          ref={play}
          hapticPattern={pause ? "soft" : "tap"}
          onClick={toggle}
          disabled={!ready}
          className="transport-button grid shrink-0 place-items-center border-0 bg-primary text-primary-foreground disabled:opacity-60"
          aria-label={
            !ready
              ? "Loading player"
              : resume > 0
                ? `Resume ${shown.name} from ${fmt(resume)}`
                : `${action} ${shown.name} on ${matchLabel(fixture) ?? "this match"}`
          }
        >
          {pause ? <PauseGlyph className="size-[41%]" /> : <PlayGlyph className="size-[41%]" />}
        </HapticButton>
        <ShowProgress episode={episode} resume={resume} ready={ready} />
      </section>
      {active && player.status === "error" && player.error && (
        <p role="alert" className="today-alert text-[15px] text-[#ff8877]">
          {player.error}
        </p>
      )}
      <div className="today-options">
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
        <ShowScript
          episode={episode}
          open={expanded && panel?.name === "script"}
          onOpenChange={setVisible("script")}
          disabled={busy}
          action={action}
          onToggle={toggle}
          error={active && player.status === "error" ? player.error : null}
        />
        <HapticButton
          hapticPattern="soft"
          onClick={() => void share()}
          disabled={!ready || busy}
          className="tap inline-flex min-h-11 min-w-11 items-center disabled:opacity-50"
        >
          <span className="textlink">Share</span>
          <span className="sr-only"> this show</span>
        </HapticButton>
        <Dialog.Root
          open={expanded && panel?.name === "controls"}
          onOpenChange={setVisible("controls")}
        >
          <Dialog.Trigger
            ref={options}
            type="button"
            disabled={busy}
            className="ml-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap font-semibold disabled:opacity-50"
            title="Playback speed and skip controls"
            aria-label={`${player.playbackRate}× playback speed and skip controls`}
          >
            <Gauge className="size-[1.1em]" aria-hidden />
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
      <div className="today-spacer" />
    </main>
  );
}
