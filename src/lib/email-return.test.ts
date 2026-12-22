import { beforeEach, afterEach, vi, expect, it, describe } from "vitest";

const { setSession } = vi.hoisted(() => ({ setSession: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { setSession } } }));
vi.mock("./supabase-availability", () => ({ hasClientSupabaseConfig: () => true }));

const grant =
  "#access_token=short&refresh_token=long&expires_in=3600&token_type=bearer&type=magiclink";

async function open(path: string) {
  const href = new URL(path, "https://example.invalid");
  const replace = vi.fn();
  const replaceState = vi.fn((state: unknown, _title: string, url: string) => {
    href.href = url;
  });
  vi.stubGlobal("window", {
    location: {
      get href() {
        return href.href;
      },
      get hash() {
        return href.hash;
      },
      replace,
    },
    history: { state: { position: 1 }, replaceState },
  });
  const { prepareEmailReturn, emailReturn } = await import("./email-return");
  prepareEmailReturn();
  prepareEmailReturn();
  const ok = await emailReturn();
  return { ok, replace, replaceState, href };
}

beforeEach(() => {
  vi.resetModules();
  setSession.mockReset().mockResolvedValue({ data: { session: { user: {} } }, error: null });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("email return", () => {
  it("replaces the address before asking the account client and runs once", async () => {
    const { ok, replaceState, href, replace } = await open("/waitlist?join=1" + grant);
    expect(ok).toBe(true);
    expect(replaceState).toHaveBeenCalledExactlyOnceWith(
      { position: 1 },
      "",
      "https://example.invalid/waitlist?join=1",
    );
    expect(href.hash).toBe("");
    expect(replaceState).toHaveBeenCalledBefore(setSession);
    expect(setSession).toHaveBeenCalledExactlyOnceWith({
      access_token: "short",
      refresh_token: "long",
    });
    expect(replace).not.toHaveBeenCalled();
  });
  it.each(["#screen", "?pundit=gaffer", "/settings?code=from-sdk", "/answers#summary"])(
    "preserves %s",
    async (path) => {
      const { ok, replaceState, replace } = await open(path);
      expect(ok).toBeUndefined();
      expect(setSession).not.toHaveBeenCalled();
      expect(replaceState).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    },
  );
  it.each([
    "#error=access_denied&error_code=otp_expired",
    "#access_token=partial",
    "#refresh_token=partial",
    grant + "&error=refused",
    grant + "&access_token=other",
    grant.replace("3600", "0"),
  ])("removes invalid or incomplete credentials and offers another link for %s", async (hash) => {
    const { ok, href, replace } = await open("/unknown" + hash);
    expect(ok).toBe(false);
    expect(href.hash).toBe("");
    expect(setSession).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledExactlyOnceWith("/auth?redirect=%2Fsettings&link=failed");
  });
  it("uses a fixed local route on a failed account check and never includes the original query", async () => {
    setSession.mockRejectedValueOnce(new Error("service unavailable"));
    const { ok, replace } = await open("/archive?redirect=https://example.invalid/" + grant);
    expect(ok).toBe(false);
    expect(replace).toHaveBeenCalledExactlyOnceWith("/auth?redirect=%2Farchive&link=failed");
  });
});
