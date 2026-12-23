// Bound the decoded object, including chunked replies without a declared length.
export async function readJsonObject(response: Response, limit: number, failure: string) {
  if (
    !response.body ||
    response.status !== 200 ||
    Number(response.headers.get("content-length")) > limit
  ) {
    void response.body?.cancel().catch(() => {});
    throw new Error(failure);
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
    // A JSON parse error can contain the remote response.
    throw new Error(failure);
  } finally {
    reader.releaseLock();
  }
}
