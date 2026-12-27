import { CLUB_COLOURS } from "./club-colours";
import { contrast, deltaE, fromOklch, isNeutral, lift, oklch } from "./colour";
import { clubDisplayName } from "./premier-league";

/** The split board: each club's half of a match, in a colour of its own.
 *
 *  Ruling (Krish, 2026-12-25): upgrade Full Time to the club-colour split
 *  look. The home club fills the left half and the away club the right, each
 *  with its name set large in an ink that reads on that ground.
 *
 *  This is decoration, never a claim about which kit was worn. The home club
 *  always takes its own first ground; the away club moves to its other
 *  colour only when the two would be hard to tell apart.
 *
 *  Pure and deterministic, so the server and the browser draw the same
 *  board. It lives apart from `club-colours.ts` because the growth engine
 *  copies that file and must not gain an import. */

/** Ink on a light ground, and ink on a dark one. */
export const ON_LIGHT = "#14100C";
export const ON_DARK = "#FFF7EA";
/** The page the board sits on (`--ground` in styles.css). */
const PAGE = "#1C1611";
const WHITE = "#FBF7EF";
const BLACK = "#0B0908";
/** A club Full Time has no colours for: warm cream, then warm grey. */
const UNKNOWN: readonly [string, string] = ["#E6DFD2", "#4A4038"];

/** Text on its ground keeps at least this WCAG contrast. */
export const MIN_CONTRAST = 6;
/** Two grounds closer than this in OKLab are too alike to sit side by side. */
export const MIN_DISTANCE = 0.12;

export type Ground = { bg: string; ink: string };
export type SplitGrounds = { home: Ground; away: Ground & { swapped: boolean } };

/** One club colour as a ground. A near-white or near-black neutral becomes
 *  the board's warm white or black. A colour too light for cream ink and too
 *  dark for dark ink is lowered, hue and chroma kept, until cream reads. */
export function ground(colour: string): Ground {
  let hex = colour;
  if (isNeutral(hex) && oklch(hex)[0] > 0.95) hex = WHITE;
  if (isNeutral(hex) && oklch(hex)[0] < 0.3) hex = BLACK;
  if (contrast(hex, ON_LIGHT) >= MIN_CONTRAST) return { bg: hex.toUpperCase(), ink: ON_LIGHT };
  const [, chroma, hue] = oklch(hex);
  let lightness = oklch(hex)[0];
  let bg = hex;
  while (contrast(bg, ON_DARK) < MIN_CONTRAST) {
    lightness -= 0.005;
    bg = fromOklch(lightness, chroma, hue);
  }
  return { bg: bg.toUpperCase(), ink: ON_DARK };
}

/** A neutral ground close to the page would melt into it. */
const meltsIntoPage = (bg: string) => isNeutral(bg) && deltaE(bg, PAGE) < 0.16;

/** A club's grounds in the order it uses them: primary then secondary,
 *  except that one which melts into the page goes last (Newcastle's black). */
export function clubGrounds(name: string): Ground[] {
  const all = (CLUB_COLOURS[clubDisplayName(name)] ?? UNKNOWN).map(ground);
  return [...all.filter((g) => !meltsIntoPage(g.bg)), ...all.filter((g) => meltsIntoPage(g.bg))];
}

/** The two halves of the board. Home never changes colour. */
export function splitGrounds(homeTeam: string, awayTeam: string): SplitGrounds {
  const home = clubGrounds(homeTeam)[0]!;
  const options = clubGrounds(awayTeam);
  const apart = options.find((option) => deltaE(home.bg, option.bg) >= MIN_DISTANCE);
  const away = apart ?? options[0]!;
  return { home, away: { ...away, swapped: away !== options[0] } };
}

/** The seal's weave ink for a half shown in the given ground, so a swapped
 *  away side's ring matches the colour beside it. */
export function weaveInk(bg: string): string {
  return isNeutral(bg) && oklch(bg)[0] > 0.8 ? "#E6DFD2" : lift(bg, 0.46, 0.8);
}

/** Width of each club's name in em: Ancizar Serif at weight 760 and -0.022em
 *  tracking, measured. The board sizes a name from this so it always fits
 *  its half on one line, with no measuring in the browser. A club added to
 *  CLUB_COLOURS needs a width here too; the test holds the two together. */
export const CLUB_NAME_EM: Record<string, number> = {
  Arsenal: 3.12,
  "Aston Villa": 4.46,
  Bournemouth: 5.72,
  Brentford: 3.98,
  Brighton: 3.62,
  Burnley: 3.25,
  Chelsea: 3.16,
  Coventry: 3.74,
  "Crystal Palace": 5.75,
  Everton: 3.24,
  Fulham: 3.18,
  "Hull City": 3.68,
  Ipswich: 3.27,
  Leeds: 2.35,
  Leicester: 3.66,
  Liverpool: 3.88,
  "Man City": 3.77,
  "Man Utd": 3.66,
  Newcastle: 4.21,
  "Nott'm Forest": 5.6,
  "Sheffield Utd": 5.35,
  Southampton: 5.63,
  Sunderland: 4.77,
  Tottenham: 4.6,
  "West Ham": 4.34,
  Wolves: 3.05,
};

/** A name's width in em, with a small margin; an unmeasured name is
 *  estimated wide, so it shrinks rather than overlaps. */
export function nameEm(name: string): number {
  const display = clubDisplayName(name);
  const measured = CLUB_NAME_EM[display];
  return measured ? measured + 0.05 : Math.max(1, display.length) * 0.58;
}

/** The three crests that disappear on their own club's ground keep a cream
 *  plate behind them: Liverpool on red, and Tottenham and Nott'm Forest on
 *  navy and red. On the warm white ground the last two read without it. */
const PLATE_CLUBS = new Set(["Liverpool", "Tottenham", "Nott'm Forest"]);

export function crestNeedsPlate(name: string, bg: string): boolean {
  const display = clubDisplayName(name);
  if (!(display in CLUB_COLOURS)) return true;
  if (!PLATE_CLUBS.has(display)) return false;
  return !(bg.toUpperCase() === WHITE && display !== "Liverpool");
}
