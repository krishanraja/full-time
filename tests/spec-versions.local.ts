import { expect, it } from "vitest";
import { compilePersonalityBaseline } from "@/lib/pundit/personality/registry";
import { getPunditSpec } from "@/lib/pundit/specs";
import { PUNDIT_IDS } from "@/lib/pundit/types";

it("resolves every pinned spec on a clean database without exposing draft references", async () => {
  const origin = process.env.FT_TEST_URL;
  expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  const read = async (key?: string) => {
    if (!key) throw Error("Supply both disposable database keys.");
    const response = await fetch(
      `${origin}/rest/v1/pundit_specs?select=pundit_id,version,status,doctrine`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        redirect: "error",
      },
    );
    expect(response.ok).toBe(true);
    return (await response.json()) as {
      pundit_id: string;
      version: number;
      status: string;
      doctrine: Record<string, unknown>;
    }[];
  };
  const rows = await read(process.env.FT_TEST_SERVICE_KEY);
  const published = await read(process.env.FT_TEST_ANON_KEY);
  expect(published.every((row) => row.status === "active")).toBe(true);
  for (const id of PUNDIT_IDS) {
    const selected = getPunditSpec(id);
    const refs = rows.filter((row) => row.pundit_id === id && row.version === selected.version);
    expect(refs, id).toHaveLength(1);
    if (selected.version === 2) {
      const baseline = await compilePersonalityBaseline(id);
      expect(refs[0]).toMatchObject({
        status: "draft",
        doctrine: {
          releaseId: baseline.releaseId,
          sharedSha256: baseline.sharedSha256,
          profileSha256: baseline.profileSha256,
        },
      });
    }
    expect(published.filter((row) => row.pundit_id === id).map((row) => row.version)).toEqual([1]);
  }
});
