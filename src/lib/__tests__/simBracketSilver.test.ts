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
