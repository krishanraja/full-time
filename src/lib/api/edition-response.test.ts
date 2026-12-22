import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editionResponse,
  readReporterFeed,
  readToday,
  readVariant,
} from "./edition-response.server";

const sources = vi.hoisted(() => ({
  getPublicToday: vi.fn(),
  getPublicVariant: vi.fn(),
  getReporterFeed: vi.fn(),
}));
vi.mock("./editorial-public.server", () => sources);

const url = "https://example.invalid/api/public/drops/today";
const request = (condition?: string) =>
  new Request(url, condition ? { headers: { "If-None-Match": condition } } : undefined);

describe("checking publication before cache reuse", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("revalidates each representation and never returns 304 for a changed claim", async () => {
    const body = '{"proof":["a"]}';
    const response = editionResponse(request(), body);
    const tag = response.headers.get("ETag")!;
    expect(tag).toMatch(/^W\/".+"$/);
    expect(response.headers.get("Cache-Control")).toBe("private, no-cache, must-revalidate");
    expect(await response.text()).toBe(body);
    for (const match of [tag, tag.slice(2), `"else", ${tag}`, "*"]) {
      const unchanged = editionResponse(request(match), body);
      expect(unchanged.status).toBe(304);
      expect(unchanged.headers.get("ETag")).toBe(tag);
      expect(unchanged.body).toBeNull();
    }
    const revised = editionResponse(request(tag), '{"proof":[]}');
    expect(revised.status).toBe(200);
    expect(revised.headers.get("ETag")).not.toBe(tag);
    expect(await revised.json()).toEqual({ proof: [] });
  });

  it("joins only simultaneous reads for the same day, match, voice and endpoint", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-22T22:59:59Z"));
    sources.getPublicToday.mockImplementation(async (...args) => args);
    sources.getPublicVariant.mockResolvedValue(null);
    const match = readToday("zen", "a");
    expect(readToday("zen", "a")).toBe(match);
    expect(readToday("zen", "b")).not.toBe(match);
    expect(readToday("gaffer", "a")).not.toBe(match);
    expect(readToday("zen")).not.toBe(match);
    expect(readVariant("a", "zen")).not.toBe(match);
    expect(sources.getPublicToday).not.toHaveBeenCalled();
    vi.setSystemTime(new Date("2026-08-22T23:00:00Z"));
    const nextDay = readToday("zen", "a");
    expect(nextDay).not.toBe(match);
    await Promise.all([match, nextDay]);
    expect(sources.getPublicToday).toHaveBeenCalledTimes(5);
    await readToday("zen", "a");
    expect(sources.getPublicToday).toHaveBeenCalledTimes(6);
    expect(sources.getPublicVariant).toHaveBeenCalledTimes(1);
  });

  it.each([
    { surface: "Today", read: () => readToday("zen"), source: sources.getPublicToday },
    {
      surface: "a shared match",
      read: () => readToday("zen", "a"),
      source: sources.getPublicToday,
    },
    {
      surface: "a direct edition",
      read: () => readVariant("a", "zen"),
      source: sources.getPublicVariant,
    },
    { surface: "the feed", read: readReporterFeed, source: sources.getReporterFeed },
  ])(
    "checks $surface again when a hold starts during an earlier read",
    async ({ read, source }) => {
      let started!: () => void;
      const reading = new Promise<void>((resolve) => {
        started = resolve;
      });
      let finish!: () => void;
      source
        .mockImplementationOnce(() => {
          started();
          return new Promise((resolve) => {
            finish = () => resolve("published");
          });
        })
        .mockResolvedValue("withdrawn");

      const first = read();
      await reading;
      const afterHold = read();
      finish();
      await expect(Promise.all([first, afterHold])).resolves.toEqual(["published", "withdrawn"]);
      expect(source).toHaveBeenCalledTimes(2);
    },
  );

  it("discards failed requests before another feed check", async () => {
    sources.getReporterFeed.mockRejectedValueOnce(new Error("outage")).mockResolvedValueOnce([]);
    const reads = await Promise.allSettled([readReporterFeed(), readReporterFeed()]);
    expect(reads.map((read) => read.status)).toEqual(["rejected", "rejected"]);
    expect(await readReporterFeed()).toEqual([]);
    expect(sources.getReporterFeed).toHaveBeenCalledTimes(2);
  });
});
