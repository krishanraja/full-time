import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { PUNDIT_HUES } from "../pundit-cover";
import {
  CARD_BOLD,
  CARD_BOLD_WIDTHS,
  CARD_REGULAR,
  CARD_REGULAR_WIDTHS,
  CARD_SERIF,
  CARD_SERIF_WIDTHS,
} from "./share-card-fonts";
import { getPunditSpec } from "./specs";
import type { PunditId } from "./types";

/** The picture of one show, 1200 by 630: stored with each published show, and
 *  drawn on request for a shared link (`/cards/<drop>/<pundit>.png`).
 *
 *  Ruling (Krish, 2026-12-25): Full Time takes the club-colour split look. The
 *  card is the AI Pundit's own paper (PUNDIT_HUES), flat, with white type: the
 *  AI Pundit's name, the title, one line, and "Full Time" with the date along
 *  the foot. Images already stored are not redrawn. */

const WIDTH = 1200;
const HEIGHT = 630;
const MARGIN = 64;
const COLUMN = WIDTH - MARGIN * 2;
const INK = "#FFFFFF";

type Face = "FT Card Serif" | "FT Card 500" | "FT Card 700";
type Style = { face: Face; size: number; tracking: number };
export type CardLine = { text: string; width: number };

const NAME: Style = { face: "FT Card Serif", size: 88, tracking: -0.015 };
const TITLE: Style = { face: "FT Card Serif", size: 62, tracking: -0.015 };
const QUOTE: Style = { face: "FT Card 500", size: 36, tracking: 0 };
const BRAND: Style = { face: "FT Card 700", size: 28, tracking: 0 };
const DATE: Style = { face: "FT Card 500", size: 28, tracking: 0 };

const NAME_BASELINE = 124;
const TITLE_BASELINE = 236;
const TITLE_LEADING = 66;
const QUOTE_GAP = 76;
const QUOTE_LEADING = 48;
const FOOT_BASELINE = HEIGHT - MARGIN + 6;
/** A hairline across the column, above the foot. */
const RULE_Y = 522;
/** Each line is drawn this many times larger and brought down, so letters sit
 *  between whole pixels as they do on the site. */
const FINE = 3;

// The card brings its own typefaces. On a machine with no fonts installed,
// asking for Arial prints every letter as an empty box. Each line is drawn
// straight from the font file. Naming the font inside the SVG is not enough:
// it works only if nothing was drawn before.
let fontFiles: Promise<Record<Face, string>> | undefined;
function loadFonts() {
  fontFiles ??= (async () => {
    const folder = await mkdtemp(join(tmpdir(), "ft-card-"));
    const files = {
      "FT Card Serif": join(folder, "serif.ttf"),
      "FT Card 500": join(folder, "500.ttf"),
      "FT Card 700": join(folder, "700.ttf"),
    };
    await writeFile(files["FT Card Serif"], Buffer.from(CARD_SERIF, "base64"));
    await writeFile(files["FT Card 500"], Buffer.from(CARD_REGULAR, "base64"));
    await writeFile(files["FT Card 700"], Buffer.from(CARD_BOLD, "base64"));
    return files;
  })().catch((error: unknown) => {
    fontFiles = undefined;
    throw error;
  });
  return fontFiles;
}

const WIDTHS: Record<Face, Record<string, number>> = {
  "FT Card Serif": CARD_SERIF_WIDTHS,
  "FT Card 500": CARD_REGULAR_WIDTHS,
  "FT Card 700": CARD_BOLD_WIDTHS,
};

/** How wide a line is, from the fonts' own character widths. Kerning is left
 *  out. It only ever moves a line by a few pixels, and `drawLine` measures the
 *  finished letters, so a line can never run out of the column. */
function widthOf(text: string, style: Style) {
  const table = WIDTHS[style.face];
  const chars = Array.from(text);
  const letters = chars.reduce((sum, char) => sum + (table[char] ?? 1000), 0) / 1000;
  return (letters + style.tracking * Math.max(0, chars.length - 1)) * style.size;
}

/** Text as it will be set: composed accents, real apostrophes, single spaces,
 *  nothing invisible. */
function clean(value: string) {
  return value
    .normalize("NFC")
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, "")
    .replace(/'/g, "’")
    .replace(/\s+/g, " ")
    .trim();
}

/** Break text into lines by width. Text that runs past the last line ends in
 *  three dots. */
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
  const title = block(input.title, TITLE, 2);
  const titleEnd = TITLE_BASELINE + TITLE_LEADING * Math.max(0, title.lines.length - 1);
  return {
    paper: PUNDIT_HUES[input.punditId],
    column: COLUMN,
    name: { ...block(spec.name, NAME, 1), baseline: NAME_BASELINE, leading: 0 },
    title: { ...title, baseline: TITLE_BASELINE, leading: TITLE_LEADING },
    quote: {
      ...block(input.portableLine, QUOTE, 3),
      baseline: titleEnd + QUOTE_GAP,
      leading: QUOTE_LEADING,
    },
    brand: { ...block("Full Time", BRAND, 1), baseline: FOOT_BASELINE, leading: 0 },
    date: {
      ...block(input.coverageDate, DATE, 1),
      baseline: FOOT_BASELINE,
      leading: 0,
    },
  };
}

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** One line of letters, ready to lay on the card.
 *
 *  The library crops a picture to its letters, so "one" and "Gaffer," would
 *  come back at different heights. An H goes in front of every line: its feet
 *  are the line the letters stand on. It is read, then cut off. */
async function drawLine(text: string, style: Style, baseline: number, alignRight = false) {
  const files = await loadFonts();
  const spacing = Math.round(style.tracking * style.size * FINE * 1024);
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${INK}">H    <span letter_spacing="${spacing}">${escapeXml(text)}</span></span>`,
      font: `${style.face} ${style.size * FINE}`,
      fontfile: files[style.face],
      rgba: true,
      dpi: 72,
    },
  })
    .raw()
    .toBuffer({ resolveWithObject: true });
  // Which columns hold ink, in one pass down the picture.
  const alpha = info.channels - 1;
  const ink = new Uint8Array(info.width);
  for (let i = 0, cell = alpha; cell < data.length; i++, cell += info.channels)
    if (data[cell] > 0) ink[i % info.width] = 1;
  const next = (from: number, inked: 0 | 1) => {
    const at = ink.indexOf(inked, from);
    return at < 0 ? info.width : at;
  };
  const guide = next(0, 1);
  const guideEnd = next(guide, 0);
  let feet = info.height;
  while (feet > 1) {
    const row = (feet - 1) * info.width;
    let found = false;
    for (let c = guide; c < guideEnd && !found; c++)
      found = data[(row + c) * info.channels + alpha] > 0;
    if (found) break;
    feet--;
  }
  const x = next(guideEnd, 1);
  const right = ink.lastIndexOf(1) + 1;
  if (x >= info.width) return null;

  // Whole card pixels: the feet of the letters end one exactly.
  const above = feet;
  const padTop = (FINE - (above % FINE)) % FINE;
  const below = info.height - above;
  const width = right - x;
  const letters = await sharp(data, {
    raw: { width: info.width, height: info.height, channels: info.channels },
  })
    .extract({ left: x, top: 0, width, height: info.height })
    .extend({
      top: padTop,
      bottom: (FINE - (below % FINE)) % FINE,
      left: alignRight ? (FINE - (width % FINE)) % FINE : 0,
      right: alignRight ? 0 : (FINE - (width % FINE)) % FINE,
      background: { r: 255, g: 255, b: 255, alpha: 0 },
    })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const natural = letters.info.width / FINE;
  const shrink = Math.min(1, COLUMN / natural);
  const drawn = await sharp(letters.data, {
    raw: {
      width: letters.info.width,
      height: letters.info.height,
      channels: letters.info.channels,
    },
  })
    .resize({ width: Math.floor(natural * shrink) })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    input: drawn.data,
    raw: { width: drawn.info.width, height: drawn.info.height, channels: drawn.info.channels },
    left: alignRight ? WIDTH - MARGIN - drawn.info.width : MARGIN,
    top: Math.round(baseline - ((above + padTop) / FINE) * shrink),
  };
}

/** The card with no letters on it: one flat paper and the hairline. */
export function cardGround(paper: string) {
  return `<svg width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" xmlns="http://www.w3.org/2000/svg"><rect width="${WIDTH}" height="${HEIGHT}" fill="${paper}"/><rect x="${MARGIN}" y="${RULE_Y}" width="${COLUMN}" height="2" fill="${INK}" fill-opacity="0.4"/></svg>`;
}

export async function renderPunditShareCard(input: PunditShareCardInput) {
  const layout = layoutPunditShareCard(input);
  const parts = [layout.name, layout.title, layout.quote, layout.brand, layout.date].flatMap(
    (part) =>
      part.lines.map((line, index) =>
        drawLine(line.text, part.style, part.baseline + part.leading * index, part === layout.date),
      ),
  );
  const letters = (await Promise.all(parts)).filter((part) => part !== null);
  return new Uint8Array(
    await sharp(Buffer.from(cardGround(layout.paper)))
      .composite(letters)
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer(),
  );
}
