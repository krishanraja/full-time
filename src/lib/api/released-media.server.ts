import { hasReleasedAt, hasReleasedAudio, type PublishedMedia } from "@/lib/published-show";
import { mediaAddress, readReviewObject } from "@/lib/pundit/asset-storage.server";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { sha256Hex } from "@/lib/pundit/hash";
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
    if (request.headers.get("if-none-match") === etag)
      return new Response(null, { status: 304, headers });
    const ifRange = request.headers.get("if-range");
    const raw =
      request.method === "GET" && (!ifRange || ifRange === etag)
        ? request.headers.get("range")
        : null;
    const range = raw !== null ? requestedBytes(raw, size) : null;
    if (raw !== null && !range) return unavailable(416, { "Content-Range": `bytes */${size}` });
    const count = range ? range.end - range.start + 1 : size;
    headers.set("Content-Length", String(count));
    if (request.method === "HEAD") return new Response(null, { headers });

    const segment = range ? `${range.start}-${range.end}` : null;
    if (segment) headers.set("Content-Range", `bytes ${segment}/${size}`);
    const source = await readReviewObject(address, {
      headers: segment ? { Range: `bytes=${segment}` } : {},
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]),
    });
    const length = Number(source.headers.get("content-length"));
    const partial =
      source.status === 206 &&
      segment &&
      length === count &&
      source.headers.get("content-range") === headers.get("Content-Range");
    if (
      !source.body ||
      source.headers.get("content-type")?.split(";")[0] !== address.type ||
      (!partial && !(source.status === 200 && length === size))
    ) {
      await source.body?.cancel();
      return unavailable(502);
    }
    if (partial) return new Response(source.body, { status: 206, headers });
    // Some origins ignore Range. Check the full immutable file before slicing.
    const bytes = new Uint8Array(await source.arrayBuffer());
    if (bytes.length !== size || (await sha256Hex(bytes)) !== address.digest)
      return unavailable(502);
    return new Response(range ? bytes.slice(range.start, range.end + 1) : bytes, {
      status: range ? 206 : 200,
      headers,
    });
  } catch {
    console.error(JSON.stringify({ message: "released_media_unavailable", dropId: id, pundit }));
    return unavailable(503);
  }
}
