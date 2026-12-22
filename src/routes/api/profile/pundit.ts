import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import type { Database } from "@/integrations/supabase/types";
import { parsePunditId } from "@/lib/api/editorial-public.server";

const bodySchema = z.object({
  pundit: z.enum(["zen", "gaffer", "stats", "romantic", "doomer", "banter"]),
});

function cookieSecret() {
  const secret = process.env.PUNDIT_COOKIE_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("PUNDIT_COOKIE_SECRET must contain at least 32 characters.");
  return secret;
}

function signature(pundit: string) {
  return createHmac("sha256", cookieSecret()).update(pundit).digest("base64url");
}

function signedCookie(pundit: string) {
  return `${pundit}.${signature(pundit)}`;
}

function readPunditCookie(request: Request) {
  const raw = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("ft_pundit="))
    ?.slice("ft_pundit=".length);
  if (!raw) return null;
  const [punditValue, provided, extra] = raw.split(".");
  if (extra !== undefined) return null;
  const pundit = parsePunditId(punditValue);
  if (!pundit || !provided) return null;
  const expected = signature(pundit);
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? pundit : null;
}

const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" };

class InvalidSession extends Error {}

async function accountFor(request: Request) {
  const authorization = request.headers.get("authorization");
  if (!authorization) return null;
  if (!authorization.startsWith("Bearer ")) throw new InvalidSession();
  const token = authorization.slice("Bearer ".length);
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Supabase configuration is missing.");
  const supabase = createClient<Database>(url, key, {
    global: { headers: { Authorization: authorization } },
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.auth.getClaims(token);
  const userId = data?.claims?.sub;
  if (error || !userId) throw new InvalidSession();
  if (data.claims.is_anonymous === true) return null;
  return { supabase, userId };
}

function unavailable(error: unknown) {
  return Response.json(
    { error: "Could not check the AI Pundit preference." },
    { status: error instanceof InvalidSession ? 401 : 503, headers: privateHeaders },
  );
}

export const Route = createFileRoute("/api/profile/pundit")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        try {
          const account = await accountFor(request);
          if (account) {
            const { data, error } = await account.supabase
              .from("profiles")
              .select("voice_style_pref")
              .eq("id", account.userId)
              .maybeSingle();
            if (error) throw error;
            const pundit = parsePunditId(data?.voice_style_pref);
            if (pundit)
              return Response.json({ pundit, source: "account" }, { headers: privateHeaders });
          }
          const pundit = readPunditCookie(request);
          return Response.json(
            { pundit, source: pundit ? "device" : null },
            { headers: privateHeaders },
          );
        } catch (error) {
          return unavailable(error);
        }
      },
      PUT: async ({ request }) => {
        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return Response.json({ error: "Invalid pundit." }, { status: 400 });
        try {
          const { pundit } = parsed.data;
          const account = await accountFor(request);
          // Validate the cookie configuration before any durable write.
          const cookie = signedCookie(pundit);
          if (account) {
            const { data, error } = await account.supabase
              .from("profiles")
              .upsert({ id: account.userId, voice_style_pref: pundit }, { onConflict: "id" })
              .select("voice_style_pref")
              .single();
            if (error || data.voice_style_pref !== pundit)
              throw new Error("The selected AI Pundit was not saved.");
          }
          return Response.json(
            { ok: true, pundit, synced: Boolean(account) },
            {
              headers: {
                ...privateHeaders,
                "Set-Cookie": `ft_pundit=${cookie}; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax`,
              },
            },
          );
        } catch (error) {
          return unavailable(error);
        }
      },
    },
  },
});
