// Only the private operations runner owns a complete, disposable release_state.
// The readiness survey is synthetic. Reads and writes of state and audit rows
// go through real loopback PostgREST. No published recording is touched.
import { afterEach, expect, it, vi } from "vitest";
import { useLocalDatabase } from "./editorial-fixture";
import { idealRehearsal, revision } from "./release-fixture";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { persistPassingReleaseSnapshot } from "@/lib/pundit/release-readiness.server";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.runIf(process.env.FT_TEST_DISPOSABLE_STATE === "true")(
  "keeps live and paused states intact, confirms a private save and detects a concurrent change",
  async () => {
    useLocalDatabase();
    const clock = Date.parse("2026-12-22T07:05:00Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(clock);
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", revision);
    vi.stubEnv("ENABLE_RELEASE_SNAPSHOT_WRITE", "true");
    vi.stubEnv("PRELAUNCH_MODE", "true");
    vi.stubEnv("VITE_PRELAUNCH_MODE", "true");
    vi.stubEnv("BILLING_ENABLED", "false");
    vi.stubEnv("VITE_BILLING_ENABLED", "false");
    vi.stubEnv("TTS_MONTHLY_CHARACTER_CAPACITY", "1500000");
    vi.stubEnv("TTS_USAGE_ALERTING_CONFIGURED", "true");

    const endpoint = "release_state?singleton=eq.true";
    const state = async () => (await serviceRest<Array<Record<string, unknown>>>(endpoint))[0];
    const change = (body: unknown) => serviceRest(endpoint, { method: "PATCH", body });
    const runs = () =>
      serviceRest<unknown[]>(
        "release_gate_runs?select=passed,snapshot_hash&revision=eq." + revision,
      );
    const initial = await state();
    expect(initial).toMatchObject({
      status: "live",
      public_launch_enabled: true,
      verified_revision: "founder-override-2026-09-04",
    });
    const slate = idealRehearsal();
    const local = globalThis.fetch;
    let intervene: "pause" | "edit" | "lose" | undefined;
    let loseAudit = false;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const table = url.pathname.split("/").pop()!;
      if (table === "release_state" || table === "release_gate_runs") {
        if (table === "release_gate_runs" && init.method === "POST" && loseAudit) {
          loseAudit = false;
          await local(input, init);
          throw Error("Lost audit reply");
        }
        if (table === "release_state" && init.method === "PATCH" && intervene) {
          const action = intervene;
          intervene = undefined;
          if (action === "lose") {
            await local(input, init);
            throw Error("Lost state reply");
          }
          await change(
            action === "pause" ? { status: "paused" } : { verified_revision: "operator-edit" },
          );
        }
        return local(input, init);
      }
      expect(init.method).toBe("GET");
      const all = slate[table as keyof typeof slate];
      expect(all).toBeDefined();
      const range = new Headers(init.headers).get("Range");
      const [from, to] = range?.split("-").map(Number) ?? [0, all.length - 1];
      const rows = all.slice(from, to + 1);
      return Response.json(rows, {
        headers: { "Content-Range": `${from}-${from + rows.length - 1}/${all.length}` },
      });
    });
    const save = () => persistPassingReleaseSnapshot(revision);
    const quiet = { public_launch_enabled: false, billing_enabled: false, all_six_free: true };
    const prelaunch = { ...quiet, status: "prelaunch", verified_revision: null };
    try {
      await expect(save()).rejects.toThrow();
      expect(await state()).toEqual(initial);
      await change({ ...quiet, status: "paused" });
      await expect(save()).rejects.toThrow();
      expect(await state()).toMatchObject({ status: "paused" });
      await change({ ...prelaunch, all_six_free: false });
      await expect(save()).rejects.toThrow();
      await change(prelaunch);
      vi.stubEnv("ENABLE_RELEASE_SNAPSHOT_WRITE", "false");
      await expect(save()).rejects.toThrow();
      vi.stubEnv("ENABLE_RELEASE_SNAPSHOT_WRITE", "true");
      await expect(persistPassingReleaseSnapshot("b".repeat(40))).rejects.toThrow();
      slate.evaluation_matches[0].founder_approved = false;
      await expect(save()).rejects.toThrow();
      slate.evaluation_matches[0].founder_approved = true;
      expect(await runs()).toEqual([]);

      loseAudit = true;
      await expect(save()).rejects.toThrow();
      expect(await state()).toMatchObject(prelaunch);
      expect(await runs()).toHaveLength(1);
      vi.setSystemTime(clock + 1000);
      intervene = "pause";
      await expect(save()).rejects.toThrow();
      expect(await state()).toMatchObject({ ...quiet, status: "paused" });
      await change(prelaunch);
      vi.setSystemTime(clock + 2000);
      intervene = "edit";
      await expect(save()).rejects.toThrow();
      expect(await state()).toMatchObject({ ...prelaunch, verified_revision: "operator-edit" });

      vi.setSystemTime(clock + 3000);
      const written = await save();
      expect(await state()).toMatchObject({
        ...quiet,
        status: "launch_ready",
        gate_snapshot: written.snapshot,
        gate_snapshot_hash: written.hash,
        verified_revision: revision,
      });
      expect(await runs()).toContainEqual({ passed: true, snapshot_hash: written.hash });
      vi.setSystemTime(clock + 4000);
      intervene = "lose";
      await expect(save()).rejects.toThrow();
      const changed = await state();
      expect(changed).toMatchObject({
        ...quiet,
        status: "launch_ready",
        verified_revision: revision,
      });
      expect(changed.gate_snapshot_hash).not.toBe(written.hash);
      expect(await runs()).toContainEqual({
        passed: true,
        snapshot_hash: changed.gate_snapshot_hash,
      });
    } finally {
      intervene = undefined;
      await change(initial);
    }
  },
);
