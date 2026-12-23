import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { createPortal, getEntitlement } from "@/lib/api/billing.functions";
import { checkedPortalUrl } from "@/lib/billing-security";

// Never infer a free plan from a failed read. The customer and subscription
// ids remain on the server, and a portal URL is never cached in this hook.
export function useEntitlement(owner?: string) {
  const fetchStatus = useServerFn(getEntitlement);
  const open = useServerFn(createPortal);
  const request = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const [issue, setIssue] = useState("");
  const status = useQuery({
    queryKey: ["entitlement", owner],
    queryFn: async () => {
      const result = await fetchStatus({ signal: AbortSignal.timeout(6_000) });
      if (result.userId !== owner) throw new Error("The active account changed.");
      return result;
    },
    enabled: !!owner,
    retry: false,
    networkMode: "always",
    gcTime: 0,
  });
  useEffect(() => {
    setOpening(false);
    setIssue("");
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [owner]);

  const entitlement = owner && !status.isError ? status.data : undefined;
  async function manage() {
    if (!owner || !entitlement?.canManage || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setIssue("");
    setOpening(true);
    const timer = window.setTimeout(() => controller.abort(), 12_000);
    try {
      const { url } = await open({ data: { owner }, signal: controller.signal });
      if (!controller.signal.aborted && request.current === controller)
        window.location.assign(checkedPortalUrl(url));
    } catch {
      if (request.current === controller) setIssue("Couldn’t open billing. Try again.");
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setOpening(false);
      }
    }
  }

  return {
    entitlement,
    loading: !!owner && status.isLoading,
    lookupFailed: !!owner && status.isError,
    retry: () => void status.refetch(),
    opening,
    manage,
    issue,
  };
}
