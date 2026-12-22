// Keeps exactly one answer-hub brief open. Used by
// .github/workflows/answers-weekly.yml, after answers-weekly-brief.mjs has the
// words. It changes issues in this repository only: no model, no spend.
//
//   node scripts/answers-weekly-issue.mjs            # needs GH_TOKEN and GITHUB_REPOSITORY
//   node scripts/answers-weekly-issue.mjs --dry-run  # prints the plan only

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const TITLE = /^Answer hub brief: week of (\d{4}-\d{2}-\d{2})$/;
const firstQuestion = (body) => body?.match(/^1\. \*\*(.+)\*\*\s*$/m)?.[1] ?? null;
const waitingSince = (body) => body?.match(/<!-- waiting-since: (\d{4}-\d{2}-\d{2}) -->/)?.[1];

/** What to do with the briefs that exist. `issues` are GitHub issues, any
 *  state; `title` is this week's; `question` is this week's first candidate.
 *
 *  `keep` is the open brief to bring up to date (null opens a new one), `close`
 *  the older open ones it replaces, and `since` the week its first question was
 *  first asked. `done` means somebody already closed this week's brief. */
export function planBrief({ issues, title, question }) {
  const week = title.match(TITLE)?.[1];
  if (!week) throw new Error(`Not a brief title: ${title}`);
  const briefs = issues.filter((issue) => !issue.pull_request && TITLE.test(issue.title));
  const open = briefs.filter((issue) => issue.state === "open").sort((a, b) => b.number - a.number);
  const done = !open.length && briefs.some((issue) => issue.title === title);
  const since = open
    .filter((issue) => question && firstQuestion(issue.body) === question)
    .map((issue) => waitingSince(issue.body) ?? issue.title.match(TITLE)[1])
    .reduce((oldest, date) => (date < oldest ? date : oldest), week);
  return {
    done,
    since,
    keep: open[0]?.number ?? null,
    close: open.slice(1).map((issue) => issue.number),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) throw new Error("GITHUB_REPOSITORY is missing.");
  const brief = (args = [], since = "") =>
    execFileSync("node", ["scripts/answers-weekly-brief.mjs", ...args], {
      encoding: "utf8",
      env: { ...process.env, BRIEF_SINCE: since },
    }).trim();
  const api = (method, path, body) =>
    JSON.parse(
      execFileSync("gh", ["api", "-X", method, `repos/${repo}/${path}`, "--input", "-"], {
        encoding: "utf8",
        input: JSON.stringify(body),
      }),
    );
  // One page per line, so every page is its own JSON array.
  const issues = execFileSync(
    "gh",
    [
      "api",
      "--paginate",
      `repos/${repo}/issues?state=all&creator=${encodeURIComponent("github-actions[bot]")}&per_page=100`,
      "--jq",
      "map({number, title, state, body, pull_request})",
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\n")
    .filter(Boolean)
    .flatMap((page) => JSON.parse(page));

  const title = brief(["--title"]);
  const plan = planBrief({ issues, title, question: firstQuestion(brief()) });
  console.log(`${title}: ${JSON.stringify(plan)}`);
  if (!plan.done && !process.argv.includes("--dry-run")) {
    const body = brief([], plan.since);
    const kept = plan.keep
      ? api("PATCH", `issues/${plan.keep}`, { title, body })
      : api("POST", "issues", { title, body });
    console.log(`Open brief: #${kept.number}`);
    for (const number of plan.close) {
      api("POST", `issues/${number}/comments`, { body: `Replaced by #${kept.number}.` });
      api("PATCH", `issues/${number}`, { state: "closed", state_reason: "not_planned" });
      console.log(`Closed #${number}`);
    }
  }
}
