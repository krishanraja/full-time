import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { watchSession } from "@/lib/watch-session";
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

    const stop = watchSession(
      (_event, next) => update(next),
      () => update(null, true),
    );
    return () => {
      mounted = false;
      window.clearTimeout(timeout);
      stop();
    };
  }, []);

  return { session, user: session?.user, loading, error };
}
