// node --test runs each of these browser rehearsals in its own process.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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

export function isolateListener() {
  assert(
    executablePath && existsSync(executablePath),
    "Set FT_TEST_CHROMIUM to an installed Chromium or Chrome binary",
  );
  for (const key of Object.keys(process.env)) {
    if (
      !/^(?:PATH|HOME|USERPROFILE|SYSTEMROOT|TEMP|TMPDIR|TMP|LANG|USER|COMSPEC|PATHEXT)$/i.test(key)
    ) {
      delete process.env[key];
    }
  }
  process.env.DO_NOT_TRACK = "1";
  process.env.VERCEL_TELEMETRY_DISABLED = "1";
  process.env.WORKFLOW_DISABLE_TELEMETRY = "1";
}

export function launchBrowser(args = []) {
  return chromium.launch({ executablePath, args });
}

export async function observeAudio(page) {
  await page.addInitScript(() => {
    window.sounds = [];
    window.Audio = class extends Audio {
      constructor(...args) {
        super(...args);
        window.sounds.push(this);
      }
    };
  });
}
