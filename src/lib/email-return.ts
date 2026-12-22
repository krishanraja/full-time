import { hasClientSupabaseConfig } from "./supabase-availability";

let signIn: Promise<boolean> | undefined;

/** An email grant lives in the URL fragment. Emptying location.hash after
 * the exchange creates an extra history entry with the original secret.
 * Replace the entry before the router or account client sees it. */
export function prepareEmailReturn() {
  if (typeof window === "undefined" || signIn || !window.location.hash) return;
  const url = new URL(window.location.href);
  const params = new URLSearchParams(url.hash.slice(1));
  if (
    !params.has("access_token") &&
    !params.has("refresh_token") &&
    params.get("error_code") !== "otp_expired"
  )
    return;
  url.hash = "";
  window.history.replaceState(window.history.state, "", url.href);
  if (!hasClientSupabaseConfig()) return;
  signIn = redeem(params).catch(() => false);
  void signIn.then((ok) => {
    if (ok || window.location.href !== url.href) return;
    const dest = ["/", "/archive", "/waitlist", "/pro", "/following"].includes(url.pathname)
      ? url.pathname
      : "/settings";
    window.location.replace("/auth?" + new URLSearchParams({ redirect: dest, link: "failed" }));
  });
}

async function redeem(params: URLSearchParams) {
  const access = params.get("access_token");
  const refresh = params.get("refresh_token");
  if (
    !access ||
    !refresh ||
    params.getAll("access_token").length !== 1 ||
    params.getAll("refresh_token").length !== 1 ||
    params.has("error") ||
    params.has("error_code") ||
    params.get("token_type") !== "bearer" ||
    !/^[1-9]\d*$/.test(params.get("expires_in") ?? "")
  )
    return false;
  const { supabase } = await import("@/integrations/supabase/client");
  const { data, error } = await supabase.auth.setSession({
    access_token: access,
    refresh_token: refresh,
  });
  return !error && !!data.session && !data.session.user.is_anonymous;
}

export function emailReturn() {
  return signIn;
}
