import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { morningPushPayload, SYNTHETIC_VOICE_DISCLOSURE } from "./push-payload";

describe("morning push payload", () => {
  it("carries all three disclosure facts from docs/05-content-safety.md", () => {
    const body = morningPushPayload(3).body;
    expect(body).toContain(SYNTHETIC_VOICE_DISCLOSURE);
    expect(body).toMatch(/AI Pundits write every show from checked match data/);
    expect(body).toMatch(/voices are synthetic/);
    expect(body).toMatch(/no broadcast audio/);
  });

  it("keeps the count and the listening time", () => {
    expect(
      morningPushPayload(1).body.startsWith("Today's recaps are live. 1 match, about 1 min total."),
    ).toBe(true);
    expect(
      morningPushPayload(5).body.startsWith(
        "Today's recaps are live. 5 matches, about 6 min total.",
      ),
    ).toBe(true);
    expect(morningPushPayload(2)).toMatchObject({ title: "Full Time", url: "/" });
  });

  it("never names the voice vendor or a data provider", () => {
    const body = morningPushPayload(4).body.toLowerCase();
    for (const name of ["elevenlabs", "api-football", "football-data"])
      expect(body).not.toContain(name);
  });

  it("the service worker fallback body carries the same disclosure", () => {
    const sw = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");
    expect(sw).toContain(SYNTHETIC_VOICE_DISCLOSURE);
  });
});
