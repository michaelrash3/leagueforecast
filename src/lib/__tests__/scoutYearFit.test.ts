import { describe, expect, it } from "vitest";
import { FIXTURE_TODAY, fingerprint, poolFixture } from "../../../scripts/poolFixture";
import {
  discountAbout,
  discountMiddle,
  evidenceDiscount,
  fitScoutYear,
  fitScoutYearFor,
  ratingFilter,
  scoutFitYear,
  scoutRatingGames,
  type AgeGroup,
  type ScoutGame,
  type ScoutTeam,
  type SeasonSegment,
} from "../teamRankings";

/**
 * What a year's fit keeps for working out what each of a club's games did to its rating: the games
 * it read and the centre of its discount, and the pieces of the selection and the discount those
 * come from, split out so a device can ask the same questions of one club's games.
 *
 * Pinned on the seeded fixture (`scripts/poolFixture.ts`), with every pinned number taken before
 * the split, so the split is seen to move nothing.
 */

const fixture = poolFixture({ seed: 7, clubsPerPage: 300 });
const { teams, games, ageGroups } = fixture;
const SPANS: ReadonlyArray<SeasonSegment | undefined> = [undefined, "fall", "spring"];
const isClub = (team: ScoutTeam) => !team.placeholder && !team.nameOnly;

/**
 * Two of the 10U ratings below to the last digit, by the V8 version that drew them. Node 22's
 * (V8 12.4) were dropped on 18 December 2026, when the ratings moved and only Node 24 was at hand
 * to draw them again; an engine not listed is held to thirteen places.
 */
const LAST_PLACE: Record<string, readonly [number, number]> = {
  "13.6": [-1.0228703331159557, -2.1120061176314695],
};

describe("a year's fit", () => {
  const page = "ag_10u_2027";
  const fit = fitScoutYearFor(page, teams, games, ageGroups, undefined, FIXTURE_TODAY);
  if (!fit) throw new Error("the fixture's 10U page has a table");

  it("keeps its discount's centre and discounts as it did, to the last digit", () => {
    /*
     * Taken before `evidenceDiscount` was split into its centre and the discount about it, from the
     * same fit, and the same on Node 22, Node 24 and Bun. The three clubs are this year's thinnest,
     * a middling and its thickest record on the page (1, 5 and 26 games), so the discount is seen
     * cutting a rating by 0.45, lifting one by 0.05 and lifting one by 0.45.
     *
     * Moved on purpose on 11 October 2026, when a year of age came to be read at what each level's
     * step is worth (`AGE_STEP_RUNS`): the centre from 0.8515232099323854 and the three ratings
     * from −0.2623, −1.6584 and −2.1254. Two of the new ratings no longer come out the same on
     * every engine: Node 22 and Node 24 round them apart in the last place or two (Bun matches Node
     * 24), so each is pinned by the V8 version that drew it, and held to thirteen places on any
     * other.
     *
     * Moved on purpose again on 17 October 2026, when each rating came to start at its league's
     * level (board rules 7, `scheduleCommunities.ts`): the centre from 0.8627496838160694, since
     * the fit's residual scale moved with its ratings, and the clubs of 1, 5 and 26 games from
     * −0.2466, −1.6151 and −2.2127. Which two of them round apart on the two engines moved too.
     *
     * Moved on purpose again on 18 November 2026, when the ridge fell to half a game and the shown
     * rating came to sit 1.5 standard errors below the fit's (board rules 12, `SCOUT_SHRINKAGE`,
     * `EVIDENCE_STANDARD_ERRORS`): the centre from 0.8628871983096924, and the clubs of 1, 5 and
     * 26 games from −0.8675, −2.1121 and −2.6958, the discount now cutting the first by 1.07 and
     * lifting the others by 0.14 and 0.79. Now the first two round apart on Node 22 and Node 24,
     * measured on both that day, and the third does not.
     *
     * Moved on purpose again on 18 December 2026, when a fit came to read its clubs and games in
     * its own order and its communities were drawn on that walk (board rules 14, `fitOrder.ts`):
     * the centre from 0.8990038542430315, and the clubs of 1, 5 and 26 games from
     * −1.022989749934242, −2.1103357919768713 and −2.7566281201650407, which is by 0.0001, 0.0017
     * and 0.0030 runs.
     */
    expect(fit.middle).toBe(0.8990921021755629);
    const shown = (teamId: string) =>
      fit.confident(fit.adjusted.ratings.get(teamId) ?? 0, fit.effective.get(teamId) ?? 0);
    expect(shown("S-10u_2027-0246")).toBe(-2.75364994155266);
    const engine = (globalThis as { process?: { versions?: { v8?: string } } }).process?.versions
      ?.v8;
    const lastPlace = LAST_PLACE[(engine ?? "").split(".").slice(0, 2).join(".")];
    expect(shown("S-10u_2027-0245")).toBeCloseTo(-1.02287033311596, 13);
    expect(shown("S-10u_2027-0182")).toBeCloseTo(-2.11200611763147, 13);
    if (lastPlace) {
      expect(shown("S-10u_2027-0245")).toBe(lastPlace[0]);
      expect(shown("S-10u_2027-0182")).toBe(lastPlace[1]);
    }
  });

  it("keeps the centre its discount is about, over the year's clubs", () => {
    const clubIds = fit.nodes.filter(isClub).map((team) => team.id);
    const scale = { games: fit.effective, residualScale: fit.adjusted.residualScale };
    expect(fit.middle).toBe(discountMiddle(scale, clubIds));
    // Not every node's: two thirds of a real year's nodes are stand-ins and name-only clubs.
    expect(fit.middle).not.toBe(discountMiddle(scale));
  });

  it("keeps the very games it was handed, not copies of them, in the order it read them", () => {
    const rated = scoutRatingGames(page, teams, games, ageGroups, undefined, FIXTURE_TODAY);
    const again = fitScoutYear(scoutFitYear(page, ageGroups), teams, games, rated, ageGroups);
    // The rows themselves, each once. In the fit's own order since 18 December 2026
    // (`fitOrder.ts`), where it was the very array handed over, in the order it came.
    expect(again.rated).toHaveLength(rated.length);
    const handed = new Set(rated);
    expect(again.rated.every((row) => handed.has(row))).toBe(true);
    expect(new Set(again.rated).size).toBe(rated.length);
    expect(again.nodes.map((team) => team.id)).toEqual(
      again.nodes.map((team) => team.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    );
    // And the fit a page is cut from read the same games, in the same order.
    expect(fit.rated).toEqual(again.rated);
  });
});

describe("the discount, in two parts", () => {
  const pool = {
    games: new Map([
      ["thin", 2],
      ["mid", 9],
      ["thick", 31],
      ["slot", 1],
    ]),
    residualScale: 3.4,
  };
  const cases: Array<[number, number]> = [
    [0, 0],
    [2.5, 2],
    [-1.25, 9],
    [4, 31],
    [0.5, 120],
  ];

  it("is the centre and the discount about it, composed, on every input", () => {
    [undefined, ["thin", "mid", "thick"], ["mid", "missing"]].forEach((centreOn) => {
      const whole = evidenceDiscount(pool, centreOn);
      const parts = discountAbout(discountMiddle(pool, centreOn), pool.residualScale);
      cases.forEach(([rating, played]) =>
        expect(parts(rating, played)).toBe(whole(rating, played))
      );
    });
    // The shrinkage and the number of standard errors reach both parts.
    const whole = evidenceDiscount(pool, undefined, 2.5, 1);
    const parts = discountAbout(discountMiddle(pool, undefined, 2.5), pool.residualScale, 2.5, 1);
    cases.forEach(([rating, played]) => expect(parts(rating, played)).toBe(whole(rating, played)));
  });

  it("leaves a rating alone where the spread is not a number, as it always has", () => {
    // No ridge and no games: an infinite spread says nothing either way.
    const about = discountAbout(discountMiddle(pool, undefined, 0), pool.residualScale, 0);
    expect(about(1.75, 0)).toBe(1.75);
    expect(discountMiddle({ games: new Map(), residualScale: 3 })).toBe(0);
  });
});

describe("the selection, in two parts", () => {
  it("rates the same games on every page and half as before the split", () => {
    // Taken before `ratingFilter` was split out of `scoutRatingGames`: 68,004 rated entries over
    // 11 pages and 3 spans, 4,845 of them across ages. The same games since; their gaps read through
    // each level's step (`AGE_STEP_RUNS`) since 11 October 2026, which moved the print from
    // "6866a45f".
    const selected = ageGroups.flatMap((group: AgeGroup) =>
      SPANS.map((segment) => ({
        page: group.id,
        half: segment ?? "year",
        rated: scoutRatingGames(group.id, teams, games, ageGroups, segment, FIXTURE_TODAY).map(
          ({ game, ageGap }) => [game.id, ageGap]
        ),
      }))
    );
    expect(selected.reduce((sum, { rated }) => sum + rated.length, 0)).toBe(68004);
    expect(fingerprint(selected)).toBe("e0e13164");
  });

  it("asks of one game what the selection asks of the pool, less the roster", () => {
    ageGroups.forEach((group) =>
      SPANS.forEach((segment) => {
        const rates = ratingFilter(group.id, ageGroups, segment, FIXTURE_TODAY);
        const roster = new Set(teams.map((team) => team.id));
        const oneByOne = games
          .filter((game) => rates.counts(game) && roster.has(game.teamAId))
          .filter((game) => roster.has(game.teamBId))
          .map((game) => ({ game, ageGap: rates.ageGap(game) }));
        expect(oneByOne).toEqual(
          scoutRatingGames(group.id, teams, games, ageGroups, segment, FIXTURE_TODAY)
        );
      })
    );
  });

  it("counts a game whose side the roster does not hold, which only the pool can know", () => {
    const groups: AgeGroup[] = [
      { id: "u10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
    ];
    const known: ScoutTeam[] = [{ id: "A", name: "Club A" }];
    const game: ScoutGame = {
      id: "g1",
      ageGroupId: "u10",
      teamAId: "A",
      teamBId: "B",
      teamAScore: 5,
      teamBScore: 3,
      date: "2026-09-12",
    };
    expect(ratingFilter("u10", groups, undefined, "2026-10-01").counts(game)).toBe(true);
    expect(scoutRatingGames("u10", known, [game], groups, undefined, "2026-10-01")).toEqual([]);
    // Played after the day asked about, it does not count yet; in the other half, not at all.
    expect(ratingFilter("u10", groups, undefined, "2026-09-01").counts(game)).toBe(false);
    expect(ratingFilter("u10", groups, "spring", "2026-10-01").counts(game)).toBe(false);
  });

  it("reads the age gap with side A in the home seat, and 0 where a level is unknown", () => {
    const groups: AgeGroup[] = [
      { id: "u9", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: [] },
      { id: "u10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
    ];
    const rates = ratingFilter("u10", groups, undefined, "2026-10-01");
    const game: ScoutGame = {
      id: "g1",
      ageGroupId: "u10",
      teamAId: "A",
      teamBId: "B",
      teamAScore: 5,
      teamBScore: 3,
      date: "2026-09-12",
    };
    // 9U against 10U is one year, read as two of the fit's two-run years: four runs at that age.
    expect(rates.ageGap({ ...game, ageLevelA: 9 })).toBe(-2);
    expect(rates.ageGap({ ...game, ageLevelB: 9 })).toBe(2);
    expect(rates.levelsApart({ ...game, ageLevelA: 9 })).toBe(-1);
    expect(rates.levelsApart({ ...game, ageLevelB: 9 })).toBe(1);
    expect(rates.ageGap(game)).toBe(0);
    expect(rates.ageGap({ ...game, ageGroupId: "elsewhere", ageLevelA: 9 })).toBe(0);
    expect(rates.levelsApart({ ...game, ageGroupId: "elsewhere", ageLevelA: 9 })).toBe(0);
  });
});
