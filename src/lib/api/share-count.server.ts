import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { isCronAuthorized } from "@/lib/cron-auth";
import { addCalendarDays, londonDate } from "@/lib/london-date";
import { serviceRpc } from "@/lib/pundit/service-rest.server";
import { shareCountingSince } from "@/lib/share-count";

// The growth repository names its posts this way (CREATIVE_ID in growth.py).
const CREATIVE_ID =
  /^(INV|WA|EM|TT|YT|IG|X|RD|TH|FB|WC|LI|HN|PH|PR|CR|AD|FPL|WEB)_(CLASH|PROOF|TRIBE|BUILD|GAME|HABIT)_(CLIP|SHORT|VIDEO|STORY|POST|THREAD|COMMENT|DM|INVITE|EMAIL|PITCH|LAUNCH|NOTE)_C\d{2,3}_H\d{2,3}_V\d{1,2}_\d{8}$/;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
const ROBOT = /bot\b|crawl|spider|facebookexternalhit|^whatsapp\/|preview|headless/i;

const listener = z.string().uuid();
const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("visit"),
    listener,
    token: z.string().max(200).optional(),
    creative: z.string().max(200).optional(),
  }),
  z.object({ action: z.literal("finish"), listener, variant: z.string().uuid() }),
  z.object({
    action: z.literal("share"),
    listener,
    drop: z.string().uuid(),
    pundit: z.string().regex(/^[a-z]{1,20}$/),
    asset: z.enum(["show", "clip", "card"]),
    app: z
      .string()
      .regex(/^[a-z0-9_.-]{1,40}$/)
      .optional(),
  }),
]);

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const headers = { "Cache-Control": "no-store" };
const empty = (status: number) => new Response(null, { status, headers });

function countingToday() {
  const since = shareCountingSince();
  return since !== null && londonDate() >= since;
}

/** Records a first visit, a first finished show, or a new share link. */
export async function recordShareCount(request: Request) {
  // Off means off: the request is not even read.
  if (!countingToday()) return empty(404);
  if (request.headers.get("sec-fetch-site") !== "same-origin") return empty(403);
  if (ROBOT.test(request.headers.get("user-agent") ?? "")) return empty(204);
  const text = await request.text();
  if (text.length > 2000) return empty(413);
  let body: z.infer<typeof Body>;
  try {
    body = Body.parse(JSON.parse(text));
  } catch {
    return empty(400);
  }
  const person = hash(body.listener);
  try {
    if (body.action === "visit") {
      await serviceRpc("record_first_visit", {
        p_listener_hash: person,
        p_token_hash: body.token && TOKEN.test(body.token) ? hash(body.token) : null,
        p_creative_id: body.creative && CREATIVE_ID.test(body.creative) ? body.creative : null,
      });
      return empty(204);
    }
    if (body.action === "finish") {
      await serviceRpc("record_first_finish", {
        p_listener_hash: person,
        p_variant_id: body.variant,
      });
      return empty(204);
    }
    const token = randomBytes(16).toString("base64url");
    const minted = await serviceRpc<boolean>("record_share_link", {
      p_token_hash: hash(token),
      p_sharer_hash: person,
      p_drop_id: body.drop,
      p_pundit_id: body.pundit,
      p_asset_type: body.asset,
      p_target_app: body.app ?? null,
    });
    return minted ? Response.json({ token }, { headers }) : empty(404);
  } catch {
    console.error(JSON.stringify({ level: "error", message: "share_count_failed" }));
    return empty(503);
  }
}

const REFS = {
  attributed_new_completers: "fulltime:first-touch-finish-7d:v1",
  brand_post_new_listeners: "fulltime:brand-first-touch-finish-7d:v1",
  untokenised_new_listeners: "fulltime:untokenised-first-finish-7d:v1",
  shares_created: "fulltime:share-tokens-minted:v1",
  sharing_listeners: "fulltime:distinct-sharers:v1",
} as const;
type Metric = keyof typeof REFS;
type Row = { metric: Metric; creative_id: string | null; value: number };

/** Seven London days as the growth repository reads them. A week that counting
 *  did not cover from its first day is missing, never zero. */
export async function shareWeek(start: string, now = new Date()) {
  const since = shareCountingSince();
  const covered = since !== null && start >= since;
  const rows = covered ? await serviceRpc<Row[]>("share_week", { p_start: start }) : [];
  const observation = (metric: Metric, value: number | null, creative?: string) => ({
    metric,
    value,
    source: "fulltime-product",
    query_ref: REFS[metric],
    window_start: start,
    window_end: addCalendarDays(start, 6),
    observed_at: now.toISOString().replace("Z", "+00:00"),
    status: value === null ? "missing" : "measured",
    ...(creative ? { creative_id: creative } : {}),
    ...(covered ? {} : { note: "Counting was not on for the whole of this week." }),
  });
  const totals = (Object.keys(REFS) as Metric[]).map((metric) => {
    if (!covered) return observation(metric, null);
    const row = rows.find((item) => item.metric === metric && item.creative_id === null);
    if (!row) throw new Error(`share_week returned no ${metric} total.`);
    return observation(metric, Number(row.value));
  });
  const posts = rows
    .filter((row) => row.creative_id !== null)
    .map((row) => observation(row.metric, Number(row.value), row.creative_id!));
  return { schema_version: 1, product: "fulltime", observations: [...totals, ...posts] };
}

export async function shareWeekResponse(request: Request) {
  if (!isCronAuthorized(request)) return empty(401);
  const start = new URL(request.url).searchParams.get("start") ?? "";
  const real = /^\d{4}-\d{2}-\d{2}$/.test(start) && !Number.isNaN(Date.parse(start));
  if (!real || addCalendarDays(start, 0) !== start || addCalendarDays(start, 6) >= londonDate())
    return Response.json(
      { error: "Give start as the first of seven finished London days, YYYY-MM-DD." },
      { status: 400, headers },
    );
  try {
    return Response.json(await shareWeek(start), { headers });
  } catch {
    return Response.json({ error: "The count could not be read." }, { status: 503, headers });
  }
}
