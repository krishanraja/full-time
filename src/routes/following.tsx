import { createFileRoute } from "@tanstack/react-router";
import { pageSeo } from "@/lib/seo";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Backdrop } from "../components/Backdrop";
import { FollowButton } from "../components/FollowButton";
import { clubInks } from "../lib/club-colours";
import { useTeamFollows } from "../lib/follow-store";
import { PREMIER_LEAGUE_CLUBS } from "../lib/premier-league";
import { getPremierLeagueClubs } from "../lib/api/feed.functions";

export const Route = createFileRoute("/following")({
  head: () =>
    pageSeo({
      path: "/following",
      title: "Teams • Full Time",
      description:
        "Save the Premier League clubs you care about, and listen to the featured match.",
      noindex: true,
    }),
  component: Following,
});

/**
 * Teams: the twenty Premier League clubs, on one screen.
 *
 * Ruling (Krish, 2026-09-27): Premier League teams only. This page listed
 * 120 clubs from five leagues, from 1. FC Heidenheim to Wolves, above a
 * league list and a dashed paragraph of caveats, and needed three screens of
 * scrolling. Follows saved before the change, including other leagues' clubs
 * and `league:` ids, stay in storage and out of the count.
 */
function Following() {
  const follows = useTeamFollows();
  const followed = new Set(follows.data?.ids);
  const fetchClubs = useServerFn(getPremierLeagueClubs);
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["premier-league-clubs"],
    queryFn: () => fetchClubs({ signal: AbortSignal.timeout(7_000) }),
    retry: false,
    networkMode: "always",
    staleTime: 5 * 60_000,
  });
  const clubs = data?.clubs ?? [];
  const count = clubs.filter((club) => followed.has(`team:${club.id}`)).length;

  const failure = clubs.find((club) => follows.data?.failed["team:" + club.id] !== undefined);
  const saving = clubs.some((club) => follows.data?.pending["team:" + club.id] !== undefined);
  const issue = follows.readFailed || failure;
  const hint = follows.readFailed
    ? "Couldn’t check your saved teams."
    : failure
      ? "Couldn’t confirm " + failure.name + "."
      : !follows.canChange
        ? "Checking your teams…"
        : saving
          ? "Saving your teams…"
          : follows.data?.tabOnly
            ? "This tab only. Storage unavailable."
            : !count
              ? follows.signedIn
                ? "Choose teams for your account. Same match for everyone."
                : "Choose teams on this device. Same match for everyone."
              : follows.signedIn
                ? "Saved to your account. Same match for everyone."
                : "Saved on this device. Same match for everyone.";

  // The first two followed clubs light the top corners, as the match does on Today.
  const lit = clubs.filter((club) => followed.has(`team:${club.id}`)).slice(0, 2);
  const glow = (name: string, x: string) => {
    const inks = clubInks(name);
    return `radial-gradient(75% 42% at ${x} 0%, color-mix(in srgb, ${inks.glow} ${(12 * inks.glowStrength).toFixed(1)}%, transparent), transparent 70%)`;
  };

  return (
    <div className="teams-screen flex min-h-0 flex-1 flex-col">
      {lit.length > 0 && (
        <Backdrop>
          <div
            className="absolute inset-0"
            style={{
              background: [glow(lit[0].name, "0%"), glow((lit[1] ?? lit[0]).name, "100%")].join(
                ",",
              ),
            }}
          />
        </Backdrop>
      )}
      <div className="teams-intro shrink-0 [@media(max-height:440px)]:py-0 [@media(max-height:440px)]:flex [@media(max-height:440px)]:items-center [@media(max-height:440px)]:justify-between [@media(max-height:440px)]:gap-2 pb-[clamp(7px,calc(4.5dvh-17.7px),18px)] pt-[clamp(6px,calc(5.1dvh-22px),18px)]">
        <div className="flex items-baseline justify-between gap-3">
          <p
            className={
              count
                ? "eyebrow [@media(max-height:440px)]:sr-only"
                : "eyebrow [@media(max-height:440px)]:text-xs"
            }
          >
            Premier League
            {data?.previous && data.season
              ? " · " + data.season + "/" + String(data.season + 1).slice(-2)
              : ""}
          </p>
          {count > 0 && (
            <p className="whitespace-nowrap text-[13px] text-ink-2">{count} followed</p>
          )}
        </div>
        <h1 className="serif mt-[clamp(2px,calc(2.8dvh-13.4px),8px)] text-[clamp(30px,calc(8.3dvh-14.4px),50px)] leading-[0.95] tracking-[-0.005em] [@media(max-height:580px)]:sr-only">
          Your teams.
        </h1>
        {!isError && (
          <div
            role="status"
            className="teams-feedback mt-[clamp(4px,calc(2.8dvh-11.4px),10px)] flex min-h-11 items-center justify-between gap-2 text-[clamp(13px,2dvh,15px)] text-ink-2 [@media(max-height:440px)]:mt-0 [@media(max-height:440px)]:min-h-9 [@media(max-height:440px)]:text-xs"
          >
            <p className="text-pretty">{hint}</p>
            {issue && (
              <button
                type="button"
                className="min-h-11 shrink-0 font-semibold text-foreground underline underline-offset-4"
                onClick={() => {
                  if (follows.readFailed) follows.retryRead();
                  else if (failure) follows.choose("team:" + failure.id);
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}
        {clubs.length > 0 && (clubs.length < PREMIER_LEAGUE_CLUBS || data?.previous) && (
          <p className="text-sm text-ink-2">
            {data?.previous ? "Showing last season’s clubs." : "Some clubs are still missing."}
          </p>
        )}
      </div>

      {isError ? (
        <div role="alert" className="rounded-[3px] bg-card p-4 text-sm">
          <p>Teams could not be loaded.</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-2 min-h-11 font-semibold underline"
          >
            Try again
          </button>
        </div>
      ) : !isLoading && clubs.length === 0 ? (
        <div className="rounded-[3px] bg-card p-4 text-sm text-ink-2">
          There’s no league list yet.
          <button
            type="button"
            onClick={() => void refetch()}
            className="ml-2 min-h-11 font-semibold underline"
          >
            Try again
          </button>
        </div>
      ) : (
        <ul
          className="teams-grid grid min-h-[330px] flex-1 grid-cols-4 grid-rows-5 [@media(max-height:440px)]:min-h-[176px] [@media(max-height:440px)]:grid-cols-5 [@media(max-height:440px)]:grid-rows-4 [@media(max-height:440px)]:pb-0 border-t border-[var(--pitch-line)] pb-[clamp(6px,1.4dvh,12px)]"
          aria-label="Premier League teams"
          aria-busy={isLoading}
        >
          {isLoading
            ? Array.from({ length: 20 }, (_, index) => (
                <li key={index} className="border-b border-[var(--pitch-line)] p-1.5">
                  <div className="mx-auto h-full max-h-12 animate-pulse rounded-[2px] bg-white/[0.04]" />
                </li>
              ))
            : clubs.map((club) => (
                <li key={club.id} className="flex border-b border-[var(--pitch-line)]">
                  <FollowButton
                    on={followed.has("team:" + club.id)}
                    pending={follows.data?.pending["team:" + club.id] !== undefined}
                    disabled={!follows.canChange}
                    onChange={() => follows.choose("team:" + club.id)}
                    label={club.name}
                    crest={club.crestUrl}
                  />
                </li>
              ))}
        </ul>
      )}
    </div>
  );
}
