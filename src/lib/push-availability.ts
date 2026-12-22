// Only the legacy sender currently reads these subscriptions. A public
// key alone does not mean that the morning recap is running.
export function recapKey(env: Record<string, string | undefined>): string | null {
  if (
    env.ENABLE_LEGACY_DAILY_DROP !== "true" ||
    env.PRELAUNCH_MODE !== "false" ||
    env.VITE_PRELAUNCH_MODE !== "false" ||
    !env.VAPID_PUBLIC_KEY?.trim() ||
    !env.VAPID_PRIVATE_KEY?.trim()
  )
    return null;
  return env.VAPID_PUBLIC_KEY.trim();
}
