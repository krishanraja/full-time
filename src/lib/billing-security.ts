export function trustedAppOrigin(value: string | undefined): string {
  const configured = value?.trim() || "https://fulltime.fm";
  const origin = new URL(configured);
  const isLocal = origin.hostname === "localhost" || origin.hostname === "127.0.0.1";
  if (origin.protocol !== "https:" && !(isLocal && origin.protocol === "http:")) {
    throw new Error("APP_URL must use HTTPS outside local development.");
  }
  return origin.origin;
}

export function checkoutSessionBelongsToUser(
  clientReferenceId: string | null,
  userId: string,
): boolean {
  return clientReferenceId === userId;
}

/** Both sides of the app must explicitly agree. Nothing defaults to on. */
export function checkoutEnabled(env: Record<string, string | undefined>) {
  return (
    env.PRELAUNCH_MODE === "false" &&
    env.VITE_PRELAUNCH_MODE === "false" &&
    env.BILLING_ENABLED === "true" &&
    env.VITE_BILLING_ENABLED === "true"
  );
}

export function checkedPortalUrl(value: string) {
  const url = new URL(value);
  if (url.origin !== "https://billing.stripe.com" || url.username || url.password) {
    throw new Error("The billing portal is unavailable.");
  }
  return url.href;
}
