import { describe, expect, it } from "vitest";
import { NO_REMOVALS } from "../../autoRemoved";
import { buildDemoSeason } from "../../demoSeason";
import type { AgeGroup } from "../../teamRankings";
import { scoredAhead } from "../../teamRankings/halves";
import { coerceLogs, coerceMatchups, coerceTeams } from "../../validate";
import { seasonsReader } from "../allKnown";
import { buildBoardsAndFacts, livePagesOf } from "../views/board";
import { coerceLivePages } from "../views/boardShape";

/*
 * A League Standings season put on the page of another year was an empty board that gave no
 * reason. Its dates carry no year and are read in the page's (`dateInSquadYear`), so a spring
 * already played is, on next year's page, a spring still to come; a score dated after today counts
 * for nothing (`countsTowardRating`), and the page said "Add a game in Games to start ranking
 * teams" over eighteen finals. The demo season did this on 1 December 2026 before it was dated
 * from the day it is loaded, and a real season put on the wrong page still does.
 *
 * The page now knows how many of its games are scored ahead, and publishes it for the pages that
 * have any, so the empty board can say so.
 */

const TODAY = "2026-12-01";
const SEASON = "season-spring-2026";

/** Spring 2026 as it was played: seven rounds from 5 April, eighteen of them final. */
const springOf2026 = () => {
  const demo = buildDemoSeason("2026-05-03");
  const teams = coerceTeams(JSON.parse(JSON.stringify(demo.teams)));
  const matchups = coerceMatchups(JSON.parse(JSON.stringify(demo.matchups)), teams);
  const logs = coerceLogs(JSON.parse(JSON.stringify(demo.logs)), matchups);
  return { teams, matchups, logs };
};

const built = (pages: AgeGroup[]) =>
  buildBoardsAndFacts({
    ageGroups: pages,
    teams: [],
    gamesOfYear: () => [],
    readSeason: seasonsReader(new Map([[SEASON, springOf2026()]])),
    autoRemoved: NO_REMOVALS,
    today: TODAY,
    past: false,
  });

const page = (id: string, year: number, seasonIds: string[], ageLevel = 9): AgeGroup => ({
  id,
  name: `${ageLevel}U ${year}`,
  ageLevel,
  year,
  seasonIds,
});

describe("a page's games scored on a day still to come", () => {
  it("are every final of a played season put on next year's page, and none on its own year's", () => {
    const wrong = built([page("p-2027", 2027, [SEASON])]);
    expect(wrong.facts.get("p-2027")).toMatchObject({ halves: { fall: 0, spring: 0 }, ahead: 18 });
    expect(wrong.boards.every((board) => board.rows.length === 0)).toBe(true);

    const right = built([page("p-2026", 2026, [SEASON])]);
    expect(right.facts.get("p-2026")).toMatchObject({ halves: { fall: 0, spring: 18 }, ahead: 0 });
  });

  it("are published for the pages that have any, and not at all where none has", () => {
    // Another page of the same year, which is fitted from the same games and holds none of them.
    const pages = [page("p-2027", 2027, [SEASON]), page("p-empty", 2027, [], 10)];
    const said = livePagesOf(built(pages), null);
    expect(said.ahead).toEqual({ "p-2027": 18 });
    // As a device reads them back, and a meta from before this, which says nothing of it.
    expect(coerceLivePages(JSON.parse(JSON.stringify(said)))?.ahead).toEqual({ "p-2027": 18 });
    expect("ahead" in livePagesOf(built([page("p-2026", 2026, [SEASON])]), null)).toBe(false);
    expect(coerceLivePages({ halves: {} })).toEqual({ halves: {} });
  });

  it("are read as counts or not at all", () => {
    for (const ahead of [[], "18", { p: -1 }, { p: 1.5 }, { p: "18" }, null])
      expect(coerceLivePages({ halves: {}, ahead }), JSON.stringify(ahead)).toBeNull();
  });

  it("count a score and a day on the page itself, never an unscored game or a date with no year", () => {
    const game = { id: "g", ageGroupId: "p", teamAId: "a", teamBId: "b" };
    const games = [
      { ...game, date: "2027-04-05", teamAScore: 3, teamBScore: 1 },
      { ...game, date: "2027-04-05" },
      { ...game, date: "2026-12-01", teamAScore: 3, teamBScore: 1 },
      { ...game, date: "4/5", teamAScore: 3, teamBScore: 1 },
      { ...game, ageGroupId: "other", date: "2027-04-05", teamAScore: 3, teamBScore: 1 },
    ];
    expect(scoredAhead(games, "p", TODAY)).toBe(1);
    expect(scoredAhead(games, "other", TODAY)).toBe(1);
    expect(scoredAhead(games, "neither", TODAY)).toBe(0);
  });
});
