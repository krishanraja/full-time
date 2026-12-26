import { beforeEach, describe, expect, it, vi } from "vitest";

const stub = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock("./edition-response.server", () => ({ readVariant: stub.read }));

import { todayFixture } from "@/fixtures/today";
import { showCard } from "./show-card.server";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("a show's preview picture", () => {
  beforeEach(() => {
    stub.read.mockReset();
  });

  it("draws a published show", async () => {
    const data = todayFixture("gaffer", id);
    stub.read.mockResolvedValue({ ...data, variant: data.variant ?? data.latest!.variant });
    const response = await showCard({ id, file: "gaffer.png" });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(stub.read).toHaveBeenCalledWith(id, "gaffer");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
  });

  it("has no picture for a show that is not public", async () => {
    stub.read.mockResolvedValue(null);
    expect((await showCard({ id, file: "gaffer.png" })).status).toBe(404);
  });

  it("refuses an address that names no show without reading anything", async () => {
    expect((await showCard({ id, file: "nobody.png" })).status).toBe(404);
    expect((await showCard({ id, file: "gaffer.svg" })).status).toBe(404);
    expect((await showCard({ id: "../x", file: "gaffer.png" })).status).toBe(404);
    expect(stub.read).not.toHaveBeenCalled();
  });

  it("says so when the show could not be checked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stub.read.mockRejectedValue(new Error("down"));
    expect((await showCard({ id, file: "gaffer.png" })).status).toBe(503);
  });
});
