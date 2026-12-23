import { createHash } from "node:crypto";
import { callCostUsd } from "./model-cost";
import { confirmProviderUsage, readModelEnvelope } from "./model-response.server";
import { readOpenAi } from "./model-json.server";

/** One sequential, non-retrying review. Reserve a conservative upper bound
 * before each call, then replace it with the response's measured usage. */
export function reviewRequestGuard(providerFetch: typeof fetch, ceilingUsd = 0.5) {
  if (!Number.isFinite(ceilingUsd) || ceilingUsd <= 0) throw Error("Invalid review budget.");
  let active = false;
  const seen = new Set<string>();
  const receipt = { calls: 0, costUsd: 0, stopped: false };
  const guardedFetch: typeof fetch = async (url, init) => {
    if (receipt.stopped || active) {
      receipt.stopped = true;
      throw Error("Further review requests are blocked.");
    }
    const body = String(init?.body ?? "");
    const hash = createHash("sha256").update(body).digest("hex");
    const request = JSON.parse(body);
    if (
      String(url) !== "https://api.openai.com/v1/chat/completions" ||
      init?.method !== "POST" ||
      request.model !== "gpt-5.6-terra" ||
      seen.has(hash) ||
      receipt.calls >= 14
    ) {
      receipt.stopped = true;
      throw Error("Request outside the approved non-retrying review.");
    }
    const output = request.max_completion_tokens;
    if (!Number.isInteger(output) || output < 1 || output > 4000) {
      receipt.stopped = true;
      throw Error("Review output bound invalid.");
    }
    // UTF-8 byte count bounds the token count conservatively; include message
    // framing overhead as well. No cache discount is assumed before a call.
    const reservation = callCostUsd(request.model, {
      input_tokens: Buffer.byteLength(body, "utf8") + 1024,
      output_tokens: output,
    });
    if (receipt.costUsd + reservation > ceilingUsd) {
      receipt.stopped = true;
      throw Error("Remaining review budget cannot cover the next bounded request.");
    }
    seen.add(hash);
    receipt.calls++;
    active = true;
    try {
      const response = await providerFetch(url, { ...init, redirect: "error" });
      const raw = await readModelEnvelope(response);
      confirmProviderUsage("openai", raw);
      receipt.costUsd += callCostUsd(request.model, readOpenAi(raw).usage);
      if (receipt.costUsd > ceilingUsd) throw Error("Review spend exceeded its reservation.");
      return Response.json(raw);
    } catch {
      receipt.stopped = true;
      throw Error("Review request failed. Further requests are blocked.");
    } finally {
      active = false;
    }
  };
  return { guardedFetch, receipt };
}
