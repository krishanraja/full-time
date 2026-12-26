import { createFileRoute, Link } from "@tanstack/react-router";
import { HapticButton } from "@/components/HapticButton";
import { useAuth } from "@/hooks/use-auth";
import { useEntitlement } from "@/hooks/use-entitlement";
import { pageSeo } from "@/lib/seo";

export const Route = createFileRoute("/pro")({
  head: () =>
    pageSeo({
      path: "/pro",
      title: "Billing • Full Time",
      description: "All six AI Pundits are free during the beta. Manage an existing subscription.",
      noindex: true,
    }),
  component: Pro,
});

const action =
  "mt-3 flex min-h-12 w-full items-center justify-center border border-[var(--pitch-line)] px-4 text-[15px] font-semibold disabled:opacity-60";

function Pro() {
  const auth = useAuth();
  const billing = useEntitlement(auth.user?.id);
  const record = billing.entitlement;
  return (
    <div className="pt-4 pb-6">
      <div className="eyebrow">Full Time beta</div>
      <h1 className="serif mt-3 text-[clamp(36px,9vw,48px)]">
        <span className="inline-block">All six AI Pundits</span>{" "}
        <span className="inline-block">are free.</span>
      </h1>
      <p className="mt-3 max-w-[42ch] text-[15px] leading-relaxed text-ink-2">
        New subscriptions are paused. You can listen without signing in.
      </p>
      <section className="mt-5 border-y border-[var(--pitch-line)] py-4 text-[15px]">
        {auth.loading || billing.loading ? (
          <p role="status">Checking your account…</p>
        ) : auth.error ? (
          <p role="status">{auth.error} Try again later to manage an existing subscription.</p>
        ) : !auth.user ? (
          <>
            <h2 className="font-semibold">Already a subscriber?</h2>
            <Link to="/auth" search={{ redirect: "/pro" }} className={action}>
              Sign in to manage billing
            </Link>
          </>
        ) : billing.lookupFailed ? (
          <>
            <p role="alert">Couldn’t check your subscription.</p>
            <button className={action} onClick={billing.retry}>
              Retry
            </button>
          </>
        ) : record?.canManage ? (
          <>
            <h2 className="font-semibold">
              {record.isPro
                ? record.status === "trialing"
                  ? "Your Pro trial"
                  : "Your Pro subscription"
                : "Existing billing account"}
            </h2>
            <p className="mt-2 text-[15px] text-ink-2">
              {record.isPro && record.currentPeriodEnd
                ? `Current period ends ${new Date(record.currentPeriodEnd).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "Europe/London" })}.`
                : "Check your latest payment and subscription details with Stripe."}
            </p>
            <HapticButton className={action} onClick={billing.manage} disabled={billing.opening}>
              {billing.opening ? "Opening…" : "Manage billing"}
            </HapticButton>
            {billing.issue && (
              <p role="alert" className="mt-3 text-[15px]">
                {billing.issue}
              </p>
            )}
          </>
        ) : (
          <p>No current subscription found for this account.</p>
        )}
      </section>
      <Link
        to="/settings"
        className="mt-6 flex min-h-12 items-center justify-center bg-foreground px-4 text-[15px] font-semibold text-[var(--ground)]"
      >
        Choose your AI Pundit
      </Link>
    </div>
  );
}
