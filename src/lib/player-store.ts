// Real-audio-only player store. A missing or rejected media source is an
// explicit listener-visible error. Progress and completion only come from the
// media element. The browser cannot confirm a person heard it.

import { useEffect, useSyncExternalStore } from "react";
import type { Episode } from "../data/mockEpisodes";
import { haptic } from "./haptics";
import { recordDailyListen } from "./daily-listen";
import { RESUME_LIFETIME, resumePoint, saveProgress } from "./resume";
import { track } from "./analytics";
import { isPreviewAudio, observeFullPlayback } from "./playback-evidence";

type State = {
  episode: Episode | null;
  isPlaying: boolean;
  progress: number; // 0..1
  status: "idle" | "loading" | "playing" | "paused" | "error" | "ended";
  error: string | null;
  playbackRate: number;
  /** The listener has played this episode at least once. A pundit or match
   *  switch preloads audio without playing it; the mini player waits for
   *  this, not for progress, so rewinding a paused show to 0:00 keeps it. */
  started: boolean;
  pausedUntil?: number;
};

const emptyPlayer: State = {
  episode: null,
  isPlaying: false,
  progress: 0,
  status: "idle",
  error: null,
  playbackRate: 1,
  started: false,
};
let state = emptyPlayer;
const listeners = new Set<() => void>();
const completedListeners = new Set<(ep: Episode) => void>();
let audioEl: HTMLAudioElement | null = null;
// The "drop": a queue the player advances through so listening is continuous
// and hands-busy, instead of one tap per clip.
let queue: Episode[] = [];
let queueIndex = 0;

function nextInQueue(): Episode | null {
  if (queueIndex >= 0 && queueIndex + 1 < queue.length) return queue[queueIndex + 1];
  return null;
}
function prevInQueue(): Episode | null {
  if (queueIndex > 0 && queue.length) return queue[queueIndex - 1];
  return null;
}
// Only timelines need every media tick. Keep the last control snapshot
// stable until a button, speed, episode or playback state can change.
function controlState({ progress, ...player }: State) {
  const bookmark =
    player.status === "paused" && !player.started && player.episode
      ? progress * player.episode.durationSec
      : 0;
  return { ...player, bookmark };
}
let controls = controlState(state);

function emit(change: "progress" | "controls" = "controls") {
  if (change === "controls") controls = controlState(state);
  listeners.forEach((l) => l());
}

const LOAD_TIMEOUT_MS = 15_000;
let deadline: ReturnType<typeof setTimeout> | undefined;
let intent = 0;
let lastAudibleIntent = -1;
let automaticIntent = -1;
let lastDaily: { dropId: string; punditId: string; id: string } | undefined;
let pendingSwitch: { controller: AbortController; fromId?: string } | undefined;

// This is the action offered by each transport. A requested start can be
// paused while the network is still silent. Only "playing" means it started.
export function canPause(player: Pick<State, "status">) {
  return player.status === "playing" || player.status === "loading";
}

function clearDeadline() {
  clearTimeout(deadline);
  deadline = undefined;
}

function waitForSound(audio: HTMLAudioElement) {
  if (deadline !== undefined) return;
  deadline = setTimeout(() => {
    if (audio === audioEl && state.status === "loading")
      failPlayback("The audio took too long. Press play to retry.");
  }, LOAD_TIMEOUT_MS);
}

function release(audio: HTMLAudioElement) {
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

function bookmark() {
  if (
    state.episode &&
    state.started &&
    audioEl &&
    !audioEl.ended &&
    !audioEl.seeking &&
    audioEl.currentTime > 0
  )
    saveProgress(state.episode, audioEl.currentTime);
}

function detach() {
  clearDeadline();
  const old = audioEl;
  // A pause and an explicit seek already saved their places. A passive
  // replacement days later must not give an old position another week.
  if (canPause(state)) bookmark();
  audioEl = null;
  if (old) release(old);
}

// A second voice requires two distinct performances on the same match.
// No player action, preparation or silent preload can establish either one.
function recordStart(ep: Episode) {
  if (!ep.audioUrl || isPreviewAudio(ep.audioUrl)) {
    lastDaily = undefined;
    return;
  }
  const next =
    ep.format === "daily" && ep.coverSeed && ep.punditId
      ? { dropId: ep.coverSeed, punditId: ep.punditId, id: ep.id }
      : undefined;
  track("play_started", next ?? { id: ep.id });
  if (
    next &&
    lastDaily &&
    next.dropId === lastDaily.dropId &&
    next.punditId !== lastDaily.punditId &&
    next.id !== lastDaily.id
  )
    track("pundit_switch_committed", {
      ...next,
      previousPunditId: lastDaily.punditId,
      autoplay: automaticIntent === intent,
      verified: true,
    });
  lastDaily = next;
  void recordDailyListen(ep);
}

function markPlaying(audio: HTMLAudioElement) {
  const ep = state.episode;
  if (
    audioEl !== audio ||
    !ep ||
    state.status !== "loading" ||
    audio.paused ||
    audio.muted ||
    audio.volume === 0
  )
    return;
  clearDeadline();
  state = { ...state, isPlaying: true, status: "playing", error: null, started: true };
  // Buffering may emit playing repeatedly. Only a new play request can
  // start a new listen, including a stream that spans midnight.
  if (lastAudibleIntent !== intent) {
    lastAudibleIntent = intent;
    recordStart(ep);
  }
  emit();
}

function pauseExpiry(ep: Episode | null) {
  return ep?.format === "daily" ? Date.now() + RESUME_LIFETIME : undefined;
}

function expirePaused() {
  if (state.pausedUntil === undefined || Date.now() < state.pausedUntil || canPause(state))
    return false;
  clearTransport();
  return true;
}

function clearTransport() {
  intent++;
  detach();
  queue = [];
  queueIndex = 0;
  state = { ...emptyPlayer, playbackRate: state.playbackRate };
  if (typeof navigator !== "undefined" && navigator.mediaSession) {
    try {
      navigator.mediaSession.metadata = null;
    } catch {
      // The element and its handlers already have no active show.
    }
  }
  emit();
}

function markPaused() {
  if (!canPause(state)) return;
  intent++;
  clearDeadline();
  bookmark();
  state = { ...state, isPlaying: false, status: "paused", pausedUntil: pauseExpiry(state.episode) };
  emit();
}

function wireAudio(audio: HTMLAudioElement, autoStart = false) {
  const fullPlayback = observeFullPlayback(audio);
  let lastSaved = "";
  const switchedAt = autoStart ? audio.currentTime : null;
  let startedMuted = false;
  // Native controls can bypass both our button and Media Session handler.
  // Ignore an old play event after cancellation, and require a real resume.
  audio.addEventListener("play", () => {
    if (
      audio !== audioEl ||
      audio.paused ||
      (state.status !== "paused" && state.status !== "ended")
    )
      return;
    if (expirePaused() || !state.started) {
      audio.pause();
      return;
    }
    intent++;
    state = { ...state, status: "loading", isPlaying: false, pausedUntil: undefined };
    waitForSound(audio);
    emit();
  });
  audio.addEventListener("volumechange", () => {
    if (startedMuted && audio.readyState >= 3 && !audio.seeking) markPlaying(audio);
  });
  audio.addEventListener("timeupdate", () => {
    if (
      audioEl !== audio ||
      !state.episode ||
      !Number.isFinite(audio.duration) ||
      audio.duration <= 0
    )
      return;
    // Some browsers do not send a second playing event after unmute.
    // Forward progress on the committed element is independent evidence.
    if (
      switchedAt !== null &&
      automaticIntent === intent &&
      !audio.seeking &&
      audio.currentTime > switchedAt &&
      !state.started
    )
      markPlaying(audio);
    if (state.isPlaying && !audio.seeking && audio.currentTime > 0) {
      const bucket = state.episode.id + ":" + Math.floor(audio.currentTime / 5);
      if (bucket !== lastSaved) {
        lastSaved = bucket;
        saveProgress(state.episode, audio.currentTime);
      }
    }
    state = { ...state, progress: Math.min(1, Math.max(0, audio.currentTime / audio.duration)) };
    emit("progress");
  });
  audio.addEventListener("ended", () => {
    // A queued end from a previous play must not complete a replay.
    if (audioEl === audio && audio.ended && state.started && state.status !== "ended")
      handleComplete(fullPlayback());
  });
  audio.addEventListener("waiting", () => {
    if (audioEl !== audio || !canPause(state) || audio.paused) return;
    state = { ...state, isPlaying: false, status: "loading" };
    waitForSound(audio);
    emit();
  });
  audio.addEventListener("playing", () => {
    startedMuted = audio.muted || audio.volume === 0;
    markPlaying(audio);
  });
  audio.addEventListener("error", () => {
    if (audioEl === audio) failPlayback("The audio could not load. Press play to retry.");
  });
  audio.addEventListener("pause", () => {
    // An old pause event may arrive after the user resumed.
    if (audioEl === audio && audio.paused) markPaused();
  });
}

function start(audio: HTMLAudioElement) {
  const requested = ++intent;
  state = { ...state, status: "loading", isPlaying: false, error: null, pausedUntil: undefined };
  waitForSound(audio);
  emit();
  const rejected = () => {
    if (audio === audioEl && requested === intent && state.status === "loading")
      failPlayback("Playback was blocked. Press play to retry.");
  };
  try {
    void audio.play().catch(rejected);
  } catch {
    rejected();
  }
}

function prepare(audio: HTMLAudioElement, autoplay: boolean, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(
      () => finish(new Error("The new show took too long to load.")),
      LOAD_TIMEOUT_MS,
    );
    const ready = () => finish();
    const failed = () => finish(new Error("The new show could not be loaded."));
    const cancelled = () => finish(new DOMException("Selection cancelled.", "AbortError"));
    const finish = (error?: unknown) => {
      clearTimeout(timeout);
      audio.removeEventListener("canplay", ready);
      audio.removeEventListener("error", failed);
      signal.removeEventListener("abort", cancelled);
      if (error) reject(error);
      else resolve();
    };
    if (signal.aborted) return cancelled();
    signal.addEventListener("abort", cancelled, { once: true });
    audio.addEventListener("error", failed, { once: true });
    try {
      if (autoplay) {
        audio.muted = true;
        void audio.play().then(ready, finish);
      } else {
        audio.addEventListener("canplay", ready, { once: true });
        audio.load();
      }
    } catch (error) {
      finish(error);
    }
  });
}

function handleComplete(fullPlayback: boolean) {
  if (!state.episode) return;
  const ep = state.episode;
  intent++;
  clearDeadline();
  saveProgress(ep, 0);
  state = { ...state, progress: 1, isPlaying: false, status: "ended", error: null };
  haptic("success");
  if (!isPreviewAudio(ep.audioUrl)) track("listen_completed", { id: ep.id, fullPlayback });
  completedListeners.forEach((l) => l(ep));
  emit();
  // Auto-advance the drop: play the next recap so a hands-busy listener
  // keeps going without touching the phone.
  const nxt = nextInQueue();
  if (nxt) playerStore.play(nxt, queue);
}

function failPlayback(message: string) {
  const id = state.episode?.id;
  intent++;
  detach();
  state = {
    ...state,
    isPlaying: false,
    status: "error",
    error: message,
    pausedUntil: pauseExpiry(state.episode),
  };
  if (id && !isPreviewAudio(state.episode?.audioUrl)) track("playback_error", { id, message });
  emit();
}

function setMediaSession(ep: Episode) {
  if (typeof navigator === "undefined" || !navigator.mediaSession) return;
  const session = navigator.mediaSession;
  const daily = ep.format === "daily";
  try {
    session.metadata = new MediaMetadata({
      title: daily ? (ep.matchLabel ?? ep.title) : ep.title,
      artist: daily
        ? (ep.punditName ?? "Full Time")
        : (ep.matchLabel ?? `${ep.homeTeam} ${ep.homeScore}–${ep.awayScore} ${ep.awayTeam}`),
      album: daily ? "Full Time" : `Full Time • ${ep.competition}`,
    });
  } catch {
    /* Metadata support varies by browser. */
  }
  const actions: Array<[MediaSessionAction, () => void]> = [
    ["play", () => playerStore.resume()],
    ["pause", () => playerStore.pause()],
    ["seekbackward", () => playerStore.skip(-15)],
    ["seekforward", () => playerStore.skip(15)],
    ["nexttrack", () => playerStore.next()],
    ["previoustrack", () => playerStore.prev()],
  ];
  for (const [name, handler] of actions) {
    try {
      session.setActionHandler(name, handler);
    } catch {
      /* Keep other controls usable. */
    }
  }
}

function mediaDuration(audio: HTMLAudioElement, episode: Episode) {
  return Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration
    : episode.durationSec;
}

export const playerStore = {
  expirePaused,
  discardUnplayedDaily(episode: Episode) {
    // A silent switch and a cancellation before playback have no controls
    // away from Today. Release only that source, preserving any bookmark.
    if (
      episode.format !== "daily" ||
      state.episode !== episode ||
      state.status !== "paused" ||
      state.started
    )
      return false;
    clearTransport();
    return true;
  },
  withdrawArchive(episode: Episode) {
    // A newer play can share an ID with a replaced archive upload.
    if (episode.format !== "match" || state.episode !== episode) return false;
    clearTransport();
    return true;
  },
  withdrawDaily(id: string) {
    // A late withdrawal for an older request must never stop a different
    // recording. Ordinary loading failures keep the controls and position.
    if (state.episode?.format !== "daily" || state.episode.id !== id) return false;
    if (lastDaily?.id === id) lastDaily = undefined;
    clearTransport();
    return true;
  },
  async switchEpisode(
    ep: Episode,
    options: { autoplay: boolean; signal?: AbortSignal; fromId?: string },
  ) {
    if (typeof window === "undefined" || !ep.audioUrl) {
      throw new Error("Audio is not available for this show yet.");
    }
    options.signal?.throwIfAborted();
    expirePaused();
    pendingSwitch?.controller.abort();
    if (state.episode?.id === ep.id && state.episode.audioUrl === ep.audioUrl) {
      if (options.autoplay) this.resume();
      else this.pause();
      return;
    }
    // Keep the current element audible and controllable while preparing a
    // replacement. Navigation or a newer selection invalidates the candidate.
    const controller = new AbortController();
    pendingSwitch = { controller, fromId: options.fromId };
    const cancel = () => controller.abort();
    options.signal?.addEventListener("abort", cancel, { once: true });
    const initialIntent = intent;
    const wanted = () => (intent === initialIntent ? options.autoplay : canPause(state));
    const point = resumePoint(ep);
    const offset = point?.seconds ?? 0;
    const candidate = new Audio();
    candidate.preload = "auto";
    candidate.src = ep.audioUrl;
    candidate.playbackRate = state.playbackRate;
    if (offset) candidate.currentTime = offset;
    try {
      await prepare(candidate, options.autoplay, controller.signal);
      // A resume while the candidate was preloading is also a real intent.
      if (!options.autoplay && wanted()) await prepare(candidate, true, controller.signal);
      controller.signal.throwIfAborted();
      if (candidate.error) throw new Error("The new show could not be loaded.");
    } catch (error) {
      release(candidate);
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", cancel);
      if (pendingSwitch?.controller === controller) pendingSwitch = undefined;
    }

    const playNow = wanted();
    if (!playNow) candidate.pause();
    intent++;
    detach();
    audioEl = candidate;
    candidate.playbackRate = state.playbackRate;
    if (playNow) automaticIntent = intent;
    wireAudio(candidate, playNow);
    queue = [ep];
    queueIndex = 0;
    state = {
      episode: ep,
      isPlaying: false,
      progress: offset && ep.durationSec ? offset / ep.durationSec : 0,
      status: playNow ? "loading" : "paused",
      error: null,
      playbackRate: state.playbackRate,
      started: false,
      pausedUntil: playNow ? undefined : (point?.expires ?? pauseExpiry(ep)),
    };
    candidate.muted = false;
    setMediaSession(ep);
    // Only the muted play promise has resolved. Do not claim an audible
    // start until the committed element plays or advances after unmuting.
    if (playNow && candidate.paused) markPaused();
    else {
      if (playNow) waitForSound(candidate);
      emit();
    }
  },
  play(ep: Episode, q?: Episode[], startAt = 0) {
    expirePaused();
    // Starting the still-visible show during a switch is a transport
    // command. Preserve it across the handover, just like Pause or Resume.
    if (pendingSwitch && pendingSwitch.fromId !== ep.id) pendingSwitch.controller.abort();
    if (q?.length) queue = q;
    if (!queue.some((item) => item.id === ep.id)) queue = [ep];
    queueIndex = Math.max(
      0,
      queue.findIndex((item) => item.id === ep.id),
    );
    const same = state.episode?.id === ep.id;
    const previousProgress = same && state.progress < 1 ? state.progress : 0;
    const newSource = !same || !audioEl || state.episode?.audioUrl !== ep.audioUrl;
    const offset =
      Number.isFinite(startAt) && startAt > 0 && startAt < ep.durationSec
        ? startAt
        : previousProgress * ep.durationSec;
    // Calling play() on an already running element need not dispatch
    // another playing event. Keep the current deadline and listen intact.
    if (!newSource && canPause(state)) {
      if (Number.isFinite(startAt) && startAt > 0 && startAt < ep.durationSec)
        this.seek(startAt / ep.durationSec);
      return;
    }
    if (newSource) detach();
    state = {
      episode: ep,
      isPlaying: false,
      progress: ep.durationSec > 0 ? offset / ep.durationSec : 0,
      status: "loading",
      error: null,
      playbackRate: state.playbackRate,
      started: same && state.started,
    };
    // The button owns touch feedback. A second vibration here replaces
    // its pattern and also fires on queue advances and system commands.
    if (!isPreviewAudio(ep.audioUrl)) track("play_intent", { id: ep.id });
    if (typeof window === "undefined" || !ep.audioUrl) {
      failPlayback("Audio is not available for this episode yet.");
      return;
    }
    if (!audioEl) {
      audioEl = new Audio();
      wireAudio(audioEl);
      audioEl.preload = "metadata";
      audioEl.src = ep.audioUrl;
      if (offset) audioEl.currentTime = offset;
    } else if (audioEl.ended || startAt > 0) audioEl.currentTime = offset;
    audioEl.playbackRate = state.playbackRate;
    setMediaSession(ep);
    start(audioEl);
  },
  playAll(list: Episode[]) {
    if (list.length) this.play(list[0], list);
  },
  next() {
    const n = nextInQueue();
    if (n) this.play(n, queue);
  },
  prev() {
    const p = prevInQueue();
    if (p) this.play(p, queue);
  },
  pause() {
    if (!canPause(state)) return;
    markPaused();
    audioEl?.pause();
  },
  resume() {
    if (expirePaused() || !state.episode || canPause(state)) return;
    if (!audioEl || state.status === "error") {
      this.play(state.episode, queue);
      return;
    }
    if (state.status === "ended") {
      audioEl.currentTime = 0;
      state = { ...state, progress: 0 };
    }
    start(audioEl);
  },
  toggle() {
    if (canPause(state)) this.pause();
    else this.resume();
  },
  skip(seconds: number) {
    const audio = audioEl;
    if (!audio || !state.episode || !Number.isFinite(seconds)) return;
    const duration = mediaDuration(audio, state.episode);
    if (duration > 0) this.seek((audio.currentTime + seconds) / duration);
  },
  setPlaybackRate(rate: number) {
    const allowed = [0.75, 1, 1.25, 1.5, 2];
    const next = allowed.includes(rate) ? rate : 1;
    state = { ...state, playbackRate: next };
    if (audioEl) audioEl.playbackRate = next;
    emit();
  },
  seek(p: number) {
    const audio = audioEl;
    if (!audio || !state.episode || !Number.isFinite(p)) return;
    const clamped = Math.max(0, Math.min(1, p));
    const duration = mediaDuration(audio, state.episode);
    if (!(duration > 0)) return;
    audio.currentTime = clamped * duration;
    state = {
      ...state,
      progress: clamped,
      status: state.status === "ended" && clamped < 1 ? "paused" : state.status,
      pausedUntil: canPause(state) ? undefined : pauseExpiry(state.episode),
    };
    if (!canPause(state) && state.started && state.episode)
      saveProgress(state.episode, audio.currentTime);
    emit();
  },
  onComplete(cb: (ep: Episode) => void) {
    completedListeners.add(cb);
    return () => {
      completedListeners.delete(cb);
    };
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
  get() {
    return state;
  },
};

function subscribe(l: () => void) {
  return playerStore.subscribe(l);
}
function getSnapshot() {
  return state;
}
function getServerSnapshot() {
  return state;
}

function controlSnapshot() {
  return controls;
}

export function usePlayerControls() {
  return useSyncExternalStore(subscribe, controlSnapshot, controlSnapshot);
}

export function usePlayer() {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

export function useOnComplete(cb: (ep: Episode) => void) {
  useEffect(() => playerStore.onComplete(cb), [cb]);
}
