import { afterEach, expect, it, vi } from "vitest";
import type { Episode } from "@/data/mockEpisodes";
import { recordDailyListen } from "./daily-listen";
import { RESUME_LIFETIME, resumeSeconds, saveProgress, watchProgress } from "./resume";

const { insert, getSession, probe, select, filter } = vi.hoisted(() => ({
  select: vi.fn(),
  filter: vi.fn(),
  insert: vi.fn(),
  getSession: vi.fn(),
  probe: vi.fn().mockResolvedValue({ error: null }),
}));
vi.mock("./supabase-availability", () => ({ hasClientSupabaseConfig: () => true }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession },
    from: () => ({
      insert: (body: unknown) => ({ abortSignal: (signal: AbortSignal) => insert(body, signal) }),
      select: (...args: unknown[]) => {
        select(...args);
        return {
          eq(column: string, value: unknown) {
            filter(column, value);
            return this;
          },
          limit: (n: number) => ({ abortSignal: (signal: AbortSignal) => probe(n, signal) }),
        };
      },
    }),
  },
}));

const show = {
  id: "edition",
  format: "daily",
  durationSec: 180,
  audioUrl: "https://example.com/show",
} as Episode;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it("ignores anonymous, fixture and legacy playback", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  await recordDailyListen(show);
  await recordDailyListen({ ...show, format: "match" });
  await recordDailyListen({ ...show, audioUrl: "blob:fixture" });
  expect(getSession).toHaveBeenCalledTimes(1);
  expect(insert).not.toHaveBeenCalled();
});

it("retries transient failures, deduplicates playback, and counts the next UTC day", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-18T10:00:00Z"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  getSession.mockResolvedValue({ data: { session: { user: { id: "fan" } } } });
  insert.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ error: null });
  await recordDailyListen(show);
  expect(warn).toHaveBeenCalledOnce();
  await recordDailyListen(show);
  await recordDailyListen(show);
  expect(insert).toHaveBeenCalledTimes(2);
  expect(insert).toHaveBeenCalledWith(
    { variant_id: "edition", user_id: "fan", started_on: "2026-12-18" },
    expect.any(AbortSignal),
  );
  vi.setSystemTime(new Date("2026-12-19T10:00:00Z"));
  await recordDailyListen(show);
  expect(insert).toHaveBeenCalledTimes(3);
});

it("keeps a single playable unfinished show and clears finished or expired progress", () => {
  vi.useFakeTimers();
  let raw: string | null = null;
  vi.stubGlobal("window", {
    localStorage: {
      getItem: () => raw,
      setItem: (_: string, v: string) => {
        raw = v;
      },
      removeItem: () => {
        raw = null;
      },
    },
  });
  saveProgress(show, 22.5);
  expect(resumeSeconds(show)).toBe(22);
  expect(resumeSeconds({ ...show, id: "other" })).toBe(0);
  for (const audioUrl of ["blob:sample", "data:audio/wav,AA", "__fixture_audio__"]) {
    saveProgress({ ...show, id: "preview", audioUrl }, 30);
    expect(resumeSeconds(show)).toBe(22);
    expect(resumeSeconds({ ...show, audioUrl })).toBe(0);
  }
  saveProgress(show, 178);
  expect(resumeSeconds(show)).toBe(0);
  saveProgress(show, 67);
  vi.advanceTimersByTime(7 * 86400000);
  expect(resumeSeconds(show)).toBe(0);
  expect(raw).toBeNull();
  raw = "broken";
  expect(resumeSeconds(show)).toBe(0);
});

it("forgets a saved place on time and rechecks a restored page or a change in another tab", () => {
  vi.useFakeTimers();
  let stored: string | null = null;
  const tab = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: () => stored,
      setItem: (_: string, value: string) => {
        stored = value;
      },
      removeItem: () => {
        stored = null;
      },
    },
  });
  vi.stubGlobal("window", tab);
  vi.stubGlobal("document", new EventTarget());
  const onChange = vi.fn(() => resumeSeconds(show));
  const stop = watchProgress(onChange);
  try {
    saveProgress(show, 45);
    expect(onChange).toHaveLastReturnedWith(45);
    vi.advanceTimersByTime(RESUME_LIFETIME - 1);
    expect(resumeSeconds(show)).toBe(45);
    vi.advanceTimersByTime(1);
    expect(onChange).toHaveLastReturnedWith(0);
    expect(stored).toBeNull();

    stored = JSON.stringify({ id: show.id, at: Date.now(), seconds: 21 });
    tab.dispatchEvent(Object.assign(new Event("storage"), { key: "ft-unfinished-edition" }));
    expect(onChange).toHaveLastReturnedWith(21);
    vi.setSystemTime(Date.now() + 2 * RESUME_LIFETIME);
    tab.dispatchEvent(new Event("pageshow"));
    expect(stored).toBeNull();
    expect(onChange).toHaveLastReturnedWith(0);
  } finally {
    stop();
  }
  onChange.mockClear();
  saveProgress(show, 30);
  tab.dispatchEvent(new Event("pageshow"));
  expect(onChange).not.toHaveBeenCalled();
});

it("avoids inserts into an unmigrated database and suppresses same-day repeat probes", async () => {
  vi.resetModules();
  const fresh = await import("./daily-listen");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  getSession.mockResolvedValue({ data: { session: { user: { id: "fan" } } } });
  probe.mockResolvedValueOnce({ error: { code: "42703" } });
  await fresh.recordDailyListen(show);
  await fresh.recordDailyListen(show);
  expect(insert).not.toHaveBeenCalled();
  expect(probe).toHaveBeenCalledExactlyOnceWith(0, expect.any(AbortSignal));
  expect(warn).toHaveBeenCalledOnce();
});

it("coalesces overlapping playing events and retains each edition across switches", async () => {
  const fan = { id: "switcher" };
  getSession.mockResolvedValue({ data: { session: { user: fan } } });
  insert.mockResolvedValue({ error: null });
  await Promise.all(Array.from({ length: 10 }, () => recordDailyListen(show)));
  await recordDailyListen({ ...show, id: "alternate" });
  await recordDailyListen(show);
  expect(insert).toHaveBeenCalledTimes(2);
  getSession.mockResolvedValue({ data: { session: { user: { id: "another" } } } });
  await recordDailyListen(show);
  expect(insert).toHaveBeenCalledTimes(3);
});

it("does not record a Supabase anonymous session or a fixture", async () => {
  getSession.mockResolvedValue({
    data: { session: { user: { id: "guest", is_anonymous: true } } },
  });
  await recordDailyListen(show);
  getSession.mockResolvedValue({ data: { session: { user: { id: "fan2" } } } });
  await recordDailyListen({ ...show, audioUrl: "__fixture_audio__" });
  await recordDailyListen({ ...show, audioUrl: "DATA:audio/wav;base64,abcd" });
  expect(insert).not.toHaveBeenCalled();
});

it("retries a failed probe without saving a duplicate from another tab", async () => {
  vi.resetModules();
  const fresh = await import("./daily-listen");
  getSession.mockResolvedValue({ data: { session: { user: { id: "tab" } } } });
  probe.mockResolvedValueOnce({ error: { code: "503" } });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  insert.mockResolvedValue({ error: { code: "23505" } });
  await fresh.recordDailyListen(show);
  await fresh.recordDailyListen(show);
  await fresh.recordDailyListen(show);
  expect(warn).toHaveBeenCalledOnce();
  expect(probe).toHaveBeenCalledTimes(2);
  expect(insert).toHaveBeenCalledOnce();
});
it.each(["session", "probe"])(
  "does not move a listen past UTC midnight during the %s read",
  async (stage) => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T23:59:59.900Z"));
    const tomorrow = () => vi.setSystemTime(new Date("2026-12-22T00:00:00.150Z"));
    const fresh = await import("./daily-listen");
    getSession.mockImplementationOnce(async () => {
      if (stage === "session") tomorrow();
      return { data: { session: { user: { id: "crossing" } } } };
    });
    if (stage === "probe")
      probe.mockImplementationOnce(async () => {
        if (stage === "probe") tomorrow();
        return { error: null };
      });
    insert.mockResolvedValue({ error: null });
    await fresh.recordDailyListen(show);
    expect(insert).not.toHaveBeenCalled();
  },
);

it.each(["session", "probe", "insert"])("allows a retry after a stalled %s", async (stage) => {
  vi.resetModules();
  const fresh = await import("./daily-listen");
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const abort = new AbortController();
  const initial = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(abort.signal);
  getSession.mockResolvedValue({ data: { session: { user: { id: "late" } } } });
  insert.mockResolvedValue({ error: null });
  probe.mockResolvedValue({ error: null });
  let blocked!: () => void;
  const waiting = new Promise<void>((resolve) => {
    blocked = resolve;
  });
  const stalled = stage === "session" ? getSession : stage === "probe" ? probe : insert;
  stalled.mockImplementationOnce(() => {
    blocked();
    return new Promise(() => {});
  });
  const first = fresh.recordDailyListen(show);
  await waiting;
  expect(initial).toHaveBeenCalledWith(8000);
  if (stage !== "session") expect(stalled.mock.calls[0][1]).toBe(abort.signal);
  abort.abort();
  await first;
  expect(warning).toHaveBeenCalledOnce();
  await fresh.recordDailyListen(show);
  await fresh.recordDailyListen(show);
  expect(insert).toHaveBeenCalledTimes(stage === "insert" ? 2 : 1);
});

it("uses the zero-row probe to skip the same account's existing UTC start", async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-21T09:30:00Z"));
  const fresh = await import("./daily-listen");
  getSession.mockResolvedValue({ data: { session: { user: { id: "returning" } } } });
  insert.mockResolvedValue({ error: null });
  probe.mockResolvedValueOnce({ count: 1, data: [], error: null });
  await fresh.recordDailyListen(show);
  await fresh.recordDailyListen(show);
  expect(insert).not.toHaveBeenCalled();
  expect(select).toHaveBeenCalledExactlyOnceWith("variant_id,started_on", { count: "exact" });
  expect(probe).toHaveBeenCalledExactlyOnceWith(0, expect.any(AbortSignal));
  expect(filter.mock.calls).toEqual([
    ["variant_id", "edition"],
    ["started_on", "2026-12-21"],
  ]);
  await fresh.recordDailyListen({ ...show, id: "another" });
  vi.setSystemTime(new Date("2026-12-22T09:30:00Z"));
  await fresh.recordDailyListen(show);
  getSession.mockResolvedValue({ data: { session: { user: { id: "switch" } } } });
  await fresh.recordDailyListen(show);
  expect(insert.mock.calls.map(([row]) => row)).toEqual([
    { user_id: "returning", variant_id: "another", started_on: "2026-12-21" },
    { user_id: "returning", variant_id: "edition", started_on: "2026-12-22" },
    { user_id: "switch", variant_id: "edition", started_on: "2026-12-22" },
  ]);
});

it.each([null, 0])("keeps the insert when the first probe has no match (%s)", async (count) => {
  vi.resetModules();
  const fresh = await import("./daily-listen");
  getSession.mockResolvedValue({ data: { session: { user: { id: "first" } } } });
  insert.mockResolvedValue({ error: null });
  probe.mockResolvedValueOnce({ count, data: [], error: null });
  await fresh.recordDailyListen(show);
  expect(insert).toHaveBeenCalledOnce();
});

it.each(["42703", "PGRST204"])(
  "rechecks a missing daily column (%s) on the next UTC day in the same tab",
  async (code) => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T23:59:55Z"));
    const fresh = await import("./daily-listen");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    getSession.mockResolvedValue({ data: { session: { user: { id: "fan" } } } });
    probe.mockResolvedValueOnce({ error: { code } }).mockResolvedValue({ error: null, count: 0 });
    insert.mockResolvedValue({ error: null });
    await fresh.recordDailyListen(show);
    await fresh.recordDailyListen(show);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-12-30T00:00:05Z"));
    await Promise.all([fresh.recordDailyListen(show), fresh.recordDailyListen(show)]);
    await fresh.recordDailyListen(show);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(insert).toHaveBeenCalledExactlyOnceWith(
      { variant_id: "edition", user_id: "fan", started_on: "2026-12-30" },
      expect.any(AbortSignal),
    );
  },
);
