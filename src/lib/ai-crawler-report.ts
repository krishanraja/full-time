// Sends one AI crawler visit count to Control Center's ingest, fire-and-forget.
// Off unless the ingest token is set. Never awaited by the response, never
// throws, and never alters, delays or blocks what the visitor receives.
// Contract: POST {host, path, bot} with a bearer token; 204 on success.

import { crawlerVisitFor } from "./ai-crawlers";

export const DEFAULT_CRAWLER_INGEST_URL =
  "https://controlcenter.krishraja.com/api/growth/crawler-visits";

export type CrawlerReportDeps = {
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** Keeps the function alive until the send settles (Vercel's waitUntil). */
  waitUntil: (promise: Promise<unknown>) => void;
};

/** Returns true when a send was scheduled. Swallows every error. */
export function reportAiCrawlerVisit(request: Request, deps: CrawlerReportDeps): boolean {
  try {
    const token = deps.env.AEO_CRAWLER_TOKEN;
    if (!token) return false;
    const visit = crawlerVisitFor(request);
    if (!visit) return false;
    const url = deps.env.AEO_CRAWLER_URL || DEFAULT_CRAWLER_INGEST_URL;
    const send = Promise.resolve()
      .then(() =>
        deps.fetch(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify(visit),
          signal: AbortSignal.timeout(3000),
        }),
      )
      .then(
        () => undefined,
        () => undefined,
      );
    deps.waitUntil(send);
    return true;
  } catch {
    return false;
  }
}
