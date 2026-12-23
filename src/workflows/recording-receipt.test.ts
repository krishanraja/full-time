import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmRecordingStep, producePunditStep } from "./daily-pundit.steps";

const record = vi.hoisted(() => vi.fn());
const reserve = vi.hoisted(() => vi.fn());
vi.mock("@/lib/pundit/editorial-step.server", () => ({ startEditorialStep: reserve }));
const owner = { runId: "run", claimToken: "owner-only", mode: "publication" as const };
vi.mock("@/lib/pundit/variant-rehydrate.server", () => ({ readProductionRecord: record }));

const input = {
  dropId: "drop",
  coverageDate: "2026-12-20",
  revision: "rev",
  variantId: "variant",
  punditId: "zen" as const,
  publicationRequested: true,
};
const parent = {
  status: "narration_review",
  coverage_date: input.coverageDate,
  editorial_revision: input.revision,
  publication_requested: true,
};
const stored = {
  status: "approved",
  id: input.variantId,
  drop_id: input.dropId,
  pundit_id: input.punditId,
  editorial_revision: input.revision,
  production_token: "owned",
  audio_url: "audio",
  share_image_url: "cover",
  audio_quality: { revision: input.revision, passed: true },
  script_identity_verified: true,
};

beforeEach(() => {
  vi.resetAllMocks();
  record.mockResolvedValue({ parent, stored, editorialPassed: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("reads only the exact recording and reports a negative decision accurately", async () => {
  const blocked = vi.fn(() => {
    throw Error("No HTTP production request expected.");
  });
  vi.stubGlobal("fetch", blocked);
  await expect(confirmRecordingStep(input)).resolves.toEqual({ punditId: "zen", passed: true });
  record.mockResolvedValueOnce({
    parent,
    editorialPassed: true,
    stored: { ...stored, status: "quarantined", audio_quality: { passed: false } },
  });
  await expect(confirmRecordingStep(input)).resolves.toMatchObject({
    punditId: "zen",
    passed: false,
  });
  expect(record).toHaveBeenCalledWith(input.variantId);
  expect(blocked).not.toHaveBeenCalled();
});

it.each([
  { editorialPassed: false },
  ...[
    { status: "published" },
    { editorial_revision: "other" },
    { publication_requested: false },
    { coverage_date: "2026-12-19" },
  ].map((change) => ({ parent: { ...parent, ...change } })),
  ...[
    { status: "quarantined" },
    { id: "other" },
    { drop_id: "other" },
    { pundit_id: "gaffer" },
    { editorial_revision: "other" },
    { production_token: null },
    { audio_url: null },
    { share_image_url: null },
    { script_identity_verified: false },
    { audio_quality: null },
    { audio_quality: { revision: "other", passed: true } },
  ].map((change) => ({ stored: { ...stored, ...change } })),
])("leaves a missing or mismatched take on hold %#", async (change) => {
  record.mockResolvedValueOnce({ parent, stored, editorialPassed: true, ...change });
  await expect(confirmRecordingStep(input)).resolves.toBeNull();
});

it.each([
  [200, "invalid secret detail"],
  [200, JSON.stringify({ punditId: "gaffer", passed: true })],
  [200, JSON.stringify({ punditId: "zen", passed: "false" })],
  [200, JSON.stringify({ punditId: "zen", passed: true, detail: "x".repeat(65536) })],
  [502, "private gateway detail"],
] as const)("treats an ambiguous HTTP reply as unconfirmed %#", async (status, text) => {
  vi.stubEnv("APP_URL", "http://127.0.0.1");
  vi.stubEnv("CRON_SECRET", "test");
  const transport = vi.fn(async () => new Response(text, { status }));
  vi.stubGlobal("fetch", transport);
  await expect(
    producePunditStep({
      ...input,
      owner,
      entities: [],
      generated: { candidate: { punditId: input.punditId } } as Parameters<
        typeof producePunditStep
      >[0]["generated"],
    }),
  ).rejects.toThrow(/^Invalid production receipt\.$/);
  expect(transport).toHaveBeenCalledExactlyOnceWith(
    "http://127.0.0.1/api/internal/produce-variant",
    expect.objectContaining({ redirect: "error" }),
  );
  expect(reserve).toHaveBeenCalledWith(owner, input.coverageDate, "record:zen", input.revision);
  expect(JSON.stringify(transport.mock.calls)).not.toContain(owner.claimToken);
  expect(producePunditStep.maxRetries).toBe(0);
});
