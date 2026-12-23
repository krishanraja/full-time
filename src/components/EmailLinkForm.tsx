import { Link } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { hasClientSupabaseConfig } from "@/lib/supabase-availability";
import { HapticButton } from "./HapticButton";

type Destination =
  "/settings" | "/archive" | "/waitlist" | "/waitlist?join=1" | "/pro" | "/" | "/following";
const unconfirmed = "Couldn’t confirm the email. Check your inbox before you try again.";

export function EmailLinkForm({ destination }: { destination: Destination }) {
  const id = useId();
  const entry = useRef<HTMLInputElement>(null);
  const message = useRef<HTMLHeadingElement>(null);
  const locked = useRef(false);
  const [available, setAvailable] = useState<boolean>();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => setAvailable(hasClientSupabaseConfig()), []);
  useEffect(() => {
    if (sent) message.current?.focus();
  }, [sent]);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!available || locked.current) return;
    locked.current = true;
    setBusy(true);
    setIssue("");
    let timer: number | undefined;
    let submitted = false;
    try {
      const address = email.trim();
      const deadline = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("Timeout")), 12_000);
      });
      const { supabase } = await Promise.race([import("@/integrations/supabase/client"), deadline]);
      if (!entry.current) return;
      submitted = true;
      const { error } = await Promise.race([
        supabase.auth.signInWithOtp({
          email: address,
          options: { emailRedirectTo: window.location.origin + destination },
        }),
        deadline,
      ]);
      if (error) {
        setIssue(
          error.status === 429
            ? "Too many requests. Wait a minute before trying again."
            : error.code === "email_address_invalid"
              ? "Check the email address and try again."
              : unconfirmed,
        );
        return;
      }
      setEmail(address);
      setSent(true);
    } catch {
      setIssue(submitted ? unconfirmed : "Couldn’t load sign-in. Check your connection and retry.");
    } finally {
      window.clearTimeout(timer);
      setBusy(false);
      locked.current = false;
    }
  }

  if (available === false) {
    return (
      <div
        role="status"
        className="mt-6 rounded-[3px] bg-card p-4 text-[15px] leading-relaxed text-ink-2"
      >
        Sign-in is unavailable in this browser. You can still listen without an account.
        <Link
          to="/"
          className="mt-1 flex min-h-11 items-center font-semibold text-foreground underline underline-offset-4"
        >
          Back to Today
        </Link>
      </div>
    );
  }

  if (sent) {
    return (
      <section className="mt-6 rounded-[3px] border border-[var(--pitch-line)] bg-card p-5 text-[15px] leading-relaxed text-ink-2">
        <h2 ref={message} tabIndex={-1} className="serif text-[28px] leading-tight text-foreground">
          Check your inbox.
        </h2>
        <p role="status" className="mt-2">
          Open the sign-in link we sent to{" "}
          <strong className="break-all text-foreground">{email}</strong>.
          {destination === "/waitlist?join=1" ? " Then confirm you want the launch email." : ""}
        </p>
        <button
          type="button"
          onClick={() => {
            setSent(false);
            requestAnimationFrame(() => {
              entry.current?.focus();
              entry.current?.select();
            });
          }}
          className="mt-2 min-h-11 font-semibold text-foreground underline underline-offset-4"
        >
          Change email
        </button>
      </section>
    );
  }
  return (
    <form onSubmit={send} className="mt-6 flex flex-col gap-3" aria-busy={busy}>
      <label htmlFor={id} className="text-sm font-semibold">
        Email address
      </label>
      <input
        ref={entry}
        type="email"
        id={id}
        name="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={254}
        placeholder="you@example.com"
        readOnly={busy}
        value={email}
        aria-describedby={issue ? id + "-error" : undefined}
        onChange={(e) => {
          setEmail(e.target.value);
          setIssue("");
        }}
        className="min-h-12 rounded-[3px] border border-[var(--pitch-line)] bg-card px-4 text-base placeholder:text-ink-3 focus:border-foreground"
      />
      {issue && (
        <p role="alert" id={id + "-error"} className="text-sm text-foreground">
          {issue}
        </p>
      )}
      <HapticButton
        type="submit"
        disabled={busy || !available}
        className="min-h-12 rounded-[3px] bg-foreground px-5 text-[15px] font-semibold text-[var(--ground-2)] disabled:opacity-60"
      >
        {busy ? "Sending…" : "Email me a sign-in link"}
      </HapticButton>
    </form>
  );
}
