import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  type FollowList,
  type FollowChange,
  type FollowCommit,
  deviceClubs,
  followKey,
  initialClubs,
  saveClub,
} from "./follow-state";

const team = "team:af_42";
const mark = { id: team, following: true };
const listener = "account";
const guest = null;
const key = "full-time:follows";
let client: QueryClient;
let raw: string | null;
let send: ReturnType<typeof vi.fn<FollowCommit>>;
function snapshot(owner: string | null = listener) {
  return client.getQueryData<FollowList>(followKey(owner))!;
}
function update(change: FollowChange = mark, owner: string | null = listener) {
  return saveClub(client, owner, change, send);
}

describe("one club at a time", () => {
  beforeEach(() => {
    client = new QueryClient();
    raw = JSON.stringify(["league:old", "team:other", "legacy"]);
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (name: string) => (name === key ? raw : null),
        setItem: (name: string, data: string) => {
          if (name === key) raw = data;
        },
      },
    });
    send = vi.fn<FollowCommit>().mockImplementation(async (choice) => choice);
    client.setQueryData(followKey(guest), deviceClubs());
    client.setQueryData(followKey(listener), initialClubs(["league:epl"]));
  });
  afterEach(() => {
    client.clear();
    vi.unstubAllGlobals();
  });
  it("keeps the guest list, other accounts and older league ids separate", async () => {
    await update();
    expect(snapshot().ids).toEqual(["league:epl", team]);
    expect(snapshot(guest).ids).toEqual(["league:old", "team:other", "legacy"]);
    expect(deviceClubs().ids).toEqual(snapshot(guest).ids);
    expect(send).toHaveBeenCalledExactlyOnceWith(mark);
    await update(mark, "other");
    expect(send).toHaveBeenCalledTimes(1);
    expect(snapshot("other")).toBeUndefined();
  });
  it("merges device changes from a second tab before saving", async () => {
    raw = '["league:old","team:other","legacy","team:af_50"]';
    await update(mark, guest);
    expect(deviceClubs().ids).toEqual(["league:old", "team:other", "legacy", "team:af_50", team]);
    await update({ id: team, following: false }, guest);
    expect(snapshot(guest).ids).toEqual(["league:old", "team:other", "legacy", "team:af_50"]);
    expect(send).not.toHaveBeenCalled();
  });
  it.each(["not json", '{"bad":true}', "[1,2]"])(
    "keeps unreadable storage intact (%s)",
    async (bad) => {
      raw = bad;
      await update(mark, guest);
      expect(snapshot(guest).ids).toContain(team);
      expect(snapshot(guest).tabOnly).toBe(true);
      expect(raw).toBe(bad);
    },
  );
  it("keeps choices in the tab if writes are blocked", async () => {
    window.localStorage.setItem = () => {
      throw Error("quota");
    };
    await update(mark, guest);
    await update({ id: "team:af_50", following: true }, guest);
    expect(snapshot(guest).ids).toContain(team);
    expect(snapshot(guest).ids).toContain("team:af_50");
    expect(snapshot(guest).tabOnly).toBe(true);
    expect(deviceClubs().ids).not.toContain(team);
  });
  it("distinguishes a silent blocked write from a saved one", async () => {
    window.localStorage.setItem = () => {};
    await update(mark, guest);
    expect(snapshot(guest).tabOnly).toBe(true);
  });
  it("coalesces duplicate activation and preserves an independent successful change", async () => {
    let reject!: (error: Error) => void;
    send.mockReturnValueOnce(
      new Promise((_, no) => {
        reject = no;
      }),
    );
    const first = update();
    expect(snapshot().pending[team]).toBe(true);
    expect(snapshot().ids).toContain(team);
    await update({ id: team, following: false });
    const other = { id: "team:af_50", following: true };
    await update(other);
    expect(send).toHaveBeenCalledTimes(2);
    reject(Error("connection lost"));
    await first;
    expect(snapshot().ids).toEqual(["league:epl", other.id]);
    expect(snapshot().failed[team]).toBe(true);
    expect(snapshot().pending).toEqual({});
    await update();
    expect(snapshot().ids).toEqual(["league:epl", other.id, team]);
    expect(snapshot().failed).toEqual({});
  });
  it("restores a failed removal without losing the original intent on retry", async () => {
    await update();
    send.mockResolvedValueOnce(mark);
    const remove = { id: team, following: false };
    await update(remove);
    expect(snapshot().failed[team]).toBe(false);
    expect(snapshot().ids).toContain(team);
    await update(remove);
    expect(snapshot().ids).not.toContain(team);
    expect(snapshot().failed).toEqual({});
  });
  it("refuses an acknowledgement for the wrong club", async () => {
    send.mockResolvedValueOnce({ ...mark, id: "team:another" });
    await update();
    expect(snapshot().ids).not.toContain(team);
    expect(snapshot().failed[team]).toBe(true);
  });
  it("does not recreate an account evicted while a save was running", async () => {
    let done!: (result: FollowChange) => void;
    send.mockReturnValueOnce(
      new Promise((yes) => {
        done = yes;
      }),
    );
    const first = update();
    client.removeQueries({ queryKey: followKey(listener) });
    done(mark);
    await first;
    expect(snapshot()).toBeUndefined();
    expect(snapshot(guest).ids).not.toContain(team);
  });
});
