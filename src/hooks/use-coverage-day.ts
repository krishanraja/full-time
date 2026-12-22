import { useLayoutEffect, useState } from "react";
import { currentCoverageDate, londonDayBounds, londonDate } from "@/lib/london-date";

// No "current" label until the device has checked the London day. A
// visibility change also covers suspended tabs and long phone sleeps.
export function useCoverageDay() {
  const [due, setDue] = useState<string | null>(null);
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setDue(currentCoverageDate(now));
      const midnight = londonDayBounds(londonDate(now)).end;
      timer = setTimeout(refresh, midnight.getTime() - now.getTime() + 100);
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return due;
}
