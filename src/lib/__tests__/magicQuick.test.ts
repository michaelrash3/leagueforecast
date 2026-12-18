import { describe, expect, it } from "vitest";
import { withOwedGames } from "../magic";
import { plainCutoff, remainingGamesFor } from "../magicPlain";
import { quickCutoff } from "../magicQuick";
import { fuzzLeague, POINTS, type FuzzLeague } from "./magicLeagues";

/*
 * The quick search against the plain one, question by question: for every team of a random
 * league, every count of wins and of losses it could be asked about, in every and in some ending,
 * with a level finish counted against the team and for it. The pin beside this
 * (`magicPinned.test.ts`) holds the sentences the page shows; this holds what is under them, and
 * says which question went wrong.
 */
const disagreements = (league: FuzzLeague) => {
  const games = withOwedGames(league.teams, league.remaining, league.settings);
  const settings = { ...league.settings, goldCutoff: league.cutoff };
  const found: string[] = [];
  let asked = 0;
  league.teams.forEach((team) => {
    const quick = quickCutoff(team.id, league.teams, games, settings);
    if (!quick) return;
    const own = remainingGamesFor(team.id, games).length;
    for (let wins = 0; wins <= own + 1; wins += 1) {
      for (let losses = 0; losses <= own + 1; losses += 1) {
        for (const mode of ["all", "any"] as const) {
          for (const tiesAhead of [true, false]) {
            const plain = plainCutoff(
              team.id,
              league.teams,
              games,
              settings,
              wins,
              losses,
              mode,
              tiesAhead
            );
            asked += 1;
            if (quick(wins, losses, mode, tiesAhead) !== plain)
              found.push(`${league.seed} ${team.id} ${wins}W ${losses}L ${mode} ${tiesAhead}`);
          }
        }
      }
    }
  });
  return { found, asked };
};

describe("the quick exact search", () => {
  it("answers every question as the plain search does", () => {
    let asked = 0;
    const found: string[] = [];
    for (let seed = 5001; seed <= 5090; seed += 1) {
      const result = disagreements(fuzzLeague(seed, { gamesLeft: 1 + (seed % 7) }));
      asked += result.asked;
      found.push(...result.found);
    }
    expect(found).toEqual([]);
    // Not a guard that passes by asking nothing: the tenths are the plain search's, the rest here.
    expect(asked).toBeGreaterThan(20_000);
  }, 30_000);

  it("answers at each of the points a league sets, a tie worth nothing among them", () => {
    POINTS.forEach(([winPoints, tiePoints], points) => {
      const league = fuzzLeague(6000 + points, { gamesLeft: 6, points, teamCount: 7 });
      const games = withOwedGames(league.teams, league.remaining, league.settings);
      const first = league.teams[0]?.id ?? "";
      const quick = quickCutoff(first, league.teams, games, league.settings);
      // Tenths do not add exactly: three ties are not one win's 0.3, and the plain search is asked.
      expect(quick === null, `${winPoints}/${tiePoints}`).toBe(winPoints === 0.3);
      expect(disagreements(league).found).toEqual([]);
    });
  });

  it("leaves to the plain search what it reads in a way of its own", () => {
    const league = fuzzLeague(6100, { gamesLeft: 5, points: 0, teamCount: 6 });
    const { teams, remaining, settings } = league;
    const first = teams[0];
    const game = remaining[0];
    if (!first || !game) throw new Error("the league drawn has no team or no game left");
    expect(quickCutoff(first.id, teams, remaining, settings)).not.toBeNull();
    // Nothing left to play: the table's own ranks answer.
    expect(quickCutoff(first.id, teams, [], settings)).toBeNull();
    expect(quickCutoff("nobody", teams, remaining, settings)).toBeNull();
    expect(quickCutoff(first.id, [...teams, first], remaining, settings)).toBeNull();
    expect(
      quickCutoff(first.id, teams, [{ ...game, home: game.away }, ...remaining], settings)
    ).toBeNull();
    expect(
      quickCutoff(first.id, teams, [{ ...game, home: "" }, ...remaining], settings)
    ).toBeNull();
    expect(
      quickCutoff(first.id, teams, [{ ...game, away: "x", home: "y" }, ...remaining], settings)
    ).toBeNull();
    expect(quickCutoff(first.id, teams, remaining, { ...settings, tiePoints: -1 })).toBeNull();
    expect(quickCutoff(first.id, teams, remaining, { ...settings, goldCutoff: NaN })).toBeNull();
    expect(
      quickCutoff(first.id, [{ ...first, w: 2.5 }, ...teams.slice(1)], remaining, settings)
    ).toBeNull();
  });
});
