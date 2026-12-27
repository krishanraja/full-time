// Generates every favicon, app icon and the social card from the canonical
// brand assets in src/assets. Run it by hand after a brand change and commit
// the output; nothing calls it at build time and it spends no model credits.
//
//   node scripts/generate-brand-images.mjs
//
// Why a script and not hand-exported files: until 2026-10-21 favicon-16,
// favicon-32, icon-192, icon-512 and apple-touch-icon were five copies of the
// same 2000x2000 PNG (145 KB each), so a browser tab downloaded 145 KB to draw
// 16 pixels, the manifest declared sizes the files did not have, and iOS
// filled the transparent mark with black on the home screen.
//
// The mark is the side-eye football (Ruling, Krish, 2026-12-27): a football seen
// square on to one pentagon, with a machine's half-shut eye glancing sideways in
// it. Its two master drawings are src/assets/full-time-mark.svg and, for 16
// pixels only, full-time-mark-small.svg, whose main edges sit on whole pixels.
//
// Outputs (all under public/ but the first two):
// - src/assets/full-time-icon-and-favicon.png: the mark at 2000 pixels, for
//   tools that need a picture.
// - src/assets/full-time-mark-disc.png: the mark on a solid umber disc, for any
//   coloured ground, where lime alone glares and the eye is lost. The growth
//   engine's social kit reads it.
// - favicon.svg: the mark on a rounded tile of the app's umber ground. The tile
//   is what makes it legible on both light and dark browser chrome: lime on a
//   white tab disappears, lime on umber does not.
// - favicon-16.png, favicon-32.png, favicon.ico (16, 32 and 48 inside).
// - apple-touch-icon.png (180, opaque umber ground).
// - icon-192.png, icon-512.png: the transparent mark at true size. The
//   header and Wordmark render /icon-192.png at 28px, so it stays transparent.
// - icon-maskable-512.png: the mark inside the 80% maskable safe zone.
// - podcast-cover.png: the mark over the wordmark on the umber ground, 2000
//   pixels and opaque, for the RSS itunes:image (Apple asks for 1400 to 3000
//   pixels and no transparency).
// - og-card.png: the 1200x630 Open Graph and X card, rendered in Chromium
//   with the app's own self-hosted faces. Set CHROME_BIN to override the
//   browser; it defaults to the Playwright Chromium under /opt/pw-browsers.

import { existsSync, readFileSync, readdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";

const root = process.cwd();
const pub = (name) => resolve(root, "public", name);
const MARK_SVG = resolve(root, "src/assets/full-time-mark.svg");
const MARK_SMALL_SVG = resolve(root, "src/assets/full-time-mark-small.svg");
const MARK = resolve(root, "src/assets/full-time-icon-and-favicon.png");
const MARK_DISC = resolve(root, "src/assets/full-time-mark-disc.png");
const WORDMARK = resolve(root, "src/assets/full-time-wordmark-trim.png");

// Brand tokens, from src/styles.css.
const GROUND = "#1c1611"; // --ground
const GROUND_2 = "#15110d"; // --ground-2
const INK = "#f1e9da"; // --ink
const INK_2 = "#b9ac98"; // --ink-2

/** The one path of a master drawing, which is a flat lime shape on a 1000-unit square. */
const markPath = (file) => {
  const path = readFileSync(file, "utf8").match(/<path[^>]*\/>/);
  if (!path) throw new Error(`No path in ${file}`);
  return path[0];
};

/** A mark on the rounded umber tile, `scale` of the tile's width. */
const tile = (file, scale) => {
  const inset = Math.round((1000 * (1 - scale)) / 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
  <rect width="1000" height="1000" rx="200" fill="${GROUND_2}"/>
  <g transform="translate(${inset} ${inset}) scale(${scale})">${markPath(file)}</g>
</svg>
`;
};

/** The favicon: the main drawing, and the small one when a tab draws it at 16 pixels. */
const faviconSvg = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
  <style>.s{display:none}@media(max-width:20px){.s{display:inline}.m{display:none}}</style>
  <rect width="1000" height="1000" rx="200" fill="${GROUND_2}"/>
  <g class="m" transform="translate(10 10) scale(0.98)">${markPath(MARK_SVG)}</g>
  <g class="s">${markPath(MARK_SMALL_SVG)}</g>
</svg>
`;

async function onGround(size, markScale) {
  const inner = Math.round(size * markScale);
  const mark = await sharp(MARK).resize(inner, inner).png().toBuffer();
  const offset = Math.round((size - inner) / 2);
  return sharp({
    create: { width: size, height: size, channels: 4, background: GROUND_2 },
  })
    .composite([{ input: mark, left: offset, top: offset }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// ICO container holding PNG frames (supported by every browser since Vista).
function ico(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  const entries = [];
  let offset = 6 + 16 * frames.length;
  for (const { size, data } of frames) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0);
    e.writeUInt8(size >= 256 ? 0 : size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(e);
  }
  return Buffer.concat([header, ...entries, ...frames.map((f) => f.data)]);
}

function findChrome() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const base = "/opt/pw-browsers";
  if (existsSync(base)) {
    for (const dir of readdirSync(base).filter((d) => /^chromium-\d+$/.test(d))) {
      const candidate = join(base, dir, "chrome-linux", "chrome");
      if (existsSync(candidate)) return candidate;
    }
  }
  throw new Error("No Chromium found: set CHROME_BIN to render og-card.png");
}

const dataUri = (path, type) => `data:${type};base64,${readFileSync(path).toString("base64")}`;

function ogCardHtml() {
  const serif = resolve(
    root,
    "node_modules/@fontsource-variable/ancizar-serif/files/ancizar-serif-latin-wght-normal.woff2",
  );
  const sans = resolve(
    root,
    "node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2",
  );
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:"Ancizar Serif";src:url(${dataUri(serif, "font/woff2")}) format("woff2");font-weight:300 900;}
@font-face{font-family:"Schibsted Grotesk";src:url(${dataUri(sans, "font/woff2")}) format("woff2");font-weight:100 900;}
html,body{margin:0;width:1200px;height:630px;overflow:hidden}
body{background:${GROUND};color:${INK};font-family:"Schibsted Grotesk",sans-serif;position:relative}
.mark{position:absolute;left:52px;top:105px;width:420px;height:420px}
.copy{position:absolute;left:510px;top:120px;width:620px}
.word{display:block;width:430px;height:auto}
h1{font-family:"Ancizar Serif",serif;font-weight:760;font-size:88px;line-height:.95;margin:40px 0 0;letter-spacing:-0.022em;font-synthesis:none}
p{font-size:30px;color:${INK};margin:24px 0 0;font-weight:480}
.foot{position:absolute;left:510px;bottom:56px;font-size:26px;color:${INK_2};font-weight:500}
</style></head><body>
<img class="mark" src="${dataUri(MARK, "image/png")}" alt="">
<div class="copy">
<img class="word" src="${dataUri(WORDMARK, "image/png")}" alt="">
<h1>One real match.<br>Six AI Pundits.</h1>
<p>Pick the brain you fancy.</p>
</div>
<div class="foot">fulltime.fm</div>
</body></html>`;
}

async function main() {
  await sharp(MARK_SVG, { density: 144 })
    .resize(2000, 2000)
    .png({ compressionLevel: 9 })
    .toFile(MARK);
  const disc = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><circle cx="500" cy="500" r="500" fill="${GROUND_2}"/>${markPath(MARK_SVG)}</svg>`;
  await sharp(Buffer.from(disc), { density: 144 })
    .resize(2000, 2000)
    .png({ compressionLevel: 9 })
    .toFile(MARK_DISC);

  const favicon = tile(MARK_SVG, 0.98);
  writeFileSync(pub("favicon.svg"), faviconSvg());

  const raster = (size, svg = favicon) =>
    sharp(Buffer.from(svg), { density: 72 })
      .resize(size, size)
      .png({ compressionLevel: 9 })
      .toBuffer();
  const f16 = await raster(16, tile(MARK_SMALL_SVG, 1));
  const f32 = await raster(32);
  const f48 = await raster(48);
  writeFileSync(pub("favicon-16.png"), f16);
  writeFileSync(pub("favicon-32.png"), f32);
  writeFileSync(
    pub("favicon.ico"),
    ico([
      { size: 16, data: f16 },
      { size: 32, data: f32 },
      { size: 48, data: f48 },
    ]),
  );

  // Transparent mark at true size: the header draws /icon-192.png at 28px.
  for (const size of [192, 512]) {
    await sharp(MARK)
      .resize(size, size)
      .png({ compressionLevel: 9 })
      .toFile(pub(`icon-${size}.png`));
  }
  writeFileSync(pub("apple-touch-icon.png"), await onGround(180, 0.86));
  // Maskable: the safe zone is the centre circle of 80% diameter; the mark is
  // round and fills 90% of its square, so 80% keeps it clear of every mask.
  writeFileSync(pub("icon-maskable-512.png"), await onGround(512, 0.8));

  // The ball and the wordmark are the same width, centred as one group.
  const word = await sharp(WORDMARK).trim().resize({ width: 1200 }).png().toBuffer();
  const ball = await sharp(MARK).trim().resize({ width: 1200 }).png().toBuffer();
  await sharp({ create: { width: 2000, height: 2000, channels: 3, background: GROUND_2 } })
    .composite([
      { input: ball, left: 400, top: 245 },
      { input: word, left: 400, top: 1585 },
    ])
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(pub("podcast-cover.png"));

  const dir = mkdtempSync(join(tmpdir(), "og-card-"));
  const html = join(dir, "card.html");
  const shot = join(dir, "card.png");
  writeFileSync(html, ogCardHtml());
  execFileSync(findChrome(), [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    "--force-device-scale-factor=1",
    // Headless Chromium keeps some of the window for itself, so render taller
    // and crop the top 1200x630 exactly.
    "--window-size=1200,900",
    "--virtual-time-budget=3000",
    `--screenshot=${shot}`,
    `file://${html}`,
  ]);
  await sharp(shot)
    .extract({ left: 0, top: 0, width: 1200, height: 630 })
    .png({ compressionLevel: 9 })
    .toFile(pub("og-card.png"));

  for (const name of [
    "favicon.svg",
    "favicon.ico",
    "favicon-16.png",
    "favicon-32.png",
    "apple-touch-icon.png",
    "icon-192.png",
    "icon-512.png",
    "icon-maskable-512.png",
    "podcast-cover.png",
    "og-card.png",
  ]) {
    const meta =
      name.endsWith(".ico") || name.endsWith(".svg") ? null : await sharp(pub(name)).metadata();
    const bytes = readFileSync(pub(name)).length;
    console.log(
      `${name.padEnd(22)} ${meta ? `${meta.width}x${meta.height}` : "-".padEnd(9)} ${bytes} bytes`,
    );
  }
}

await main();
