import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { onOwnMeter, resetSpend, spentThisStepUsd } from "./model-cost";
import { modelJson, withConcurrency, withDiagnosticBudget } from "./model-json.server";

const request = {
  model: "claude-sonnet-4-6",
  maxTokens: 200,
  system: "Test",
  user: "Synthetic response",
  schema: z.object({ accepted: z.literal(true) }),
};
const sentinel = "private-synthetic-sentinel";
const text = '{"accepted":true}';
const bill = { input_tokens: 1000, output_tokens: 200 };
const reply = (usage: unknown = bill, content = text) =>
  Response.json({ content: [{ text: content }], usage });
const provider = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  resetSpend();
  provider.mockReset().mockImplementation(async () => reply());
  vi.stubGlobal("fetch", provider);
  vi.stubEnv("PUNDIT_MODEL_STUB", "false");
  vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
  vi.stubEnv("GOOGLE_AI_API_KEY", "fixture");
  vi.stubEnv("OPENAI_API_KEY", "fixture");
  vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "1.5");
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetSpend();
});

describe("provider responses that cannot establish cost", () => {
  it.each([401, 403, 429, 503])(
    "stops on HTTP %s with no repeated attempt and no raw body",
    async (status) => {
      provider.mockImplementation(async () => new Response(sentinel, { status }));
      const error = await modelJson(request).catch((reason) => reason);
      expect(provider).toHaveBeenCalledOnce();
      expect(error.message).toContain(String(status));
      expect(error.message).not.toContain(sentinel);
    },
    10_000,
  );

  it.each([
    ["absent", {}],
    ["missing input", { output_tokens: 10 }],
    ["missing output", { input_tokens: 10 }],
    ["negative", { ...bill, output_tokens: -1 }],
    ["fraction", { ...bill, output_tokens: 0.05 }],
    ["string", { ...bill, input_tokens: "10" }],
    ["invalid cached", { ...bill, cache_read_input_tokens: -10 }],
    ["negative writes", { ...bill, cache_creation_input_tokens: -10 }],
    ["zero for a nonempty response", { input_tokens: 0, output_tokens: 0 }],
  ])("holds a successful envelope with %s token usage", async (_, usage) => {
    provider.mockImplementation(async () => reply(usage));
    await expect(modelJson(request)).rejects.toThrow(/usage/i);
    expect(provider).toHaveBeenCalledOnce();
    expect(spentThisStepUsd()).toBe(0);
  });

  it.each(["gpt-5-mini", "gemini-3.5-flash"])(
    "does not turn absent usage or excessive cache reads into a free call with %s",
    async (model) => {
      for (const over of [false, true]) {
        const response = model.startsWith("gpt")
          ? {
              choices: [{ message: { content: text } }],
              usage: over
                ? {
                    prompt_tokens: 2,
                    completion_tokens: 10,
                    prompt_tokens_details: { cached_tokens: 3 },
                  }
                : undefined,
            }
          : {
              candidates: [{ content: { parts: [{ text }] } }],
              usageMetadata: over
                ? { promptTokenCount: 2, candidatesTokenCount: 10, cachedContentTokenCount: 3 }
                : undefined,
            };
        provider.mockImplementation(async () => Response.json(response));
        await expect(onOwnMeter(1, () => modelJson({ ...request, model }))).rejects.toThrow(
          /usage/i,
        );
      }
      expect(provider).toHaveBeenCalledTimes(2);
    },
  );

  it("stops waiting siblings on a timeout and leaves the next job independent", async () => {
    provider.mockRejectedValueOnce(Error(sentinel));
    const group = await onOwnMeter(1, () =>
      withConcurrency(1, () =>
        Promise.allSettled([modelJson(request), modelJson(request), modelJson(request)]),
      ),
    );
    expect(group.result.map((entry) => entry.status)).toEqual(["rejected", "rejected", "rejected"]);
    for (const entry of group.result) {
      if (entry.status === "rejected") expect(String(entry.reason)).not.toContain(sentinel);
    }
    expect(provider).toHaveBeenCalledOnce();
    expect((await onOwnMeter(1, () => modelJson(request))).costUsd).toBeCloseTo(0.006);
  });

  it.each(["size", "stream", "broken", "unreadable"])(
    "bounds a response with %s problems before trusting its contents",
    async (kind) => {
      const canceled = vi.fn();
      provider.mockImplementation(async () => {
        if (kind === "size") {
          const response = reply();
          response.headers.set("Content-Length", String(8 * 1024 * 1024));
          return response;
        }
        if (kind === "stream") {
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(1_048_577).fill(32));
                controller.enqueue(
                  new TextEncoder().encode(JSON.stringify({ content: [{ text }], usage: bill })),
                );
              },
              pull(controller) {
                controller.close();
              },
              cancel: canceled,
            }),
          );
        }
        if (kind === "unreadable") return new Response(sentinel);
        return Response.json({ content: [{ text }], usage: null });
      });
      const error = await modelJson(request).catch((reason) => reason);
      expect(error).toBeInstanceOf(Error);
      expect(provider).toHaveBeenCalledOnce();
      expect(String(error)).not.toContain(sentinel);
      if (kind === "stream") expect(canceled).toHaveBeenCalledOnce();
    },
  );

  it("refuses invalid diagnostic counts before sending a paid request", async () => {
    provider.mockImplementation(async (url) =>
      url.endsWith("/count_tokens") ? Response.json({ input_tokens: 0 }) : reply(),
    );
    await expect(
      withDiagnosticBudget({ maxCalls: 1, ceilingUsd: 0.1, maxInputTokens: 500 }, () =>
        modelJson(request),
      ),
    ).rejects.toThrow(/count/i);
    expect(provider).toHaveBeenCalledOnce();
  });
});

describe("known usage and time bounds", () => {
  it.each(["not-json", '{"accepted":false}', "{}", '{"accepted":true} {"accepted":false}'])(
    "records a paid but unusable answer once (%s)",
    async (answer) => {
      provider.mockImplementation(async () => reply(bill, answer));
      await expect(modelJson(request)).rejects.toThrow();
      expect(provider).toHaveBeenCalledOnce();
      expect(spentThisStepUsd()).toBeCloseTo(0.006);
    },
  );

  it.each([
    ["claude-sonnet-4-6", () => reply(), 0.006],
    [
      "gpt-5-mini",
      () =>
        Response.json({
          choices: [{ message: { content: text } }],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 200,
            prompt_tokens_details: { cached_tokens: 800 },
          },
        }),
      0.00047,
    ],
    [
      "gemini-3.5-flash",
      () =>
        Response.json({
          candidates: [{ content: { parts: [{ text }] } }],
          usageMetadata: {
            promptTokenCount: 1000,
            candidatesTokenCount: 100,
            thoughtsTokenCount: 100,
            cachedContentTokenCount: 800,
          },
        }),
      0.00222,
    ],
  ] as const)(
    "accounts for %s without forwarding credentials on a redirect",
    async (model, response, expected) => {
      provider.mockImplementation(async () => response());
      const measured = await onOwnMeter(1, () => modelJson({ ...request, model }));
      expect(measured.result.accepted).toBe(true);
      expect(measured.costUsd).toBeCloseTo(expected, 8);
      expect(provider.mock.calls[0][1].redirect).toBe("error");
    },
  );

  it("uses the remaining step time for later calls and refuses an expired step", async () => {
    const start = Date.now();
    vi.useFakeTimers({ now: start });
    const timeouts = vi.spyOn(AbortSignal, "timeout");
    await onOwnMeter(1, async () => {
      await modelJson(request);
      vi.setSystemTime(start + 730_000);
      await modelJson(request);
      vi.setSystemTime(start + 736_000);
      await expect(modelJson(request)).rejects.toThrow(/time|deadline/i);
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(timeouts.mock.calls.map(([value]) => value)).toEqual([120_000, 5000]);
  });
});

it("cancels a waiting request at its own deadline and restores process capacity", async () => {
  vi.useFakeTimers();
  vi.stubEnv("PUNDIT_MODEL_CONCURRENCY", "1");
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider.mockImplementationOnce(async () => {
    await blocked;
    return reply();
  });
  const first = onOwnMeter(1, () => modelJson(request));
  await vi.advanceTimersByTimeAsync(1);
  expect(provider).toHaveBeenCalledOnce();
  const queued = onOwnMeter(1, () => modelJson(request), Date.now() - 734_000).then(
    () => "ok",
    (error) => String(error),
  );
  await vi.advanceTimersByTimeAsync(1001);
  release();
  await first;
  expect(await queued).toMatch(/time|deadline/i);
  await onOwnMeter(1, () => modelJson(request));
  expect(provider).toHaveBeenCalledTimes(2);
});

it("keeps a late successful charge after an overlapping response loses its usage", async () => {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  provider
    .mockImplementationOnce(async () => {
      await blocked;
      return reply();
    })
    .mockImplementationOnce(async () => reply({}));
  const result = await onOwnMeter(1, async () => {
    const slower = modelJson(request);
    await expect(modelJson(request)).rejects.toThrow(/usage/i);
    release();
    await slower;
    await expect(modelJson(request)).rejects.toThrow(/usage/i);
  });
  expect(result.costUsd).toBeCloseTo(0.006);
  expect(provider).toHaveBeenCalledTimes(2);
});

it.each([
  ["incomplete wrapper", '{"outer":{"accepted":true}'],
  ["array", '[{"accepted":true}]'],
])("never treats an inner result of an %s as a verdict", async (_why, content) => {
  provider.mockImplementation(async () => reply(bill, content));
  await expect(modelJson(request)).rejects.toThrow();
  expect(spentThisStepUsd()).toBeCloseTo(0.006);
});

it.each([
  ["refusal", { stop_reason: "refusal" }],
  ["another text block", { content: [{ text }, { text: '{"accepted":false}' }] }],
])("withholds a parseable result with a %s", async (_, extra) => {
  provider.mockImplementation(async () =>
    Response.json({ content: [{ text }], usage: bill, ...extra }),
  );
  await expect(modelJson(request)).rejects.toThrow();
  expect(spentThisStepUsd()).toBeCloseTo(0.006);
});

it("never chooses between conflicting provider candidates", async () => {
  provider.mockImplementation(async () =>
    Response.json({
      choices: [text, '{"accepted":false}'].map((content) => ({ message: { content } })),
      usage: { prompt_tokens: 1000, completion_tokens: 200 },
    }),
  );
  await expect(modelJson({ ...request, model: "gpt-5-mini" })).rejects.toThrow();
  expect(spentThisStepUsd()).toBeGreaterThan(0);
});
