import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  FIXTURE_TODAY,
  fingerprint,
  madeUpClub,
  poolFixture,
} from "../../../../scripts/poolFixture";
import { memoryIo } from "../../cloud/cloudRunner";
import {
  ageGroupYear,
  rankingPoolGroupIds,
  type AgeGroup,
  type ScoutGame,
  type ScoutRankingRow,
  type ScoutTeam,
  type SeasonSegment,
} from "../../teamRankings";
import { encodeScoutGames, encodeScoutTeams } from "../../teamRankingsCompact";
import { filterRankingsByState, statesInUse, UNKNOWN_STATE } from "../../teamRankings/rosterNames";
import {
  clubsOfBoard,
  defaultStateOf,
  placesOf,
  unknownStateCountOf,
} from "../../teamRankings/boardDisplay";
import {
  initTeamRankingsStore,
  loadAgeGroups,
  loadAutoRemoved,
  loadScoutGamesForYear,
  loadScoutTeams,
  resetTeamRankingsStore,
  saveAgeGroups,
  saveAutoRemoved,
  saveScoutGames,
  saveScoutTeams,
} from "../../teamRankingsStorage";
import { coerceLogs, coerceMatchups, coerceTeams } from "../../validate";
import {
  createRankingsHandler,
  type PoolShipment,
  type WorkerResponse,
} from "../../../workers/rankingsProtocol";
import { deriveAllKnown, gamesOnPages, type SeasonReader } from "../allKnown";
import { daysBefore, movementOf, ranksAsOf } from "../../rankMovement";
import { theWeekly } from "../../theWeekly";
import {
  BOARD_HALVES,
  BOARD_RULES,
  boardViews,
  buildAllBoards,
  buildBoardsAndFacts,
  coerceBoardView,
  lastWeekOf,
  livePagesOf,
  ratingPools,
  withMine,
  type BoardRow,
  type BoardsBuilt,
  type PageBoard,
  type PageFacts,
} from "../views/board";
import { coerceLivePages } from "../views/boardShape";
import { NO_REMOVALS, type AutoRemovals } from "../../autoRemoved";
import type * as Communities from "../../scheduleCommunities";
import { REPEAT_CASES, REPEAT_TEAMS, type RepeatCase } from "./repeatedPageIds";
import { BUILDS_EVERY_BOARD } from "./budgets";

/**
 * The boards as the rules before 7 built them, every club starting at average, for the pins of
 * those rules alone: with `starts.off` the schedule has no communities, so no fit has a centre and
 * no row says where it started. Off, the module is the real one for every other test here.
 */
const starts = vi.hoisted(() => ({ off: false }));
vi.mock("../../scheduleCommunities", async (importOriginal) => {
  const real = await importOriginal<typeof Communities>();
  return {
    ...real,
    scheduleCommunities: (...args: Parameters<typeof real.scheduleCommunities>) =>
      starts.off ? { of: new Map(), outside: [] } : real.scheduleCommunities(...args),
  };
});

/**
 * The boards a server builds are the boards a browser draws, to the last digit.
 *
 * The browser's are the rankings worker's answers (`createRankingsHandler`), asked for each page
 * and half exactly as the page asks: the year's pool shipped in the compact codec, the page's own
 * star, and the worker's own clock. The server's are `buildAllBoards` over the same stored pool.
 * The pool is the seeded fixture (`scripts/poolFixture.ts`): about 3,000 teams over ten pages in
 * two squad years and one with none, with League Standings seasons that mint, link and fold, so
 * every branch a board turns on is reached, and this year's fit runs the sparse solver real pools
 * run. Stored and read back through the real storage layer first, so both sides start from what a
 * browser holds.
 */

const fixture = poolFixture({ seed: 7, clubsPerPage: 300 });

/** The League Standings seasons as the cloud copy's `league` part holds them: coerced. */
const readSeason: SeasonReader = (seasonId) => {
  const stored = fixture.seasons[seasonId];
  const teams = coerceTeams(stored?.teams ?? null);
  const matchups = coerceMatchups(stored?.matchups ?? null, teams);
  return { teams, matchups, logs: coerceLogs(stored?.logs ?? null, matchups) };
};

/**
 * One club of the fixture taken off as plainly made up (`madeUpClub`), as the nightly marks one. It
 * plays on this year's 10U board, so leaving it off moves the board, which is what board rules 5
 * are.
 */
const { club: MARKED, marks: MARKS } = madeUpClub(fixture);

let ageGroups: AgeGroup[] = [];
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // The worker reads its day off the clock, in the zone it runs in: noon on the fixture's day.
  vi.setSystemTime(new Date(`${FIXTURE_TODAY}T12:00:00`));
  resetTeamRankingsStore();
  await initTeamRankingsStore(memoryIo());
  saveAgeGroups(fixture.ageGroups);
  saveScoutTeams(fixture.teams);
  saveScoutGames(fixture.games);
  saveAutoRemoved(MARKS);
  ageGroups = loadAgeGroups();
});
afterAll(() => {
  vi.useRealTimers();
  resetTeamRankingsStore();
});

type PoolSource = {
  ageGroups: AgeGroup[];
  teams: ScoutTeam[];
  gamesOfYear: (year: number | undefined) => ScoutGame[];
  readSeason: SeasonReader;
  autoRemoved: AutoRemovals;
};

/**
 * What the worker answers for every page and half, asked as the page asks it.
 *
 * Fresh, each page is asked with a pool of its own, for a worker that has fitted nothing for it.
 * Navigating, the pages are asked as a reader moving through the tabs asks them, every page on one
 * half before the next half: the pool is shipped once and named by its revision after that, for as
 * long as the page holds the same year and pool, so the worker's own cache of its one fit
 * (`yearFitKey`) decides what the next tab is cut from.
 */
const workerBoards = (source: PoolSource, navigating: boolean): Map<string, ScoutRankingRow[]> => {
  const { ageGroups, teams, gamesOfYear } = source;
  const answers: WorkerResponse[] = [];
  const handle = createRankingsHandler(
    (response) => answers.push(response),
    () => 0
  );
  // Each page once, read as the page finds it: the first age group of its id.
  const pages = [...new Set(ageGroups.map((group) => group.id))].map((pageId) =>
    ageGroups.find((group) => group.id === pageId)!
  );
  const asks = navigating
    ? BOARD_HALVES.flatMap((span) => pages.map((group) => ({ group, ...span })))
    : pages.flatMap((group) => BOARD_HALVES.map((span) => ({ group, ...span })));
  const boards = new Map<string, ScoutRankingRow[]>();
  let id = 0;
  let held: { key: string; revision: number } | undefined;
  asks.forEach(({ group, half, segment }) => {
    const pageIds = rankingPoolGroupIds(group.id, ageGroups);
    const year = ageGroupYear(group);
    // The page hands its worker the same arrays while the year and the pool's pages stay put.
    const key = JSON.stringify(navigating ? [year ?? null, pageIds] : [group.id]);
    let pool: PoolShipment;
    if (held?.key === key) pool = { revision: held.revision };
    else {
      const known = deriveAllKnown({
        ageGroups,
        teams,
        yearGames: gamesOfYear(year),
        readSeason: source.readSeason,
        autoRemoved: source.autoRemoved,
      });
      held = { key, revision: (id += 1) };
      pool = {
        revision: held.revision,
        teams: encodeScoutTeams(known.teams),
        games: encodeScoutGames(gamesOnPages(known.games, pageIds)),
      };
    }
    handle({
      kind: "rankings",
      id: (id += 1),
      ageGroupId: group.id,
      ...(group.myTeamId ? { myTeamId: group.myTeamId } : {}),
      ageGroups,
      ...(segment ? { segment } : {}),
      pool,
    });
    const answer = answers[answers.length - 1];
    if (answer?.kind !== "rankings") throw new Error(`no board for ${group.id} ${half}`);
    boards.set(`${group.id}:${half}`, answer.rows);
  });
  return boards;
};

const builtBoards = (source: PoolSource): PageBoard[] =>
  buildAllBoards({ ...source, today: FIXTURE_TODAY });

/**
 * Every board `buildAllBoards` makes is the worker's, strictly, and it makes every one: a fresh
 * worker's, and one a reader has walked through the tabs. The worker reads the fixture's day off
 * the clock; the boards are built with the clock moved on, so they can only match by taking the
 * day they are handed, as a server whose own clock is elsewhere must.
 */
const expectParity = (source: PoolSource): PageBoard[] => {
  const expected = workerBoards(source, false);
  expect(workerBoards(source, true), "a worker walked through the tabs").toStrictEqual(expected);
  vi.setSystemTime(new Date("2027-06-30T12:00:00"));
  let built: PageBoard[];
  try {
    built = builtBoards(source);
  } finally {
    vi.setSystemTime(new Date(`${FIXTURE_TODAY}T12:00:00`));
  }
  expect(built.map(({ pageId, half }) => `${pageId}:${half}`).sort()).toEqual(
    [...expected.keys()].sort()
  );
  built.forEach(({ pageId, half, rows }) => {
    expect(rows, `${pageId} ${half}`).toStrictEqual(expected.get(`${pageId}:${half}`));
  });
  return built;
};

/** A number to the millionth, which no engine's last bit reaches. */
const toMillionth = (value: number) => Math.round(value * 1e6) / 1e6 || 0;

/**
 * The boards less what one JavaScript engine's last bit can move, so a pin holds on every Node a
 * contributor or CI runs. The recency weights' `0.5 ** x` rounds differently in V8 12.4 (Node 22)
 * and 13.6 (Node 24): measured on this fixture, 8,154 of the boards' numbers differ, none by more
 * than 3.6e-15, and on an earlier draw two clubs tied to that bit swapped schedule ranks. So each
 * number is cut to the millionth, the ranks are left out, and each board's rows go in id order,
 * which gives one fingerprint on Node 22, Node 24 and JavaScriptCore (Bun) alike. The order the
 * worker puts the rows in is the parity tests' to hold, on one engine, against its own worker.
 */
const steady = (boards: PageBoard[]) =>
  boards.map(({ pageId, half, rows }) => ({
    pageId,
    half,
    rows: rows
      .map(
        ({
          rank: _rank,
          sosRank: _sosRank,
          overallRank: _overallRank,
          // Which clubs are listed last is the order's, as a place is, and the digit pin's to hold.
          listedLast: _listedLast,
          // A club's error was added to the rows after these were pinned; it reads the fit and
          // moves nothing else, which the pins holding with it left out say (`ratingError`).
          ratingError: _ratingError,
          // So was the year's variance (`ratingVariance`), the same on every row of a fit, which
          // only a matchup's margin reads.
          ratingVariance: _ratingVariance,
          ...row
        }) => ({
          ...row,
          rating: toMillionth(row.rating),
          pointRating: toMillionth(row.pointRating),
          ...(row.levelPrior === undefined ? {} : { levelPrior: toMillionth(row.levelPrior) }),
          rawMargin: toMillionth(row.rawMargin),
          strengthOfSchedule: toMillionth(row.strengthOfSchedule),
        })
      )
      .sort((a, b) => (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0)),
  }));

/**
 * The fixture's boards to the last digit, by the V8 version that drew them: Node 22's and Node 24's,
 * which Bun's JavaScriptCore matches. Taken under English collation, the order a server runs in
 * (en-US, which a C locale also resolves to): ranks tied to the last bit go in name order, and Thai
 * collation, which passes over spaces, puts two of them the other way. An engine not listed, or
 * another collation, skips this pin and keeps the steady one; a new engine's value is added here
 * once its boards are seen to match its own worker's.
 */
// Re-taken under board rules 12 on 18 November 2026, on Node 22 and Node 24 (254d394a and 20eddb03
// before), and under 13 on 21 November 2026 (de67370b and e415890c before, which the boards read
// again with the rows' `ratingVariance` taken off, and so every margin the whole gap).
// Re-taken under 14 on 18 December 2026, on Node 24 alone (32447c1d before): Node 22's boards
// under 14 were not drawn, so its pin (2d5456b4 under 13) is gone and it keeps the steady one.
const DIGIT_PINS: Record<string, string> = { "13.6": "c6e21058" };
const engine = (globalThis as { process?: { versions?: { v8?: string } } }).process?.versions?.v8;
const english = new Intl.Collator().resolvedOptions().locale.startsWith("en");
const digitPin = english ? DIGIT_PINS[(engine ?? "").split(".").slice(0, 2).join(".")] : undefined;

/** The pool as the browser holds it: stored, then read back by the storage layer. */
const stored = (): PoolSource => ({
  ageGroups,
  teams: loadScoutTeams(),
  gamesOfYear: loadScoutGamesForYear,
  readSeason,
  autoRemoved: loadAutoRemoved(),
});

/** One squad year's games out of a list, in its order, as a shard holds them. */
const byYear =
  (groups: AgeGroup[], games: ScoutGame[]) =>
  (year: number | undefined): ScoutGame[] =>
    games.filter(
      (game) => ageGroupYear(groups.find((group) => group.id === game.ageGroupId)) === year
    );

// Each test here builds every board of the fixture (`budgets.ts`).
describe("the boards a server builds", BUILDS_EVERY_BOARD, () => {
  it("are the worker's, every page and half, to the last digit", () => {
    const built = expectParity(stored());
    // The fixture reaches what it is there to reach: real boards on every ranked page, none on
    // the page too young to rank, and a year big enough for the sparse solver.
    const rowsOf = (pageId: string, half: string) =>
      built.find((board) => board.pageId === pageId && board.half === half)?.rows ?? [];
    expect(rowsOf("ag_8u_2027", "year")).toEqual([]);
    expect(rowsOf("ag_showcase", "year").length).toBeGreaterThan(0);
    expect(rowsOf("ag_9u_2027", "year").filter((row) => row.isMine)).toHaveLength(1);
    expect(rowsOf("ag_10u_2027", "year").filter((row) => row.isMine)).toHaveLength(1);
    const year2027 = built.filter(
      (board) => board.pageId.endsWith("_2027") && board.half === "year"
    );
    expect(year2027.reduce((rows, board) => rows + board.rows.length, 0)).toBeGreaterThan(150);
  });

  it("are the worker's from arrays that never went through storage, as a server holds after an edit", () => {
    /*
     * The worker fits what the page ships it, after the compact codec, which marks a slot read off
     * its name and drops empty fields. Arrays held in memory have had neither: the fixture's own
     * unmarked "TBD- …" slots would be ranked without the trip (`asWorkerSees`).
     */
    expectParity({
      ageGroups: fixture.ageGroups,
      teams: fixture.teams,
      gamesOfYear: byYear(fixture.ageGroups, fixture.games),
      readSeason,
      autoRemoved: MARKS,
    });
  });

  it("are the worker's for pages with no year, each a pool of its own fitted on its own games", () => {
    /*
     * A page from before the picker has no year, and every such page shares the one shard of
     * undated pages. Fitted on that whole shard, a club filed twice on the 10U page and once on the
     * 12U one reads as a 10U club, and leaves the 12U board the worker lists it on.
     */
    const groups: AgeGroup[] = [
      { id: "rec10", name: "Rec 10U", seasonIds: [] },
      { id: "rec12", name: "Rec 12U", seasonIds: [] },
    ];
    const teams: ScoutTeam[] = ["X", "Y", "Z", "W"].map((id) => ({ id, name: `Club ${id}` }));
    const played = (id: string, ageGroupId: string, teamBId: string): ScoutGame => ({
      id,
      ageGroupId,
      teamAId: "X",
      teamBId,
      teamAScore: 5,
      teamBScore: 3,
    });
    const games = [played("a", "rec12", "Y"), played("b", "rec10", "Z"), played("c", "rec10", "W")];
    const built = expectParity({
      ageGroups: groups,
      teams,
      gamesOfYear: byYear(groups, games),
      readSeason,
      autoRemoved: NO_REMOVALS,
    });
    const rec12 = built.find((board) => board.pageId === "rec12" && board.half === "year");
    expect(rec12?.rows.map((row) => row.teamId)).toContain("X");
  });

  it("derive what a page knows once for each year, not once for each pool", () => {
    // Pages with no year are each a pool of their own, and all of them read the one undated shard.
    const source = stored();
    const asked: Array<number | undefined> = [];
    buildAllBoards({
      ...source,
      ageGroups: [...source.ageGroups, { id: "rec12", name: "Rec 12U", seasonIds: [] }],
      gamesOfYear: (year) => {
        asked.push(year);
        return source.gamesOfYear(year);
      },
      today: FIXTURE_TODAY,
    });
    expect(asked).toEqual([2026, 2027, undefined]);
  });

  it("carry nothing JSON loses, so the copy a member reads is the board", () => {
    const built = builtBoards(stored());
    // No -0, NaN, Infinity or key set to undefined: each would come back different from storage.
    expect(JSON.parse(JSON.stringify(built))).toStrictEqual(built);
  });

  it("publish rows a device stars into the worker's own, saying of each club what the page says", () => {
    /*
     * A member's device reads a board as published, after the trip through JSON and the store, and
     * puts its own star on it (`withMine`): that must be the very board its worker would have
     * drawn. Each row's facts are what the page says of the club: its town and state off the
     * year's roster as the page looks a row's club up, and its League badge off the page's
     * derived games, both written out here as the page writes them, not through the helpers.
     */
    const source = stored();
    const expected = workerBoards(source, false);
    const built = buildBoardsAndFacts({ ...source, today: FIXTURE_TODAY });
    const views = boardViews(ageGroups, built);
    expect(views).toHaveLength(expected.size);
    const told = { city: 0, state: 0, league: 0, unplaced: 0 };
    for (const { key, value } of views) {
      const parts = key.split(":");
      const half = parts.pop()!;
      const pageId = parts.slice(2).join(":");
      const page = ageGroups.find((group) => group.id === pageId)!;
      const year = ageGroupYear(page);
      expect(key).toBe(`board:${year ?? "none"}:${pageId}:${half}`);
      const read = coerceBoardView(JSON.parse(JSON.stringify(value)));
      if (!read) throw new Error(`${key} is not a board as published`);
      const known = deriveAllKnown({
        ageGroups,
        teams: source.teams,
        yearGames: source.gamesOfYear(year),
        readSeason,
        autoRemoved: source.autoRemoved,
      });
      const byId = new Map(known.teams.map((team) => [team.id, team]));
      const leagueIds = new Set(
        known.derivedGames
          .filter((game) => game.ageGroupId === pageId)
          .flatMap((game) => [game.teamAId, game.teamBId])
      );
      read.rows.forEach((row) => {
        const team = byId.get(row.teamId);
        expect(row.city, `${key} ${row.teamId} town`).toBe(team?.city || undefined);
        expect(row.state, `${key} ${row.teamId} state`).toBe(team?.state || undefined);
        expect(row.league, `${key} ${row.teamId} league`).toBe(
          leagueIds.has(row.teamId) ? true : undefined
        );
        if (row.city) told.city += 1;
        if (row.state) told.state += 1;
        else told.unplaced += 1;
        if (row.league) told.league += 1;
      });
      const bare = read.rows.map(
        ({ city: _city, state: _state, league: _league, was: _was, ...row }): BoardRow => row
      );
      const legacy = new Set(known.teams.filter((team) => team.isMine).map((team) => team.id));
      expect(withMine(bare, page.myTeamId, legacy), key).toStrictEqual(
        expected.get(`${pageId}:${half}`)
      );
    }
    // The fixture reaches every fact: towns, states, clubs with none, and League badges.
    expect(
      Object.values(told).every((count) => count > 0),
      JSON.stringify(told)
    ).toBe(true);
  });

  /**
   * The page's arrows read every club's place a week ago from its worker (`movement`), and its
   * rank line walks a week further back at a time for its own club (`useRankingsWorker`). Here the
   * worker is asked exactly that, for every page and half of the boards built over `groups`, and
   * each published board must say the same: each row's `was`, whether last week's board was empty,
   * and the walk's points. What it saw is counted, so a test can say the fixture reached a case.
   */
  const expectPastAndLines = (groups: AgeGroup[]) => {
    const source = { ...stored(), ageGroups: groups };
    const built = buildBoardsAndFacts({ ...source, today: FIXTURE_TODAY });
    const views = new Map(boardViews(groups, built).map(({ key, value }) => [key, value]));
    const lastWeekDay = daysBefore(FIXTURE_TODAY);
    const seen = { was: 0, fresh: 0, moved: 0, lines: 0, points: 0, counted: 0, pastAbsence: 0 };
    for (const page of [...new Set(groups.map((group) => group.id))].map((pageId) =>
      groups.find((group) => group.id === pageId)!
    )) {
      const year = ageGroupYear(page);
      const known = deriveAllKnown({
        ageGroups: groups,
        teams: source.teams,
        yearGames: source.gamesOfYear(year),
        readSeason,
        autoRemoved: source.autoRemoved,
      });
      for (const { half, segment } of BOARD_HALVES) {
        const answers: WorkerResponse[] = [];
        const handle = createRankingsHandler(
          (response) => answers.push(response),
          () => 0
        );
        const pool: PoolShipment = {
          revision: 1,
          teams: encodeScoutTeams(known.teams),
          games: encodeScoutGames(gamesOnPages(known.games, rankingPoolGroupIds(page.id, groups))),
        };
        let id = 0;
        const ask = (asOf: string, teamIds?: string[]) => {
          handle({
            kind: "movement",
            id: (id += 1),
            ageGroupId: page.id,
            ageGroups: groups,
            ...(segment ? { segment } : {}),
            asOf,
            ...(teamIds ? { teamIds } : {}),
            pool: id === 1 ? pool : { revision: 1 },
          });
          const answer = answers[answers.length - 1];
          if (answer?.kind !== "movement") throw new Error(`no movement for ${page.id} ${half}`);
          return answer;
        };
        const key = `board:${year ?? "none"}:${page.id}:${half}`;
        const view = views.get(key);
        if (!view) throw new Error(`no board ${key}`);
        const lastWeek = ask(lastWeekDay);
        expect(view.past, key).toEqual({
          asOf: lastWeekDay,
          empty: Object.keys(lastWeek.ranks).length === 0,
        });
        for (const row of view.rows) {
          expect(row.was, `${key} ${row.teamId}`).toBe(lastWeek.ranks[row.teamId]);
          const rank = row.overallRank ?? row.rank;
          const published = movementOf(row.teamId, rank, lastWeekOf(view));
          expect(published, `${key} ${row.teamId} arrow`).toBe(
            movementOf(row.teamId, rank, lastWeek.ranks)
          );
          if (row.was !== undefined) seen.was += 1;
          if (published === "new") seen.fresh += 1;
          if (typeof published === "number" && published !== 0) seen.moved += 1;
        }
        // The rank line, walked as the hook walks it, a week at a time for the page's own club.
        const teamId = page.myTeamId;
        if (teamId === undefined) {
          expect(view.history, key).toBeUndefined();
          continue;
        }
        const lastWeekRank = lastWeek.ranks[teamId] ?? null;
        let points: Array<{ asOf: string; rank: number | null; of?: number }> = [];
        for (let weeksBack = 2; ; weeksBack += 1) {
          const asOf = daysBefore(FIXTURE_TODAY, 7 * weeksBack);
          // The newest week walked, or last week before any; a week without the club is null.
          const newest = points[0];
          const newer = newest ? newest.rank : lastWeekRank;
          const answer = ask(asOf, [teamId]);
          const rank = answer.ranks[teamId] ?? null;
          // With how many the page's board held that week, which the standing line reads.
          const of = answer.of === undefined ? {} : { of: answer.of };
          if (answer.empty !== true) points = [{ asOf, rank, ...of }, ...points];
          if (answer.empty === true || weeksBack >= 8 || (rank === null && newer === null)) break;
        }
        // A line that went on past a week without its club, on the strength of last week's place.
        if (lastWeekRank !== null && points.length >= 2 && points[points.length - 1]?.rank === null)
          seen.pastAbsence += 1;
        points.push({
          asOf: lastWeekDay,
          rank: lastWeekRank,
          ...(lastWeek.of === undefined ? {} : { of: lastWeek.of }),
        });
        expect(view.history, key).toEqual({ teamId, points });
        seen.lines += 1;
        seen.points += points.length;
        seen.counted += points.filter((point) => point.of !== undefined).length;
      }
    }
    return seen;
  };

  it("publish last week's places and the rank line as the page's worker answers them", () => {
    const { pastAbsence: _pastAbsence, ...seen } = expectPastAndLines(ageGroups);
    // The fixture reaches every case: places kept, clubs new since, clubs moved, and a rank line.
    expect(
      Object.values(seen).every((count) => count > 0),
      JSON.stringify(seen)
    ).toBe(true);
  });

  it("publish the page's week as the page works it out from the same rows and games", () => {
    const source = stored();
    const built = buildBoardsAndFacts({ ...source, today: FIXTURE_TODAY });
    const views = new Map(boardViews(ageGroups, built).map(({ key, value }) => [key, value]));
    const seen = { boards: 0, upsets: 0, ahead: 0, streaks: 0 };
    for (const page of [...new Set(ageGroups.map((group) => group.id))].map((pageId) =>
      ageGroups.find((group) => group.id === pageId)!
    )) {
      const year = ageGroupYear(page);
      const known = deriveAllKnown({
        ageGroups,
        teams: source.teams,
        yearGames: source.gamesOfYear(year),
        readSeason,
        autoRemoved: source.autoRemoved,
      });
      const games = gamesOnPages(known.games, rankingPoolGroupIds(page.id, ageGroups));
      for (const { half, segment } of BOARD_HALVES) {
        const key = `board:${year ?? "none"}:${page.id}:${half}`;
        const view = views.get(key);
        if (!view) throw new Error(`no board ${key}`);
        if (view.rows.length === 0) {
          expect(view.weekly, key).toBeUndefined();
          continue;
        }
        // The rows as the page holds them, with the owner's star a published row leaves off.
        const rows = view.rows.map((row) => ({ ...row, isMine: false }));
        expect(view.weekly, key).toEqual(
          theWeekly(page.id, rows, games, FIXTURE_TODAY, { year, segment })
        );
        seen.boards += 1;
        seen.upsets += view.weekly!.upsets.length;
        seen.ahead += view.weekly!.ahead ? 1 : 0;
        seen.streaks += view.weekly!.streaks.length;
      }
    }
    // The fixture's week reaches games ahead and streaks on many boards; its results all went the
    // way the ratings read them, so the upsets are left to the week's own tests.
    expect(seen.boards, JSON.stringify(seen)).toBeGreaterThan(0);
    expect(seen.ahead, JSON.stringify(seen)).toBeGreaterThan(0);
    expect(seen.streaks, JSON.stringify(seen)).toBeGreaterThan(0);
  });

  it("walk on past a week the club was missing from when it was on last week's board", () => {
    /*
     * Each page's own club made one that joined its board in the week before last week's: off the
     * board two weeks ago, on it a week ago. One week without it is not two running, last week
     * counting as the first, so both walks ask for the week before as well.
     */
    const source = stored();
    const joined = ageGroups.map((group) => {
      const known = deriveAllKnown({
        ageGroups,
        teams: source.teams,
        yearGames: source.gamesOfYear(ageGroupYear(group)),
        readSeason,
        autoRemoved: source.autoRemoved,
      });
      const games = gamesOnPages(known.games, rankingPoolGroupIds(group.id, ageGroups));
      const on = (asOf: string) =>
        ranksAsOf(group.id, known.teams, games, ageGroups, undefined, asOf);
      const weekAgo = on(daysBefore(FIXTURE_TODAY));
      const before = on(daysBefore(FIXTURE_TODAY, 14));
      const newcomer = Object.keys(weekAgo).find((teamId) => before[teamId] === undefined);
      return newcomer === undefined ? group : { ...group, myTeamId: newcomer };
    });
    const seen = expectPastAndLines(joined);
    expect(seen.pastAbsence, JSON.stringify(seen)).toBeGreaterThan(0);
  });

  it("say of each board's clubs, from the published rows alone, what the page says", () => {
    /*
     * The live board draws its places, states, state top ten and unplaced count from what each
     * published row says of its club (`clubsOfBoard`); the page draws them from the clubs behind
     * its rows (`rankedTeams`). Written out here as the page wrote them before they were shared,
     * on the page's clubs, and held to the shared code on the published rows.
     */
    const source = stored();
    const built = buildBoardsAndFacts({ ...source, today: FIXTURE_TODAY });
    let states = 0;
    for (const { key, value } of boardViews(ageGroups, built)) {
      const read = coerceBoardView(JSON.parse(JSON.stringify(value)));
      if (!read) throw new Error(`${key} is not a board as published`);
      const pageId = key.split(":").slice(2, -1).join(":");
      const page = ageGroups.find((group) => group.id === pageId)!;
      const known = deriveAllKnown({
        ageGroups,
        teams: source.teams,
        yearGames: source.gamesOfYear(ageGroupYear(page)),
        readSeason,
        autoRemoved: source.autoRemoved,
      });
      const byId = new Map(known.teams.map((team) => [team.id, team]));
      const rankedTeams = read.rows
        .map((row) => byId.get(row.teamId))
        .filter((team): team is ScoutTeam => team !== undefined);
      // Every row's club is on the roster, so the page's clubs are the rows' clubs.
      expect(rankedTeams, key).toHaveLength(read.rows.length);
      const mine = (myTeamId: string | undefined) => {
        const own = rankedTeams.find((team) => team.id === myTeamId)?.state;
        if (own) return own;
        const counts = new Map<string, number>();
        rankedTeams.forEach((team) => {
          if (team.state) counts.set(team.state, (counts.get(team.state) ?? 0) + 1);
        });
        let best = "";
        let most = 0;
        counts.forEach((count, state) => {
          if (count > most) {
            most = count;
            best = state;
          }
        });
        return best;
      };
      const places = new Map<string, string | undefined>();
      rankedTeams.forEach((team) => {
        if (!places.has(team.id))
          places.set(team.id, [team.city, team.state].filter(Boolean).join(", ") || undefined);
      });
      const clubs = clubsOfBoard(read.rows);
      const someone = read.rows.find((row) => row.state)?.teamId;
      for (const myTeamId of [page.myTeamId, someone, undefined]) {
        expect(defaultStateOf(clubs, myTeamId), `${key} ${myTeamId}`).toBe(mine(myTeamId));
      }
      expect(placesOf(clubs), key).toEqual(places);
      expect(statesInUse(clubs), key).toEqual(statesInUse(rankedTeams));
      expect(unknownStateCountOf(clubs), key).toBe(
        rankedTeams.filter((team) => !team.state).length
      );
      const rows = withMine(read.rows, page.myTeamId);
      for (const state of [...statesInUse(rankedTeams), UNKNOWN_STATE]) {
        expect(filterRankingsByState(rows, clubs, state), `${key} ${state}`).toEqual(
          filterRankingsByState(rows, rankedTeams, state)
        );
      }
      states += statesInUse(rankedTeams).length;
    }
    expect(states).toBeGreaterThan(0);
  });

  it("count each page's games by half as the page does, beside its boards", () => {
    // Pinned from the page's own count (`segmentGames`) on the fixture before it was shared, which
    // had no club taken off as plainly made up.
    const bare = { ...stored(), autoRemoved: NO_REMOVALS };
    const pages = livePagesOf(
      buildBoardsAndFacts({ ...bare, today: FIXTURE_TODAY }),
      "2027-04-15T07:20:00.000Z"
    );
    const lastYear = { fall: 714, spring: 1808 };
    const thisYear = { fall: 1771, spring: 2010 };
    expect(pages).toEqual({
      league: expect.any(Array),
      pulledAt: "2027-04-15T07:20:00.000Z",
      halves: {
        ag_9u_2026: lastYear,
        ag_10u_2026: lastYear,
        ag_11u_2026: lastYear,
        ag_8u_2027: thisYear,
        ag_9u_2027: thisYear,
        ag_10u_2027: thisYear,
        ag_11u_2027: thisYear,
        ag_12u_2027: thisYear,
        ag_13u_2027: thisYear,
        ag_14u_2027: thisYear,
        ag_showcase: { fall: 0, spring: 0 },
      },
      // Each page's own games with a score and a day after the fixture's: pinned 28 December 2026,
      // when the count was first published, and checked below against the stored games themselves.
      ahead: {
        ag_8u_2027: 1,
        ag_9u_2027: 11,
        ag_10u_2027: 12,
        ag_11u_2027: 4,
        ag_12u_2027: 11,
        ag_13u_2027: 5,
        ag_14u_2027: 10,
      },
    });
    const scoredAfterToday = new Map<string, number>();
    for (const game of loadScoutGamesForYear(2027)) {
      if (game.teamAScore === undefined || !game.date || game.date <= FIXTURE_TODAY) continue;
      scoredAfterToday.set(game.ageGroupId, (scoredAfterToday.get(game.ageGroupId) ?? 0) + 1);
    }
    expect(new Map(Object.entries(pages.ahead ?? {}))).toEqual(scoredAfterToday);
    // In the order the boards come out in, and with no pull time where the roster was never pulled.
    expect(Object.keys(pages.halves)).toEqual(ratingPools(ageGroups).flat());
    expect(livePagesOf(buildBoardsAndFacts({ ...bare, today: FIXTURE_TODAY }), null)).toEqual({
      league: pages.league,
      halves: pages.halves,
      ahead: pages.ahead,
    });
    // A score dated ahead of the day counts in no half, as it rates nobody: a month earlier, the
    // spring holds fewer.
    const earlier = livePagesOf(buildBoardsAndFacts({ ...bare, today: "2027-03-20" }), null).halves;
    expect(earlier.ag_12u_2027).toEqual({ fall: 1771, spring: 1505 });
    // And the club taken off counts in no half either: its two counted games are this spring's.
    const marked = livePagesOf(buildBoardsAndFacts({ ...stored(), today: FIXTURE_TODAY }), null);
    expect(marked.halves.ag_12u_2027).toEqual({ fall: 1771, spring: 2008 });
  });

  it("name each League Standings team's club on each page claiming its season, as the page does", () => {
    const { league = [] } = livePagesOf(
      buildBoardsAndFacts({ ...stored(), today: FIXTURE_TODAY }),
      null
    );
    // The page's own: what it knows of its year (`deriveAllKnown`), as its board writes the
    // league's clubs' places for League Standings' "Our team" card (`TeamRankingsView`).
    const expected = ageGroups.flatMap((page) => {
      const known = deriveAllKnown({
        ageGroups,
        teams: loadScoutTeams(),
        yearGames: loadScoutGamesForYear(ageGroupYear(page)),
        readSeason,
        autoRemoved: loadAutoRemoved(),
      });
      return [...(known.leagueClubs.get(page.id) ?? new Map<string, Map<string, string>>())].map(
        ([season, clubs]) => ({
          page: page.id,
          season,
          clubs: [...clubs].map(([team, club]) => ({ team, club })),
          halves: [...(known.leagueHalves.get(page.id)?.get(season) ?? [])].sort(),
        })
      );
    });
    expect(league).toEqual(expect.arrayContaining(expected));
    expect(league).toHaveLength(expected.length);
    // The fixture's seasons do claim pages, and their teams are clubs there. A season none of whose
    // teams is a club there yet is published too, with no clubs: the page writes its places away.
    expect(league.length).toBeGreaterThan(0);
    expect(league.some((entry) => entry.clubs.length > 0)).toBe(true);
    expect(coerceLivePages({ halves: {}, league })).toEqual({ halves: {}, league });
  });

  it("say a season's halves in one order, whatever its games' order, and nothing of no season", () => {
    const built = (seasons: PageFacts["seasons"]): BoardsBuilt => ({
      boards: [],
      facts: new Map([
        [
          "p",
          {
            halves: { fall: 0, spring: 0 },
            ahead: 0,
            league: new Set(),
            places: new Map(),
            seasons,
          },
        ],
      ]),
      known: new Map(),
    });
    // A spring game listed before a fall one, as a season's schedule may be put in.
    const halves = new Set<SeasonSegment>(["spring", "fall"]);
    expect(
      livePagesOf(built(new Map([["s", { clubs: new Map([["lt", "S-1"]]), halves }]])), null)
    ).toEqual({
      halves: { p: { fall: 0, spring: 0 } },
      league: [
        {
          page: "p",
          season: "s",
          clubs: [{ team: "lt", club: "S-1" }],
          halves: ["fall", "spring"],
        },
      ],
    });
    expect(livePagesOf(built(new Map()), null)).toEqual({ halves: { p: { fall: 0, spring: 0 } } });
  });

  it("hold still: the whole fixture's boards, pinned on every engine, under these board rules", () => {
    /*
     * Which clubs are on which board and every field of every row, numbers to the millionth,
     * folded into one fingerprint. A change that moves a number by more than that, or moves a club
     * on or off a board, moves it. It cannot see a rank, the order of the rows or a last-bit
     * change, such as the fit summing its games in another order; the pin below holds those, where
     * the engine is one it knows.
     *
     * One fingerprint for each version of the board rules (`BOARD_RULES`): a change meant to move
     * the boards raises it and adds the new fingerprint here, which is what keeps boards built by
     * newer rules from being written over by a server left on the older ones. Changing the entry
     * already here instead gets past this test; review is what catches that.
     *
     * 3's is 2's: the rules were raised to 3 as a barrier to the publishers from before the boards'
     * shape, which read only the rules (`BOARD_RULES`), and no board moved. Holding 3 to the same
     * fingerprint is what says so; a version need not have one of its own unless it moved a board.
     * 4 moved them: a year of age is worth what it measured at each level (`AGE_STEP_RUNS`).
     * 5 moved them: a club taken off as plainly made up is left off every board (`autoRemoved.ts`),
     * which the fixture now has one of. 6 applied a bounded circular-schedule deduction, and adding
     * it back gave 5. 7 replaced it with each club's starting level (`scheduleCommunities.ts`):
     * with every club started at average and no deduction, the boards are 5's to the millionth,
     * and with the marked club put back too, 4's. 6's deduction is gone from the code, so nothing
     * here rebuilds 6's boards any more; its fingerprint stays, as 1's to 3's do. 8 leaves a third
     * copy of a game that already counts off every board (`ScoutGame.countedElsewhere`); the
     * fixture holds none, so its boards are 7's. 9 counts a win by 31 to 39 runs, which was
     * suspected of being made up until the line moved to forty; the fixture's routs are 45-1, past
     * both lines, and it holds no game between, so its boards are 8's. 10 lists a club whose web of
     * games falls short of a tenth of the typical club's after the rest (`opponentWeb.ts`): it moves
     * the fixture's order, which the digit pins hold, and no number, so its steady boards are 9's.
     * 11 reads a matchup's odds on a curve as wide as its two clubs' evidence (`matchupOddsWidth`),
     * which moves The Weekly's odds on every board and no row: each row gains its club's error
     * (`ratingError`), which these pins leave out, so its steady boards are 10's.
     * 12 moves every number: the ridge is half a game (`SCOUT_SHRINKAGE`), a shown rating sits 1.5
     * standard errors below the fit's (`EVIDENCE_STANDARD_ERRORS`), and the odds widen by 2.4 of
     * the errors' variance. With every club started at average its boards are no longer 5's, nor
     * 4's with the marked club back, since the ridge and the discount moved too, and the module's
     * own constants cannot be switched back from here as the starts can; so under 12 those two are
     * held to fingerprints of their own. The model sweep's "as-before" setting holds the model of
     * 11 to the digit (`modelSweep.test.ts`).
     * 13 pulls a matchup's projected margin toward even by its two clubs' errors
     * (`matchupMarginShare`), which moves The Weekly's game of the week as it states one and no
     * row: each row gains the year's variance (`ratingVariance`), which these pins leave out, so
     * its steady boards are 12's.
     * 14 has a fit read its clubs and games in an order of its own (`fitOrder.ts`), so the leagues
     * the ratings start from are found by walking the clubs by id where they were walked in the
     * roster's order: nearly every rating of the fixture moves (3,943 of 3,957, the furthest by
     * 0.55 runs), so its steady boards are its own. With every club started at average there are
     * no leagues to find and only the last bits of the sums move, which the millionth does not
     * reach: of the 3,955 rows of those boards no number moved, and 3,839 name the piece of the
     * schedule they stand in (`componentId`) by another of its clubs, a piece being named after
     * the club the joining of its games ends on, which the order they are read in decides. So the
     * two pins below are re-taken for that name alone, from 8c77277e and 5279835f.
     * 15 settles the ties a board's week left to the order its games are stored in (`theWeekly`):
     * which of two untimed games of a day a streak reads last, which upsets of one chance are
     * named, and which of two level games ahead. It moves no row, and these pins read rows alone,
     * so its steady boards are 14's; this fixture's weeks hold no such tie and are 14's as well,
     * to the digit (`boardOrder.test.ts` holds a pool whose weeks do move).
     */
    const RULES_PINS: Record<number, string> = {
      1: "a2c59173",
      2: "f9baf500",
      3: "f9baf500",
      4: "2303b63a",
      5: "48c5c405",
      6: "d2a7b071",
      7: "46996e9c",
      8: "46996e9c",
      9: "46996e9c",
      10: "46996e9c",
      11: "46996e9c",
      12: "eac43e77",
      13: "eac43e77",
      14: "08566ed3",
      15: "08566ed3",
    };
    expect(fingerprint(steady(builtBoards(stored())))).toBe(RULES_PINS[BOARD_RULES]);
    starts.off = true;
    try {
      expect(fingerprint(steady(builtBoards(stored())))).toBe("d6b3f7ce");
      expect(fingerprint(steady(builtBoards({ ...stored(), autoRemoved: NO_REMOVALS })))).toBe(
        "2c5b1da6"
      );
    } finally {
      starts.off = false;
    }
  });

  it("leave a club taken off as plainly made up off every board, and on them without its marks", () => {
    const on = (boards: PageBoard[]) =>
      boards.filter((board) => board.rows.some((row) => row.teamId === MARKED.id)).length;
    expect(on(builtBoards({ ...stored(), autoRemoved: NO_REMOVALS }))).toBeGreaterThan(0);
    expect(on(builtBoards(stored()))).toBe(0);
  });

  it.skipIf(digitPin === undefined)(
    "hold still: the whole fixture's boards, to the last digit on the engine running",
    () => {
      // Every number, rank and row order exactly, so a change to the order the fit walks or sums
      // anything in is caught, as the parity tests cannot: both sides share that code. The rows
      // alone: last week's places and the rank lines beside them are the parity tests' to hold.
      // Which clubs are listed last (`listedLast`) is said by the order this holds, and was added
      // to the rows after this was pinned, so it is left out: the pin is the same to the digit with
      // it or without, which is what says the flag moved nothing.
      const boards = builtBoards(stored()).map(({ pageId, half, rows }) => ({
        pageId,
        half,
        rows: rows.map(({ listedLast: _listedLast, ratingError: _ratingError, ...row }) => row),
      }));
      expect(fingerprint(boards)).toBe(digitPin);
    }
  );

  it("put clubs that tie on rating and margin in name order, as the worker does", () => {
    // The fixture's two islands of one identical game each: the name alone decides between them.
    const rows =
      builtBoards(stored()).find((board) => board.pageId === "ag_12u_2027" && board.half === "year")
        ?.rows ?? [];
    const at = (name: string) => rows.findIndex((row) => row.teamName === name);
    const north = rows[at("Tied North Aces")];
    const south = rows[at("Tied South Aces")];
    expect(north).toBeDefined();
    expect(at("Tied South Aces")).toBe(at("Tied North Aces") + 1);
    expect(south?.rating).toBe(north?.rating);
    expect(south?.rawMargin).toBe(north?.rawMargin);
  });

  describe("when a restore repeats a page's id", () => {
    /*
     * Ids are minted unique, but a hand-edited restore can repeat one, and its readers then read
     * different copies: the page and its request the first (`ageGroups.find`), the fit a page's
     * level and year the last (`indexGroups`). Each page's board must still be the worker's
     * answer to the page's request, and come out once.
     */
    it.each<RepeatCase>(REPEAT_CASES)("%s", (_case, groups, games, ranked) => {
      const built = expectParity({
        ageGroups: groups,
        teams: REPEAT_TEAMS,
        gamesOfYear: byYear(groups, games),
        readSeason,
        autoRemoved: NO_REMOVALS,
      });
      const pageIds = [...new Set(groups.map((group) => group.id))];
      pageIds.forEach((pageId) => {
        const boards = built.filter((board) => board.pageId === pageId);
        expect(boards, pageId).toHaveLength(BOARD_HALVES.length);
        const yearRows = boards.find((board) => board.half === "year")?.rows ?? [];
        expect(yearRows.length > 0, pageId).toBe(ranked.includes(pageId));
      });
      expect(built.flatMap((board) => board.rows).some((row) => row.isMine)).toBe(false);
    });
  });

  it("give a pool with no page old enough to rank no rows, as the worker does", () => {
    const young: AgeGroup[] = [
      { id: "ag_8u_2030", name: "8U 2030", ageLevel: 8, year: 2030, seasonIds: [] },
    ];
    expect(ratingPools(young)).toEqual([["ag_8u_2030"]]);
    const boards = buildAllBoards({
      ageGroups: young,
      teams: fixture.teams,
      gamesOfYear: () => fixture.games.map((game) => ({ ...game, ageGroupId: "ag_8u_2030" })),
      readSeason,
      autoRemoved: NO_REMOVALS,
      today: FIXTURE_TODAY,
    });
    expect(boards.map(({ half, rows }) => [half, rows.length])).toEqual([
      ["year", 0],
      ["fall", 0],
      ["spring", 0],
    ]);
  });
});

describe("the rating pools of a set of pages", () => {
  it("are each squad year's pages together, youngest first, and each page with no year alone", () => {
    const pools = ratingPools(fixture.ageGroups);
    expect(pools).toEqual([
      ["ag_9u_2026", "ag_10u_2026", "ag_11u_2026"],
      [
        "ag_8u_2027",
        "ag_9u_2027",
        "ag_10u_2027",
        "ag_11u_2027",
        "ag_12u_2027",
        "ag_13u_2027",
        "ag_14u_2027",
      ],
      ["ag_showcase"],
    ]);
  });
});
