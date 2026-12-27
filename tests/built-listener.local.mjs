// Run after pnpm run build. Only a browser can tell whether a valid bundle
// actually starts. The development server uses a different module graph.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { isolateListener, launchBrowser, observeAudio } from "./browser.local.mjs";
import { TONE_SECONDS, fixtureTone } from "../src/fixtures/tone.ts";

const origin = "https://listener.invalid";
const media = origin + "/test-tone.wav";

const dropId = "11111111-1111-4111-8111-111111111111";
const coverageDate = "2026-09-20";
const fixture = {
  homeTeam: "North Town",
  awayTeam: "South City",
  homeScore: 1,
  awayScore: 1,
  competition: "Premier League",
};

const audio = Buffer.from(fixtureTone());
const today = {
  state: "published",
  coverageDate,
  fixture,
  proofCards: [],
  drop: { id: dropId },
  matches: [
    { dropId, coverageDate, fixture, pundits: ["zen"], canonicalPundit: "zen" },
    {
      dropId: "33333333-3333-4333-8333-333333333333",
      coverageDate: "2026-09-19",
      fixture,
      pundits: ["zen"],
      canonicalPundit: "zen",
    },
  ],
  latest: null,
  variant: {
    id: "22222222-2222-4222-8222-222222222222",
    drop_id: dropId,
    pundit_id: "zen",
    title: "Local audio check",
    display_script: "This recording contains a test tone.",
    audio_url: media,
    audio_duration_sec: TONE_SECONDS,
    audio_bytes: audio.length,
    published_at: "2026-09-21T06:00:00.000Z",
  },
};

// The app has its own scroll boundary between the header and the tab bar.
// Checking the button alone misses a focus outline painted outside it.
async function checkFocusRing(control) {
  await control.focus();
  const visible = await control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const frame = element.closest("#screen")?.getBoundingClientRect();
    return (
      element.matches(":focus-visible") &&
      parseFloat(style.outlineWidth) >= 2 &&
      box.top - ring >= (frame?.top ?? 0) &&
      box.bottom + ring <= (frame?.bottom ?? innerHeight)
    );
  });
  assert(visible, `Clipped or missing focus ring for ${control}`);
}

// The header sits on the flat ground, directly above the split board. Measure
// what is painted behind the text; contrast against the ground token alone
// would miss a board or a light drawn under the header.
async function checkHeaderContrast(page) {
  await page.locator(".match-split").waitFor({ state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  // Each club's name is set on its own ground. Two unknown clubs take the
  // warm cream and the warm grey, the lightest and the dullest pair.
  const names = await page.locator(".match-split-half").evaluateAll((halves) =>
    halves.map((half) => {
      const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      const luminance = (colour) => {
        const [r, g, b] = colour.match(/[\d.]+/g).map(Number);
        return 0.2126 * linear(r / 255) + 0.7152 * linear(g / 255) + 0.0722 * linear(b / 255);
      };
      const ground = luminance(getComputedStyle(half).backgroundColor);
      const ink = luminance(getComputedStyle(half.querySelector(".match-split-name")).color);
      return (Math.max(ground, ink) + 0.05) / (Math.min(ground, ink) + 0.05);
    }),
  );
  assert.equal(names.length, 2);
  for (const ratio of names) assert(ratio >= 4.5, `Club name contrast was ${ratio.toFixed(2)}:1`);
  const label = page.getByRole("link", { name: "Settings", exact: true }).locator("span");
  const background = await label.screenshot({
    animations: "disabled",
    style: "header nav span { -webkit-text-fill-color: transparent !important }",
  });
  const contrast = await label.evaluate(async (span, encoded) => {
    const png = Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0));
    const image = await createImageBitmap(new Blob([png], { type: "image/png" }));
    const { width, height } = image;
    const ctx = new OffscreenCanvas(width, height).getContext("2d");
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    ctx.fillStyle = getComputedStyle(span).color;
    ctx.fillRect(0, 0, 1, 1);
    const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const luminance = (rgb, i) =>
      0.2126 * linear(rgb[i] / 255) +
      0.7152 * linear(rgb[i + 1] / 255) +
      0.0722 * linear(rgb[i + 2] / 255);
    let brightest = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      brightest = Math.max(brightest, luminance(pixels, i));
    }
    return (luminance(ctx.getImageData(0, 0, 1, 1).data, 0) + 0.05) / (brightest + 0.05);
  }, background.toString("base64"));
  assert(contrast >= 4.5, `Settings contrast was ${contrast.toFixed(2)}:1`);
}

test(
  "a production guest can play, visit Settings and return to the same recording",
  { timeout: 60000 },
  async () => {
    const output = resolve(".vercel/output");
    const entry = resolve(output, "functions/__server.func/index.mjs");
    assert(existsSync(entry), "Run pnpm run build first");
    isolateListener();
    process.env.NODE_ENV = "production";
    const errors = [];
    globalThis.fetch = async () => {
      errors.push("unexpected request from server");
      throw Error("Network disabled in the built listener test");
    };
    const app = (await import(pathToFileURL(entry).href)).default;
    const opening = await app.fetch(new Request(origin + "/"), {});
    assert.equal(opening.status, 200);
    const html = await opening.text();
    const settings = await app.fetch(new Request(origin + "/settings"), {});
    assert.equal(settings.status, 200);
    const settingsHtml = await settings.text();
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage({
        serviceWorkers: "block",
        reducedMotion: "reduce",
        viewport: { width: 390, height: 844 },
      });
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => errors.push(e.message));
      await observeAudio(page);
      let plays = 0;
      let products = 0;
      let tags = 0;
      let deferScripts;
      const respond = async (route) => {
        const request = route.request();
        const { origin: host, pathname, href } = new URL(request.url());
        // Never deliver test events to the measurement services. Replaying
        // a client navigation must not initialise a second product tracker.
        if (host === "https://us-assets.i.posthog.com" && pathname === "/static/array.js") {
          products++;
          return route.fulfill({
            contentType: "text/javascript",
            body: "window.posthog={init(){},register(){},capture(){}}",
          });
        }
        if (host === "https://www.googletagmanager.com" && pathname === "/gtag/js") {
          tags++;
          return route.fulfill({ contentType: "text/javascript", body: "" });
        }
        if (host === origin && request.method() === "GET") {
          if (pathname === "/api/profile/pundit")
            return route.fulfill({ json: { pundit: null, source: null } });
          if (pathname === `/api/public/drops/${dropId}/variants/zen`)
            return route.fulfill({ json: today });
          if (pathname === "/") return route.fulfill({ contentType: "text/html", body: html });
          if (pathname === "/settings")
            return route.fulfill({ contentType: "text/html", body: settingsHtml });
          if (pathname === "/api/public/drops/today") return route.fulfill({ json: today });
          if (href === media) {
            plays++;
            return route.fulfill({ contentType: "audio/wav", body: audio });
          }
          if (
            /^\/(?:assets\/)?[\w.$-]+\.(?:js|css|png|svg|ico|woff2?|webmanifest)$/.test(pathname)
          ) {
            const file = resolve(output, "static", pathname.slice(1));
            if (deferScripts && pathname.endsWith(".js")) await deferScripts;
            if (existsSync(file)) return route.fulfill({ path: file });
          }
        }
        errors.push(request.method() + " " + pathname);
        return route.abort();
      };

      // The server has no credentials and therefore no released audio.
      // A script-free browser must see a way back, with no inert player.
      const plain = await browser.newPage({
        javaScriptEnabled: false,
        serviceWorkers: "block",
        viewport: { width: 320, height: 568 },
      });
      await plain.route("**/*", respond);
      await plain.goto(origin);
      assert.equal(await plain.getByRole("main").count(), 1);
      assert(await plain.getByRole("link", { name: "Check again" }).isVisible());
      assert.equal(await plain.locator("audio, main button:visible").count(), 0);
      assert.equal(plays, 0);
      await plain.close();

      // A failed preload can survive a normal reload. Retry against the
      // compiled page so we exercise the inline handler and real asset URLs.
      const retry = await browser.newPage({
        serviceWorkers: "block",
        viewport: { width: 1024, height: 768 },
      });
      retry.setDefaultTimeout(10000);
      let offline = true;
      const failed = new Set();
      const checked = [];
      await retry.route("**/*", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.startsWith("/assets/") && url.pathname.endsWith(".js")) {
          if (request.method() === "HEAD") {
            checked.push({ path: url.pathname, referrer: request.headers().referer });
            return route.fulfill({ status: 200 });
          }
          if (offline) {
            failed.add(url.pathname);
            return route.fulfill({ status: 503 });
          }
        }
        return respond(route);
      });
      await retry.goto(origin);
      assert(failed.size > 0 && checked.length === 0, "wait for the listener before retrying");
      await retry.locator(".opening-help").evaluate((element) => {
        for (const animation of element.getAnimations()) animation.finish();
      });
      offline = false;
      await retry.getByRole("link", { name: "Reload page" }).press("Enter");
      await retry.getByRole("button", { name: /^Play The Reporter/ }).waitFor();
      assert(checked.length > 0 && checked.length <= 12);
      assert.equal(new Set(checked.map((item) => item.path)).size, checked.length);
      assert(checked.every(({ path, referrer }) => failed.has(path) && !referrer));
      assert.equal(plays, 0);
      await checkHeaderContrast(retry);
      await retry.close();

      await page.route("**/*", respond);
      await page.goto(origin);
      const button = (name) => page.getByRole("button", { name });
      const play = button(/^Play The Reporter/);
      await play.waitFor();
      await page.keyboard.press("Tab");
      await checkFocusRing(page.getByRole("link", { name: "Teams", exact: true }));
      await page.setViewportSize({ width: 568, height: 320 });
      await checkFocusRing(button(/^Earlier match/));
      await page.setViewportSize({ width: 390, height: 844 });
      assert.equal(plays, 0, "download before Play");
      await play.press("Enter");
      await page.waitForFunction(() =>
        window.sounds.some((a) => !a.paused && !a.muted && !a.error && a.currentTime > 0.2),
      );
      await button(/^Pause The Reporter/).press("Space");
      assert(plays > 0);
      await page.getByRole("link", { name: "Settings", exact: true }).press("Enter");
      // Spoken names must match the visible text in reading order.
      const picker = button(/^Your AI Pundit The Reporter$/);
      await picker.waitFor();
      assert.equal(await picker.getAttribute("aria-haspopup"), "dialog");
      assert.equal(await picker.getAttribute("aria-live"), "polite");
      assert.equal(await picker.getAttribute("aria-atomic"), "true");
      await picker.press("Enter");
      await page.getByRole("dialog").waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      assert(await picker.evaluate((e) => document.activeElement === e));
      await page.getByRole("link", { name: "Today", exact: true }).press("Enter");
      await button(/^(Play|Resume) The Reporter on North Town/).waitFor();
      assert(await page.evaluate(() => window.sounds.length === 1 && window.sounds[0].paused));
      // Playing, pausing and two pages later, nothing measures anyone until the
      // listener says yes. Then each service loads once, without a reload.
      assert.deepEqual({ tags, products }, { tags: 0, products: 0 }, "analytics before a yes");
      const loaded = Promise.all([
        page.waitForRequest("https://www.googletagmanager.com/gtag/js*"),
        page.waitForRequest("https://us-assets.i.posthog.com/static/array.js"),
      ]);
      await button("Allow").press("Enter");
      await loaded;
      await page.getByRole("region", { name: "Analytics choice" }).waitFor({ state: "detached" });
      const once = { tags: 1, products: 1 };
      assert.deepEqual({ tags, products }, once);
      // Browser Back while a reloaded page is waiting for its entry script.
      // The document contains Settings but the selected entry is now Today.
      await page.getByRole("link", { name: "Settings", exact: true }).press("Enter");
      await button(/^Your AI Pundit The Reporter$/).waitFor();
      const scripts = Promise.withResolvers();
      deferScripts = scripts.promise;
      try {
        await page.reload({ waitUntil: "commit" });
        await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
        await page.goBack({ waitUntil: "commit" });
        assert.equal(page.url(), origin + "/");
      } finally {
        deferScripts = undefined;
        scripts.resolve();
      }
      await button(/^(Play|Resume) The Reporter on North Town/).waitFor();
      const twice = { tags: 2, products: 2 };
      assert.deepEqual({ tags, products }, twice);
      // A full navigation with private parameters must keep both services
      // out, even after changing tabs clears the query string.
      await page.goto(origin + "/?email=listener%40example.invalid");
      await play.waitFor();
      assert(await page.evaluate(() => window.__ftPrivateReturn));
      await page.getByRole("link", { name: "Settings", exact: true }).press("Enter");
      await button(/^Your AI Pundit The Reporter$/).waitFor();
      assert.deepEqual({ tags, products }, twice);
    } catch (error) {
      if (errors.length) throw new Error(errors.join(", "), { cause: error });
      throw error;
    } finally {
      await browser.close();
    }
    assert.deepEqual(errors, []);
  },
);
