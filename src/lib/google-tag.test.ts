import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { GOOGLE_TAG_HTML, GOOGLE_TAG_INIT, GOOGLE_TAG_SRC, guardAnalytics } from "./google-tag";

function render(path: string, answer: string | null = "yes") {
  const requests: string[] = [];
  const context = {
    location: new URL(path, "https://example.invalid"),
    URLSearchParams,
    localStorage: { getItem: () => answer },
    addEventListener: () => {},
    window: { productLoaded: false },
    document: {
      createElement: () => ({}),
      head: { appendChild: (node: { src: string }) => requests.push(node.src) },
    },
  };
  runInNewContext(GOOGLE_TAG_INIT, context);
  context.location = new URL("https://example.invalid/");
  runInNewContext(guardAnalytics("window.productLoaded = true"), context);
  return { requests, product: context.window.productLoaded };
}

describe("analytics on private return links and local previews", () => {
  it.each([
    "/?fixture=today",
    "/?pundit=gaffer&fixture=today",
    "/settings?code=fake",
    "/?utm_source=beta#refresh_token=fake",
    "/archive#access_token=fake",
    "/waitlist?join=1&token_hash=fake",
    "/pro?status=success&session_id=fake",
    "/auth#provider_token=fake",
    "/auth?redirect=%2Fsettings&link=failed",
    "/auth?%65mail=test",
    "/settings#error_description=expired",
  ])("guards %s before the auth client starts", (path) => {
    expect(render(path)).toEqual({ requests: [], product: false });
  });
  it.each([null, "no", "maybe"])("loads neither service when the answer is %j", (answer) => {
    expect(render("/", answer)).toEqual({ requests: [], product: false });
  });
  it("loads once, without a reload, when the listener says yes on the page", () => {
    let answer: string | null = null;
    let changed = () => {};
    const window = { loads: 0 };
    runInNewContext(guardAnalytics("window.loads++"), {
      window,
      location: new URL("https://example.invalid/"),
      URLSearchParams,
      localStorage: { getItem: () => answer },
      addEventListener: (_: string, callback: () => void) => (changed = callback),
    });
    answer = "no";
    changed();
    expect(window.loads).toBe(0);
    answer = "yes";
    changed();
    changed();
    expect(window.loads).toBe(1);
  });
  it("loads once for a yes the browser refuses to store, and never for a no", () => {
    let changed: (event: { detail: string }) => void = () => {};
    const window = { loads: 0 };
    runInNewContext(guardAnalytics("window.loads++"), {
      window,
      location: new URL("https://example.invalid/"),
      URLSearchParams,
      localStorage: {
        getItem: () => {
          throw new Error("blocked");
        },
      },
      addEventListener: (_: string, callback: typeof changed) => (changed = callback),
    });
    expect(window.loads).toBe(0);
    changed({ detail: "no" });
    expect(window.loads).toBe(0);
    changed({ detail: "yes" });
    changed({ detail: "yes" });
    expect(window.loads).toBe(1);
  });
  it("keeps the same guard on a plain HTML error", () => {
    expect(GOOGLE_TAG_HTML).toBe(`<script>${GOOGLE_TAG_INIT}</script>`);
  });
  it("preserves normal attribution and hash navigation", () => {
    expect(render("/?utm_source=beta#screen")).toEqual({
      requests: [GOOGLE_TAG_SRC],
      product: true,
    });
  });
});
