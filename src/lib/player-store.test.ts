import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Episode } from "@/data/mockEpisodes";

const recordDailyListen = vi.hoisted(() => vi.fn());
vi.mock("./daily-listen", () => ({ recordDailyListen }));

type Listener = { callback: EventListener; once: boolean };

class FakeAudio {
  static rejectNextPlay = false;
  static hold = false;
  static automatic = false;
  static releases: Array<{ play: () => void; reject: () => void }> = [];
  paused = true;
  ended = false;
  static all: FakeAudio[] = [];
  src = "";
  preload = "";
  muted = false;
  playbackRate = 1;
  currentTime = 0;
  duration = 360;
  private listeners = new Map<string, Listener[]>();

  constructor() {
    FakeAudio.all.push(this);
  }

  addEventListener(
    type: string,
    callback: EventListener,
    options?: AddEventListenerOptions | boolean,
  ) {
    const once = typeof options === "object" && Boolean(options.once);
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), { callback, once }]);
  }

  removeEventListener(type: string, callback: EventListener) {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((listener) => listener.callback !== callback),
    );
  }

  emit(type: string) {
    const current = this.listeners.get(type) ?? [];
    for (const listener of current) listener.callback(new Event(type));
    this.listeners.set(
      type,
      current.filter((listener) => !listener.once),
    );
  }

  load() {
    queueMicrotask(() => this.emit("canplay"));
  }

  play() {
    if (FakeAudio.rejectNextPlay) {
      FakeAudio.rejectNextPlay = false;
      return Promise.reject(new Error("fixture load failed"));
    }
    this.paused = false;
    queueMicrotask(() => this.emit("play"));
    if (FakeAudio.hold)
      return new Promise<void>((resolve, reject) => {
        FakeAudio.releases.push({
          play: () => {
            this.emit("playing");
            resolve();
          },
          reject: () => reject(new Error("stale")),
        });
      });
    if (FakeAudio.automatic) queueMicrotask(() => this.emit("playing"));
    return Promise.resolve();
  }

  pause() {
    this.paused = true;
    this.emit("pause");
  }

  removeAttribute(name: string) {
    if (name === "src") this.src = "";
  }
}

const episode = (id: string): Episode => ({
  id,
  title: `Show ${id}`,
  hook: "Checked facts.",
  homeTeam: "Full Time",
  awayTeam: "AI Pundit",
  homeScore: 0,
  awayScore: 0,
  competition: "AI Pundit show",
  durationSec: 360,
  audioUrl: `https://audio.example/${id}.mp3`,
  format: "daily",
});

describe("transactional AI Pundit switching", () => {
  beforeAll(() => {
    vi.stubGlobal("window", {
      setTimeout,
      clearTimeout,
      posthog: { capture: vi.fn() },
    });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("Audio", FakeAudio);
  });

  afterAll(() => vi.unstubAllGlobals());

  it("discards only the confirmed withdrawn daily edition, including buffered and queued controls", async () => {
    const { playerStore } = await import("./player-store");
    const current = episode("withheld");
    playerStore.play(current, [current, episode("unrelated")]);
    await Promise.resolve();
    const buffered = FakeAudio.all.at(-1)!;
    buffered.emit("playing");
    expect(playerStore.withdrawDaily("other")).toBe(false);
    expect(playerStore.get().isPlaying).toBe(true);
    expect(playerStore.withdrawDaily(current.id)).toBe(true);
    expect(buffered.paused).toBe(true);
    buffered.emit("playing");
    buffered.ended = true;
    buffered.emit("ended");
    playerStore.resume();
    playerStore.next();
    expect(playerStore.get()).toMatchObject({ status: "idle", episode: null, isPlaying: false });
    expect(FakeAudio.all.at(-1)).toBe(buffered);
    playerStore.play({ ...current, format: undefined });
    expect(playerStore.withdrawDaily(current.id)).toBe(false);
    playerStore.pause();
  });

  it("releases an unplayed daily preload without discarding a newer play", async () => {
    const { playerStore } = await import("./player-store");
    const silent = episode("silent");
    await playerStore.switchEpisode(silent, { autoplay: false });
    const buffer = FakeAudio.all.at(-1)!;
    expect(buffer.src).toBe(silent.audioUrl);
    expect(playerStore.discardUnplayedDaily(silent)).toBe(true);
    expect(buffer.src).toBe("");
    playerStore.resume();
    expect(playerStore.get()).toMatchObject({ episode: null, status: "idle" });

    const requested = episode("requested");
    playerStore.play(requested);
    expect(playerStore.discardUnplayedDaily(requested)).toBe(false);
    playerStore.pause();
    expect(playerStore.discardUnplayedDaily(silent)).toBe(false);
    expect(playerStore.discardUnplayedDaily(requested)).toBe(true);
    const played = episode("spoken");
    playerStore.play(played);
    await Promise.resolve();
    FakeAudio.all.at(-1)!.emit("playing");
    playerStore.pause();
    expect(playerStore.discardUnplayedDaily(played)).toBe(false);
    expect(playerStore.get()).toMatchObject({ status: "paused", started: true, episode: played });
    playerStore.withdrawDaily(played.id);
  });

  it("clears a held archive upload without stopping a newer upload with the same ID", async () => {
    const { playerStore } = await import("./player-store");
    const old: Episode = { ...episode("recap"), format: "match" };
    const next = { ...old, audioUrl: "https://audio.example/replacement.mp3" };
    playerStore.play(old);
    await Promise.resolve();
    playerStore.play(next);
    await Promise.resolve();
    const buffered = FakeAudio.all.at(-1)!;
    buffered.emit("playing");
    expect(playerStore.withdrawArchive(old)).toBe(false);
    expect(playerStore.get().isPlaying).toBe(true);
    expect(playerStore.withdrawArchive(next)).toBe(true);
    expect(buffered.paused).toBe(true);
    buffered.emit("playing");
    playerStore.resume();
    expect(playerStore.get()).toMatchObject({ status: "idle", episode: null, isPlaying: false });
    const daily = episode("recap");
    playerStore.play(daily);
    await Promise.resolve();
    expect(playerStore.withdrawArchive(daily)).toBe(false);
    playerStore.pause();
  });

  it("keeps the old playable show when the candidate fails, then commits only after success", async () => {
    const { playerStore } = await import("./player-store");
    const oldShow = episode("old");
    const newShow = episode("new");
    playerStore.play(oldShow, [oldShow]);
    await Promise.resolve();
    expect(playerStore.get().episode?.id).toBe("old");
    FakeAudio.all.at(-1)!.emit("playing");

    FakeAudio.rejectNextPlay = true;
    await expect(playerStore.switchEpisode(newShow, { autoplay: true })).rejects.toThrow(
      "fixture load failed",
    );
    expect(playerStore.get().episode?.id).toBe("old");
    expect(playerStore.get().isPlaying).toBe(true);

    await playerStore.switchEpisode(newShow, { autoplay: false });
    expect(playerStore.get()).toMatchObject({
      episode: { id: "new" },
      isPlaying: false,
      progress: 0,
      status: "paused",
    });
  });

  it("shows a show that resumes after buffering as playing, so it can be paused", async () => {
    // A browser fires "play" once, then "waiting" while it buffers and
    // "playing" when sound starts. Without "playing" the button kept showing
    // Play and LOADING over a show that was audibly playing, and a tap could
    // not pause it.
    const { playerStore } = await import("./player-store");
    const show = episode("buffering");
    playerStore.play(show, [show]);
    await Promise.resolve();
    const audio = FakeAudio.all.filter((item) => item.src === show.audioUrl).at(-1)!;
    audio.emit("waiting");
    expect(playerStore.get()).toMatchObject({ isPlaying: false, status: "loading" });
    audio.emit("playing");
    expect(playerStore.get()).toMatchObject({ isPlaying: true, status: "playing" });
  });

  it("resumes at a bookmark and waits for playing before recording", async () => {
    const { playerStore } = await import("./player-store");
    recordDailyListen.mockClear();
    const show = episode("bookmarked");
    playerStore.play(show, [show], 74);
    await Promise.resolve();
    const audio = FakeAudio.all.at(-1)!;
    expect(audio.currentTime).toBe(74);
    expect(recordDailyListen).not.toHaveBeenCalled();
    audio.emit("playing");
    expect(recordDailyListen).toHaveBeenCalledWith(show);
    const next = episode("next");
    await playerStore.switchEpisode(next, { autoplay: true });
    expect(recordDailyListen).toHaveBeenCalledTimes(1);
    FakeAudio.all.at(-1)!.emit("playing");
    expect(recordDailyListen).toHaveBeenCalledWith(next);
    audio.emit("playing");
    expect(recordDailyListen).toHaveBeenCalledTimes(2);
  });
});

describe("playback intent, media and navigation", () => {
  beforeAll(() => {
    vi.stubGlobal("window", { setTimeout, clearTimeout, posthog: { capture: vi.fn() } });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("Audio", FakeAudio);
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it("can cancel a pending start, including its late promise and media events", async () => {
    const { playerStore } = await import("./player-store");
    const show = episode("new-attempt");
    FakeAudio.hold = true;
    recordDailyListen.mockClear();
    playerStore.play(show);
    await Promise.resolve();
    const a = FakeAudio.all.at(-1)!;
    expect(playerStore.get()).toMatchObject({
      status: "loading",
      started: false,
      isPlaying: false,
    });
    a.emit("waiting");
    playerStore.toggle();
    expect(playerStore.get().status).toBe("paused");
    expect(a.paused).toBe(true);
    FakeAudio.releases.pop()!.reject();
    a.emit("playing");
    a.emit("waiting");
    await Promise.resolve();
    expect(playerStore.get().status).toBe("paused");
    expect(recordDailyListen).not.toHaveBeenCalled();
    FakeAudio.hold = false;
  });
  it("does not let an older rejected play or late event break a newer show", async () => {
    const { playerStore } = await import("./player-store");
    FakeAudio.hold = true;
    playerStore.play(episode("older"));
    const older = FakeAudio.all.at(-1)!;
    FakeAudio.hold = false;
    playerStore.play(episode("newer"));
    FakeAudio.all.at(-1)!.emit("playing");
    FakeAudio.releases.pop()!.reject();
    older.emit("error");
    older.emit("ended");
    await Promise.resolve();
    expect(playerStore.get()).toMatchObject({ status: "playing", episode: { id: "newer" } });
  });
  it("opens a fresh media source on retry after a network failure", async () => {
    const { playerStore } = await import("./player-store");
    const show = episode("retry");
    playerStore.play(show);
    const old = FakeAudio.all.at(-1)!;
    old.emit("error");
    expect(playerStore.get().status).toBe("error");
    playerStore.toggle();
    const fresh = FakeAudio.all.at(-1)!;
    expect(fresh).not.toBe(old);
    expect(fresh.src).toBe(show.audioUrl);
    fresh.emit("playing");
    expect(playerStore.get().status).toBe("playing");
  });
  it.each([false, true])(
    "accepts the visible first Play during a silent preload (pause %s)",
    async (pause) => {
      const { playerStore } = await import("./player-store");
      const visible = episode(`visible-before-first-play-${pause}`);
      const requested = episode(`requested-before-first-play-${pause}`);
      const change = playerStore.switchEpisode(requested, { autoplay: false, fromId: visible.id });
      const candidate = FakeAudio.all.at(-1)!;
      playerStore.play(visible, [visible]);
      const current = FakeAudio.all.at(-1)!;
      current.emit("playing");
      expect(playerStore.get().episode?.id).toBe(visible.id);
      if (pause) playerStore.pause();
      await change;
      expect(current.paused).toBe(true);
      expect(candidate.paused).toBe(pause);
      expect(playerStore.get().episode?.id).toBe(requested.id);
      if (!pause) {
        candidate.emit("playing");
        expect(playerStore.get().isPlaying).toBe(true);
      }
    },
  );

  it("still cancels the preload for an unrelated player request", async () => {
    const { playerStore } = await import("./player-store");
    const change = playerStore.switchEpisode(episode("pending"), {
      autoplay: false,
      fromId: "visible",
    });
    playerStore.play(episode("unrelated"));
    await expect(change).rejects.toMatchObject({ name: "AbortError" });
    expect(playerStore.get().episode?.id).toBe("unrelated");
  });

  it("keeps pause authoritative while a muted candidate loads", async () => {
    const { playerStore } = await import("./player-store");
    const prior = episode("previous");
    playerStore.play(prior);
    FakeAudio.all.at(-1)!.emit("playing");
    const next = episode("paused-on-switch");
    recordDailyListen.mockClear();
    FakeAudio.hold = true;
    const change = playerStore.switchEpisode(next, { autoplay: true });
    const candidate = FakeAudio.all.at(-1)!;
    expect(candidate.muted).toBe(true);
    playerStore.toggle();
    FakeAudio.releases.pop()!.play();
    await change;
    expect(candidate.paused).toBe(true);
    expect(playerStore.get()).toMatchObject({
      status: "paused",
      started: false,
      episode: { id: next.id },
    });
    expect(recordDailyListen).not.toHaveBeenCalled();
    FakeAudio.hold = false;
  });
  it("discards a pending candidate when the route is left", async () => {
    const { playerStore } = await import("./player-store");
    const old = episode("still-current");
    playerStore.play(old);
    FakeAudio.all.at(-1)!.emit("playing");
    FakeAudio.hold = true;
    const controller = new AbortController();
    const change = playerStore.switchEpisode(episode("removed"), {
      autoplay: true,
      signal: controller.signal,
    });
    const candidate = FakeAudio.all.at(-1)!;
    controller.abort();
    FakeAudio.releases.pop()!.play();
    await expect(change).rejects.toThrow();
    expect(candidate.paused).toBe(true);
    expect(playerStore.get()).toMatchObject({ status: "playing", episode: { id: old.id } });
    FakeAudio.hold = false;
  });
  it("times out a silent startup once and suppresses late sound", async () => {
    const { playerStore } = await import("./player-store");
    vi.useFakeTimers();
    vi.stubGlobal("window", { setTimeout, clearTimeout, posthog: { capture: vi.fn() } });
    FakeAudio.hold = true;
    recordDailyListen.mockClear();
    playerStore.play(episode("silent"));
    const media = FakeAudio.all.at(-1)!;
    await vi.advanceTimersByTimeAsync(15_010);
    expect(playerStore.get()).toMatchObject({ status: "error", started: false });
    expect(media.paused).toBe(true);
    FakeAudio.releases.pop()!.play();
    expect(recordDailyListen).not.toHaveBeenCalled();
    FakeAudio.hold = false;
    vi.useRealTimers();
  });

  it("does not turn an identical repeated play into a silent loading timeout", async () => {
    const { playerStore } = await import("./player-store");
    const show = episode("repeat");
    playerStore.play(show);
    const media = FakeAudio.all.at(-1)!;
    media.emit("playing");
    recordDailyListen.mockClear();
    media.currentTime = 92;
    playerStore.play(show);
    expect(playerStore.get().status).toBe("playing");
    expect(media.currentTime).toBe(92);
    expect(recordDailyListen).not.toHaveBeenCalled();
  });

  it("respects idempotent media-session commands even with partial browser support", async () => {
    const { playerStore } = await import("./player-store");
    const commands = new Map<string, () => void>();
    vi.stubGlobal("navigator", {
      mediaSession: {
        setActionHandler: (name: string, f: () => void) => {
          if (name === "nexttrack") throw new Error("unsupported");
          commands.set(name, f);
        },
      },
    });
    playerStore.play(episode("hardware"));
    const media = FakeAudio.all.at(-1)!;
    commands.get("pause")!();
    commands.get("pause")!();
    expect(media.paused).toBe(true);
    expect(playerStore.get().status).toBe("paused");
    commands.get("play")!();
    commands.get("play")!();
    expect(playerStore.get().status).toBe("loading");
    recordDailyListen.mockClear();
    media.emit("playing");
    media.emit("waiting");
    media.emit("playing");
    expect(recordDailyListen).toHaveBeenCalledTimes(1);
    expect(commands.get("previoustrack")).toBeDefined();
    commands.get("seekforward")!();
    expect(media.currentTime).toBe(15);
    commands.get("seekbackward")!();
    expect(media.currentTime).toBe(0);
  });

  it("uses the known show length to skip while audio metadata is loading", async () => {
    const { playerStore } = await import("./player-store");
    playerStore.play(episode("preload"), [], 20);
    const media = FakeAudio.all.at(-1)!;
    media.duration = NaN;
    playerStore.skip(15);
    expect(media.currentTime).toBe(35);
    playerStore.skip(-15);
    expect(media.currentTime).toBe(20);
    playerStore.skip(Infinity);
    expect(media.currentTime).toBe(20);
    media.duration = 180;
    playerStore.skip(15);
    expect(playerStore.get().progress).toBeCloseTo(35 / 180);
  });

  it("does not renew the previous bookmark by silently replacing paused audio", async () => {
    const { playerStore } = await import("./player-store");
    const { resumeSeconds } = await import("./resume");
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      posthog: { capture: vi.fn() },
    });
    vi.useFakeTimers();
    try {
      const old = episode("paused-for-a-week");
      playerStore.play(old);
      const audio = FakeAudio.all.at(-1)!;
      audio.emit("playing");
      audio.currentTime = 45;
      playerStore.pause();
      expect(resumeSeconds(old)).toBe(45);
      vi.advanceTimersByTime(7 * 86400000);
      await playerStore.switchEpisode(episode("other-after-week"), { autoplay: false });
      expect(resumeSeconds(old)).toBe(0);
      expect(storage.size).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retains a paused seek, ignores invalid seeks and clears a completed bookmark", async () => {
    const { playerStore } = await import("./player-store");
    const { resumeSeconds } = await import("./resume");
    const storage = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (key: string) => storage.get(key),
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key),
      },
      posthog: { capture: vi.fn() },
    });
    const show = episode("return");
    playerStore.play(show);
    const media = FakeAudio.all.at(-1)!;
    media.emit("playing");
    playerStore.pause();
    playerStore.seek(0.25);
    playerStore.seek(NaN);
    expect(resumeSeconds(show)).toBe(90);
    expect(media.currentTime).toBe(90);
    playerStore.resume();
    media.emit("playing");
    media.currentTime = 360;
    media.ended = true;
    media.emit("ended");
    expect(resumeSeconds(show)).toBe(0);
    expect(playerStore.get().status).toBe("ended");
    playerStore.toggle();
    expect(media.currentTime).toBe(0);
    media.ended = false;
    media.emit("playing");
    media.emit("ended"); // queued event from the previous playback
    expect(playerStore.get().status).toBe("playing");
  });

  it("advances a queue once, ignores old completions and keeps the selected rate", async () => {
    const { playerStore } = await import("./player-store");
    const first = episode("queue-1");
    const last = episode("queue-2");
    const complete = vi.fn();
    const remove = playerStore.onComplete(complete);
    playerStore.playAll([first, last]);
    playerStore.setPlaybackRate(1.5);
    const older = FakeAudio.all.at(-1)!;
    older.emit("playing");
    older.ended = true;
    older.emit("ended");
    older.emit("ended");
    const current = FakeAudio.all.at(-1)!;
    current.emit("playing");
    expect(current.playbackRate).toBe(1.5);
    expect(complete).toHaveBeenCalledExactlyOnceWith(first);
    expect(playerStore.get().episode?.id).toBe(last.id);
    current.ended = true;
    current.emit("ended");
    current.emit("ended");
    expect(complete).toHaveBeenCalledTimes(2);
    playerStore.setPlaybackRate(NaN);
    expect(current.playbackRate).toBe(1);
    remove();
  });

  it("times out a muted replacement without disturbing the active audio", async () => {
    const { playerStore } = await import("./player-store");
    vi.useFakeTimers();
    const first = episode("timeout-original");
    playerStore.play(first);
    const old = FakeAudio.all.at(-1)!;
    old.emit("playing");
    FakeAudio.hold = true;
    recordDailyListen.mockClear();
    const switchShow = playerStore.switchEpisode(episode("timeout-candidate"), { autoplay: true });
    const assertion = expect(switchShow).rejects.toThrow("too long");
    await vi.advanceTimersByTimeAsync(15_001);
    await assertion;
    const candidate = FakeAudio.all.at(-1)!;
    expect(candidate.paused).toBe(true);
    expect(old.paused).toBe(false);
    FakeAudio.releases.pop()!.play();
    await Promise.resolve();
    expect(playerStore.get()).toMatchObject({ episode: { id: first.id }, status: "playing" });
    expect(recordDailyListen).not.toHaveBeenCalled();
    FakeAudio.hold = false;
    vi.useRealTimers();
  });
});

describe("audible Pundit changes and media controls", () => {
  const capture = vi.fn();
  const switches = () =>
    capture.mock.calls
      .filter(([event]) => event === "pundit_switch_committed")
      .map(([, props]) => props);
  function daily(id: string, coverSeed: string, punditId: Episode["punditId"]): Episode {
    return { ...episode(id), coverSeed, punditId };
  }
  beforeAll(() => {
    vi.stubGlobal("window", {
      setTimeout,
      clearTimeout,
      posthog: { capture },
      // Events are only sent for a listener who has said yes to analytics.
      localStorage: {
        getItem: (key: string) => (key === "full-time:analytics-consent" ? "yes" : null),
        setItem: () => {},
        removeItem: () => {},
      },
    });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("Audio", FakeAudio);
  });
  afterAll(() => vi.unstubAllGlobals());

  it.each(["blob:synthetic", " data:audio/wav,AA", "__fixture_audio__"])(
    "keeps the %s rehearsal out of every playback measure",
    async (audioUrl) => {
      vi.resetModules();
      const { playerStore } = await import("./player-store");
      const item = { ...episode("local"), audioUrl };
      capture.mockClear();
      recordDailyListen.mockClear();
      playerStore.play(item);
      const media = FakeAudio.all.at(-1)!;
      media.emit("playing");
      media.ended = true;
      media.emit("ended");
      expect(playerStore.get().status).toBe("ended");
      playerStore.play({ ...item, id: "local-error" });
      FakeAudio.all.at(-1)!.emit("error");
      expect(playerStore.get().status).toBe("error");
      expect(recordDailyListen).not.toHaveBeenCalled();
      expect(capture).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["paused", true],
    ["seek", false],
    ["skip after full pass", false],
    ["resume from bookmark", false],
    ["muted", false],
    ["volume zero", false],
    ["unavailable", false],
    ["gap", false],
    ["bad range", false],
  ] as const)("separates an end from full playback (%s)", async (condition, fullPlayback) => {
    vi.resetModules();
    const { playerStore } = await import("./player-store");
    const show = episode("end");
    capture.mockClear();
    playerStore.play(show, undefined, condition === "resume from bookmark" ? 40 : 0);
    const media = FakeAudio.all.at(-1)!;
    if (condition !== "unavailable") {
      Object.assign(media, {
        played: {
          length: condition === "gap" ? 2 : 1,
          start: () => {
            if (condition === "bad range") throw new Error("media detached");
            return 0;
          },
          end: () => media.duration,
        },
      });
    }
    media.emit("playing");
    if (condition === "paused") {
      media.pause();
      playerStore.resume();
      media.emit("playing");
    } else if (condition === "muted" || condition === "volume zero") {
      media.muted = condition === "muted";
      Object.assign(media, { volume: media.muted ? 1 : 0 });
      media.emit("volumechange");
      media.muted = false;
      Object.assign(media, { volume: 1 });
      media.emit("volumechange");
    } else if (condition === "skip after full pass") {
      media.ended = true;
      media.emit("ended");
      expect(capture).toHaveBeenCalledWith("listen_completed", { id: show.id, fullPlayback: true });
      capture.mockClear();
      playerStore.resume();
      media.ended = false;
      media.emit("playing");
    }
    if (condition === "seek" || condition === "skip after full pass") {
      playerStore.seek(0.99);
      media.emit("seeking");
    }
    media.currentTime = media.duration;
    media.ended = true;
    media.emit("ended");
    media.emit("ended");
    expect(playerStore.get().status).toBe("ended");
    expect(capture.mock.calls.filter(([name]) => name === "listen_completed")).toEqual([
      ["listen_completed", { id: show.id, fullPlayback }],
    ]);
  });

  it("measures a different voice on this match only after both have played", async () => {
    vi.resetModules();
    const { playerStore } = await import("./player-store");
    recordDailyListen.mockClear();
    const a = daily("first", "one", "zen");
    const b = daily("second", "one", "stats");
    const c = daily("third", "two", "stats");
    const d = daily("fourth", "two", "gaffer");
    await playerStore.switchEpisode(a, { autoplay: false });
    expect(switches()).toEqual([]);
    playerStore.resume();
    FakeAudio.all.at(-1)!.emit("playing");
    playerStore.pause();
    await playerStore.switchEpisode(b, { autoplay: false });
    expect(switches()).toEqual([]);
    playerStore.resume();
    const media = FakeAudio.all.at(-1)!;
    media.emit("playing");
    media.emit("waiting");
    media.emit("playing");
    expect(switches()).toEqual([
      expect.objectContaining({
        id: b.id,
        autoplay: false,
        dropId: "one",
        punditId: "stats",
        previousPunditId: "zen",
        verified: true,
      }),
    ]);
    await playerStore.switchEpisode(c, { autoplay: true });
    FakeAudio.all.at(-1)!.emit("playing");
    expect(switches()).toHaveLength(1);
    await playerStore.switchEpisode(d, { autoplay: true });
    expect(switches()).toHaveLength(1);
    const last = FakeAudio.all.at(-1)!;
    last.currentTime = 0.2;
    last.emit("timeupdate");
    expect(switches()).toHaveLength(2);
    expect(switches().at(-1)).toMatchObject({
      id: d.id,
      autoplay: true,
      dropId: "two",
      previousPunditId: "stats",
    });
    expect(recordDailyListen).toHaveBeenCalledTimes(4);
    playerStore.pause();
  });

  it("reflects a native play after a native pause without counting buffering", async () => {
    vi.resetModules();
    const { playerStore } = await import("./player-store");
    recordDailyListen.mockClear();
    playerStore.play(episode("native"));
    const audio = FakeAudio.all.at(-1)!;
    await Promise.resolve();
    audio.emit("playing");
    audio.pause();
    expect(playerStore.get().status).toBe("paused");
    await audio.play();
    expect(playerStore.get().status).toBe("loading");
    audio.emit("playing");
    audio.emit("waiting");
    audio.emit("playing");
    expect(playerStore.get().status).toBe("playing");
    expect(recordDailyListen).toHaveBeenCalledTimes(2);
    playerStore.pause();
  });

  it("tracks a native replay of an ended element until the listener pauses it", async () => {
    vi.resetModules();
    const { playerStore } = await import("./player-store");
    playerStore.play(episode("replay"));
    const audio = FakeAudio.all.at(-1)!;
    await Promise.resolve();
    audio.emit("playing");
    audio.ended = true;
    audio.emit("ended");
    expect(playerStore.get().status).toBe("ended");
    recordDailyListen.mockClear();
    audio.ended = false;
    await audio.play();
    audio.emit("playing");
    audio.emit("playing");
    expect(playerStore.get().status).toBe("playing");
    expect(recordDailyListen).toHaveBeenCalledTimes(1);
    playerStore.pause();
    expect(audio.paused).toBe(true);
  });

  it("leaves a cancelled muted handover and delayed events uncounted", async () => {
    vi.resetModules();
    const { playerStore } = await import("./player-store");
    playerStore.play(daily("prior", "same", "romantic"));
    FakeAudio.all.at(-1)!.emit("playing");
    recordDailyListen.mockClear();
    capture.mockClear();
    await playerStore.switchEpisode(daily("cancel", "same", "banter"), { autoplay: true });
    const media = FakeAudio.all.at(-1)!;
    playerStore.pause();
    media.emit("play");
    media.emit("playing");
    media.currentTime = 0.3;
    media.emit("timeupdate");
    expect(recordDailyListen).not.toHaveBeenCalled();
    expect(switches()).toEqual([]);
    expect(playerStore.get().status).toBe("paused");
  });
});
