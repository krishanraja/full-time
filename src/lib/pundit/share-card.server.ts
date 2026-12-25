import sharp from "sharp";
import { PUNDIT_HUES } from "../pundit-cover";
import glyphData from "./card-glyphs.json";
import { getPunditSpec } from "./specs";
import type { PunditId } from "./types";

/** The share image stored with each published show, 1200 by 630.
 *
 *  Ruling (Krish, 2026-12-25): Full Time takes the club-colour split look. The
 *  card is the AI Pundit's own paper (PUNDIT_HUES), flat, with white type: the
 *  pundit's name, the show's title, its portable line, and "Full Time" with the
 *  coverage date along the foot. It was Arial on near-black with a neon accent.
 *
 *  sharp draws SVG with librsvg, which cannot load a web font, so every letter
 *  is drawn as an outline from card-glyphs.json (scripts/generate-card-glyphs.py
 *  cuts them from the same Ancizar Serif and Schibsted Grotesk files the site
 *  ships). Source text therefore never enters the markup at all. A character
 *  with no outline is drawn as a visible box, so a word can never silently lose
 *  a letter. Only new shows get this card; images already stored are not redrawn. */

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 64;
const COLUMN = WIDTH - MARGIN * 2;
const INK = "#FFFFFF";

type FaceKey = keyof typeof glyphData.faces;
type Style = { face: FaceKey; size: number; tracking: number };
export type CardLine = { text: string; width: number };

const NAME: Style = { face: "serif700", size: 88, tracking: -0.015 };
const TITLE: Style = { face: "serif700", size: 62, tracking: -0.015 };
const QUOTE: Style = { face: "sans500", size: 36, tracking: 0 };
const BRAND: Style = { face: "sans700", size: 28, tracking: 0 };
const DATE: Style = { face: "sans500", size: 28, tracking: 0 };

const NAME_BASELINE = 124;
const TITLE_BASELINE = 236;
const TITLE_LEADING = 66;
const QUOTE_GAP = 76;
const QUOTE_LEADING = 48;
const FOOT_BASELINE = HEIGHT - MARGIN + 6;
/** A hairline across the column, above the foot. */
const RULE_Y = 522;
/** A character with no outline: a box this wide, in em. */
const BOX_ADVANCE = 0.62;

const indexes = Object.fromEntries(
  Object.entries(glyphData.faces).map(([key, face]) => [
    key,
    new Map(Array.from(face.chars).map((char, index) => [char, index])),
  ]),
) as Record<FaceKey, Map<string, number>>;

const round = (value: number) => Math.round(value * 100) / 100;
const fine = (value: number) => Math.round(value * 1e6) / 1e6;

/** One line of text, as the characters to draw and where each one starts. */
function setLine(text: string, style: Style) {
  const face = glyphData.faces[style.face];
  const index = indexes[style.face];
  const scale = style.size / face.unitsPerEm;
  const placed: Array<{ glyph: number | null; x: number }> = [];
  let x = 0;
  let previous: number | null = null;
  const chars = Array.from(text);
  chars.forEach((char, position) => {
    const glyph = index.get(char) ?? null;
    if (glyph !== null && previous !== null) {
      x += face.kernTable[face.kernLeft[previous]][face.kernRight[glyph]] * scale;
    }
    placed.push({ glyph, x });
    x += glyph === null ? BOX_ADVANCE * style.size : face.advances[glyph] * scale;
    if (position < chars.length - 1) x += style.tracking * style.size;
    previous = glyph;
  });
  return { placed, width: x };
}

const widthOf = (text: string, style: Style) => setLine(text, style).width;

/** Text as it will be set: composed accents, single spaces, nothing invisible. */
function clean(value: string) {
  return value
    .normalize("NFC")
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Break text into lines by measured width. Text that runs past the last line
 *  ends in three dots, as it did before. */
function breakLines(value: string, style: Style, maxLines: number): CardLine[] {
  const words = clean(value).split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  let used = 0;
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (!current || widthOf(next, style) <= COLUMN) {
      current = next;
      used += 1;
      continue;
    }
    if (lines.length === maxLines - 1) break;
    lines.push(current);
    current = word;
    used += 1;
  }
  if (current) lines.push(current);
  if (used < words.length && lines.length) {
    let last = lines[lines.length - 1];
    const dotted = (line: string) => `${line.replace(/[.,;:!?]$/, "")}...`;
    while (last.includes(" ") && widthOf(dotted(last), style) > COLUMN) {
      last = last.slice(0, last.lastIndexOf(" "));
    }
    lines[lines.length - 1] = dotted(last);
  }
  return lines.map((text) => ({ text, width: widthOf(text, style) }));
}

/** The size at which every line fits the column: the set size, or smaller when
 *  one unbroken word is wider than the card. */
function fitted(style: Style, lines: CardLine[]): Style {
  const widest = Math.max(0, ...lines.map((line) => line.width));
  if (widest <= COLUMN) return style;
  return { ...style, size: Math.floor(((style.size * COLUMN) / widest) * 10) / 10 };
}

function block(value: string, style: Style, maxLines: number) {
  const first = breakLines(value, style, maxLines);
  const used = fitted(style, first);
  const lines =
    used === style ? first : first.map(({ text }) => ({ text, width: widthOf(text, used) }));
  return { style: used, lines };
}

export type PunditShareCardInput = {
  punditId: PunditId;
  title: string;
  portableLine: string;
  coverageDate: string;
};

/** Where every line of the card sits. Pure, so a test can read the widths. */
export function layoutPunditShareCard(input: PunditShareCardInput) {
  const spec = getPunditSpec(input.punditId);
  const name = block(spec.name, NAME, 1);
  const title = block(input.title, TITLE, 2);
  const quote = block(input.portableLine, QUOTE, 3);
  const date = block(input.coverageDate, DATE, 1);
  const titleEnd = TITLE_BASELINE + TITLE_LEADING * Math.max(0, title.lines.length - 1);
  return {
    paper: PUNDIT_HUES[input.punditId],
    column: COLUMN,
    name: { ...name, x: MARGIN, baseline: NAME_BASELINE, leading: 0 },
    title: { ...title, x: MARGIN, baseline: TITLE_BASELINE, leading: TITLE_LEADING },
    quote: { ...quote, x: MARGIN, baseline: titleEnd + QUOTE_GAP, leading: QUOTE_LEADING },
    brand: { ...block("Full Time", BRAND, 1), x: MARGIN, baseline: FOOT_BASELINE, leading: 0 },
    date: {
      ...date,
      x: WIDTH - MARGIN - (date.lines[0]?.width ?? 0),
      baseline: FOOT_BASELINE,
      leading: 0,
    },
  };
}

function draw(text: string, style: Style, x: number, baseline: number) {
  const face = glyphData.faces[style.face];
  const scale = style.size / face.unitsPerEm;
  return setLine(text, style)
    .placed.map(({ glyph, x: offset }) => {
      const left = round(x + offset);
      if (glyph === null) {
        const stroke = round(style.size * 0.06);
        return `<rect x="${round(left + style.size * 0.07)}" y="${round(baseline - style.size * 0.66)}" width="${round(style.size * 0.48)}" height="${round(style.size * 0.66)}" fill="none" stroke="${INK}" stroke-width="${stroke}"/>`;
      }
      const outline = face.paths[glyph];
      if (!outline) return "";
      return `<path transform="matrix(${fine(scale)} 0 0 ${fine(-scale)} ${left} ${baseline})" d="${outline}"/>`;
    })
    .join("");
}

/** The card as SVG: one flat ground and outlines, with no text element. */
export function punditShareCardSvg(input: PunditShareCardInput) {
  const layout = layoutPunditShareCard(input);
  const blocks = [layout.name, layout.title, layout.quote, layout.brand, layout.date];
  const outlines = blocks
    .map((part) =>
      part.lines
        .map((line, index) =>
          draw(line.text, part.style, part.x, part.baseline + part.leading * index),
        )
        .join(""),
    )
    .join("");
  return `<svg width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg"><rect width="${WIDTH}" height="${HEIGHT}" fill="${layout.paper}"/><rect x="${MARGIN}" y="${RULE_Y}" width="${COLUMN}" height="2" fill="${INK}" fill-opacity="0.4"/><g fill="${INK}">${outlines}</g></svg>`;
}

export async function renderPunditShareCard(input: PunditShareCardInput) {
  return new Uint8Array(
    await sharp(Buffer.from(punditShareCardSvg(input)))
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer(),
  );
}
