// Disposable DB only. The optional actor is a synthetic auth.users row.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { claimRun, queueListeningReview } from "@/lib/pundit/daily-orchestrator.server";
import { serviceRest, serviceRpc } from "@/lib/pundit/service-rest.server";
import { persistEditorialRehearsal } from "@/lib/pundit/editorial-repository.server";
import {
  draftForMatch,
  comparisonFixture,
  syntheticDraft,
  useLocalDatabase,
} from "./editorial-fixture";
import { PUNDIT_IDS, type PunditId } from "@/lib/pundit/types";
import { evaluatePreflight, requireWritingSlot } from "@/lib/pundit/preflight.server";
import { runScriptRehearsal } from "@/lib/pundit/pundit-rehearsal.server";
import { buildEvidencePack, evidenceHash } from "@/lib/pundit/evidence";
import { loadStructuredMatch } from "@/lib/pundit/structured-match.server";
import * as model from "@/lib/pundit/model-stub.server";
import { mediaAddress } from "@/lib/pundit/asset-storage.server";
import { publishReviewedDrop } from "@/lib/pundit/reviewed-publication.server";
import { listeningInbox, resolveRecordingHold } from "@/lib/pundit/listening-inbox.server";
import { sha256Hex } from "@/lib/pundit/hash";
import {
  getPublicToday,
  getPublicVariant,
  getReporterFeed,
} from "@/lib/api/editorial-public.server";
import { evaluateReleaseReadiness } from "@/lib/pundit/release-readiness.server";
import { releasedMedia } from "@/lib/api/released-media.server";

beforeEach(useLocalDatabase);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const reviewer = process.env.FT_TEST_REVIEWER;

function readAsListener(resource: string, key: string) {
  return fetch(process.env.FT_TEST_URL + "/rest/v1/" + resource, {
    headers: { apikey: key, Authorization: "Bearer " + key },
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });
}

async function expectPrivate(resource: string, key: string) {
  const control = await readAsListener("pundit_specs?select=pundit_id&limit=1", key);
  expect(control.status).toBe(200);
  expect(await control.json()).toHaveLength(1);
  const response = await readAsListener(resource, key);
  expect([401, 403, 404]).toContain(response.status);
  // Permission denial or a relation hidden by the role's schema cache.
  // A local gateway rejection must never satisfy a database assertion.
  expect(["42501", "PGRST205"]).toContain((await response.json()).code);
}

const approvedScript = "North Town scored the only goal.";

async function prepareListeningReview(
  withSubstitution = false,
  shows: readonly PunditId[] = PUNDIT_IDS,
) {
  const used = new Set(
    (await serviceRest<{ coverage_date: string }[]>("daily_drops?select=coverage_date")).map(
      (row) => row.coverage_date,
    ),
  );
  for (const run of await serviceRest<{ coverage_date: string }[]>(
    "editorial_runs?select=coverage_date",
  ))
    used.add(run.coverage_date);
  const date = Array.from({ length: 45 }, (_, i) =>
    new Date(Date.UTC(2026, 7, 15 + i)).toISOString().slice(0, 10),
  ).find((day) => !used.has(day))!;
  const { base, variant } = await syntheticDraft(date, withSubstitution, true);
  expect(base.pack.derivations.find((x) => x.id === "estimate.localmodel_home_xg")).toMatchObject({
    kind: "estimate",
    value: 1.55,
    estimateSource: { id: "localmodel", basis: "unlicensed" },
  });
  const run = await claimRun({
    coverageDate: date,
    mode: "publication",
    requestId: randomUUID(),
  });
  const scripts = await Promise.all(shows.map((p) => variant(approvedScript, p)));
  const { dropId, revision, variantIds } = await persistEditorialRehearsal({
    ...base,
    variants: scripts,
    publicationRequested: true,
    claimToken: run!.claim_token,
  });
  const find = (name: string) => variantIds.find((item) => item.punditId === name)!.variantId;
  const variantId = find("zen");
  const now = new Date().toISOString();
  const then = "2026-01-10T00:00:00Z";
  const audioBytes = new Uint8Array([73, 68, 51, 12, 44]);
  const artBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 98]);
  const audio = mediaAddress(dropId, "zen", (await sha256Hex(audioBytes)) + ".mp3");
  const art = mediaAddress(dropId, "zen", (await sha256Hex(artBytes)) + ".png");
  const [voice] = await serviceRest<{ id: string }[]>(
    "voice_candidates?on_conflict=pundit_id,candidate_label,provider",
    {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: {
        pundit_id: "zen",
        candidate_label: "selected",
        status: "selected",
        provider: "elevenlabs",
        provider_voice_ref: "local-reviewed-voice",
        rights_basis: "Simulated local record only",
        commercial_use_approved: true,
        rights_confirmed_at: then,
        founder_approved: true,
        approved_at: then,
        full_length_sample_url: "https://example.invalid/sample",
        blind_metrics: {
          performanceProfileVerified: true,
          clippingVerified: true,
          emphasisVerified: true,
          punchlineTimingVerified: true,
          synthesisArtifactsVerified: true,
        },
      },
    },
  );
  const column = (table: string, id: string) => table + "?id=eq." + id;
  const patch = (path: string, body: unknown) => serviceRest(path, { method: "PATCH", body });
  const child = column("pundit_variants", variantId);
  const parent = column("daily_drops", dropId);
  const metrics = {
    properNamesTotal: 1,
    properNamesVerified: 1,
    integratedLufs: -16,
    truePeakDb: -1.5,
    pauseVariationMs: 130,
    dynamicRangeDb: 4,
    speakingRateWpm: 190,
    durationSec: 125.17,
    transcriptVerified: true,
    numbersVerified: true,
    performanceProfileVerified: true,
    clippedWords: false,
    repeatedPhrases: false,
    misplacedEmphasis: false,
    monotone: false,
    overactedPunchlines: false,
    synthesisArtifacts: false,
  };
  await patch(child, {
    production_token: randomUUID(),
    audio_url: audio.url,
    audio_storage_path: audio.path,
    audio_bytes: audioBytes.length,
    audio_duration_sec: 125,
    transcript: scripts[0].candidate.displayScript,
    tts_model: "fixture",
    tts_voice_id: "local-reviewed-voice",
    voice_candidate_id: voice.id,
    script_identity_verified: true,
    pronunciation_rate: 1,
    audio_quality_verified_at: now,
    share_image_url: art.url,
    share_storage_path: art.path,
    audio_quality: { passed: true, revision, shareBytes: artBytes.length, metrics },
  });
  const promise = {
    passed: true,
    checks: [],
    publishing: ["zen"],
    revision,
    spend: { totalUsd: 0.32 },
  };
  const hold = {
    dropId,
    revision,
    runId: run!.id,
    claimToken: run!.claim_token,
    report: promise,
  };
  await expect(queueListeningReview({ ...hold, claimToken: randomUUID() })).rejects.toThrow();
  await expect(
    queueListeningReview({ ...hold, report: { ...promise, publishing: ["banter"] } }),
  ).rejects.toThrow();
  await Promise.all([queueListeningReview(hold), queueListeningReview(hold)]);
  const handoff = await listeningInbox(date);
  expect(handoff).toMatchObject({
    status: "awaiting_review",
    runId: run!.id,
    dropId,
    revision,
    editions: [{ pundit: "zen", variantId, seconds: 126, privateObject: audio.path }],
  });
  expect(JSON.stringify(handoff)).not.toContain(run!.claim_token);
  expect(handoff).toMatchObject({
    estimateSources: [{ id: "localmodel", model: "Local estimate", basis: "unlicensed" }],
  });
  await expect(resolveRecordingHold(["retire", date, run!.id, dropId, revision])).rejects.toThrow(
    /No interrupted recording/,
  );
  await expect(
    queueListeningReview({ ...hold, report: { ...promise, changed: true } }),
  ).rejects.toThrow();
  const digest = () =>
    serviceRpc<string>("edition_review_digest", { target_variant_id: variantId });
  const reviewed = await digest();
  expect(reviewed).toMatch(/^[a-f0-9]{64}$/);
  const reviewId = randomUUID();
  const review = column("audio_reviews", reviewId);
  const publish = (reviews = [reviewId], rev = revision) =>
    serviceRpc<{ variantIds: string[] }>("publish_reviewed_drop", {
      target_drop_id: dropId,
      target_revision: rev,
      target_review_ids: reviews,
    });
  await expect(publish()).rejects.toThrow();
  await serviceRest("audio_reviews", {
    method: "POST",
    body: {
      id: reviewId,
      variant_id: variantId,
      reviewer_id: reviewer,
      reviewer_panel: "founder",
      sample_seconds: handoff.editions[0].seconds,
      approved: true,
      reviewed_revision: revision,
      reviewed_edition_sha256: reviewed,
      publication_authorized_at: new Date().toISOString(),
      facts_confirmed: true,
      editorial_confirmed: true,
      rights_confirmed: true,
      notes: "Synthetic rollback and identity test. No real approval.",
    },
  });

  return {
    date,
    base,
    run,
    dropId,
    revision,
    variantId,
    audio,
    column,
    patch,
    child,
    reviewed,
    reviewId,
    review,
    publish,
    scripts,
    audioBytes,
    artBytes,
    art,
    voice,
    parent,
    digest,
    promise,
    hold,
  };
}

it.runIf(reviewer)(
  "retires a reviewed private take only for the inspected correction and preserves the original decisions",
  async () => {
    const {
      date,
      base,
      run,
      dropId,
      revision,
      variantId,
      audio,
      column,
      patch,
      child,
      reviewed,
      reviewId,
      review,
      publish,
      promise,
      hold,
    } = await prepareListeningReview();
    const script = "North Town scored the only goal.";
    const matchId = base.pack.matchId;
    const event = "match_events?match_id=eq." + matchId + "&type=eq.goal";
    const nextClaim = (requestId: string) =>
      claimRun({ coverageDate: date, mode: "publication", requestId });
    const command = ["supersede", date, run!.id, dropId, revision];
    const originalHash = await evidenceHash(base.pack);
    const hashed = async () => evidenceHash((await draftForMatch(date, matchId)).base.pack);
    const act = (hash: string) => resolveRecordingHold([...command, hash]);
    await expect(act(originalHash)).rejects.toThrow();
    await patch(event, { minute: 17 });
    const changed = await hashed();
    expect(changed).not.toBe(originalHash);
    const paused = await listeningInbox(date);
    expect
      .soft(paused)
      .toMatchObject({ status: "check_evidence", replacementHash: changed, editions: [] });
    expect(await nextClaim(randomUUID())).toBeNull();
    await expect(resolveRecordingHold(["retire", ...command.slice(1)])).rejects.toThrow();
    await expect(publish()).rejects.toThrow();
    await expect(act(originalHash)).rejects.toThrow();
    await patch(event, { minute: 19 });
    await expect(act(changed)).rejects.toThrow();
    const corrected = await hashed();
    const context = "match_context?match_id=eq." + matchId;
    await patch(context, { feeds_agree: false });
    expect((await listeningInbox(date)).editions).toEqual([]);
    await expect(act(corrected)).rejects.toThrow();
    await patch(context, { feeds_agree: true });
    // A failed auxiliary read can otherwise generate its own different
    // pack. Even after a real change it cannot authorize a supersession.
    const local = globalThis.fetch;
    const intercept = (suffix: string, run: () => Promise<Response | undefined>) => {
      vi.stubGlobal("fetch", async (request: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(request instanceof Request ? request.url : String(request));
        if (url.pathname.endsWith(suffix)) {
          const result = await run();
          if (result) return result;
        }
        return local(request, init);
      });
    };
    intercept("/source_match_estimates", async () => new Response(null, { status: 503 }));
    expect((await listeningInbox(date)).replacementHash).toBeUndefined();
    await expect(act(corrected)).rejects.toThrow();
    // Change the event between the operator's last successful comparison
    // and the retiring transaction. Only the database can catch this.
    intercept("/rpc/supersede_listening_review", async () => {
      await patch(event, { minute: 21 });
      return undefined;
    });
    await expect(act(corrected)).rejects.toThrow(/No confirmed change/);
    vi.stubGlobal("fetch", local);
    expect(await nextClaim(randomUUID())).toBeNull();
    await patch(event, { minute: 19 });
    const retired = await Promise.all([act(corrected), act(corrected)]);
    for (const receipt of retired)
      expect(receipt).toMatchObject({
        status: "quarantined",
        runId: run!.id,
        dropId,
        revision,
        editions: [],
      });
    expect(await act(corrected)).toEqual(retired[0]);
    await expect(act(changed)).rejects.toThrow();
    await expect(publish()).rejects.toThrow();
    await expect(queueListeningReview(hold)).rejects.toThrow();
    expect(await serviceRest(child + "&select=audio_url,status")).toEqual([
      { status: "quarantined", audio_url: audio.url },
    ]);
    await requireWritingSlot(date, matchId);
    const fresh = await nextClaim(randomUUID());
    expect(fresh?.claim_token).not.toBe(run!.claim_token);
    const refreshed = await draftForMatch(date, matchId);
    const replacement = await persistEditorialRehearsal({
      ...refreshed.base,
      variants: await Promise.all(PUNDIT_IDS.map((id) => refreshed.variant(script, id))),
      claimToken: fresh!.claim_token,
      publicationRequested: true,
    });
    expect(replacement.revision).not.toBe(revision);
    expect(replacement.dropId).toBe(dropId);
    expect(
      await serviceRest(child + "&select=audio_url,script_identity_verified,editorial_revision"),
    ).toEqual([
      {
        audio_url: null,
        script_identity_verified: false,
        editorial_revision: replacement.revision,
      },
    ]);
    expect(
      await serviceRest(review + "&select=reviewed_revision,reviewed_edition_sha256,approved"),
    ).toEqual([{ reviewed_revision: revision, reviewed_edition_sha256: reviewed, approved: true }]);
    expect(
      await serviceRest(column("editorial_runs", run!.id) + "&select=previous_attempts"),
    ).toMatchObject([{ previous_attempts: [{ status: "quarantined", spend: promise.spend }] }]);
    expect(await serviceRest("superseded_reviews?revision=eq." + revision)).toMatchObject([
      {
        previous_hash: originalHash,
        next_hash: corrected,
        drop_id: dropId,
        run_id: run!.id,
        report: promise,
        editions: expect.arrayContaining([
          expect.objectContaining({ id: variantId, audio_storage_path: audio.path }),
        ]),
        reviews: [expect.objectContaining({ id: reviewId, approved: true })],
      },
    ]);
    expect(JSON.stringify(retired)).not.toContain(reviewId);
    expect(JSON.stringify(retired)).not.toContain(audio.path);
    const history = await serviceRest("superseded_reviews?revision=eq." + revision);
    expect(JSON.stringify(history)).not.toContain("production_token");
    expect(JSON.stringify(history)).not.toContain(run!.claim_token);
    expect(JSON.stringify(history)).not.toContain(reviewer);
    if (process.env.FT_TEST_ANON_KEY) {
      await expectPrivate("superseded_reviews", process.env.FT_TEST_ANON_KEY);
    }
    await expect(act(corrected)).rejects.toThrow();
    await expect(publish([reviewId], replacement.revision)).rejects.toThrow();
  },
);

it
  .runIf(reviewer)
  .each(["score", "minute", "scorer", "partial", "basis", "model", "estimate", "removed"] as const)(
  "releases only the exact reviewed take and withdraws a corrected %s",
  async (change) => {
    const {
      date,
      base,
      run,
      dropId,
      revision,
      variantId,
      audio,
      column,
      patch,
      child,
      reviewed,
      reviewId,
      review,
      publish,
      scripts,
      audioBytes,
      artBytes,
      art,
      voice,
      parent,
      digest,
    } = await prepareListeningReview(change === "partial");
    const panel = () => serviceRest<unknown[]>(column("current_audio_reviews", reviewId));
    expect(await panel()).toMatchObject([
      { id: reviewId, pundit_id: "zen", sample_seconds: 126, metrics: { durationSec: 125.17 } },
    ]);
    if (change === "score") {
      const [row] = await panel();
      for (const field of ["notes", "reviewer_id", "reviewed_edition_sha256", "audio_url"]) {
        expect(row).not.toHaveProperty(field);
      }
      if (process.env.FT_TEST_ANON_KEY) {
        await expectPrivate("current_audio_reviews", process.env.FT_TEST_ANON_KEY);
      }
      // Even a freshly recalculated digest cannot turn a different voice
      // or a later permission into the one used to record this take.
      const selection = column("voice_candidates", voice.id);
      const later = new Date().toISOString();
      for (const [field, value, previous] of [
        ["provider_voice_ref", "other-test-voice", "local-reviewed-voice"],
        ["approved_at", later, "2026-01-10T00:00:00Z"],
        ["rights_confirmed_at", later, "2026-01-10T00:00:00Z"],
      ] as const) {
        await patch(selection, { [field]: value });
        await patch(review, { reviewed_edition_sha256: await digest() });
        expect.soft(await panel(), field).toEqual([]);
        await expect(publish()).rejects.toThrow(/voice/);
        await patch(selection, { [field]: previous });
        await patch(review, { reviewed_edition_sha256: reviewed });
        expect(await panel()).toHaveLength(1);
      }
    }
    const verdict =
      "harness_runs?variant_id=eq." + variantId + "&harness_name=eq.factual_entailment";
    await patch(verdict, { failure: "ADVISORY on this bench, not blocking: factual uncertainty" });
    await patch(review, { reviewed_edition_sha256: await digest() });
    await expect(publish()).rejects.toThrow(/Incomplete final editorial attempt/);
    await patch(verdict, { failure: null });
    await patch(review, { reviewed_edition_sha256: reviewed });
    expect(await digest()).toBe(reviewed);
    for (const [path, changed, restore] of [
      [parent, { status: "quarantined" }, { status: "approved" }],
      [parent, { publication_requested: false }, { publication_requested: true }],
      [review, { sample_seconds: 30 }, { sample_seconds: 126 }],
      // The player shows 2:05. A 125-second review still misses the final fraction.
      [review, { sample_seconds: 125 }, { sample_seconds: 126 }],
      [review, { approved: false }, { approved: true }],
      [
        review,
        { publication_authorized_at: null },
        { publication_authorized_at: new Date().toISOString() },
      ],
      [
        "source_match_estimates?match_id=eq." + base.pack.matchId,
        { rights_basis: "licensed" },
        { rights_basis: "unlicensed" },
      ],
      [
        "source_match_estimates?match_id=eq." + base.pack.matchId,
        { home_xg: 1.44 },
        { home_xg: 1.55 },
      ],
      [
        "source_match_estimates?match_id=eq." + base.pack.matchId,
        { model: "New estimate" },
        { model: "Local estimate" },
      ],
      [review, { rights_confirmed: false }, { rights_confirmed: true }],
      [review, { editorial_confirmed: false }, { editorial_confirmed: true }],
      [review, { facts_confirmed: false }, { facts_confirmed: true }],
      [review, { pronunciation_errors: ["Test"] }, { pronunciation_errors: [] }],
      [review, { reviewed_revision: randomUUID() }, { reviewed_revision: revision }],
      [child, { audio_duration_sec: 3 }, { audio_duration_sec: 125 }],
      [child, { transcript: "Other words" }, { transcript: scripts[0].candidate.displayScript }],
      [
        child,
        {
          audio_url: audio.url.replace(audio.digest, "c".repeat(64)),
          audio_storage_path: audio.path.replace(audio.digest, "c".repeat(64)),
        },
        { audio_url: audio.url, audio_storage_path: audio.path },
      ],
      [
        child,
        {
          share_image_url: art.url.replace(art.digest, "d".repeat(64)),
          share_storage_path: art.path.replace(art.digest, "d".repeat(64)),
        },
        { share_image_url: art.url, share_storage_path: art.path },
      ],
      [
        column("voice_candidates", voice.id),
        { rights_basis: "Changed licence" },
        { rights_basis: "Simulated local record only" },
      ],
      [
        "match_events?type=eq.goal&match_id=eq." + base.pack.matchId,
        { minute: 13 },
        { minute: 12 },
      ],
      [
        "match_context?match_id=eq." + base.pack.matchId,
        { feeds_agree: false },
        { feeds_agree: true },
      ],
      [
        "harness_runs?variant_id=eq." + variantId + "&harness_name=eq.clarity",
        { passed: false },
        { passed: true },
      ],
      [
        column("analysis_claims", base.claims[0].id),
        { thesis: "Changed claim" },
        { thesis: base.claims[0].thesis },
      ],
    ] as const) {
      await patch(path, changed);
      if (/^(source_match_estimates|match_context|match_events)\?/.test(path)) {
        const paused = await listeningInbox(date);
        expect
          .soft(paused)
          .toMatchObject({ status: "check_evidence", editions: [], dropId, revision });
        expect.soft(paused.next).not.toMatch(/listens in full/);
      }
      if (path.startsWith("source_match_estimates?")) {
        const altered = await digest();
        expect(altered).not.toBe(reviewed);
        await patch(review, { reviewed_edition_sha256: altered });
        await expect(publish()).rejects.toThrow(/sealed estimate/);
        await patch(review, { reviewed_edition_sha256: reviewed });
      }
      if ("approved" in changed) {
        expect(await panel()).toMatchObject([{ id: reviewId, approved: false }]);
      }
      if ("reviewed_revision" in changed || "transcript" in changed || "rights_basis" in changed) {
        expect(await panel()).toEqual([]);
      }
      if ("audio_duration_sec" in changed) {
        await expect(listeningInbox(date)).rejects.toThrow(/duration/);
      }
      await expect(publish(), JSON.stringify(changed)).rejects.toThrow();
      await patch(path, restore);
      expect(await digest()).toBe(reviewed);
    }
    await expect(publish([], revision)).rejects.toThrow();
    await expect(publish([reviewId, reviewId])).rejects.toThrow();
    await expect(publish([reviewId], randomUUID())).rejects.toThrow();
    const input = { dropId, revision, reviewIds: [reviewId] };
    const release = () => publishReviewedDrop(input);
    vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "false");
    await expect(release()).rejects.toThrow(/disabled/);
    vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "true");
    vi.stubEnv("PRELAUNCH_MODE", "false");
    vi.stubEnv("PUNDIT_MODEL_STUB", "false");
    vi.stubEnv("FT_REVIEW_BUCKET", "ft-review");
    const local = globalThis.fetch;
    let changedFile = true;
    let lostReadback = false;
    let calls = 0;
    vi.stubGlobal("fetch", async (request: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(request instanceof Request ? request.url : String(request));
      if (url.origin === process.env.FT_TEST_URL && url.pathname.startsWith("/storage/v1/")) {
        if (url.pathname === "/storage/v1/bucket/ft-review")
          return Response.json({ name: "ft-review", id: "ft-review", public: false });
        const file = url.pathname.replace("/storage/v1/object/ft-review/", "");
        if (file !== audio.path && file !== art.path) throw Error("Unexpected file request.");
        const bytes = file === audio.path ? audioBytes.slice() : artBytes.slice();
        if (changedFile && file === audio.path) bytes[4]++;
        return new Response(bytes, {
          headers: {
            "content-type": file === audio.path ? audio.type : art.type,
            "content-length": String(bytes.length),
          },
        });
      }
      if (url.pathname.endsWith("/rpc/publish_reviewed_drop")) calls++;
      if (lostReadback && url.searchParams.has("pundit_variants.status")) return Response.json([]);
      return local(request, init);
    });
    await expect(release()).rejects.toThrow(/Staged editions/);
    expect(calls).toBe(0);
    changedFile = false;
    // An earlier software verdict alone cannot vouch for extra spoken facts.
    await patch(child, { transcript: "North City beat South Town with the only goal." });
    await expect(release()).rejects.toThrow(/production requirements/);
    expect(calls).toBe(0);
    await patch(child, { transcript: scripts[0].candidate.displayScript + " Twenty shots." });
    await expect(release()).rejects.toThrow(/production requirements/);
    expect(calls).toBe(0);
    await patch(child, { transcript: scripts[0].candidate.displayScript });
    expect(await digest()).toBe(reviewed);
    lostReadback = true;
    await expect(release()).rejects.toThrow(/readback incomplete/);
    expect(calls).toBe(1);
    lostReadback = false;
    await expect(release()).resolves.toEqual({
      published: true,
      dropId,
      revision,
      variantCount: 1,
    });
    const [decision, replayed] = await Promise.all([publish(), publish()]);
    expect(decision).toEqual(replayed);
    expect(decision.variantIds).toEqual([variantId]);
    await expect(publish([randomUUID()])).rejects.toThrow();
    const rows = await serviceRest<{ id: string; status: string }[]>(
      `pundit_variants?drop_id=eq.${dropId}&select=status,id`,
    );
    expect(rows.filter((row) => row.status === "published")).toEqual([
      { id: variantId, status: "published" },
    ]);
    expect(rows.filter((row) => row.status === "quarantined")).toHaveLength(5);
    // The reservation protects a private worker. Its value must not follow
    // the recording into a readable row, including after a lost response.
    expect(await serviceRest(child + "&production_token=not.is.null&select=id")).toEqual([]);
    expect(await digest()).toBe(reviewed);
    if (process.env.FT_TEST_ANON_KEY) {
      const res = await readAsListener(
        child + "&production_token=not.is.null&select=id",
        process.env.FT_TEST_ANON_KEY,
      );
      // The column itself is private to a listener role.
      expect([401, 403]).toContain(res.status);
    }
    await expect(patch(child, { transcript: "Cannot replace" })).rejects.toThrow(/immutable/);
    const [completed] = await serviceRest<
      { status: string; promise_checks: { publication: unknown } }[]
    >(column("editorial_runs", run!.id) + "&select=status,promise_checks");
    expect(completed.status).toBe("passed");
    expect.soft(await listeningInbox(date)).toMatchObject({
      status: "published",
      runId: run!.id,
      dropId,
      revision,
      editions: [],
    });
    expect(completed.promise_checks.publication).toEqual(decision);
    expect(JSON.stringify(decision)).not.toContain(reviewId);
    // A changed final can follow a real release. Quarantine the parent
    // and legacy clip without rewriting a single approved child or asset.
    if (process.env.FT_TEST_ANON_KEY) {
      vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", process.env.FT_TEST_ANON_KEY);
      const media = (asset: typeof audio) =>
        releasedMedia(new Request(asset.url), {
          id: dropId,
          pundit: "zen",
          file: asset.path.split("/").at(-1)!,
        }).then((r) => r.status);
      const visibility = async () => {
        const [show, day, feed, sound, artwork] = await Promise.all([
          getPublicVariant(dropId, "zen"),
          getPublicToday("zen", dropId),
          getReporterFeed(),
          media(audio),
          media(art),
        ]);
        return [
          show?.variant?.id === variantId,
          day.matches.some((item) => item.dropId === dropId),
          feed.some((item) => item.drop_id === dropId),
          sound,
          artwork,
        ];
      };
      expect(await visibility()).toEqual([true, true, true, 200, 200]);
      for (const response of [
        await getPublicVariant(dropId, "zen"),
        await getPublicToday("zen", dropId),
      ]) {
        expect(JSON.stringify(response)).not.toMatch(
          /estimateSource|rights_basis|unlicensed|review_pack_id|proof_ids|rejectedClaimIds/,
        );
        const selected = response?.variant ?? response?.latest?.variant;
        expect(selected).toMatchObject({
          display_script: approvedScript,
          performance_plan: [],
          transcript: null,
        });
        expect(selected?.thesis).toEqual({});
        expect(response?.proofCards.map((card) => card.claim)).toEqual([base.claims[0].thesis]);
      }
      await expect(patch(parent, { review_pack_id: null })).rejects.toThrow(/released evidence/);
      const proof = async () =>
        (await getPublicVariant(dropId, "zen"))?.proofCards.map((item) => item.claim);
      expect(await proof()).toEqual([base.claims[0].thesis]);
      if (change === "score") {
        const selected = column("analysis_claims", base.claims[0].id);
        const edited = await patch(selected, { thesis: "South City won by seven goals." }).then(
          () => true,
          () => false,
        );
        expect.soft(edited).toBe(false);
        expect.soft(await proof()).toEqual([base.claims[0].thesis]);
        if (edited) await patch(selected, { thesis: base.claims[0].thesis });
        // A later repair can create another sealed version. A quarantined
        // claim must disappear without attaching the repair to the audio.
        await serviceRest("evidence_packs", {
          method: "POST",
          body: {
            drop_id: dropId,
            match_id: base.pack.matchId,
            version: 999,
            content_hash: await sha256Hex("Unpublished alternate " + dropId),
            facts: base.pack.facts.map((row) =>
              row.id === "match.home_score" ? { ...row, value: 7 } : row,
            ),
            provenance: [],
            sealed_at: new Date().toISOString(),
          },
        });
        expect.soft((await getPublicVariant(dropId, "zen"))?.fixture?.homeScore).toBe(1);
        await patch(selected, { status: "quarantined", rejection_reason: "Synthetic review hold" });
        expect.soft(await proof()).toEqual([]);
        expect.soft((await getPublicVariant(dropId, "zen"))?.fixture?.homeScore).toBe(1);
        expect.soft((await getPublicToday("zen", dropId)).fixture?.homeScore).toBe(1);
        await expect
          .soft(patch(selected, { status: "licensed" }))
          .rejects.toThrow(/released claim/);
        await expect
          .soft(serviceRest(selected, { method: "DELETE" }))
          .rejects.toThrow(/released claim/);
      }
      const [fixture] = await serviceRest<Record<string, unknown>[]>(
        "matches?id=eq." +
          base.pack.matchId +
          "&select=id,league_id,season,kickoff_at,home_team_id,away_team_id,home_score,away_score,importance_score",
      );
      const [clip] = await serviceRest<{ id: string }[]>("episodes", {
        method: "POST",
        prefer: "return=representation",
        body: {
          match_id: fixture.id,
          title: "Old score",
          hook: "Earlier result",
          script: "One nil.",
          status: "published",
        },
      });
      const sameScore = async (update: Record<string, unknown>, at: string) => {
        await serviceRpc("observe_finished_scores", { p_results: [fixture], p_started_at: at });
        return serviceRpc("store_finished_match", {
          p_match: fixture,
          p_players: [],
          p_stats: null,
          p_events: [
            {
              match_id: fixture.id,
              team_id: fixture.home_team_id,
              minute: 12,
              type: "goal",
              player_name: "Fixture Forward",
              assist_player_id: change === "partial" ? fixture.id + "_assist" : null,
              detail: "Normal Goal",
              source: "api-football",
              ...update,
            },
          ],
          p_context: {
            match_id: fixture.id,
            home_gk_subbed: false,
            away_gk_subbed: false,
            feeds_agree: true,
            crosscheck_src: "football-data.org",
            updated_at: at,
          },
        });
      };
      const estimateChanged = ["basis", "model", "estimate", "removed"].includes(change);
      if (estimateChanged) {
        const match = "source_match_estimates?match_id=eq." + fixture.id;
        const current = match + "&source_id=eq.localmodel";
        await serviceRest("source_match_estimates", {
          method: "POST",
          body: {
            match_id: fixture.id,
            source_id: "othermodel",
            model: "Other",
            rights_basis: "unlicensed",
            home_xg: 2,
          },
        });
        await patch(match + "&source_id=eq.othermodel", { rights_basis: "licensed" });
        await patch(current, { home_xg: 1.55, model: "Local estimate" });
        expect(await visibility()).toEqual([true, true, true, 200, 200]);
        if (change === "removed") await serviceRest(current, { method: "DELETE" });
        else if (change === "basis") await patch(current, { rights_basis: "licensed" });
        else if (change === "model") await patch(current, { model: "Replacement" });
        else {
          const first = new Date(Date.now() + 50).toISOString();
          const at = new Date(Date.now() + 100).toISOString();
          const store = (started: string, home: number) =>
            serviceRpc("store_match_estimate", {
              p_started_at: started,
              p_estimate: {
                match_id: fixture.id,
                source_id: "localmodel",
                model: "Local estimate",
                rights_basis: "unlicensed",
                home_xg: home,
                away_xg: null,
              },
            });
          await sameScore({}, first);
          // The second side was omitted on this otherwise identical reply.
          expect(await store(first, 1.55)).toMatchObject({ held: 0 });
          expect(await visibility()).toEqual([true, true, true, 200, 200]);
          await sameScore({}, at);
          await expect(store(first, 1.2)).rejects.toThrow(/current match receipt/);
          expect(await Promise.all([store(at, 1.61), store(at, 1.61)])).toEqual(
            Array(2).fill({ match: fixture.id, source: "localmodel", held: 2 }),
          );
          await expect(store(at, 1.7)).rejects.toThrow(/Conflicting estimate/);
          expect(await serviceRest(current + "&select=home_xg,away_xg")).toEqual([
            { home_xg: 1.61, away_xg: 0.1 },
          ]);
        }
      } else if (change === "score") {
        const correction = {
          p_results: [{ ...fixture, home_score: 2 }],
          p_started_at: new Date(Date.now() + 40).toISOString(),
        };
        const observe = () => serviceRpc("observe_finished_scores", correction);
        const receipt = { count: 1, alerts: [fixture.id], held: 2, superseded: [] };
        expect(await Promise.all([observe(), observe()])).toEqual([receipt, receipt]);
      } else {
        const events = () =>
          serviceRest<{ id: string; minute: number; player_name: string }[]>(
            "match_events?match_id=eq." +
              fixture.id +
              "&select=id,minute,player_name&order=minute.asc",
          );
        const initial = await events();
        // An optional null omitted from a faithful replay must not change
        // the event ID used by the sealed evidence or withdraw the edition.
        if (change === "partial")
          await expect(sameScore({}, new Date().toISOString())).rejects.toThrow(/shorten/);
        else await sameScore({}, new Date().toISOString());
        expect.soft(await events()).toEqual(initial);
        expect(await visibility()).toEqual([true, true, true, 200, 200]);
        const correction =
          change === "minute" ? { minute: 17 } : { player_name: "Corrected Forward" };
        const at = new Date(Date.now() + 20).toISOString();
        const replies = await Promise.all(
          [sameScore(correction, at), sameScore(correction, at)].map((pending) =>
            pending.catch((err) => String(err)),
          ),
        );
        if (change === "partial") {
          expect.soft(replies).toEqual(Array(2).fill({ rejected: "partial_events", held: 2 }));
          expect.soft(await events()).toEqual(initial);
          expect
            .soft(
              await serviceRest("match_context?match_id=eq." + fixture.id + "&select=feeds_agree"),
            )
            .toEqual([{ feeds_agree: false }]);
        } else {
          expect.soft(replies).toEqual(Array(2).fill({ events: 1, withheld: [], held: 2 }));
          expect.soft(await events()).toMatchObject([correction]);
        }
      }
      expect(await visibility()).toEqual([false, false, false, 404, 404]);
      expect(await panel()).toEqual([]);
      const incident = await listeningInbox(date);
      expect.soft(incident).toMatchObject({
        status: "content_hold",
        runId: run!.id,
        dropId,
        revision,
        editions: [],
      });
      expect.soft(incident.next).toMatch(/incident|withheld/i);
      expect.soft(JSON.stringify(incident)).not.toContain(audio.path);
      expect.soft(JSON.stringify(incident)).not.toContain(reviewId);
      await expect(publish()).rejects.toThrow();
      expect(await serviceRest(column("episodes", clip.id) + "&select=status")).toEqual([
        { status: "held" },
      ]);
      expect(await serviceRest(column("daily_drops", dropId) + "&select=status")).toEqual([
        { status: "quarantined" },
      ]);
      expect(await serviceRest(child + "&select=status,audio_url")).toEqual([
        { status: "published", audio_url: audio.url },
      ]);
      if (change === "minute") {
        // A withdrawn publication keeps its date even when a corrected
        // fixture is fully eligible for a new private rehearsal in isolation.
        vi.stubEnv("PUNDIT_MODEL_STUB", "true");
        vi.stubEnv("PRELAUNCH_MODE", "true");
        vi.stubEnv("PUNDIT_MAX_ATTEMPTS", "1");
        vi.stubEnv("PUNDIT_MAX_STEP_COST_USD", "1.5");
        const writes = vi.spyOn(model, "stubResponse");
        const packs = () => serviceRest("evidence_packs?drop_id=eq." + dropId + "&select=id");
        const before = await packs();
        const matchId = base.pack.matchId;
        const preflight = await evaluatePreflight(
          { coverageDate: date, matchId },
          "full_rehearsal",
        );
        expect.soft(preflight.blockers.join(" ")).toMatch(/already covers this date/);
        await expect.soft(requireWritingSlot(date, matchId)).rejects.toThrow(/already covers/);
        const attempt = await runScriptRehearsal(matchId, randomUUID()).catch(String);
        expect.soft(attempt).toBeNull();
        expect.soft(writes.mock.calls.length).toBe(0);
        const current = await loadStructuredMatch(matchId, { forShow: true });
        await expect
          .soft(
            persistEditorialRehearsal({
              ...base,
              pack: buildEvidencePack(current.input),
              variants: scripts,
              claims: [],
            }),
          )
          .rejects.toThrow(/immutable/);
        expect.soft(await packs()).toEqual(before);
        expect
          .soft(
            await claimRun({ coverageDate: date, mode: "full_rehearsal", requestId: randomUUID() }),
          )
          .toBeNull();
      }
      if (change === "score")
        expect(
          await serviceRest(
            "match_score_observations?match_id=eq." +
              fixture.id +
              "&conflict=eq.true&select=held_drops,held_episodes,previous_home,home_score",
          ),
        ).toEqual([
          { held_drops: [dropId], held_episodes: [clip.id], previous_home: 1, home_score: 2 },
        ]);
      else if (estimateChanged) {
        const records = await serviceRest("match_estimate_changes?match_id=eq." + fixture.id);
        expect(records).toMatchObject([
          {
            source_id: "localmodel",
            previous_values: { home_xg: 1.55, model: "Local estimate", rights_basis: "unlicensed" },
            incoming_values: change === "removed" ? null : expect.any(Object),
            held_drops: [dropId],
            held_episodes: [clip.id],
          },
        ]);
      } else if (change === "partial") {
        const conflicts = await serviceRest<
          Array<{
            previous_events: { type: string; player_name: string }[];
            incoming_events: { type: string; player_name: string }[];
            held_drops: string[];
            held_episodes: string[];
          }>
        >("match_timeline_conflicts?match_id=eq." + fixture.id);
        expect(conflicts).toHaveLength(1);
        expect(conflicts[0]).toMatchObject({
          held_drops: [dropId],
          held_episodes: [clip.id],
          incoming_events: [{ type: "goal", player_name: "Corrected Forward" }],
        });
        expect(conflicts[0].previous_events).toHaveLength(2);
        expect(conflicts[0].previous_events).toContainEqual(
          expect.objectContaining({ type: "goal", player_name: "Fixture Forward" }),
        );
      } else
        expect(
          await serviceRest(
            "match_detail_changes?match_id=eq." +
              fixture.id +
              "&select=held_drops,held_episodes,changed",
          ),
        ).toEqual([{ held_drops: [dropId], held_episodes: [clip.id], changed: ["events"] }]);
    }
  },
);

// Exercise the actual Supabase-compatible response ranges and the service-only
// view. The unfavourable review is deliberately beyond the first 1,000 rows.
it.runIf(reviewer)(
  "catches a rejected full listen on the last page of the launch report",
  async () => {
    const { variantId, revision, reviewed } = await prepareListeningReview();
    const defects = async () => {
      const { snapshot } = await evaluateReleaseReadiness("local-rehearsal");
      expect(snapshot.passed).toBe(false);
      return snapshot.gates.find((gate) => gate.name === "audio_defects_zen");
    };
    expect(await defects()).toMatchObject({ metric: 0, passed: true });
    const otherReviews = Array.from({ length: 1001 }, (_, i) => ({
      id: `00000000-7bcd-4000-8000-${String(i).padStart(12, "0")}`,
      variant_id: variantId,
      reviewed_revision: revision,
      reviewed_edition_sha256: reviewed,
      reviewer_panel: "audio_producer",
      sample_seconds: 126,
      monotone: i === 1000,
      approved: i !== 1000,
    }));
    await serviceRest("audio_reviews", { method: "POST", body: otherReviews });
    expect(await defects()).toMatchObject({ metric: 1, passed: false });
  },
);

it.runIf(reviewer)("checks current comparisons again at the final decision", async () => {
  const { dropId, revision, reviewId } = await prepareListeningReview();
  vi.stubEnv("PRELAUNCH_MODE", "false");
  vi.stubEnv("PUNDIT_PUBLICATION_ENABLED", "true");
  vi.stubEnv("PUNDIT_MODEL_STUB", "false");
  const decide = () => publishReviewedDrop({ dropId, revision, reviewIds: [reviewId] });
  const reference = await comparisonFixture("North Town scored the only goal.");
  try {
    await expect(decide()).rejects.toThrow(/originality/);
    await reference.expire();
    await expect(decide()).rejects.toThrow(/rights/);
    expect(
      await serviceRest("daily_drops?id=eq." + dropId + "&select=status,published_at"),
    ).toEqual([{ status: "approved", published_at: null }]);
  } finally {
    await reference.quarantine();
  }
});

// Ruling (Krish, 2026-12-27): a public night may go out with one to five shows.
it.runIf(reviewer).each([1, 5])(
  "releases the reviewed take from a public night of %i shows",
  async (count) => {
    const shows = PUNDIT_IDS.slice(0, count);
    const { dropId, revision, variantId, column, publish } = await prepareListeningReview(
      false,
      shows,
    );
    const rows = () =>
      serviceRest<{ pundit_id: string; status: string }[]>(
        `pundit_variants?drop_id=eq.${dropId}&editorial_revision=eq.${revision}&select=pundit_id,status`,
      );
    expect((await rows()).map((row) => row.pundit_id).sort()).toEqual([...shows].sort());
    expect(await publish()).toMatchObject({ published: true, variantIds: [variantId] });
    // An edition nobody heard stays private, however few there are.
    for (const row of await rows())
      expect(row.status).toBe(row.pundit_id === "zen" ? "published" : "quarantined");
    expect(await serviceRest(column("daily_drops", dropId) + "&select=status")).toEqual([
      { status: "published" },
    ]);
  },
);

it.runIf(reviewer)("retires a one-show review after its facts are corrected", async () => {
  const { date, base, run, dropId, revision, patch, publish } = await prepareListeningReview(
    false,
    ["zen"],
  );
  const matchId = base.pack.matchId;
  await patch("match_events?match_id=eq." + matchId + "&type=eq.goal", { minute: 23 });
  const corrected = await evidenceHash((await draftForMatch(date, matchId)).base.pack);
  expect(
    await resolveRecordingHold(["supersede", date, run!.id, dropId, revision, corrected]),
  ).toMatchObject({ status: "quarantined", dropId, revision, editions: [] });
  await expect(publish()).rejects.toThrow();
});

// The number of stored shows no longer gives a deleted one away, so the
// release has to refuse a decision whose own show is gone.
it.runIf(reviewer)(
  "refuses to release a show that was deleted after its night was saved",
  async () => {
    const { dropId, child, column, publish } = await prepareListeningReview();
    await serviceRest(child, { method: "DELETE" });
    await expect(publish()).rejects.toThrow(/A decision is missing/);
    expect(
      await serviceRest(column("daily_drops", dropId) + "&select=status,published_at"),
    ).toEqual([{ status: "approved", published_at: null }]);
  },
);
