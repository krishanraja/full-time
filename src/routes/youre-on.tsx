import { createFileRoute } from "@tanstack/react-router";
import { CallScreen } from "@/components/call/CallScreen";
import { pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/youre-on")({
  head: () =>
    pageSeo({
      path: "/youre-on",
      title: "You’re on · Full Time",
      description:
        "Say what you think about your club in fifteen seconds and send it to three mates. Nobody hears what the host checked until one of them answers.",
      noindex: true,
    }),
  component: CallScreen,
});
