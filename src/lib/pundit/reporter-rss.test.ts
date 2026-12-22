import { describe, expect, it } from "vitest";
import { reporterItemXml, renderReporterFeed } from "./reporter-rss";
import type { ReporterFeedItem } from "@/lib/api/editorial-public.server";

const item: ReporterFeedItem = {
  drop_id: "drop-stable-guid",
  pundit_id: "zen",
  title: "Forest & City",
  description: "Evidence before certainty.",
  audio_url: "https://cdn.example/audio.mp3",
  audio_bytes: 12345,
  audio_duration_sec: 366,
  share_image_url: null,
  published_at: "2026-08-08T05:00:00.000Z",
  daily_drops: { coverage_date: "2026-08-08", published_at: "2026-08-08T05:00:00.000Z" },
};

describe("Reporter RSS", () => {
  it("discloses the source and voice on both the podcast and the episode", () => {
    const xml = renderReporterFeed([item]);
    for (const part of [xml.split("<item>")[0], reporterItemXml(item)]) {
      expect(part).toMatch(/AI Pundit/);
      expect(part).toMatch(/synthetic voice/i);
      expect(part).toMatch(/checked match data/i);
      expect(part).toMatch(/no broadcast audio/i);
      expect(part).not.toMatch(/every prediction getting a receipt/i);
    }
  });
  it("uses the most recent publication time for the channel even on a late backfill", () => {
    const xml = renderReporterFeed([
      { ...item, published_at: "2026-12-19T06:05:00Z" },
      {
        ...item,
        drop_id: "older",
        daily_drops: { ...item.daily_drops!, coverage_date: "2026-08-03" },
        published_at: "2026-12-20T07:08:00Z",
      },
    ]);
    expect(xml).toContain("<lastBuildDate>Sun, 20 Dec 2026 07:08:00 GMT</lastBuildDate>");
    expect(xml.indexOf("drop-stable-guid")).toBeLessThan(xml.indexOf("older"));
  });
  it("dates the match separately from a later publication", () => {
    const xml = reporterItemXml({ ...item, published_at: "2026-12-09T12:30:00Z" });
    expect(xml).toContain("Saturday 8 August 2026");
    expect(xml).toContain("09 Dec 2026");
  });
  it("uses the canonical daily drop as a stable GUID", () => {
    const xml = reporterItemXml(item);
    expect(xml).toContain('<guid isPermaLink="false">drop-stable-guid</guid>');
    expect(xml).toContain("Forest &amp; City");
    expect(xml).toContain("<itunes:duration>6:06</itunes:duration>");
    expect(xml).toContain("?drop=drop-stable-guid&amp;pundit=zen");
  });
});
