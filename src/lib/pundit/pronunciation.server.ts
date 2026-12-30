import type { PunditId } from "./types";
import { readClearedVoices, voiceChecks } from "./voice-clearance.server";
import { serviceRest } from "./service-rest.server";

type LexiconRow = {
  display_text: string;
  verification_state: "human_verified";
  provider_dictionary_id: string | null;
  provider_dictionary_version_id: string | null;
};

/** ElevenLabs accepts at most three pronunciation dictionaries per request. */
const MAX_DICTIONARIES = 3;

/** Letters that NFKD leaves intact but that speech-to-text renders as plain
 *  ASCII: Ødegaard, Sørloth, Kovačić are spelled "Odegaard", "Sorloth",
 *  "Kovacic" in transcripts. */
const ASCII_FOLD: Record<string, string> = {
  ø: "o",
  æ: "ae",
  œ: "oe",
  ß: "ss",
  ð: "d",
  đ: "d",
  þ: "th",
  ł: "l",
  ı: "i",
};

export function normalize(value: string) {
  return value
    .toLowerCase()
    .replace(/[øæœßðđþłı]/g, (letter) => ASCII_FOLD[letter] ?? letter)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function editDistance(a: string, b: string) {
  if (a === b) return 0;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = previous[j];
      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      diagonal = temp;
    }
  }
  return previous[b.length];
}

/** Follow the script in reading order. A surname alone needs a capital,
 * otherwise an ordinary word like "white" could become Ben White. Prefer
 * the full name over a fragment, even if another player shares that word. */
export function usedProperNames(entities: readonly string[], script: string) {
  const candidates = new Map<string, { name: string; words: string[]; short: boolean }[]>();
  function add(name: string, short = false) {
    const key = normalize(name);
    if (!key) return;
    const words = key.split(" ");
    const list = candidates.get(words[0]) ?? [];
    list.push({ name, words, short });
    candidates.set(words[0], list);
  }
  for (const entity of new Set(entities.map((name) => name.trim()).filter(Boolean))) {
    add(entity);
    // The same fixed speech alias as the factual script gate.
    if (/^(?:Tottenham|Tottenham Hotspur)$/i.test(entity)) add("Spurs");
    const parts = entity.split(/\s+/);
    if (parts.length > 1)
      for (const part of parts)
        if (part.length >= 3 && !/^(?:the|and|league)$/i.test(part)) add(part, true);
  }
  for (const list of candidates.values()) list.sort((a, b) => b.words.length - a.words.length);

  const tokens = (script.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).map((raw) => ({
    key: normalize(raw),
    capital: /^\p{Lu}/u.test(raw),
  }));
  const mentions: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const name = candidates
      .get(tokens[i].key)
      ?.find(
        ({ words, short }) =>
          (!short || tokens[i].capital) && words.every((word, j) => word === tokens[i + j]?.key),
      );
    if (!name) continue;
    mentions.push(name.name);
    i += name.words.length - 1;
  }
  return mentions;
}

/** Verify each mention against adjacent words, once, in script order.
 * Allow one transcription edit on longer tokens. A human still checks
 * pronunciation by ear before release. */
export function countVerifiedProperNames(mentions: readonly string[], transcript: string) {
  return mentions.length - missedProperNames(mentions, transcript).length;
}

/** The mentions the check could not hear, in script order. */
export function missedProperNames(mentions: readonly string[], transcript: string) {
  const spoken = normalize(transcript).split(" ").filter(Boolean);
  let cursor = 0;
  const missed: string[] = [];
  for (const name of mentions) {
    const words = normalize(name).split(" ").filter(Boolean);
    let found = false;
    for (let i = cursor; words.length && i + words.length <= spoken.length; i++) {
      const heard = words.every((word, j) => {
        const token = spoken[i + j];
        return (
          word === token ||
          (word.length >= 4 &&
            Math.abs(token.length - word.length) <= 1 &&
            editDistance(word, token) <= 1)
        );
      });
      if (!heard) continue;
      cursor = i + words.length;
      found = true;
      break;
    }
    if (!found) missed.push(name);
  }
  return missed;
}

export function matchesPronunciation(
  mentions: readonly string[],
  transcript: string,
  metrics: { properNamesTotal: number; properNamesVerified: number },
) {
  return (
    metrics.properNamesTotal === mentions.length &&
    metrics.properNamesVerified === countVerifiedProperNames(mentions, transcript)
  );
}

export async function loadPronunciationPlan(input: {
  punditId: PunditId;
  displayScript: string;
  entities: readonly string[];
}) {
  const mentions = usedProperNames(input.entities, input.displayScript);
  const usedEntities = [...new Set(mentions)];
  const [rows, voices] = await Promise.all([
    serviceRest<LexiconRow[]>(
      "pronunciation_lexicon?verification_state=eq.human_verified&select=display_text,verification_state,provider_dictionary_id,provider_dictionary_version_id",
    ),
    readClearedVoices(),
  ]);
  const voice = voices.find((item) => item.pundit_id === input.punditId);
  if (!voice) {
    throw new Error(`No distinct, licensed, reviewed voice is selected for ${input.punditId}.`);
  }

  // Human-verified dictionary entries are used when they exist. Missing entries
  // no longer block narration: pronunciation is measured against the verified
  // transcript after narration instead of attested before it.
  const byName = new Map(rows.map((row) => [normalize(row.display_text), row]));
  const locatorKeys = new Set<string>();
  const locators = usedEntities.flatMap((entity) => {
    const row = byName.get(normalize(entity));
    if (!row?.provider_dictionary_id || !row.provider_dictionary_version_id) return [];
    const key = `${row.provider_dictionary_id}:${row.provider_dictionary_version_id}`;
    if (locatorKeys.has(key)) return [];
    locatorKeys.add(key);
    return [
      {
        pronunciation_dictionary_id: row.provider_dictionary_id,
        version_id: row.provider_dictionary_version_id,
      },
    ];
  });
  const lexiconMisses = usedEntities.filter((entity) => !byName.has(normalize(entity)));
  const performanceChecks = voiceChecks(voice);
  const performanceProfileVerified = Object.values(performanceChecks).every(Boolean);

  return {
    voiceCandidateId: voice.id,
    providerVoiceRef: voice.provider_voice_ref,
    usedEntities,
    lexiconMisses,
    mentions,
    properNamesTotal: mentions.length,
    locators: locators.slice(0, MAX_DICTIONARIES),
    performanceProfileVerified,
    performanceChecks,
  };
}
