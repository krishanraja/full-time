import type { AnswerPost } from "../types";

const post: AnswerPost = {
  slug: "what-is-full-time",
  question: "What is Full Time?",
  title: "What is Full Time?",
  description:
    "Hear a short take on a Premier League match. Full Time has six AI Pundits, each with a different way of reading the game.",
  answer:
    "Full Time is a free football audio app. Open Today for a Premier League match and hear an AI Pundit explain a moment that mattered. Six AI Pundits work from the same checked facts. The available voices vary by match. You can listen without an account during the beta.",
  sections: [
    {
      heading: "How two AI Pundits can see the same game",
      paragraphs: [
        "Imagine a team scores first, concedes and wins 2–1. The Reporter might explain the goal that settled it. The Doomer might ask why the winners let their lead slip in the first place. Each AI Pundit writes a separate show and performs it with a synthetic voice.",
        "Tap a different available AI Pundit to hear another argument. A new show starts at the beginning. If you left that edition unfinished on this device, you may be able to resume it.",
      ],
    },
    {
      heading: "What you see when you open it",
      paragraphs: [
        "Check the date above the score. When there is no new show, Today can show an earlier match with its original date. A dimmed cover means there is no recording from that AI Pundit for this match.",
        "Save the clubs you follow in Teams. Everyone gets the same match. You’re on is a phone-in: record fifteen seconds about your club, name three mates and send them the video. The recording stays on your device. In Settings you can choose your usual AI Pundit, sign in or send feedback.",
      ],
    },
    {
      heading: "Made by AI, and honest about it",
      paragraphs: [
        "AI writes every show from checked, structured match data, and the voices are synthetic. Full Time uses no broadcast audio and does not copy a living pundit’s words, style or voice.",
        "Important claims can carry a Show me why card: the claim in plain English, the recorded facts behind it, and a short note on what those facts cannot prove.",
      ],
    },
    {
      heading: "Where it is now",
      paragraphs: [
        "Full Time is running a pilot beta for invited Premier League fans. There is no confirmed public release date. Regular coverage and accuracy come first.",
      ],
    },
  ],
  faq: [
    {
      question: "Is Full Time a human podcast?",
      answer:
        "No. Every show is written by AI and performed with a synthetic voice. Full Time says so on the page and in Settings.",
    },
    {
      question: "Do I need an account to listen?",
      answer: "No. You can play any available show on Today without signing in.",
    },
    {
      question: "How do I send feedback?",
      answer: "Tap Send feedback in Settings, or email krish@fulltime.fm. Every message is read.",
    },
  ],
  sources: [
    { label: "Full Time: Today", url: "/" },
    { label: "Full Time terms", url: "/legal/terms" },
    { label: "Full Time for language models (llms.txt)", url: "/llms.txt" },
  ],
  related: ["who-are-the-six-ai-pundits", "how-does-full-time-check-the-facts"],
  datePublished: "2026-10-21",
  dateModified: "2026-12-30",
  keywords: ["Full Time", "AI football podcast", "Premier League audio", "AI Pundit"],
};

export default post;
