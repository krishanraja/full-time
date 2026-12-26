import { describe, expect, it, vi } from "vitest";

// Stand in for the live server, which has no fonts installed. This must be set
// before the image library loads.
vi.hoisted(async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const folder = mkdtempSync(join(tmpdir(), "ft-no-fonts-"));
  const file = join(folder, "fonts.conf");
  writeFileSync(
    file,
    `<?xml version="1.0"?><fontconfig><dir>${folder}</dir><cachedir>${folder}</cachedir></fontconfig>`,
  );
  process.env.FONTCONFIG_FILE = file;
});

import sharp from "sharp";
import { PUNDIT_HUES } from "../pundit-cover";
import { cardGround, layoutPunditShareCard, renderPunditShareCard } from "./share-card.server";
import { CARD_BOLD_WIDTHS, CARD_REGULAR_WIDTHS, CARD_SERIF_WIDTHS } from "./share-card-fonts";
import { PUNDIT_IDS } from "./types";

const SAMPLE = {
  punditId: "zen",
  title: "A measured <verdict>",
  portableLine: "The score is a receipt, not an explanation & not a shortcut.",
  coverageDate: "2026-08-08",
} as const;

const LONG = {
  ...SAMPLE,
  title:
    "Sunderland scored three at the Etihad and still lost by two, which says plenty about both sides",
  portableLine:
    "Manchester City won because they kept making chances after every Sunderland goal, and that is the part of this match the scoreline hides from anyone who only read the result on a phone and moved on to the next one.",
};

/** The finished picture as pixels, and where it differs from the bare paper. */
async function inkOn(input: Parameters<typeof renderPunditShareCard>[0]) {
  const { data, info } = await sharp(await renderPunditShareCard(input))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const paper = [data[0], data[1], data[2]];
  const at = (x: number, y: number) => {
    const i = (y * info.width + x) * info.channels;
    return paper.some((value, channel) => Math.abs(value - data[i + channel]) > 24);
  };
  const box = (top: number, bottom: number) => {
    let left = Infinity;
    let right = -1;
    for (let y = top; y < bottom; y++)
      for (let x = 0; x < info.width; x++)
        if (at(x, y)) {
          left = Math.min(left, x);
          right = Math.max(right, x);
        }
    return { left, right };
  };
  return { paper, box };
}

const card = (title: string, portableLine = "One line.") =>
  renderPunditShareCard({ punditId: "zen", title, portableLine, coverageDate: "2026-08-08" });

describe("pundit share cards", () => {
  it("prints letters, not empty boxes, on a server with no fonts", async () => {
    // This must run first: a loaded font stays loaded for the whole process.
    // Without a font every letter is the same box, so these would be identical.
    const boxes = (text: string) =>
      sharp(
        Buffer.from(
          `<svg width="300" height="80"><text y="60" font-size="60" font-family="Nowhere">${text}</text></svg>`,
        ),
      )
        .png()
        .toBuffer();
    expect(await boxes("HIH")).toEqual(await boxes("OXO"));
    expect(Buffer.from(await card("HIH"))).not.toEqual(Buffer.from(await card("OXO")));
    // Names with letters outside plain English need their own shapes too.
    expect(Buffer.from(await card("Šešo"))).not.toEqual(Buffer.from(await card("Ødeő")));
  });

  it("renders a valid 1200 by 630 PNG and escapes source text", async () => {
    const metadata = await sharp(
      await card(
        "A measured <verdict>",
        "The score is a receipt, not an explanation & not a shortcut.",
      ),
    ).metadata();
    expect(metadata.format).toBe("png");
    expect(metadata.width).toBe(1200);
    expect(metadata.height).toBe(630);
  });

  // Same number of letters each time: empty boxes would be identical.
  it.each([
    ["the title", { title: "Šešo" }, { title: "Ødeő" }],
    ["the line under it", { portableLine: "Šešo" }, { portableLine: "Ødeő" }],
    ["the date", { coverageDate: "2026-08-08" }, { coverageDate: "2026-08-09" }],
  ])("draws %s from the stored fonts", async (_, first, second) => {
    const [a, b] = await Promise.all([
      renderPunditShareCard({ ...SAMPLE, ...first }),
      renderPunditShareCard({ ...SAMPLE, ...second }),
    ]);
    expect(Buffer.from(a)).not.toEqual(Buffer.from(b));
  });

  it("names no typeface in the ground, where a server without fonts would look for it", () => {
    expect(cardGround("#000000")).not.toMatch(/<text|<tspan|font-family|Arial/i);
  });

  it.each([...PUNDIT_IDS])("prints %s on its own paper", async (punditId) => {
    const { paper } = await inkOn({ ...SAMPLE, punditId });
    const corner = `#${paper.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    expect(corner.toUpperCase()).toBe(PUNDIT_HUES[punditId].toUpperCase());
  });

  it.each([
    ["short", SAMPLE],
    ["long", { ...LONG, punditId: "stats" as const }],
  ])(
    "starts every line of a %s card on the left margin and ends inside the right one",
    async (_, input) => {
      const { box } = await inkOn(input);
      // The name, the title's first line, the line under it, and the foot.
      for (const [top, bottom] of [
        [50, 150],
        [180, 256],
        [530, 600],
      ]) {
        const { left, right } = box(top, bottom);
        expect(left).toBeGreaterThanOrEqual(64);
        expect(left).toBeLessThanOrEqual(66);
        expect(right).toBeLessThan(1136);
      }
      expect(box(530, 600).right).toBeGreaterThanOrEqual(1133);
      const all = box(0, 630);
      expect(all.left).toBeGreaterThanOrEqual(64);
      expect(all.right).toBeLessThan(1136);
    },
  );

  it("stands a line on the same foot whether or not it has tails or accents", async () => {
    const foot = async (title: string) => {
      const { data, info } = await sharp(await card(title))
        .extract({ left: 64, top: 160, width: 24, height: 110 })
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const paper = data[0];
      for (let y = info.height - 1; y >= 0; y--)
        for (let x = 0; x < info.width; x++) if (data[y * info.width + x] - paper > 70) return y;
      return -1;
    };
    // The first letter of each stands on the line.
    const [plain, ...others] = await Promise.all(["Hove", "Hypgj", "Håg|Ţ"].map(foot));
    expect(plain).toBeGreaterThan(0);
    expect(others).toEqual([plain, plain]);
  });

  it("keeps every line inside the column and ends cut text in three dots", () => {
    for (const punditId of PUNDIT_IDS) {
      const layout = layoutPunditShareCard({ ...LONG, punditId });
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

  it("sets a real apostrophe", () => {
    const layout = layoutPunditShareCard({ ...SAMPLE, title: "Nott'm Forest 1-0 Leeds" });
    expect(layout.title.lines[0].text).toBe("Nott’m Forest 1-0 Leeds");
  });

  it("shrinks one unbroken word that is wider than the card, without cutting it", () => {
    const word = "Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch";
    const layout = layoutPunditShareCard({ ...SAMPLE, title: word });
    expect(layout.title.lines.map((line) => line.text)).toEqual([word]);
    expect(layout.title.style.size).toBeLessThan(62);
    expect(layout.title.lines[0].width).toBeLessThanOrEqual(layout.column);
  });

  it("draws a visible box for a character no face has, never a gap", async () => {
    const plain = (await inkOn({ ...SAMPLE, title: "Snow" })).box(180, 256);
    const odd = (await inkOn({ ...SAMPLE, title: "Snow \u4e2d" })).box(180, 256);
    expect(odd.right).toBeGreaterThan(plain.right + 20);
  });

  it("has the letters football names use, in all three faces", () => {
    const needed =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,;:!?'\"()-&/%+\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00d8\u00f8\u00e9\u00f6\u00fc\u00e7\u00f1\u00e3\u0161\u0160\u010d\u0107\u017e\u0142\u011f\u0131\u0151";
    for (const table of [CARD_SERIF_WIDTHS, CARD_REGULAR_WIDTHS, CARD_BOLD_WIDTHS]) {
      expect(Array.from(needed).filter((char) => !((table[char] ?? 0) > 0))).toEqual([]);
    }
  });
});
