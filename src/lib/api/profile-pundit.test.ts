import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/profile/pundit";

const db = vi.hoisted(() => ({
  getClaims: vi.fn(),
  upsert: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  single: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: { getClaims: db.getClaims },
    from: () => ({
      select: () => ({ eq: db.eq.mockReturnValue({ maybeSingle: db.maybeSingle }) }),
      upsert: db.upsert.mockReturnValue({ select: () => ({ single: db.single }) }),
    }),
  }),
}));

const { handlers } = (
  Route.options as unknown as {
    server: { handlers: Record<"GET" | "PUT", (input: { request: Request }) => Promise<Response>> };
  }
).server;

function send(method: "GET" | "PUT", headers: HeadersInit = {}, pundit = "romantic") {
  return handlers[method]({
    request: new Request("http://127.0.0.1/api/profile/pundit", {
      headers,
      method,
      ...(method === "PUT" ? { body: JSON.stringify({ pundit }) } : {}),
    }),
  });
}
const signed = { Authorization: "Bearer local-test" };

describe("AI Pundit device and profile storage", () => {
  beforeEach(() => {
    vi.stubEnv("PUNDIT_COOKIE_SECRET", "test-only-preference-cookie".repeat(2));
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-only");
    db.getClaims.mockResolvedValue({ data: { claims: { sub: "listener", is_anonymous: false } } });
    db.maybeSingle.mockResolvedValue({ data: { voice_style_pref: "gaffer" } });
    db.single.mockResolvedValue({ data: { voice_style_pref: "romantic" } });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });
  it("supports a private device round trip, rejects malformed cookies and never writes to a profile", async () => {
    const response = await send("PUT");
    expect(await response.json()).toEqual({ ok: true, pundit: "romantic", synced: false });
    const cookie = response.headers.get("set-cookie")!.split(";")[0];
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    const read = await send("GET", { cookie });
    expect(await read.json()).toEqual({ pundit: "romantic", source: "device" });
    expect(read.headers.get("cache-control")).toContain("no-store");
    expect(await (await send("GET", { cookie: cookie + ".extra" })).json()).toMatchObject({
      pundit: null,
    });
    expect(db.upsert).not.toHaveBeenCalled();
  });
  it("isolates the account read and write to the verified subject", async () => {
    const result = await send("GET", signed);
    expect(await result.json()).toEqual({ pundit: "gaffer", source: "account" });
    expect(result.headers.get("cache-control")).toContain("private");
    expect(db.eq).toHaveBeenCalledWith("id", "listener");
    expect(db.upsert).not.toHaveBeenCalled();
    expect(await (await send("PUT", signed)).json()).toMatchObject({
      pundit: "romantic",
      synced: true,
    });
    expect(db.upsert).toHaveBeenCalledExactlyOnceWith(
      { id: "listener", voice_style_pref: "romantic" },
      { onConflict: "id" },
    );
  });
  it("treats an anonymous auth session as device-only", async () => {
    db.getClaims.mockResolvedValue({ data: { claims: { sub: "guest", is_anonymous: true } } });
    expect(await (await send("PUT", signed)).json()).toMatchObject({ synced: false });
    expect(db.upsert).not.toHaveBeenCalled();
  });
  it("does not turn an invalid session into an apparent save", async () => {
    db.getClaims.mockResolvedValue({ data: null, error: new Error("private") });
    expect((await send("GET", signed)).status).toBe(401);
    const response = await send("PUT", signed);
    expect(response.status).toBe(401);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.text()).not.toContain("private");
    expect(db.upsert).not.toHaveBeenCalled();
  });
  it("fails before the write when the cookie cannot be made", async () => {
    vi.stubEnv("PUNDIT_COOKIE_SECRET", "");
    expect((await send("PUT", signed)).status).toBe(503);
    expect(db.upsert).not.toHaveBeenCalled();
  });
  it("rejects unknown voices before touching an account", async () => {
    expect((await send("PUT", signed, "invalid")).status).toBe(400);
    expect(db.getClaims).not.toHaveBeenCalled();
  });
  it("checks the stored choice before issuing a new device cookie", async () => {
    db.single.mockResolvedValue({ data: { voice_style_pref: "stats" } });
    const response = await send("PUT", signed);
    expect(response.status).toBe(503);
    expect(response.headers.has("set-cookie")).toBe(false);
  });
});
