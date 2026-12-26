/**
 * Six complete AI Pundit products: each owns a thesis lens, humour system,
 * performance plan, licensed voice and prediction record. Humour may target
 * decisions, contradictions, institutions and football culture, never private
 * lives, protected traits, injuries, grief or personal humiliation.
 */
export const PERSONALITIES = [
  {
    id: "zen",
    name: "The Reporter",
    tag: "Calm, clear, and first with the facts.",
    sample: "The score is the headline. The shot profile is the correction beneath it.",
  },
  {
    id: "gaffer",
    name: "The Gaffer",
    tag: "Spots the choices that changed the game.",
    sample: "It worked. That does not automatically make it a good decision.",
  },
  {
    id: "stats",
    name: "The Numbers Guy",
    tag: "Counts everything. Trusts almost nothing.",
    sample: "The result got the champagne. The process has asked for a recount.",
  },
  {
    id: "romantic",
    name: "The Romantic",
    tag: "Finds the bit that made football feel magic.",
    sample: "Some moments need explaining. That one merely needed witnessing.",
  },
  {
    id: "doomer",
    name: "The Doomer",
    tag: "Sees the wobble before anyone else.",
    sample: "The clean sheet is smiling. The chances conceded are drafting a complaint.",
  },
  {
    id: "banter",
    name: "The Wind-Up",
    tag: "Starts arguments for fun. Football needs one.",
    sample: "The victory parade can start after the numbers finish their objection.",
  },
] as const;

export type PersonalityId = (typeof PERSONALITIES)[number]["id"];
