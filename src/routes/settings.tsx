import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight, Mail, X } from "lucide-react";
import { PERSONALITIES, type PersonalityId } from "@/components/PersonalitySelector";
import { HapticButton } from "@/components/HapticButton";
import { PunditCover } from "@/components/PunditCover";
import { CompanyNote } from "@/components/CompanyNote";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { useAuth } from "@/hooks/use-auth";
import { useEntitlement } from "@/hooks/use-entitlement";
import { usePunditPreference } from "@/hooks/use-pundit-preference";
import type { PunditPreference } from "@/lib/pundit-preference";
import { FEEDBACK_MAILTO } from "@/lib/feedback";
import { pageSeo } from "@/lib/seo";
import { cn } from "@/lib/utils";
import { readRecap, subscribeToPush, unsubscribeFromPush, type Recap } from "@/lib/push-client";

export const Route = createFileRoute("/settings")({
  head: () =>
    pageSeo({
      path: "/settings",
      title: "Settings - Full Time",
      description: "Choose your Full Time AI Pundit and manage optional account preferences.",
      noindex: true,
    }),
  component: Settings,
});

/** A stable seed so the Settings avatars do not change between visits. */
const SETTINGS_SEED = "settings";

const row = "settings-row flex w-full items-center justify-between gap-3 text-left";
const action =
  "min-h-11 min-w-11 shrink-0 px-1 text-[13px] font-medium text-ink-2 underline underline-offset-4 disabled:opacity-60";
const rowLabel = "text-[11.5px] font-semibold tracking-[0.06em] text-ink-2";

function PunditRow({
  ready,
  active,
  sync,
  onChoose,
}: {
  ready: boolean;
  active: PersonalityId;
  sync?: PunditPreference["sync"];
  onChoose: (id: PersonalityId) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = PERSONALITIES.find((item) => item.id === active)!;
  const canSave = sync === "unset";
  const label = canSave
    ? "AI Pundit · Save to account"
    : sync === "saving"
      ? "AI Pundit · Saving…"
      : sync === "saved"
        ? "AI Pundit · Saved"
        : "Your AI Pundit";
  return (
    <Drawer open={open} onOpenChange={setOpen} shouldScaleBackground={false}>
      <DrawerTrigger asChild>
        <HapticButton
          hapticPattern="soft"
          className={row}
          disabled={!ready}
          aria-label={
            ready
              ? `Change AI Pundit. ${selected.name} is selected. ${label}`
              : "Loading your AI Pundit"
          }
        >
          <span className="flex min-w-0 items-center gap-3">
            <span className="settings-cover relative h-12 w-10 shrink-0">
              {ready && <PunditCover punditId={active} seed={SETTINGS_SEED} />}
            </span>
            <span className="min-w-0">
              <span className={cn(rowLabel, "block")} role="status">
                {label}
              </span>
              <span className="serif mt-0.5 block text-[19px] leading-tight">
                {ready ? selected.name : "Loading…"}
              </span>
            </span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </HapticButton>
      </DrawerTrigger>
      <DrawerContent className="mx-auto max-h-[88dvh] max-w-[560px] rounded-t-[10px] border-[var(--pitch-line)] bg-card px-[16px] pb-[max(18px,env(safe-area-inset-bottom))]">
        <DrawerHeader className="grid shrink-0 grid-cols-[minmax(0,1fr)_44px] items-start gap-[12px] px-0 pb-[12px] pt-[16px] text-left [@media(max-height:440px)]:py-[6px]">
          <div>
            <DrawerTitle className="serif text-[28px] font-normal leading-tight">
              Pick your AI Pundit
            </DrawerTitle>
            <DrawerDescription className="mt-1 text-[13px]">
              {canSave
                ? "Choose a name to save it to your account. You can keep the current pick."
                : "Each AI Pundit takes a different angle on the same match."}
            </DrawerDescription>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="grid h-[44px] w-[44px] place-items-center rounded-full border border-[var(--pitch-line)]"
            aria-label="Close AI Pundit picker"
          >
            <X className="h-4 w-4" />
          </button>
        </DrawerHeader>
        {/* Scrolls inside the sheet when six rows do not fit (a short phone
            or zoom), so the last AI Pundits stay reachable. */}
        <div
          data-vaul-no-drag=""
          className="grid min-h-0 auto-rows-max gap-[6px] overflow-y-auto overscroll-contain"
          role="group"
          aria-label="AI Pundits"
        >
          {PERSONALITIES.map((item) => {
            const checked = item.id === active;
            return (
              <HapticButton
                key={item.id}
                hapticPattern="soft"
                aria-pressed={checked}
                onClick={() => {
                  setOpen(false);
                  if (!checked || canSave) onChoose(item.id);
                }}
                className={cn(
                  "grid min-h-[58px] w-full grid-cols-[40px_minmax(0,1fr)_22px] items-center gap-x-[12px] rounded-[3px] border px-[12px] py-[6px] text-left [overflow-wrap:anywhere]",
                  checked
                    ? "border-foreground bg-[var(--ground-2)]"
                    : "border-[var(--pitch-line)] bg-[var(--ground)]",
                )}
              >
                <span className="relative h-[48px] w-[40px]">
                  <PunditCover punditId={item.id} seed={SETTINGS_SEED} />
                </span>
                <span className="min-w-0">
                  <strong className="serif block text-[1.125rem] font-normal leading-tight">
                    {item.name}
                  </strong>
                  <small className="mt-0.5 block text-xs text-muted-foreground">
                    {checked && canSave ? "Save to your account" : item.tag}
                  </small>
                </span>
                <span
                  className={cn(
                    "grid h-[21px] w-[21px] place-items-center rounded-full border",
                    checked
                      ? "border-foreground bg-foreground text-[var(--ground-2)]"
                      : "border-[rgb(241_233_218/30%)]",
                  )}
                  aria-hidden
                >
                  {checked && <Check className="h-[12px] w-[12px]" strokeWidth={3} />}
                </span>
              </HapticButton>
            );
          })}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function RecapRow({ owner }: { owner?: string }) {
  const [state, setState] = useState<Recap>();
  const [attempt, setAttempt] = useState(0);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    if (!owner) return;
    let here = true;
    const timer = window.setTimeout(() => {
      if (here) setIssue("Couldn’t check this device.");
    }, 6_000);
    void readRecap(owner)
      .then(
        (result) => {
          if (here) {
            setState(result);
            setIssue("");
          }
        },
        () => {
          if (here) setIssue("Couldn’t check this device.");
        },
      )
      .finally(() => window.clearTimeout(timer));
    return () => {
      here = false;
      window.clearTimeout(timer);
    };
  }, [owner, attempt]);

  async function change() {
    if (lock.current || !owner) return;
    setIssue("");
    if (!state) {
      setAttempt(attempt + 1);
      return;
    }
    lock.current = true;
    setBusy(true);
    try {
      if (state.subscribed && state.subscription) {
        await unsubscribeFromPush(owner, state.subscription);
        setState({ key: state.key, subscription: null, subscribed: false });
      } else if (state.key) {
        setState(await subscribeToPush(owner, state.key));
      }
    } catch {
      setIssue("Couldn’t confirm the change.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const on = !!state?.subscribed;
  const label =
    issue ||
    (!state && owner
      ? "Checking this device…"
      : busy
        ? "Saving…"
        : !state?.key
          ? on
            ? "Paused · saved on this device"
            : "Currently unavailable"
          : on
            ? "On for this device"
            : "Off for this device");
  return (
    <div className={row}>
      <span>
        <span className={cn(rowLabel, "block")} role={issue ? "alert" : "status"}>
          {label}
        </span>
        <span className="serif mt-0.5 block text-[19px] leading-tight">Morning recap</span>
      </span>
      {issue ? (
        <button type="button" className={action} onClick={change} aria-label="Retry morning recap">
          Retry
        </button>
      ) : on && !state?.key ? (
        <button
          type="button"
          className={action}
          onClick={change}
          disabled={busy}
          aria-label="Turn off morning recap"
        >
          Turn off
        </button>
      ) : (
        <HapticButton
          type="button"
          onClick={change}
          disabled={!state?.key || busy}
          aria-pressed={on}
          aria-label="Morning recap notification"
          className="recap-switch flex min-h-11 w-12 shrink-0 items-center disabled:opacity-50"
        >
          <span
            className={cn(
              "relative block h-7 w-full rounded-full",
              on ? "bg-foreground" : "bg-white/20",
            )}
          >
            <span
              className={cn(
                "absolute left-0 top-0.5 h-6 w-6 rounded-full shadow motion-safe:transition-transform",
                on ? "translate-x-[22px] bg-[var(--ground-2)]" : "translate-x-0.5 bg-foreground",
              )}
            />
          </span>
        </HapticButton>
      )}
    </div>
  );
}

function Settings() {
  const auth = useAuth();
  const { user } = auth;
  const preference = usePunditPreference(auth);
  const billing = useEntitlement(user?.id);
  const [leaving, setLeaving] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);

  async function signOut() {
    if (!user || lock.current) return;
    lock.current = true;
    setLeaving(true);
    setMessage("");
    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const { error } = await supabase.auth.signOut();
      if (error) {
        const current = await supabase.auth.getSession();
        setMessage(
          !current.error && !current.data.session
            ? "Signed out on this device. Other sessions couldn’t be confirmed."
            : "Couldn’t sign out. Try again.",
        );
      }
    } catch {
      setMessage("Couldn’t confirm sign-out. Check your account and try again.");
    } finally {
      setLeaving(false);
      lock.current = false;
    }
  }

  return (
    <div className="settings-screen flex min-h-0 flex-1 flex-col">
      <div className="settings-body">
        <h1 className="settings-heading serif leading-[0.95]">Settings</h1>
        <div className="settings-card divide-y divide-[var(--pitch-line)] rounded-[3px] bg-card shadow-[inset_0_0_0_1px_rgba(241,233,218,0.06)]">
          <PunditRow
            ready={preference.ready}
            active={preference.choice}
            sync={preference.sync}
            onChoose={preference.choose}
          />
          {preference.issue && (
            <div role="status" className={cn(row, "text-sm text-ink-2")}>
              {preference.issue}
              <button type="button" onClick={preference.retry} className={action}>
                Retry
              </button>
            </div>
          )}
          {auth.loading || auth.error ? (
            <div className={cn(row, "text-sm text-ink-2")} role="status">
              {auth.error || "Checking your account…"}
              {auth.linkFailed && (
                <Link
                  to="/auth"
                  search={{ redirect: "/settings", link: "failed" }}
                  className={cn(action, "inline-flex items-center")}
                >
                  Sign in again
                </Link>
              )}
            </div>
          ) : user ? (
            <div className={row}>
              <span className="min-w-0">
                <span className={cn(rowLabel, "block")}>Signed in</span>
                <span className="mt-0.5 block break-all text-sm font-semibold tracking-tight">
                  {user.email}
                </span>
              </span>
              <HapticButton
                hapticPattern="soft"
                onClick={signOut}
                disabled={leaving}
                className={action}
              >
                {leaving ? "Signing out…" : "Sign out"}
              </HapticButton>
            </div>
          ) : (
            <Link to="/auth" className={row}>
              <span>
                <span className={cn(rowLabel, "block")}>Account</span>
                <span className="serif mt-0.5 block text-[19px] leading-tight">
                  Sign in by email
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          )}
          {message && (
            <p role="status" className="px-4 py-2 text-sm">
              {message}
            </p>
          )}
          <RecapRow key={user?.id ?? "device"} owner={user?.id} />
          <a href={FEEDBACK_MAILTO} className={cn(row, "settings-feedback")}>
            <span>
              <span className={cn(rowLabel, "block")}>By email</span>
              <span className="serif mt-0.5 block text-[19px] leading-tight">Send feedback</span>
            </span>
            <Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </a>
          {billing.lookupFailed ? (
            <div className={cn(row, "text-sm")} role="alert">
              Couldn’t check billing.
              <button type="button" className={action} onClick={billing.retry}>
                Retry
              </button>
            </div>
          ) : billing.entitlement?.canManage ? (
            <div className={row}>
              <span>
                <span className={cn(rowLabel, "block")}>
                  {billing.entitlement.isPro ? "Existing Pro account" : "Existing account"}
                </span>
                <span className="serif mt-0.5 block text-[19px] leading-tight">Billing</span>
              </span>
              <HapticButton
                hapticPattern="soft"
                onClick={billing.manage}
                disabled={billing.opening}
                className={action}
              >
                {billing.opening ? "Opening…" : "Manage billing"}
              </HapticButton>
            </div>
          ) : null}
          {billing.issue && (
            <p role="alert" className="px-4 py-2 text-sm">
              {billing.issue}
            </p>
          )}
        </div>

        <section className="settings-note text-ink-2">
          <div className="settings-legal flex flex-wrap items-center justify-between gap-x-2">
            <h2 className="eyebrow">How Full Time works</h2>
            <div className="flex gap-3 text-[13px]">
              <Link
                to="/legal/privacy"
                className="inline-flex min-h-11 items-center hover:text-foreground"
              >
                Privacy
              </Link>
              <Link
                to="/legal/terms"
                className="inline-flex min-h-11 min-w-11 items-center hover:text-foreground"
              >
                Terms
              </Link>
            </div>
          </div>
          <p>
            AI Pundits write every show from checked match data. The voices are synthetic. We use no
            copyrighted broadcast audio. Mistakes can slip through.
          </p>
          <CompanyNote className="mt-1.5" />
          <a
            className="settings-side-feedback hidden min-h-11 items-center gap-2 font-semibold text-foreground underline underline-offset-4"
            href={FEEDBACK_MAILTO}
          >
            <Mail className="h-4 w-4" aria-hidden /> Send feedback
          </a>
        </section>
      </div>
    </div>
  );
}
