export function hasClientSupabaseConfig(): boolean {
  // The generated client accesses localStorage as soon as auth is read.
  // Storage-restricted browsers can still use the public player.
  try {
    if (typeof window !== "undefined" && !window.localStorage) return false;
  } catch {
    return false;
  }
  return Boolean(
    import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
  );
}
