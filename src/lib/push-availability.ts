import { legacyGenerationEnabled } from "./entitlement";

// Only the legacy sender currently reads these subscriptions. A public
// key alone does not mean that the morning recap is running.
export function recapKey(env: Record<string, string | undefined>): string | null {
  if (
    !legacyGenerationEnabled(env) ||
    !env.VAPID_PUBLIC_KEY?.trim() ||
    !env.VAPID_PRIVATE_KEY?.trim()
  )
    return null;
  return env.VAPID_PUBLIC_KEY.trim();
}
