import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeasonStore, type SeasonState } from "../../seasonStore";
import { DEFAULT_SETTINGS, type GameLog, type Matchup } from "../../types";
import type { BaseKeeper, Known } from "../leagueBase";
import {
  docToSeason,
  encodeKey,
  LEAGUE_DOC_SCHEMA,
  seasonDocId,
  seasonToDoc,
  type LeagueDocChange,
} from "../leagueDocs";
import { liveSeason, type SeasonEntry, type SeasonParts } from "../leagueLive";
import { startLeagueSync, type LiveLeagueState } from "../leagueSync";
import { memoryLeague, settled } from "./memoryLeague";

const score = (away: string, home: string): GameLog => ({
  awayRuns: away,
  awayHits: "",
  awayK: "",
  homeRuns: home,
  homeHits: "",
  homeK: "",
  innings: "6",
  isFinal: true,
});
const game = (id: string, away: string, home: string): Matchup => ({
  id,
  date: "4/3",
  away,
  home,
});

const ENTRY: SeasonEntry = { id: "spring", name: "Spring", createdAt: "2027-02-01T00:00:00.000Z" };
const PARTS: SeasonState = {
  teams: ["A", "B", "C", "D"].map((id) => ({ id, name: `Club ${id}` })),
  matchups: [game("g1", "A", "B"), game("g2", "C", "D"), game("Row 3", "A", "C")],
  logs: {},
  bracketLogs: {},
  settings: { ...DEFAULT_SETTINGS, seasonLabel: "Spring" },
};
const DOC_ID = seasonDocId("spring");
/** The cloud's document of a season, as another device made it. */
const docOf = (parts: SeasonState, entry: SeasonEntry = ENTRY) =>
  seasonToDoc(liveSeason(entry, parts));

const memoryBases = (
  events: string[] = []
): BaseKeeper & { held: Map<string, Known>; writes: number } => {
  const held = new Map<string, Known>();
  const bases = {
    held,
    writes: 0,
    read: (docId: string) => held.get(docId) ?? null,
    write: (docId: string, known: Known) => {
      bases.writes += 1;
      events.push(`base ${docId} ${known.rev}`);
      held.set(docId, known);
    },
    remove: (docId: string) => {
      held.delete(docId);
    },
  };
  return bases;
};

const last = <T>(list: readonly T[]): T | undefined => list[list.length - 1];

let clock = Date.parse("2027-04-03T18:00:00.000Z");

const setup = ({
  cloud = memoryLeague(),
  parts = PARTS,
  events = [],
  bases = memoryBases(events),
  id = "spring",
  entry = ENTRY,
  adopted = [],
  storage = { taking: true },
}: {
  /** Whether this window's storage takes a write: not in one another window has the turn from. */
  storage?: { taking: boolean };
  cloud?: ReturnType<typeof memoryLeague>;
  parts?: SeasonState;
  events?: string[];
  bases?: ReturnType<typeof memoryBases>;
  id?: string;
  entry?: SeasonEntry;
  adopted?: [string, string][];
} = {}) => {
  const seasons = createSeasonStore({ id, season: parts });
  const states: LiveLeagueState["kind"][] = [];
  const typing = { now: false };
  const stored = new Map<string, SeasonParts>();
  // How many times storage's League was replaced whole, as a restore does (`leagueReplacements`).
  const replacements = { count: 0 };
  const sync = startLeagueSync({
    store: cloud.store,
    seasons,
    entryOf: (one) => (one === entry.id ? entry : { id: one, name: one, createdAt: "x" }),
    bases,
    persist: (one, data) => {
      if (!storage.taking) return false;
      events.push(`persist ${one} ${JSON.stringify(data.logs)}`);
      stored.set(one, data);
      return true;
    },
    adopt: (one, createdAt) => adopted.push([one, createdAt]),
    editing: () => typing.now,
    onState: (state) => states.push(state.kind),
    now: () => new Date(clock),
    replaced: () => replacements.count,
  });
  const cloudSeason = (docId = DOC_ID) => {
    const read = docToSeason(cloud.read(docId), docId);
    if (!read.ok) throw new Error(`unread: ${read.reason}`);
    return read.season;
  };
  const setLogs = (logs: Record<string, GameLog>) =>
    seasons.setSeason((prev) => ({ ...prev, logs: { ...prev.logs, ...logs } }));
  return {
    cloud,
    seasons,
    states,
    typing,
    sync,
    bases,
    stored,
    events,
    cloudSeason,
    setLogs,
    replacements,
  };
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a season kept live", () => {
  it("makes the season's document from this device when the cloud has none", async () => {
    const { cloudSeason, states } = setup();
    await settled();
    expect(cloudSeason()).toMatchObject({ name: "Spring", createdAt: ENTRY.createdAt });
    expect(cloudSeason().matchups).toEqual(PARTS.matchups);
    expect(states).toEqual(["connecting", "live"]);
  });

  it("sends a score 700 ms after the last change, as one field", async () => {
    const { cloud, cloudSeason, setLogs } = setup();
    await settled();
    const written = cloud.counts.writes;
    setLogs({ g1: score("7", "4") });
    await vi.advanceTimersByTimeAsync(400);
    setLogs({ g1: score("8", "4") });
    await vi.advanceTimersByTimeAsync(699);
    expect(cloud.counts.writes).toBe(written);
    await vi.advanceTimersByTimeAsync(1);
    await settled();
    expect(cloud.counts.writes).toBe(written + 1);
    expect(cloudSeason().logs).toEqual({ g1: score("8", "4") });
  });

  it("sends at once when the page lets go of the field", async () => {
    const { cloud, sync, cloudSeason, setLogs } = setup();
    await settled();
    setLogs({ g2: score("1", "2") });
    sync.settle();
    await settled();
    expect(cloudSeason().logs.g2).toEqual(score("1", "2"));
    expect(cloud.counts.writes).toBe(2);
  });

  it("takes in another device's score at once, keeping the one being entered here", async () => {
    const { cloud, seasons, cloudSeason, setLogs } = setup();
    await settled();
    setLogs({ g2: score("3", "3") });
    cloud.edit(DOC_ID, [{ path: ["logs", encodeKey("Row 3")], value: score("5", "1") }]);
    await settled();
    expect(seasons.get().season.logs).toEqual({ g2: score("3", "3"), "Row 3": score("5", "1") });
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().logs).toEqual({ g2: score("3", "3"), "Row 3": score("5", "1") });
  });

  it("holds an arrival while a field is typed in, and takes it in when the page lets go", async () => {
    const { cloud, seasons, typing, sync } = setup();
    await settled();
    typing.now = true;
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("2", "0") }]);
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(seasons.get().season.logs).toEqual({});
    typing.now = false;
    sync.settle();
    expect(seasons.get().season.logs).toEqual({ g1: score("2", "0") });
  });

  it("never brings back a game another device deleted", async () => {
    const { cloud, seasons, cloudSeason, setLogs } = setup();
    await settled();
    cloud.edit(DOC_ID, [
      { path: ["matchups", "g2"], remove: true },
      { path: ["order"], value: ["g1", "Row 3"] },
    ]);
    await settled();
    expect(seasons.get().season.matchups.map((one) => one.id)).toEqual(["g1", "Row 3"]);
    setLogs({ g1: score("4", "0") });
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().matchups.map((one) => one.id)).toEqual(["g1", "Row 3"]);
    expect(cloudSeason().logs).toEqual({ g1: score("4", "0") });
  });

  it("lays a write that lost the race over the one that won it", async () => {
    const { cloud, cloudSeason, setLogs, sync } = setup();
    await settled();
    setLogs({ g1: score("6", "5") });
    cloud.interfere(() => cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("0", "9") }]));
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("6", "5"), g2: score("0", "9") });
    expect(cloud.counts.runs).toBeGreaterThan(cloud.counts.transactions);
  });

  it("sends nothing twice while what it sent is still on its way back", async () => {
    const { cloud, setLogs, sync } = setup();
    await settled();
    cloud.hold();
    setLogs({ g1: score("1", "1") });
    sync.settle();
    await settled();
    const transactions = cloud.counts.transactions;
    sync.settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(cloud.counts.transactions).toBe(transactions);
    cloud.release();
    await settled();
  });

  it("keeps every part of the season an arrival leaves alone the same object", async () => {
    const { cloud, seasons } = setup();
    await settled();
    const before = seasons.get().season;
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("2", "1") }]);
    await settled();
    const after = seasons.get().season;
    expect(after.logs).not.toBe(before.logs);
    expect(after.teams).toBe(before.teams);
    expect(after.matchups).toBe(before.matchups);
    expect(after.settings).toBe(before.settings);
  });

  it("tries a failed write again, and stops for good when the rules refuse it", async () => {
    const { cloud, setLogs, sync, cloudSeason, states } = setup();
    await settled();
    cloud.failNext("unavailable");
    setLogs({ g1: score("3", "0") });
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({});
    await vi.advanceTimersByTimeAsync(2_000);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("3", "0") });
    cloud.failNext("permission-denied");
    setLogs({ g2: score("1", "1") });
    sync.settle();
    await settled();
    expect(last(states)).toBe("refused");
    const transactions = cloud.counts.transactions;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(cloud.counts.transactions).toBe(transactions);
  });

  it("reads nothing for another device's change when nothing changed here", async () => {
    const { cloud, sync } = setup();
    await settled();
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("4", "1") }]);
    await settled();
    const transactions = cloud.counts.transactions;
    sync.settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(cloud.counts.transactions).toBe(transactions);
  });

  it("sends a change made while a write is on its way, as soon as that write lands", async () => {
    const { cloud, setLogs, sync, cloudSeason } = setup();
    await settled();
    setLogs({ g1: score("1", "0") });
    cloud.interfere(() => {
      setLogs({ g2: score("0", "1") });
      sync.settle();
    });
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("1", "0"), g2: score("0", "1") });
  });

  it("takes in the cloud's version on opening even with a field already being typed in", async () => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf({ ...PARTS, logs: { g1: score("6", "2") } }));
    const seasons = createSeasonStore({ id: "spring", season: PARTS });
    const sync = startLeagueSync({
      store: cloud.store,
      seasons,
      entryOf: () => ENTRY,
      bases: memoryBases(),
      persist: () => true,
      editing: () => true,
      onState: () => {},
    });
    await settled();
    expect(seasons.get().season.logs).toEqual({ g1: score("6", "2") });
    sync.stop();
  });

  it("reads nothing more once what it sent has come back", async () => {
    const { cloud, setLogs, sync } = setup();
    await settled();
    setLogs({ g1: score("1", "1") });
    sync.settle();
    await settled();
    const transactions = cloud.counts.transactions;
    sync.settle();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cloud.counts.transactions).toBe(transactions);
  });
});

describe("a season met again", () => {
  it("keeps a game deleted while this device was closed deleted, by the base it saved", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const first = setup({ cloud, bases });
    await settled();
    first.sync.stop();
    cloud.edit(DOC_ID, [
      { path: ["matchups", "g1"], remove: true },
      { path: ["order"], value: ["g2", "Row 3"] },
    ]);
    // The page opens again on the season as this device last stored it, game and all.
    const again = setup({ cloud, bases });
    await settled();
    expect(again.seasons.get().season.matchups.map((one) => one.id)).toEqual(["g2", "Row 3"]);
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(again.cloudSeason().matchups.map((one) => one.id)).toEqual(["g2", "Row 3"]);
  });

  it("sends a change made just before the page closed, which the base says is this device's", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const first = setup({ cloud, bases });
    await settled();
    first.sync.stop();
    const again = setup({ cloud, bases, parts: { ...PARTS, logs: { g2: score("2", "2") } } });
    await settled();
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(again.cloudSeason().logs).toEqual({ g2: score("2", "2") });
  });

  it("never makes again a season deleted while this device was closed", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const first = setup({ cloud, bases });
    await settled();
    first.sync.stop();
    cloud.remove(DOC_ID);
    const again = setup({ cloud, bases, parts: { ...PARTS, logs: { g1: score("1", "0") } } });
    await settled();
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloud.read(DOC_ID)).toBeUndefined();
    expect(last(again.states)).toBe("gone");
  });

  it("takes a season made since under a deleted season's id for a season of its own", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    // The season once called spring was met here, then deleted; a new one was made since, and the
    // season list gave it the same id.
    const old = { ...ENTRY, createdAt: "2026-12-31T00:00:00.000Z" };
    bases.write(DOC_ID, { season: liveSeason(old, PARTS), rev: 4, landed: [] });
    const { states, cloudSeason } = setup({
      cloud,
      bases,
      parts: { ...PARTS, logs: { g1: score("2", "2") } },
    });
    await settled();
    expect(last(states)).toBe("live");
    expect(cloudSeason()).toMatchObject({
      createdAt: ENTRY.createdAt,
      logs: { g1: score("2", "2") },
    });
    expect(bases.held.get(DOC_ID)?.season.createdAt).toBe(ENTRY.createdAt);
  });

  it("takes the cloud's version where the two differ and nothing says which changed", async () => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf({ ...PARTS, logs: { g1: score("3", "1") } }));
    const { seasons } = setup({
      cloud,
      parts: { ...PARTS, logs: { g1: score("9", "9"), g2: score("1", "0") } },
    });
    await settled();
    expect(seasons.get().season.logs).toEqual({ g1: score("3", "1"), g2: score("1", "0") });
  });

  it("keeps apart a season started separately under the same id, writing nothing", async () => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf(PARTS, { ...ENTRY, createdAt: "2026-01-01T00:00:00.000Z" }));
    const writes = cloud.counts.writes;
    const { seasons, states, setLogs, sync } = setup({
      cloud,
      parts: { ...PARTS, logs: { g1: score("1", "0") } },
    });
    await settled();
    setLogs({ g2: score("2", "2") });
    sync.settle();
    await settled();
    expect(last(states)).toBe("apart");
    expect(cloud.counts.writes).toBe(writes);
    expect(seasons.get().season.logs).toEqual({ g1: score("1", "0"), g2: score("2", "2") });
  });
});

describe("a season that may not be written", () => {
  it("writes nothing while offline, and sends what waited once back", async () => {
    const { cloud, states, setLogs, cloudSeason, bases } = setup();
    await settled();
    cloud.offline();
    await settled();
    expect(last(states)).toBe("offline");
    setLogs({ g1: score("5", "5") });
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().logs).toEqual({});
    const saved = bases.writes;
    cloud.online();
    await settled();
    expect(last(states)).toBe("live");
    // Back with nothing new: nothing merged or kept again.
    expect(bases.writes).toBe(saved);
    await vi.advanceTimersByTimeAsync(2_000);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("5", "5") });
  });

  it("refuses a document a later version of the app wrote", async () => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, { ...docOf(PARTS), schema: LEAGUE_DOC_SCHEMA + 1 });
    const writes = cloud.counts.writes;
    const { states, setLogs, sync, seasons } = setup({ cloud });
    await settled();
    setLogs({ g1: score("1", "0") });
    sync.settle();
    await settled();
    expect(last(states)).toBe("newer");
    expect(cloud.counts.writes).toBe(writes);
    expect(seasons.get().season.logs).toEqual({ g1: score("1", "0") });
    // A readable version later in the visit does not lift the stop.
    cloud.put(DOC_ID, docOf(PARTS));
    await settled();
    expect(last(states)).toBe("newer");
  });

  it("raises a season an older build made to this layout with the first write it sends, and never on its own", async () => {
    const cloud = memoryLeague();
    // Made before a game kept its start, at the first layout, and then given one game's start.
    const timed = {
      ...PARTS,
      matchups: [
        { ...game("g1", "A", "B"), startTs: "2027-04-03T15:00:00.000Z" },
        ...PARTS.matchups.slice(1),
      ],
    };
    cloud.put(DOC_ID, { ...docOf(timed), schema: 1 });
    const sent: LeagueDocChange[][] = [];
    const watched = {
      ...cloud,
      store: {
        ...cloud.store,
        update: <T>(docId: string, plan: Parameters<typeof cloud.store.update<T>>[1]): Promise<T> =>
          cloud.store.update(docId, (remote) => {
            const planned = plan(remote);
            if (planned.write && "changes" in planned.write) sent.push([...planned.write.changes]);
            return planned;
          }),
      },
    };
    const { setLogs, sync, states, cloudSeason } = setup({ cloud: watched, parts: timed });
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(last(states)).toBe("live");
    // Opened and heard, with nothing to send: nothing is written for the raise alone.
    expect(sent).toEqual([]);
    expect(cloud.read(DOC_ID)?.schema).toBe(1);
    setLogs({ g2: score("7", "4") });
    sync.settle();
    await settled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContainEqual({ path: ["schema"], value: LEAGUE_DOC_SCHEMA });
    expect(cloud.read(DOC_ID)?.schema).toBe(LEAGUE_DOC_SCHEMA);
    expect(cloudSeason().matchups[0]?.startTs).toBe("2027-04-03T15:00:00.000Z");
    // A season at this layout is written without it, as every write was before.
    setLogs({ g1: score("1", "0") });
    sync.settle();
    await settled();
    expect(sent).toHaveLength(2);
    expect(sent[1]?.map((change) => change.path[0])).toEqual(["logs", "updatedAt", "rev"]);
    expect(cloud.read(DOC_ID)?.schema).toBe(LEAGUE_DOC_SCHEMA);
  });

  it("gives an old pick its club's GameChanger id in the write an edit makes, and none of its own", async () => {
    const picked: SeasonState = {
      ...PARTS,
      teams: PARTS.teams.map((team) =>
        team.id === "A" ? { ...team, scoutTeamId: "S-ACES" } : team
      ),
    };
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf(picked));
    // Counted before the season opens, so its opening and hearing are counted too.
    const written = cloud.counts.writes;
    const { seasons, setLogs, sync, cloudSeason } = setup({ cloud, parts: picked });
    // What League Standings lays over its own edits where it stamps (`stampPicks`).
    seasons.amendEdits((season) => ({
      ...season,
      teams: season.teams.map((team) =>
        team.scoutTeamId && !team.scoutGcTeamId ? { ...team, scoutGcTeamId: "gcAces001" } : team
      ),
    }));
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    // Another device's score arrives, the one write since the season was put there.
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("1", "0") }]);
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    // Opened, heard and arrived at: nothing is written for the stamp alone, and the season is as
    // it came.
    expect(cloud.counts.writes).toBe(written + 1);
    expect(seasons.get().season.logs.g2).toEqual(score("1", "0"));
    expect(seasons.get().season.teams[0]?.scoutGcTeamId).toBeUndefined();
    setLogs({ ...seasons.get().season.logs, g1: score("7", "4") });
    sync.settle();
    await settled();
    // The score's own write carries it.
    expect(cloud.counts.writes).toBe(written + 2);
    expect(cloudSeason().logs).toEqual({ g1: score("7", "4"), g2: score("1", "0") });
    expect(cloudSeason().teams[0]).toEqual({
      id: "A",
      name: "Club A",
      scoutTeamId: "S-ACES",
      scoutGcTeamId: "gcAces001",
    });
    expect(seasons.get().season.teams[0]?.scoutGcTeamId).toBe("gcAces001");
    // And it is settled: nothing goes back and forth after it.
    await vi.advanceTimersByTimeAsync(5_000);
    await settled();
    expect(cloud.counts.writes).toBe(written + 2);
  });

  it("never writes back a season deleted on another device", async () => {
    const { cloud, states, setLogs, sync } = setup();
    await settled();
    cloud.remove(DOC_ID);
    await settled();
    expect(last(states)).toBe("gone");
    setLogs({ g1: score("1", "0") });
    sync.settle();
    await settled();
    expect(cloud.read(DOC_ID)).toBeUndefined();
  });
});

describe("another season opened", () => {
  it("sends a change still waiting to the season it was made in", async () => {
    const { cloud, seasons, setLogs, cloudSeason } = setup();
    await settled();
    setLogs({ g1: score("4", "2") });
    const fall: SeasonState = {
      ...PARTS,
      teams: [
        { id: "X", name: "Club X" },
        { id: "Y", name: "Club Y" },
      ],
      matchups: [game("f1", "X", "Y")],
      settings: { ...DEFAULT_SETTINGS, seasonLabel: "Fall" },
    };
    seasons.open("fall", fall);
    await settled();
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("4", "2") });
    expect(cloudSeason().teams.map((team) => team.id)).toEqual(["A", "B", "C", "D"]);
    const fallDoc = docToSeason(cloud.read(seasonDocId("fall")), seasonDocId("fall"));
    expect(fallDoc.ok && fallDoc.season.teams.map((team) => team.id)).toEqual(["X", "Y"]);
  });

  it("leaves a season's failed last write to its next opening, with no retry of its own", async () => {
    const { cloud, seasons, setLogs, sync, cloudSeason, stored } = setup();
    await settled();
    // A score typed, the one write after it fails, and the person opens another season.
    setLogs({ g1: score("4", "2") });
    cloud.failNext("unavailable");
    seasons.open("fall", { ...PARTS, matchups: [game("f1", "A", "B")] });
    await settled();
    expect(cloudSeason().logs).toEqual({});
    // Back half a second later, as storage holds it: the new watch sends the 4-2 it owes.
    await vi.advanceTimersByTimeAsync(500);
    const spring = stored.get("spring");
    if (!spring) throw new Error("spring was not stored when it was left");
    seasons.open("spring", spring);
    await settled();
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("4", "2") });
    // The score was wrong, and is corrected.
    setLogs({ g1: score("5", "2") });
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("5", "2") });
    const writes = cloud.counts.writes;
    // Two seconds after the failed write its retry would have fired, on the watch that was ended,
    // and sent the season as it stood when it was left: 4-2 over the correction, on every device.
    await vi.advanceTimersByTimeAsync(120_000);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("5", "2") });
    expect(seasons.get().season.logs).toEqual({ g1: score("5", "2") });
    expect(cloud.counts.writes).toBe(writes);
  });
});

describe("an undo while live", () => {
  it("puts back what no other device has changed since the step", async () => {
    const { cloud, seasons, sync } = setup();
    await settled();
    const takenAt = clock;
    const snapshot = { ...seasons.get().season };
    // This device deletes g1; a minute later another device scores g2.
    seasons.setSeason((prev) => ({
      ...prev,
      matchups: prev.matchups.filter((one) => one.id !== "g1"),
    }));
    sync.settle();
    await settled();
    clock += 60_000;
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("7", "7") }]);
    await settled();
    const undone = sync.guardUndo(snapshot, takenAt);
    expect(undone.matchups.map((one) => one.id)).toEqual(["g1", "g2", "Row 3"]);
    expect(undone.logs).toEqual({ g2: score("7", "7") });
  });
});

describe("what the review of 1.2 found", () => {
  it("takes a value the reader rewrites for what it reads as, not an edit made here for ever", async () => {
    const { cloud, seasons, setLogs, sync, cloudSeason } = setup();
    await settled();
    // A leading zero, and a Final with no score: the reader makes them "7" and not final.
    setLogs({ g1: { ...score("07", "3") }, g2: { ...score("", ""), isFinal: true } });
    sync.settle();
    await settled();
    expect(cloudSeason().logs.g1).toEqual(score("7", "3"));
    // Another device corrects both games; this device's versions do not win them back.
    cloud.edit(DOC_ID, [
      { path: ["logs", "g1"], value: score("5", "3") },
      { path: ["logs", "g2"], value: score("8", "1") },
    ]);
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(cloudSeason().logs).toEqual({ g1: score("5", "3"), g2: score("8", "1") });
    expect(seasons.get().season.logs).toMatchObject({ g1: score("5", "3"), g2: score("8", "1") });
  });

  it("sends a score changed back to what it was while its own write waited, typing all along", async () => {
    const { seasons, setLogs, typing, sync, cloudSeason } = setup();
    await settled();
    typing.now = true;
    setLogs({ g1: score("7", "0") });
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("7", "0") });
    // Still in the field, the score is taken back out.
    seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    typing.now = false;
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({});
  });

  it("sends a setting changed and changed back before its own write came back", async () => {
    const { cloud, seasons, sync, cloudSeason } = setup();
    await settled();
    cloud.hold();
    const flip = (winPoints: number) =>
      seasons.setSeason((prev) => ({ ...prev, settings: { ...prev.settings, winPoints } }));
    flip(3);
    sync.settle();
    await settled();
    flip(DEFAULT_SETTINGS.winPoints);
    sync.settle();
    await settled();
    cloud.release();
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(cloudSeason().settings.winPoints).toBe(DEFAULT_SETTINGS.winPoints);
    expect(seasons.get().season.settings.winPoints).toBe(DEFAULT_SETTINGS.winPoints);
  });

  it("takes in the latest of what waited while a field was typed in, a change since undone included", async () => {
    const { cloud, seasons, typing, sync } = setup();
    await settled();
    typing.now = true;
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("4", "2") }]);
    await settled();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], remove: true }]);
    await settled();
    typing.now = false;
    sync.settle();
    await settled();
    expect(seasons.get().season.logs).toEqual({});
  });

  it("writes no name back and forth between devices whose lists name the season differently", async () => {
    const cloud = memoryLeague();
    const unlabelled = { ...PARTS, settings: { ...PARTS.settings, seasonLabel: "" } };
    const one = setup({ cloud, parts: unlabelled, entry: { ...ENTRY, name: "Alpha" } });
    await settled();
    const two = setup({ cloud, parts: unlabelled, entry: { ...ENTRY, name: "Beta" } });
    await settled();
    two.setLogs({ g1: score("1", "0") });
    await vi.advanceTimersByTimeAsync(5_000);
    await settled();
    const writes = cloud.counts.writes;
    await vi.advanceTimersByTimeAsync(20_000);
    await settled();
    expect(cloud.counts.writes).toBe(writes);
    expect(one.seasons.get().season.logs).toEqual({ g1: score("1", "0") });
  });

  it("listens again after a listener ends, and is live once it hears the cloud", async () => {
    const { cloud, states, seasons } = setup();
    await settled();
    cloud.failWatch(DOC_ID, "unavailable");
    await settled();
    expect(last(states)).toBe("offline");
    await vi.advanceTimersByTimeAsync(2_000);
    await settled();
    expect(cloud.listeners(DOC_ID)).toBe(1);
    expect(last(states)).toBe("live");
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("3", "1") }]);
    await settled();
    expect(seasons.get().season.logs).toEqual({ g2: score("3", "1") });
  });

  it("keeps apart a season of the same id another device made a moment before this one", async () => {
    const cloud = memoryLeague();
    const { states, sync, setLogs } = setup({ cloud, parts: { ...PARTS, logs: {} } });
    // Both found no season; the other device's lands between this one's read and its write.
    cloud.interfere(() =>
      cloud.put(DOC_ID, docOf(PARTS, { ...ENTRY, createdAt: "2026-06-01T00:00:00.000Z" }))
    );
    await settled();
    setLogs({ g1: score("1", "1") });
    sync.settle();
    await settled();
    expect(last(states)).toBe("apart");
    const read = docToSeason(cloud.read(DOC_ID), DOC_ID);
    expect(read.ok && read.season.logs).toEqual({});
  });

  it("writes the season to storage before it keeps a base that holds it", async () => {
    const events: string[] = [];
    const { cloud } = setup({ events });
    await settled();
    events.length = 0;
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("6", "6") }]);
    await settled();
    const persisted = events.findIndex((one) => one.startsWith("persist") && one.includes("6"));
    const kept = events.findIndex((one) => one.startsWith("base"));
    expect(persisted).toBeGreaterThanOrEqual(0);
    expect(kept).toBeGreaterThan(persisted);
  });

  it("raises the season's write number by one with every write", async () => {
    const { cloud, setLogs, sync } = setup();
    await settled();
    expect(cloud.read(DOC_ID)?.rev).toBe(1);
    setLogs({ g1: score("1", "0") });
    sync.settle();
    await settled();
    expect(cloud.read(DOC_ID)?.rev).toBe(2);
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("2", "0") }]);
    await settled();
    setLogs({ g1: score("3", "0") });
    sync.settle();
    await settled();
    expect(cloud.read(DOC_ID)?.rev).toBe(4);
  });

  it("takes in, while a field is typed in, an arrival that changes nothing on screen", async () => {
    const { cloud, typing, setLogs, bases } = setup();
    await settled();
    typing.now = true;
    setLogs({ g1: score("3", "2") });
    // Another device writes the same game; this device's own change to it stands over theirs.
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("5", "5") }]);
    await settled();
    expect(bases.held.get(DOC_ID)?.rev).toBe(2);
    typing.now = false;
  });

  it("stops writing when a key too long for the cloud is added while live", async () => {
    const { cloud, seasons, states, sync } = setup();
    await settled();
    const writes = cloud.counts.writes;
    seasons.setSeason((prev) => ({
      ...prev,
      matchups: [...prev.matchups, game("x ".repeat(800), "A", "B")],
      logs: { g1: score("1", "0") },
    }));
    sync.settle();
    await settled();
    expect(last(states)).toBe("unstorable");
    expect(cloud.counts.writes).toBe(writes);
  });

  it("meets the cloud first from the copy's season as its base: a game deleted since stays gone", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    // This device's first meeting: the copy's season as the base, before any of the document's.
    bases.write(DOC_ID, { season: liveSeason(ENTRY, PARTS), rev: 0, landed: [] });
    // Since the copy, another device went live, deleted g2 and scored g1.
    const theirs: SeasonState = {
      ...PARTS,
      matchups: PARTS.matchups.filter(({ id }) => id !== "g2"),
      logs: { g1: score("5", "2") },
    };
    cloud.put(DOC_ID, seasonToDoc(liveSeason(ENTRY, theirs), 3));
    // And this device scored a game since it last met the copy.
    const { seasons, sync, states, cloudSeason } = setup({
      cloud,
      bases,
      parts: { ...PARTS, logs: { "Row 3": score("4", "4") } },
    });
    await settled();
    expect(last(states)).toBe("live");
    const both = { g1: score("5", "2"), "Row 3": score("4", "4") };
    expect(seasons.get().season.matchups.map(({ id }) => id)).toEqual(["g1", "Row 3"]);
    expect(seasons.get().season.logs).toEqual(both);
    sync.settle();
    await settled();
    expect(cloudSeason().matchups.map(({ id }) => id)).toEqual(["g1", "Row 3"]);
    expect(cloudSeason().logs).toEqual(both);
  });

  it("keeps everything either side holds when it meets the cloud with no base at all", async () => {
    const cloud = memoryLeague();
    const theirs: SeasonState = {
      ...PARTS,
      matchups: PARTS.matchups.filter(({ id }) => id !== "g2"),
      logs: { g1: score("5", "2") },
    };
    cloud.put(DOC_ID, seasonToDoc(liveSeason(ENTRY, theirs), 3));
    const { seasons } = setup({ cloud, parts: { ...PARTS, logs: { "Row 3": score("4", "4") } } });
    await settled();
    // Nothing tells a game deleted there from one added here: it stays.
    expect(seasons.get().season.matchups.map(({ id }) => id)).toContain("g2");
  });

  it("keeps apart a season made elsewhere since under a deleted season's id, base or none", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    // This device met the season before; it was deleted elsewhere, and another made there since.
    bases.write(DOC_ID, { season: liveSeason(ENTRY, PARTS), rev: 4, landed: [] });
    cloud.put(
      DOC_ID,
      docOf(
        { ...PARTS, logs: { g2: score("8", "0") } },
        {
          ...ENTRY,
          createdAt: "2027-05-01T00:00:00.000Z",
        }
      )
    );
    const writes = cloud.counts.writes;
    const { seasons, states } = setup({
      cloud,
      bases,
      parts: { ...PARTS, logs: { g1: score("1", "0") } },
    });
    await settled();
    expect(last(states)).toBe("apart");
    expect(cloud.counts.writes).toBe(writes);
    expect(seasons.get().season.logs).toEqual({ g1: score("1", "0") });
  });

  it("writes nothing over a season made elsewhere since under its id, before the listener says so", async () => {
    const { cloud, setLogs, sync, states } = setup();
    await settled();
    // Deleted and made again on another device; the listener has not said so yet.
    cloud.hold();
    cloud.remove(DOC_ID);
    cloud.put(DOC_ID, docOf(PARTS, { ...ENTRY, createdAt: "2027-05-01T00:00:00.000Z" }));
    const writes = cloud.counts.writes;
    setLogs({ g1: score("1", "0") });
    sync.settle();
    await settled();
    expect(last(states)).toBe("apart");
    expect(cloud.counts.writes).toBe(writes);
    cloud.release();
    await settled();
  });

  it("takes the cloud's season into an empty one whole, and is that season on every visit after", async () => {
    const cloud = memoryLeague();
    const made = "2026-11-01T00:00:00.000Z";
    cloud.put(DOC_ID, docOf(PARTS, { ...ENTRY, createdAt: made }));
    const bases = memoryBases();
    const adopted: [string, string][] = [];
    const empty = { ...PARTS, teams: [], matchups: [] };
    const first = setup({ cloud, bases, adopted, parts: empty });
    await settled();
    expect(last(first.states)).toBe("live");
    expect(first.seasons.get().season.teams).toEqual(PARTS.teams);
    expect(adopted).toEqual([["spring", made]]);
    first.sync.stop();
    await settled();
    // The next visit, with the season's entry as the adoption left it, adopts nothing more.
    const adoptedAgain: [string, string][] = [];
    const again = setup({
      cloud,
      bases,
      adopted: adoptedAgain,
      parts: first.seasons.get().season,
      entry: { ...ENTRY, createdAt: made },
    });
    await settled();
    expect(last(again.states)).toBe("live");
    expect(adoptedAgain).toEqual([]);
  });

  it("changes no season's creation time when it is the cloud's already", async () => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf(PARTS));
    const adopted: [string, string][] = [];
    const { states } = setup({ cloud, adopted });
    await settled();
    expect(last(states)).toBe("live");
    expect(adopted).toEqual([]);
  });

  it("keeps apart, even for a season holding nothing, one made at another moment than it met", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const empty = { ...PARTS, teams: [], matchups: [] };
    bases.write(DOC_ID, { season: liveSeason(ENTRY, empty), rev: 2, landed: [] });
    cloud.put(DOC_ID, docOf(PARTS, { ...ENTRY, createdAt: "2027-05-01T00:00:00.000Z" }));
    const { seasons, states } = setup({ cloud, bases, parts: empty });
    await settled();
    expect(last(states)).toBe("apart");
    expect(seasons.get().season.teams).toEqual([]);
  });

  it("keeps apart a season deleted and made again elsewhere while this device was offline", async () => {
    const { cloud, seasons, states } = setup();
    await settled();
    cloud.offline();
    await settled();
    cloud.remove(DOC_ID);
    cloud.put(
      DOC_ID,
      docOf(
        { ...PARTS, teams: [{ id: "X", name: "Club X" }], matchups: [] },
        { ...ENTRY, createdAt: "2027-05-01T00:00:00.000Z" }
      )
    );
    const writes = cloud.counts.writes;
    cloud.online();
    await settled();
    expect(last(states)).toBe("apart");
    expect(seasons.get().season.teams).toEqual(PARTS.teams);
    expect(cloud.counts.writes).toBe(writes);
  });

  it("keeps a change made on screen while its write was out, the write heard back first", async () => {
    const { cloud, seasons, setLogs, sync, cloudSeason } = setup();
    await settled();
    setLogs({ g1: score("7", "0") });
    // Cleared again after the write was read and before it came back.
    cloud.interfere(() => seasons.setSeason((prev) => ({ ...prev, logs: {} })));
    sync.settle();
    await settled();
    sync.settle();
    await settled();
    expect(seasons.get().season.logs).toEqual({});
    expect(cloudSeason().logs).toEqual({});
  });

  it("keeps a change made on screen while the season was first being made", async () => {
    const cloud = memoryLeague();
    const { seasons, sync, cloudSeason } = setup({
      cloud,
      parts: { ...PARTS, logs: { g1: score("1", "0") } },
    });
    // A score changes on screen between the season's first write being read and landing.
    cloud.interfere(() =>
      seasons.setSeason((prev) => ({ ...prev, logs: { g1: score("2", "0") } }))
    );
    await settled();
    sync.settle();
    await settled();
    expect(seasons.get().season.logs).toEqual({ g1: score("2", "0") });
    expect(cloudSeason().logs).toEqual({ g1: score("2", "0") });
  });

  it("keeps a season with an id too long for any key out of the cloud, read-only", async () => {
    const long = "x ".repeat(800);
    const cloud = memoryLeague();
    const { states } = setup({
      cloud,
      parts: {
        ...PARTS,
        matchups: [...PARTS.matchups, game(long, "A", "B")],
      },
    });
    await settled();
    expect(last(states)).toBe("unstorable");
    expect(cloud.read(DOC_ID)).toBeUndefined();
  });
});

/*
 * A write that reached the cloud with this device never told: the page closed while it was on its
 * way, or the answer was lost. The device then holds a score the document also holds and does not
 * know the document's is its own, so the score changed back to what it was before read as nothing
 * changed here, and the document's came back over it. These are the three sequences the fuzz
 * (`leagueSyncFuzz.test.ts`) reduced to, and the one way the cure could do harm.
 */
/** A base keeper a closed page can no longer write to. */
const untilClosed = (bases: ReturnType<typeof memoryBases>, page: { open: boolean }) => ({
  held: bases.held,
  writes: 0,
  read: bases.read,
  write: (docId: string, known: Known) => {
    if (page.open) bases.write(docId, known);
  },
  remove: bases.remove,
});

describe("a write that landed unheard", () => {
  it("keeps a score cleared on the page opened next, when the last page's write landed after it closed", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const page = { open: true };
    const first = setup({ cloud, bases: untilClosed(bases, page) });
    await settled();
    // A score entered, and the tab closed with its write on the way.
    first.setLogs({ g1: score("3", "2") });
    first.sync.stop();
    page.open = false;
    const left = first.stored.get("spring");
    if (!left) throw new Error("the season was not stored when the page closed");
    // The page opened next hears the document as it was, and is slow to hear the write land.
    cloud.hold();
    const second = setup({ cloud, bases, parts: { ...PARTS, ...left } });
    await settled();
    expect(last(second.states)).toBe("live");
    expect(second.cloudSeason().logs).toEqual({ g1: score("3", "2") });
    expect(bases.held.get(DOC_ID)?.rev).toBe(1);
    // The score was wrong, and is cleared: back to what the base holds.
    second.seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    cloud.release();
    await settled();
    expect(second.seasons.get().season.logs).toEqual({});
    second.sync.settle();
    await settled();
    expect(second.cloudSeason().logs).toEqual({});
    expect(second.seasons.get().season.logs).toEqual({});
  });

  it("sends the clear with the next write it makes, before it has heard the unheard write land", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const page = { open: true };
    const first = setup({ cloud, bases: untilClosed(bases, page) });
    await settled();
    first.setLogs({ g1: score("3", "2") });
    first.sync.stop();
    page.open = false;
    const left = first.stored.get("spring");
    if (!left) throw new Error("the season was not stored when the page closed");
    cloud.hold();
    const second = setup({ cloud, bases, parts: { ...PARTS, ...left } });
    await settled();
    // Cleared, and another game scored: the write that carries the 5-4 reads the document, finds
    // the 3-2 there as this device's own, and takes it out.
    second.seasons.setSeason((prev) => ({ ...prev, logs: { g2: score("5", "4") } }));
    second.sync.settle();
    await settled();
    expect(second.cloudSeason().logs).toEqual({ g2: score("5", "4") });
    cloud.release();
    await settled();
    expect(second.seasons.get().season.logs).toEqual({ g2: score("5", "4") });
  });

  it("keeps a score cleared while its write was out, when the write lands and the transaction fails", async () => {
    const { cloud, seasons, setLogs, sync, cloudSeason } = setup();
    await settled();
    setLogs({ g1: score("7", "0") });
    cloud.loseAnswer("fails");
    cloud.interfere(() => seasons.setSeason((prev) => ({ ...prev, logs: {} })));
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("7", "0") });
    expect(seasons.get().season.logs).toEqual({});
    // The retry of the write that failed sends the clear.
    await vi.advanceTimersByTimeAsync(2_000);
    await settled();
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({});
  });

  it("keeps a score cleared while its write was out, when the write lands and the transaction runs again", async () => {
    const { cloud, seasons, setLogs, sync, cloudSeason } = setup();
    await settled();
    setLogs({ g1: score("7", "0") });
    cloud.loseAnswer("runs again");
    cloud.interfere(() => seasons.setSeason((prev) => ({ ...prev, logs: {} })));
    sync.settle();
    await settled();
    expect(seasons.get().season.logs).toEqual({});
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({});
  });

  it("puts back a score cleared and entered again as it was, the clear having landed unheard", async () => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf({ ...PARTS, logs: { g1: score("4", "1") } }));
    const { seasons, setLogs, sync, cloudSeason } = setup({
      cloud,
      parts: { ...PARTS, logs: { g1: score("4", "1") } },
    });
    await settled();
    seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    cloud.loseAnswer("fails");
    cloud.interfere(() => setLogs({ g1: score("4", "1") }));
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({ g1: score("4", "1") });
    await vi.advanceTimersByTimeAsync(2_000);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("4", "1") });
  });

  it("takes another device's score for another device's, whatever this one tried to send", async () => {
    const { cloud, seasons, setLogs, sync, cloudSeason } = setup();
    await settled();
    // This device's 7-0 never lands: the connection is down.
    setLogs({ g1: score("7", "0") });
    cloud.offline();
    sync.settle();
    await settled();
    seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    cloud.online();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("2", "2") }]);
    await settled();
    sync.settle();
    await settled();
    expect(seasons.get().season.logs).toEqual({ g1: score("2", "2") });
    expect(cloudSeason().logs).toEqual({ g1: score("2", "2") });
  });

  it("never reads a write storage did not take as cleared here, when it landed unheard", async () => {
    const cloud = memoryLeague();
    const bases = memoryBases();
    const page = { open: true };
    const storage = { taking: true };
    const first = setup({ cloud, bases: untilClosed(bases, page), storage });
    await settled();
    // Another window has the turn: this one's score goes to the cloud and not to storage.
    storage.taking = false;
    first.setLogs({ g1: score("3", "2") });
    first.sync.stop();
    page.open = false;
    cloud.hold();
    // The page opened next is given the season as storage holds it: without the score.
    const second = setup({ cloud, bases, parts: PARTS });
    await settled();
    cloud.release();
    await settled();
    second.sync.settle();
    await settled();
    expect(second.cloudSeason().logs).toEqual({ g1: score("3", "2") });
    expect(second.seasons.get().season.logs).toEqual({ g1: score("3", "2") });
  });
});

/*
 * What an independent review of 8af53e2 found, and what the fuzz found once it could see them
 * (`leagueSyncFuzz.test.ts`). Another device is the store's own `edit`, or a second `setup`.
 */
describe("what the review of 8af53e2 found", () => {
  const ids = (season: { matchups: readonly Matchup[] }) => season.matchups.map((one) => one.id);
  /** The games put in `order`, one not yet held added where it is named. */
  const moved =
    (order: string[], added: Matchup[] = []) =>
    (prev: SeasonState) => ({
      ...prev,
      matchups: order.flatMap((id) => [...prev.matchups, ...added].filter((one) => one.id === id)),
    });
  const shared = (parts: SeasonState = PARTS) => {
    const cloud = memoryLeague();
    cloud.put(DOC_ID, docOf(parts));
    return cloud;
  };
  /** A device whose page can be closed with a write on its way, and opened again from storage. */
  const deviceOn = (cloud: ReturnType<typeof memoryLeague>, parts: SeasonState = PARTS) => {
    const bases = memoryBases();
    const open = (from: SeasonState) => {
      const life = { open: true };
      return { life, ...setup({ cloud, parts: from, bases: untilClosed(bases, life) }) };
    };
    let page = open(parts);
    return {
      get page() {
        return page;
      },
      close: () => {
        page.sync.stop();
        page.life.open = false;
      },
      reopen: () => {
        const left = page.stored.get("spring");
        page = open(left ? { ...parts, ...left } : parts);
      },
    };
  };
  /** Every page lets go of its field, and every timer runs, until nothing more is owed. */
  const settleAll = async (pages: { sync: { settle: () => void } }[]) => {
    for (let round = 0; round < 6; round += 1) {
      for (const page of pages) page.sync.settle();
      await vi.advanceTimersByTimeAsync(70_000);
      await settled();
    }
  };

  // The document ends holding neither the score sent nor what was known before it: a score
  // entered and corrected elsewhere, and a score corrected here and cleared elsewhere.
  it.each([
    ["correction", {}, { g1: score("4", "4") }],
    ["clear", { g1: score("1", "1") }, {}],
  ])(
    "leaves another device's %s of a score whose write landed unheard",
    async (_what, before, after) => {
      const parts = { ...PARTS, logs: before };
      const cloud = shared(parts);
      const a = deviceOn(cloud, parts);
      const b = setup({ cloud, parts });
      await settled();
      // Entered, and the tab closed with the write on its way: it lands, and is never heard.
      a.page.setLogs({ g1: score("3", "2") });
      a.close();
      await settled();
      expect(b.seasons.get().season.logs).toEqual({ g1: score("3", "2") });
      b.seasons.setSeason((prev) => ({ ...prev, logs: after }));
      b.sync.settle();
      await settled();
      expect(b.cloudSeason().logs).toEqual(after);
      // Opened again and nothing touched: the version heard is the one after the other device's.
      a.reopen();
      await settleAll([a.page, b]);
      expect(b.cloudSeason().logs).toEqual(after);
      expect(a.page.seasons.get().season.logs).toEqual(after);
      expect(b.seasons.get().season.logs).toEqual(after);
    }
  );

  /*
   * What sending a write that reads as never landed costs, pinned as it falls: one that did land,
   * unheard, and was then put back elsewhere to exactly what the document held before it. Nothing
   * in the document tells that from a commit lost on its way, and it is sent again
   * (docs/data/cloud-league-and-edits.md, "A write that lands unheard").
   */
  it.each([
    [
      "score entered here and cleared",
      (prev: SeasonState) => ({ ...prev, logs: { g1: score("3", "2") } }),
    ],
    [
      "team renamed here and renamed back",
      (prev: SeasonState) => ({
        ...prev,
        teams: prev.teams.map((team) => (team.id === "A" ? { ...team, name: "Aces" } : team)),
      }),
    ],
  ])("brings back a %s elsewhere, its write having landed unheard", async (_what, change) => {
    const told = ({ teams, logs }: SeasonState) => ({ teams, logs });
    const cloud = shared();
    const a = deviceOn(cloud);
    const b = setup({ cloud });
    await settled();
    a.page.seasons.setSeason(change);
    const changed = told(a.page.seasons.get().season);
    a.close();
    await settled();
    expect(told(b.seasons.get().season)).toEqual(changed);
    // Put back on the other device to what it was, which is what this one knew before its write.
    b.seasons.setSeason((prev) => ({ ...prev, ...told(PARTS) }));
    b.sync.settle();
    await settled();
    expect(told(b.cloudSeason())).toEqual(told(PARTS));
    a.reopen();
    await settleAll([a.page, b]);
    expect(told(b.cloudSeason())).toEqual(changed);
    expect(told(a.page.seasons.get().season)).toEqual(changed);
    expect(told(b.seasons.get().season)).toEqual(changed);
  });

  it("sends a score whose commit was lost, two writes having landed elsewhere before the document is next read", async () => {
    const cloud = shared();
    const a = deviceOn(cloud);
    const b = setup({ cloud });
    await settled();
    // Typed, and the connection gone before the commit reached the server: nothing lands, and the
    // device hears nothing more. It holds a note of the document's second write.
    a.page.setLogs({ g1: score("3", "2") });
    cloud.loseCommit();
    a.close();
    await settled();
    expect(b.cloudSeason().logs).toEqual({});
    // The day's other scores are entered elsewhere: the second write and the third.
    b.setLogs({ g2: score("5", "5") });
    b.sync.settle();
    await settled();
    b.setLogs({ "Row 3": score("6", "6") });
    b.sync.settle();
    await settled();
    // Back, the device reads the document two writes past its note, and without its score: as it
    // was known before the write, so the score is still to send.
    a.reopen();
    await settleAll([a.page, b]);
    const ended = { g1: score("3", "2"), g2: score("5", "5"), "Row 3": score("6", "6") };
    expect(b.cloudSeason().logs).toEqual(ended);
    expect(a.page.seasons.get().season.logs).toEqual(ended);
    expect(b.seasons.get().season.logs).toEqual(ended);
  });

  it("sends a reorder whose commit was lost, after the commit of a game deleted was lost too", async () => {
    const cloud = shared();
    const a = deviceOn(cloud);
    const b = setup({ cloud });
    await settled();
    // A game deleted here and the commit lost: nothing lands. The note of that write carries the
    // order too, which is written whole, without the game.
    a.page.seasons.setSeason(moved(["g2", "Row 3"]));
    cloud.loseCommit();
    a.page.sync.settle();
    await settled();
    // Then the two games left are swapped, and that commit is lost as well.
    a.page.seasons.setSeason(moved(["Row 3", "g2"]));
    cloud.loseCommit();
    a.close();
    await settled();
    expect(ids(b.cloudSeason())).toEqual(["g1", "g2", "Row 3"]);
    // Two scores entered elsewhere: the second write and the third.
    b.setLogs({ g2: score("5", "5") });
    b.sync.settle();
    await settled();
    b.setLogs({ "Row 3": score("6", "6") });
    b.sync.settle();
    await settled();
    // Back, the device reads both notes off the third write. The document's order is as it was
    // before either: neither landed, and the swap is still to send, with the deletion.
    a.reopen();
    await settleAll([a.page, b]);
    expect(ids(b.cloudSeason())).toEqual(["Row 3", "g2"]);
    expect(ids(a.page.seasons.get().season)).toEqual(["Row 3", "g2"]);
    expect(ids(b.seasons.get().season)).toEqual(["Row 3", "g2"]);
  });

  it("sends a score typed over another device's clear, its commit lost and the clear never taken in", async () => {
    const parts = { ...PARTS, logs: { g1: score("4", "1") } };
    const cloud = shared(parts);
    const a = deviceOn(cloud, parts);
    await settled();
    // The score is cleared elsewhere, and the listener here is slow: this device still knows it.
    cloud.hold();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], remove: true }]);
    // A new score typed over it. The write is planned on the document as cleared, and is lost.
    a.page.setLogs({ g1: score("3", "2") });
    cloud.loseCommit();
    a.close();
    await settled();
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("5", "5") }]);
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("6", "6") }]);
    cloud.release();
    // Back, the document holds no score for the game: not what this device knew before the write,
    // but what the write was planned over, so the write never landed and the score is to send.
    a.reopen();
    await settleAll([a.page]);
    const ended = { g1: score("3", "2"), g2: score("6", "6") };
    expect(a.page.cloudSeason().logs).toEqual(ended);
    expect(a.page.seasons.get().season.logs).toEqual(ended);
  });

  it("leaves a game deleted elsewhere, its write here having landed unheard and been written past", async () => {
    const cloud = shared();
    const a = deviceOn(cloud);
    await settled();
    // A game added, its write landing with the answer lost, and the listener slow.
    cloud.hold();
    a.page.seasons.setSeason(moved(["g1", "g2", "Row 3", "g4"], [game("g4", "B", "D")]));
    cloud.loseAnswer("fails");
    a.page.sync.settle();
    await settled();
    expect(ids(a.page.cloudSeason())).toEqual(["g1", "g2", "Row 3", "g4"]);
    // A score from elsewhere, then one from here: this device's next write is planned on the
    // document's third, which holds the game, and lands as its fourth.
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("1", "1") }]);
    a.page.setLogs({ g2: score("5", "5") });
    a.page.sync.settle();
    await settled();
    expect(a.page.cloudSeason().logs).toEqual({ g1: score("1", "1"), g2: score("5", "5") });
    // The tab closes having heard none of it, and the game is deleted on another device.
    a.close();
    cloud.release();
    const b = setup({ cloud });
    await settled();
    b.seasons.setSeason(moved(["g1", "g2", "Row 3"]));
    b.sync.settle();
    await settled();
    expect(ids(b.cloudSeason())).toEqual(["g1", "g2", "Row 3"]);
    // Back, the document is as it was before the game was added: but the write that added it was
    // read as landed off the document's third, and the deletion is another device's.
    a.reopen();
    await settleAll([a.page, b]);
    expect(ids(b.cloudSeason())).toEqual(["g1", "g2", "Row 3"]);
    expect(ids(a.page.seasons.get().season)).toEqual(["g1", "g2", "Row 3"]);
  });

  it("takes a correction made elsewhere to a score this device and another had entered alike", async () => {
    const cloud = shared();
    const a = deviceOn(cloud);
    await settled();
    // The same score entered on two devices, the other's first and the listener here slow: this
    // one finds it in the document when it goes to send, and has nothing to send.
    cloud.hold();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("3", "2") }]);
    a.page.setLogs({ g1: score("3", "2") });
    a.page.sync.settle();
    await settled();
    a.close();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("4", "4") }]);
    cloud.release();
    // Back: the score on screen is one the document held, not a change still to send.
    a.reopen();
    await settleAll([a.page]);
    expect(a.page.cloudSeason().logs).toEqual({ g1: score("4", "4") });
    expect(a.page.seasons.get().season.logs).toEqual({ g1: score("4", "4") });
  });

  it("leaves a correction heard after the answer was lost, no page having closed", async () => {
    const cloud = shared();
    const { setLogs, sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    cloud.hold();
    setLogs({ g1: score("3", "2") });
    cloud.loseAnswer("fails");
    sync.settle();
    await settled();
    // Corrected elsewhere, and the listener ends before it has brought either write.
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("4", "4") }]);
    cloud.failWatch(DOC_ID, "unavailable");
    cloud.release();
    await settleAll([{ sync }]);
    expect(cloudSeason().logs).toEqual({ g1: score("4", "4") });
    expect(seasons.get().season.logs).toEqual({ g1: score("4", "4") });
  });

  it("writes nothing back from an arrival taken in while a write is out", async () => {
    const parts = { ...PARTS, logs: { g2: score("1", "1") } };
    const cloud = shared(parts);
    const { setLogs, sync, seasons, typing, cloudSeason } = setup({ cloud, parts });
    await settled();
    // Another device's 5-5 waits on the field being typed in.
    typing.now = true;
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("5", "5") }]);
    await settled();
    setLogs({ g1: score("3", "2") });
    // The write goes on the idle timer; before it commits the other device corrects g2 again,
    // and the page lets go of the field.
    cloud.interfere(() => {
      cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("2", "2") }]);
      typing.now = false;
      sync.settle();
    });
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    await settleAll([{ sync }]);
    const ended = { g1: score("3", "2"), g2: score("2", "2") };
    expect(cloudSeason().logs).toEqual(ended);
    expect(seasons.get().season.logs).toEqual(ended);
  });

  it("leaves another device's clear alone when a clear here lost to it and was undone", async () => {
    const parts = { ...PARTS, logs: { g1: score("4", "1") } };
    const cloud = shared(parts);
    const { setLogs, sync, seasons, cloudSeason } = setup({ cloud, parts });
    await settled();
    seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    // The other device's clear takes the number this one's was sent for, and the person here
    // undoes theirs before they have seen it: the undo answers a clear that never was.
    cloud.interfere(() => {
      cloud.edit(DOC_ID, [{ path: ["logs", "g1"], remove: true }]);
      setLogs({ g1: score("4", "1") });
    });
    sync.settle();
    await settleAll([{ sync }]);
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({});
  });

  it("sends a score whose write lost the race for its number, the version of that number heard", async () => {
    const cloud = shared();
    const { setLogs, sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    setLogs({ g1: score("3", "2") });
    // Noted as the document's second write, which another device's then is; and no second try.
    cloud.interfere(() => {
      cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("5", "5") }]);
      cloud.failNext("unavailable");
    });
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g2: score("5", "5") });
    // The second write is heard, and is not this device's: the score is still to send.
    expect(seasons.get().season.logs).toEqual({ g1: score("3", "2"), g2: score("5", "5") });
    await settleAll([{ sync }]);
    expect(cloudSeason().logs).toEqual({ g1: score("3", "2"), g2: score("5", "5") });
  });

  it("counts the whole of a write that landed after a commit of part of it was lost", async () => {
    const cloud = shared();
    const { setLogs, sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    // One score sent and the commit lost; sent again with a second beside it, which lands with
    // its answer lost. Two notes of the document's second write, and the listener slow.
    cloud.hold();
    setLogs({ g1: score("3", "2") });
    cloud.loseCommit();
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({});
    setLogs({ g2: score("5", "5") });
    cloud.loseAnswer("fails");
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("3", "2"), g2: score("5", "5") });
    // The second score cleared before the write is heard: it holds both notes, and is the one
    // with both scores, so the clear is a change made here.
    seasons.setSeason((prev) => ({ ...prev, logs: { g1: score("3", "2") } }));
    cloud.release();
    await settleAll([{ sync }]);
    expect(cloudSeason().logs).toEqual({ g1: score("3", "2") });
    expect(seasons.get().season.logs).toEqual({ g1: score("3", "2") });
  });

  it("sends a score whose write never landed, once only a later version is heard", async () => {
    // This device's note says the score was sent as the second write, which another device's then
    // was, and the version it hears next is the third, without the score: as the document was
    // known before the write, so the score is still to send. A score that landed and was cleared
    // elsewhere reads the same, and is sent again too (the pin above).
    const cloud = shared();
    const a = deviceOn(cloud);
    await settled();
    a.page.setLogs({ g1: score("3", "2") });
    cloud.interfere(() => {
      cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("5", "5") }]);
      cloud.failNext("unavailable");
    });
    a.close();
    await settled();
    cloud.edit(DOC_ID, [{ path: ["logs", "g2"], value: score("6", "6") }]);
    a.reopen();
    await settleAll([a.page]);
    const ended = { g1: score("3", "2"), g2: score("6", "6") };
    expect(a.page.cloudSeason().logs).toEqual(ended);
    expect(a.page.seasons.get().season.logs).toEqual(ended);
  });

  it("takes in another device's reorder that landed while a game added here was being sent", async () => {
    const cloud = shared();
    const { sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    seasons.setSeason((prev) => ({
      ...prev,
      matchups: [...prev.matchups, game("g4", "B", "D")],
    }));
    cloud.interfere(() => cloud.edit(DOC_ID, [{ path: ["order"], value: ["g2", "Row 3", "g1"] }]));
    sync.settle();
    await settleAll([{ sync }]);
    expect(ids(cloudSeason())).toEqual(["g2", "Row 3", "g1", "g4"]);
    expect(ids(seasons.get().season)).toEqual(["g2", "Row 3", "g1", "g4"]);
  });

  it("keeps a reorder made after one that landed unheard, a game added elsewhere since", async () => {
    const cloud = shared();
    const a = setup({ cloud });
    const b = setup({ cloud });
    await settled();
    // Moved here, and the answer lost; the listener is slow to bring anything.
    cloud.hold();
    a.seasons.setSeason(moved(["g2", "Row 3", "g1"]));
    cloud.loseAnswer("fails");
    a.sync.settle();
    await settled();
    b.seasons.setSeason((prev) => ({
      ...prev,
      matchups: [...prev.matchups, game("g4", "B", "D")],
    }));
    b.sync.settle();
    await settled();
    expect(ids(b.cloudSeason())).toEqual(["g2", "Row 3", "g1", "g4"]);
    // Moved again here; the listener ends and starts again at the version with the added game.
    a.seasons.setSeason(moved(["Row 3", "g1", "g2"]));
    cloud.failWatch(DOC_ID, "unavailable");
    cloud.release();
    await settleAll([a, b]);
    expect(ids(b.cloudSeason())).toEqual(["Row 3", "g1", "g2", "g4"]);
    expect(ids(a.seasons.get().season)).toEqual(["Row 3", "g1", "g2", "g4"]);
    expect(ids(b.seasons.get().season)).toEqual(["Row 3", "g1", "g2", "g4"]);
  });

  it("keeps a game where it was put among the others before its first write, on one device alone", async () => {
    const cloud = shared();
    const { sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    // Added and moved up the list in one go. The merge puts a game one side added after the games
    // both hold, so the first write leaves it last, and the place it was given goes in a second.
    seasons.setSeason(moved(["g1", "g4", "g2", "Row 3"], [game("g4", "B", "D")]));
    sync.settle();
    await settled();
    expect(ids(cloudSeason())).toEqual(["g1", "g2", "Row 3", "g4"]);
    await settleAll([{ sync }]);
    expect(ids(cloudSeason())).toEqual(["g1", "g4", "g2", "Row 3"]);
    expect(ids(seasons.get().season)).toEqual(["g1", "g4", "g2", "Row 3"]);
  });

  it("keeps a reorder made before a write came back that had left a game added here last", async () => {
    const cloud = shared();
    const { sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    // A game added and moved up the list; the listener is slow to bring the write back.
    cloud.hold();
    seasons.setSeason(moved(["g1", "g4", "g2", "Row 3"], [game("g4", "B", "D")]));
    sync.settle();
    await settled();
    expect(ids(cloudSeason())).toEqual(["g1", "g2", "Row 3", "g4"]);
    // Moved again, and only then is the write heard: no other device has moved anything.
    seasons.setSeason(moved(["g4", "g2", "Row 3", "g1"]));
    cloud.release();
    await settleAll([{ sync }]);
    expect(ids(cloudSeason())).toEqual(["g4", "g2", "Row 3", "g1"]);
    expect(ids(seasons.get().season)).toEqual(["g4", "g2", "Row 3", "g1"]);
  });

  it("keeps a reorder made on a page opened with the last page's write on its way, a game added on each side", async () => {
    const cloud = shared();
    const a = deviceOn(cloud);
    const b = setup({ cloud });
    await settled();
    // A game added elsewhere, which the page here is slow to hear of; one added here, and the tab
    // closed and opened again with the write on its way.
    cloud.hold();
    b.seasons.setSeason(moved(["g1", "g2", "Row 3", "g5"], [game("g5", "A", "D")]));
    b.sync.settle();
    await settled();
    a.page.seasons.setSeason(moved(["g1", "g2", "Row 3", "g4"], [game("g4", "B", "D")]));
    a.close();
    a.reopen();
    await settled();
    // The page opened hears the version its last write was planned on, and not yet the write.
    expect(ids(a.page.seasons.get().season)).toEqual(["g1", "g2", "Row 3", "g5", "g4"]);
    a.page.seasons.setSeason(moved(["g2", "Row 3", "g5", "g4", "g1"]));
    cloud.release();
    await settleAll([a.page, b]);
    expect(ids(b.cloudSeason())).toEqual(["g2", "Row 3", "g5", "g4", "g1"]);
    expect(ids(a.page.seasons.get().season)).toEqual(["g2", "Row 3", "g5", "g4", "g1"]);
    expect(ids(b.seasons.get().season)).toEqual(["g2", "Row 3", "g5", "g4", "g1"]);
  });

  it("leaves a reorder made elsewhere after a write of the last page's that carried another's, the version it was planned on taken in since", async () => {
    const cloud = shared();
    const a = deviceOn(cloud);
    const b = setup({ cloud });
    await settled();
    // Moved elsewhere, which the page here is slow to hear of; a game added here, and the tab
    // closed and opened again with the write on its way: it carries the other device's order.
    cloud.hold();
    b.seasons.setSeason(moved(["Row 3", "g1", "g2"]));
    b.sync.settle();
    await settled();
    a.page.seasons.setSeason(moved(["g1", "g2", "Row 3", "g4"], [game("g4", "B", "D")]));
    a.close();
    a.reopen();
    await settled();
    expect(ids(a.page.seasons.get().season)).toEqual(["Row 3", "g1", "g2", "g4"]);
    // Moved back elsewhere. The page here hears neither write, and reads the document only for a
    // write of its own.
    b.seasons.setSeason(moved(["g1", "g2", "Row 3"]));
    b.sync.settle();
    await settled();
    expect(ids(b.cloudSeason())).toEqual(["g1", "g2", "Row 3", "g4"]);
    a.page.setLogs({ g1: score("3", "2") });
    a.page.sync.settle();
    await settled();
    expect(ids(b.cloudSeason())).toEqual(["g1", "g2", "Row 3", "g4"]);
    cloud.release();
    await settleAll([a.page, b]);
    expect(ids(b.cloudSeason())).toEqual(["g1", "g2", "Row 3", "g4"]);
    expect(b.cloudSeason().logs).toEqual({ g1: score("3", "2") });
    expect(ids(a.page.seasons.get().season)).toEqual(["g1", "g2", "Row 3", "g4"]);
    expect(ids(b.seasons.get().season)).toEqual(["g1", "g2", "Row 3", "g4"]);
  });

  it("lays no version older than its own write over what was changed here since", async () => {
    const parts = { ...PARTS, logs: { g1: score("1", "3") } };
    const cloud = shared(parts);
    const { setLogs, sync, seasons, cloudSeason } = setup({ cloud, parts });
    await settled();
    // Another device's correction, which this device's listener is slow to bring.
    cloud.hold();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("1", "9") }]);
    // Corrected here too: the write reads the other device's 1-9 and lands over it.
    setLogs({ g1: score("2", "2") });
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("2", "2") });
    // Then cleared here, and only now does the listener bring the 1-9.
    seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    cloud.release();
    await settled();
    expect(seasons.get().season.logs).toEqual({});
    await settleAll([{ sync }]);
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({});
  });

  it("keeps a clear made after a write whose answer was lost, the version it went over heard late", async () => {
    const cloud = shared();
    const { setLogs, sync, seasons, cloudSeason } = setup({ cloud });
    await settled();
    // Another device's score, which this device's listener is slow to bring.
    cloud.hold();
    cloud.edit(DOC_ID, [{ path: ["logs", "g1"], value: score("1", "9") }]);
    // A score typed here, never having seen that one: the write reads the 1-9 and lands over it,
    // and its answer is lost.
    setLogs({ g1: score("2", "2") });
    cloud.loseAnswer("fails");
    sync.settle();
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("2", "2") });
    // Cleared here, and only now does the listener bring the 1-9, and this device's write after.
    seasons.setSeason((prev) => ({ ...prev, logs: {} }));
    cloud.release();
    await settled();
    expect(seasons.get().season.logs).toEqual({});
    await settleAll([{ sync }]);
    expect(cloudSeason().logs).toEqual({});
    expect(seasons.get().season.logs).toEqual({});
  });
});

/*
 * A whole-browser restore while League is kept live (`applyFullBackup`, then the page opening the
 * restored active season). Storage holds the backup's seasons; what the live store held of the
 * season it watched is what the restore replaced.
 */
describe("a restore while live", () => {
  const fall: SeasonState = {
    ...PARTS,
    teams: [
      { id: "X", name: "Club X" },
      { id: "Y", name: "Club Y" },
    ],
    matchups: [game("f1", "X", "Y")],
    settings: { ...DEFAULT_SETTINGS, seasonLabel: "Fall" },
  };

  it("never writes the season it watched back over the restored one, nor sends it", async () => {
    const { cloud, seasons, events, setLogs, cloudSeason, replacements } = setup();
    await settled();
    // A score typed here, not yet sent, then a backup restored that opens Fall.
    setLogs({ g1: score("9", "0") });
    const writes = cloud.counts.writes;
    events.length = 0;
    replacements.count += 1;
    seasons.open("fall", fall);
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    await settled();
    // Spring as it was before the restore is neither stored again nor sent: it was replaced.
    expect(events.filter((event) => event.startsWith("persist spring"))).toEqual([]);
    expect(cloudSeason().logs).toEqual({});
    // Fall is met as a season of its own.
    expect(cloud.counts.writes).toBe(writes + 1);
    const fallDoc = docToSeason(cloud.read(seasonDocId("fall")), seasonDocId("fall"));
    expect(fallDoc.ok && fallDoc.season.matchups.map((one) => one.id)).toEqual(["f1"]);
  });

  it("sends the open season as restored, against the version last heard", async () => {
    const { cloud, seasons, cloudSeason, setLogs, replacements, bases } = setup();
    await settled();
    setLogs({ g1: score("4", "2"), g2: score("1", "0") });
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("4", "2"), g2: score("1", "0") });
    expect(bases.held.get(DOC_ID)).toBeDefined();
    // The backup was taken before g2 was scored, and holds g1 as 5-2.
    replacements.count += 1;
    seasons.open("spring", { ...PARTS, logs: { g1: score("5", "2") } });
    await settled();
    await vi.advanceTimersByTimeAsync(700);
    await settled();
    expect(cloudSeason().logs).toEqual({ g1: score("5", "2") });
    expect(cloud.counts.writes).toBeGreaterThan(0);
  });

  it("keeps apart a season the restore put under the open id that is not the cloud's", async () => {
    const entry = { ...ENTRY };
    const { cloud, seasons, cloudSeason, states, replacements } = setup({ entry });
    await settled();
    const before = cloudSeason();
    // Another season, made at another moment, restored under the same id: the season list's
    // entry says when it was made, as storage's does after a restore.
    replacements.count += 1;
    entry.createdAt = "2026-09-01T00:00:00.000Z";
    seasons.open("spring", { ...fall, settings: { ...fall.settings, seasonLabel: "Spring" } });
    await settled();
    await vi.advanceTimersByTimeAsync(5_000);
    await settled();
    expect(cloudSeason().matchups).toEqual(before.matchups);
    expect(cloud.counts.writes).toBe(1);
    expect(last(states)).toBe("apart");
  });
});
