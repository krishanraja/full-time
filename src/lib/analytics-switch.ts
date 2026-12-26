import type { ConsentAnswer } from "./consent";
import { GOOGLE_TAG_ID } from "./google-tag";

/** Holds the two analytics services to the listener's answer on a page where
 *  they may already be running. A no stops them and removes what they stored
 *  on this device. */
export function applyAnalyticsAnswer(answer: ConsentAnswer) {
  const page = window as unknown as {
    posthog?: { opt_out_capturing?: () => void; opt_in_capturing?: () => void };
    [key: `ga-disable-${string}`]: boolean;
  };
  try {
    page[`ga-disable-${GOOGLE_TAG_ID}`] = answer === "no";
    if (answer === "yes") {
      page.posthog?.opt_in_capturing?.();
      return;
    }
    page.posthog?.opt_out_capturing?.();
    for (const key of Object.keys(window.localStorage))
      if (/^(ph_|__ph)/.test(key)) window.localStorage.removeItem(key);
    const names = document.cookie.split(";").map((cookie) => cookie.split("=")[0].trim());
    const host = location.hostname.replace(/^www\./, "");
    for (const name of names.filter((item) => /^(_ga|_gid|_gat|ph_)/.test(item)))
      for (const domain of ["", `;domain=${host}`, `;domain=.${host}`])
        document.cookie = `${name}=;path=/;max-age=0${domain}`;
  } catch {
    // A browser that blocks storage kept nothing to remove.
  }
}
