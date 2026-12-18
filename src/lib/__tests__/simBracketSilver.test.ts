import { describe, expect, it } from "vitest";
import { calculateTeams, rankOptionsFromSettings, rankTeams, simulateBracketOdds } from "../sim";
import {
  DEFAULT_SETTINGS,
  type GameLog,
  type Matchup,
  type Settings,
  type TeamBase,
} from "../types";

/*
 * The Silver bracket's odds, drawn beside the Gold bracket's. Placeholder teams: eight of them in a
 * single round robin, the first eighteen games final and ten still to play, so that who lands in
 * which bracket is itself drawn. The scores are a fixed pattern with no clock read anywhere: the
 * simulation is given a seed text and nothing else.
 */

const bases: TeamBase[] = ["A", "B", "C", "D", "E", "F", "G", "H"].map((id) => ({
  id,
  name: `Team ${id}`,
}));

const games: Matchup[] = bases.flatMap((away, a) =>
  bases.slice(a + 1).map((home, b) => ({
    id: `g${a}${a + 1 + b}`,
    date: `5/${1 + ((a * 3 + b) % 28)}`,
    away: away.id,
    home: home.id,
  }))
);

const final = (awayRuns: number, homeRuns: number): GameLog => ({
  awayRuns: String(awayRuns),
  homeRuns: String(homeRuns),
  awayHits: "",
  homeHits: "",
  awayK: "",
  homeK: "",
  innings: "6",
  isFinal: true,
});

const PLAYED = 18;

/** The better-lettered side scores more, by a margin that varies with the game, some upset. */
const logs: Record<string, GameLog> = Object.fromEntries(
  games.slice(0, PLAYED).map((game, at) => {
    const upset = at % 5 === 3;
    const strong = 4 + ((at * 7) % 6);
    const weak = 1 + ((at * 3) % 4);
    return [game.id, upset ? final(weak, strong) : final(strong, weak)];
  })
);

const settings: Settings = { ...DEFAULT_SETTINGS, postseasonFormat: "cut", goldCutoff: 4 };

const midSeason = () => ({
  teams: calculateTeams(bases, games, logs, settings),
  remaining: games.slice(PLAYED),
});

/** The season with every game final, ranked: the table both brackets are seeded from. */
const finished = () => {
  const every: Record<string, GameLog> = Object.fromEntries(
    games.map((game, at) => {
      const upset = at % 5 === 3;
      const strong = 4 + ((at * 7) % 6);
      const weak = 1 + ((at * 3) % 4);
      return [game.id, upset ? final(weak, strong) : final(strong, weak)];
    })
  );
  return rankTeams(
    calculateTeams(bases, games, every, settings),
    rankOptionsFromSettings(settings)
  );
};

const gold = (result: ReturnType<typeof simulateBracketOdds>) => ({
  seedDistribution: result.seedDistribution,
  championOdds: result.championOdds,
  finalsOdds: result.finalsOdds,
  iterations: result.iterations,
});

describe("the Gold bracket's odds, with a Silver bracket drawn beside it", () => {
  /*
   * Pinned on the code as it was before the Silver bracket was drawn at all, to every digit: the
   * Silver games draw from a stream of their own, so the Gold bracket's seasons and games are the
   * ones they were.
   */
  it("are what they were, a season half played", () => {
    const { teams, remaining } = midSeason();
    expect(gold(simulateBracketOdds(teams, remaining, 300, "silver-pin", 4, settings)))
      .toMatchInlineSnapshot(`
      {
        "championOdds": {
          "A": 26,
          "B": 20,
          "C": 28.000000000000004,
          "D": 16,
          "E": 7.000000000000001,
          "F": 0.6666666666666667,
          "G": 0.6666666666666667,
          "H": 1.6666666666666667,
        },
        "finalsOdds": {
          "A": 52.33333333333333,
          "B": 49.333333333333336,
          "C": 47.66666666666667,
          "D": 32.666666666666664,
          "E": 12,
          "F": 1.3333333333333335,
          "G": 2,
          "H": 2.666666666666667,
        },
        "iterations": 300,
        "seedDistribution": {
          "A": [
            100,
            0,
            0,
            0,
            0,
            0,
            0,
            0,
          ],
          "B": [
            0,
            64,
            35,
            1,
            0,
            0,
            0,
            0,
          ],
          "C": [
            0,
            0,
            37.666666666666664,
            59.333333333333336,
            3,
            0,
            0,
            0,
          ],
          "D": [
            0,
            35,
            17,
            11,
            19,
            14.000000000000002,
            2.3333333333333335,
            1.6666666666666667,
          ],
          "E": [
            0,
            1,
            9.333333333333334,
            16.666666666666664,
            34.333333333333336,
            19.333333333333332,
            9.666666666666666,
            9.666666666666666,
          ],
          "F": [
            0,
            0,
            0,
            2.666666666666667,
            13.333333333333334,
            24.666666666666668,
            30.333333333333336,
            28.999999999999996,
          ],
          "G": [
            0,
            0,
            0,
            4.333333333333334,
            11.333333333333332,
            17.333333333333336,
            29.666666666666668,
            37.333333333333336,
          ],
          "H": [
            0,
            0,
            1,
            5,
            19,
            24.666666666666668,
            28.000000000000004,
            22.333333333333332,
          ],
        },
      }
    `);
  });

  it("are what they were with three Silver teams, one of them on a bye", () => {
    const { teams, remaining } = midSeason();
    const five = { ...settings, goldCutoff: 5 };
    const result = simulateBracketOdds(teams, remaining, 300, "silver-pin", 5, five);
    expect({ championOdds: result.championOdds, finalsOdds: result.finalsOdds })
      .toMatchInlineSnapshot(`
        {
          "championOdds": {
            "A": 23.666666666666668,
            "B": 24.333333333333336,
            "C": 17.333333333333336,
            "D": 20.666666666666668,
            "E": 8.666666666666668,
            "F": 2.3333333333333335,
            "G": 1,
            "H": 2,
          },
          "finalsOdds": {
            "A": 47.66666666666667,
            "B": 47.66666666666667,
            "C": 38,
            "D": 38.666666666666664,
            "E": 15.333333333333332,
            "F": 4.333333333333334,
            "G": 3,
            "H": 5.333333333333334,
          },
        }
      `);
  });

  it("are what they were once the season is over and a Gold game is in", () => {
    const teams = finished();
    const kept = { "bracket-r1-g1": final(2, 5) };
    const result = simulateBracketOdds(teams, [], 300, "silver-pin", 4, settings, kept);
    expect({ championOdds: result.championOdds, finalsOdds: result.finalsOdds })
      .toMatchInlineSnapshot(`
        {
          "championOdds": {
            "A": 52.33333333333333,
            "B": 24,
            "C": 0,
            "D": 23.666666666666668,
            "E": 0,
            "F": 0,
            "G": 0,
            "H": 0,
          },
          "finalsOdds": {
            "A": 100,
            "B": 46.33333333333333,
            "C": 0,
            "D": 53.666666666666664,
            "E": 0,
            "F": 0,
            "G": 0,
            "H": 0,
          },
        }
      `);
  });
});

const sum = (values: Record<string, number>) =>
  Object.values(values).reduce((total, value) => total + value, 0);

describe("the Silver bracket's odds", () => {
  it("are counted for the teams that land below the cut, a season half played", () => {
    const { teams, remaining } = midSeason();
    const result = simulateBracketOdds(teams, remaining, 300, "silver-pin", 4, settings);
    const silver = result.silver;
    expect(silver).toBeDefined();
    if (!silver) return;

    // Every season crowns one Silver champion from two finalists.
    expect(sum(silver.championOdds)).toBeCloseTo(100, 9);
    expect(sum(silver.finalsOdds)).toBeCloseTo(200, 9);
    bases.forEach(({ id }) => {
      const below = (result.seedDistribution[id] ?? []).slice(4).reduce((a, b) => a + b, 0);
      // A team reaches the Silver final only in a season that put it below the cut, and wins the
      // bracket only from its final.
      expect(silver.finalsOdds[id]).toBeLessThanOrEqual(below + 1e-9);
      expect(silver.championOdds[id]).toBeLessThanOrEqual((silver.finalsOdds[id] ?? 0) + 1e-9);
      // And it wins at most one of the two brackets a season.
      expect((result.championOdds[id] ?? 0) + (silver.championOdds[id] ?? 0)).toBeLessThanOrEqual(
        100 + 1e-9
      );
    });
    // First place is already A's, so no season puts it in the Silver bracket.
    expect(result.seedDistribution.A?.[0]).toBe(100);
    expect(silver.championOdds.A).toBe(0);
    expect(silver.finalsOdds.A).toBe(0);

    expect(silver).toMatchInlineSnapshot(`
      {
        "championOdds": {
          "A": 0,
          "B": 0,
          "C": 1.3333333333333335,
          "D": 12,
          "E": 21.333333333333336,
          "F": 20.666666666666668,
          "G": 22,
          "H": 22.666666666666664,
        },
        "finalsOdds": {
          "A": 0,
          "B": 0,
          "C": 1.6666666666666667,
          "D": 21.666666666666668,
          "E": 40.666666666666664,
          "F": 46,
          "G": 44.333333333333336,
          "H": 45.666666666666664,
        },
      }
    `);
  });

  it("are the same for a fixed seed, and move with the seed", () => {
    const { teams, remaining } = midSeason();
    const once = simulateBracketOdds(teams, remaining, 200, "one", 4, settings);
    const again = simulateBracketOdds(teams, remaining, 200, "one", 4, settings);
    const other = simulateBracketOdds(teams, remaining, 200, "two", 4, settings);
    expect(again.silver).toEqual(once.silver);
    expect(other.silver).not.toEqual(once.silver);
  });

  it("are not given where the league plays no Silver bracket", () => {
    const { teams, remaining } = midSeason();
    // The cut takes every team; an all-in league; a league with no postseason, whose cut is 0 and
    // whose "everyone below it" would otherwise be the whole league.
    const everyone = { ...settings, goldCutoff: 8 };
    const allIn = { ...settings, postseasonFormat: "all" as const };
    const none = { ...settings, postseasonFormat: "none" as const };
    expect(simulateBracketOdds(teams, remaining, 60, "s", 8, everyone).silver).toBeUndefined();
    expect(simulateBracketOdds(teams, remaining, 60, "s", 8, allIn).silver).toBeUndefined();
    expect(simulateBracketOdds(teams, remaining, 60, "s", 0, none).silver).toBeUndefined();
  });

  it("are not given for one team below the cut, which is no bracket", () => {
    const { teams, remaining } = midSeason();
    const seven = { ...settings, goldCutoff: 7 };
    expect(simulateBracketOdds(teams, remaining, 60, "s", 7, seven).silver).toBeUndefined();
  });

  it("put both of two Silver teams in the final", () => {
    const { teams, remaining } = midSeason();
    const six = { ...settings, goldCutoff: 6 };
    const result = simulateBracketOdds(teams, remaining, 300, "silver-pin", 6, six);
    bases.forEach(({ id }) => {
      const distribution = result.seedDistribution[id] ?? [];
      expect(result.silver?.finalsOdds[id]).toBeCloseTo(
        (distribution[6] ?? 0) + (distribution[7] ?? 0),
        9
      );
    });
    expect(sum(result.silver?.championOdds ?? {})).toBeCloseTo(100, 9);
  });

  it("send the first of three Silver teams to the final on its bye", () => {
    const { teams, remaining } = midSeason();
    const five = { ...settings, goldCutoff: 5 };
    const result = simulateBracketOdds(teams, remaining, 300, "silver-pin", 5, five);
    const silver = result.silver;
    expect(silver).toBeDefined();
    if (!silver) return;
    expect(sum(silver.championOdds)).toBeCloseTo(100, 9);
    expect(sum(silver.finalsOdds)).toBeCloseTo(200, 9);
    bases.forEach(({ id }) => {
      const distribution = result.seedDistribution[id] ?? [];
      const sixth = distribution[5] ?? 0;
      const lower = (distribution[6] ?? 0) + (distribution[7] ?? 0);
      // Sixth place is the Silver bracket's first seed: in the final every season it is sixth,
      // with no game to win, while seventh and eighth play each other for the other place.
      expect(silver.finalsOdds[id]).toBeGreaterThanOrEqual(sixth - 1e-9);
      expect(silver.finalsOdds[id]).toBeLessThanOrEqual(sixth + lower + 1e-9);
    });
  });
});

describe("a Silver game already played", () => {
  // The finished table: A, D, B, C in the Gold bracket and E, F, G, H in the Silver, which seats
  // E against H in `silver-bracket-r1-g1` and F against G in `silver-bracket-r1-g2`.
  it("is seeded from the teams below the cut", () => {
    expect(finished().map((team) => team.id)).toEqual(["A", "D", "B", "C", "E", "F", "G", "H"]);
  });

  it("is taken as it ended, rather than drawn again", () => {
    const upset = { "silver-bracket-r1-g1": final(6, 2) }; // H, below, beats E
    const silver = simulateBracketOdds(finished(), [], 300, "s", 4, settings, upset).silver;
    expect(silver?.finalsOdds.E).toBe(0);
    expect(silver?.championOdds.E).toBe(0);
    expect(silver?.finalsOdds.H).toBe(100);
    // The other semifinal is still drawn.
    expect(silver?.finalsOdds.F).toBeGreaterThan(0);
    expect(silver?.finalsOdds.G).toBeGreaterThan(0);
  });

  it("gives the Silver champion every chance once its final is played", () => {
    const done = {
      "silver-bracket-r1-g1": final(6, 2), // H beats E
      "silver-bracket-r1-g2": final(1, 4), // F, above, beats G
      "silver-bracket-r2-g1": final(3, 5), // the final: H, above, beats F
    };
    const silver = simulateBracketOdds(finished(), [], 300, "s", 4, settings, done).silver;
    expect(silver?.championOdds).toEqual({ A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0, H: 100 });
    expect(silver?.finalsOdds.F).toBe(100);
    expect(silver?.finalsOdds.G).toBe(0);
  });

  it("decides nothing in the Gold bracket, nor a Gold game anything in the Silver", () => {
    const teams = finished();
    const none = simulateBracketOdds(teams, [], 300, "s", 4, settings);
    const silverKept = simulateBracketOdds(teams, [], 300, "s", 4, settings, {
      "silver-bracket-r1-g1": final(6, 2),
    });
    const goldKept = simulateBracketOdds(teams, [], 300, "s", 4, settings, {
      "bracket-r1-g1": final(6, 2),
    });
    expect(gold(silverKept)).toEqual(gold(none));
    expect(goldKept.silver).toEqual(none.silver);
    // Each did decide its own.
    expect(silverKept.silver).not.toEqual(none.silver);
    expect(gold(goldKept)).not.toEqual(gold(none));
  });

  it("is drawn all the same while the regular season still has a game to play", () => {
    const teams = finished();
    const left = [{ id: "late", date: "", away: "A", home: "H" }];
    const upset = { "silver-bracket-r1-g1": final(6, 2) };
    const kept = simulateBracketOdds(teams, left, 200, "s", 4, settings, upset);
    const drawn = simulateBracketOdds(teams, left, 200, "s", 4, settings);
    expect(kept).toEqual(drawn);
    expect(kept.silver?.finalsOdds.E).toBeGreaterThan(0);
  });
});
