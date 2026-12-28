import { describe, expect, it } from "vitest";
import { FIXTURE_TODAY, mulberry32, poolFixture } from "../../../../scripts/poolFixture";
import {
  ageGroupYear,
  scoutRatingGames,
  WEB_SAMPLE,
  type AgeGroup,
  type ScoutGame,
  type ScoutTeam,
} from "../../teamRankings";
import { NO_REMOVALS } from "../../autoRemoved";
import { coerceLogs, coerceMatchups, coerceTeams } from "../../validate";
import type { SeasonReader } from "../allKnown";
import { buildAllBoards, type PageBoard } from "../views/board";
import { BUILDS_EVERY_BOARD } from "./budgets";

/**
 * The same pool gives the same boards however it is stored (`teamRankings/fitOrder.ts`).
 *
 * The roster and the games are the same clubs and the same games in another order, drawn from a
 * seed, and the boards are held to the ones the fixture's own order gives: every row, place and
 * digit, the fit each board carries, its week, last week's places and the rank lines. The fixture
 * holds what the order used to decide: leagues for the communities' walk to find, a year past the
 * 150 clubs at which the fit is solved by conjugate gradients, two clubs of one name on a page a
 * League Standings season claims, and games dated a day apart between the same two clubs.
 *
 * A board's week (`theWeekly`) has ties of its own, which the fit's order does not reach: it reads
 * the pool's games, not the fit's. The fixture of seed 7 happens to hold none, so its weeks were
 * the same in any order while the week still left three ties to the order of the games. They are
 * held twice below: on the fixture of seed 2, which holds one, and on a small pool made to hold
 * all three exactly.
 *
 * What these boards cannot hold is the sample a web's typical is read from (`opponentWeb.ts`,
 * `WEB_SAMPLE`). A board's web is read off the fit's games, which are in the fit's order before
 * the web sees them, so a sample drawn in the order the games first name the clubs is the same
 * sample however the pool is stored: with the old stride put back every test here passes, the
 * 1,100-a-page one too (tried on 28 December 2026). The sample is held by `fitOrder.test.ts`,
 * which hands `opponentWeb` its games shuffled and fails on that stride. The 1,100-a-page test
 * holds the rest of what a year past the sample goes through, the listing of clubs last by a
 * line read off a sample among it.
 */

const shuffled = <T>(items: readonly T[], seed: number): T[] => {
  const random = mulberry32(seed);
  const out = items.slice();
  for (let at = out.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    [out[at], out[other]] = [out[other]!, out[at]!];
  }
  return out;
};

const boardsOf = (clubsPerPage: number, past: boolean, seed = 7) => {
  const fixture = poolFixture({ seed, clubsPerPage });
  const readSeason: SeasonReader = (seasonId) => {
    const stored = fixture.seasons[seasonId];
    const teams = coerceTeams(stored?.teams ?? null);
    const matchups = coerceMatchups(stored?.matchups ?? null, teams);
    return { teams, matchups, logs: coerceLogs(stored?.logs ?? null, matchups) };
  };
  const yearOf = new Map<string, number | undefined>();
  fixture.ageGroups.forEach((group: AgeGroup) => {
    if (!yearOf.has(group.id)) yearOf.set(group.id, ageGroupYear(group));
  });
  const build = (teams: typeof fixture.teams, games: ScoutGame[]): PageBoard[] =>
    buildAllBoards({
      ageGroups: fixture.ageGroups,
      teams,
      gamesOfYear: (year) => games.filter((game) => yearOf.get(game.ageGroupId) === year),
      readSeason,
      autoRemoved: NO_REMOVALS,
      today: FIXTURE_TODAY,
      past,
    });
  return { fixture, build };
};

describe("a pool stored in another order", BUILDS_EVERY_BOARD, () => {
  it("builds the same boards, to the last digit, with their weeks and rank lines", () => {
    const { fixture, build } = boardsOf(300, true);
    const boards = build(fixture.teams, fixture.games);
    // The boards are real ones: rows on every ranked page, and a rank line for the page's own club.
    expect(boards.reduce((rows, board) => rows + board.rows.length, 0)).toBeGreaterThan(3000);
    expect(boards.some((board) => board.history)).toBe(true);
    expect(build(shuffled(fixture.teams, 2), fixture.games), "the roster").toStrictEqual(boards);
    expect(build(fixture.teams, shuffled(fixture.games, 1)), "the games").toStrictEqual(boards);
    for (const seed of [3, 5]) {
      expect(
        build(shuffled(fixture.teams, seed), shuffled(fixture.games, seed + 1)),
        `both, from seed ${seed}`
      ).toStrictEqual(boards);
    }
  });

  it("builds the same boards from a year of more clubs than a web's typical is read from", () => {
    const { fixture, build } = boardsOf(1100, false);
    // This year's fit names more clubs than the sample, so its line is read off a sample of them.
    // Which clubs the sample takes is not this test's to hold (above): the fit's games reach the
    // web already in order.
    const named = new Set(
      scoutRatingGames(
        "ag_10u_2027",
        fixture.teams,
        fixture.games,
        fixture.ageGroups,
        undefined,
        FIXTURE_TODAY
      ).flatMap(({ game }) => [game.teamAId, game.teamBId])
    );
    expect(named.size).toBeGreaterThan(WEB_SAMPLE);
    const boards = build(fixture.teams, fixture.games);
    expect(boards.some((board) => board.rows.some((row) => row.listedLast))).toBe(true);
    expect(
      build(shuffled(fixture.teams, 11), shuffled(fixture.games, 12)),
      "both shuffled"
    ).toStrictEqual(boards);
  });

  it("builds the same weeks from a pool with a day a streak turns on", () => {
    const { fixture, build } = boardsOf(60, true, 2);
    // The tie: this club lost one game and won one on 13 November 2025, neither with a start,
    // and won its five games after. Read win last it is on six, which the fixture's own order
    // gave and the shuffle below did not; read loss last, as the week reads it, on five.
    const club = "S-10u_2026-0027";
    const split = fixture.games.filter(
      (game) => game.date === "2025-11-13" && [game.teamAId, game.teamBId].includes(club)
    );
    expect(split.map((game) => [game.startTs, game.teamAScore! > game.teamBScore!])).toEqual([
      [undefined, false],
      [undefined, true],
    ]);
    const boards = build(fixture.teams, fixture.games);
    const fall = boards.find((board) => board.pageId === "ag_10u_2026" && board.half === "fall");
    expect(fall?.weekly?.streaks).toEqual([{ teamId: club, wins: 5 }]);
    expect(
      build(shuffled(fixture.teams, 1), shuffled(fixture.games, 101)),
      "both shuffled"
    ).toStrictEqual(boards);
    expect(build(fixture.teams, [...fixture.games].reverse()), "the games").toStrictEqual(boards);
  });
});

/*
 * A pool made to hold each tie of a week exactly, which a drawn fixture holds by luck if at all.
 * Two strong clubs, four in the middle and two weak, six rounds of 15-0 wins down the table, so
 * every chance between strong and weak is the floor's. Then, each stored in two orders:
 * - four wins by the weak over the strong on one day, every one an upset of the same chance;
 * - a doubleheader between the strong clubs still to play, at two starts;
 * - a day the first middle club lost one and won one, neither with a start, and five wins after.
 * Until board rules 15 the second order named another three of the four upsets, gave the game
 * ahead its later start and the club a run of six for five; the rows were the same throughout.
 */
describe("a week whose ties the order of the games used to settle", () => {
  const today = "2027-04-15";
  const ageGroups: AgeGroup[] = [
    { id: "g10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
  ];
  const strong = ["s1", "s2"];
  const middle = ["m1", "m2", "m3", "m4"];
  const weak = ["w1", "w2"];
  const teams: ScoutTeam[] = [...strong, ...middle, ...weak].map((id) => ({
    id,
    name: `Club ${id}`,
  }));
  let made = 0;
  const game = (a: string, b: string, date: string, more: Partial<ScoutGame> = {}): ScoutGame => ({
    id: `x${(made += 1)}`,
    teamAId: a,
    teamBId: b,
    ageGroupId: "g10",
    date,
    ...more,
  });
  const final = (a: string, b: string, runsA: number, runsB: number, date: string): ScoutGame =>
    game(a, b, date, { teamAScore: runsA, teamBScore: runsB });

  const rounds: ScoutGame[] = [];
  for (let round = 1; round <= 6; round += 1) {
    const date = `2027-03-0${round}`;
    for (const s of strong) for (const m of middle) rounds.push(final(s, m, 15, 0, date));
    for (const m of middle) for (const w of weak) rounds.push(final(m, w, 15, 0, date));
    rounds.push(final("s1", "s2", 3, 3, date), final("w1", "w2", 3, 3, date));
    rounds.push(final("m1", "m2", 3, 3, date), final("m3", "m4", 3, 3, date));
  }
  const upsets = [
    final("w1", "s1", 1, 0, "2027-04-12"),
    final("w1", "s2", 2, 0, "2027-04-12"),
    final("w2", "s1", 3, 0, "2027-04-12"),
    final("w2", "s2", 4, 0, "2027-04-12"),
  ];
  const ahead = [
    game("s1", "s2", "2027-04-17", { startTs: "2027-04-17T14:00:00.000Z" }),
    game("s1", "s2", "2027-04-17", { startTs: "2027-04-17T17:00:00.000Z" }),
  ];
  const split = [final("m1", "s1", 0, 5, "2027-03-20"), final("m1", "w1", 5, 0, "2027-03-20")];
  const run = [21, 22, 23, 24, 25].map((day) => final("m1", "w2", 5, 0, `2027-03-${day}`));

  const yearBoard = (games: ScoutGame[]): PageBoard => {
    const boards = buildAllBoards({
      ageGroups,
      teams,
      gamesOfYear: (year) => (year === 2027 ? games : []),
      readSeason: () => ({ teams: [], matchups: [], logs: {} }),
      autoRemoved: NO_REMOVALS,
      today,
      past: true,
    });
    return boards.find((board) => board.half === "year")!;
  };

  it("is the same week from the same games stored the other way round", () => {
    const stored = yearBoard([...rounds, ...upsets, ...ahead, ...split, ...run]);
    const other = yearBoard([
      ...rounds,
      ...[...upsets].reverse(),
      ...[...ahead].reverse(),
      ...[...split].reverse(),
      ...run,
    ]);
    expect(other.rows).toStrictEqual(stored.rows);
    // The ties are there, and settled: four upsets at exactly the floor, of which three are named,
    // the top club's two losses first and of those the lower club's win; the earlier start of the
    // doubleheader; and the run that is sure.
    const place = (id: string) => stored.rows.find((row) => row.teamId === id)!.rank;
    expect([place("s2"), place("s1"), place("w2"), place("w1")]).toEqual([1, 2, 7, 8]);
    expect(
      stored.weekly?.upsets.map(({ winnerId, loserId, chance }) => [winnerId, loserId, chance])
    ).toEqual([
      ["w1", "s2", 0.08],
      ["w2", "s2", 0.08],
      ["w1", "s1", 0.08],
    ]);
    expect(stored.weekly?.ahead?.start).toBe(Date.parse("2027-04-17T14:00:00.000Z") / 60_000);
    expect(stored.weekly?.streaks).toEqual([{ teamId: "m1", wins: 5 }]);
    expect(other.weekly).toStrictEqual(stored.weekly);
  });
});
