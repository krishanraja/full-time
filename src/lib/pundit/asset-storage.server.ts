import { sha256Hex } from "./hash";
import { PUNDIT_IDS, type PunditId } from "./types";

const MAX_BYTES = 10 * 1024 * 1024;
/** The private bucket Krish approved on 28 December 2026. FT_REVIEW_BUCKET can
 *  name another. Either way it is refused unless storage reports it private. */
const REVIEW_BUCKET = "ft-review";
const MEDIA_ROOT = "https://fulltime.fm/api/public/media";

// A delivery address is deliberately different from the private object URL.
// Only a published parent and child can resolve it, including for range reads.
export function mediaAddress(dropId: string, punditId: PunditId, file: string) {
  if (
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(dropId) ||
    !PUNDIT_IDS.includes(punditId) ||
    !/^[a-f0-9]{64}\.(?:mp3|png)$/.test(file)
  )
    throw new Error("Invalid edition asset.");
  const tail = `${dropId}/${punditId}/${file}`;
  return {
    path: `pundits/${tail}`,
    url: `${MEDIA_ROOT}/${tail}`,
    digest: file.slice(0, 64),
    type: file.endsWith(".mp3") ? "audio/mpeg" : "image/png",
  };
}

type Address = ReturnType<typeof mediaAddress>;

function config() {
  const bucket = process.env.FT_REVIEW_BUCKET || REVIEW_BUCKET;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const base = process.env.SUPABASE_URL;
  if (
    !base ||
    !key ||
    !bucket ||
    !/^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$/.test(bucket) ||
    ["episodes", "share"].includes(bucket)
  )
    throw new Error("Private review storage bucket is missing or invalid.");
  const url = new URL(base);
  if (
    url.pathname !== "/" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
  )
    throw new Error("Invalid storage origin.");
  return { bucket, key, root: url.origin + "/storage/v1" };
}

function storage(path: string, init: RequestInit, transport: typeof fetch) {
  const { key, root } = config();
  return transport(root + path, {
    ...init,
    headers: { ...init.headers, apikey: key, authorization: "Bearer " + key },
    redirect: "error",
    signal: init.signal ?? AbortSignal.timeout(15_000),
  });
}

/** This client never creates, reconfigures or makes a bucket public.
 * The operator must independently verify the bucket's object policies. */
export async function assertPrivateStaging(transport: typeof fetch = fetch) {
  const { bucket } = config();
  const response = await storage("/bucket/" + bucket, {}, transport);
  if (!response.ok) throw new Error("Cannot verify the review bucket.");
  const data = (await response.json()) as { id?: string; name?: string; public?: boolean };
  if (data.id !== bucket || data.name !== bucket || data.public !== false)
    throw new Error("Review bucket must be private.");
}

function readReviewObject(
  address: Address,
  init: RequestInit = {},
  transport: typeof fetch = fetch,
) {
  const { bucket } = config();
  if (!/^pundits\/[a-f0-9-]{36}\/[a-z]+\/[a-f0-9]{64}\.(mp3|png)$/.test(address.path))
    throw new Error("Unrecognised storage path.");
  return storage(`/object/${bucket}/${address.path}`, init, transport);
}

function checkBytes(bytes: Uint8Array, type: string) {
  const valid =
    type === "audio/mpeg"
      ? (bytes[0] === 73 && bytes[1] === 68 && bytes[2] === 51) ||
        (bytes[0] === 255 && (bytes[1] & 224) === 224)
      : [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value);
  if (!valid || bytes.byteLength > MAX_BYTES) throw new Error("Invalid private media bytes.");
}

// Some speech responses are streamed without a declared size. Enforce the
// same storage limit while reading, before transcription or hashing.
export async function readMediaBytes(response: Response, type: string) {
  if (
    response.status !== 200 ||
    response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== type ||
    Number(response.headers.get("content-length")) > MAX_BYTES ||
    !response.body
  ) {
    await response.body?.cancel();
    throw new Error("Invalid media response.");
  }
  const reader = response.body.getReader();
  const pieces: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new Error("Media exceeds the storage limit.");
      }
      pieces.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const piece of pieces) {
    bytes.set(piece, offset);
    offset += piece.byteLength;
  }
  checkBytes(bytes, type);
  return bytes;
}

export async function verifyReviewObject(
  address: Address,
  expectedBytes?: number,
  transport: typeof fetch = fetch,
  signal?: AbortSignal,
) {
  const response = await readReviewObject(address, { signal }, transport);
  const size = Number(response.headers.get("content-length"));
  if (
    response.status !== 200 ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > MAX_BYTES ||
    (expectedBytes !== undefined && size !== expectedBytes) ||
    response.headers.get("content-type")?.split(";")[0] !== address.type
  ) {
    await response.body?.cancel();
    throw new Error("Private media type or size could not be verified.");
  }
  const bytes = await readMediaBytes(response, address.type);
  if (bytes.byteLength !== size || (await sha256Hex(bytes)) !== address.digest)
    throw new Error("Private media changed on readback.");
  return bytes;
}

async function stage(address: Address, bytes: Uint8Array) {
  const { bucket } = config();
  const response = await storage(
    `/object/${bucket}/${address.path}`,
    {
      method: "POST",
      body: new Uint8Array(bytes),
      headers: { "Content-Type": address.type, "x-upsert": "false", "cache-control": "no-store" },
    },
    fetch,
  );
  // Storage may answer 400 or 409 when the exact key already exists.
  // Accept only an independently verified byte-for-byte match.
  if (!response.ok && response.status !== 409 && response.status !== 400)
    throw new Error(`Private upload failed (${response.status}).`);
  await response.body?.cancel();
  await verifyReviewObject(address, bytes.byteLength);
}

export async function storeVariantAssets(input: {
  dropId: string;
  punditId: PunditId;
  audio: Uint8Array;
  shareImage: Uint8Array;
}) {
  checkBytes(input.audio, "audio/mpeg");
  checkBytes(input.shareImage, "image/png");
  const audio = mediaAddress(input.dropId, input.punditId, (await sha256Hex(input.audio)) + ".mp3");
  const image = mediaAddress(
    input.dropId,
    input.punditId,
    (await sha256Hex(input.shareImage)) + ".png",
  );
  await assertPrivateStaging();
  await stage(audio, input.audio);
  await stage(image, input.shareImage);
  return {
    audioUrl: audio.url,
    audioPath: audio.path,
    shareImageUrl: image.url,
    sharePath: image.path,
  };
}
