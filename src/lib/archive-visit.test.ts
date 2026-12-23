import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetArchiveVisit, readArchiveVisit, rememberArchiveVisit } from "./archive-visit";

describe("private archive navigation", () => {
  const visit = { filter: "14 Oct", episode: "one" };
  const empty = { filter: "" };
  let value: string | null;
  beforeEach(() => {
    value = null;
    vi.stubGlobal("sessionStorage", {
      getItem: () => value,
      setItem: (_: string, data: string) => {
        value = data;
      },
      removeItem: () => {
        value = null;
      },
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses the current account and the original history entry", () => {
    rememberArchiveVisit("first", "old", visit);
    expect(readArchiveVisit("other", "old")).toEqual(empty);
    expect(readArchiveVisit("first", "new")).toEqual(empty);
    expect(readArchiveVisit("first", "old")).toEqual(visit);
    forgetArchiveVisit();
    expect(readArchiveVisit("first", "old")).toEqual(empty);
  });

  it("clears the requested match when the search changes", () => {
    rememberArchiveVisit("first", "old", visit);
    rememberArchiveVisit("first", "old", { filter: "Fulham" });
    expect(readArchiveVisit("first", "old")).toEqual({ filter: "Fulham" });
    rememberArchiveVisit("first", "old", empty);
    expect(value).toBeNull();
  });

  it("ignores missing identity, bad storage and invalid values", () => {
    rememberArchiveVisit("first", undefined, visit);
    expect(value).toBeNull();
    value = "{";
    expect(readArchiveVisit("first", "old")).toEqual(empty);
    value = JSON.stringify({ owner: "first", entry: "old", filter: 42 });
    expect(readArchiveVisit("first", "old")).toEqual(empty);
    vi.stubGlobal("sessionStorage", undefined);
    rememberArchiveVisit("first", "old", visit);
    expect(readArchiveVisit("first", "old")).toEqual(empty);
    forgetArchiveVisit();
  });
});
