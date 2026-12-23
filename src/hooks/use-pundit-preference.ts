import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import type { PersonalityId } from "@/components/PersonalitySelector";
import {
  devicePundit,
  loadPreference,
  persistChoice,
  preferenceKey,
  type PunditPreference,
} from "@/lib/pundit-preference";

// Reuse just the current account's choice across Today and Settings. A
// stalled optional preference or sign-in check must never block public audio.
export function usePunditPreference(
  {
    session,
    loading,
  }: {
    session: Session | null;
    loading: boolean;
  },
  openingDevice?: PersonalityId | null,
  enabled = true,
) {
  const account =
    session && !session.user.is_anonymous
      ? { id: session.user.id, token: session.access_token }
      : null;
  const cache = useQueryClient();
  const preference = useQuery<PunditPreference>({
    queryKey: preferenceKey(account),
    queryFn: () => loadPreference(account, openingDevice),
    // Today already has the checked device cookie, including a confirmed
    // absence. Hydrate the guest choice once, without waiting for another
    // browser turn. A signed-in account always has its own query key.
    initialData:
      enabled && !account && openingDevice !== undefined && typeof window !== "undefined"
        ? () => ({ pundit: devicePundit() ?? openingDevice ?? "zen" })
        : undefined,
    staleTime: 60_000,
    retry: false,
    enabled: enabled && !loading,
    networkMode: "always",
    refetchOnWindowFocus: false,
  });
  const [fallback, setFallback] = useState<PersonalityId>();
  const ready = !loading && !!preference.data;
  useEffect(() => {
    if (!enabled || ready) return;
    const timer = window.setTimeout(() => setFallback(devicePundit() ?? "zen"), 1_000);
    return () => window.clearTimeout(timer);
  }, [enabled, ready]);
  const choice = preference.data?.pundit ?? fallback ?? "zen";
  const warning = preference.data?.warning;
  return {
    choice,
    sync: ready && account ? preference.data?.sync : undefined,
    ready: ready || !!fallback,
    issue:
      warning === "device"
        ? "Saved on this device. Sync failed."
        : warning === "tab"
          ? "This tab only. Couldn’t save."
          : warning === "read"
            ? "Couldn’t check your saved pick."
            : null,
    choose: (pundit: PersonalityId) => void persistChoice(cache, account, pundit),
    retry: () => {
      if (warning === "read") void preference.refetch();
      else void persistChoice(cache, account, choice);
    },
  };
}
