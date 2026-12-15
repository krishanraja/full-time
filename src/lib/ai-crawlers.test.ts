import { describe, expect, it } from "vitest";
import { AI_CRAWLERS, classifyAiCrawler, crawlerVisitFor, isCountedPath } from "./ai-crawlers";
import { reportAiCrawlerVisit } from "./ai-crawler-report";

describe("classifyAiCrawler", () => {
  it.each([
    [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0",
      "oai-searchbot",
    ],
    [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0",
      "chatgpt-user",
    ],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2", "gptbot"],
    ["Mozilla/5.0 (compatible; Claude-SearchBot/1.0)", "claude-searchbot"],
    ["Mozilla/5.0 (compatible; Claude-User/1.0)", "claude-user"],
    ["Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0)", "claudebot"],
    ["Mozilla/5.0 (compatible; Perplexity-User/1.0)", "perplexity-user"],
    ["Mozilla/5.0 (compatible; PerplexityBot/1.0)", "perplexitybot"],
    ["Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (compatible; Bytespider)", "bytespider"],
    ["Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (compatible; Applebot/0.1)", "applebot"],
    [
      "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
      "meta-externalagent",
    ],
    ["CCBot/2.0 (https://commoncrawl.org/faq/)", "ccbot"],
    ["Mozilla/5.0 (compatible; DeepSeekBot/1.0)", "deepseekbot"],
    ["Mozilla/5.0 (compatible; xAI-Bot/1.0)", "xai"],
    ["Mozilla/5.0 (compatible; GrokBot/1.0)", "xai"],
    ["Mozilla/5.0 (compatible; MistralAI-User/1.0)", "mistral"],
    ["Mozilla/5.0 (compatible; DuckAssistBot/1.0)", "duckassist"],
  ])("%s -> %s", (ua, slug) => {
    expect(classifyAiCrawler(ua)).toBe(slug);
  });

  it("matches case-insensitively", () => {
    expect(classifyAiCrawler("gptbot")).toBe("gptbot");
    expect(classifyAiCrawler("CLAUDEBOT")).toBe("claudebot");
  });

  it("takes the first match in table order", () => {
    // OAI-SearchBot comes before GPTBot, Claude-User before ClaudeBot.
    expect(classifyAiCrawler("OAI-SearchBot GPTBot")).toBe("oai-searchbot");
    expect(classifyAiCrawler("Claude-User ClaudeBot")).toBe("claude-user");
    expect(classifyAiCrawler("Perplexity-User PerplexityBot")).toBe("perplexity-user");
  });

  it("ignores browsers, search engines and empty agents", () => {
    expect(
      classifyAiCrawler(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
      ),
    ).toBeNull();
    expect(classifyAiCrawler("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBeNull();
    expect(classifyAiCrawler("Google-Extended")).toBeNull();
    expect(classifyAiCrawler("")).toBeNull();
    expect(classifyAiCrawler(null)).toBeNull();
  });

  it("keeps the contract's sixteen slugs in order", () => {
    expect(AI_CRAWLERS.map((c) => c.slug)).toEqual([
      "oai-searchbot",
      "chatgpt-user",
      "gptbot",
      "claude-searchbot",
      "claude-user",
      "claudebot",
      "perplexity-user",
      "perplexitybot",
      "bytespider",
      "applebot",
      "meta-externalagent",
      "ccbot",
      "deepseekbot",
      "xai",
      "mistral",
      "duckassist",
    ]);
  });
});

describe("isCountedPath", () => {
  it.each([
    "/",
    "/answers",
    "/answers/what-is-full-time",
    "/answers.md",
    "/answers/x.md",
    "/llms.txt",
    "/llms-full.txt",
  ])("counts %s", (path) => expect(isCountedPath(path)).toBe(true));

  it.each([
    "/api/public/feed.rss",
    "/api",
    "/assets/index-abc.js",
    "/assets/app.css",
    "/favicon.svg",
    "/icon-512.png",
    "/fonts/x.woff2",
    "/sitemap.xml",
    "/answers/feed.xml",
    "/_serverFn/abc",
  ])("skips %s", (path) => expect(isCountedPath(path)).toBe(false));
});

describe("crawlerVisitFor", () => {
  const req = (url: string, ua: string, method = "GET") =>
    new Request(url, { method, headers: { "user-agent": ua, cookie: "sb=secret" } });

  it("sends only host, path and bot", () => {
    const visit = crawlerVisitFor(
      req("https://FullTime.FM:443/answers/what-is-full-time.md?utm=1#x", "GPTBot/1.2"),
    );
    expect(visit).toEqual({
      host: "fulltime.fm",
      path: "/answers/what-is-full-time.md",
      bot: "gptbot",
    });
    expect(Object.keys(visit ?? {}).sort()).toEqual(["bot", "host", "path"]);
  });

  it("drops the port and caps the path at 300 characters", () => {
    const visit = crawlerVisitFor(req(`http://localhost:3000/${"a".repeat(400)}`, "ClaudeBot"));
    expect(visit?.host).toBe("localhost");
    expect(visit?.path.length).toBe(300);
  });

  it("returns null for people, assets and non-GET methods", () => {
    expect(crawlerVisitFor(req("https://fulltime.fm/", "Mozilla/5.0 Chrome/131"))).toBeNull();
    expect(crawlerVisitFor(req("https://fulltime.fm/assets/a.js", "GPTBot"))).toBeNull();
    expect(crawlerVisitFor(req("https://fulltime.fm/", "GPTBot", "POST"))).toBeNull();
  });
});

describe("reportAiCrawlerVisit", () => {
  const botRequest = () =>
    new Request("https://fulltime.fm/answers?q=1", {
      headers: { "user-agent": "Mozilla/5.0 (compatible; PerplexityBot/1.0)", cookie: "c=1" },
    });

  function harness(env: Record<string, string | undefined>, fetchImpl?: typeof fetch) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const pending: Array<Promise<unknown>> = [];
    const deps = {
      env,
      fetch: (fetchImpl ??
        (async (url: string | URL | Request, init?: RequestInit) => {
          calls.push({ url: String(url), init: init ?? {} });
          return new Response(null, { status: 204 });
        })) as typeof fetch,
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    };
    return { calls, pending, deps };
  }

  it("does nothing without the token", async () => {
    const { calls, pending, deps } = harness({});
    expect(reportAiCrawlerVisit(botRequest(), deps)).toBe(false);
    await Promise.all(pending);
    expect(calls).toEqual([]);
  });

  it("posts the contract body with a bearer token, through waitUntil", async () => {
    const { calls, pending, deps } = harness({ AEO_CRAWLER_TOKEN: "test-token" });
    expect(reportAiCrawlerVisit(botRequest(), deps)).toBe(true);
    expect(pending.length).toBe(1);
    await Promise.all(pending);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("https://controlcenter.krishraja.com/api/growth/crawler-visits");
    expect(calls[0].init.method).toBe("POST");
    const headers = calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-token");
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      host: "fulltime.fm",
      path: "/answers",
      bot: "perplexitybot",
    });
  });

  it("honours the endpoint override", async () => {
    const { calls, pending, deps } = harness({
      AEO_CRAWLER_TOKEN: "t",
      AEO_CRAWLER_URL: "https://example.test/ingest",
    });
    reportAiCrawlerVisit(botRequest(), deps);
    await Promise.all(pending);
    expect(calls[0].url).toBe("https://example.test/ingest");
  });

  it("skips people", async () => {
    const { calls, pending, deps } = harness({ AEO_CRAWLER_TOKEN: "t" });
    const person = new Request("https://fulltime.fm/", {
      headers: { "user-agent": "Mozilla/5.0" },
    });
    expect(reportAiCrawlerVisit(person, deps)).toBe(false);
    await Promise.all(pending);
    expect(calls).toEqual([]);
  });

  it("swallows a failing ingest and a throwing fetch", async () => {
    const rejecting = harness({ AEO_CRAWLER_TOKEN: "t" }, (async () => {
      throw new Error("network down");
    }) as typeof fetch);
    expect(reportAiCrawlerVisit(botRequest(), rejecting.deps)).toBe(true);
    await expect(Promise.all(rejecting.pending)).resolves.toBeDefined();

    const throwing = harness({ AEO_CRAWLER_TOKEN: "t" }, (() => {
      throw new Error("sync throw");
    }) as unknown as typeof fetch);
    expect(reportAiCrawlerVisit(botRequest(), throwing.deps)).toBe(true);
    await expect(Promise.all(throwing.pending)).resolves.toBeDefined();
  });

  it("survives a waitUntil that throws", () => {
    const { deps } = harness({ AEO_CRAWLER_TOKEN: "t" });
    deps.waitUntil = () => {
      throw new Error("no context");
    };
    expect(() => reportAiCrawlerVisit(botRequest(), deps)).not.toThrow();
  });
});
