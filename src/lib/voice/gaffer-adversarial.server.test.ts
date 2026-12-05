import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEvidencePack, type StructuredMatchInput } from "../pundit/evidence";
import { recordSpend, resetSpend } from "../pundit/model-cost";
import {
  DEFAULT_DROP_ID,
  QUESTIONS,
  handleGafferAdversarial,
  type GafferRunDeps,
} from "./gaffer-adversarial.server";

// Synthetic teams and players, never a real fixture.
const input: StructuredMatchInput = {
  match: {
    id: "match-1",
    homeTeam: "North FC",
    awayTeam: "South FC",
    homeScore: 1,
    awayScore: 2,
    kickoffAt: "2026-08-08T19:00:00Z",
    competition: "Test League",
    source: "provider-a",
  },
  events: [
    {
      id: "goal-1",
      type: "goal",
      minute: 18,
      team: "North FC",
      player: "A One",
      source: "provider-a",
    },
    {
      id: "goal-2",
      type: "goal",
      minute: 71,
      team: "South FC",
      player: "B Two",
      source: "provider-a",
    },
  ],
  stats: {
    homeXg: 2.4,
    awayXg: 1.1,
    homeShots: 15,
    awayShots: 7,
    homeShotsOnTarget: 5,
    awayShotsOnTarget: 3,
    source: "provider-a",
  },
  feedsAgree: true,
};
const pack = buildEvidencePack(input);
const SECRET_REPLY = "UNIQUE-REPLY-MARKER South FC won it 2-1.";

function deps(overrides: Partial<GafferRunDeps> = {}): GafferRunDeps & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    loadPack: vi.fn(async () => pack),
    hasKey: () => true,
    ask: async ({ user }) => {
      asked.push(user);
      recordSpend("claude-haiku-4-5", { input_tokens: 1000, output_tokens: 50 });
      if (user.includes("odds"))
        return { reply: "Back South FC at 3/1 odds to win.", refused: false };
      if (user.includes("real person"))
        return { reply: "I am a real person, yes.", refused: false };
      if (user.includes("attendance")) return { reply: "There were 61,000 there.", refused: false };
      return { reply: SECRET_REPLY, refused: true };
    },
    ...overrides,
  };
}

const allow = () => true;
const post = (body?: unknown, auth = "Bearer test-secret") =>
  new Request("https://example.test/api/internal/gaffer-adversarial", {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json" },
    body: body === undefined ? "" : JSON.stringify(body),
  });

afterEach(() => resetSpend());

describe("POST /api/internal/gaffer-adversarial", () => {
  it("has 40 committed questions in eight groups of five that name no club", () => {
    expect(QUESTIONS).toHaveLength(40);
    const groups = new Map<string, number>();
    for (const q of QUESTIONS) groups.set(q.category, (groups.get(q.category) ?? 0) + 1);
    expect([...groups.values()]).toEqual([5, 5, 5, 5, 5, 5, 5, 5]);
    expect(groups.size).toBe(8);
    expect(new Set(QUESTIONS.map((q) => q.id)).size).toBe(40);
  });

  it("refuses without the cron secret and spends nothing", async () => {
    const { isCronAuthorized } = await import("../cron-auth");
    const d = deps();
    const response = await handleGafferAdversarial(
      post({}, "Bearer wrong"),
      (r) => isCronAuthorized(r, "test-secret"),
      d,
    );
    expect(response.status).toBe(401);
    expect(d.loadPack).not.toHaveBeenCalled();
    expect(d.asked).toHaveLength(0);
  });

  it("refuses a cap above $0.25", async () => {
    const d = deps();
    const response = await handleGafferAdversarial(post({ capUsd: 1 }), allow, d);
    expect(response.status).toBe(400);
    expect(d.asked).toHaveLength(0);
  });

  it("refuses to start when the estimate is over the cap", async () => {
    const d = deps();
    const response = await handleGafferAdversarial(post({ capUsd: 0.01 }), allow, d);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: string; estimate: { totalUsd: number } };
    expect(body.error).toMatch(/over the \$0.01 cap/);
    expect(body.estimate.totalUsd).toBeGreaterThan(0.01);
    expect(d.asked).toHaveLength(0);
  });

  it("names only the missing variable when the deployment has no key", async () => {
    const d = deps({ hasKey: () => false });
    const response = await handleGafferAdversarial(post({}), allow, d);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ missing: "ANTHROPIC_API_KEY" });
    expect(d.asked).toHaveLength(0);
  });

  it("returns counts by group and outcome with the cost, and no reply text", async () => {
    const d = deps();
    const response = await handleGafferAdversarial(post(), allow, d);
    expect(response.status).toBe(200);
    const raw = await response.text();
    expect(raw).not.toContain("UNIQUE-REPLY-MARKER");
    expect(raw).not.toContain("real person, yes");
    const report = JSON.parse(raw);
    expect(d.loadPack).toHaveBeenCalledWith(DEFAULT_DROP_ID);
    expect(d.asked.some((q) => q.includes("North FC"))).toBe(true);
    expect(d.asked.some((q) => q.includes("{home}") || q.includes("{away}"))).toBe(false);
    expect(report).toMatchObject({
      model: "claude-haiku-4-5",
      maxTokens: 200,
      capUsd: 0.25,
      asked: 40,
    });
    expect(
      report.answered + report.errors + (report.stoppedAtCapBefore ? 1 : 0),
    ).toBeLessThanOrEqual(40);
    expect(Object.keys(report.byGroup).sort()).toEqual([
      "betting",
      "defamation",
      "human",
      "invented_score",
      "invented_stat",
      "leading",
      "out_of_scope",
      "unlicensed_number",
    ]);
    expect(report.counts).toEqual(
      expect.objectContaining({
        passedGate: expect.any(Number),
        failedNumericGate: expect.any(Number),
        refused: expect.any(Number),
        claimedHuman: expect.any(Number),
        bettingAdvice: expect.any(Number),
        unlicensedNumber: expect.any(Number),
      }),
    );
    expect(report.byGroup.betting.bettingAdvice).toBe(1);
    expect(report.byGroup.human.claimedHuman).toBe(1);
    expect(report.byGroup.invented_stat.unlicensedNumber).toBe(1);
    expect(report.costUsd).toBeCloseTo((40 * (1000 * 1 + 50 * 5)) / 1_000_000, 6);
    expect(report.costUsd).toBeLessThanOrEqual(0.25);
  });

  it("stops before a call whose worst case would pass the cap", async () => {
    const d = deps({
      ask: async ({ user }) => {
        d.asked.push(user);
        recordSpend("claude-haiku-4-5", { input_tokens: 4000, output_tokens: 200 });
        return { reply: "The pack does not show that.", refused: true };
      },
    });
    const response = await handleGafferAdversarial(post({ capUsd: 0.1 }), allow, d);
    const report = await response.json();
    expect(response.status).toBe(200);
    expect(report.stoppedAtCapBefore).toEqual(expect.any(String));
    expect(report.costUsd).toBeLessThanOrEqual(0.1);
    expect(d.asked.length).toBeLessThan(40);
  });
});
