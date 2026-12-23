import { readJsonObject } from "@/lib/api/json-response.server";
import { z } from "zod";
import type { Provider } from "./model-selection.server";

// Completion output is capped at 16,000 tokens. Bound the surrounding reply
// as it arrives, including chunked responses with no Content-Length.
export function readModelEnvelope(response: Response, limit = 1_048_576) {
  return readJsonObject(response, limit, "Invalid model response.");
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
