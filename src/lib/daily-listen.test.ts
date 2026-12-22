import { afterEach, expect, it, vi } from "vitest";
import type { Episode } from "@/data/mockEpisodes";
import { recordDailyListen } from "./daily-listen";
import { resumeSeconds, saveProgress } from "./resume";

const { insert, getSession, probe } = vi.hoisted(() => ({
  insert: vi.fn(),
  getSession: vi.fn(),
  probe: vi.fn().mockResolvedValue({ error: null }),
}));
vi.mock("./supabase-availability", () => ({ hasClientSupabaseConfig: () => true }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession }, from: () => ({ insert, select: () => ({ limit: probe }) }) },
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
  expect(insert).toHaveBeenCalledWith({ variant_id: "edition", user_id: "fan" });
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
  saveProgress(show, 178);
  expect(resumeSeconds(show)).toBe(0);
  saveProgress(show, 67);
  vi.advanceTimersByTime(7 * 86400000);
  expect(resumeSeconds(show)).toBe(0);
  expect(raw).toBeNull();
  raw = "broken";
  expect(resumeSeconds(show)).toBe(0);
});

it("avoids inserts into an unmigrated database and probes once per page", async () => {
  vi.resetModules();
  const fresh = await import("./daily-listen");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  getSession.mockResolvedValue({ data: { session: { user: { id: "fan" } } } });
  probe.mockResolvedValueOnce({ error: { code: "42703" } });
  await fresh.recordDailyListen(show);
  await fresh.recordDailyListen(show);
  expect(insert).not.toHaveBeenCalled();
  expect(probe).toHaveBeenCalledExactlyOnceWith(0);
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
