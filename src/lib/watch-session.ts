import { emailConfirmed, emailReturn } from "./email-return";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";

/** A hint about when to load the client. Only the SDK and server can
 * establish account identity. Never parse a stored session here. */
export function mightHaveSession() {
  if (typeof window === "undefined" || emailReturn()) return true;
  try {
    const url = new URL(window.location.href);
    const param = /^(code|token_hash|access_token|error|error_code)$/;
    if (
      [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()].some((key) =>
        param.test(key),
      )
    )
      return true;
    // SupabaseClient's default key for the configured project.
    const project = new URL(import.meta.env.VITE_SUPABASE_URL).hostname.split(".")[0];
    const key = `sb-${project}-auth-token`;
    return key in window.localStorage || `${key}-code-verifier` in window.localStorage;
  } catch {
    // If unsure, let the SDK decide. Callers separately guard missing storage.
    return true;
  }
}

type Update = (event: AuthChangeEvent, session: Session | null) => void;

/** A first-time listener can play without downloading the account client.
 * A sign-in from a second tab wakes this observer. Do not wait for a reload. */
export function watchSession(update: Update, onError?: (reason?: "link") => void) {
  let disposed = false;
  let started = false;
  let unsubscribe: (() => void) | undefined;
  const load = async () => {
    if (disposed || started || !mightHaveSession()) return;
    started = true;
    let receivedEvent = false;
    try {
      const signingIn = emailReturn();
      if (signingIn && !(await signingIn)) {
        started = false;
        if (!disposed) onError?.("link");
        return;
      }
      const { supabase } = await import("@/integrations/supabase/client");
      if (disposed) return;
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (disposed) return;
        receivedEvent = true;
        update(event, session);
      });
      unsubscribe = () => data.subscription.unsubscribe();
      // A later sign-in or sign-out beats a slow initial lookup.
      if (!onError) return;
      const result = await supabase.auth.getSession();
      if (disposed || receivedEvent) return;
      if (result.error) onError();
      else update("INITIAL_SESSION", result.data.session);
    } catch {
      if (!disposed && !receivedEvent) onError?.();
    }
  };
  const wake = () => void load();
  window.addEventListener(emailConfirmed, wake);
  window.addEventListener("storage", wake);
  window.addEventListener("pageshow", wake);
  wake();
  if (!started) update("INITIAL_SESSION", null);
  return () => {
    disposed = true;
    window.removeEventListener(emailConfirmed, wake);
    window.removeEventListener("storage", wake);
    window.removeEventListener("pageshow", wake);
    unsubscribe?.();
  };
}
