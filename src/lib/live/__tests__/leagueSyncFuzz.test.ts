import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeasonStore, type SeasonState } from "../../seasonStore";
import { DEFAULT_SETTINGS, type GameLog, type Matchup } from "../../types";
import type { Known } from "../leagueBase";
import {
  decodeKey,
  docToSeason,
  isRecord,
  readBack,
  seasonDocId,
  seasonToDoc,
  type LeagueDocChange,
} from "../leagueDocs";
import { fieldsChanged, liveSeason, sameSeason, unsaved, type SeasonEntry } from "../leagueLive";
import type { LeagueStore, LeagueWrite } from "../leagueStore";
import { startLeagueSync } from "../leagueSync";
import { memoryLeague } from "./memoryLeague";

/*
 * Two or three devices keeping one season live through `startLeagueSync` itself, over the store in
 * memory, each doing at random what a person and a connection do: scores entered, cleared and
 * corrected, games added, deleted and reordered, a team renamed, a field typed in, arrivals held
 * back and let go, the connection lost and found, the page reloaded, the page killed where it
 * stands, the tab closed and left closed for a while, and a write landing with its answer lost.
 * And between a transaction's read and its write, where the store lets a test in (`interfere`),
 * up to three things more: a device nobody here is watching writes to the document, and the
 * devices here edit, let go of a field, close, reload or lose the connection. Then everything is
 * let settle, and two things must hold:
 *
 * - every device shows the season the document holds, and is live;
 * - **an edit made where everybody agreed stands.** A score, a team's name, a game being there and
 *   the order of the games are each followed: when every device's screen, every device's storage
 *   and the document hold the same for one, and somebody changes it, that change is what the
 *   season ends with, unless somebody changes it again. Whoever made it may go on changing it; a
 *   page killed takes back what its storage never held. A change made anywhere else, where two
 *   devices did not hold the same, is a conflict either side may win, and says nothing.
 *
 * Every score and name is entered once in a run, so one found at the end is the edit that made it.
 * That leaves one thing unseen: the same change made on two devices apart, which the live store
 * does not settle well and the docs say so (docs/data/cloud-league-and-edits.md, "A write that
 * lands unheard"). The order, which two devices can move the same way, is claimed only where every
 * device has taken the document's in (`agreed`).
 *
 * One case is left unjudged, because no device can tell it from its opposite (`unsure`, and the
 * same part of the docs): a write that lost the race for its number and was not run again against
 * the version that beat it.
 *
 * What this found is told where each was fixed (`leagueSync.ts`, `leagueLive.ts`), and each reduces
 * to a test of its own in `leagueSync.test.ts` ("a write that landed unheard", "what the review of
 * 8af53e2 found").
 *
 * 300 runs here, in four to five seconds. `LEAGUE_FUZZ_RUNS=15000 LEAGUE_FUZZ_FROM=1 npx vitest
 * run` on this file is the long one, for a change to the live store: five minutes, and
 * `LEAGUE_FUZZ_FROM` is the first seed, so four of them side by side cover 60,000.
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
const TEAMS = ["A", "B", "C", "D"];
const START: SeasonState = {
  teams: TEAMS.map((id) => ({ id, name: `Club ${id}` })),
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

const text = (log: GameLog | undefined): string =>
  log ? `${log.awayRuns}-${log.homeRuns}` : "none";

/** The part of a season an edit here is read from: on a screen, in storage, in the document. */
type Side = Pick<SeasonState, "teams" | "matchups" | "logs">;

/**
 * What a side holds for one thing an edit changes: `score:<game>`, `name:<team>`, `game:<game>`
 * (whether it is there), or `order`, the games' ids in their order.
 */
const valueOf = (thing: string, side: Side): string => {
  const [kind, id = ""] = thing.split(":");
  if (kind === "score") return text(side.logs[id]);
  if (kind === "name") return side.teams.find((team) => team.id === id)?.name ?? "none";
  if (kind === "game") return side.matchups.some((one) => one.id === id) ? "there" : "gone";
  return side.matchups.map((one) => one.id).join(" ");
};

/** The things a write to the document carries, by the fields it changes. */
const thingsOf = (changes: readonly LeagueDocChange[]): string[] =>
  changes.flatMap(({ path }) => {
    const id = decodeKey(path[1] ?? "") ?? "";
    if (path[0] === "logs" || path[0] === "matchups") return [`score:${id}`, `game:${id}`];
    if (path[0] === "teams") return [`name:${id}`];
    return path[0] === "order" ? ["order"] : [];
  });

/**
 * One device: what its storage holds and the base it keeps, both outliving the page, and the page
 * open on it. A page that is closed hears nothing and runs nothing more, and nothing it does
 * reaches storage; a write it had already sent lands all the same, which is the case in hand.
 *
 * `unsure` is told what a write carried when it never landed and its transaction was not run
 * again against the version that took its number: either it failed there, or the document was two
 * writes on by the time it was read again. The device then holds a note of a write that never
 * was, which nothing it will ever hear tells from one that landed and was replaced.
 */
const deviceOn = (cloud: Cloud, name: string, unsure: (by: string, things: string[]) => void) => {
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
      update: (docId, plan) => {
        if (!life.open) return new Promise(() => {});
        // The run before this one, where it wrote: what it sent, and the write it read.
        let before: { write: LeagueWrite; rev: number } | null = null;
        const lost = (readNext: number | null) => {
          const one = before;
          before = null;
          if (!one || !("changes" in one.write) || cloud.landed(one.write)) return;
          if (readNext === null || readNext > one.rev + 1)
            unsure(name, thingsOf(one.write.changes));
        };
        const run = cloud.store.update(docId, (remote) => {
          // A transaction run again after its page has gone has nobody to run it.
          if (!life.open) throw new Error("the page is closed");
          const rev =
            remote.exists && isRecord(remote.data) && typeof remote.data.rev === "number"
              ? remote.data.rev
              : 0;
          lost(rev);
          const planned = plan(remote);
          before = planned.write ? { write: planned.write, rev } : null;
          return planned;
        });
        run.then(
          () => {},
          () => lost(null)
        );
        return run;
      },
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
    /** Whether the tab is closed: no screen, and nothing to do here but open it. */
    get shut() {
      return !page.life.open;
    },
    /** What storage holds, which is all a page killed where it stands leaves behind. */
    stored: () => stored,
    /** The document as this device last took it in, if it has. */
    taken: (): Side | null => bases.get(DOC_ID)?.season ?? null,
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
    /** The tab closed, sending what it owes on the way out, and left closed. */
    close: () => {
      page.sync.stop();
      page.life.open = false;
    },
    reopen: () => {
      page = open();
    },
  };
};

type Device = ReturnType<typeof deviceOn>;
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
  let down = false;
  const trace: string[] = [];

  /*
   * The edits that must stand: for each thing, the value it was last given where everybody agreed
   * on the one before, and by whom. Absent for a thing nobody has changed, or that two devices
   * changed without one having the other's.
   */
  const claims = new Map<
    string,
    { by: string; value: string; among: Set<string>; agreedOn: string }
  >();
  // Games ever deleted: one brought back by a score entered elsewhere goes where that device had
  // it, so the order of the rest is all an order claims.
  const deleted = new Set<string>();
  const all: Device[] = Array.from({ length: devices }, (_, index) =>
    deviceOn(cloud, `D${index + 1}`, (by, things) => {
      for (const thing of things) if (claims.get(thing)?.among.has(by)) claims.delete(thing);
    })
  );
  const inDocument = (): SeasonState => {
    const read = docToSeason(cloud.read(DOC_ID), DOC_ID);
    if (!read.ok) throw new Error(`the document is ${read.reason}`);
    return read.season;
  };
  const sides = (): Side[] => [
    inDocument(),
    ...all.flatMap((one) =>
      one.shut ? [one.stored()] : [one.page.seasons.get().season, one.stored()]
    ),
  ];
  /*
   * Whether everybody holds the same for `thing`. For the order that takes one thing more, that
   * every device has taken the document's in: one may show the document's order by having moved
   * the games the same way itself, with the version that moved them still waiting on a field
   * being typed in. Moved again there, the order is one two devices changed apart, which the merge
   * settles toward the document's (`mergedOrder`), as it says it does.
   */
  const agreed = (thing: string): boolean => {
    const taken = thing === "order" ? all.map((one) => one.taken()) : [];
    const held = [...sides(), ...taken].map((side) => (side ? valueOf(thing, side) : null));
    return held.every((one) => one === held[0]);
  };
  /*
   * Whether a device has an order of its own still to send without having moved anything: a game
   * the document does not hold, which it added or is bringing back with a score, in front of one
   * the document does. The merge puts such a game last in the write that carries it, and where the
   * device had it goes as an order in the write after (`asShown`, in `leagueLive.ts`): beside a
   * reorder made elsewhere meanwhile, that is two orders made apart.
   */
  const placing = (device: Device): boolean => {
    const inDoc = new Set(inDocument().matchups.map((one) => one.id));
    const side = device.shut ? device.stored() : device.page.seasons.get().season;
    const first = side.matchups.findIndex((one) => !inDoc.has(one.id));
    return first >= 0 && side.matchups.slice(first).some((one) => inDoc.has(one.id));
  };
  /**
   * Notes `thing` given `value` by `by`, before the edit is made, so the sides are as they were.
   * Whether a game is there hangs on its score too (`leagueMerge.ts`: a deletion loses to an edit,
   * and a score entered brings its game back), so everybody must agree on both.
   */
  const edit = (by: string, thing: string, value: string) => {
    const claim = claims.get(thing);
    const [kind, id = ""] = thing.split(":");
    if (agreed(thing) && (kind !== "game" || agreed(`score:${id}`)))
      claims.set(thing, {
        by,
        value,
        among: new Set([by]),
        agreedOn: valueOf(thing, inDocument()),
      });
    else if (
      claim?.by === by &&
      !(thing === "order" && all.some((one) => one.name !== by && placing(one)))
    )
      claim.value = value;
    else if (claim?.value !== value) claims.delete(thing);
    else {
      // Two devices leaving it the same: it stands, and is neither's to go on changing alone.
      claim.among.add(by);
      claim.by = "";
    }
  };
  const entered = (): GameLog => {
    made += 1;
    return score(String(Math.floor(made / 10)), String(made % 10));
  };

  /** A device nobody here is watching writes one field, stamped by a clock of its own. */
  const elsewhere = (): string => {
    if (down) return "elsewhere, nothing";
    const season = inDocument();
    const stamp = { path: ["updatedAt"], value: new Date(Date.now() + 1).toISOString() };
    const roll = rand();
    const scored = Object.keys(season.logs);
    if (roll < 0.5 && season.matchups.length > 0) {
      const id = pick(season.matchups).id;
      const log = entered();
      edit("elsewhere", `score:${id}`, text(log));
      edit("elsewhere", `game:${id}`, "there");
      cloud.edit(DOC_ID, [{ path: ["logs", id], value: log }, stamp]);
      return `elsewhere, score ${id} ${text(log)}`;
    }
    if (roll < 0.75 && scored.length > 0) {
      const id = pick(scored);
      edit("elsewhere", `score:${id}`, "none");
      cloud.edit(DOC_ID, [{ path: ["logs", id], remove: true }, stamp]);
      return `elsewhere, clear ${id}`;
    }
    const team = pick(season.teams);
    made += 1;
    const named = `Club ${team.id}${made}`;
    edit("elsewhere", `name:${team.id}`, named);
    cloud.edit(DOC_ID, [{ path: ["teams", team.id], value: { ...team, name: named } }, stamp]);
    return `elsewhere, rename ${team.id} ${named}`;
  };

  /**
   * One thing a person or a connection does on `device`, at once. `inside` a transaction, between
   * its read and its write, there is no waiting, and no second transaction to step into.
   */
  const act = (device: Device, inside: boolean): string => {
    if (device.shut) {
      if (rand() < 0.5) return "stays closed";
      device.reopen();
      return "reopen";
    }
    const { seasons, typing, view, sync } = device.page;
    if (inside && typing.now && rand() < 0.5) {
      // Half the time, a page typing while a write is out lets go of its field there: the moment
      // an arrival that waited on the field is due, with the write still planned from before it.
      typing.now = false;
      sync.settle();
      return "typing false";
    }
    const roll = rand();
    const season = seasons.get().season;
    const live = view.state === "live";
    const by = device.name;
    if (roll < 0.26 && live && season.matchups.length > 0) {
      const id = pick(season.matchups).id;
      const log = entered();
      edit(by, `score:${id}`, text(log));
      edit(by, `game:${id}`, "there");
      seasons.setSeason((prev) => ({ ...prev, logs: { ...prev.logs, [id]: log } }));
      return `score ${id} ${text(log)}`;
    }
    if (roll < 0.32 && live && Object.keys(season.logs).length > 0) {
      const id = pick(Object.keys(season.logs));
      edit(by, `score:${id}`, "none");
      seasons.setSeason((prev) => {
        const { [id]: _cleared, ...rest } = prev.logs;
        return { ...prev, logs: rest };
      });
      return `clear ${id}`;
    }
    if (roll < 0.4 && live) {
      made += 1;
      const id = `n${made}`;
      const one = game(id, pick(["A", "B"]), pick(["C", "D"]));
      edit(by, `game:${id}`, "there");
      seasons.setSeason((prev) => ({ ...prev, matchups: [...prev.matchups, one] }));
      return `add ${id}`;
    }
    if (roll < 0.45 && live && season.matchups.length > 1) {
      const id = pick(season.matchups).id;
      edit(by, `game:${id}`, "gone");
      edit(by, `score:${id}`, "none");
      deleted.add(id);
      seasons.setSeason((prev) => {
        const { [id]: _gone, ...rest } = prev.logs;
        return { ...prev, matchups: prev.matchups.filter((one) => one.id !== id), logs: rest };
      });
      return `delete ${id}`;
    }
    if (roll < 0.51 && live) {
      const id = pick(TEAMS);
      made += 1;
      const named = `Club ${id}${made}`;
      edit(by, `name:${id}`, named);
      seasons.setSeason((prev) => ({
        ...prev,
        teams: prev.teams.map((team) => (team.id === id ? { ...team, name: named } : team)),
      }));
      return `rename ${id} ${named}`;
    }
    if (roll < 0.55 && live && season.matchups.length > 2) {
      const next = [...season.matchups.slice(1), ...season.matchups.slice(0, 1)];
      edit(by, "order", valueOf("order", { ...season, matchups: next }));
      seasons.setSeason((prev) => ({
        ...prev,
        matchups: [...prev.matchups.slice(1), ...prev.matchups.slice(0, 1)],
      }));
      return "reorder";
    }
    if (roll < 0.61) {
      typing.now = !typing.now;
      if (!typing.now) sync.settle();
      return `typing ${typing.now}`;
    }
    if (roll < 0.64) {
      cloud.hold();
      return "hold";
    }
    if (roll < 0.69) {
      cloud.release();
      return "release";
    }
    if (roll < 0.71) {
      cloud.offline();
      down = true;
      return "offline";
    }
    if (roll < 0.75) {
      cloud.online();
      down = false;
      return "online";
    }
    if (roll < 0.86) {
      // What was on screen and not yet in storage goes with a page killed: nobody's to keep.
      const kind = roll < 0.78 ? "reload" : roll < 0.81 ? "kill" : roll < 0.84 ? "close" : "settle";
      if (kind === "settle") sync.settle();
      else device[kind]();
      if (kind === "kill")
        for (const [thing, claim] of claims) {
          const kept = valueOf(thing, device.stored());
          if (claim.by === by) claim.value = kept;
          else if (claim.among.has(by) && kept !== claim.value) claims.delete(thing);
        }
      return kind;
    }
    if (roll < 0.89) {
      const then = pick(["fails", "runs again"] as const);
      cloud.loseAnswer(then);
      return `answer lost, ${then}`;
    }
    if (roll < 0.95 && !inside) {
      // Between the next transaction's read and its write, whoever's it is.
      cloud.interfere(() => {
        const did: string[] = [];
        for (let count = 1 + Math.floor(rand() * 3); count > 0; count -= 1) {
          const other = pick(all);
          did.push(rand() < 0.45 ? elsewhere() : `${other.name} ${act(other, true)}`);
        }
        trace.push(`  inside a write: ${did.join("; ")}`);
      });
      return "interfere";
    }
    return "nothing";
  };

  await pass(10);
  for (let step = 0; step < steps; step += 1) {
    const device = pick(all);
    let did = act(device, false);
    if (did === "nothing") {
      const ms = pick([0, 5, 100, 400, 800, 3000]);
      await pass(ms);
      did = `wait ${ms}`;
    }
    await turns();
    trace.push(
      `${step} ${device.name} ${did} [${all.map((one) => (one.shut ? "shut" : one.page.view.state)).join()}]`
    );
  }

  // Everything settles: every tab open, connected, arrivals let go, nobody typing, every timer run.
  cloud.interfere(() => {});
  cloud.online();
  cloud.release();
  for (const device of all) {
    if (device.shut) device.reopen();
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
  for (const [thing, claim] of claims) {
    let ended = valueOf(thing, held);
    let left = claim.value;
    if (thing === "order") {
      /*
       * The order of the games everybody had when it was agreed on, less any deleted since. The
       * merge keeps no more (`mergedOrder`, in `leagueMerge.ts`): a game one side added goes
       * after the games both hold unless those were themselves moved, and one brought back by a
       * score entered elsewhere goes where that device had it.
       */
      const agreedOn = claim.agreedOn.split(" ");
      const kept = (order: string, other: string) =>
        order
          .split(" ")
          .filter(
            (id) => agreedOn.includes(id) && !deleted.has(id) && other.split(" ").includes(id)
          );
      [ended, left] = [kept(ended, left).join(" "), kept(left, ended).join(" ")];
    }
    if (ended !== left)
      return fail(`${thing} is ${ended}, left as ${left} by ${claim.by} where everybody agreed`);
  }
  return { ok: true };
};

const RUNS = Number(import.meta.env.LEAGUE_FUZZ_RUNS ?? 300);
const FROM = Number(import.meta.env.LEAGUE_FUZZ_FROM ?? 1);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a season kept live on several devices at once", () => {
  it(
    `ends the same on every device with no edit lost, over ${RUNS} seeded runs from ${FROM}`,
    async () => {
      const failed: Outcome[] = [];
      for (let seed = FROM; seed < FROM + RUNS; seed += 1) {
        const out = await run(seed, seed % 3 === 0 ? 3 : 2, 60);
        if (!out.ok) failed.push(failed.length === 0 ? out : { ...out, trace: [] });
      }
      expect(failed).toEqual([]);
    },
    Math.max(60_000, RUNS * 150)
  );
});
