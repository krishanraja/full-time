import { z } from "zod";
import type { Provider } from "./model-selection.server";

// Completion output is capped at 16,000 tokens. Bound the surrounding reply
// as it arrives, including chunked responses with no Content-Length.
export async function readModelEnvelope(response: Response, limit = 1_048_576) {
  if (
    !response.body ||
    response.status !== 200 ||
    Number(response.headers.get("content-length")) > limit
  ) {
    void response.body?.cancel().catch(() => {});
    throw new Error("Invalid model response.");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > limit) throw new Error("Oversized response.");
      text += decoder.decode(value, { stream: true });
    }
    const raw: unknown = JSON.parse(text + decoder.decode());
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
    return raw as Record<string, unknown>;
  } catch {
    void reader.cancel().catch(() => {});
    // A JSON parse error can contain the provider's text.
    throw new Error("Invalid model response.");
  } finally {
    reader.releaseLock();
  }
}

const tokens = z.int().nonnegative();
const usage = {
  anthropic: z
    .object({
      input_tokens: tokens,
      output_tokens: tokens,
      cache_read_input_tokens: tokens.optional(),
      cache_creation_input_tokens: tokens.optional(),
    })
    .refine(
      (item) =>
        item.input_tokens > 0 ||
        !!item.cache_read_input_tokens ||
        !!item.cache_creation_input_tokens,
    ),
  openai: z
    .object({
      prompt_tokens: tokens.positive(),
      completion_tokens: tokens,
      prompt_tokens_details: z.object({ cached_tokens: tokens.optional() }).optional(),
    })
    .refine((item) => (item.prompt_tokens_details?.cached_tokens ?? 0) <= item.prompt_tokens),
  google: z
    .object({
      promptTokenCount: tokens.positive(),
      candidatesTokenCount: tokens,
      thoughtsTokenCount: tokens.optional(),
      cachedContentTokenCount: tokens.optional(),
    })
    .refine(
      (item) =>
        (item.cachedContentTokenCount ?? 0) <= item.promptTokenCount &&
        Number.isSafeInteger(item.candidatesTokenCount + (item.thoughtsTokenCount ?? 0)),
    ),
} satisfies Record<Provider, z.ZodType>;

/** Check what arrived before any defensive display defaults can turn
 * missing counts into zeros, or clamp an impossible discount to zero. */
export function confirmProviderUsage(provider: Provider, raw: Record<string, unknown>) {
  if (!usage[provider].safeParse(provider === "google" ? raw.usageMetadata : raw.usage).success) {
    throw new Error("Model usage is missing or inconsistent.");
  }
}
