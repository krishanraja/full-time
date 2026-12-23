import { beforeEach, afterEach, vi, expect, it, describe } from "vitest";

const { setSession, getSession, onAuthStateChange } = vi.hoisted(() => ({
  setSession: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { setSession, getSession, onAuthStateChange } },
}));
vi.mock("./supabase-availability", () => ({ hasClientSupabaseConfig: () => true }));

const grant =
  "#access_token=short&refresh_token=long&expires_in=3600&token_type=bearer&type=magiclink";

async function open(path: string, channel?: object) {
  const href = new URL(path, "https://example.invalid");
  const replace = vi.fn();
  const replaceState = vi.fn((state: unknown, _title: string, url: string) => {
    href.href = url;
  });
  vi.stubGlobal(
    "window",
    Object.assign(new EventTarget(), {
      BroadcastChannel: channel
        ? function TestChannel() {
            return channel;
          }
        : undefined,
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
    }),
  );
  const { prepareEmailReturn, emailReturn } = await import("./email-return");
  prepareEmailReturn();
  prepareEmailReturn();
  const ok = await emailReturn();
  return { ok, replace, replaceState, href };
}

beforeEach(() => {
  vi.resetModules();
  setSession
    .mockReset()
    .mockResolvedValue({ data: { session: { user: { id: "new-listener" } } }, error: null });
  getSession.mockReset();
  onAuthStateChange.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
  it("notifies only the confirmed user ID and never depends on channel delivery", async () => {
    const channel = {
      postMessage: vi.fn(() => {
        throw Error("restricted");
      }),
      close: vi.fn(),
    };
    const result = await open("/settings" + grant, channel);
    expect(result.ok).toBe(true);
    expect(result.replace).not.toHaveBeenCalled();
    expect(channel.postMessage).toHaveBeenCalledExactlyOnceWith("new-listener");
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("keeps the previous login out after navigation until a confirmed new return matches the SDK", async () => {
    const channel = {
      postMessage: vi.fn(),
      close: vi.fn(),
      onmessage: undefined as ((event: { data: unknown }) => Promise<void>) | undefined,
    };
    setSession.mockImplementationOnce(() => {
      window.history.replaceState({}, "", "https://example.invalid/settings");
      return { data: { session: null }, error: new Error("declined") };
    });
    const { ok, replace } = await open("/" + grant, channel);
    expect(ok).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    expect(channel.postMessage).not.toHaveBeenCalled();
    const { watchSession } = await import("./watch-session");
    const { emailReturn } = await import("./email-return");
    const observed = vi.fn();
    const failed = vi.fn();
    const stop = watchSession(observed, failed);
    await vi.waitFor(() => expect(failed).toHaveBeenCalledWith("link"));
    window.dispatchEvent(new Event("storage"));
    window.dispatchEvent(new Event("pageshow"));
    await Promise.resolve();
    expect(onAuthStateChange).not.toHaveBeenCalled();
    const confirm = (data: unknown) => channel.onmessage!({ data });
    await confirm({});
    expect(getSession).not.toHaveBeenCalled();
    for (const user of [{ id: "previous" }, { id: "fresh", is_anonymous: true }]) {
      getSession.mockResolvedValueOnce({ data: { session: { user } } });
      await confirm("fresh");
      expect(await emailReturn()).toBe(false);
      expect(observed).not.toHaveBeenCalled();
    }
    getSession.mockRejectedValueOnce(new Error("no storage"));
    await confirm("fresh");
    expect(await emailReturn()).toBe(false);
    const session = { user: { id: "fresh" } };
    getSession.mockResolvedValue({ data: { session } });
    const unsubscribe = vi.fn();
    onAuthStateChange.mockReturnValue({ data: { subscription: { unsubscribe } } });
    Object.assign(window, { localStorage: { "sb-project-auth-token": "saved" } });
    vi.stubEnv("VITE_SUPABASE_URL", "https://project.supabase.co");
    await confirm("fresh");
    expect(emailReturn()).toBeUndefined();
    await vi.waitFor(() =>
      expect(observed).toHaveBeenCalledExactlyOnceWith("INITIAL_SESSION", session),
    );
    expect(channel.close).toHaveBeenCalledOnce();
    stop();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it("rechecks a confirmed account if Firefox delivers storage after the channel", async () => {
    const channel = {
      close: vi.fn(),
      onmessage: undefined as ((event: { data: string }) => Promise<void>) | undefined,
    };
    setSession.mockImplementationOnce(() => {
      window.history.replaceState({}, "", "https://example.invalid/settings");
      return { data: { session: null }, error: new Error("declined") };
    });
    const { ok, replace } = await open("/" + grant, channel);
    expect(ok).toBe(false);
    expect(replace).not.toHaveBeenCalled();
    const { emailReturn, emailConfirmed } = await import("./email-return");
    const confirmed = vi.fn();
    window.addEventListener(emailConfirmed, confirmed);
    const store = (id: string | null) =>
      getSession.mockResolvedValue({ data: { session: id ? { user: { id } } : null } });
    store(null);
    await channel.onmessage!({ data: "fresh" });
    expect(await emailReturn()).toBe(false);
    store("previous");
    window.dispatchEvent(new Event("storage"));
    await vi.waitFor(() => expect(getSession).toHaveBeenCalledTimes(2));
    expect(confirmed).not.toHaveBeenCalled();
    store("fresh");
    window.dispatchEvent(new Event("storage"));
    await vi.waitFor(() => expect(confirmed).toHaveBeenCalledOnce());
    expect(emailReturn()).toBeUndefined();
    window.dispatchEvent(new Event("storage"));
    await Promise.resolve();
    expect(getSession).toHaveBeenCalledTimes(3);
    expect(channel.close).toHaveBeenCalledOnce();
  });

  it("ignores superseded confirmations and late storage from an expired handoff", async () => {
    const channel = {
      close: vi.fn(),
      onmessage: undefined as ((event: { data: string }) => Promise<void>) | undefined,
    };
    setSession.mockImplementationOnce(() => {
      window.history.replaceState({}, "", "https://example.invalid/settings");
      return { data: { session: null }, error: new Error("declined") };
    });
    const { ok } = await open("/" + grant, channel);
    expect(ok).toBe(false);
    const { emailReturn } = await import("./email-return");
    let resolve!: (value: unknown) => void;
    const slow = new Promise((complete) => {
      resolve = complete;
    });
    getSession.mockReturnValueOnce(slow).mockResolvedValue({ data: { session: null } });
    const first = channel.onmessage!({ data: "earlier" });
    await vi.waitFor(() => expect(getSession).toHaveBeenCalledOnce());
    vi.useFakeTimers();
    await channel.onmessage!({ data: "latest" });
    resolve({ data: { session: { user: { id: "earlier" } } } });
    await first;
    expect(await emailReturn()).toBe(false);
    await vi.advanceTimersByTimeAsync(5_001);
    getSession.mockResolvedValue({ data: { session: { user: { id: "latest" } } } });
    window.dispatchEvent(new Event("storage"));
    await vi.advanceTimersByTimeAsync(1);
    expect(await emailReturn()).toBe(false);
    expect(getSession).toHaveBeenCalledTimes(2);
    expect(channel.close).not.toHaveBeenCalled();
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
