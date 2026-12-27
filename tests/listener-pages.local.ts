// The pages that read with the listener role still answer, and that role
// cannot fetch a held script or a private column with a request of its own.
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { getPublicPredictions, getPublicReceipts } from "@/lib/api/editorial-public.server";
import { legacyIndex } from "@/lib/api/legacy-index.server";
import { serviceRest } from "@/lib/pundit/service-rest.server";
import { useLocalDatabase } from "./editorial-fixture";

const key = process.env.FT_TEST_ANON_KEY;
afterEach(() => vi.unstubAllEnvs());

it.runIf(key)("keeps public pages readable and refuses held or private material", async () => {
  useLocalDatabase();
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", key!);
  const write = (table: string, body: unknown[]) => serviceRest(table, { method: "POST", body });
  const read = (path: string) =>
    fetch(`${process.env.FT_TEST_URL}/rest/v1/${path}`, {
      headers: { apikey: key!, Authorization: `Bearer ${key}` },
    });
  const tag = randomUUID();
  const day = 86_400_000;
  const ago = (days: number) => new Date(Date.now() - days * day).toISOString();
  await write("leagues?on_conflict=id", [
    { id: "af_39", name: "Premier League", country: "England" },
  ]).catch(
    () => undefined, // Another file may have added the league first.
  );
  await write("teams", [
    { id: tag + "h", name: "Home", short: "HOM", league_id: "af_39" },
    { id: tag + "a", name: "Away", short: "AWY", league_id: "af_39" },
  ]);
  const ids = { published: tag + "1", held: tag + "2" };
  await write(
    "matches",
    Object.values(ids).map((id) => ({
      id,
      league_id: "af_39",
      home_team_id: tag + "h",
      away_team_id: tag + "a",
      home_score: 2,
      away_score: 1,
      kickoff_at: ago(3),
      status: "finished",
    })),
  );
  await write(
    "episodes",
    Object.entries(ids).map(([status, match_id]) => ({
      match_id,
      status,
      title: status,
      hook: status + tag,
      script: "Synthetic script",
      duration_sec: 120,
      audio_url: "https://media.example.invalid/take.mp3",
      published_at: ago(1),
    })),
  );

  // Prove the fixture was saved before reading an empty reply as a refusal.
  expect(await serviceRest(`episodes?select=status&match_id=like.${tag}*`)).toHaveLength(2);
  const index = await legacyIndex(200);
  expect(index?.filter((item) => item.hook.endsWith(tag)).map((item) => item.hook)).toEqual([
    "published" + tag,
  ]);
  await expect(getPublicPredictions("zen")).resolves.toBeInstanceOf(Array);
  await expect(getPublicReceipts("zen", null, 0)).resolves.toMatchObject({ withheld: false });

  const held = await read(`episodes?match_id=eq.${ids.held}&select=script`);
  expect(held.status).toBe(200);
  expect(await held.json()).toEqual([]);
  for (const path of [
    "episodes?select=spoken_script",
    "pundit_variants?select=transcript",
    "pundit_variants?select=audio_storage_path",
    "daily_drops?select=generation_cost_usd",
    "prediction_ledger?select=brier_score",
    "forecast_models?select=ratings",
  ]) {
    expect.soft((await read(path)).status, path).toBe(401);
  }
});
