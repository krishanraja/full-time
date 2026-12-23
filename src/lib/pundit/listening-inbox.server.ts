import { z } from "zod";
import { currentCoverageDate } from "@/lib/london-date";
import { compareSealedMatch } from "./variant-rehydrate.server";
import { mediaAddress } from "./asset-storage.server";
import { verifyStagedEditions } from "./reviewed-publication.server";
import { serviceRest, serviceRpc } from "./service-rest.server";
import type { EvidenceItem, PunditId } from "./types";
import { sourceRegister } from "./expected-goals";
import { spokenDurationRange } from "./spoken-length";

// Operator terminal only. No stored URLs, claim tokens, raw service errors,
// personal identifiers, or full scripts in the handoff.
type Run = {
  id: string;
  status: string;
  started_at: string | null;
  draft_revision: string | null;
  draft_source_hash: string | null;
  promise_checks: {
    publishing?: string[];
    revision?: string;
    recovery?: { action: string; nextHash?: string };
  };
};

type Drop = {
  id: string;
  status: string;
  coverage_date: string;
  published_at: string | null;
  review_pack_id: string;
  editorial_revision: string;
  publication_requested: boolean;
  pundit_variants: {
    id: string;
    status: string;
    editorial_revision: string;
    pundit_id: PunditId;
    audio_duration_sec: number | null;
    measured: number | null;
    audio_storage_path: string | null;
  }[];
};

const date = z.iso.date().refine((day) => day <= currentCoverageDate());
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const resolution = z.union([
  z.tuple([z.enum(["listen", "retire"]), date, z.uuid(), z.uuid(), z.uuid()]),
  z.tuple([z.literal("supersede"), date, z.uuid(), z.uuid(), z.uuid(), hash]),
]);

async function load(day: string) {
  const [drops, runs] = await Promise.all([
    serviceRest<Drop[]>(
      `daily_drops?coverage_date=eq.${day}&select=id,status,coverage_date,published_at,review_pack_id,editorial_revision,publication_requested,pundit_variants(id,status,editorial_revision,pundit_id,audio_duration_sec,audio_storage_path,measured:audio_quality->metrics->durationSec)`,
    ),
    serviceRest<Run[]>(
      `editorial_runs?mode=eq.publication&coverage_date=eq.${day}&select=id,status,started_at,draft_revision,draft_source_hash,promise_checks&order=created_at.desc`,
    ),
  ]);
  const drop = drops[0];
  const revision = drop?.publication_requested ? drop.editorial_revision : null;
  const owners = revision ? runs.filter((r) => r.draft_revision === revision) : [];
  const owner = owners.length === 1 ? owners[0] : undefined;
  const staged =
    owner && drop
      ? drop.pundit_variants.filter(
          (v) => v.editorial_revision === revision && v.status === "approved",
        )
      : [];
  return { drop, owner, staged, last: runs[0] };
}

function reviewState({ drop, owner, last }: Awaited<ReturnType<typeof load>>) {
  // The run records a past decision. A corrected result can withdraw the
  // parent without rewriting that decision or the immutable recordings.
  if (drop?.status === "published") {
    return drop.published_at && drop.pundit_variants.some((v) => v.status === "published")
      ? "published"
      : "check_delivery";
  }
  if (drop?.published_at || drop?.pundit_variants.some((v) => v.status === "published"))
    return "content_hold";
  if (!owner)
    return drop?.publication_requested || last?.status === "passed"
      ? "check_owner"
      : (last?.status ?? "no_run");
  if (
    drop.status === "approved" &&
    owner.status === "narration_review" &&
    owner.promise_checks.revision === drop.editorial_revision
  )
    return "awaiting_review";
  if (drop.status === "narration_review") {
    const expired =
      owner.status === "running" &&
      owner.started_at &&
      Date.parse(owner.started_at) < Date.now() - 3 * 60 * 60 * 1000;
    if (expired || owner.status === "failed") return "reconcile";
  }
  return owner.status === "passed" ? "check_delivery" : owner.status;
}

function nextStep(status: string) {
  switch (status) {
    case "awaiting_review":
      return "Editorial and rights owners check the evidence. Krish listens in full in the private bucket. Seconds include the final partial second.";
    case "published":
      return "Release operator checks Today, media and RSS.";
    case "check_delivery":
      return "Release operator verifies the parent, published recordings and delivery before reporting success.";
    case "content_hold":
      return "The release is withheld. Follow the content incident procedure and inspect score observations and match detail changes before any further action.";
    case "check_evidence":
      return "Pause listening. Engineering checks source access, disputes and changes against the sealed pack with editorial and rights owners.";
    default:
      return "Engineering checks the run, provider receipts and holds before any further action.";
  }
}

async function sourceHash(drop: Drop) {
  return hash.parse(
    await serviceRpc("listening_source_hash", { target_pack_id: drop.review_pack_id }),
  );
}

export async function listeningInbox(day = currentCoverageDate()) {
  const state = await load(date.parse(day));
  let status = reviewState(state);
  const { owner, drop, staged, last } = state;
  let replacementHash: string | undefined;
  if (owner && status === "awaiting_review") {
    try {
      const check = await compareSealedMatch(drop.id, drop.review_pack_id, day, true);
      if (check.previousHash !== check.nextHash) {
        status = "check_evidence";
        if (
          check.intakeAvailable &&
          owner.draft_source_hash &&
          owner.draft_source_hash !== (await sourceHash(drop))
        )
          replacementHash = check.nextHash;
      }
    } catch {
      // Neither an unavailable source nor a changed one should send the
      // reviewer off to listen to a recording we cannot currently release.
      status = "check_evidence";
    }
  }
  const revisionsMatch = !!owner && status === "awaiting_review";
  const editions = revisionsMatch
    ? staged
        .filter((v) => owner.promise_checks.publishing?.includes(v.pundit_id))
        .map((v) => {
          const file = v.audio_storage_path?.split("/").at(-1) ?? "";
          const address = mediaAddress(drop.id, v.pundit_id, file);
          if (address.type !== "audio/mpeg" || address.path !== v.audio_storage_path)
            throw new Error("Invalid staged address.");
          const { min, max } = spokenDurationRange(v.pundit_id);
          if (
            !Number.isFinite(v.measured) ||
            v.measured === null ||
            v.measured < min ||
            v.measured > max ||
            Math.round(v.measured) !== v.audio_duration_sec
          )
            throw new Error("Cannot verify the full recording duration.");
          return {
            pundit: v.pundit_id,
            variantId: v.id,
            // Match the full-listen check in publish_reviewed_drop. The
            // player clock rounds to the nearest second and can be short.
            seconds: Math.ceil(v.measured),
            privateObject: address.path,
          };
        })
    : [];
  if (
    revisionsMatch &&
    (!editions.length || editions.length !== owner.promise_checks.publishing?.length)
  )
    throw new Error("No consistent listening set.");
  let estimateSources: ReturnType<typeof sourceRegister> = [];
  if (revisionsMatch) {
    const [pack] = await serviceRest<{ derivations: EvidenceItem[] }[]>(
      `evidence_packs?id=eq.${drop.review_pack_id}&drop_id=eq.${drop.id}&sealed_at=not.is.null&select=derivations&limit=1`,
    );
    if (!pack) throw new Error("No sealed evidence for this listening review.");
    estimateSources = sourceRegister(pack.derivations);
  }
  return {
    day,
    status,
    estimateSources,
    replacementHash,
    runId: owner?.id ?? last?.id ?? null,
    dropId: owner ? drop.id : null,
    revision: owner?.draft_revision ?? null,
    next: nextStep(status),
    editions,
  };
}

// A reconciled interruption can become a private listening hold or be
// explicitly retired. Never record a human decision or buy another take.
export async function resolveRecordingHold(args: readonly string[]) {
  const [action, day, runId, dropId, revision, nextHash] = resolution.parse(args);
  const state = await load(day);
  const { owner, drop, staged } = state;
  if (!owner || owner.id !== runId || drop?.id !== dropId || drop.editorial_revision !== revision)
    throw new Error("The operator reference does not match this day.");
  const expected = action === "listen" ? "awaiting_review" : "quarantined";
  const status = reviewState(state);
  if (status === expected && owner.promise_checks.recovery?.action === action) {
    if (action === "supersede" && owner.promise_checks.recovery.nextHash !== nextHash)
      throw new Error("This revision was closed against different evidence.");
    return listeningInbox(day);
  }
  if (action === "supersede") {
    if (status !== "awaiting_review" || !owner.draft_source_hash)
      throw new Error("No active private review with a recorded source.");
    // Sample before rebuilding. SQL reads the source again under lock,
    // so a correction during the comparison requires a fresh inspection.
    const stamp = await sourceHash(drop);
    if (stamp === owner.draft_source_hash) throw new Error("The recorded source has not changed.");
    const check = await compareSealedMatch(dropId, drop.review_pack_id, day, true);
    if (!check.intakeAvailable || check.nextHash !== nextHash || check.previousHash === nextHash)
      throw new Error("The inspected replacement cannot be verified.");
    const saved = await serviceRpc("supersede_listening_review", {
      target_run_id: runId,
      target_drop_id: dropId,
      target_revision: revision,
      previous_hash: check.previousHash,
      next_hash: nextHash,
      next_source: stamp,
    });
    const receipt = await listeningInbox(day);
    if (
      saved !== revision ||
      receipt.status !== expected ||
      receipt.runId !== runId ||
      receipt.revision !== revision ||
      receipt.dropId !== dropId
    )
      throw new Error("Could not confirm the superseded review.");
    return receipt;
  }
  if (status !== "reconcile") throw new Error("No interrupted recording to reconcile.");
  let checks = {};
  if (action === "listen") {
    const ids = staged.map((row) => z.uuid().parse(row.id));
    // Capture the identities first. If the evidence, voice or bytes change
    // between inspection and commit, the transaction refuses this decision.
    const digests = await Promise.all(
      ids.map(
        async (id) =>
          [
            id,
            hash.parse(await serviceRpc("edition_review_digest", { target_variant_id: id })),
          ] as const,
      ),
    );
    checks = {
      ...(await verifyStagedEditions(dropId, revision, drop, ids)),
      digests: Object.fromEntries(digests),
    };
  }
  const result = await serviceRpc("resolve_recording_hold", {
    target_run_id: runId,
    target_drop_id: dropId,
    target_revision: revision,
    resolution: action,
    checks,
  });
  const receipt = await listeningInbox(day);
  if (
    result !== (action === "listen" ? "narration_review" : "quarantined") ||
    receipt.status !== expected ||
    receipt.runId !== runId ||
    receipt.revision !== revision
  )
    throw new Error("Could not confirm the operator decision.");
  return receipt;
}
