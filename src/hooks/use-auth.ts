import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { hasClientSupabaseConfig } from "@/lib/supabase-availability";

export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!hasClientSupabaseConfig()) {
      setError("Sign-in is unavailable in this browser.");
      setLoading(false);
      return;
    }
    let mounted = true;
    let receivedEvent = false;
    const timeout = window.setTimeout(() => {
      if (!mounted) return;
      setError("Sign-in status took too long to load.");
      setLoading(false);
    }, 8_000);
    const update = (next: Session | null, failed = false) => {
      if (!mounted) return;
      window.clearTimeout(timeout);
      setSession(next?.user.is_anonymous ? null : next);
      setError(failed ? "Couldn’t check sign-in status." : null);
      setLoading(false);
    };

    // A later sign-in or sign-out event owns the screen. A slower initial
    // session lookup must never bring the previous account back.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      receivedEvent = true;
      update(next);
    });
    void supabase.auth.getSession().then(
      ({ data, error }) => {
        if (!receivedEvent) update(data.session, Boolean(error));
      },
      () => {
        if (!receivedEvent) update(null, true);
      },
    );
    return () => {
      mounted = false;
      window.clearTimeout(timeout);
      sub.subscription.unsubscribe();
    };
  }, []);

  return { session, user: session?.user, loading, error };
}
