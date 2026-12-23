import type { AnswerPost } from "../types";

const post: AnswerPost = {
  slug: "who-are-the-six-ai-pundits",
  question: "Who are the six AI Pundits on Full Time?",
  title: "Who are the six AI Pundits on Full Time?",
  description:
    "Meet The Reporter, The Gaffer, The Numbers Guy, The Romantic, The Doomer and The Wind-Up. See which AI Pundits have a show for your match.",
  answer:
    "The six AI Pundits on Full Time are The Reporter, The Gaffer, The Numbers Guy, The Romantic, The Doomer and The Wind-Up. Each writes a different take on the same match. All six are free during the beta. Today shows which recordings are available for each game.",
  sections: [
    {
      heading: "The six, in their own words",
      paragraphs: ["Each AI Pundit has a short line that sums up how it sees a match:"],
      bullets: [
        "The Reporter: calm, clear, and first with the facts.",
        "The Gaffer: spots the choices that changed the game.",
        "The Numbers Guy: counts everything. Trusts almost nothing.",
        "The Romantic: finds the bit that made football feel magic.",
        "The Doomer: sees the wobble before anyone else.",
        "The Wind-Up: starts arguments for fun. Football needs one.",
      ],
    },
    {
      heading: "Same facts, different brains",
      paragraphs: [
        "All six start from one sealed set of match facts. What differs is everything built on top: which claims each one chooses, the argument it makes, its humour, its script, its performance and its synthetic voice.",
        "That is why the same 2-1 can sound like a triumph from The Romantic and a warning from The Doomer. Neither is allowed to invent a fact to get there.",
      ],
    },
    {
      heading: "Not a copy of anyone real",
      paragraphs: [
        "The AI Pundits are characters made for Full Time. No show may imitate a living pundit's recognisable wording, style or voice. Each one has a generated cover, a screenprint-style picture made in code from the match, so it never stands in for a real person's likeness.",
      ],
    },
    {
      heading: "What happens when one does not make a show",
      paragraphs: [
        "Each recording needs its own approval. A match might have just one show. Look for the AI Pundit’s name on Today. A dimmed cover means there is no recording from that AI Pundit for this match.",
      ],
    },
  ],
  faq: [
    {
      question: "Which AI Pundit should I start with?",
      answer:
        "For a straight account of the game, try The Reporter. For an argument, try The Wind-Up. Switching between available AI Pundits is free.",
    },
    {
      question: "Do the AI Pundits make predictions?",
      answer:
        "Full Time has a system for locking calls before kick-off and settling them afterwards, but it is switched off during the beta, public forecast scores stay hidden, and no show is betting advice.",
    },
    {
      question: "Are any of the AI Pundits paid extras?",
      answer: "No. All six are free during the beta, with no account needed.",
    },
  ],
  sources: [
    { label: "Full Time: Today", url: "/" },
    { label: "Full Time terms", url: "/legal/terms" },
  ],
  related: ["what-is-full-time", "is-full-time-free"],
  datePublished: "2026-10-21",
  dateModified: "2026-12-22",
  keywords: ["AI Pundits", "The Reporter", "The Gaffer", "The Numbers Guy", "AI football pundit"],
};

export default post;
