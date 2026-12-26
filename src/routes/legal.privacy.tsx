import { createFileRoute, Link } from "@tanstack/react-router";
import { ConsentChoice } from "@/components/ConsentBanner";
import { FEEDBACK_EMAIL } from "@/lib/feedback";
import { pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/legal/privacy")({
  head: () =>
    pageSeo({
      path: "/legal/privacy",
      title: "Privacy • Full Time",
      description: "How Full Time handles your data.",
    }),
  component: () => (
    <article className="prose prose-invert py-6 text-sm leading-relaxed">
      <Link to="/settings" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ← Back
      </Link>
      <div className="eyebrow mt-4">Legal</div>
      <h1 className="mt-2 text-[28px] font-semibold leading-tight tracking-tight">Privacy</h1>
      <p className="mt-1 text-xs text-muted-foreground">Updated 26 December 2026</p>
      <p className="mt-4 text-muted-foreground">
        Full Time is operated by Mindmaker LLC, a United States company, and Mindmaker Ltd, a United
        Kingdom company (together, "Mindmaker", "we", "us").
      </p>
      <p className="mt-3 text-muted-foreground">
        Mindmaker LLC and Mindmaker Ltd are responsible for the personal information described in
        this policy.
      </p>
      <p className="mt-3 text-muted-foreground">
        This browser can remember your guest team choices and AI Pundit. We use local storage and a
        preference cookie. If you sign in, we keep your email, account team choices and AI Pundit
        preference so you can use them on other devices. Signing out may leave choices on this
        device. You can clear them in your browser’s site settings. This tab can remember your
        archive search and the recording you opened so you can return to the same result. Signing
        out clears that search.
      </p>
      <p className="mt-3 text-muted-foreground">
        If you opted into the morning recap, we store your device endpoint and notification keys.
        You can turn it off on that device in Settings. If you confirm you want the launch email, we
        store when and how you joined the list with your account. Email us to withdraw.
      </p>
      <p className="mt-3 text-muted-foreground">
        Stripe handles billing for existing subscriptions. We keep the customer, subscription and
        price identifiers, plan, payment status and current period end to manage that service.
      </p>
      <p className="mt-3 text-muted-foreground">
        This device remembers the last unfinished daily show and your place for up to a week. When
        you play a daily show while signed in, we may record the edition and time against your
        account to measure how often listeners return.
      </p>
      <p className="mt-3 text-muted-foreground">
        We do not sell your data. If you allow it, product analytics from PostHog tell us which
        shows people start, finish, or have trouble playing, and Google Analytics tells us which
        pages people visit and how they found us. Both can use first-party cookies to recognise
        returning browsers. Neither loads unless you say yes. If you change your answer to no, we
        stop them and remove their cookies from this device. This device remembers your answer.
      </p>
      <ConsentChoice />
      <p className="mt-3 text-muted-foreground">
        If you email us feedback, we keep your email address and your message so we can read it and
        reply.
      </p>
      <p className="mt-3 text-muted-foreground">
        To withdraw from the launch list or request account deletion, email{" "}
        <a href={`mailto:${FEEDBACK_EMAIL}`} className="underline underline-offset-4">
          {FEEDBACK_EMAIL}
        </a>
        . Tell us which request you are making. We will remove your account on request.
      </p>
      <p className="mt-3 text-muted-foreground">
        Questions about this policy? Email{" "}
        <a href={`mailto:${FEEDBACK_EMAIL}`} className="underline underline-offset-4">
          {FEEDBACK_EMAIL}
        </a>
        .
      </p>
    </article>
  ),
});
