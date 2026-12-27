import { useHydrated } from "@tanstack/react-router";
import { Copy, Share2 } from "lucide-react";
import { useState } from "react";
import { HapticButton } from "./HapticButton";

type Props = { path: string; label: string; title: string; context: string };

export function ShareLink({ path, label, title, context }: Props) {
  const ready = useHydrated();
  const canShare = ready && typeof navigator.share === "function";
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  async function share() {
    // Share only a route chosen by the page. Never propagate auth codes,
    // unrelated query parameters or the visitor's search.
    const url = new URL(path, location.origin);
    if (url.origin !== location.origin) return;
    const link = url.toString();
    setCopied(false);
    setManual("");
    try {
      if (canShare) await navigator.share({ title, url: link });
      else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setManual(link);
    }
  }
  const Icon = canShare ? Share2 : Copy;
  return (
    <div className="mt-3">
      <HapticButton
        type="button"
        hapticPattern="soft"
        disabled={!ready}
        className="inline-flex min-h-11 items-center gap-2 text-[15px] font-semibold text-ink-2 hover:text-foreground disabled:opacity-50"
        onClick={() => void share()}
      >
        <Icon aria-hidden className="size-4" />
        {canShare ? label : "Copy link"}
        <span className="sr-only"> for {context}</span>
      </HapticButton>
      <span role="status" className="ml-3 text-[15px] text-ink-2">
        {copied ? "Link copied" : manual ? "Select and copy the link below." : ""}
      </span>
      {manual && (
        <input
          readOnly
          className="min-h-11 w-full border-b border-[var(--pitch-line)] text-[15px]"
          aria-label="Link to copy"
          onFocus={(event) => event.target.select()}
          value={manual}
        />
      )}
    </div>
  );
}
