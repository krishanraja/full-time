// Run with pnpm run test:listener. The whole of You're on in a real browser:
// Sam's call, a call of your own, the video, a reply and the result. The
// microphone is the browser's test tone and the database is a stand-in that
// holds the real table after the matches of 27 December 2026.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer as listen } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixtureTone } from "../src/fixtures/tone.ts";
import { isolateListener, launchBrowser } from "./browser.local.mjs";

const origin = "http://127.0.0.1:3482";
const page_ = origin + "/youre-on";

const TABLE = [
  ["Arsenal", 38, 11, 5, 1, 14],
  ["Manchester City", 34, 10, 4, 3, 12],
  ["Brighton", 33, 10, 3, 4, 25],
  ["Liverpool", 30, 8, 6, 3, 7],
  ["Aston Villa", 28, 7, 7, 3, 8],
  ["Leeds", 27, 7, 6, 4, 8],
  ["Brentford", 26, 6, 8, 3, 12],
  ["Chelsea", 26, 8, 2, 7, 3],
  ["Hull City", 25, 6, 7, 4, 6],
  ["Newcastle", 25, 7, 4, 6, 3],
  ["Tottenham", 23, 6, 5, 6, 1],
  ["Bournemouth", 23, 6, 5, 6, -1],
  ["Nottingham Forest", 18, 4, 6, 7, -6],
  ["Everton", 18, 4, 6, 7, -7],
  ["Sunderland", 17, 4, 5, 8, -9],
  ["Coventry", 16, 5, 1, 11, -19],
  ["Manchester United", 14, 3, 5, 9, -12],
  ["Fulham", 13, 2, 7, 8, -12],
  ["Crystal Palace", 13, 3, 4, 10, -16],
  ["Ipswich", 13, 3, 4, 10, -17],
];
const teams = TABLE.map(([name], index) => ({ id: `af_${100 + index}`, name, crest_url: null }));
const rows = TABLE.map(([, points, win, draw, lose, goalsDiff], index) => ({
  team_id: `af_${100 + index}`,
  rank: index + 1,
  points,
  played: win + draw + lose,
  win,
  draw,
  lose,
  goalsDiff,
}));

/** A three second voice note, cut from the shared tone. */
function voiceNote() {
  const bytes = 44 + 3 * 8_000 * 2;
  const buffer = Buffer.from(fixtureTone().slice(0, bytes));
  buffer.writeUInt32LE(bytes - 8, 4);
  buffer.writeUInt32LE(bytes - 44, 40);
  return { name: "note.wav", mimeType: "audio/wav", buffer };
}

const captured = new Date(Date.now() - 6 * 3_600_000);
const savedOn = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "Europe/London",
}).format(captured);

/** Everything the page asked our server's database for. */
const asked = [];

async function startApp(t) {
  const root = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), "full-time-youre-on-"));
  let server;
  const database = listen((request, response) => {
    asked.push(request.url);
    const body = request.url.startsWith("/rest/v1/standings_snapshots")
      ? [{ rows, captured_at: captured.toISOString() }]
      : request.url.startsWith("/rest/v1/teams")
        ? teams
        : [];
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(body));
  });
  t.after(async () => {
    try {
      await server?.close();
      database.close();
      database.closeAllConnections();
    } finally {
      process.chdir(root);
      rmSync(directory, { recursive: true, force: true });
    }
  });
  for (const entry of ["src", "public", "tsconfig.json", "vite.config.ts", "package.json"])
    cpSync(entry, join(directory, entry), { recursive: true });
  const packages = join(root, "node_modules");
  symlinkSync(packages, join(directory, "node_modules"), "junction");
  isolateListener();
  await new Promise((resolve) => database.listen(3483, "127.0.0.1", resolve));
  process.env.SUPABASE_URL = "http://127.0.0.1:3483";
  process.env.SUPABASE_PUBLISHABLE_KEY = "fixture";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "fixture";
  process.chdir(directory);
  const { createServer } = await import("vite");
  server = await createServer({
    logLevel: "error",
    envFile: false,
    cacheDir: join(directory, ".vite"),
    server: {
      host: "127.0.0.1",
      port: 3482,
      strictPort: true,
      hmr: false,
      fs: { allow: [directory, packages] },
    },
  });
  await server.listen();
}

const press = (page, name) => page.getByRole("button", { name, exact: true }).click();
const see = (page, name, timeout = 30_000) =>
  page.getByRole("button", { name, exact: true }).waitFor({ timeout });
const line = (page) => page.locator(".call-line").innerText();

/** Nothing scrolls, nothing is cut off, and every control is on the screen. */
async function fits(page, where) {
  const problem = await page.evaluate(() => {
    const root = document.documentElement;
    const region = document.querySelector("#screen");
    if (root.scrollWidth > innerWidth) return `page is ${root.scrollWidth} wide`;
    if (region.scrollHeight > region.clientHeight + 1)
      return `screen needs ${region.scrollHeight}, has ${region.clientHeight}`;
    const nav = [...document.querySelectorAll("nav")].find((item) => item.offsetHeight);
    const floor = nav.closest("header") ? innerHeight : nav.getBoundingClientRect().top;
    for (const item of document.querySelectorAll(
      ".call-panel button, .call-panel input:not([type=file]), .call-panel select, .call-panel label",
    )) {
      const box = item.getBoundingClientRect();
      if (box.bottom > floor + 1 || box.right > innerWidth + 1 || box.left < 0)
        return `${item.textContent || item.getAttribute("aria-label")} is off the screen`;
      if (box.height < 44) return `${item.textContent} is ${box.height} high`;
    }
    const board = document.querySelector(".call-board, .call-film").getBoundingClientRect();
    if (board.height < 120) return `the board is only ${Math.round(board.height)} high`;
    return null;
  });
  assert.equal(problem, null, where);
}

const SIZES = [
  [412, 765],
  [390, 664],
  [375, 548],
  [1280, 800],
];

async function openPage(browser, options = {}) {
  const context = await browser.newContext({
    viewport: { width: 412, height: 765 },
    permissions: ["microphone"],
    ...options,
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon|Failed to load resource/.test(message.text()))
      errors.push(message.text());
  });
  await page.addInitScript(() => {
    // Every microphone and every sound engine the page opens, to prove that
    // it turns them off again.
    window.mics = [];
    window.engines = [];
    window.micDelay = 0;
    const listen = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (wants) => {
      await new Promise((resolve) => setTimeout(resolve, window.micDelay));
      const stream = await listen(wants);
      window.mics.push(stream);
      return stream;
    };
    // An iPhone's rule: a page that says it is playing sound loses its microphone.
    let kind = "auto";
    Object.defineProperty(navigator, "audioSession", {
      value: {
        get type() {
          return kind;
        },
        set type(next) {
          kind = next;
          if (next === "playback")
            for (const mic of window.mics) for (const track of mic.getTracks()) track.stop();
        },
      },
    });
    window.AudioContext = class extends AudioContext {
      constructor(...args) {
        super(...args);
        window.engines.push(this);
      }
    };
    window.shared = [];
    navigator.canShare = () => true;
    navigator.share = async ({ files }) => {
      window.shared.push([files[0].name, files[0].type, files[0].size]);
    };
  });
  await page.goto(page_);
  await see(page, "Hear Sam");
  // Hydrated: a press before that is lost.
  await page.waitForFunction(() =>
    Object.keys(document.querySelector(".call-press")).some((key) => key.startsWith("__react")),
  );
  const answer = page.getByRole("button", { name: "No, thanks" });
  if (await answer.isVisible().catch(() => false)) await answer.click();
  return { context, page, errors };
}

const resize = async (page, step) => {
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    await fits(page, `${step} at ${width}x${height}`);
  }
  await page.setViewportSize({ width: 412, height: 765 });
};

async function samsCall(browser) {
  const { context, page, errors } = await openPage(browser);
  assert.equal(await page.locator("nav [aria-current=page]").first().innerText(), "You’re on");
  await resize(page, "intro");
  await press(page, "Hear Sam");
  await page.getByText("Sam is talking").waitFor();
  await see(page, "Answer Sam");
  assert.match(await line(page), /Sam doesn’t know what the host found/);
  await resize(page, "ready");
  await press(page, "Let Priya answer");
  await page.getByText("Priya is talking").waitFor();
  await see(page, "Start your own");
  assert.match(await page.locator(".call-side.is-full").nth(1).innerText(), /planning a parade/);
  await context.close();
  assert.deepEqual(errors, []);
}

async function answerSam(browser) {
  const { context, page, errors } = await openPage(browser);
  await press(page, "Hear Sam");
  await press(page, "Skip");
  await press(page, "Answer Sam");
  await see(page, "Cancel");
  await see(page, "Done");
  await page.waitForTimeout(1_500);
  await resize(page, "talking");
  await press(page, "Done");
  await see(page, "That’s my answer");
  await resize(page, "review");
  await press(page, "That’s my answer");
  await see(page, "Start your own");
  await context.close();
  assert.deepEqual(errors, []);
}

async function ownCall(browser) {
  const { context, page, errors } = await openPage(browser);
  const note = voiceNote();
  const outside = [];
  page.on("request", (request) => {
    if (request.method() !== "GET" || !request.url().startsWith(origin))
      outside.push(`${request.method()} ${request.url()}`);
  });
  await press(page, "Start your own");
  await resize(page, "say");
  await page.locator("input[type=file]").setInputFiles(note);
  await press(page, "Next");
  await resize(page, "names");
  for (const [label, name] of [
    ["Your first name", "Krish"],
    ["First mate", "Dan"],
    ["Second mate", "Priya"],
    ["Third mate", "Jo"],
  ])
    await page.getByLabel(label, { exact: true }).fill(name);
  await press(page, "Next");
  await page.getByLabel("What you said, in a few words").fill("Nine defeats but we are staying up");
  await page.getByLabel("Your club").selectOption({ label: "Man Utd" });
  await resize(page, "words");
  await press(page, "Make the call");
  await page.locator("canvas").waitFor();
  await see(page, "Send it");
  await resize(page, "send");
  await press(page, "Send it");
  await see(page, "Somebody answered");
  const [[name, type, size]] = await page.evaluate(() => window.shared);
  assert.match(name, /^youre-on\.(mp4|webm)$/);
  assert.match(type, /^video\//);
  assert(size > 50_000, `the video is ${size} bytes`);

  // A reply can take hours: the call is still here after the page has gone.
  await page.reload();
  await see(page, "Somebody answered");
  assert.match(await line(page), /when Dan, Priya or Jo answers/);
  await resize(page, "wait");
  await press(page, "Somebody answered");
  await resize(page, "who");
  // Analytics must never read these buttons: they carry people's names.
  assert.equal(
    await page
      .getByRole("button", { name: "Dan", exact: true })
      .evaluate((item) => !!item.closest(".ph-no-capture")),
    true,
  );
  await press(page, "Dan");
  await resize(page, "answer");
  await page.locator("input[type=file]").setInputFiles(note);
  await page.getByLabel("What Dan said, in a few words").fill("The owners have ruined us");
  await resize(page, "answer words");
  await press(page, "Open the result");
  await see(page, "Send the result", 45_000);
  assert.equal(
    await line(page),
    `I’m going by the league table saved on ${savedOn}. Krish brought up going down. Man Utd are 17th, one point above the bottom three. I can’t check the owners. I only have the league table. The rest is for you two to argue.`,
  );
  await resize(page, "done");
  await press(page, "Send the result");
  assert.equal(await page.evaluate(() => window.shared.length), 1);

  // The promise on the page: no voice, name or opinion leaves the device.
  assert.deepEqual(outside, []);
  const sent =
    asked.join(" ") +
    (await page.evaluate(() =>
      performance
        .getEntries()
        .map((e) => e.name)
        .join(" "),
    ));
  assert.doesNotMatch(decodeURIComponent(sent), /Krish|Dan\b|Priya\b.*Jo|staying up|ruined/);

  await press(page, "Start another");
  await see(page, "Record");
  await page.reload();
  await see(page, "Hear Sam");
  await context.close();
  assert.deepEqual(errors, []);
}

async function withoutHelp(browser) {
  // No microphone, then a table the ingest has stopped saving.
  const { context, page } = await openPage(browser, { permissions: [] });
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("no", "NotAllowedError");
    };
  });
  await press(page, "Hear Sam");
  await press(page, "Skip");
  await press(page, "Answer Sam");
  await page.getByText(/can’t use your microphone/).waitFor();
  await see(page, "Let Priya answer");
  await resize(page, "no microphone");
  await context.close();
}

const listening = (page) =>
  page.evaluate(
    () =>
      window.mics.flatMap((mic) => mic.getTracks()).filter((track) => track.readyState === "live")
        .length,
  );
const step = (page) => page.locator(".call-screen").getAttribute("data-step");

/** Nobody is recorded after they have cancelled, left, hidden the page or
 *  gone back, however slowly the countdown or the microphone arrives. */
async function movingOn(browser) {
  const { context, page, errors } = await openPage(browser);
  await page.route("**/youre-on/countdown.mp3", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 900));
    await route.continue();
  });
  const toReady = async () => {
    await press(page, "Hear Sam");
    await press(page, "Skip");
  };

  await toReady();
  await press(page, "Answer Sam");
  await press(page, "Cancel");
  assert.equal(await listening(page), 0, "Cancel turns the microphone off at once");
  await page.waitForTimeout(1_800);
  assert.equal(await step(page), "ready", "a late countdown does not start");
  assert.equal(await listening(page), 0);

  await press(page, "Answer Sam");
  await page.waitForFunction(() => window.mics.length === 2);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await see(page, "Answer Sam", 3_000);
  assert.equal(await listening(page), 0, "a hidden page does not listen");
  await page.evaluate(() => delete document.hidden);

  // Starting the show talks over the call: it ends, and the screen says so.
  await press(page, "Answer Sam");
  await see(page, "Done");
  await page.evaluate(async () => {
    const { playerStore } = await import("/src/lib/player-store.ts");
    void playerStore.play({ id: "test", title: "Test", audioUrl: "/youre-on/open.mp3" });
  });
  await see(page, "Answer Sam", 5_000);
  assert.equal(await listening(page), 0);
  await page.evaluate(async () => {
    const { playerStore } = await import("/src/lib/player-store.ts");
    playerStore.pause();
  });

  // Leaving while the countdown loads.
  await page.reload();
  await see(page, "Hear Sam");
  await page.waitForTimeout(600);
  await toReady();
  await press(page, "Answer Sam");
  await page.waitForFunction(() => window.mics.length === 1);
  await page.locator("nav a:visible", { hasText: "Settings" }).click();
  await page.waitForURL(origin + "/settings");
  await page.waitForTimeout(1_500);
  assert.equal(await listening(page), 0, "leaving turns the microphone off");
  assert.deepEqual(
    await page.evaluate(() => window.engines.map((engine) => engine.state)),
    ["closed"],
    "leaving closes the sound engine and starts no other",
  );
  // Left in call mode, an iPhone plays the daily show like a phone call.
  assert.equal(await page.evaluate(() => navigator.audioSession.type), "auto");
  await context.close();
  assert.deepEqual(errors, []);
}

/** Going back while a voice arrives must not put it under another name. */
async function rightName(browser) {
  const { context, page, errors } = await openPage(browser);
  await press(page, "Start your own");
  await page.locator("input[type=file]").setInputFiles(voiceNote());
  // A wrong file can be replaced, with or without a microphone.
  await see(page, "Next");
  assert.equal(await page.locator("input[type=file]").count(), 1);
  await resize(page, "a voice note is in");
  await press(page, "Next");
  for (const [label, name] of [
    ["Your first name", "Krish"],
    ["First mate", "Dan"],
    ["Second mate", "Priya"],
    ["Third mate", "Jo"],
  ])
    await page.getByLabel(label, { exact: true }).fill(name);
  await press(page, "Next");
  await page.getByLabel("Your club").selectOption({ label: "Arsenal" });
  await press(page, "Make the call");
  await see(page, "Send it");
  await press(page, "Later");
  await press(page, "Somebody answered");
  await press(page, "Dan");
  await page.evaluate(() => (window.micDelay = 700));
  await press(page, "Record them");
  await press(page, "Back");
  await page.waitForTimeout(1_200);
  assert.equal(await listening(page), 0, "Back calls off a microphone that is still opening");
  assert.equal(await step(page), "who");
  await press(page, "Jo");
  assert.match(await line(page), /^Add Jo’s voice note/);
  await context.close();
  assert.deepEqual(errors, []);
}

test("You're on", { timeout: 240_000, concurrency: true }, async (t) => {
  await startApp(t);
  const browser = await launchBrowser([
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=user-gesture-required",
  ]);
  t.after(() => browser.close());
  // Compile the page once before several copies ask for it together.
  await (await openPage(browser)).context.close();
  await Promise.all([
    t.test("Sam's call plays through and opens its result", () => samsCall(browser)),
    t.test("a fan answers Sam in their own voice", () => answerSam(browser)),
    t.test("a call is made, sent, kept, answered and checked", () => ownCall(browser)),
    t.test("it still works with no microphone", () => withoutHelp(browser)),
    t.test("nobody is recorded after they have moved on", () => movingOn(browser)),
    t.test("a voice stays under the right name", () => rightName(browser)),
  ]);
  await t.test("opening the page asks the database for nothing", async () => {
    const before = asked.length;
    const page = await browser.newPage();
    assert.equal((await page.goto(page_)).status(), 200);
    assert.equal(asked.length, before);
    await page.close();
  });
});
