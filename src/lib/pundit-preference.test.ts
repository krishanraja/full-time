import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  loadPreference,
  persistChoice,
  preferenceKey,
  type PunditPreference,
} from "./pundit-preference";

const request = vi.fn<typeof fetch>();
const listener = { id: "listener", token: "local" };
let cache: QueryClient;
let storage: Map<string, string>;
const key = "ft-voice-style";
const choice = () => cache.getQueryData<PunditPreference>(preferenceKey(listener));

describe("an explicit AI Pundit preference", () => {
  beforeEach(() => {
    cache = new QueryClient();
    storage = new Map();
    vi.stubGlobal("window", {
      localStorage: {
        getItem(name: string) {
          return storage.get(name) ?? null;
        },
        setItem(name: string, value: string) {
          storage.set(name, value);
        },
      },
    });
    vi.stubGlobal("fetch", request.mockReset());
  });
  afterEach(() => {
    cache.clear();
    vi.unstubAllGlobals();
  });
  it("uses a checked opening cookie only for a guest without a newer local pick", async () => {
    expect(await loadPreference(null, null)).toEqual({ pundit: "zen" });
    expect(await loadPreference(null, "romantic")).toEqual({ pundit: "romantic" });
    storage.set(key, "gaffer");
    expect(await loadPreference(null, "romantic")).toEqual({ pundit: "gaffer" });
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValue(Response.json({ pundit: "stats", source: "account" }));
    expect(await loadPreference(listener, "romantic")).toEqual({ pundit: "stats", sync: "saved" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(storage.get(key)).toBe("gaffer");
  });

  it("uses a valid local choice offline and never promotes the default", async () => {
    storage.set(key, "stats");
    expect(await loadPreference(null)).toEqual({ pundit: "stats" });
    expect(request).not.toHaveBeenCalled();
    storage.set(key, "analyst");
    request.mockResolvedValue(Response.json({ pundit: null }));
    expect(await loadPreference(null)).toEqual({ pundit: "zen" });
    expect(storage.get(key)).toBe("analyst");
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("restores the signed-in voice without writing back the device choice", async () => {
    storage.set(key, "gaffer");
    request.mockResolvedValue(Response.json({ pundit: "romantic", source: "account" }));
    expect(await loadPreference(listener)).toEqual({ pundit: "romantic", sync: "saved" });
    expect(request).toHaveBeenCalledExactlyOnceWith(
      "/api/profile/pundit",
      expect.objectContaining({
        headers: { Authorization: "Bearer local" },
        method: "GET",
      }),
    );
    expect(storage.get(key)).toBe("gaffer");
  });
  it("keeps the local choice if there is no account selection or the read fails", async () => {
    storage.set(key, "stats");
    request.mockResolvedValueOnce(Response.json({ pundit: "zen", source: "device" }));
    expect(await loadPreference(listener)).toEqual({ pundit: "stats", sync: "unset" });
    request.mockRejectedValueOnce(new Error("unreachable"));
    expect(await loadPreference(listener)).toMatchObject({ pundit: "stats", warning: "read" });
  });
  it("distinguishes a profile without a pick from an unconfirmed lookup", async () => {
    request.mockResolvedValueOnce(Response.json({ pundit: null, source: null }));
    expect(await loadPreference(listener)).toEqual({ pundit: "zen", sync: "unset" });
    request.mockResolvedValueOnce(Response.json({ pundit: "unknown", source: "account" }));
    expect(await loadPreference(listener)).toEqual({ pundit: "zen", warning: "read" });
    expect(request.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
    expect(storage.size).toBe(0);
  });
  it("waits for confirmation and keeps two accounts' pending writes separate", async () => {
    const second = { id: "other", token: "other-session" };
    let release!: (response: Response) => void;
    request
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValueOnce(Response.json({ ok: true, pundit: "gaffer", synced: true }));
    const first = persistChoice(cache, listener, "zen");
    const next = persistChoice(cache, second, "gaffer");
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    expect(choice()).toEqual({ pundit: "zen", sync: "saving" });
    expect(cache.getQueryData(preferenceKey(second))).toEqual({ pundit: "gaffer", sync: "saving" });
    release(new Response(null, { status: 503 }));
    await Promise.all([first, next]);
    expect(choice()).toEqual({ pundit: "zen", warning: "tab" });
    expect(cache.getQueryData(preferenceKey(second))).toEqual({ pundit: "gaffer", sync: "saved" });
    expect(storage.get(key)).toBe("gaffer");
  });
  it("keeps working in a storage-restricted browser with the device cookie", async () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    request.mockResolvedValueOnce(Response.json({ pundit: "doomer", source: "device" }));
    expect(await loadPreference(null)).toEqual({ pundit: "doomer" });
    request.mockResolvedValueOnce(Response.json({ ok: true, pundit: "stats", synced: false }));
    await persistChoice(cache, null, "stats");
    expect(cache.getQueryData(preferenceKey(null))).toEqual({ pundit: "stats" });
  });
  it.each([true, false])(
    "reflects an explicit device change after sign-out even if account sync succeeds = %s",
    async (synced) => {
      cache.setQueryData(preferenceKey(null), { pundit: "zen" });
      if (synced)
        request.mockResolvedValueOnce(Response.json({ ok: true, pundit: "romantic", synced }));
      else request.mockRejectedValueOnce(new Error("offline"));
      await persistChoice(cache, listener, "romantic");
      expect(storage.get(key)).toBe("romantic");
      expect(cache.getQueryData(preferenceKey(null))).toEqual({ pundit: "romantic" });
      expect(choice()).toEqual(
        synced ? { pundit: "romantic", sync: "saved" } : { pundit: "romantic", warning: "device" },
      );
    },
  );
  it("keeps a failed account-only choice out of a signed-out tab", async () => {
    cache.setQueryData(preferenceKey(null), { pundit: "stats" });
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    request.mockRejectedValueOnce(new Error("offline"));
    await persistChoice(cache, listener, "banter");
    expect(cache.getQueryData(preferenceKey(null))).toEqual({ pundit: "stats" });
    expect(choice()?.warning).toBe("tab");
  });
  it("retains a playable choice but tells the listener what survived a failure", async () => {
    request.mockRejectedValueOnce(new Error("offline"));
    await persistChoice(cache, listener, "banter");
    expect(choice()).toMatchObject({ pundit: "banter", warning: "device" });
    expect(storage.get(key)).toBe("banter");
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("blocked");
      },
    });
    request.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await persistChoice(cache, listener, "romantic");
    expect(choice()).toMatchObject({ pundit: "romantic", warning: "tab" });
    expect(cache.getQueryData(preferenceKey(null))).toBeUndefined();
  });
  it.each([
    {},
    { ok: true, pundit: "stats", synced: false },
    { ok: true, pundit: "doomer", synced: true },
  ])("requires a matching acknowledgement for a signed-in account %o", async (payload) => {
    request.mockResolvedValueOnce(Response.json(payload));
    await persistChoice(cache, listener, "stats");
    expect(choice()?.warning).toBe("device");
  });
  it("serialises two explicit choices even across route changes and ignores stale status", async () => {
    let release!: (r: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => {
      release = resolve;
    });
    request
      .mockReturnValueOnce(firstResponse)
      .mockResolvedValueOnce(Response.json({ ok: true, pundit: "gaffer", synced: true }));
    const first = persistChoice(cache, listener, "doomer");
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    const second = persistChoice(cache, listener, "gaffer");
    await Promise.resolve();
    expect(choice()?.pundit).toBe("gaffer");
    expect(request).toHaveBeenCalledTimes(1);
    release(new Response(null, { status: 503 }));
    await Promise.all([first, second]);
    expect(choice()).toEqual({ pundit: "gaffer", sync: "saved" });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).pundit)).toEqual([
      "doomer",
      "gaffer",
    ]);
    expect(storage.get(key)).toBe("gaffer");
  });
});
