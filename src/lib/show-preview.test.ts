import { describe, expect, it } from "vitest";
import { todayFixture } from "@/fixtures/today";
import { isLinkPreview, showPreview } from "./show-preview";

const CITY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SPURS = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const tag = (seo: ReturnType<typeof showPreview>, key: string) =>
  (seo!.meta as unknown as Array<Record<string, string>>).find(
    (m) => m.property === key || m.name === key,
  )?.content;

describe("the preview of a shared show", () => {
  it("names the match, the score and the AI Pundit, and says the voice is synthetic", () => {
    const seo = showPreview({ drop: CITY, data: todayFixture("gaffer", CITY) });
    expect(tag(seo, "og:title")).toBe("Man City 5-3 Sunderland · The Gaffer · Full Time");
    expect(tag(seo, "og:description")).toContain("AI Pundit with a synthetic voice");
    expect(tag(seo, "og:image")).toBe(`https://fulltime.fm/cards/${CITY}/gaffer.png`);
    expect(tag(seo, "twitter:image")).toBe(tag(seo, "og:image"));
    expect(tag(seo, "og:url")).toBe(`https://fulltime.fm/?drop=${CITY}&pundit=gaffer`);
    expect(seo!.links).toEqual([{ rel: "canonical", href: "https://fulltime.fm/" }]);
  });

  it("names the AI Pundit who made the show, not the one who was asked for", () => {
    // Only The Gaffer and The Romantic made a show about this match.
    const data = todayFixture("doomer", SPURS);
    const seo = showPreview({ drop: SPURS, data });
    const made = data.variant ?? data.latest!.variant;
    expect(tag(seo, "og:image")).toBe(`https://fulltime.fm/cards/${SPURS}/${made.pundit_id}.png`);
  });

  it("keeps the site's own tags when no show was named, read or matched", () => {
    const data = todayFixture("gaffer", CITY);
    expect(showPreview(null)).toBeNull();
    expect(showPreview({ data })).toBeNull();
    expect(showPreview({ drop: SPURS, data })).toBeNull();
    expect(showPreview({ drop: CITY, data: { ...data, fixture: null } })).toBeNull();
  });

  it("recognises preview fetchers and not a phone", () => {
    expect(isLinkPreview("WhatsApp/2.23.20.0")).toBe(true);
    expect(isLinkPreview("facebookexternalhit/1.1 Facebot Twitterbot/1.0")).toBe(true);
    expect(isLinkPreview("Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Safari")).toBe(
      false,
    );
    expect(isLinkPreview(null)).toBe(false);
  });
});
