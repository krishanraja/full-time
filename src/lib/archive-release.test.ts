import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { archiveRelease, forgetArchiveRelease, isEpisodeId } from "./archive-release";

const read = vi.hoisted(() => vi.fn());
vi.mock("./api/feed.functions", () => ({ getEpisode: read }));

const id = "6638e01b-1de8-4230-baf0-ff9cc0112376";
const other = "b2023210-fe25-4135-9fb5-ac49efb7d644";
const episode = { id, format: "match", audioUrl: "https://example.com/older.mp3" };
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

afterEach(() => {
  client.clear();
  read.mockReset();
});

it("checks archive IDs like the server validator, including variants and reserved IDs", () => {
  const server = z.string().uuid();
  const hex = "0123456789abcdef";
  const samples: unknown[] = [
    id,
    id.toUpperCase(),
    other,
    null,
    undefined,
    0,
    [id],
    { id },
    "",
    id.slice(1),
    " " + id,
    id + "\n",
    id + "?test",
    id + "/more",
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
  ];
  for (const version of hex)
    for (const variant of hex)
      samples.push(id.slice(0, 14) + version + id.slice(15, 19) + variant + id.slice(20));
  for (const value of samples) expect(isEpisodeId(value)).toBe(server.safeParse(value).success);
});

describe("rechecking an open archive recap", () => {
  it("shares one bounded request for the same direct page and player", async () => {
    read.mockResolvedValue({ id, episode });
    const results = await Promise.all(
      [id.toUpperCase(), id].map((key) => client.fetchQuery(archiveRelease(key))),
    );
    expect(results).toEqual([episode, episode]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith({ data: { id }, signal: expect.any(AbortSignal) });
  });

  it.each([
    null,
    {},
    { id: other, episode: null },
    { id, episode: { ...episode, id: other } },
    { id, episode: { ...episode, format: "daily" } },
    { id, episode: { ...episode, audioUrl: " " } },
    { id, episode: { ...episode, audioUrl: null, script: " " } },
    { id, episode: { ...episode, audioUrl: "http://insecure.example/test" } },
  ])("keeps a known good result when check %# is inconclusive", async (reply) => {
    const opts = archiveRelease(id);
    client.setQueryData([...opts.queryKey], episode);
    read.mockResolvedValue(reply);
    await expect(client.fetchQuery({ ...opts, staleTime: 0 })).rejects.toThrow("confirm");
    expect(client.getQueryData(opts.queryKey)).toEqual(episode);
  });

  it("distinguishes an outage, withdrawn audio and a withdrawn page", async () => {
    const opts = { ...archiveRelease(id), staleTime: 0 };
    const transcript = { ...episode, audioUrl: null, script: "Still readable." };
    read
      .mockRejectedValueOnce(new Error("unavailable"))
      .mockResolvedValueOnce({ id, episode: transcript })
      .mockResolvedValueOnce({ id, episode: null });
    await expect(client.fetchQuery(opts)).rejects.toThrow("unavailable");
    await expect(client.fetchQuery(opts)).resolves.toEqual(transcript);
    await expect(client.fetchQuery(opts)).resolves.toBeNull();
  });

  it("drops just the stale match even if a pending list arrives late and its retry fails", async () => {
    const key = ["archive", "owner"];
    const kept = [{ episode: { id: other } }, { episode: null }];
    const initial = { matches: [{ episode }, ...kept], remainingToday: 0 };
    let finish!: (value: typeof initial) => void;
    const pending = new Promise<typeof initial>((resolve) => {
      finish = resolve;
    });
    const queryFn = vi.fn().mockReturnValueOnce(pending).mockRejectedValue(new Error("offline"));
    client.setQueryData(key, initial);
    client.setQueryData(["archive", "previous"], initial);
    const observer = new QueryObserver<typeof initial>(client, { queryKey: key, queryFn });
    const stop = observer.subscribe(() => {});
    try {
      expect(queryFn).toHaveBeenCalledTimes(1);
      forgetArchiveRelease(client, id);
      finish(initial);
      await vi.waitFor(() => expect(observer.getCurrentResult().isError).toBe(true));
      expect(queryFn).toHaveBeenCalledTimes(2);
      expect(observer.getCurrentResult().data).toEqual({ matches: kept, remainingToday: 0 });
      expect(client.getQueryData(["archive", "previous"])).toBeUndefined();
    } finally {
      stop();
    }
  });
});
