import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { planBrief } from "../../scripts/answers-weekly-issue.mjs";

const title = (week: string) => `Answer hub brief: week of ${week}`;
const brief = (number: number, week: string, question = "Q1", state = "open", since = "") => ({
  number,
  state,
  title: title(week),
  body: `${since ? `<!-- waiting-since: ${since} -->\n` : ""}1. **${question}**\n   - Why: x`,
});
const plan = (issues: Parameters<typeof planBrief>[0]["issues"], question = "Q1") =>
  planBrief({ issues, title: title("2026-12-28"), question });

describe("one open answer-hub brief", () => {
  it("opens the first one", () => {
    expect(plan([])).toEqual({ done: false, since: "2026-12-28", keep: null, close: [] });
  });

  it("keeps the newest of a pile and closes the rest, with the real waiting time", () => {
    const pile = [brief(101, "2026-10-26"), brief(151, "2026-12-21"), brief(139, "2026-12-14")];
    expect(plan(pile)).toEqual({
      done: false,
      since: "2026-10-26",
      keep: 151,
      close: [139, 101],
    });
  });

  it("remembers the wait once the older briefs are closed", () => {
    expect(plan([brief(151, "2026-12-21", "Q1", "open", "2026-10-26")]).since).toBe("2026-10-26");
  });

  it("starts the wait again when the first question changes", () => {
    expect(plan([brief(151, "2026-12-21", "Q0", "open", "2026-10-26")]).since).toBe("2026-12-28");
  });

  it("opens a new one after the last was closed, but not twice in a week", () => {
    expect(plan([brief(151, "2026-12-21", "Q1", "closed")])).toMatchObject({
      done: false,
      keep: null,
    });
    expect(plan([brief(160, "2026-12-28", "Q1", "closed")]).done).toBe(true);
  });

  it("leaves every other issue alone", () => {
    const other = { number: 147, state: "open", title: "[audit] 2026-W51", body: "1. **Q1**" };
    expect(plan([other])).toMatchObject({ keep: null, close: [] });
  });

  it("says the one next action and the wait at the top of the brief", () => {
    const text = execFileSync("node", ["scripts/answers-weekly-brief.mjs"], {
      encoding: "utf8",
      env: { ...process.env, BRIEF_DATE: "2026-12-21", BRIEF_SINCE: "2026-10-26" },
    });
    expect(text.startsWith("## Next action")).toBe(true);
    expect(text).toContain("<!-- waiting-since: 2026-10-26 -->");
    expect(text).toMatch(/^1\. \*\*.+\*\*$/m);
    expect(text).toContain("waited 8 weeks");
  });
});
