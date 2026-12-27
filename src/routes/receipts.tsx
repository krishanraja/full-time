import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ShareLink } from "@/components/ShareLink";
import { useEffect, useMemo, useRef, useState } from "react";
import { PairBlocks } from "@/components/MatchSplit";
import { curly } from "@/lib/utils";
import { PERSONALITIES, type PersonalityId } from "@/components/PersonalitySelector";
import { PunditCover } from "@/components/PunditCover";
import { coverageDateShortLabel, londonDate, londonTimeLabel } from "@/lib/london-date";
import { devicePundit, validPundit } from "@/lib/pundit-preference";
import {
  RECEIPT_PAGE_SIZE,
  publicReceipt,
  receiptId,
  type PublicReceipt,
} from "@/lib/public-receipt";
import { pageSeo } from "@/lib/seo";

type ReceiptSearch = { pundit?: string; receipt?: string };

export const Route = createFileRoute("/receipts")({
  validateSearch: (search: Record<string, unknown>): ReceiptSearch => ({
    pundit: search.pundit === undefined ? undefined : String(search.pundit),
    receipt: search.receipt === undefined ? undefined : String(search.receipt),
  }),
  head: () =>
    pageSeo({
      path: "/receipts",
      title: "AI Pundit match calls – Full Time",
      description: "See the call an AI Pundit made before kickoff and how it held up at full time.",
      noindex: true,
    }),
  component: Receipts,
});

function matchDay(stamp: string) {
  const date = londonDate(new Date(stamp));
  return `${coverageDateShortLabel(date)} ${date.slice(0, 4)}`;
}

function Result({ item }: { item: PublicReceipt }) {
  const title = `match-${item.id}`;
  return (
    <article
      aria-labelledby={title}
      id={`call-${item.id}`}
      tabIndex={-1}
      className="border-t border-[var(--pitch-line)] pb-4 pt-6 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center gap-x-3 text-[15px] text-ink-2">
        <PairBlocks homeTeam={item.home} awayTeam={item.away} />
        <time dateTime={item.kickoff_at} className="mr-auto">
          {matchDay(item.kickoff_at)}
        </time>
        <strong className={item.status === "wrong" ? "text-[#ff998a]" : "text-foreground"}>
          {{ correct: "Right", partly_correct: "Partly right", wrong: "Wrong" }[item.status]}
        </strong>
      </div>
      <h2 id={title} className="serif mt-3 text-[clamp(28px,6vw,40px)] [overflow-wrap:anywhere]">
        {curly(item.home)}{" "}
        <span className="whitespace-nowrap">
          {item.homeScore}–{item.awayScore}
        </span>{" "}
        {curly(item.away)}
      </h2>
      <div className="mt-5 max-w-prose text-[17px] leading-[1.45]">
        <h3 className="text-[15px] font-semibold">Before kickoff</h3>
        <p className="mt-1">{item.call}</p>
        <h3 className="mt-4 text-[15px] font-semibold">At full time</h3>
        <p className="mt-1">
          {item.observation} {item.verdict}
        </p>
      </div>
      <details className="mt-2 text-[15px] text-ink-2">
        <summary className="cursor-pointer py-3">When was it recorded?</summary>
        <p>
          Full Time locked this call on{" "}
          <time dateTime={item.locked_at}>
            {matchDay(item.locked_at)} at {londonTimeLabel(item.locked_at)}
          </time>
          . Kickoff was{" "}
          <time dateTime={item.kickoff_at}>
            {matchDay(item.kickoff_at)} at {londonTimeLabel(item.kickoff_at)}
          </time>
          . Both times are in London.
        </p>
      </details>
      <ShareLink
        path={`/receipts?pundit=${item.pundit_id}&receipt=${item.id}`}
        label="Share result"
        title={`${item.home} v ${item.away} · Full Time`}
        context={`${item.home} v ${item.away}, ${matchDay(item.kickoff_at)}`}
      />
    </article>
  );
}

async function readResults(
  pundit: PersonalityId,
  receipt: string | undefined,
  offset: number,
  signal: AbortSignal,
) {
  const search = new URLSearchParams(receipt ? { receipt } : { offset: String(offset) });
  const response = await fetch(`/api/public/pundits/${pundit}/receipts?${search}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Results unavailable.");
  const items = publicReceipt
    .array()
    .max(receipt ? 1 : RECEIPT_PAGE_SIZE)
    .parse(await response.json());
  if (items.some((item) => item.pundit_id !== pundit || (receipt && item.id !== receipt)))
    throw new Error("Mismatched result.");
  return {
    items,
    withheld: response.headers.get("X-Results-Withheld") === "true",
    next:
      !receipt && response.headers.get("X-Results-More") === "true"
        ? offset + RECEIPT_PAGE_SIZE
        : undefined,
  };
}

function Receipts() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [saved, setSaved] = useState<PersonalityId>();
  useEffect(() => setSaved(devicePundit() ?? "zen"), []);
  const requested = validPundit(search.pundit);
  const receipt = search.receipt?.toLowerCase();
  const invalid =
    (search.pundit !== undefined && !requested) ||
    (receipt !== undefined && (!requested || !receiptId.safeParse(receipt).success));
  const pundit = requested ?? saved ?? "zen";
  const selected = PERSONALITIES.find((p) => p.id === pundit)!;
  const query = useInfiniteQuery({
    queryKey: ["settled-results", pundit, receipt ?? "list"],
    initialPageParam: 0,
    enabled: !invalid && !!(requested || saved),
    queryFn: ({ pageParam, signal }) => readResults(pundit, receipt, pageParam, signal),
    getNextPageParam: (page) => page.next,
    retry: false,
    networkMode: "always",
    staleTime: 0,
  });
  const pages = query.data?.pages;
  const rows = useMemo(
    () => [...new Map(pages?.flatMap((p) => p.items).map((item) => [item.id, item])).values()],
    [pages],
  );
  // As earlier results are inserted above the More button, leave a
  // keyboard reader at the first newly added match, not past the list.
  const nextFocus = useRef<{
    trigger: HTMLButtonElement;
    index: number;
    pundit: PersonalityId;
  } | null>(null);
  function earlier(trigger: HTMLButtonElement) {
    if (query.isFetching) return;
    nextFocus.current = { trigger, index: rows.length, pundit };
    void query.fetchNextPage();
  }
  useEffect(() => {
    const queued = nextFocus.current;
    if (!queued || query.isFetching) return;
    nextFocus.current = null;
    const item = rows[queued.index];
    if (
      !item ||
      queued.pundit !== pundit ||
      (document.activeElement !== queued.trigger && document.activeElement !== document.body)
    )
      return;
    const target = document.getElementById(`call-${item.id}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, [pundit, query.isFetching, rows]);
  const withheld = pages?.some((page) => page.withheld);
  const pending = !invalid && query.isPending;
  const failed = !invalid && query.isError;
  const missing = invalid || (!failed && !pending && receipt !== undefined && !rows.length);
  const showResults = !missing && (!failed || query.isFetchNextPageError) && rows.length > 0;

  return (
    <div className="grid min-w-0 gap-x-12 pb-4 pt-6 md:grid-cols-[minmax(0,0.78fr)_minmax(0,1.22fr)] md:pt-12">
      <div className="min-w-0 pb-6 md:sticky md:top-6 md:self-start">
        <div className="eyebrow">Premier League, AI Pundits</div>
        <h1 className="serif mt-3 text-[clamp(40px,8vw,64px)]">
          {showResults ? "How did they do?" : "Match calls"}
        </h1>
        {!missing && (
          <div className="mt-5 flex items-center gap-3">
            <span className="relative h-14 w-11 shrink-0 overflow-hidden">
              <PunditCover seed="receipts" punditId={pundit} />
            </span>
            {receipt ? (
              <h2 className="serif text-[28px]">{selected.name}</h2>
            ) : (
              <span className="relative min-w-0 flex-1">
                <select
                  aria-label="AI Pundit"
                  className="min-h-11 w-full appearance-none border border-[var(--pitch-line)] bg-card pl-3 pr-11 text-base text-foreground"
                  value={pundit}
                  onChange={(event) =>
                    void navigate({ to: "/receipts", search: { pundit: event.target.value } })
                  }
                >
                  {PERSONALITIES.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  className="pointer-events-none absolute right-3 top-1/2 size-5 -translate-y-1/2"
                  aria-hidden
                />
              </span>
            )}
          </div>
        )}
        {showResults && (
          <p className="mt-5 max-w-[36ch] text-[15px] leading-relaxed text-ink-2">
            Each call has two parts. Did the result go their way? Did the match unfold as they
            expected?
          </p>
        )}
      </div>
      <div aria-busy={pending || query.isFetchingNextPage} className="min-w-0">
        {pending && (
          <p role="status" className="py-5 text-ink-2">
            Checking results…
          </p>
        )}
        {missing && (
          <p role="status" className="serif py-2 text-[32px]">
            This call isn’t available
          </p>
        )}
        {!pending && !failed && !missing && !showResults && (
          <div role="status" className="pb-5">
            <h2 className="serif text-[32px]">
              {withheld ? "Results are still being checked" : "No settled calls yet"}
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-ink-2">
              A call appears here once the match is over and we can check it against the result and
              the match stats.
            </p>
          </div>
        )}
        {showResults && rows.map((item) => <Result key={item.id} item={item} />)}
        {showResults && withheld && (
          <p className="py-4 text-[15px] text-ink-2">Some results still need checking.</p>
        )}
        {failed ? (
          <div role="alert">
            <h2 className="serif text-[32px]">
              {query.isFetchNextPageError
                ? "We couldn’t load earlier results"
                : "We couldn’t load the results"}
            </h2>
            <button
              type="button"
              className="textlink mt-2 min-h-11"
              onClick={(event) => {
                if (query.isFetchNextPageError) earlier(event.currentTarget);
                else void query.refetch();
              }}
            >
              Try again
            </button>
          </div>
        ) : (
          query.hasNextPage &&
          !missing && (
            <button
              type="button"
              aria-disabled={query.isFetchingNextPage}
              onClick={(event) => earlier(event.currentTarget)}
              className="textlink min-h-11 text-[15px]"
            >
              {query.isFetchingNextPage ? "Loading…" : "Show earlier results"}
            </button>
          )
        )}
        {(receipt !== undefined || invalid) && (
          <Link
            to="/receipts"
            search={{ pundit: requested ?? "zen" }}
            className="textlink inline-flex min-h-11 items-center text-[15px]"
          >
            All match calls
          </Link>
        )}
        {!showResults && (
          <Link to="/" className="textlink flex min-h-11 items-center text-[15px]">
            Back to Today
          </Link>
        )}
      </div>
    </div>
  );
}
