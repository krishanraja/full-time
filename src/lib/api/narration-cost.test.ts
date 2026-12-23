import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { narrate, quotaShouldStop } from "./narration.server";

const line =
  "The game changed when North Town scored again. The visitors finally had to come forward.";
const read = (maxTakes?: number) =>
  narrate(line, "North Town scored again.", "af_71", [], {
    voiceId: "fixture-voice",
    maxTakes,
  });
const calls: string[] = [];
let synthesis: () => Response;
let transcript: () => Response;
let quota: () => Response;

beforeEach(() => {
  calls.length = 0;
  vi.stubEnv("PUNDIT_MODEL_STUB", "false");
  vi.stubEnv("ELEVENLABS_API_KEY", "local-simulation");
  vi.stubEnv("TTS_MONTHLY_CHARACTER_CAPACITY", "0");
  quota = () => Response.json({ character_count: 123, character_limit: 100_000 });
  synthesis = () =>
    new Response(new Uint8Array([73, 68, 51, 1]), { headers: { "content-type": "audio/mpeg" } });
  transcript = () => Response.json({ text: line });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.endsWith("/user/subscription")) {
        calls.push("quota");
        return quota();
      }
      if (url.includes("/text-to-speech/fixture-voice?")) {
        calls.push("voice");
        return synthesis();
      }
      if (url.endsWith("/speech-to-text")) {
        calls.push("transcript");
        return transcript();
      }
      throw Error("Unexpected endpoint");
    }),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("paid narration boundaries", () => {
  it("does not contact speech services for a stubbed rehearsal", async () => {
    vi.stubEnv("PUNDIT_MODEL_STUB", "true");
    await expect(read()).rejects.toThrow(/stub/i);
    expect(calls).toEqual([]);
  });
  it.each([400, 401, 403, 429, 502, 503])(
    "does not buy a repeat take on HTTP %i",
    async (status) => {
      synthesis = () => new Response("private provider detail", { status });
      const error = await read().catch((err: Error) => err.message);
      expect(calls).toEqual(["quota", "voice"]);
      expect(error).toContain(String(status));
      expect(error).not.toContain("private provider detail");
    },
  );
  it("does not replay an ambiguous request after a timeout", async () => {
    synthesis = () => {
      throw new DOMException("deadline", "TimeoutError");
    };
    await expect(read()).rejects.toThrow();
    expect(calls).toEqual(["quota", "voice"]);
  });
  it.each(["unavailable", "missing", "blank", "malformed"])(
    "does not re-record when verification is %s",
    async (issue) => {
      transcript = () =>
        issue === "unavailable"
          ? new Response(null, { status: 503 })
          : issue === "missing"
            ? Response.json({})
            : issue === "blank"
              ? Response.json({ text: "   " })
              : Response.json({ text: 42 });
      await expect(read()).rejects.toThrow();
      expect(calls).toEqual(["quota", "voice", "transcript"]);
    },
  );
  it("does not start another paid step when the shared time budget runs out", async () => {
    const budget = new AbortController();
    const actual = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
      ms === 540_000 ? budget.signal : actual(ms),
    );
    const complete = synthesis;
    synthesis = () => {
      budget.abort();
      return complete();
    };
    await expect(read()).rejects.toThrow();
    expect(calls).toEqual(["quota", "voice"]);
  });
  it("stops reading an oversized stream before requesting a transcript", async () => {
    const cancel = vi.fn();
    synthesis = () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array(6 * 1024 * 1024));
          },
          cancel,
        }),
        { headers: { "content-type": "audio/mpeg" } },
      );
    await expect(read()).rejects.toThrow(/limit/);
    expect(cancel).toHaveBeenCalledOnce();
    expect(calls).toEqual(["quota", "voice"]);
  });
  it.each(["empty", "html"])("never transcribes a broken audio response (%s)", async (issue) => {
    synthesis = () =>
      issue === "empty"
        ? new Response(null, { headers: { "content-type": "audio/mpeg" } })
        : new Response("<html>Try later</html>", { headers: { "content-type": "text/html" } });
    await expect(read()).rejects.toThrow();
    expect(calls).toEqual(["quota", "voice"]);
  });
  it("withholds an inserted tens word even when overall word error is below one percent", async () => {
    const text = line.repeat(24) + " They had two shots.";
    transcript = () => Response.json({ text: text.replace("two shots", "twenty two shots") });
    await expect(
      narrate(text, "They had two shots.", "af_71", [], {
        voiceId: "fixture-voice",
        maxTakes: 1,
      }),
    ).rejects.toThrow(/fidelity_numbers/);
    expect(calls).toEqual(["quota", "voice", "transcript"]);
  });

  it("can still retry a measured fidelity failure once and verify the new take", async () => {
    let count = 0;
    transcript = () =>
      Response.json({ text: ++count === 1 ? "A completely different match." : line });
    const result = await read();
    expect(calls).toEqual(["quota", "voice", "transcript", "voice", "transcript"]);
    expect(result.fidelity.wer).toBe(0);
  });
  it.each([1, 2, 3])("stops at the approved limit of %i fidelity attempts", async (limit) => {
    transcript = () => Response.json({ text: "A completely different match." });
    await expect(read(limit)).rejects.toThrow(/failed closed/);
    expect(calls.filter((c) => c === "voice")).toHaveLength(limit);
  });
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "rejects unusable capacity counts (%s)",
    (used) => {
      expect(
        quotaShouldStop({ used, limit: 100_000, floor: 0, requestedCharacters: 120 }).stop,
      ).toBe(true);
    },
  );
  it("stops at the quota check when a negative usage count exaggerates headroom", async () => {
    quota = () => Response.json({ character_count: -40_000, character_limit: 1 });
    await expect(read()).rejects.toThrow(/capacity/i);
    expect(calls).toEqual(["quota"]);
  });
});
