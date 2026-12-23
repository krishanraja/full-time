import { createFileRoute, Link } from "@tanstack/react-router";
import { pageSeo } from "@/lib/seo";
import { EmailLinkForm } from "@/components/EmailLinkForm";

const REDIRECTS = ["/settings", "/archive", "/waitlist", "/pro", "/following", "/"] as const;
type Redirect = (typeof REDIRECTS)[number];

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): { redirect?: Redirect; link?: "failed" } => ({
    link: s.link === "failed" ? "failed" : undefined,
    redirect: REDIRECTS.includes(s.redirect as Redirect) ? (s.redirect as Redirect) : undefined,
  }),
  head: () =>
    pageSeo({
      path: "/auth",
      title: "Sign in • Full Time",
      description: "Sign in by email. No password.",
      noindex: true,
    }),
  component: AuthPage,
});

function AuthPage() {
  const { redirect, link } = Route.useSearch();
  const destination = redirect ?? "/settings";
  return (
    <div className="pb-6 pt-3">
      <Link
        to={destination}
        className="mb-3 inline-flex min-h-11 items-center text-sm text-ink-2 hover:text-foreground"
      >
        ← Back
      </Link>
      <div className="eyebrow">Account</div>
      <h1 className="serif mt-2 text-[clamp(34px,10vw,46px)] leading-[1.02]">Sign in by email.</h1>
      {link === "failed" && (
        <p className="mt-3 text-[15px] text-[#ff8877]" role="alert">
          That sign-in link didn’t work. Request a new link below.
        </p>
      )}
      {link !== "failed" && (
        <p className="mt-3 max-w-[38ch] text-[15px] leading-relaxed text-ink-2">
          All six AI Pundits are free.{" "}
          {destination === "/archive"
            ? "Sign in to browse archive recordings."
            : "Guest picks stay on this device. Once signed in, save your AI Pundit in Settings and pick your teams again."}
        </p>
      )}
      <EmailLinkForm destination={destination} />
    </div>
  );
}
