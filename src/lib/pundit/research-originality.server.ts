import { sha256Hex } from "./hash";
import { comparableSource, maxSourceSimilarity } from "./research-originality";
import { serviceRestAll } from "./service-rest.server";

export function extractSourceLanguageSpans(value: unknown, parentKey = ""): string[] {
  const allowed = new Set(["sourceLanguageSpans", "source_language_spans", "approvedExcerpts"]);
  if (typeof value === "string") return allowed.has(parentKey) ? [value] : [];
  if (Array.isArray(value))
    return value.flatMap((item) => extractSourceLanguageSpans(item, parentKey));
  if (!value || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, item]) =>
    extractSourceLanguageSpans(item, key),
  );
}

type Concept = { id: string; source_ids: string[]; citations: unknown };
type Source = {
  id: string;
  status: string;
  permission_basis: string;
  permitted_uses: string[];
  approved_at: string;
  expires_at: string | null;
};

function currentPermission(source: Source | undefined, now: number) {
  return Boolean(
    source?.status === "approved" &&
    source.permission_basis?.trim() &&
    source.permitted_uses?.includes("internal_evaluation") &&
    Date.parse(source.approved_at) <= now &&
    (source.expires_at === null || Date.parse(source.expires_at) > now),
  );
}

/** Only this worker needs the private wording. An empty corpus has no
 * comparisons. An invalid card must never silently become an empty corpus. */
export async function readOriginalityState() {
  const cards = await serviceRestAll<Concept>(
    "concept_cards?status=eq.accepted&select=id,source_ids,citations",
  );
  const sources = cards.length
    ? await serviceRestAll<Source>(
        "research_sources?select=id,status,permission_basis,permitted_uses,approved_at,expires_at",
      )
    : [];
  const byId = new Map(sources.map((source) => [source.id, source]));
  const now = Date.now();
  const spans = new Set<string>();
  const fingerprints = [];
  for (const card of cards) {
    const permissions = card.source_ids.map((id) => byId.get(id));
    if (!permissions.length || !permissions.every((source) => currentPermission(source, now))) {
      return null;
    }
    const lines = extractSourceLanguageSpans(card.citations)
      .map((line) => line.trim())
      .filter(comparableSource);
    if (!lines.length) return null;
    for (const line of lines) spans.add(line);
    fingerprints.push([card.id, permissions, lines]);
  }
  return { spans: [...spans], version: await sha256Hex(JSON.stringify(fingerprints)) };
}

export async function verifiedOriginality() {
  const current = await readOriginalityState().catch(() => null);
  if (!current) throw new Error("Originality rights or excerpts need review.");
  return current;
}

// The comparison may have changed since a worker began. Missing versions
// (including old queued jobs) cannot silently adopt the latest material.
export async function unchangedOriginality(version: string) {
  const current = await verifiedOriginality();
  if (!version || current.version !== version) {
    throw new Error("Originality references changed during preparation.");
  }
  return current.spans;
}

export async function assertCurrentOriginality(scripts: readonly string[]) {
  const { spans } = await verifiedOriginality();
  if (scripts.some((script) => maxSourceSimilarity(script, spans) >= 0.82)) {
    throw new Error("Script requires a new originality review.");
  }
}
