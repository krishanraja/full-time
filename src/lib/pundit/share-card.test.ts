import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { PUNDIT_HUES } from "../pundit-cover";
import glyphData from "./card-glyphs.json";
import {
  layoutPunditShareCard,
  punditShareCardSvg,
  renderPunditShareCard,
} from "./share-card.server";
import { PUNDIT_IDS } from "./types";

const SAMPLE = {
  punditId: "zen",
  title: "A measured <verdict>",
  portableLine: "The score is a receipt, not an explanation & not a shortcut.",
  coverageDate: "2026-08-08",
} as const;

describe("pundit share cards", () => {
  it("renders a valid 1200 by 630 PNG and escapes source text", async () => {
    const card = await renderPunditShareCard({
      punditId: "zen",
      title: "A measured <verdict>",
      portableLine: "The score is a receipt, not an explanation & not a shortcut.",
      coverageDate: "2026-08-08",
    });
    const metadata = await sharp(card).metadata();
    expect(metadata.format).toBe("png");
    expect(metadata.width).toBe(1200);
    expect(metadata.height).toBe(630);
  });

  it("draws every letter as an outline: no text element, no system font, no source text", () => {
    const svg = punditShareCardSvg(SAMPLE);
    expect(svg).not.toMatch(/<text|<tspan|font-family|Arial/i);
    expect(svg).not.toContain("verdict");
    expect(svg).not.toContain("receipt");
    expect(svg).not.toContain("&");
    expect(svg.match(/<path /g)?.length).toBeGreaterThan(60);
  });

  it("prints each AI Pundit on its own paper", async () => {
    for (const punditId of PUNDIT_IDS) {
      const svg = punditShareCardSvg({ ...SAMPLE, punditId });
      expect(svg).toContain(`<rect width="1200" height="630" fill="${PUNDIT_HUES[punditId]}"/>`);
    }
    const card = await renderPunditShareCard({ ...SAMPLE, punditId: "banter" });
    const { data } = await sharp(card)
      .extract({ left: 4, top: 4, width: 1, height: 1 })
      .raw()
      .toBuffer({
        resolveWithObject: true,
      });
    const corner = `#${[data[0], data[1], data[2]].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    expect(corner.toUpperCase()).toBe(PUNDIT_HUES.banter.toUpperCase());
  });

  it("keeps every line inside the column and ends cut text in three dots", () => {
    const long = {
      ...SAMPLE,
      title:
        "Sunderland scored three at the Etihad and still lost by two, which says plenty about both sides",
      portableLine:
        "Manchester City won because they kept making chances after every Sunderland goal, and that is the part of this match the scoreline hides from anyone who only read the result on a phone and moved on to the next one.",
    };
    for (const punditId of PUNDIT_IDS) {
      const layout = layoutPunditShareCard({ ...long, punditId });
      const blocks = [layout.name, layout.title, layout.quote, layout.brand, layout.date];
      for (const block of blocks) {
        for (const line of block.lines) expect(line.width).toBeLessThanOrEqual(layout.column);
      }
      expect(layout.name.lines).toHaveLength(1);
      expect(layout.title.lines).toHaveLength(2);
      expect(layout.quote.lines).toHaveLength(3);
      expect(layout.title.lines[1].text.endsWith("...")).toBe(true);
      expect(layout.quote.lines[2].text.endsWith("...")).toBe(true);
      const lastQuote = layout.quote.baseline + layout.quote.leading * 2;
      expect(lastQuote).toBeLessThan(layout.brand.baseline - 60);
    }
    const short = layoutPunditShareCard(SAMPLE);
    expect(short.title.lines.map((line) => line.text)).toEqual(["A measured <verdict>"]);
    expect(short.quote.lines.map((line) => line.text)).toEqual([SAMPLE.portableLine]);
  });

  it("shrinks one unbroken word that is wider than the card, without cutting it", () => {
    const word = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";
    const layout = layoutPunditShareCard({ ...SAMPLE, title: word });
    expect(layout.title.lines.map((line) => line.text)).toEqual([word]);
    expect(layout.title.style.size).toBeLessThan(62);
    expect(layout.title.lines[0].width).toBeLessThanOrEqual(layout.column);
  });

  it("draws a visible box for a character with no outline, never a gap", () => {
    const plain = punditShareCardSvg({ ...SAMPLE, title: "Snow", portableLine: "Fine." });
    const odd = punditShareCardSvg({
      ...SAMPLE,
      title: "Snow \u2603 \u4e2d",
      portableLine: "Fine.",
    });
    const boxes = (svg: string) => svg.match(/fill="none" stroke="#FFFFFF"/g)?.length ?? 0;
    expect(boxes(plain)).toBe(0);
    expect(boxes(odd)).toBe(2);
  });

  it("has an outline for the letters football names use, in all three faces", () => {
    const needed =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,;:!?'\"()-&/%+\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00d8\u00f8\u00e9\u00f6\u00fc\u00e7\u00f1\u00e3\u0161\u0160\u010d\u0107\u017e\u0142\u011f\u0131";
    for (const face of Object.values(glyphData.faces)) {
      const have = new Set(Array.from(face.chars));
      expect(Array.from(needed).filter((char) => !have.has(char))).toEqual([]);
      expect(face.advances).toHaveLength(have.size);
      expect(face.paths).toHaveLength(have.size);
      expect(face.kernLeft).toHaveLength(have.size);
      expect(face.kernRight).toHaveLength(have.size);
    }
  });
});
