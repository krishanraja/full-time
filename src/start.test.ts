import { beforeEach, it, expect, vi } from "vitest";
import { startInstance } from "./start";

const { available, emailReturn, getSession } = vi.hoisted(() => ({
  available: vi.fn(),
  emailReturn: vi.fn(),
  getSession: vi.fn(),
}));
vi.mock("./lib/supabase-availability", () => ({ hasClientSupabaseConfig: available }));
vi.mock("./lib/email-return", () => ({ emailReturn }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession } } }));

beforeEach(() => {
  vi.resetAllMocks();
  available.mockReturnValue(true);
  getSession.mockResolvedValue({ data: { session: { access_token: "local-session" } } });
});

async function attachToRequest() {
  const options = await startInstance.getOptions();
  const client = options.functionMiddleware?.[0]?.options.client;
  if (!client) throw new Error("The global session check is missing.");
  const next = vi.fn();
  await client({ next } as unknown as Parameters<typeof client>[0]);
  return next;
}

it("keeps the generated auth attachment on ordinary server functions", async () => {
  const next = await attachToRequest();
  expect(getSession).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledExactlyOnceWith({
    headers: { Authorization: "Bearer local-session" },
  });
});

it("does not use an older account after a failed email link", async () => {
  emailReturn.mockResolvedValue(false);
  const next = await attachToRequest();
  expect(getSession).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledExactlyOnceWith();
});

it("waits for the link to resolve before selecting the account", async () => {
  let finish!: (ok: boolean) => void;
  emailReturn.mockReturnValue(
    new Promise<boolean>((resolve) => {
      finish = resolve;
    }),
  );
  const response = attachToRequest();
  await vi.waitFor(() => expect(emailReturn).toHaveBeenCalled());
  expect(getSession).not.toHaveBeenCalled();
  finish(true);
  const next = await response;
  expect(getSession).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledOnce();
});

it("keeps public calls available without browser storage", async () => {
  available.mockReturnValue(false);
  const next = await attachToRequest();
  expect(getSession).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledExactlyOnceWith();
});

async function checkOrigin(handlerType: "serverFn" | "router", headers: HeadersInit) {
  const { requestMiddleware = [] } = await startInstance.getOptions();
  const request = new Request("https://example.invalid/", { headers });
  const run = async (index: number): Promise<Response> => {
    const layer = requestMiddleware[index]?.options.server;
    if (!layer) return new Response(null, { status: 204 });
    return (await layer({
      request,
      handlerType,
      next: () => run(index + 1),
    } as unknown as Parameters<typeof layer>[0])) as Response;
  };
  return (await run(0)).status;
}

it.each([
  ["same origin fetch", { "Sec-Fetch-Site": "same-origin" }, 204],
  ["matching origin", { Origin: "https://example.invalid" }, 204],
  ["matching referrer", { Referer: "https://example.invalid/settings" }, 204],
  ["unknown caller", {}, 403],
  ["different origin", { Origin: "https://elsewhere.invalid" }, 403],
  ["separate site", { "Sec-Fetch-Site": "cross-site" }, 403],
] as const)(
  "uses the framework origin check on server functions for %s",
  async (_, headers, status) => {
    expect(await checkOrigin("serverFn", headers)).toBe(status);
  },
);

it("keeps public navigation and separately authenticated HTTP handlers independent", async () => {
  expect(await checkOrigin("router", {})).toBe(204);
  expect(await checkOrigin("router", { "Sec-Fetch-Site": "cross-site" })).toBe(204);
});
