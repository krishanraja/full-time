import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { persistEditorialRehearsal } from "@/lib/pundit/editorial-repository.server";
import { syntheticDraft, useLocalDatabase } from "./editorial-fixture";

beforeEach(useLocalDatabase);
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("keeps script, attempt history, evidence and audio on one revision", async () => {
  const { base, variant } = await syntheticDraft("2026-12-02");
  const A = await variant("Test A");
  const save = (draft: typeof A) => persistEditorialRehearsal({ ...base, variants: [draft] });
  const first = await save(A);
  const { variantId } = first.variantIds[0];
  const path = "pundit_variants?id=eq." + variantId;
  const read = () =>
    serviceRest<Record<string, unknown>[]>(
      path +
        "&select=*,harness_runs(harness_name,attempt,passed),daily_drops(editorial_revision,review_pack_id,publication_requested)",
    );
  const update = { method: "PATCH", prefer: "return=representation" } as const;
  const take = {
    production_token: randomUUID(),
    audio_url: "https://example.invalid/take-A",
    audio_storage_path: "take-A",
    audio_bytes: 1000,
    audio_duration_sec: 150,
    transcript: "take-A",
    tts_model: "local",
    tts_voice_id: "fixture",
    tts_seed: 12,
    script_identity_verified: true,
    audio_quality: { passed: true, revision: first.revision },
    audio_quality_verified_at: new Date().toISOString(),
    pronunciation_rate: 1,
    share_image_url: "https://example.invalid/a.png",
    share_storage_path: "a.png",
  };
  await serviceRest(path, { ...update, body: take });
  const [old] = await read();
  expect(old).toMatchObject({
    ...take,
    audio_quality_verified_at: expect.any(String),
    daily_drops: {
      editorial_revision: first.revision,
      review_pack_id: first.evidencePackId,
      publication_requested: false,
    },
  });
  await expect(
    serviceRest(path, { ...update, body: { display_script: "Obsolete writer" } }),
  ).rejects.toThrow(/revision/);
  const B = await variant("Test B");
  await expect(
    save({ ...B, attemptResults: [{ attempt: 11, results: B.results }] }),
  ).rejects.toThrow(/23514/);
  expect((await read())[0]).toEqual(old);
  const unrelated = await variant("Other pack");
  unrelated.candidate.thesis.selectedClaimIds = [randomUUID()];
  await expect(save(unrelated)).rejects.toThrow(/licensed/);
  await expect(
    persistEditorialRehearsal({ ...base, variants: [B], publicationRequested: true }),
  ).rejects.toThrow(/claim/);
  expect((await read())[0]).toEqual(old);
  const next = await save(B);
  expect(next.revision).not.toBe(first.revision);
  expect(next.variantIds).toEqual(first.variantIds);
  expect(
    await serviceRest(path + "&editorial_revision=eq." + first.revision, { ...update, body: take }),
  ).toEqual([]);
  await expect(serviceRest(path, { ...update, body: take })).rejects.toThrow(/23514/);
  const [fresh] = await read();
  expect(fresh).toMatchObject({
    display_script: "Test B",
    editorial_revision: next.revision,
    status: "approved",
    script_identity_verified: false,
    production_token: null,
    audio_url: null,
    audio_storage_path: null,
    audio_bytes: null,
    audio_duration_sec: null,
    audio_quality: null,
    audio_quality_verified_at: null,
    pronunciation_rate: null,
    transcript: null,
    share_image_url: null,
    share_storage_path: null,
    tts_model: null,
    tts_voice_id: null,
    tts_seed: null,
    voice_candidate_id: null,
  });
  expect(fresh.harness_runs).toHaveLength(26);
});

it("elects one writer and refuses stale script, receipt and completion writes", async () => {
  const { claimRun, finishRun } = await import("@/lib/pundit/daily-orchestrator.server");
  const { base, variant } = await syntheticDraft("2026-12-05");
  const batch = randomUUID();
  const candidates = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      claimRun({
        coverageDate: base.coverageDate,
        mode: "full_rehearsal",
        requestId: batch + "-" + i,
      }),
    ),
  );
  const owners = candidates.filter((item) => item !== null);
  expect(owners).toHaveLength(1);
  const first = owners[0];
  expect(first.claim_token).toBeTruthy();
  expect(first).not.toHaveProperty("previous_attempts");
  await serviceRest("editorial_runs?id=eq." + first.id, {
    method: "PATCH",
    body: { started_at: "2026-01-01T00:00:00Z" },
  });
  const current = await claimRun({
    coverageDate: base.coverageDate,
    mode: "full_rehearsal",
    requestId: batch + "-replacement",
  });
  expect(current?.id).toBe(first.id);
  expect(current?.claim_token).not.toBe(first.claim_token);
  const save = async (claimToken: string) =>
    persistEditorialRehearsal({
      ...base,
      variants: [await variant("Controlled replay.")],
      claimToken,
    });
  await expect(save(first.claim_token)).rejects.toThrow(/superseded/);
  expect((await save(current!.claim_token)).revision).toBeTruthy();
  const close = (claimToken: string) =>
    finishRun({ runId: first.id, claimToken, status: "failed" });
  await expect(close(first.claim_token)).rejects.toThrow(/changed/);
  await close(current!.claim_token);
  await close(current!.claim_token);
  await expect(
    finishRun({
      runId: current!.id,
      claimToken: current!.claim_token,
      status: "failed",
      failure: "changed",
    }),
  ).rejects.toThrow(/changed/);
  const replay = await claimRun({
    coverageDate: base.coverageDate,
    mode: "full_rehearsal",
    requestId: batch + "-replacement",
  });
  expect(replay).toBeNull();
  const [stored] = await serviceRest<{ previous_attempts: { status: string }[]; status: string }[]>(
    "editorial_runs?id=eq." + first.id + "&select=previous_attempts,status",
  );
  expect(stored.status).toBe("failed");
  expect(stored.previous_attempts.at(-1)).toMatchObject({ status: "interrupted", spend: null });
});
