import { hasReleasedAt, hasReleasedAudio, type PublishedMedia } from "@/lib/published-show";
import { mediaAddress, verifyReviewObject } from "@/lib/pundit/asset-storage.server";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { parsePunditId, isValidDropId } from "./editorial-public.server";

type ReleasedAsset = PublishedMedia & {
  audio_storage_path: string;
  share_storage_path: string;
  share_image_url: string;
  editorial_revision: string | null;
  audio_quality: { revision?: string; shareBytes?: number; passed?: boolean } | null;
  daily_drops: {
    coverage_date: string;
    published_at: string | null;
    editorial_revision: string | null;
  };
};

type ByteRange = { start: number; end: number };
function requestedBytes(header: string, size: number): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const [, from, to] = match;
  if (!Number.isSafeInteger(Number(from)) || !Number.isSafeInteger(Number(to))) return null;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(size - 1, Number(to)) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

const unavailable = (status: number, extra: Record<string, string> = {}) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", ...extra } });

// Only overlap reads for the same immutable object in this worker. Each
// caller must independently pass the current release gate. No result is
// cached after the last reader, including failures and cancelled requests.
type PendingRead = {
  bytes: ReturnType<typeof verifyReviewObject>;
  controller: AbortController;
  readers: number;
};
const pending = new Map<string, PendingRead>();

async function readReleasedBytes(
  address: ReturnType<typeof mediaAddress>,
  size: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const key = `${address.path}:${size}`;
  let active = pending.get(key);
  if (!active) {
    const controller = new AbortController();
    const bound = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    active = { bytes: verifyReviewObject(address, size, fetch, bound), controller, readers: 0 };
    pending.set(key, active);
  }
  active.readers++;
  let cancel!: () => void;
  const cancelled = new Promise<never>((_, reject) => {
    cancel = () => reject(signal.reason);
    signal.addEventListener("abort", cancel, { once: true });
  });
  try {
    return await Promise.race([active.bytes, cancelled]);
  } finally {
    signal.removeEventListener("abort", cancel);
    if (--active.readers === 0) {
      pending.delete(key);
      active.controller.abort();
    }
  }
}

/** Only respond to an exact released file. Never forward a caller URL,
 * credentials, storage redirects or response headers to the other side. */
export async function releasedMedia(
  request: Request,
  params: { id: string; pundit: string; file: string },
) {
  const { id, file } = params;
  const pundit = parsePunditId(params.pundit);
  if (!pundit || !isValidDropId(id) || !/^[a-f0-9]{64}\.(mp3|png)$/.test(file))
    return unavailable(404);
  const address = mediaAddress(id.toLowerCase(), pundit, file);
  try {
    const [row] = await serviceRest<ReleasedAsset[]>(
      `pundit_variants?drop_id=eq.${id}&pundit_id=eq.${pundit}&status=eq.published&daily_drops.status=eq.published` +
        "&select=published_at,editorial_revision,audio_url,audio_duration_sec,audio_bytes,audio_storage_path,share_storage_path,share_image_url,audio_quality,daily_drops!inner(coverage_date,published_at,editorial_revision)&limit=1",
      { timeoutMs: 4500 },
    );
    const day = row?.daily_drops;
    const now = new Date();
    if (
      !day ||
      !row.editorial_revision ||
      day.editorial_revision !== row.editorial_revision ||
      row.audio_quality?.passed !== true ||
      row.audio_quality.revision !== row.editorial_revision ||
      !hasReleasedAt(day.published_at, now, day.coverage_date) ||
      !hasReleasedAudio(row, now, day.coverage_date)
    )
      return unavailable(404);

    const audio = address.type === "audio/mpeg";
    if (
      (audio ? row.audio_url : row.share_image_url) !== address.url ||
      (audio ? row.audio_storage_path : row.share_storage_path) !== address.path
    )
      return unavailable(404);
    const size = audio ? row.audio_bytes : row.audio_quality.shareBytes;
    if (!size || !Number.isSafeInteger(size) || size <= 0 || size > 10 * 1024 * 1024)
      return unavailable(503);

    const etag = `"${address.digest}"`;
    const headers = new Headers({
      "Content-Type": address.type,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-cache",
      ETag: etag,
    });
    const unchanged = request.headers.get("if-none-match") === etag;
    const ifRange = request.headers.get("if-range");
    const raw =
      !unchanged && request.method === "GET" && (!ifRange || ifRange === etag)
        ? request.headers.get("range")
        : null;
    const range = raw !== null ? requestedBytes(raw, size) : null;
    if (raw !== null && !range) return unavailable(416, { "Content-Range": `bytes */${size}` });
    // A matching Content-Range authenticates no bytes. Never forward an
    // origin slice under the reviewed digest, even for an open-ended seek.
    // HEAD and conditional requests also need a currently verifiable object.
    const bytes = await readReleasedBytes(address, size, request.signal).catch(() => null);
    if (!bytes) return unavailable(502);
    if (unchanged) return new Response(null, { status: 304, headers });
    headers.set("Content-Length", String(range ? range.end - range.start + 1 : size));
    if (request.method === "HEAD") return new Response(null, { headers });
    if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
    return new Response(range ? bytes.slice(range.start, range.end + 1) : bytes, {
      status: range ? 206 : 200,
      headers,
    });
  } catch {
    console.error(JSON.stringify({ message: "released_media_unavailable", dropId: id, pundit }));
    return unavailable(503);
  }
}
