import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const root = process.cwd();
const read = (path) => readFileSync(resolve(root, path), "utf8");
const readTarget = (path) => {
  const absolute = resolve(root, path);
  if (!statSync(absolute).isDirectory()) return read(path);
  return readdirSync(absolute, { recursive: true, withFileTypes: true })
    .filter((item) => item.isFile())
    .filter((item) => /\.(?:ts|tsx|js|jsx|md|txt)$/.test(item.name))
    .map((item) => readFileSync(resolve(item.parentPath, item.name), "utf8"))
    .join("\n");
};
const failures = [];
const requireText = (path, pattern, note) => {
  const value = readTarget(path);
  if (!pattern.test(value)) failures.push(`${path}: ${note}`);
};
const forbidText = (path, pattern, note) => {
  const value = readTarget(path);
  if (pattern.test(value)) failures.push(`${path}: ${note}`);
};

const statePath = "docs/product-state.json";
let state;
try {
  state = JSON.parse(read(statePath));
} catch (error) {
  failures.push(`${statePath}: invalid JSON (${error instanceof Error ? error.message : error})`);
}

if (state) {
  if (state.schemaVersion !== 1) failures.push(`${statePath}: unsupported schemaVersion`);
  // 2026-09-21 is the league-table evidence tier, the provider drift ledger and
  // the second expected-goals model. The date is pinned rather than free so that
  // a stale product-state cannot pass by accident; it moves when the state is
  // genuinely reconciled, in the same commit.
  // 2026-09-27 is Premier League only, one match on Today, and the no-scroll frame.
  // 2026-12-28 is You're on, the fourth tab. 2026-12-30 moves the work of
  // 22 December from a local branch to live, and match data to restored.
  if (state.asOf !== "2026-12-30")
    failures.push(`${statePath}: asOf must match this reconciliation`);
  if (state.product?.lifecycle !== "live-beta") failures.push(`${statePath}: lifecycle drifted`);
  if (
    state.product?.publicNavigation?.map((item) => item.label).join(",") !==
    "Today,You’re on,Teams,Settings"
  ) {
    failures.push(`${statePath}: public navigation must be Today, You’re on, Teams, Settings`);
  }
  if (state.aiPundits?.length !== 6) failures.push(`${statePath}: exactly six AI Pundits required`);
}

const currentDocs = [
  "docs/00-product.md",
  "docs/01-brand.md",
  "docs/02-developer.md",
  "docs/03-architecture.md",
  "docs/04-data-model.md",
  "docs/05-content-safety.md",
  "docs/06-ops.md",
  "docs/07-marketing.md",
  "docs/08-sales.md",
  "docs/09-growth.md",
  "docs/10-support.md",
  "docs/11-legal.md",
  "docs/12-roadmap.md",
  "docs/13-agent-handoff.md",
  "docs/18-world-class-pundit-system.md",
  "docs/19-release-state.md",
  "docs/20-research-intake.md",
  "docs/21-go-to-market-agent.md",
  "docs/22-vision-and-beta.md",
  "docs/23-answer-hub.md",
];

for (const path of currentDocs) {
  if (!existsSync(resolve(root, path))) {
    failures.push(`${path}: missing current document`);
    continue;
  }
  requireText(path, /\*\*Status:\*\*/, "missing Status field");
  requireText(path, /\*\*Owner:\*\*/, "missing Owner field");
  requireText(path, /\*\*Purpose:\*\*/, "missing Purpose field");
  // The handbook was first reconciled on 2026-08-11, so nothing current is
  // older. Until 2026-12-24 this was a list of allowed days, and a guide
  // reviewed on any other day failed. One day of slack covers a reviewer ahead
  // of the runner's clock.
  const reviewed = read(path).match(
    /\*\*Last (?:reviewed|verified):\*\* (\d{4}-\d{2}-\d{2})\b/,
  )?.[1];
  const time = Date.parse(`${reviewed}T00:00:00Z`);
  const realDay = Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === reviewed;
  if (!realDay || reviewed < "2026-08-11" || time > Date.now() + 86_400_000) {
    failures.push(`${path}: review date must be a real day from 2026-08-11 to today`);
  }
}

for (const path of [
  "README.md",
  "docs/00-product.md",
  "docs/01-brand.md",
  "docs/07-marketing.md",
  "docs/08-sales.md",
  "docs/10-support.md",
  "docs/13-agent-handoff.md",
  "docs/21-go-to-market-agent.md",
]) {
  forbidText(path, /AI[- ]character/gi, "public terminology must use AI Pundit");
  forbidText(path, /Big Five leagues, about 60 seconds/gi, "legacy product claim remains");
}

requireText(
  "src/components/BottomNav.tsx",
  /label: "Today"[\s\S]*label: "You’re on"[\s\S]*label: "Teams"[\s\S]*label: "Settings"/,
  "four-tab navigation drifted",
);
requireText(
  "src/routes/feed.tsx",
  /redirect\(\{ to: "\/", replace: true \}\)/,
  "/feed must redirect to Today",
);
requireText(
  "src/components/TodayShowPlayer.tsx",
  /AI Pundit/,
  "Today must use AI Pundit terminology",
);
forbidText("src", /AI Character/gi, "AI Character remains in public source");

const docsIndex = read("docs/README.md");
for (const path of [...currentDocs, "docs/product-state.json"]) {
  const name = path.replace("docs/", "");
  if (!docsIndex.includes(name)) failures.push(`docs/README.md: missing ${name}`);
}

// A guide that the index never names is one a newcomer cannot find.
for (const name of readdirSync(resolve(root, "docs"))) {
  if (name.endsWith(".md") && name !== "README.md" && !docsIndex.includes(name)) {
    failures.push(`docs/README.md: missing ${name}`);
  }
}

const markdownFiles = [
  "README.md",
  "src/routes/README.md",
  ...readdirSync(resolve(root, "docs"), { recursive: true })
    .map(String)
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path.replaceAll("\\", "/")}`),
];

for (const path of markdownFiles) {
  const absolute = resolve(root, path);
  const content = readFileSync(absolute, "utf8");
  for (const match of content.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    let target = match[1].trim();
    if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
    if (/^(?:https?:|mailto:|#)/.test(target)) continue;
    target = target.split("#", 1)[0].split("?", 1)[0];
    if (!target) continue;
    const resolved = resolve(dirname(absolute), decodeURIComponent(target));
    if (!existsSync(resolved)) {
      failures.push(`${path}: broken relative link ${match[1]}`);
    }
  }
}

const routeMap = read("src/routes/README.md");
const routeFiles = readdirSync(resolve(root, "src/routes"), { recursive: true })
  .map(String)
  .filter((path) => /\.(?:ts|tsx)$/.test(path))
  .filter((path) => !path.endsWith("routeTree.gen.ts"));

for (const file of routeFiles) {
  const absolute = resolve(root, "src/routes", file);
  const content = readFileSync(absolute, "utf8");
  const match = content.match(/createFileRoute\("([^"]+)"\)/);
  if (!match) continue;
  const documentedPath = match[1].replace(/\/\$([^/]+)/g, "/:$1");
  if (!routeMap.includes(documentedPath)) {
    failures.push(
      `src/routes/README.md: missing route ${documentedPath} from ${relative(root, absolute)}`,
    );
  }
}

if (failures.length) {
  console.error("Documentation reconciliation failed:");
  failures.forEach((failure) => console.error(`- ${failure}`));
  process.exit(1);
}

console.log("Documentation matches the AI-native product contract.");
