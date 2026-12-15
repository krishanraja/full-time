// AI crawler visit counting: which answer engines read this site, counted by
// page, never by person. Pure functions only; src/lib/ai-crawler-report.ts
// sends the count and src/server.ts calls it after the response is built.
//
// This never changes what a visitor gets. The response is decided before the
// user agent is read, and the same bytes go to every visitor, human or bot.
//
// The table is the shared fleet contract: first match wins, matched as a
// case-insensitive substring of the user agent. Google-Extended is a robots.txt
// token only and never appears in a user agent, so it is not counted.

export type AiCrawlerSlug =
  | "oai-searchbot"
  | "chatgpt-user"
  | "gptbot"
  | "claude-searchbot"
  | "claude-user"
  | "claudebot"
  | "perplexity-user"
  | "perplexitybot"
  | "bytespider"
  | "applebot"
  | "meta-externalagent"
  | "ccbot"
  | "deepseekbot"
  | "xai"
  | "mistral"
  | "duckassist";

export const AI_CRAWLERS: ReadonlyArray<{ slug: AiCrawlerSlug; needles: readonly string[] }> = [
  { slug: "oai-searchbot", needles: ["OAI-SearchBot"] },
  { slug: "chatgpt-user", needles: ["ChatGPT-User"] },
  { slug: "gptbot", needles: ["GPTBot"] },
  { slug: "claude-searchbot", needles: ["Claude-SearchBot"] },
  { slug: "claude-user", needles: ["Claude-User"] },
  { slug: "claudebot", needles: ["ClaudeBot"] },
  { slug: "perplexity-user", needles: ["Perplexity-User"] },
  { slug: "perplexitybot", needles: ["PerplexityBot"] },
  { slug: "bytespider", needles: ["Bytespider"] },
  { slug: "applebot", needles: ["Applebot"] },
  { slug: "meta-externalagent", needles: ["meta-externalagent"] },
  { slug: "ccbot", needles: ["CCBot"] },
  { slug: "deepseekbot", needles: ["DeepSeek"] },
  { slug: "xai", needles: ["xAI", "Grok"] },
  { slug: "mistral", needles: ["MistralAI-User"] },
  { slug: "duckassist", needles: ["DuckAssistBot"] },
];

/** The crawler slug for a user agent, or null when it is not a known AI crawler. */
export function classifyAiCrawler(userAgent: string | null | undefined): AiCrawlerSlug | null {
  if (!userAgent) return null;
  const ua = userAgent.toLowerCase();
  for (const crawler of AI_CRAWLERS) {
    if (crawler.needles.some((needle) => ua.includes(needle.toLowerCase()))) return crawler.slug;
  }
  return null;
}

const SKIPPED_PREFIXES = ["/api/", "/assets/", "/_build/", "/_serverFn/", "/_server/", "/@"];
const COUNTED_EXTENSIONS = new Set(["md", "txt"]);

/** Only page paths and their .md/.txt copies count; never assets, images, scripts or the API. */
export function isCountedPath(pathname: string): boolean {
  if (!pathname.startsWith("/")) return false;
  if (pathname === "/api" || SKIPPED_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return false;
  }
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  const dot = last.lastIndexOf(".");
  if (dot === -1) return true;
  return COUNTED_EXTENSIONS.has(last.slice(dot + 1).toLowerCase());
}

export type CrawlerVisit = { host: string; path: string; bot: AiCrawlerSlug };

/**
 * The count to send for one request, or null when there is nothing to count.
 * Carries the host (lowercase, no port), the pathname (no query, at most 300
 * characters) and the bot slug. Never an IP, the full user agent, the query
 * string or a cookie.
 */
export function crawlerVisitFor(request: Request): CrawlerVisit | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const bot = classifyAiCrawler(request.headers.get("user-agent"));
  if (!bot) return null;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (!isCountedPath(url.pathname)) return null;
  return { host: url.hostname.toLowerCase(), path: url.pathname.slice(0, 300), bot };
}
