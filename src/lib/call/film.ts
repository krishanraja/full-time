import markSource from "@/assets/full-time-mark.svg?raw";
import { clubGrounds, ON_DARK, ON_LIGHT, type Ground } from "@/lib/match-split";

/** The video a call leaves the app as: tall, for a phone, drawn on a canvas
 *  while the call plays. Made on the fan's own device. */
export const FILM = { width: 720, height: 1280 } as const;
const TOP = 112;
const FOOT = 990;
const INK = "#f1e9da";
const DARK = "#14100c";
const PANEL = "#261f19";
const QUIET = "#b9ac98";
const LIME = "#6BFF46";
const SERIF = '"Ancizar Serif Variable", Georgia, serif';
const SANS = '"Schibsted Grotesk Variable", system-ui, sans-serif';

const markPath = / d="([^"]+)"/.exec(markSource)?.[1] ?? "";

/** Two grounds that read apart: the club's own two colours, or cream. */
export function callGrounds(club: string): [Ground, Ground] {
  const [first, second] = clubGrounds(club);
  const cream: Ground = { bg: INK.toUpperCase(), ink: ON_LIGHT };
  const mine = first ?? cream;
  // The second colour is no use when it is dark enough to look like an empty side.
  const bright = second && (second.ink === ON_LIGHT || second.bg !== "#0B0908") ? second : null;
  const mate = bright && bright.bg !== mine.bg ? bright : cream;
  return [mine, mate.bg === mine.bg ? { bg: "#6B6156", ink: ON_DARK } : mate];
}

export type FilmSide = { name: string; ground: Ground | null; share: number; words?: string };
export type Frame = {
  seconds: number;
  sides: FilmSide[];
  /** The small line over the host's words. */
  label: string;
  line: string;
  /** The host is talking. */
  host?: boolean;
  /** Set the host's line at headline size. */
  big?: boolean;
};

type Pen = CanvasRenderingContext2D;

function wrap(pen: Pen, words: string, width: number) {
  const lines: string[] = [];
  let line = "";
  for (const word of words.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (line && pen.measureText(longer).width > width) {
      lines.push(line);
      line = word;
    } else line = longer;
  }
  return line ? [...lines, line] : lines;
}

/** Sets words in a box, taking the size down until they fit. */
function setWords(
  pen: Pen,
  words: string,
  box: { x: number; y: number; width: number; height: number },
  { size, weight, colour }: { size: number; weight: number; colour: string },
) {
  let lines: string[] = [];
  let used = size;
  for (; used > 20; used -= 2) {
    pen.font = `${weight} ${used}px ${SERIF}`;
    lines = wrap(pen, words, box.width);
    const widest = Math.max(0, ...lines.map((line) => pen.measureText(line).width));
    if (lines.length * used * 1.1 <= box.height && widest <= box.width) break;
  }
  pen.fillStyle = colour;
  pen.textBaseline = "top";
  lines.forEach((line, index) => pen.fillText(line, box.x, box.y + index * used * 1.1));
}

function mark(pen: Pen, x: number, y: number, scale: number) {
  pen.save();
  pen.translate(x, y);
  pen.scale(scale, scale);
  pen.fillStyle = LIME;
  pen.fill(new Path2D(markPath));
  pen.restore();
}

function sizeToFit(pen: Pen, name: string, width: number, largest: number) {
  let size = largest;
  for (; size > 22; size -= 3) {
    pen.font = `800 ${size}px ${SERIF}`;
    if (pen.measureText(name).width <= width) break;
  }
}

function drawSide(pen: Pen, side: FilmSide, x: number, width: number, seconds: number) {
  const height = FOOT - TOP;
  pen.save();
  pen.beginPath();
  pen.rect(x, TOP, width, height);
  pen.clip();
  if (side.ground) {
    pen.fillStyle = side.ground.bg;
    pen.fillRect(x, TOP, width + 1, height);
    if (side.words && width > 300)
      setWords(
        pen,
        side.words,
        { x: x + 30, y: TOP + 34, width: width - 60, height: 560 },
        { size: 62, weight: 800, colour: side.ground.ink },
      );
    pen.fillStyle = side.ground.ink;
  } else {
    pen.globalAlpha = 0.45 + 0.35 * Math.sin(seconds * 4 + x);
    pen.strokeStyle = INK;
    pen.lineWidth = 3;
    pen.setLineDash([14, 12]);
    pen.strokeRect(x + 9, TOP + 9, width - 18, height - 18);
    pen.globalAlpha = 1;
    pen.setLineDash([]);
  }
  if (width > 250) {
    sizeToFit(pen, side.name, width - 50, 96);
    pen.textBaseline = "alphabetic";
    pen.translate(x + 26, FOOT - 34);
  } else {
    sizeToFit(pen, side.name, height - 80, Math.min(86, width * 0.72));
    pen.textBaseline = "middle";
    pen.translate(x + width / 2, FOOT - 34);
    pen.rotate(-Math.PI / 2);
  }
  if (!side.ground) {
    // An empty side has only the outline of a name.
    pen.strokeStyle = INK;
    pen.lineWidth = 5;
    pen.lineJoin = "round";
    pen.strokeText(side.name, 0, 0);
    pen.fillStyle = DARK;
  }
  pen.fillText(side.name, 0, 0);
  pen.restore();
}

export function drawFrame(canvas: HTMLCanvasElement, frame: Frame) {
  const pen = canvas.getContext("2d");
  if (!pen) return;
  const { width, height } = FILM;
  pen.fillStyle = DARK;
  pen.fillRect(0, 0, width, height);
  mark(pen, 28, 28, 0.058);
  pen.fillStyle = INK;
  pen.font = `700 30px ${SANS}`;
  pen.textBaseline = "middle";
  pen.fillText("Full Time", 100, 57);
  pen.fillStyle = QUIET;
  pen.font = `500 26px ${SANS}`;
  pen.textAlign = "right";
  pen.fillText("fulltime.fm", width - 28, 57);
  pen.textAlign = "left";

  let x = 0;
  for (const side of frame.sides) {
    drawSide(pen, side, x, side.share * width, frame.seconds);
    x += side.share * width;
  }

  pen.fillStyle = PANEL;
  pen.fillRect(0, FOOT, width, height - FOOT);
  pen.fillStyle = DARK;
  pen.beginPath();
  pen.arc(76, FOOT + 76, 46, 0, Math.PI * 2);
  pen.fill();
  if (frame.host) {
    pen.strokeStyle = INK;
    pen.lineWidth = 6;
    pen.stroke();
  }
  mark(pen, 46, FOOT + 46, 0.06);
  pen.fillStyle = QUIET;
  pen.font = `500 25px ${SANS}`;
  pen.textBaseline = "top";
  pen.fillText(frame.label, 146, FOOT + 30);
  setWords(
    pen,
    frame.line,
    { x: 146, y: FOOT + 68, width: width - 186, height: height - FOOT - 92 },
    frame.big ? { size: 84, weight: 800, colour: INK } : { size: 44, weight: 600, colour: INK },
  );
}

/** The best kind this browser can make. MP4 first: every chat app takes it. */
export const FILM_KINDS = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4;codecs=avc1.42E01F,opus",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm",
] as const;

export function filmKind(supported: (kind: string) => boolean) {
  return FILM_KINDS.find(supported) ?? null;
}

/** Films the canvas while `perform` plays the call. The file is null when this
 *  browser cannot make one, or the call was stopped before its end. */
export async function shoot(
  canvas: HTMLCanvasElement,
  context: AudioContext,
  perform: (sound: AudioNode) => Promise<boolean>,
): Promise<{ finished: boolean; file: File | null }> {
  await document.fonts.ready;
  const sound = context.createMediaStreamDestination();
  const parts: Blob[] = [];
  let recorder: MediaRecorder | null = null;
  try {
    const kind =
      typeof MediaRecorder === "undefined"
        ? null
        : filmKind((name) => MediaRecorder.isTypeSupported(name));
    if (kind) {
      const picture = canvas.captureStream(30);
      for (const track of sound.stream.getAudioTracks()) picture.addTrack(track);
      recorder = new MediaRecorder(picture, {
        mimeType: kind,
        videoBitsPerSecond: 2_500_000,
        audioBitsPerSecond: 128_000,
      });
      recorder.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.start(500);
    }
  } catch {
    recorder = null;
  }
  const finished = await perform(sound);
  const camera = recorder;
  if (!camera) return { finished, file: null };
  await new Promise<void>((resolve) => {
    if (camera.state === "inactive") return resolve();
    camera.onstop = () => resolve();
    camera.stop();
  });
  camera.stream.getTracks().forEach((track) => track.stop());
  if (!finished || !parts.length) return { finished, file: null };
  const type = camera.mimeType.split(";")[0] || "video/mp4";
  return {
    finished,
    file: new File(parts, `youre-on.${type.includes("mp4") ? "mp4" : "webm"}`, { type }),
  };
}
