import { createFileRoute, Link } from "@tanstack/react-router";
import { FEEDBACK_EMAIL } from "@/lib/feedback";
import { pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/legal/terms")({
  head: () =>
    pageSeo({
      path: "/legal/terms",
      title: "Terms • Full Time",
      description: "Terms of use for Full Time.",
    }),
  component: () => (
    <article className="prose prose-invert py-6 text-sm leading-relaxed">
      <Link to="/settings" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ← Back
      </Link>
      <div className="eyebrow mt-4">Legal</div>
      <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight">Terms</h1>
      <p className="mt-1 text-xs text-muted-foreground">Updated 22 December 2026</p>
      <p className="mt-4 text-muted-foreground">
        Full Time is operated by Mindmaker LLC, a United States company, and Mindmaker Ltd, a United
        Kingdom company (together, "Mindmaker", "we", "us").
      </p>
      <p className="mt-3 text-muted-foreground">
        Full Time is a beta service that makes AI Pundit football shows from checked structured
        match data. Scripts are AI-generated and voices are synthetic. We do not use copyrighted
        broadcast audio or imitate a living pundit.
      </p>
      <p className="mt-3 text-muted-foreground">
        All six AI Pundits are free during the beta. New subscriptions are paused. Existing
        subscribers can manage billing through Settings.
      </p>
      <p className="mt-3 text-muted-foreground">
        Shows are commentary. Predictions can be wrong. We use evidence and review controls, but we
        do not promise that every claim will be correct. Do not rely on a show for betting, news
        reporting, or another commercial decision.
      </p>
      <p className="mt-3 text-muted-foreground">
        Service is provided as-is. We may change or stop it at any time.
      </p>
      <p className="mt-3 text-muted-foreground">
        Questions about these terms? Email{" "}
        <a href={`mailto:${FEEDBACK_EMAIL}`} className="underline underline-offset-4">
          {FEEDBACK_EMAIL}
        </a>
        .
      </p>
    </article>
  ),
});
