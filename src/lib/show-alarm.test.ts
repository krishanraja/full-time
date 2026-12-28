import { describe, expect, it } from "vitest";
import {
  assess,
  checkShow,
  checkPublicAudio,
  datesAfter,
  latestShowDate,
  report,
} from "../../scripts/check-show-is-current.mjs";

const CLUBS = ["Arsenal", "Coventry City"];
/** A full official calendar: `finals` played, the rest of the 380 still to come. */
const calendar = (finals: string[], season = "2026", rest = "2027-05-01") => ({
  pagination: { _next: null },
  data: Array.from({ length: 380 }, (_, index) => ({
    matchId: String(index + 1 + (Number(season) - 2026) * 1000),
    competitionId: "8",
    season,
    resultType: "NormalResult",
    period: finals[index] ? "FullTime" : "PreMatch",
    kickoff: `${finals[index] ?? rest} 15:00:00`,
    kickoffTimezone: finals[index] ? "GMT" : "BST",
    kickoffTimezoneString: "Europe/London",
    homeTeam: { id: "3", name: CLUBS[0], score: 1 },
    awayTeam: { id: "9", name: CLUBS[1], score: 0 },
  })),
});
const dropId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const variant = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  drop_id: dropId,
  pundit_id: "zen",
  audio_url: `https://hzadscrqmyilbisexvyz.supabase.co/storage/v1/object/public/episodes/pundits/${dropId}/zen/0123456789abcdef01234567.mp3`,
  audio_duration_sec: 136,
  audio_bytes: 9000,
  published_at: "2026-12-21T18:00:00Z",
};
const payload = (date: string) => ({
  matches: [{ dropId, coverageDate: date, pundits: ["zen"] }],
  latest: { coverageDate: date, variant: { ...variant, published_at: date + "T18:00:00Z" } },
});
const check = (latest: string, finals: string[], now = "2026-12-22T09:47:00Z") => {
  const asked: string[] = [];
  return checkShow({
    now: new Date(now),
    origin: "https://fulltime.fm",
    req: async (url) => {
      asked.push(url);
      return url.startsWith("https://fulltime.fm/") ? payload(latest) : calendar(finals);
    },
  }).then((result) => ({ ...result, asked }));
};

describe("the alarm for a missing show", () => {
  it("goes red when match days pass and no show follows", async () => {
    const result = await check("2026-10-19", ["2026-12-19", "2026-12-20", "2026-12-20"]);
    expect(result.ok).toBe(false);
    expect(result.missed).toEqual(["2026-12-19", "2026-12-20"]);
    expect(report(result)).toContain("No show for 2 Premier League match days since 2026-10-19");
  });

  it("stays green for one withheld show", async () => {
    const result = await check("2026-12-19", ["2026-12-19", "2026-12-20"]);
    expect(result).toMatchObject({ ok: true, missed: ["2026-12-20"] });
  });

  it("stays green when no match has been played since the newest show", async () => {
    const result = await check("2026-12-01", ["2026-12-01"]);
    expect(result).toMatchObject({ ok: true, missed: [] });
  });

  it("does not count a match played today, whose show is not due yet", async () => {
    const result = await check("2026-12-19", ["2026-12-20", "2026-12-22"], "2026-12-22T18:00:00Z");
    expect(result.missed).toEqual(["2026-12-20"]);
  });

  it("does not ask the league when yesterday already has a show", async () => {
    const result = await check("2026-12-21", ["2026-12-21"]);
    expect(result.ok).toBe(true);
    expect(result.asked).toHaveLength(1);
  });

  it("refuses to guess when the public API lists nothing", () => {
    expect(() => latestShowDate({ matches: [] })).toThrow(/no match with a show/);
    expect(() => latestShowDate(null)).toThrow();
  });

  it("reads both seasons over the summer of 2027 without an edit", async () => {
    const asked: string[] = [];
    const newSeason = calendar(["2027-08-14", "2027-08-15"], "2027", "2028-05-01");
    for (const row of newSeason.data.slice(0, 2)) row.kickoffTimezone = "BST";
    const result = await checkShow({
      now: new Date("2027-08-16T09:47:00Z"),
      origin: "https://fulltime.fm",
      req: async (url) => {
        if (url.startsWith("https://fulltime.fm/")) return payload("2027-05-24");
        asked.push(new URL(url).searchParams.get("season")!);
        return asked.at(-1) === "2027" ? newSeason : calendar([]);
      },
    });
    expect(asked).toEqual(["2026", "2027"]);
    expect(result).toMatchObject({ ok: false, missed: ["2027-08-14", "2027-08-15"] });
  });

  it("refuses a future show that would hide the outage", async () => {
    await expect(check("2026-12-23", [])).rejects.toThrow(/future/);
  });

  it("rejects an impossible calendar date", async () => {
    await expect(check("2026-11-31", [])).rejects.toThrow(/invalid/i);
  });

  it("uses the completed London day after midnight in summer", async () => {
    const result = await check("2026-08-21", [], "2026-08-21T23:30:00Z");
    expect(result.ok).toBe(true);
  });

  it("rejects an incomplete local day even when the timestamp has passed", async () => {
    await expect(check("2026-12-22", [], "2026-12-22T23:15:00Z")).rejects.toThrow(/completed/);
  });
  it("crosses a month end", () => {
    expect(datesAfter("2026-11-29", "2026-12-01")).toEqual(["2026-11-30", "2026-12-01"]);
    expect(assess({ latest: "2026-12-01", finals: [{ date: "2026-11-30" }] }).missed).toEqual([]);
  });
});

describe("the alarm verifies the newest edition", () => {
  const run = (body: unknown, official: unknown = calendar([])) =>
    checkShow({
      now: new Date("2026-12-22T09:47:00Z"),
      origin: "https://fulltime.fm",
      req: async (url) => (url.startsWith("https://fulltime.fm/") ? body : official),
    });
  const healthy = payload("2026-12-21");
  it("accepts the published variant as well as the fallback edition", async () => {
    expect(
      await run({ ...healthy, variant, latest: null, coverageDate: "2026-12-21" }),
    ).toMatchObject({ ok: true, missed: [] });
  });
  it.each([
    { ...healthy, latest: null },
    { ...healthy, latest: { ...healthy.latest, coverageDate: "2026-12-20" } },
    ...[
      { published_at: "2026-08-01T06:00:00Z" },
      { published_at: "2026-12-21" },
      { audio_url: "" },
      { published_at: "2026-12-25T05:00:00Z" },
      { audio_url: "__fixture_audio__" },
      { audio_duration_sec: 0 },
      { drop_id: "other" },
      { pundit_id: "stats" },
    ].map((patch) => ({
      ...healthy,
      latest: { ...healthy.latest, variant: { ...variant, ...patch } },
    })),
  ])("rejects a list with no usable matching edition %#", async (body) => {
    await expect(run(body)).rejects.toThrow(/edition/i);
  });
  it("does not silently drop malformed dates", async () => {
    await expect(
      run({ ...healthy, matches: [...healthy.matches, { coverageDate: "unknown" }] }),
    ).rejects.toThrow(/date/i);
  });
  it("refuses unsupported seasons and bounds date expansion", async () => {
    await expect(run(payload("2025-05-01"))).rejects.toThrow(/season/);
    expect(() => datesAfter("0001-01-01", "2026-12-22")).toThrow(/range/);
  });
  it.each(["2026-06-30", "2026-12-22", "2026-12-23", "2027-07-01", "2030-12-21"])(
    "validates a final dated %s before filtering to match days already due",
    async (date) => {
      await expect(run(payload("2026-12-19"), calendar(["2026-12-20", date]))).rejects.toThrow(
        /official.*(future|season)/i,
      );
    },
  );
  it("rejects a wrong offset that moves a future kickoff into the past", async () => {
    const official = calendar(["2026-12-22"]);
    Object.assign(official.data[0], { kickoff: "2026-12-22 10:00:00", kickoffTimezone: "BST" });
    await expect(run(payload("2026-12-19"), official)).rejects.toThrow(/official.*kickoff/i);
  });
  it("validates the London clock for a result played today in summer", async () => {
    const official = calendar(["2026-08-23"]);
    official.data[0].kickoffTimezone = "BST";
    await expect(
      checkShow({
        now: new Date("2026-08-23T16:00:00Z"),
        origin: "https://fulltime.fm",
        req: async (url) =>
          url.startsWith("https://fulltime.fm/") ? payload("2026-08-21") : official,
      }),
    ).resolves.toMatchObject({ ok: true, missed: [] });
  });
  it("rejects a final without an interpretable London date", async () => {
    const official = calendar(["2026-12-21"]);
    official.data[0].kickoff = "";
    await expect(run(payload("2026-12-20"), official)).rejects.toThrow(/official/i);
  });
  it("refuses to guess that an unrecognised period is a rest day", async () => {
    const official = calendar(["2026-12-21"]);
    official.data[0].period = "unknown";
    await expect(run(payload("2026-12-20"), official)).rejects.toThrow(/calendar/);
  });
  it.each(["PreMatch", "FirstHalf", "HalfTime", "SecondHalf", "Suspended", "Abandoned"])(
    "treats an elapsed %s as unknown coverage",
    async (period) => {
      const official = calendar(["2026-12-21"]);
      official.data[0].period = period;
      await expect(run(payload("2026-12-20"), official)).rejects.toThrow(/unresolved.*2026-12-21/i);
    },
  );
  it.each(["Postponed", "Cancelled"])("respects a confirmed %s", async (period) => {
    const official = calendar(["2026-12-21"]);
    official.data[0].period = period;
    expect(await run(payload("2026-12-20"), official)).toMatchObject({ ok: true, missed: [] });
  });
  it.each(["", "2026-12-32 10:00:00", "2026-12-21 90:00:00", "2030-12-21 10:00:00"])(
    "refuses an uninterpretable scheduled date %#",
    async (kickoff) => {
      const official = calendar([]);
      official.data[1].kickoff = kickoff;
      await expect(run(payload("2026-12-20"), official)).rejects.toThrow(/calendar|date/);
    },
  );
  it("keeps today and earlier covered dates outside the gap", async () => {
    const official = calendar(["2026-12-19", "2026-12-22"]);
    official.data[0].period = "PreMatch";
    official.data[1].period = "FirstHalf";
    expect(await run(payload("2026-12-20"), official)).toMatchObject({ ok: true, missed: [] });
  });
  it("does not let an unresolved day mask two known missed days", async () => {
    const official = calendar(["2026-12-19", "2026-12-20", "2026-12-21"]);
    official.data[2].period = "SecondHalf";
    expect(await run(payload("2026-12-18"), official)).toMatchObject({
      ok: false,
      missed: ["2026-12-19", "2026-12-20"],
    });
  });
  it("fails a duplicate calendar row even if the ID changes type", async () => {
    const official = calendar(["2026-12-21"]);
    Object.assign(official.data[1], { matchId: 1 });
    await expect(run(payload("2026-12-20"), official)).rejects.toThrow(/calendar/);
  });
});

describe("bounded audio readback", () => {
  const sample = (size = 32) => {
    const result = new Uint8Array(size);
    result.set([73, 68, 51]);
    return result;
  };
  const partial = (size = 32, range = "bytes 0-31/9000", length?: string) =>
    new Response(sample(size), {
      status: 206,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Range": range,
        ...(length === undefined ? {} : { "Content-Length": length }),
      },
    });
  const bytes = () => partial();

  it.each([
    () => partial(3),
    () => partial(31, "bytes 0-30/9000", "31"),
    () => partial(33),
    () => partial(32, "bytes 0-9999/9000"),
    () => partial(32, "bytes 1-32/9000"),
    () => partial(32, "bytes 0-31/9000", "3"),
    () => partial(32, "bytes 0-31/9000", "32.0"),
    () => partial(32, "bytes 0-31/9000", ""),
    () =>
      new Response(sample(3), {
        headers: { "Content-Type": "audio/mpeg", "Content-Length": "9000" },
      }),
    () =>
      new Response(sample(), {
        headers: {
          "Content-Type": "audio/mpeg",
          "Content-Length": "9000",
          "Content-Range": "bytes 0-31/9000",
        },
      }),
  ])("rejects a misleading MP3 response %#", async (response) => {
    await expect(checkPublicAudio(variant, async () => response())).rejects.toThrow(/audio/i);
  });
  it("checks all 32 bytes across stream boundaries, including the end of a partial response", async () => {
    const chunk = sample();
    const response = (extra: boolean) =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const buffer of [chunk.slice(0, 1), chunk.slice(1, 4), chunk.slice(4)])
              controller.enqueue(buffer);
            if (extra) controller.enqueue(new Uint8Array([1]));
            controller.close();
          },
        }),
        { status: 206, headers: partial().headers },
      );
    await checkPublicAudio(variant, async () => response(false));
    await expect(checkPublicAudio(variant, async () => response(true))).rejects.toThrow(/audio/i);
    await checkPublicAudio(variant, async () => partial(32, "bytes 0-31/9000", "32"));
  });
  it("allows a full response with the expected length and cancels after sampling", async () => {
    let cancelled = false;
    await checkPublicAudio(
      variant,
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(sample(128));
            },
            cancel() {
              cancelled = true;
            },
          }),
          { headers: { "Content-Type": "audio/mpeg", "Content-Length": "9000" } },
        ),
    );
    expect(cancelled).toBe(true);
  });
  it("rejects an impossible advertised total even if it matches Today", async () => {
    await expect(
      checkPublicAudio({ ...variant, audio_bytes: 3 }, async () => partial(32, "bytes 0-31/3")),
    ).rejects.toThrow(/audio/i);
  });
  it("samples only a reviewed digest for this drop and pundit on the app origin", async () => {
    const url = `https://fulltime.fm/api/public/media/${variant.drop_id}/${variant.pundit_id}/${"a".repeat(64)}.mp3`;
    let reads = 0;
    const transport = async () => {
      reads++;
      return bytes();
    };
    await checkPublicAudio({ ...variant, audio_url: url }, transport);
    for (const audio_url of [
      url + "?download",
      url.replace("/zen/", "/stats/"),
      url.replace("fulltime.fm", "example.invalid"),
      url.replace("aaaa", ""),
    ])
      await expect(checkPublicAudio({ ...variant, audio_url }, transport)).rejects.toThrow(/asset/);
    expect(reads).toBe(1);
  });
  it("requires a matching MPEG asset on the project host and never follows redirects", async () => {
    let reads = 0;
    await checkPublicAudio(variant, async (input, init) => {
      reads++;
      expect(String(input)).toBe(variant.audio_url);
      expect(init?.redirect).toBe("error");
      expect(new Headers(init?.headers).get("Range")).toBe("bytes=0-31");
      return bytes();
    });
    await expect(
      checkPublicAudio(
        {
          ...variant,
          audio_url: variant.audio_url.replace("hzadscrqmyilbisexvyz.supabase.co", "other.invalid"),
        },
        async () => {
          reads++;
          return bytes();
        },
      ),
    ).rejects.toThrow(/asset/);
    expect(reads).toBe(1);
  });
  it.each([
    () => new Response(null, { status: 404 }),
    () => new Response("<html>ok</html>", { headers: { "Content-Type": "text/html" } }),
    () =>
      new Response("nothing", {
        headers: { "Content-Type": "audio/mpeg", "Content-Length": "9000" },
      }),
    () =>
      new Response(new Uint8Array([73, 68, 51]), {
        status: 206,
        headers: { "Content-Type": "audio/mpeg", "Content-Range": "bytes 0-2/100" },
      }),
  ])("does not accept a missing, replaced or truncated asset %#", async (response) => {
    await expect(checkPublicAudio(variant, async () => response())).rejects.toThrow(/audio/i);
  });
});
