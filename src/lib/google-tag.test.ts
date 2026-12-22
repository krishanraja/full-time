import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { GOOGLE_TAG_HTML, GOOGLE_TAG_INIT, GOOGLE_TAG_SRC, guardAnalytics } from "./google-tag";

function render(path: string) {
  const requests: string[] = [];
  const context = {
    location: new URL(path, "https://example.invalid"),
    URLSearchParams,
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
