import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { CARD_BOLD, CARD_REGULAR } from "./share-card-fonts";
import { getPunditSpec } from "./specs";
import type { PunditId } from "./types";

const ACCENTS: Record<PunditId, string> = {
  zen: "#8AE66E",
  gaffer: "#F3B95F",
  stats: "#68C7FF",
  romantic: "#FF8FB8",
  doomer: "#B7A2FF",
  banter: "#FF7657",
};

function escapeXml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function lines(value: string, maxCharacters: number, maxLines: number) {
  const words = value.trim().split(/\s+/);
  const output: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxCharacters) {
      current = next;
      continue;
    }
    if (current) output.push(current);
    current = word;
    if (output.length === maxLines - 1) break;
  }
  if (current && output.length < maxLines) output.push(current);
  const consumed = output.join(" ").length;
  if (consumed < value.trim().length && output.length) {
    output[output.length - 1] = `${output[output.length - 1].replace(/[.,;:!?]$/, "")}...`;
  }
  return output;
}

// The server has no fonts installed. Until 26 December 2026 the card asked it
// for Arial and every letter came out as an empty box. The card now brings its
// own typeface, and each line is drawn straight from the font file. Naming the
// font inside the SVG is not enough: it works only if nothing was drawn before.
let fontFiles: Promise<Record<Weight, string>> | undefined;
type Weight = "FT Card 500" | "FT Card 700";
function loadFonts() {
  fontFiles ??= (async () => {
    const folder = await mkdtemp(join(tmpdir(), "ft-card-"));
    const files = {
      "FT Card 500": join(folder, "500.ttf"),
      "FT Card 700": join(folder, "700.ttf"),
    };
    await writeFile(files["FT Card 500"], Buffer.from(CARD_REGULAR, "base64"));
    await writeFile(files["FT Card 700"], Buffer.from(CARD_BOLD, "base64"));
    return files;
  })().catch((error: unknown) => {
    fontFiles = undefined;
    throw error;
  });
  return fontFiles;
}

type Line = {
  text: string;
  font: Weight;
  size: number;
  colour: string;
  /** The line the letters stand on, in pixels from the top of the card. */
  baseline: number;
  spacing?: number;
  alignRight?: boolean;
};

const LEFT = 76;
const RIGHT = 1124;

async function drawLine(line: Line) {
  const files = await loadFonts();
  const draw = (markup: string) =>
    sharp({
      text: {
        text: markup,
        font: `${line.font} ${line.size}`,
        fontfile: files[line.font],
        rgba: true,
        dpi: 72,
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true });
  // The library crops a picture to its letters, so "one" and "Gaffer," would
  // come back at different heights. An unseen "Åg" in front gives every line
  // the same top and bottom. Its width is measured and cut off again.
  const unseen = '<span fgalpha="1">Åg|</span>';
  const spacing = line.spacing ? ` letter_spacing="${line.spacing * 1024}"` : "";
  const [full, guide, below, capital] = await Promise.all([
    draw(`${unseen}<span foreground="${line.colour}"${spacing}>${escapeXml(line.text)}</span>`),
    draw(unseen),
    draw("Hg|"),
    draw("H"),
  ]);
  const descent = await depthBelowBaseline(below.data, capital.info.width);
  const cut = sharp(full.data).extract({
    left: guide.info.width,
    top: 0,
    width: full.info.width - guide.info.width,
    height: full.info.height,
  });
  const width = full.info.width - guide.info.width;
  const room = RIGHT - LEFT;
  const { data, info } = await (width > room ? cut.resize({ width: room }) : cut)
    .png()
    .toBuffer({ resolveWithObject: true });
  const shrink = Math.min(1, room / width);
  return {
    input: data,
    left: line.alignRight ? RIGHT - info.width : LEFT,
    top: Math.round(line.baseline + descent * shrink - info.height),
  };
}

/** How far a line's tallest tail hangs below the letters' feet. */
async function depthBelowBaseline(picture: Buffer, capitalWidth: number) {
  const { data, info } = await sharp(picture)
    .extract({
      left: 0,
      top: 0,
      width: capitalWidth,
      height: (await sharp(picture).metadata()).height,
    })
    .extractChannel("alpha")
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let y = info.height - 1; y >= 0; y--)
    for (let x = 0; x < info.width; x++)
      if (data[y * info.width + x] > 127) return info.height - 1 - y;
  return 0;
}

export async function renderPunditShareCard(input: {
  punditId: PunditId;
  title: string;
  portableLine: string;
  coverageDate: string;
}) {
  const spec = getPunditSpec(input.punditId);
  const accent = ACCENTS[input.punditId];
  const text: Line[] = [
    {
      text: "FULL TIME",
      font: "FT Card 700",
      size: 28,
      colour: "#D7DEE2",
      baseline: 128,
      spacing: 3,
    },
    ...lines(input.title, 32, 2).map((line, index): Line => ({
      text: line,
      font: "FT Card 700",
      size: 62,
      colour: "#FFFFFF",
      baseline: 224 + index * 70,
    })),
    ...lines(input.portableLine, 58, 3).map((line, index): Line => ({
      text: line,
      font: "FT Card 500",
      size: 34,
      colour: "#C8D0D4",
      baseline: 390 + index * 48,
    })),
    { text: spec.name, font: "FT Card 700", size: 27, colour: accent, baseline: 550 },
    {
      text: input.coverageDate,
      font: "FT Card 500",
      size: 24,
      colour: "#87939A",
      baseline: 550,
      alignRight: true,
    },
  ];
  const ground = `
    <svg width="1200" height="630" viewBox="0 0 1200 630" xmlns="http://www.w3.org/2000/svg">
      <rect width="1200" height="630" fill="#0B0D0F"/>
      <rect x="32" y="32" width="1136" height="566" rx="28" fill="#121619" stroke="#263036" stroke-width="2"/>
      <rect x="76" y="72" width="124" height="8" rx="4" fill="${accent}"/>
    </svg>`;

  return new Uint8Array(
    await sharp(Buffer.from(ground))
      .composite(await Promise.all(text.map(drawLine)))
      .png({ compressionLevel: 9, adaptiveFiltering: true })
      .toBuffer(),
  );
}
