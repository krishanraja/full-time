// Run with pnpm run test:listener. Use a separate dev root so Vite cannot
// inject real .env values or rewrite the working tree's generated routes.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright-core";

const executablePath =
  process.env.FT_TEST_CHROMIUM ||
  [
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ].find(existsSync);
const origin = "http://127.0.0.1:3480";
const today = origin + "/?fixture=today";

async function startFixture(t) {
  const root = process.cwd();
  mkdirSync(".tanstack", { recursive: true });
  const directory = mkdtempSync(join(root, ".tanstack", "listener-"));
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
  // node --test isolates this file. Start the server without project secrets.
  for (const key of Object.keys(process.env)) {
    if (
      !/^(?:PATH|HOME|USERPROFILE|SYSTEMROOT|TEMP|TMPDIR|TMP|LANG|USER|COMSPEC|PATHEXT)$/i.test(key)
    ) {
      delete process.env[key];
    }
  }
  process.env.DO_NOT_TRACK = "1";
  process.env.VERCEL_TELEMETRY_DISABLED = "1";
  process.chdir(directory);
  const { createServer } = await import("vite");
  server = await createServer({
    logLevel: "error",
    envFile: false,
    server: { host: "127.0.0.1", port: 3480, strictPort: true, hmr: false },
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
  await page.addInitScript(() => {
    window.sounds = [];
    window.Audio = class extends Audio {
      constructor(...args) {
        super(...args);
        window.sounds.push(this);
      }
    };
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

// Force a paint between server-rendered sections. Ordinary localhost loads
// can deliver the whole document in one frame and hide a 200+ px jump.
async function streamedLayout(context, width, height, html) {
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
          [
            "400 20px Instrument Serif",
            "italic 400 18px Instrument Serif",
            "400 20px Schibsted Grotesk",
          ].map((font) => document.fonts.load(font)),
        ),
      );
    }
    if (!marker) await page.evaluate(() => document.close());
    rows.push(
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return [".today-graphic > div", ".today-rail", ".today-transport"].map(
          (q) => document.querySelector(q)?.getBoundingClientRect().top ?? null,
        );
      }),
    );
    start = end;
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
  assert(
    await page
      .locator("#screen")
      .evaluate((el) => el.clientWidth === el.scrollWidth && el.clientHeight === el.scrollHeight),
    "unexpected scrolling",
  );
  await page.close();
}

test(
  "a guest can open the development edition without a connection to any service",
  { timeout: 120000 },
  async (t) => {
    assert(
      executablePath && existsSync(executablePath),
      "Set FT_TEST_CHROMIUM to an installed Chromium or Chrome binary",
    );
    await startFixture(t);
    const browser = await chromium.launch({ executablePath });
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
      const response = await fetch(today, { redirect: "error" });
      assert.equal(response.status, 200);
      const html = (await response.text())
        .replace(/<script[ >].*?<\/script>/gs, "")
        .replace(/<link [^>]*rel="modulepreload"[^>]*>/g, "");
      for (const [width, height] of [
        [320, 568],
        [390, 844],
        [568, 320],
        [1440, 900],
      ]) {
        await t.test(`stable before hydration at ${width}x${height}`, () =>
          streamedLayout(context, width, height, html),
        );
      }
      assert.deepEqual(unexpected, []);
    } finally {
      await browser.close();
    }
  },
);
