import { createFileRoute, Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { EmailLinkForm } from "@/components/EmailLinkForm";
import { HapticButton } from "@/components/HapticButton";
import { useAuth } from "@/hooks/use-auth";
import { getWaitlistStatus, joinWaitlist } from "@/lib/api/waitlist.functions";
import { pageSeo } from "@/lib/seo";
import { track } from "@/lib/analytics";

export const Route = createFileRoute("/waitlist")({
  validateSearch: (s: Record<string, unknown>): { join?: boolean } => ({
    join: s.join === 1 || s.join === "1" || s.join === true ? true : undefined,
  }),
  head: () =>
    pageSeo({
      path: "/waitlist",
      title: "Waitlist • Full Time",
      description:
        "Ask for one email when Full Time launches. All six AI Pundits are free during the beta.",
    }),
  component: WaitlistPage,
});

const action =
  "mt-3 min-h-12 w-full bg-foreground px-4 text-[15px] font-semibold text-[var(--ground)] disabled:opacity-60";

function WaitlistPage() {
  const { user, loading } = useAuth();
  const { join } = Route.useSearch();
  return (
    <div className="pt-4 pb-6">
      <div className="eyebrow">Full Time beta</div>
      {loading ? (
        <p role="status" className="mt-3">
          Checking your account…
        </p>
      ) : user ? (
        <Membership key={user.id} owner={user.id} email={user.email} redirect={!!join} />
      ) : (
        <>
          <h1 className="serif mt-3 text-[clamp(36px,9vw,48px)]">Get the launch note.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
            Sign in by email, then confirm you want one message when Full Time launches.
          </p>
          <EmailLinkForm destination="/waitlist?join=1" />
        </>
      )}
      <div className="mt-6 grid grid-cols-2 gap-3 text-[15px] leading-snug text-ink-2">
        <div className="border-t border-[var(--pitch-line)] pt-3">
          <h2 className="mb-1 font-semibold text-foreground">Today</h2>
          All six AI Pundits are free to listen to.
        </div>
        <div className="border-t border-[var(--pitch-line)] pt-3">
          <h2 className="mb-1 font-semibold text-foreground">Before launch</h2>
          We’re checking the match facts, writing and narration.
        </div>
      </div>
      <Link
        to="/"
        className="textlink mt-3 flex min-h-11 items-center justify-center text-[15px]"
      >
        Back to Today
      </Link>
    </div>
  );
}

function Membership({
  owner,
  email,
  redirect,
}: {
  owner: string;
  email?: string;
  redirect: boolean;
}) {
  const cache = useQueryClient();
  const fetchStatus = useServerFn(getWaitlistStatus);
  const doJoin = useServerFn(joinWaitlist);
  const key = ["waitlist", owner];
  const status = useQuery({
    queryKey: key,
    queryFn: async () => {
      const result = await fetchStatus({ signal: AbortSignal.timeout(6_000) });
      if (result.userId !== owner) throw new Error("The active account changed.");
      return result;
    },
    retry: false,
    networkMode: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);

  // The email link restores the account. Only a button activation gives
  // consent to the launch note, including when a saved URL has ?join=1.
  async function confirm() {
    if (lock.current || !status.data || status.data.joined || status.isFetching || status.isError)
      return;
    lock.current = true;
    setBusy(true);
    const source = redirect ? "auth_redirect" : "waitlist_page";
    try {
      const result = await doJoin({ data: { owner, source }, signal: AbortSignal.timeout(8_000) });
      if (!result.joined || result.userId !== owner) throw new Error("Membership unconfirmed.");
      cache.setQueryData(key, result);
      track("waitlist_join", { source });
    } catch {
      setUncertain(true);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  if (status.isFetching)
    return (
      <p className="mt-3" role="status">
        Checking your place…
      </p>
    );
  if (status.isError || !status.data)
    return (
      <>
        <h1 className="serif mt-3 text-[clamp(36px,9vw,48px)]">Get the launch note.</h1>
        <p role="alert" className="mt-3 text-[15px]">
          Couldn’t check whether you’re on the list.
        </p>
        <button type="button" className={action} onClick={() => void status.refetch()}>
          Retry
        </button>
      </>
    );
  if (status.data.joined)
    return (
      <section role="status">
        <h1 className="serif mt-3 text-[clamp(36px,9vw,48px)]">You’re on the list.</h1>
        {status.data.position !== null && (
          <p className="mt-4 text-lg tabular-nums">Your place in line · #{status.data.position}</p>
        )}
        <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
          We’ll send one email when Full Time launches.
        </p>
      </section>
    );
  return (
    <>
      <h1 className="serif mt-3 text-[clamp(36px,9vw,48px)]">Get the launch note.</h1>
      <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
        Send one email to{" "}
        <strong className="break-all text-foreground">{email ?? "my account"}</strong> when Full
        Time launches.
      </p>
      {uncertain && (
        <p role="alert" className="mt-3 text-[15px]">
          Couldn’t confirm your place. You can retry without losing it.
        </p>
      )}
      <HapticButton type="button" onClick={confirm} disabled={busy} className={action}>
        {busy ? "Checking your place…" : uncertain ? "Retry" : "Join the waitlist"}
      </HapticButton>
    </>
  );
}
