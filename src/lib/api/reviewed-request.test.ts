import { afterEach, expect, it, vi } from "vitest";
import { publicRunOutcome, readPublicationRequest } from "./editorial-request";
import { Route } from "@/routes/api/internal/publish-drop";

const publish = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pundit/reviewed-publication.server", () => ({
  publicationEnabled: () => process.env.PUNDIT_PUBLICATION_ENABLED === "true",
  publishReviewedDrop: publish,
}));

const dropId = crypto.randomUUID();
const revision = crypto.randomUUID();
const ids = Array.from({ length: 7 }, () => crypto.randomUUID());
const one = { dropId, revision, reviewIds: ids.slice(0, 1) };
function request(
  input: unknown = one,
  query = "",
  auth = "Bearer synthetic",
  type = "application/json",
) {
  return new Request("http://127.0.0.1/api/internal/publish-drop" + query, {
    method: "POST",
    headers: { authorization: auth, "content-type": type },
    body: typeof input === "string" ? input : JSON.stringify(input),
  });
}
const handle = (
  Route.options as unknown as {
    server: { handlers: { POST: (arg: { request: Request }) => Promise<Response> } };
  }
).server.handlers.POST;

afterEach(() => {
  publish.mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it.each([
  null,
  "",
  "{}",
  "{",
  " ".repeat(1024) + JSON.stringify(one),
  { dropId },
  { dropId, revision },
  { ...one, dropId: "drop" },
  { ...one, revision: "latest" },
  { ...one, reviewIds: [] },
  { ...one, reviewIds: ids },
  { ...one, reviewIds: [ids[0], ids[0].toUpperCase()] },
  { ...one, reviewIds: [null] },
  { ...one, publishAll: true },
])("rejects an incomplete, ambiguous or oversized decision set %#", async (input) => {
  expect(await readPublicationRequest(request(input))).toBeNull();
});

it("accepts six distinct decisions in a bounded JSON request only", async () => {
  const all = { ...one, reviewIds: ids.slice(0, 6) };
  expect(
    await readPublicationRequest(request(all, "", "", "application/json; charset=utf-8")),
  ).toEqual(all);
  expect(await readPublicationRequest(request(all, "?force=1"))).toBeNull();
  expect(await readPublicationRequest(request(all, "", "", "text/plain"))).toBeNull();
});

it("gates the command before any work and redacts failures", async () => {
  vi.stubEnv("CRON_SECRET", "synthetic");
  vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "false");
  expect((await handle({ request: request(one, "", "Bearer other") })).status).toBe(401);
  expect((await handle({ request: request({ dropId }) })).status).toBe(400);
  expect((await handle({ request: request() })).status).toBe(409);
  expect(publish).not.toHaveBeenCalled();
  vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "true");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const info = vi.spyOn(console, "log").mockImplementation(() => {});
  publish.mockRejectedValueOnce(new Error(ids[0]));
  const failed = await handle({ request: request() });
  expect(failed.status).toBe(409);
  expect(await failed.text()).not.toContain(ids[0]);
  const receipt = { dropId, revision, variantCount: 1, published: true };
  publish.mockResolvedValueOnce(receipt);
  const released = await handle({ request: request() });
  expect(await released.json()).toEqual(receipt);
  expect(released.headers.get("cache-control")).toContain("no-store");
  expect(publish).toHaveBeenLastCalledWith(one);
  expect(JSON.stringify([error.mock.calls, info.mock.calls])).not.toContain(ids[0]);
});

it("distinguishes a waiting recording, a rehearsal and a verified release", () => {
  const result = { promise: { passed: true }, published: false };
  expect(publicRunOutcome(result)).toBe("private_pass");
  expect(publicRunOutcome({ ...result, awaitingReview: true })).toBe("awaiting_review");
  expect(publicRunOutcome({ ...result, awaitingReview: true, published: true })).toBe("unknown");
  expect(publicRunOutcome({ ...result, published: true })).toBe("published");
});
