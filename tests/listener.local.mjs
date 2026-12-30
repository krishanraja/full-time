// Run with pnpm run test:listener. Use a separate dev root so Vite cannot
// inject real .env values or rewrite the working tree's generated routes.
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createServer as listen, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { isolateListener, launchBrowser, observeAudio } from "./browser.local.mjs";

const origin = "http://127.0.0.1:3480";
const today = origin + "/?fixture=today";

async function startFixture(t) {
  const root = process.cwd();
  const directory = mkdtempSync(join(tmpdir(), "full-time-listener-"));
  let server;
  t.after(async () => {
    try {
      await server?.close();
    } finally {
      process.chdir(root);
      rmSync(directory, { recursive: true, force: true });
    }
  });
  for (const entry of ["src", "public", "tsconfig.json", "vite.config.ts", "package.json"]) {
    cpSync(entry, join(directory, entry), { recursive: true });
  }
  // A tsconfig in the active source tree would reload a developer’s
  // running app during this test. Only share the installed dependencies.
  const packages = join(root, "node_modules");
  symlinkSync(packages, join(directory, "node_modules"), "junction");
  isolateListener();
  process.chdir(directory);
  const { createServer } = await import("vite");
  server = await createServer({
    logLevel: "error",
    envFile: false,
    // The dependency directory above is a symlink. Do not replace the
    // running developer server's optimised modules (or let it replace ours).
    cacheDir: join(directory, ".vite"),
    server: {
      host: "127.0.0.1",
      port: 3480,
      strictPort: true,
      hmr: false,
      fs: { allow: [directory, packages] },
    },
  });
  await server.listen();
}

const button = (p, name) => p.getByRole("button", { name, exact: typeof name === "string" });

async function keyboardDrawer(page, trigger, check) {
  const dialog = page.getByRole("dialog");
  await trigger.press("Enter");
  await dialog.waitFor();
  await page.waitForFunction(() => !!document.activeElement?.closest("[role=dialog]"));
  await check(dialog);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    assert(
      await dialog.evaluate((el) => el.contains(document.activeElement)),
      "focus left the dialog",
    );
  }
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert(
    await trigger.evaluate((el) => el === document.activeElement),
    "focus did not return to the opener",
  );
}

async function reloadPlayer(context) {
  const page = await context.newPage();
  const entry = "**/*tanstack-start-dev-client-entry*";
  await page.route(entry, (route) => route.abort());
  await Promise.all([page.waitForRequest(entry), page.goto(today)]);
  const help = page.locator(".opening-help");
  const reload = page.getByRole("link", { name: "Reload page" });
  await help.waitFor({ state: "attached" });
  assert(await help.isHidden(), "no error before the player has had time to start");
  // Advance only this reveal, including when reduced motion is enabled.
  await help.evaluate((element) => {
    for (const animation of element.getAnimations()) animation.finish();
  });
  await reload.waitFor();
  assert.equal(await reload.evaluate((link) => link.href), today);
  await page.unroute(entry);
  await Promise.all([page.waitForEvent("domcontentloaded"), reload.press("Enter")]);
  await button(page, /^Play The Reporter/).waitFor();
  assert.equal(page.url(), today);
  await help.waitFor({ state: "detached" });
  assert.equal(await page.locator("audio").count(), 0);
  await page.close();
}

async function playToday(context) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (/hydrat|did not match/i.test(m.text()) && ["error", "warning"].includes(m.type()))
      errors.push(m.text());
  });
  await observeAudio(page);
  await page.addInitScript(() => {
    window.pulses = [];
    Object.defineProperty(navigator, "vibrate", {
      value: (pattern) => {
        window.pulses.push(pattern);
        return true;
      },
    });
  });
  const entry = "**/*tanstack-start-dev-client-entry*";
  const resume = Promise.withResolvers();
  await page.route(entry, async (route) => {
    await resume.promise;
    await route.continue();
  });
  try {
    await Promise.all([page.waitForRequest(entry), page.goto(today, { waitUntil: "commit" })]);
    const pending = button(page, "Loading player");
    await pending.waitFor();
    assert(await pending.isDisabled());
    assert.equal(await page.evaluate(() => window.sounds.length), 0);
  } finally {
    resume.resolve();
  }
  await button(page, /^Play The Reporter/).press("Enter");
  await page.waitForFunction(() =>
    window.sounds.some((a) => !a.paused && !a.muted && a.currentTime > 0.2 && !a.error),
  );
  await button(page, /^Pause The Reporter/).press("Space");
  assert.deepEqual(
    await page.evaluate(() => window.pulses),
    [8, 4],
    "one tap on Play and one softer pulse on Pause",
  );
  assert(
    await page.evaluate(
      () =>
        window.sounds.length === 1 &&
        window.sounds[0].paused &&
        window.sounds[0].src.startsWith("blob:") &&
        window.sounds[0].duration === 12,
    ),
  );
  await keyboardDrawer(page, button(page, "Read show"), async (dialog) => {
    await dialog.getByText(/local preview plays a test tone/i).waitFor();
  });
  await keyboardDrawer(page, button(page, "Show me why"), async (dialog) => {
    await dialog.getByText(/Shots after 60 minutes: 7/).waitFor();
    await button(dialog, "Next").press("Space");
    await dialog.getByText(/Timing alone cannot tell us/).waitFor();
  });
  await keyboardDrawer(page, button(page, /playback speed and skip/i), async (dialog) => {
    const speed = button(dialog, "1.5x");
    await speed.press("Space");
    assert.equal(await speed.getAttribute("aria-pressed"), "true");
    const progress = dialog.getByRole("slider");
    const before = Number(await progress.inputValue());
    await progress.press("ArrowRight");
    assert.equal(Number(await progress.inputValue()), before + 1);
  });
  // Sharing sends this exact show, plain, and nothing else from the address.
  await page.evaluate(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data) => {
        window.shared = data;
      },
    });
  });
  await button(page, "Share this show").press("Enter");
  const sent = await page.waitForFunction(() => window.shared);
  const { title, url } = await sent.jsonValue();
  assert.match(title, /^The Reporter on /);
  assert.match(new URL(url).search, /^\?drop=[^&]+&pundit=zen$/);
  await button(page, "The Gaffer").press("Enter");
  await button(page, /^Play The Gaffer/).waitFor();
  await button(page, /^Earlier match:/).press("Enter");
  await button(page, /^The Reporter, no show/).waitFor();
  assert.equal(await button(page, "The Gaffer").getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator(".today-rail [aria-disabled=false]").count(), 2);
  assert(await page.evaluate(() => window.sounds.every((a) => a.paused)));
  assert.deepEqual(errors, []);
  await page.close();
}

// Read the same synthetic audio the preview plays. Serve it on loopback
// so the ordinary release reader and the replay transport both run.
async function releasePage(context, now = "2026-09-20T22:58:00.000Z") {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(today);
  await button(page, /^Play The Reporter/).waitFor();
  const { first, next, alternate, wave } = await page.evaluate(async () => {
    const { todayFixture, fixtureVariant } = await import("/src/fixtures/today.ts");
    const { editionEpisode } = await import("/src/lib/today-show-model.ts");
    const [latest, , earlier] = todayFixture("zen").matches;
    const first = fixtureVariant(earlier.dropId, "zen");
    const next = fixtureVariant(latest.dropId, "zen");
    first.matches = [earlier];
    next.matches = [latest, earlier];
    const tone = await fetch(editionEpisode(first, earlier.fixture).audioUrl);
    const reader = new FileReader();
    const wave = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result.split(",")[1]);
      reader.onerror = reject;
      tone.blob().then((blob) => reader.readAsDataURL(blob), reject);
    });
    const alternate = fixtureVariant(earlier.dropId, "stats");
    return { first, next, alternate, wave };
  });
  const body = Buffer.from(wave, "base64");
  const media = origin + "/local-tone.wav";
  for (const data of [first, next, alternate]) {
    Object.assign(data.variant, {
      audio_url: media,
      audio_bytes: body.length,
      published_at: "2026-09-20T23:00:00.000Z",
    });
  }
  first.variant.published_at = alternate.variant.published_at = "2026-09-15T06:00:00.000Z";
  // Chromium can restart at zero on a seek if the test transport ignores
  // Range. Give the tone the same single-range support as released media.
  await page.route(media, (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? "");
    const start = Number(range?.[1] ?? 0);
    const end = Math.min(Number(range?.[2] || body.length - 1), body.length - 1);
    const headers = { "Accept-Ranges": "bytes" };
    if (range) headers["Content-Range"] = `bytes ${start}-${end}/${body.length}`;
    return route.fulfill({
      status: range ? 206 : 200,
      contentType: "audio/wav",
      headers,
      body: body.subarray(start, end + 1),
    });
  });
  const feed = { current: first };
  await page.route(origin + "/api/public/drops/today?*", (r) => r.fulfill({ json: feed.current }));
  const exact = origin + "/api/public/drops/" + first.drop.id + "/variants/zen";
  await observeAudio(page);
  // The second page exercises ordinary Today without the preview flag.
  // Keep both providers off. Simulate the guest preference in memory.
  await page.addInitScript(() => {
    window.__ftPrivateReturn = true;
  });
  const choices = [];
  await page.route(origin + "/api/profile/pundit", (route) => {
    const request = route.request();
    if (request.method() === "GET")
      return route.fulfill({ json: { pundit: choices.at(-1) ?? null, source: null } });
    if (request.method() !== "PUT") return route.fallback();
    const { pundit } = request.postDataJSON();
    choices.push(pundit);
    return route.fulfill({ json: { ok: true, pundit } });
  });
  await page.clock.install({ time: new Date(now) });
  await page.goto(origin + "/?pundit=zen", { waitUntil: "domcontentloaded" });
  return { page, first, next, alternate, errors, exact, feed, choices };
}

const audible = () => window.sounds.some((a) => !a.paused && !a.muted && a.currentTime > 0.1);

async function retryVoice(context) {
  const { page, first, alternate, errors, exact, choices } = await releasePage(context);
  let checks = 0;
  await page.route(exact, (r) => r.fulfill({ json: first }));
  await page.route(exact.replace(/zen$/, "stats"), (r) => {
    checks++;
    return checks === 1
      ? r.fulfill({ status: 404, json: { code: "variant_unavailable" } })
      : r.fulfill({ json: alternate });
  });
  const reporter = button(page, "The Reporter");
  await button(page, "The Numbers Guy").press("Enter");
  await button(page, "Retry").waitFor({ timeout: 5000 });
  assert.equal(await reporter.getAttribute("aria-pressed"), "true");
  assert.deepEqual(choices, []);
  const saved = page.waitForRequest((r) => r.method() === "PUT", { timeout: 5000 });
  await button(page, "Retry").press("Enter");
  await saved;
  await button(page, /^Play The Numbers Guy/).waitFor({ timeout: 5000 });
  assert.deepEqual(choices, ["stats"]);
  assert.equal(checks, 2);
  assert.equal(await button(page, "The Numbers Guy").getAttribute("aria-disabled"), "false");
  assert(await page.evaluate(() => window.sounds.some((a) => a.paused && a.hasAttribute("src"))));
  await page.getByRole("link", { name: "Teams", exact: true }).press("Enter");
  await page.waitForURL(origin + "/following");
  await page.waitForFunction(
    () =>
      window.sounds.every((a) => a.paused && !a.hasAttribute("src")) &&
      !navigator.mediaSession.metadata,
    undefined,
    { timeout: 5000 },
  );
  assert.equal(await button(page, /^Open player for/).count(), 0);
  assert.deepEqual(choices, ["stats"]);
  assert.deepEqual(errors, []);
  await page.close();
}

async function sharedHistory(context) {
  const { page, first, errors, exact } = await releasePage(context);
  const missing = "aaaabbbb-aabb-4ccc-8ddd-12345678abce";
  const link = origin + "/?drop=" + missing + "&pundit=zen";
  const latest = page.getByRole("link", { name: "Open latest show" });
  const play = button(page, /^(Play|Resume) The Reporter on Arsenal/);
  const pause = button(page, /^Pause The Reporter/);
  await page.route(exact, (r) => r.fulfill({ json: first }));
  await page.route(origin + "/api/public/drops/today?*drop=" + missing, (r) =>
    r.fulfill({
      json: {
        ...first,
        state: "variant_unavailable",
        drop: null,
        variant: null,
        latest: null,
        fixture: null,
        proofCards: [],
      },
    }),
  );
  try {
    await page.goto(link, { waitUntil: "domcontentloaded" });
    await latest.press("Enter");
    await play.press("Enter");
    await page.waitForFunction(audible);
    await pause.press("Space");
    await page.goBack();
    await latest.waitFor({ timeout: 5000 });
    assert.equal(await play.count(), 0);
    await page.goForward();
    await button(page, /^Resume The Reporter/).press("Space");
    await page.waitForFunction(audible);
    await page.goBack();
    await page.getByText(/Pause to .*link/).waitFor({ timeout: 5000 });
    assert(await page.evaluate(audible));
    await pause.press("Space");
    await latest.waitFor({ timeout: 5000 });
    assert.equal(await play.count(), 0);
    await page.waitForFunction(
      () => document.activeElement?.textContent === "Open latest show",
      undefined,
      { timeout: 2500 },
    );
    assert.equal(await page.getByText("That show is no longer available.").count(), 0);
    assert(await page.evaluate(() => window.sounds.every((a) => a.paused)));
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function resumeBookmark(context) {
  const { page, first, alternate, errors, exact } = await releasePage(context);
  await page.route(exact, (r) => r.fulfill({ json: first }));
  await page.route(exact.replace(/zen$/, "stats"), (r) => r.fulfill({ json: alternate }));
  await button(page, /^Play The Reporter/).press("Enter");
  await page.waitForFunction(audible);
  await button(page, /^Pause The Reporter/).press("Space");
  await page.getByRole("slider").fill("6");
  await page.waitForFunction(
    () => window.sounds[0].currentTime === 6 && !window.sounds[0].seeking,
    undefined,
    { timeout: 4000 },
  );
  await button(page, "The Numbers Guy").press("Enter");
  await button(page, /^Play The Numbers Guy/).waitFor({ timeout: 5000 });
  await button(page, "The Reporter").press("Enter");
  await button(page, /^Resume The Reporter from 0:06/).waitFor({ timeout: 5000 });
  await button(page, /playback speed and skip/i).press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Resume", { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await dialog.getByRole("slider").inputValue(), "6");
  await button(dialog, "Resume").press("Enter");
  await page.waitForFunction(() =>
    window.sounds.some((a) => !a.paused && !a.muted && a.currentTime >= 6),
  );
  assert.deepEqual(errors, []);
  await page.close();
}

async function resumeDuringCheck(context) {
  // Start after London midnight. The next edition is already eligible,
  // so this exercises the timer independently of the calendar change.
  const { page, next, errors, exact, feed } = await releasePage(context, "2026-09-20T23:01:00Z");
  await button(page, /^Play The Reporter on Arsenal/).press("Enter");
  await page.waitForFunction(audible);
  await button(page, /^Pause The Reporter/).press("Space");
  const resume = button(page, /^Resume The Reporter/);
  await resume.waitFor();

  const pending = Promise.withResolvers();
  let checks = 0;
  await page.route(exact, async (route) => {
    checks++;
    await pending.promise;
    await route.fulfill({ status: 404, json: { code: "variant_unavailable" } });
  });
  feed.current = { ...next, matches: next.matches.slice(0, 1) };
  try {
    const check = page.waitForRequest(exact, { timeout: 5000 });
    // No focus or visibility event. A previously buffered recording can
    // otherwise be resumed indefinitely while this tab stays in view.
    await page.clock.fastForward(62_000);
    await check;
    await resume.press("Enter");
    await page.waitForFunction(audible);
  } finally {
    pending.resolve();
  }
  await button(page, /^Play The Reporter on Man City/).waitFor({ timeout: 5000 });
  assert.equal(checks, 1);
  assert(
    await page.evaluate(
      () => window.sounds.every((a) => a.paused) && !navigator.mediaSession.metadata,
    ),
  );
  assert.deepEqual(errors, []);
  await page.close();
}

async function withdrawPausedMiniPlayer(context) {
  const { page, first, exact, errors } = await releasePage(context);
  let held = false;
  await page.route(exact, (route) =>
    held
      ? route.fulfill({ status: 404, json: { code: "variant_unavailable" } })
      : route.fulfill({ json: first }),
  );
  try {
    await button(page, /^Play The Reporter on Arsenal/).press("Enter");
    await page.waitForFunction(audible);
    await button(page, /^Pause The Reporter/).press("Space");
    await page.getByRole("link", { name: "Teams", exact: true }).press("Enter");
    const mini = button(page, /^Open player for/);
    await mini.waitFor();
    await mini.focus();
    held = true;
    await page.clock.fastForward(62_000);
    await page.getByText("That show is no longer available.").waitFor({ timeout: 5000 });
    assert.equal(await mini.count(), 0);
    assert(
      await page.evaluate(
        () =>
          window.sounds.every((a) => a.paused && !a.hasAttribute("src")) &&
          !navigator.mediaSession.metadata,
      ),
    );
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function replayAfterMidnight(context) {
  const { page, first, next, errors, exact, feed } = await releasePage(context);
  let withdrawn = false;
  await page.route(exact, (r) =>
    withdrawn
      ? r.fulfill({ status: 404, json: { code: "variant_unavailable" } })
      : r.fulfill({ json: first }),
  );
  await button(page, /^Play The Reporter on Arsenal/).press("Enter");
  await page.waitForFunction(audible);
  await page.evaluate(() => {
    const a = window.sounds[0];
    a.currentTime = a.duration - 0.1;
  });
  await button(page, /^Replay The Reporter/).waitFor();
  feed.current = next;
  await page.clock.fastForward(15 * 60_000);
  const latest = button(page, /^Play The Reporter on Man City/);
  await latest.waitFor();
  await page.getByRole("link", { name: "Teams", exact: true }).press("Enter");
  await button(page, "Replay").press("Enter");
  await page.waitForFunction(audible);
  await page.getByRole("link", { name: "Today", exact: true }).press("Enter");
  const pause = button(page, /^Pause The Reporter on Arsenal/);
  await pause.waitFor({ timeout: 5000 });
  await pause.press("Space");
  await button(page, /^Resume The Reporter on Arsenal/).press("Enter");
  await page.waitForFunction(audible);
  withdrawn = true;
  next.matches = next.matches.slice(0, 1);
  // A corrected device clock must not keep the old release green.
  await page.clock.setSystemTime(new Date("2026-09-20T23:02:00.000Z"));
  await page.clock.fastForward(62000);
  await latest.waitFor({ timeout: 5000 });
  await page
    .locator('[aria-live="polite"]')
    .getByText(/previous show is no longer available/i)
    .waitFor({ timeout: 5000 });
  assert(await page.evaluate(() => window.sounds.every((a) => a.paused)));
  assert.deepEqual(errors, []);
  await page.close();
}

// Both names of a board: drawn, inside their own half, clear of the seal.
async function namesFit(page, board, where, smallest = 20) {
  const sides = await page.evaluate(async (selector) => {
    await document.fonts.ready;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const root = document.querySelector(selector);
    const seal = root.querySelector(".match-split-seal").getBoundingClientRect();
    const x = seal.left + seal.width / 2;
    const y = seal.top + seal.height / 2;
    return [...root.querySelectorAll(".match-split-half")].map((half) => {
      const name = half.querySelector(".match-split-name");
      const box = name.getBoundingClientRect();
      const side = half.getBoundingClientRect();
      const nearX = Math.max(box.left, Math.min(x, box.right));
      const nearY = Math.max(box.top, Math.min(y, box.bottom));
      return {
        name: name.textContent,
        shown: getComputedStyle(name).visibility === "visible",
        height: box.height,
        inside: box.left >= side.left && box.right <= side.right && box.bottom <= side.bottom,
        clear: Math.hypot(nearX - x, nearY - y) >= seal.width / 2,
      };
    });
  }, board);
  assert.equal(sides.length, 2);
  for (const side of sides) {
    assert(side.shown, `${side.name} is not drawn ${where}`);
    assert(side.height >= smallest, `${side.name} is ${side.height}px high ${where}`);
    assert(side.inside, `${side.name} leaves its half ${where}`);
    assert(side.clear, `${side.name} meets the seal ${where}`);
  }
}

// The split board sizes each club's name from a measured width, with no
// measuring in the browser. Prove it on the three fixture matches: no name
// meets the seal, each stays inside its own half, and nothing scrolls. First
// on a first visit, while the analytics question takes part of the screen,
// then without it, and in the full player.
async function splitBoardFits(context) {
  const page = await context.newPage();
  try {
    await page.goto(today);
    await button(page, /^Play The Reporter/).waitFor();
    const refuse = button(page, "No, thanks");
    await refuse.waitFor();
    for (const [index, home] of ["Man City", "Tottenham", "Arsenal"].entries()) {
      if (index) await button(page, /^Earlier match:/).press("Enter");
      await page.waitForFunction(
        (name) => document.querySelector(".match-split-name")?.textContent === name,
        home,
      );
      for (const [width, height] of [
        [360, 640],
        [390, 664],
        [375, 667],
        [375, 812],
        [390, 844],
        [393, 852],
      ]) {
        await page.setViewportSize({ width, height });
        await namesFit(page, ".today-graphic", `on a first visit at ${width}x${height}`);
      }
      await button(page, /playback speed and skip/).press("Enter");
      await page.getByRole("dialog").waitFor();
      for (const [width, height] of [
        [320, 568],
        [390, 664],
        [375, 667],
        [390, 844],
        [844, 390],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height });
        await namesFit(page, ".expanded-player", `in the full player at ${width}x${height}`, 16);
        // Its seal must not draw from the ids of the board hidden behind it.
        assert(
          await page.evaluate(() => {
            const ids = [...document.querySelectorAll("svg [id]")].map((el) => el.id);
            return new Set(ids).size === ids.length;
          }),
          `two seals share an id at ${width}x${height}`,
        );
        // The line that says the voice is synthetic is on screen with it.
        assert(
          await page
            .getByText("Synthetic voice. No broadcast audio.")
            .evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight),
          `the synthetic voice line is off the full player at ${width}x${height}`,
        );
      }
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
    await refuse.click();
    await page.reload();
    await button(page, /^Play The Reporter/).waitFor();
    for (const [index, home] of ["Man City", "Tottenham", "Arsenal"].entries()) {
      if (index) await button(page, /^Earlier match:/).press("Enter");
      await page.waitForFunction(
        (name) => document.querySelector(".match-split-name")?.textContent === name,
        home,
      );
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [768, 1024],
        [844, 390],
        [1440, 900],
      ]) {
        await page.setViewportSize({ width, height });
        await namesFit(page, ".today-graphic", `at ${width}x${height}`);
        assert(
          await page
            .locator("#screen")
            .evaluate(
              (el) => el.clientWidth === el.scrollWidth && el.clientHeight === el.scrollHeight,
            ),
          `unexpected scrolling on ${home} at ${width}x${height}`,
        );
        // On a tablet the date sits between the wordmark and the navigation.
        // It broke onto two lines there, under the refresh icon.
        if (width === 768) {
          const date = await page.evaluate(() => {
            const el = document.querySelector(".today-date");
            const words = document.createRange();
            words.selectNodeContents(el.querySelector("time")?.parentElement ?? el);
            const lines = new Set(
              [...words.getClientRects()]
                .filter((box) => box.width > 0)
                .map((box) => Math.round(box.top / 4)),
            );
            const text = words.getBoundingClientRect();
            const icon = el.querySelector("svg")?.getBoundingClientRect();
            const home = document.querySelector('header a[aria-label="Full Time home"]');
            const nav = document.querySelector('header nav[aria-label="Primary"] a');
            return {
              lines: lines.size,
              left: text.left,
              right: Math.max(text.right, icon?.right ?? 0),
              iconGap: icon ? icon.left - text.right : null,
              homeRight: home.getBoundingClientRect().right,
              navLeft: nav.getBoundingClientRect().left,
            };
          });
          assert.equal(date.lines, 1, `the date takes ${date.lines} lines at ${width}x${height}`);
          assert(date.left >= date.homeRight, "the date runs under the wordmark at 768px");
          assert(date.right <= date.navLeft, "the date runs under the navigation at 768px");
          if (date.iconGap !== null)
            assert(date.iconGap >= 0, "the refresh icon sits on the date at 768px");
        }
      }
    }
  } finally {
    await page.close();
  }
}

// The analytics question takes a row of the screen. On every phone Play must
// stay in sight and pressable while it is there, and answering by keyboard
// must not throw the listener back to the top of the page.
async function analyticsQuestion(context) {
  const page = await context.newPage();
  try {
    // An answer given earlier in this run would hide the question.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("asked")) {
        sessionStorage.setItem("asked", "1");
        localStorage.removeItem("full-time:analytics-consent");
      }
    });
    await page.goto(today);
    await button(page, /^Play The Reporter/).waitFor();
    const banner = page.getByRole("region", { name: "Analytics choice" });
    await banner.waitFor();
    for (const [width, height] of [
      [320, 568],
      [360, 640],
      [390, 844],
      [568, 320],
      [667, 375],
      [844, 390],
      [768, 1024],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      const seen = await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const play = document.querySelector(".today-transport .transport-button");
        const box = play.getBoundingClientRect();
        const banner = document.querySelector(".consent-banner").getBoundingClientRect();
        const reaches = (x, y) => play.contains(document.elementFromPoint(x, y));
        const [no, yes] = [...document.querySelectorAll(".consent-banner button")].map((b) =>
          b.getBoundingClientRect(),
        );
        return {
          whole:
            reaches(box.left + 2, box.top + 2) &&
            reaches(box.right - 2, box.bottom - 2) &&
            box.bottom <= banner.top,
          inside: banner.left >= 0 && banner.right <= innerWidth && banner.bottom <= innerHeight,
          equal: Math.abs(no.width - yes.width) < 1 && Math.abs(no.height - yes.height) < 1,
          target: Math.min(no.height, yes.height),
        };
      });
      const where = `at ${width}x${height}`;
      assert(seen.whole, `the analytics question covers Play ${where}`);
      assert(seen.inside, `the analytics question leaves the screen ${where}`);
      assert(seen.equal, `one answer is drawn larger than the other ${where}`);
      assert(seen.target >= 44, `an answer is under 44px ${where}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await banner.getByRole("link", { name: "Privacy" }).focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "No, thanks");
    assert.equal(
      await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle),
      "solid",
    );
    await page.keyboard.press("Enter");
    await banner.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement.id), "screen");
    await page.reload();
    await button(page, /^Play The Reporter/).waitFor();
    assert.equal(await banner.count(), 0);
    // A browser that will not store the answer still takes it, for this page.
    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("blocked", "SecurityError");
      };
    });
    await page.evaluate(() => {
      localStorage.removeItem("full-time:analytics-consent");
      dispatchEvent(new Event("storage"));
    });
    await button(page, "No, thanks").press("Enter");
    await banner.waitFor({ state: "detached" });
    await button(page, /^Earlier match:/).press("Enter");
    await button(page, /^Play .* on Tottenham/).waitFor();
    assert.equal(await banner.count(), 0);
  } finally {
    await page.close();
  }
}

// Force a paint between server-rendered sections. Ordinary localhost loads
// can deliver the whole document in one frame and hide a 200+ px jump.
//
// Once as someone who has answered the analytics question sees it, with the
// mark the head script sets, and once with the question on screen.
async function streamedLayout(context, width, height, served, asked) {
  const html = asked ? served : served.replace("<html ", '<html data-analytics-answered="" ');
  assert(asked || html !== served, "mark the page as answered");
  const page = await context.newPage();
  await page.setViewportSize({ width, height });
  await page.route(origin + "/blank", (r) =>
    r.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto(origin + "/blank");
  await page.evaluate(() => {
    document.open();
  });
  const stops = [
    '<section aria-labelledby="pundit-rail-label"',
    '<section aria-label="Player"',
    '<div class="today-options',
    '<div class="today-spacer',
    '<nav aria-label="Primary"',
    null,
  ];
  const rows = [];
  let start = 0;
  for (const marker of stops) {
    const end = marker ? html.indexOf(marker, start) : html.length;
    assert(end > start, `missing SSR marker ${marker}`);
    await page.evaluate(
      (part) => {
        document.write(part);
      },
      html.slice(start, end),
    );
    if (!start) {
      await page.waitForFunction(
        () => getComputedStyle(document.querySelector(".app-frame")).display === "flex",
      );
      await page.evaluate(() =>
        Promise.all(
          ["760 20px Ancizar Serif Variable", "480 20px Schibsted Grotesk Variable"].map((font) =>
            document.fonts.load(font),
          ),
        ),
      );
    }
    if (!marker) await page.evaluate(() => document.close());
    rows.push(
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const graphic = document.querySelector(".today-graphic");
        const score =
          graphic && getComputedStyle(graphic).visibility === "hidden"
            ? ".today-board > p"
            : ".today-graphic > div";
        return [score, ".today-rail", ".today-transport"].map(
          (q) => document.querySelector(q)?.getBoundingClientRect().top ?? null,
        );
      }),
    );
    start = end;
  }
  // An enabled browser can be waiting for its scripts, or never get them.
  // In a narrow landscape column the two crests can cover the score and a
  // long club name can shrink below seven pixels until ResizeObserver runs.
  assert.equal(await page.locator(".consent-banner").isVisible(), asked);
  if (width === 500 || width === 568) {
    assert.equal(await page.locator(".today-graphic").isVisible(), false);
    const score = page.locator(".today-board > p");
    assert(await score.isVisible(), "show the plain score even before the player starts");
    assert.match(await score.innerText(), /Sunderland/);
  } else {
    assert(await page.locator(".today-graphic").isVisible(), "keep the full match seal");
  }
  const final = rows.at(-1);
  assert(final.every(Number.isFinite));
  for (const [i, row] of rows.entries()) {
    row.forEach((y, j) => {
      if (y !== null)
        assert(
          Math.abs(y - final[j]) <= 4,
          `stage ${i}, panel ${j} moved from ${y} to ${final[j]}`,
        );
    });
  }
  // The shortest sideways phone scrolls behind the question. Nothing else may.
  if (!asked || height > 480)
    assert(
      await page
        .locator("#screen")
        .evaluate((el) => el.clientWidth === el.scrollWidth && el.clientHeight === el.scrollHeight),
      "unexpected scrolling",
    );
  await page.close();
}

// A slow line delivers the page in pieces. Hold each one long enough to paint:
// the question must appear at the foot and stay there, not fall from the top.
async function arrivesInParts(context, served) {
  const cuts = [
    '<section aria-label="Analytics choice"',
    '<div id="screen"',
    '<section aria-labelledby="pundit-rail-label"',
    '<section aria-label="Player"',
    '<nav aria-label="Primary" class="',
  ];
  const pieces = [];
  let start = 0;
  for (const cut of cuts) {
    const end = served.indexOf(cut, start + 1);
    if (end < 0) continue;
    pieces.push(served.slice(start, end));
    start = end;
  }
  pieces.push(served.slice(start));
  assert(pieces.length >= 5, `the page came in ${pieces.length} pieces`);
  const slow = "http://127.0.0.1:3481";
  const server = listen(async (req, res) => {
    if (req.url !== "/?fixture=today") {
      const passed = request(origin + req.url, { headers: req.headers }, (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      });
      passed.on("error", () => res.destroy());
      return void passed.end();
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    for (const piece of pieces) {
      res.write(piece);
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    res.end();
  });
  await new Promise((resolve) => server.listen(3481, "127.0.0.1", resolve));
  const page = await context.newPage();
  try {
    await page.route(slow + "/**", (route) => route.continue());
    await page.addInitScript(() => {
      localStorage.removeItem("full-time:analytics-consent");
      window.seen = { shift: 0, feet: [] };
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.seen.shift += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
      const look = () => {
        const box = document.querySelector(".consent-banner")?.getBoundingClientRect();
        if (box?.height) window.seen.feet.push(Math.round(box.bottom));
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    for (const [width, height] of [
      [390, 844],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(slow + "/?fixture=today");
      await page.locator(".consent-banner").waitFor();
      const seen = await page.evaluate(() => ({
        shift: window.seen.shift,
        frames: window.seen.feet.length,
        moved: Math.max(...window.seen.feet) - Math.min(...window.seen.feet),
      }));
      const where = `at ${width}x${height}, in parts`;
      assert(seen.frames > 10, `the question was only watched for ${seen.frames} frames ${where}`);
      assert(seen.moved <= 4, `the question moved ${seen.moved}px ${where}`);
      assert(seen.shift < 0.02, `the page shifted by ${seen.shift} ${where}`);
    }
  } finally {
    await page.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

// The server draws the analytics question, so nothing may move when the page
// comes to life, and someone who has answered must never see a frame of it.
async function holdsStill(context, answered) {
  const page = await context.newPage();
  try {
    await page.addInitScript((answer) => {
      const key = "full-time:analytics-consent";
      if (answer) localStorage.setItem(key, answer);
      else localStorage.removeItem(key);
      window.seen = { shift: 0, tops: new Set(), question: false };
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.seen.shift += entry.value;
      }).observe({ type: "layout-shift", buffered: true });
      const look = () => {
        const play = document.querySelector(".today-transport .transport-button");
        if (play) window.seen.tops.add(Math.round(play.getBoundingClientRect().top));
        if (document.querySelector(".consent-banner")?.getClientRects().length)
          window.seen.question = true;
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }, answered);
    const sizes = [
      [390, 844],
      [1440, 900],
    ];
    if (!answered) sizes.push([320, 568], [390, 664], [768, 1024]);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.goto(today);
      await button(page, /^Play The Reporter/).waitFor();
      await page.waitForFunction(
        (gone) =>
          !document.documentElement.hasAttribute("data-analytics-answered") &&
          (!gone || !document.querySelector(".consent-banner")),
        !!answered,
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      const seen = await page.evaluate(() => ({
        shift: window.seen.shift,
        question: window.seen.question,
        moved: Math.max(...window.seen.tops) - Math.min(...window.seen.tops),
      }));
      const where = `at ${width}x${height}, ${answered ? "answered" : "first visit"}`;
      assert(seen.shift < 0.02, `the page shifted by ${seen.shift} ${where}`);
      assert(seen.moved <= 4, `Play moved ${seen.moved}px ${where}`);
      assert.equal(seen.question, !answered, `the analytics question ${where}`);
    }
  } finally {
    await page.close();
  }
}

test(
  "a guest can open the development edition without a connection to any service",
  // The checks of what is on screen have tests of their own below.
  { timeout: 180000 },
  async (t) => {
    await startFixture(t);
    const browser = await launchBrowser();
    try {
      const context = await browser.newContext({
        serviceWorkers: "block",
        reducedMotion: "reduce",
        viewport: { width: 390, height: 844 },
      });
      context.setDefaultTimeout(45000);
      const unexpected = [];
      await context.route("**/*", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (
          url.origin === origin &&
          request.method() === "GET" &&
          !url.pathname.startsWith("/api/")
        )
          return route.continue();
        unexpected.push(request.method() + " " + url.pathname);
        return route.abort();
      });
      await t.test("first enabled Play, pause, keyboard dialogs and a match with two voices", () =>
        playToday(context),
      );
      await t.test("a blocked script has a keyboard route back to the same match", () =>
        reloadPlayer(context),
      );
      await t.test("replaying yesterday restores Pause and still respects withdrawal", () =>
        replayAfterMidnight(context),
      );
      await t.test("a visible paused mini player respects a hold without refocusing", () =>
        withdrawPausedMiniPlayer(context),
      );
      await t.test("resuming audio preserves a pending availability check", () =>
        resumeDuringCheck(context),
      );
      await t.test("Retry restores a voice and leaving Today releases its silent preload", () =>
        retryVoice(context),
      );
      await t.test("a preloaded bookmark still offers Resume", () => resumeBookmark(context));
      await t.test(
        "Back restores a missing shared match after pause while playing stays controllable",
        () => sharedHistory(context),
      );
      assert.deepEqual(unexpected, []);
    } finally {
      await browser.close();
    }
  },
);

// The page as a guest sees it, with every request that leaves it recorded.
async function asGuest(t, run) {
  await startFixture(t);
  const browser = await launchBrowser();
  try {
    const context = await browser.newContext({
      serviceWorkers: "block",
      reducedMotion: "reduce",
      viewport: { width: 390, height: 844 },
    });
    context.setDefaultTimeout(45000);
    const unexpected = [];
    await context.route("**/*", (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin && request.method() === "GET" && !url.pathname.startsWith("/api/"))
        return route.continue();
      unexpected.push(request.method() + " " + url.pathname);
      return route.abort();
    });
    await run(context);
    assert.deepEqual(unexpected, []);
  } finally {
    await browser.close();
  }
}

test("the page fits every screen", { timeout: 120000 }, (t) =>
  asGuest(t, async (context) => {
    await t.test("every club name fits its half of the board and clears the seal", () =>
      splitBoardFits(context),
    );
    await t.test("the analytics question never covers Play and works by keyboard", () =>
      analyticsQuestion(context),
    );
  }),
);

test("the page holds still while it loads", { timeout: 120000 }, (t) =>
  asGuest(t, async (context) => {
    await t.test("nothing moves on a first visit", () => holdsStill(context, null));
    await t.test("nothing moves, and nothing is asked again, after an answer", () =>
      holdsStill(context, "no"),
    );
    const response = await fetch(today, { redirect: "error" });
    assert.equal(response.status, 200);
    const whole = await response.text();
    await t.test("nothing moves while a slow page arrives in parts", () =>
      arrivesInParts(context, whole),
    );
    const html = whole
      .replace(/<script[ >].*?<\/script>/gs, "")
      .replace(/<link [^>]*rel="modulepreload"[^>]*>/g, "");
    for (const [width, height] of [
      [320, 568],
      [390, 844],
      [500, 440],
      [568, 320],
      [1440, 900],
    ]) {
      for (const asked of [false, true])
        await t.test(
          `stable before hydration at ${width}x${height}${asked ? ", first visit" : ""}`,
          () => streamedLayout(context, width, height, html, asked),
        );
    }
  }),
);
