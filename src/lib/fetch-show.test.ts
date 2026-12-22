import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { todayFixture } from "@/fixtures/today";
import type { PublicToday } from "./api/editorial-public.server";
import { fetchShow, forgetWithdrawn } from "./fetch-show";
import { showFrom } from "./today-show-model";

const recording = todayFixture("zen");
const drop = recording.latest!.variant.drop_id;

describe("checking an open recording", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    [503, { code: "variant_unavailable" }],
    [404, { error: "Page missing" }],
    [404, "Gateway unavailable"],
    [200, { state: "unavailable" }],
  ] as const)("does not stop audio on inconclusive HTTP %s %j", async (status, result) => {
    const response =
      typeof result === "string"
        ? new Response(result, { status })
        : Response.json(result, { status });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    await expect(fetchShow(drop, "zen", new AbortController().signal)).rejects.toThrow();
  });

  it("rechecks the precise take and accepts an explicit withdrawal", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json({ code: "variant_unavailable" }, { status: 404 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(fetchShow(drop, "zen", new AbortController().signal)).resolves.toBeNull();
    expect(fetcher).toHaveBeenCalledWith(
      `/api/public/drops/${drop}/variants/zen`,
      expect.objectContaining({ redirect: "error", cache: "no-store" }),
    );
  });
});

describe("withdrawing a confirmed recording from a stale match list", () => {
  const key = ["today", "latest", "zen"];
  const client = new QueryClient();
  const watch = (data: PublicToday) => {
    client.setQueryData(key, data);
    const active = new QueryObserver<PublicToday>(client, {
      queryKey: key,
      refetchOnMount: false,
    });
    active.subscribe(() => {});
    return active;
  };
  afterEach(() => client.clear());

  it("cannot resurrect the score, proof or recording from an active or inactive query", () => {
    const active = watch(recording);
    client.setQueryData(["today", drop, "zen"], recording);
    client.setQueryData(["show", drop, "zen"], recording);
    forgetWithdrawn(client, drop, "zen");
    expect(client.getQueryData(["show", drop, "zen"])).toBeUndefined();
    expect(client.getQueryData(["today", drop, "zen"])).toBeUndefined();
    const cleared = active.getCurrentResult().data!;
    expect(showFrom(cleared)).toBeNull();
    expect(cleared).toMatchObject({
      state: "variant_unavailable",
      drop: null,
      fixture: null,
      proofCards: [],
      matchId: null,
      teamIds: [],
    });
    expect(cleared.matches[0].pundits).not.toContain("zen");
    expect(cleared.matches[0].canonicalPundit).toBeNull();
    expect(cleared.matches[0].pundits).toContain("gaffer");
    expect(cleared.matches.slice(1)).toEqual(recording.matches.slice(1));
  });

  it("keeps another voice, retires an empty match and ignores unrelated reports", () => {
    const other = todayFixture("gaffer");
    const active = watch(other);
    forgetWithdrawn(client, drop, "zen");
    const kept = active.getCurrentResult().data!;
    expect(showFrom(kept)).toEqual(showFrom(other));
    expect(kept.matches[0].pundits).not.toContain("zen");
    const last = other.matches.at(-1)!;
    for (const voice of last.pundits) forgetWithdrawn(client, last.dropId, voice);
    const remaining = active.getCurrentResult().data!;
    expect(remaining.matches.map((row) => row.dropId)).not.toContain(last.dropId);
    expect(showFrom(remaining)).toEqual(showFrom(other));
    forgetWithdrawn(client, last.dropId, "zen");
    expect(active.getCurrentResult().data).toBe(remaining);
  });
});
