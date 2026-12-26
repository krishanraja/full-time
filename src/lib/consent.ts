// The listener's answer about analytics, kept on this device. No answer means
// no. Nothing that measures people may run until this reads "yes".
const KEY = "full-time:analytics-consent";
const CHANGED = "full-time:consent-changed";

export type ConsentAnswer = "yes" | "no";

export function analyticsConsent(): ConsentAnswer | null {
  if (typeof window === "undefined") return null;
  try {
    const answer = window.localStorage.getItem(KEY);
    return answer === "yes" || answer === "no" ? answer : null;
  } catch {
    return null;
  }
}

export function answerConsent(answer: ConsentAnswer) {
  try {
    window.localStorage.setItem(KEY, answer);
  } catch {
    // With storage blocked there is no lasting yes, so nothing is measured.
  }
  window.dispatchEvent(new Event(CHANGED));
}

/** Runs now and again whenever the answer changes, here or in another tab. */
export function watchConsent(callback: (answer: ConsentAnswer | null) => void) {
  const report = () => callback(analyticsConsent());
  window.addEventListener(CHANGED, report);
  window.addEventListener("storage", report);
  report();
  return () => {
    window.removeEventListener(CHANGED, report);
    window.removeEventListener("storage", report);
  };
}
