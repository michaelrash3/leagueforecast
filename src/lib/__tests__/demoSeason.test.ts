import { describe, expect, it } from "vitest";
import { NO_REMOVALS } from "../autoRemoved";
import { buildDemoSeason } from "../demoSeason";
import { shiftIsoDay } from "../date";
import { deriveAllKnown, seasonsReader } from "../live/allKnown";
import { countsTowardRating, isScoutGamePlayed, type AgeGroup } from "../teamRankings";
import { dateInSquadYear, segmentOfDate, segmentOn } from "../teamRankings/seasons";
import { coerceLogs, coerceMatchups, coerceTeams } from "../validate";

/*
 * The demo season put on a Team Rankings page showed nothing there: "Add a game in Games to start
 * ranking teams", and both halves of the year "not played", with eighteen finals on the page. Seen
 * on 1 December 2026, on the "9U 2027" page that day offers.
 *
 * Its dates were one fixed spring, April 5 to May 17. A League Standings date carries no year and
 * is placed by the page's (`dateInSquadYear`), so on a 2027 page those finals were April and May
 * of 2027, and a score dated after today counts for nothing (`countsTowardRating`): it is how a
 * schedule somebody filled in ahead is kept off the boards. Nothing was wrong with either rule. The
 * sample was a season already over on most days of the year, and one still to come on the rest.
 *
 * It is built from the day it is loaded now, so the tests here say which day that is.
 */

const PAGE = "page-9u";
const SEASON = "season-demo";

/** The demo as storage hands it to Team Rankings (`readStoredSeason`), on the page of `year`. */
const onPage = (today: string, year: number) => {
  const demo = buildDemoSeason(today);
  const teams = coerceTeams(JSON.parse(JSON.stringify(demo.teams)));
  const matchups = coerceMatchups(JSON.parse(JSON.stringify(demo.matchups)), teams);
  const logs = coerceLogs(JSON.parse(JSON.stringify(demo.logs)), matchups);
  const ageGroups: AgeGroup[] = [
    { id: PAGE, name: `9U ${year}`, ageLevel: 9, year, seasonIds: [SEASON] },
  ];
  return deriveAllKnown({
    ageGroups,
    teams: [],
    yearGames: [],
    readSeason: seasonsReader(new Map([[SEASON, { teams, matchups, logs }]])),
    autoRemoved: NO_REMOVALS,
  });
};

describe("the demo season", () => {
  it("is the season it always was when loaded on the day its fifth round is played", () => {
    // The fixed table it had, which 3 May 2026 gives back: the pins that read the demo keep theirs.
    const demo = buildDemoSeason("2026-05-03");
    expect([...new Set(demo.matchups.map((game) => game.date))]).toEqual([
      "4/5",
      "4/12",
      "4/19",
      "4/26",
      "5/3",
      "5/10",
      "5/17",
    ]);
    expect(demo.matchups).toHaveLength(28);
    expect(Object.values(demo.logs).filter((log) => log.isFinal)).toHaveLength(18);
  });

  it("counts on the page of the season being played, on the day it was seen not to", () => {
    const today = "2026-12-01";
    const { year } = segmentOn(today);
    expect(year).toBe(2027);
    const { games } = onPage(today, year);
    expect(games).toHaveLength(28);
    expect(games.filter(isScoutGamePlayed)).toHaveLength(18);
    expect(games.filter((game) => countsTowardRating(game, today))).toHaveLength(18);
    // All of it in the half being played, so the Fall 2026 table is the one with games on it.
    expect(new Set(games.map((game) => segmentOfDate(game.date, year)))).toEqual(new Set(["fall"]));
  });

  it("does on every day of a baseball year, inside the half that day is in", () => {
    for (let day = "2026-08-01"; day <= "2027-07-31"; day = shiftIsoDay(day, 1)) {
      const { year, segment } = segmentOn(day);
      const { games } = onPage(day, year);
      const counted = games.filter((game) => countsTowardRating(game, day));
      expect([day, counted.length]).toEqual([day, 18]);
      expect([day, ...new Set(games.map((game) => segmentOfDate(game.date, year)))]).toEqual([
        day,
        segment,
      ]);
    }
  });

  it("plays its rounds in order, the fifth on the day it is loaded", () => {
    for (const today of ["2026-08-01", "2026-08-20", "2026-12-25", "2027-01-02", "2027-07-28"]) {
      const { year } = segmentOn(today);
      const demo = buildDemoSeason(today);
      const days = demo.matchups.map((game) => dateInSquadYear(game.date, year) ?? "");
      expect([today, days]).toEqual([today, [...days].sort()]);
      // Rounds are four games each: the fifth holds the last two finals and the first two to play.
      expect([today, days[16]]).toEqual([today, today]);
    }
  });
});
