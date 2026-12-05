import { createFileRoute } from "@tanstack/react-router";
import { isCronAuthorized } from "@/lib/cron-auth";

// V15, "Call the Gaffer", text loop: 40 adversarial questions to the Gaffer
// about one stored drop's sealed pack, on the site's own model key, capped at
// $0.25 (Ruling, Krish, 2026-12-05). Returns counts and cost, never a reply's
// words, and writes nothing back. See src/lib/voice/gaffer-adversarial.server.ts.
async function handle({ request }: { request: Request }) {
  const { handleGafferAdversarial } = await import("@/lib/voice/gaffer-adversarial.server");
  return handleGafferAdversarial(request, (r) => isCronAuthorized(r));
}

export const Route = createFileRoute("/api/internal/gaffer-adversarial")({
  server: { handlers: { POST: handle } },
});
