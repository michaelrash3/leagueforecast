import { describe, expect, it } from "vitest";
import { FIXTURE_TODAY, mulberry32, poolFixture } from "../../../../scripts/poolFixture";
import {
  ageGroupYear,
  scoutRatingGames,
  WEB_SAMPLE,
  type AgeGroup,
  type ScoutGame,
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

const boardsOf = (clubsPerPage: number, past: boolean) => {
  const fixture = poolFixture({ seed: 7, clubsPerPage });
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
});
