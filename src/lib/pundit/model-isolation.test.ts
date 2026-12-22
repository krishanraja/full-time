import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  assertWithinBudget,
  BudgetExceededError,
  onOwnMeter,
  recordSpend,
  resetSpend,
  spentThisStepUsd,
} from "./model-cost";
import { modelJson, withConcurrency, withDiagnosticBudget } from "./model-json.server";

function barrier() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

function bill(output: number) {
  recordSpend("claude-opus-4-8", { output_tokens: output });
}

const request = {
  system: "Fixture",
  user: "Return a test object",
  model: "claude-sonnet-4-6",
  maxTokens: 20,
  schema: z.object({ ok: z.boolean() }),
};
const reply = () =>
  Response.json({
    content: [{ text: '{"ok":true}' }],
    usage: { input_tokens: 100, output_tokens: 10 },
  });
const limits = { ceilingUsd: 0.2, maxCalls: 1, maxInputTokens: 20_000 };

beforeEach(() => {
  resetSpend();
  vi.stubEnv("PUNDIT_MODEL_STUB", "false");
  vi.stubEnv("ANTHROPIC_API_KEY", "fixture");
  vi.stubEnv("PUNDIT_MODEL_CONCURRENCY", "3");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw Error("Unexpected model request.");
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  resetSpend();
});

describe("independent jobs on the same worker", () => {
  it.each([true, false])(
    "keeps each price and ceiling local, earlier job finishes first = %s",
    async (early) => {
      const a = barrier(),
        b = barrier();
      const one = onOwnMeter(0.09, async () => {
        bill(4000);
        await a.wait;
        return { stopped: isBlocked(), seen: spentThisStepUsd() };
      });
      const two = onOwnMeter(0.6, async () => {
        bill(16000);
        await b.wait;
        return { stopped: isBlocked(), seen: spentThisStepUsd() };
      });
      function isBlocked() {
        try {
          assertWithinBudget();
          return false;
        } catch (error) {
          return error instanceof BudgetExceededError;
        }
      }
      if (early) {
        a.open();
        await one;
        b.open();
      } else {
        b.open();
        await two;
        a.open();
      }
      expect(await one).toEqual({ costUsd: 0.1, result: { stopped: true, seen: 0.1 } });
      expect(await two).toEqual({ costUsd: 0.4, result: { stopped: false, seen: 0.4 } });
      expect(spentThisStepUsd()).toBe(0);
      await expect(onOwnMeter(0.09, async () => assertWithinBudget())).resolves.toMatchObject({
        costUsd: 0,
      });
    },
  );

  it("includes a failed child once and stops a sibling at the parent ceiling", async () => {
    const outcome = await onOwnMeter(0.5, async () => {
      bill(4000);
      await expect(
        onOwnMeter(0.6, async () => {
          bill(16000);
          throw Error("interrupted");
        }),
      ).rejects.toThrow("interrupted");
      await onOwnMeter(0.6, async () => {
        expect(spentThisStepUsd()).toBe(0);
        expect(() => assertWithinBudget()).toThrow(BudgetExceededError);
      });
      return spentThisStepUsd();
    });
    expect(outcome).toEqual({ costUsd: 0.5, result: 0.5 });
  });

  it.each([0, -0.2, NaN, Infinity])(
    "refuses a faulty own limit before work (%s)",
    async (amount) => {
      const work = vi.fn(async () => true);
      await expect(onOwnMeter(amount, work)).rejects.toThrow(/limit|ceiling/i);
      expect(work).not.toHaveBeenCalled();
    },
  );

  it("denies a normal caller access to someone else's reserved diagnostic", async () => {
    const gate = barrier();
    const mock = vi.fn(async (url: string) =>
      url.endsWith("count_tokens") ? Response.json({ input_tokens: 100 }) : reply(),
    );
    vi.stubGlobal("fetch", mock);
    const diagnostic = withDiagnosticBudget(limits, async () => {
      await gate.wait;
      return modelJson(request);
    });
    const intruder = await modelJson(request).then(
      () => null,
      (e) => e,
    );
    const until = mock.mock.calls.length;
    gate.open();
    const owner = await diagnostic.catch((e) => e);
    expect(intruder).toBeInstanceOf(Error);
    expect(until).toBe(0);
    expect(owner).toMatchObject({ calls: 1, result: { ok: true } });
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("keeps a detached diagnostic closed after its owner has returned", async () => {
    const gate = barrier();
    const mock = vi.fn(async () => reply());
    vi.stubGlobal("fetch", mock);
    let late!: Promise<unknown>;
    await withDiagnosticBudget(limits, async () => {
      late = gate.wait.then(() => modelJson(request));
    });
    gate.open();
    await expect(late).rejects.toThrow(/closed|stopped/);
    expect(mock).not.toHaveBeenCalled();
  });

  it("limits each reading and the combined process, even when one request exits early", async () => {
    const slow = barrier();
    let total = 0,
      peak = 0;
    const start: string[] = [];
    const mock = vi.fn(async (_url: string, init: RequestInit) => {
      const id = JSON.parse(String(init.body)).model;
      start.push(id);
      total++;
      peak = Math.max(total, peak);
      await slow.wait;
      total--;
      return reply();
    });
    vi.stubGlobal("fetch", mock);
    const group = (model: string, limit: number) =>
      withConcurrency(limit, () =>
        Promise.all(Array.from({ length: 3 }, () => modelJson({ ...request, model }))),
      );
    const one = group("claude-opus-4-8", 1);
    const two = group("claude-sonnet-4-6", 2);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const first = [...start];
    slow.open();
    await Promise.all([one, two]);
    expect(first).toEqual(["claude-opus-4-8", "claude-sonnet-4-6", "claude-sonnet-4-6"]);
    expect(peak).toBe(3);
    expect(mock).toHaveBeenCalledTimes(6);
  });
});
