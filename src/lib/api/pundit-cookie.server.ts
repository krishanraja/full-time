import { createHmac, timingSafeEqual } from "node:crypto";
import { parsePunditId } from "./editorial-public.server";

function cookieSecret() {
  const secret = process.env.PUNDIT_COOKIE_SECRET;
  if (!secret || secret.length < 32)
    throw new Error("PUNDIT_COOKIE_SECRET must contain at least 32 characters.");
  return secret;
}

function signature(pundit: string) {
  return createHmac("sha256", cookieSecret()).update(pundit).digest("base64url");
}

export function signedCookie(pundit: string) {
  return `${pundit}.${signature(pundit)}`;
}

export function readPunditCookie(request: Request) {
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
