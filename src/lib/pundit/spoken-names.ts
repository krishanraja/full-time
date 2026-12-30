import type { EvidencePack } from "./types";

const SHORT_NAME = /(?<![\p{L}\p{M}])(?:\p{Lu}\.\s*)+(\p{Lu}[\p{L}\p{M}'’-]+)/gu;

/** The match feed shortens many players to an initial, and nobody says
 *  "H. Valdimarsson" aloud. On 30 December 2026 a script that had passed every
 *  editorial check used two of them, and the recording's name check failed.
 *
 *  Only a short name the evidence itself uses is changed, so "Group A. Then"
 *  is left alone. Two players who share a surname keep their initials, because
 *  the surname would no longer say which one is meant. */
export function sayableNames(pack: Pick<EvidencePack, "facts" | "derivations">) {
  const bySurname = new Map<string, Set<string>>();
  for (const [short, surname] of JSON.stringify([pack.facts, pack.derivations]).matchAll(
    SHORT_NAME,
  ))
    bySurname.set(surname, (bySurname.get(surname) ?? new Set()).add(short));
  return (text: string) =>
    text.replace(SHORT_NAME, (short, surname: string) => {
      const known = bySurname.get(surname);
      return known?.size === 1 && known.has(short) ? surname : short;
    });
}
