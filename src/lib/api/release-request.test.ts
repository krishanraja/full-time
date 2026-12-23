import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Route } from "@/routes/api/internal/release-readiness";

const handlers = (
  Route.options as unknown as {
    server: { handlers: Record<"GET" | "POST", (arg: { request: Request }) => Promise<Response>> };
  }
).server.handlers;
const { report, save } = vi.hoisted(() => ({ report: vi.fn(), save: vi.fn() }));
vi.mock("@/lib/pundit/release-readiness.server", () => ({
  evaluateReleaseReadiness: report,
  persistPassingReleaseSnapshot: save,
}));
const sha = "a".repeat(40);
const other = "b".repeat(40);

function request(method: "GET" | "POST", query = "", body?: string, auth = "Bearer local") {
  return handlers[method]({
    request: new Request("http://127.0.0.1/api/internal/release-readiness" + query, {
      method,
      headers: { Authorization: auth },
      body,
    }),
  });
}
beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "local");
  vi.stubEnv("GITHUB_SHA", other);
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", sha);
  vi.stubEnv("ENABLE_RELEASE_SNAPSHOT_WRITE", "true");
  report.mockResolvedValue({ test: "report" });
  save.mockResolvedValue({ test: "save" });
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

it.each(["GET", "POST"] as const)("checks the bearer first on %s", async (method) => {
  const response = await request(method, "?typo=1", undefined, "Bearer wrong");
  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toMatch(/no-store/);
  expect(save).not.toHaveBeenCalled();
  expect(report).not.toHaveBeenCalled();
});

it("keeps explicit other revisions read-only", async () => {
  const read = await request("GET", "?revision=" + other);
  expect(read.status).toBe(200);
  expect(report).toHaveBeenCalledWith(other);
  expect(read.headers.get("cache-control")).toMatch(/no-store/);
  expect((await request("POST", "?revision=" + other)).status).toBe(409);
  expect(save).not.toHaveBeenCalled();
});
it.each([
  "?revision=",
  "?rev=" + sha,
  "?revision=" + sha + "&revision=" + sha,
  "?revision=two%20parts",
])("refuses an ambiguous query %s", async (query) => {
  expect((await request("GET", query)).status).toBe(400);
  expect((await request("POST", query)).status).toBe(400);
  expect(report).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it.each(["{", JSON.stringify({ revision: other }), " ".repeat(140) + "{}"])(
  "rejects body options %#",
  async (body) => {
    expect((await request("POST", "", body)).status).toBe(400);
    expect(save).not.toHaveBeenCalled();
  },
);

it("refuses writes without an enabled switch and a concrete deployment revision", async () => {
  vi.stubEnv("ENABLE_RELEASE_SNAPSHOT_WRITE", "false");
  expect((await request("POST")).status).toBe(409);
  vi.stubEnv("ENABLE_RELEASE_SNAPSHOT_WRITE", "true");
  for (const value of ["", "main", "bad-hash", sha.slice(0, 39)]) {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", value);
    expect((await request("POST", "?revision=" + sha)).status).toBe(409);
  }
  expect(save).not.toHaveBeenCalled();
});

it("uses the deployed revision for a save and accepts the exact match", async () => {
  for (const query of ["", "?revision=" + sha]) {
    const response = await request("POST", query, "{}");
    expect(response.status).toBe(200);
    expect(save).toHaveBeenLastCalledWith(sha);
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
  }
  vi.stubEnv("VERCEL_GIT_COMMIT_SHA", undefined);
  expect((await request("POST")).status).toBe(200);
  expect(save).toHaveBeenLastCalledWith(other);
  expect(report).not.toHaveBeenCalled();
});
it("keeps database failures private and distinguishes an unconfirmed save", async () => {
  for (const operation of [report, save])
    operation.mockRejectedValue(new Error("private-row-detail"));
  for (const method of ["GET", "POST"] as const) {
    const response = await request(method);
    expect(response.ok).toBe(false);
    expect(response.headers.get("cache-control")).toMatch(/no-store/);
    const text = await response.text();
    expect(text).not.toContain("private-row-detail");
    if (method === "POST") expect(text).toMatch(/unconfirmed/i);
  }
});
