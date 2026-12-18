import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeasonStore, type SeasonState } from "../../seasonStore";
import { DEFAULT_SETTINGS, type GameLog, type Matchup } from "../../types";
import type { Known } from "../leagueBase";
import { docToSeason, readBack, sameContent, seasonDocId, seasonToDoc } from "../leagueDocs";
import { fieldsChanged, liveSeason, sameSeason, unsaved, type SeasonEntry } from "../leagueLive";
import type { LeagueStore } from "../leagueStore";
import { startLeagueSync } from "../leagueSync";
import { memoryLeague } from "./memoryLeague";

/*
 * Two or three devices keeping one season live through `startLeagueSync` itself, over the store in
 * memory, each doing at random what a person and a connection do: scores entered, cleared and
 * corrected, games added, deleted and reordered, a team renamed, a field typed in, arrivals held
 * back and let go, the connection lost and found, the page reloaded, the page killed where it
 * stands, and a write landing with its answer lost. Then everything is let settle, and three
 * things must hold:
 *
 * - every device shows the season the document holds, and is live;
 * - a score only one device ever touched is as that device left it;
 * - a game added and never deleted is there.
 *
 * The second is the one a person would notice: an edit made here, replaced by an older value. It is
 * what found the stale retry timer (`schedule`, in `leagueSync.ts`) and then the write that landed
 * unheard (`tried`): before that one was noted, 3 of these 300 runs and 18 of the first 3,000 ended
 * with a cleared score back, and none of 12,000 after. The sequences those reduce to are tests of
 * their own in `leagueSync.test.ts` ("a write that landed unheard").
 *
 * 300 runs here, in about six seconds. `LEAGUE_FUZZ_RUNS=12000 npx vitest run` on this file is the
 * long one, some four minutes, for a change to the live store.
 */

const ENTRY: SeasonEntry = { id: "spring", name: "Spring", createdAt: "2027-02-01T00:00:00.000Z" };
const DOC_ID = seasonDocId("spring");
const START_AT = new Date("2027-04-03T18:00:00.000Z");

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
const START: SeasonState = {
  teams: ["A", "B", "C", "D"].map((id) => ({ id, name: `Club ${id}` })),
  matchups: [game("g1", "A", "B"), game("g2", "C", "D"), game("g3", "A", "C")],
  logs: {},
  bracketLogs: {},
  settings: { ...DEFAULT_SETTINGS, seasonLabel: "Spring" },
};

/** A seeded generator (mulberry32): the same run for the same seed, on any machine. */
const seeded = (seed: number) => {
  let state = seed | 0;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

const turns = async (): Promise<void> => {
  for (let round = 0; round < 40; round += 1) await Promise.resolve();
};
const pass = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await turns();
};

type Cloud = ReturnType<typeof memoryLeague>;

/**
 * One device: what its storage holds and the base it keeps, both outliving the page, and the page
 * open on it. A page that is closed hears nothing and runs nothing more, and nothing it does
 * reaches storage; a write it had already sent lands all the same, which is the case in hand.
 */
const deviceOn = (cloud: Cloud, name: string) => {
  const bases = new Map<string, Known>();
  let stored: SeasonState = structuredClone(START);

  const open = () => {
    const life = { open: true };
    const seasons = createSeasonStore({ id: "spring", season: structuredClone(stored) });
    const typing = { now: false };
    const view = { state: "" };
    const store: LeagueStore = {
      ...cloud.store,
      watch: (docId, heard) =>
        cloud.store.watch(docId, {
          next: (remote, fromServer) => {
            if (life.open) heard.next(remote, fromServer);
          },
          error: (error) => {
            if (life.open) heard.error(error);
          },
        }),
      update: (docId, plan) =>
        life.open
          ? cloud.store.update(docId, (remote) => {
              // A transaction run again after its page has gone has nobody to run it.
              if (!life.open) throw new Error("the page is closed");
              return plan(remote);
            })
          : new Promise(() => {}),
    };
    const sync = startLeagueSync({
      store,
      seasons,
      entryOf: () => ENTRY,
      bases: {
        read: (docId) => bases.get(docId) ?? null,
        write: (docId, known) => {
          if (life.open) bases.set(docId, structuredClone(known));
        },
        remove: (docId) => {
          if (life.open) bases.delete(docId);
        },
      },
      persist: (_id, parts) => {
        if (!life.open) return false;
        stored = structuredClone(parts);
        return true;
      },
      editing: () => typing.now,
      onState: (state) => {
        if (life.open) view.state = state.kind;
      },
    });
    return { life, seasons, typing, view, sync };
  };

  let page = open();
  return {
    name,
    get page() {
      return page;
    },
    /** What storage holds, which is all a page killed where it stands leaves behind. */
    stored: () => stored,
    /** The tab closed and opened again: it sends what it owes on the way out. */
    reload: () => {
      page.sync.stop();
      page.life.open = false;
      page = open();
    },
    /** The tab killed where it stands, and opened again. */
    kill: () => {
      page.life.open = false;
      page = open();
    },
  };
};

type Outcome = { ok: true } | { ok: false; why: string; trace: string[] };

const run = async (seed: number, devices: number, steps: number): Promise<Outcome> => {
  vi.clearAllTimers();
  vi.setSystemTime(START_AT);
  const rand = seeded(seed);
  const pick = <T>(list: readonly T[]): T => {
    const one = list[Math.floor(rand() * list.length)];
    if (one === undefined) throw new Error("nothing to pick from");
    return one;
  };
  const cloud = memoryLeague();
  cloud.put(DOC_ID, seasonToDoc(liveSeason(ENTRY, START), 1));
  let made = 0;
  // Each score by who has touched it, as it was last left; and each game added, by whom.
  const touched = new Map<string, { by: Set<string>; last: GameLog | null; deleted: boolean }>();
  const note = (id: string, by: string, last: GameLog | null, deleted = false) => {
    const one = touched.get(id) ?? { by: new Set<string>(), last: null, deleted: false };
    one.by.add(by);
    one.last = last;
    one.deleted = one.deleted || deleted;
    touched.set(id, one);
  };
  const added = new Set<string>();
  const trace: string[] = [];
  const all = Array.from({ length: devices }, (_, index) => deviceOn(cloud, `D${index + 1}`));
  await pass(10);

  for (let step = 0; step < steps; step += 1) {
    const device = pick(all);
    const { seasons, typing, view, sync } = device.page;
    const roll = rand();
    const season = seasons.get().season;
    const live = view.state === "live";
    let did = "";
    if (roll < 0.3 && live && season.matchups.length > 0) {
      const id = pick(season.matchups).id;
      const entered = score(String(Math.floor(rand() * 9)), String(Math.floor(rand() * 9)));
      seasons.setSeason((prev) => ({ ...prev, logs: { ...prev.logs, [id]: entered } }));
      did = `score ${id} ${entered.awayRuns}-${entered.homeRuns}`;
      note(id, device.name, entered);
    } else if (roll < 0.36 && live && Object.keys(season.logs).length > 0) {
      const id = pick(Object.keys(season.logs));
      seasons.setSeason((prev) => {
        const { [id]: _cleared, ...rest } = prev.logs;
        return { ...prev, logs: rest };
      });
      did = `clear ${id}`;
      note(id, device.name, null);
    } else if (roll < 0.46 && live) {
      made += 1;
      const id = `n${made}`;
      const one = game(id, pick(["A", "B"]), pick(["C", "D"]));
      seasons.setSeason((prev) => ({ ...prev, matchups: [...prev.matchups, one] }));
      did = `add ${id}`;
      added.add(id);
    } else if (roll < 0.52 && live && season.matchups.length > 1) {
      const id = pick(season.matchups).id;
      seasons.setSeason((prev) => {
        const { [id]: _gone, ...rest } = prev.logs;
        return { ...prev, matchups: prev.matchups.filter((one) => one.id !== id), logs: rest };
      });
      did = `delete ${id}`;
      note(id, device.name, null, true);
    } else if (roll < 0.58 && live) {
      const id = pick(["A", "B", "C", "D"]);
      const named = `Club ${id}${Math.floor(rand() * 5)}`;
      seasons.setSeason((prev) => ({
        ...prev,
        teams: prev.teams.map((team) => (team.id === id ? { ...team, name: named } : team)),
      }));
      did = `rename ${id} ${named}`;
    } else if (roll < 0.62 && live && season.matchups.length > 2) {
      seasons.setSeason((prev) => ({
        ...prev,
        matchups: [...prev.matchups.slice(1), ...prev.matchups.slice(0, 1)],
      }));
      did = "reorder";
    } else if (roll < 0.68) {
      typing.now = !typing.now;
      if (!typing.now) sync.settle();
      did = `typing ${typing.now}`;
    } else if (roll < 0.72) {
      cloud.hold();
      did = "hold";
    } else if (roll < 0.78) {
      cloud.release();
      did = "release";
    } else if (roll < 0.8) {
      cloud.offline();
      did = "offline";
    } else if (roll < 0.84) {
      cloud.online();
      did = "online";
    } else if (roll < 0.87) {
      device.reload();
      did = "reload";
    } else if (roll < 0.89) {
      // What was on screen and not yet in storage goes with the page: nobody's to keep.
      const kept = device.stored();
      for (const id of new Set([...Object.keys(season.logs), ...Object.keys(kept.logs)]))
        if (!sameContent(season.logs[id], kept.logs[id])) note(id, "the page killed", null);
      for (const one of season.matchups)
        if (!kept.matchups.some((held) => held.id === one.id)) {
          added.delete(one.id);
          if (touched.has(one.id)) note(one.id, "the page killed", null);
        }
      device.kill();
      did = "kill";
    } else if (roll < 0.92) {
      const then = pick(["fails", "runs again"] as const);
      cloud.loseAnswer(then);
      did = `answer lost, ${then}`;
    } else {
      const ms = pick([0, 5, 100, 400, 800, 3000]);
      await pass(ms);
      did = `wait ${ms}`;
    }
    await turns();
    trace.push(`${step} ${device.name} ${did} [${all.map((one) => one.page.view.state).join()}]`);
  }

  // Everything settles: connected, arrivals let go, nobody typing, every timer run.
  cloud.online();
  cloud.release();
  for (const device of all) {
    device.page.typing.now = false;
    device.page.sync.settle();
  }
  for (let round = 0; round < 12; round += 1) {
    await pass(70_000);
    for (const device of all) device.page.sync.settle();
  }

  const fail = (why: string): Outcome => ({ ok: false, why: `seed ${seed}: ${why}`, trace });
  const read = docToSeason(cloud.read(DOC_ID), DOC_ID);
  if (!read.ok) return fail(`the document is ${read.reason}`);
  const held = unsaved(read.season);
  for (const device of all) {
    if (device.page.view.state !== "live")
      return fail(`${device.name} ended ${device.page.view.state}`);
    const shown = readBack(liveSeason(ENTRY, device.page.seasons.get().season));
    if (!sameSeason(shown, held))
      return fail(`${device.name} differs at ${fieldsChanged(held, shown).join(", ")}`);
  }
  const text = (log: GameLog | null | undefined) =>
    log ? `${log.awayRuns}-${log.homeRuns}` : "none";
  for (const [id, one] of touched) {
    if (one.deleted || one.by.size !== 1) continue;
    if (!held.matchups.some((kept) => kept.id === id))
      return fail(`game ${id}, never deleted, is gone`);
    if (text(held.logs[id]) !== text(one.last))
      return fail(
        `the score of ${id}, touched by ${[...one.by].join()} alone, is ` +
          `${text(held.logs[id])}, left as ${text(one.last)}`
      );
  }
  for (const id of added)
    if (!touched.get(id)?.deleted && !held.matchups.some((kept) => kept.id === id))
      return fail(`game ${id}, added and never deleted, is gone`);
  return { ok: true };
};

const RUNS = Number(import.meta.env.LEAGUE_FUZZ_RUNS ?? 300);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a season kept live on several devices at once", () => {
  it(
    `ends the same on every device with no edit lost, over ${RUNS} seeded runs`,
    async () => {
      const failed: Outcome[] = [];
      for (let seed = 1; seed <= RUNS; seed += 1) {
        const out = await run(seed, seed % 3 === 0 ? 3 : 2, 60);
        if (!out.ok) failed.push(failed.length === 0 ? out : { ...out, trace: [] });
      }
      expect(failed).toEqual([]);
    },
    Math.max(60_000, RUNS * 100)
  );
});
