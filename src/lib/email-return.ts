import { hasClientSupabaseConfig } from "./supabase-availability";

let signIn: Promise<boolean> | undefined;
export const emailConfirmed = "ft:email-confirmed";

// Open only on a link return. Another tab may complete a new link while
// this listener is using the public player. A storage or focus event alone
// cannot distinguish that from restoring an earlier account.
function confirmationChannel() {
  try {
    return new window.BroadcastChannel("ft-email-return");
  } catch {
    return null;
  }
}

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
  const channel = confirmationChannel();
  const attempt = redeem(params)
    .then((id) => {
      if (!id) return false;
      // Never put a credential, email address or callback URL on the channel.
      try {
        channel?.postMessage(id);
      } catch {
        // A restricted browser must not invalidate the successful sign-in.
      }
      channel?.close();
      return true;
    })
    .catch(() => false);
  signIn = attempt;
  if (channel) watchConfirmation(channel, attempt);
  void attempt.then((ok) => {
    if (ok || window.location.href !== url.href) return;
    channel?.close();
    const dest = ["/", "/archive", "/waitlist", "/pro", "/following"].includes(url.pathname)
      ? url.pathname
      : "/settings";
    window.location.replace("/auth?" + new URLSearchParams({ redirect: dest, link: "failed" }));
  });
}

function watchConfirmation(channel: BroadcastChannel, attempt: Promise<boolean>) {
  let cancel: (() => void) | undefined;
  channel.onmessage = async ({ data: owner }) => {
    if (typeof owner !== "string" || !owner || (await attempt) || signIn !== attempt) return;
    cancel?.();

    // Firefox can deliver the confirmation before the SDK can see the new
    // session. Accept storage changes only briefly after that exact signal.
    const stop = () => {
      window.removeEventListener("storage", check);
      clearTimeout(timer);
      cancel = undefined;
    };
    const check = async () => {
      try {
        const { supabase } = await import("@/integrations/supabase/client");
        const { data, error } = await supabase.auth.getSession();
        if (cancel !== stop || signIn !== attempt || error) return;
        const user = data.session?.user;
        if (!user || user.is_anonymous || user.id !== owner) return;
        stop();
        signIn = undefined;
        channel.close();
        window.dispatchEvent(new Event(emailConfirmed));
      } catch {
        // Keep the link failure and its explicit retry available.
      }
    };
    cancel = stop;
    const timer = setTimeout(stop, 5_000);
    window.addEventListener("storage", check);
    await check();
  };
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
  const user = data.session?.user;
  return !error && user && !user.is_anonymous ? user.id : false;
}

export function emailReturn() {
  return signIn;
}
