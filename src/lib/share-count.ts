// Counts new listeners who came from a link a fan shared (docs/29-share-count.md).
// Two things must both be true before anything is sent or stored: the switch
// below is set, and this listener has said yes. Both start as no.
import type { Episode } from "@/data/mockEpisodes";
import { analyticsConsent, watchConsent } from "./consent";
import { isPreviewAudio } from "./playback-evidence";

const LISTENER_KEY = "full-time:share-listener";
const ENDPOINT = "/api/public/share-count";

/** The switch: the first London day counting runs, as YYYY-MM-DD. Blank is off. */
export function shareCountingSince(): string | null {
  const since = import.meta.env.VITE_SHARE_COUNTING_SINCE;
  return typeof since === "string" && /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : null;
}

/** Runs in the page head before the analytics tags. It keeps the share token in
 *  memory and takes it out of the address, so no outside service receives it. */
export const SHARE_ARRIVAL_INIT = `(function(){try{
  var u=new URL(location.href),s=u.searchParams.get('s');
  window.__ftArrival={token:s,creative:u.searchParams.get('utm_content')};
  if(s!==null){u.searchParams.delete('s');history.replaceState(history.state,'',u.pathname+u.search+u.hash);}
}catch(_){}})();`;

type Arrival = { token: string | null; creative: string | null };

function listenerId(): string | null {
  try {
    const saved = window.localStorage.getItem(LISTENER_KEY);
    if (saved) return saved;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(LISTENER_KEY, fresh);
    return window.localStorage.getItem(LISTENER_KEY) === fresh ? fresh : null;
  } catch {
    return null;
  }
}

async function send(body: Record<string, unknown>): Promise<Response | null> {
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true,
      signal: AbortSignal.timeout(8000),
    });
    return response.ok ? response : null;
  } catch {
    // Counting must never disturb a listener.
    return null;
  }
}

let visit: Promise<unknown> | null = null;

/** Starts counting on this page. `onComplete` is the player's own end-of-show signal. */
export function startShareCount(onComplete: (callback: (ep: Episode) => void) => () => void) {
  if (!shareCountingSince()) return () => {};
  const stopConsent = watchConsent((answer) => {
    if (answer !== "yes") {
      visit = null;
      try {
        window.localStorage.removeItem(LISTENER_KEY);
      } catch {
        // Storage is blocked, so no id was kept.
      }
      return;
    }
    if (visit) return;
    const listener = listenerId();
    if (!listener) return;
    const arrival = (window as unknown as { __ftArrival?: Arrival }).__ftArrival;
    visit = send({
      action: "visit",
      listener,
      token: arrival?.token ?? undefined,
      creative: arrival?.creative ?? undefined,
    });
  });
  const stopComplete = onComplete((ep) => {
    if (ep.format !== "daily" || !ep.audioUrl || isPreviewAudio(ep.audioUrl)) return;
    if (analyticsConsent() !== "yes" || !visit) return;
    const listener = listenerId();
    if (listener) void visit.then(() => send({ action: "finish", listener, variant: ep.id }));
  });
  return () => {
    stopConsent();
    stopComplete();
  };
}

export type SharedShow = {
  drop: string;
  pundit: string;
  asset: "show" | "clip" | "card";
  app?: string;
};

/** The address to share for a show. It carries a token only when counting is on
 *  and the sharer has said yes. Otherwise, or on any failure, it is plain. */
export async function shareShowPath({ drop, pundit, asset, app }: SharedShow): Promise<string> {
  const query = new URLSearchParams({ drop, pundit });
  if (shareCountingSince() && analyticsConsent() === "yes") {
    const listener = listenerId();
    const response = listener
      ? await send({ action: "share", listener, drop, pundit, asset, app })
      : null;
    const token = await response?.json().then(
      (body: { token?: unknown }) => body.token,
      () => null,
    );
    if (typeof token === "string") query.set("s", token);
  }
  return `/?${query}`;
}
