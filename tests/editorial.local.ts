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
  ).rejects.toThrow(/script/);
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
