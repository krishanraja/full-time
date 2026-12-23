import { afterEach, describe, expect, it, vi } from "vitest";
import { serviceRestAll, uniformRows } from "./service-rest.server";

describe("bulk insert row normalisation", () => {
  it("gives every row the union of keys with explicit nulls", () => {
    const rows = uniformRows([
      { a: 1, score: 4 },
      { a: 2, failure: "x", score: undefined },
    ]) as Array<Record<string, unknown>>;
    expect(rows).toEqual([
      { a: 1, score: 4, failure: null },
      { a: 2, score: null, failure: "x" },
    ]);
    expect(Object.keys(rows[0])).toEqual(Object.keys(rows[1]));
  });

  it("passes single objects and non-object arrays through", () => {
    const single = { a: 1 };
    expect(uniformRows(single)).toBe(single);
    const ids = ["x", "y"];
    expect(uniformRows(ids)).toBe(ids);
    expect(uniformRows([])).toEqual([]);
  });
});

describe("complete service reads", () => {
  const path = "evaluation_reviews?select=id,approved";
  function pages(...responses: [string | null, unknown][]) {
    vi.stubEnv("SUPABASE_URL", "http://127.0.0.1:1");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "synthetic");
    const read = vi.fn(async (_url: string, _init: RequestInit) => {
      const response = responses.shift();
      if (!response) throw new Error("Unexpected extra read");
      const [range, rows] = response;
      return Response.json(rows, { headers: range ? { "Content-Range": range } : {} });
    });
    vi.stubGlobal("fetch", read);
    return read;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("follows a lower server cap to the final rejection and stops on the exact total", async () => {
    const read = pages(
      ["0-1/3", [{ id: "a" }, { id: "b" }]],
      ["2-2/3", [{ id: "c", approved: false }]],
    );
    expect(await serviceRestAll(path)).toEqual([
      { id: "a" },
      { id: "b" },
      { id: "c", approved: false },
    ]);
    expect(read).toHaveBeenCalledTimes(2);
    for (const [i, [url, init]] of read.mock.calls.entries()) {
      const headers = new Headers(init.headers);
      expect(headers.get("Prefer")).toBe("count=exact");
      expect(headers.get("Range")).toMatch(i ? /^2-/ : /^0-/);
      expect(new URL(url).searchParams.get("order")).toBe("id.asc");
    }
  });

  it("stops at a requested window even when that window spans multiple pages", async () => {
    const read = pages(["0-0/50", [{ coverage_date: "A" }]], ["1-1/50", [{ coverage_date: "B" }]]);
    const limited = "rehearsal_runs?select=coverage_date&order=coverage_date.desc";
    expect(await serviceRestAll(limited, { key: "coverage_date", take: 2 })).toHaveLength(2);
    expect(new Headers(read.mock.calls[1][1].headers).get("Range")).toBe("1-1");
    expect(new URL(read.mock.calls[0][0]).searchParams.get("order")).toBe("coverage_date.desc");
  });

  it("handles a genuinely empty table", async () => {
    pages(["*/0", []]);
    expect(await serviceRestAll(path)).toEqual([]);
  });

  it.each([
    [null, [{ id: "a" }]],
    ["0-0/*", [{ id: "a" }]],
    ["0-1/2", [{ id: "a" }]],
    ["*/1", []],
    ["0-0/0", [{ id: "a" }]],
    ["0-0/1", [{ wrong: "column" }]],
    ["*/0", null],
  ] as [string | null, unknown][])("rejects an unverified response %s", async (range, body) => {
    pages([range, body]);
    await expect(serviceRestAll(path)).rejects.toThrow(/incomplete/i);
  });

  it.each([
    ["0-0/2", "b"],
    ["1-1/3", "b"],
    ["1-1/2", "a"],
    ["1-1/1", "b"],
  ])("refuses gaps, count changes and overlapping identifiers %s", async (range, id) => {
    pages(["0-0/2", [{ id: "a" }]], [range, [{ id }]]);
    await expect(serviceRestAll(path)).rejects.toThrow(/incomplete/i);
  });
});
