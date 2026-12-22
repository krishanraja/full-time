import { assertPrivateStaging, mediaAddress, verifyReviewObject } from "./asset-storage.server";
import type { ReporterFeedItem } from "@/lib/api/editorial-public.server";
import { renderReporterFeed } from "./reporter-rss";
import { serviceRest } from "./service-rest.server";
import { spokenDurationRange } from "./spoken-length";
import { PUNDIT_IDS, type PunditId } from "./types";

export type VariantRow = {
  id: string;
  drop_id: string;
  pundit_id: PunditId;
  spec_version: number;
  thesis: Record<string, unknown>;
  title: string;
  description: string;
  display_script: string;
  performance_plan: Array<Record<string, unknown>>;
  audio_url: string | null;
  audio_bytes: number | null;
  audio_duration_sec: number | null;
  share_image_url: string | null;
  transcript: string | null;
  published_at: string | null;
  status: "approved" | "published" | "quarantined" | "failed";
  script_identity_verified: boolean;
  audio_quality: { passed?: boolean; shareBytes?: number; revision?: string } | null;
  audio_storage_path?: string | null;
  share_storage_path?: string | null;
  pronunciation_rate: number | null;
  voice_candidate_id: string | null;
};

export type HarnessRow = {
  variant_id: string;
  harness_name: string;
  attempt: number;
  failure?: string | null;
  passed: boolean;
  created_at: string;
};

export const REQUIRED_HARNESS_NAMES = [
  "evidence_to_claim_entailment",
  "unsupported_tactics",
  "numeric_licence",
  "entity_licence",
  "consequence_licence",
  "generic_language",
  "research_originality",
  "humour_safety",
  "prediction_timestamp",
  "display_spoken_identity",
  "spoken_length",
  "factual_entailment",
  "humour_safety_semantic",
  "insight",
  "clarity",
  "judgment",
  "outcome_separation",
  "probability",
  "independence",
  "story",
  "persona",
  "humour",
  "memorability",
  "restraint",
  "prediction_accountability",
] as const;

export type PromiseCheck = { name: string; passed: boolean; detail: string };

function check(name: string, passed: boolean, detail: string): PromiseCheck {
  return { name, passed, detail };
}

async function assetCheck(
  variant: VariantRow,
  expected: "audio" | "image",
  fetcher: typeof fetch,
): Promise<PromiseCheck> {
  const audio = expected === "audio";
  const path = audio ? variant.audio_storage_path : variant.share_storage_path;
  const url = audio ? variant.audio_url : variant.share_image_url;
  const size = audio ? variant.audio_bytes : variant.audio_quality?.shareBytes;
  try {
    if (!path || !url || !size) throw new Error("Missing staged media metadata.");
    const address = mediaAddress(variant.drop_id, variant.pundit_id, path.split("/").at(-1) ?? "");
    if (
      path !== address.path ||
      url !== address.url ||
      address.type !== (audio ? "audio/mpeg" : "image/png")
    )
      throw new Error("Wrong edition asset.");
    await verifyReviewObject(address, size, fetcher);
    return check(`${expected}_asset`, true, `${variant.pundit_id} private bytes verified`);
  } catch {
    return check(
      `${expected}_asset`,
      false,
      `${variant.pundit_id} private media could not be verified`,
    );
  }
}

/** Revisioned drafts require one complete verdict. Do not fill holes in a
 * new attempt from older scripts. Keep historical reports readable. */
export function currentAttempt<T extends HarnessRow>(rows: readonly T[]) {
  const attempts = new Map<string, number>();
  for (const row of rows)
    attempts.set(row.variant_id, Math.max(attempts.get(row.variant_id) ?? 0, row.attempt));
  return rows.filter(
    (row) =>
      row.attempt === attempts.get(row.variant_id) &&
      !(
        row.harness_name === "factual_entailment" &&
        /^ADVISORY on this bench/i.test(row.failure ?? "")
      ),
  );
}

function latestHarnesses<T extends HarnessRow>(rows: T[]) {
  const latest = new Map<string, T>();
  for (const row of rows) {
    const key = `${row.variant_id}:${row.harness_name}`;
    const current = latest.get(key);
    if (
      !current ||
      row.attempt > current.attempt ||
      (row.attempt === current.attempt && row.created_at > current.created_at)
    ) {
      latest.set(key, row);
    }
  }
  return [...latest.values()];
}

/** Which pundits clear the machine checks and can go to listening review.
 *  The final release additionally needs explicit, current listening decisions.
 *
 *  Pure, because it decides what a listener hears. It takes rows and returns a
 *  verdict, so every case that matters can be tested without a database: one
 *  pundit ready and five short, none ready at all, a repaired variant whose
 *  second attempt supersedes its first, a pundit appearing twice, two personas
 *  sharing one audio file. */
export function decidePublication(input: {
  variants: readonly VariantRow[];
  harnesses: readonly HarnessRow[];
}): {
  publishable: VariantRow[];
  withheld: string[];
  missing: string[];
  checks: PromiseCheck[];
} {
  const latest = latestHarnesses([...input.harnesses]);
  const latestByVariant = new Map<string, Map<string, HarnessRow>>();
  for (const row of latest) {
    const forVariant = latestByVariant.get(row.variant_id) ?? new Map<string, HarnessRow>();
    forVariant.set(row.harness_name, row);
    latestByVariant.set(row.variant_id, forVariant);
  }

  // Why one variant is not publishable. Every gate is per variant and none of
  // them is relaxed here; what changed is that a neighbour's failure no longer
  // withholds a pundit who passed. The reasons are reported rather than
  // summarised, because "the drop failed" was never actionable.
  const shortfalls = (variant: VariantRow): string[] => {
    const reasons: string[] = [];
    if (!["approved", "published"].includes(variant.status)) reasons.push(variant.status);
    if (!variant.script_identity_verified) reasons.push("script identity");
    if (variant.audio_quality?.passed !== true) reasons.push("audio quality");
    if ((variant.pronunciation_rate ?? 0) < 0.99) reasons.push("pronunciation");
    const seconds = variant.audio_duration_sec ?? 0;
    const duration = spokenDurationRange(variant.pundit_id);
    if (!Number.isFinite(seconds) || seconds < duration.min || seconds > duration.max)
      reasons.push(`duration ${seconds}s`);
    if (!variant.audio_url) reasons.push("no audio");
    if (!variant.share_image_url) reasons.push("no share card");
    if (!variant.transcript?.trim()) reasons.push("no transcript");
    if (!variant.voice_candidate_id) reasons.push("no licensed voice");
    const forVariant = latestByVariant.get(variant.id);
    const harnessFailures = REQUIRED_HARNESS_NAMES.filter((name) => !forVariant?.get(name)?.passed);
    if (harnessFailures.length) reasons.push(harnessFailures.join(", "));
    return reasons;
  };

  const publishable = input.variants.filter((variant) => shortfalls(variant).length === 0);
  const withheld = input.variants
    .filter((variant) => shortfalls(variant).length > 0)
    .map((variant) => `${variant.pundit_id}: ${shortfalls(variant).join(", ")}`);
  const missing = PUNDIT_IDS.filter(
    (pundit) => !input.variants.some((variant) => variant.pundit_id === pundit),
  );

  const checks: PromiseCheck[] = [
    check(
      "publishable_variants",
      publishable.length >= 1,
      publishable.length
        ? `publishing ${publishable.map((variant) => variant.pundit_id).join(", ")}`
        : "no pundit passed every gate",
    ),
    check(
      "withheld_variants",
      true,
      withheld.length
        ? `withheld ${withheld.join(" | ")}${missing.length ? ` | never generated: ${missing.join(", ")}` : ""}`
        : missing.length
          ? "only the requested editions were checked"
          : "every pundit passed",
    ),
    check(
      "pundit_identity",
      new Set(publishable.map((variant) => variant.pundit_id)).size === publishable.length,
      "no pundit appears twice in the same drop",
    ),
    check(
      "distinct_audio",
      new Set(publishable.map((variant) => variant.audio_url)).size === publishable.length,
      "no persona silently substitutes another persona's audio",
    ),
    check(
      "distinct_voices",
      new Set(publishable.map((variant) => variant.voice_candidate_id)).size === publishable.length,
      "each published pundit has its own selected voice",
    ),
  ];
  return { publishable, withheld, missing, checks };
}

export async function runDropPromiseChecks(input: {
  revision: string;
  dropId: string;
  coverageDate: string;
  fetcher?: typeof fetch;
  reviewedIds?: readonly string[];
}) {
  const [allVariants, invalidReceipts] = await Promise.all([
    serviceRest<VariantRow[]>(
      `pundit_variants?drop_id=eq.${encodeURIComponent(input.dropId)}&editorial_revision=eq.${encodeURIComponent(input.revision)}&select=id,drop_id,pundit_id,spec_version,thesis,title,description,display_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,audio_storage_path,share_image_url,share_storage_path,transcript,published_at,status,script_identity_verified,audio_quality,pronunciation_rate,voice_candidate_id&order=pundit_id`,
    ),
    serviceRest<Array<{ id: string }>>(
      "prediction_ledger?status=in.(correct,partly_correct,wrong)&receipt=is.null&select=id&limit=1",
    ),
  ]);
  const variants = input.reviewedIds
    ? allVariants.filter((v) => input.reviewedIds!.includes(v.id))
    : allVariants;
  if (input.reviewedIds && variants.length !== input.reviewedIds.length)
    throw new Error("A reviewed edition is missing.");
  const variantIds = variants.map((variant) => variant.id).join(",");
  const harnesses = variantIds
    ? await serviceRest<HarnessRow[]>(
        `harness_runs?variant_id=in.(${variantIds})&select=variant_id,harness_name,attempt,passed,failure,created_at`,
      )
    : [];
  const decision = decidePublication({ variants, harnesses: currentAttempt(harnesses) });
  const publishable = decision.publishable;
  const checks: PromiseCheck[] = [
    ...decision.checks,
    check(
      "prediction_receipts",
      invalidReceipts.length === 0,
      invalidReceipts.length
        ? "a settled prediction has no receipt"
        : "settled predictions have receipts",
    ),
  ];

  const reporter = publishable.find((variant) => variant.pundit_id === "zen");
  if (reporter?.audio_url && reporter.share_image_url) {
    const publishedAt = reporter.published_at ?? new Date().toISOString();
    const item: ReporterFeedItem = {
      ...reporter,
      audio_url: reporter.audio_url,
      audio_bytes: reporter.audio_bytes,
      audio_duration_sec: reporter.audio_duration_sec,
      share_image_url: reporter.share_image_url,
      transcript: reporter.transcript,
      published_at: publishedAt,
      daily_drops: { coverage_date: input.coverageDate, published_at: publishedAt },
    };
    const preview = renderReporterFeed([item]);
    checks.push(
      check(
        "rss",
        preview.includes(`<guid isPermaLink="false">${input.dropId}</guid>`) &&
          preview.includes("<enclosure "),
        "Reporter RSS preview contains the stable daily-drop GUID and enclosure",
      ),
    );
  } else {
    // The feed carries the Reporter alone, so a day it is withheld adds no item.
    checks.push(
      check("rss", true, "The Reporter is not publishing today, so the feed is unchanged."),
    );
  }

  const fetcher = input.fetcher ?? fetch;
  if (publishable.length) {
    await assertPrivateStaging(fetcher);
    for (const variant of publishable) {
      const assets = await Promise.all([
        assetCheck(variant, "audio", fetcher),
        assetCheck(variant, "image", fetcher),
      ]);
      checks.push(...assets);
    }
  }
  return {
    passed: checks.every((item) => item.passed),
    checks,
    publishing: publishable.map((variant) => variant.pundit_id),
  };
}
