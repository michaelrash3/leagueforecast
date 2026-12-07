import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSimulationOdds } from "./useSimulationWorker";
import { buildPredictionEngine } from "../lib/predictionEngine";
import {
  attachAdjustedRatings,
  calculateTeams,
  simulateGoldOddsRun,
  simulationSeed,
} from "../lib/sim";
import { DEFAULT_SETTINGS, type GameLog, type Matchup, type Settings } from "../lib/types";

/*
 * The odds follow the teams they are simulated with, whatever about a final moved them.
 *
 * The seed is built from the finals' runs, and the runs were all of a final that the key of a run
 * knew. A league keeping the full box score reads strikeouts, hits, walks and errors off each final
 * too, and every league reads the order its results came in. Correct one of those on a game already
 * final and the teams changed while the key did not: the Gold % stayed as simulated before, about a
 * point out, until the page was loaded again, and the pick beside it moved at once. Here the runs,
 * and so the seed, are the same on both sides of each correction.
 */
const ids = ["A", "B", "C", "D", "E", "F"];
const bases = ids.map((id) => ({ id, name: id }));
const settingsFor = (pitchMode: Settings["pitchMode"]): Settings => ({
  ...DEFAULT_SETTINGS,
  pitchMode,
  scoreDetail: "full",
  goldCutoff: 3,
  postseasonFormat: "cut",
});
const final = (away: number, home: number): GameLog => ({
  awayRuns: String(away),
  homeRuns: String(home),
  awayHits: "6",
  homeHits: "6",
  awayK: "5",
  homeK: "5",
  awayErrors: "1",
  homeErrors: "1",
  awayWalksAllowed: "3",
  homeWalksAllowed: "3",
  innings: "6",
  isFinal: true,
});
const scores: [number, number][] = [
  [5, 4],
  [3, 6],
  [7, 7],
  [4, 2],
  [2, 5],
  [6, 5],
  [8, 3],
  [1, 2],
  [4, 6],
  [5, 5],
  [3, 1],
  [2, 4],
  [6, 2],
  [3, 3],
  [4, 5],
];
// Three rounds of everybody against everybody: two played, the third to come.
const matchups: Matchup[] = [];
const logs: Record<string, GameLog> = {};
for (let round = 0; round < 3; round += 1) {
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) {
      const n = matchups.length;
      const [away, home] = (i + j + round) % 2 ? [ids[i]!, ids[j]!] : [ids[j]!, ids[i]!];
      matchups.push({ id: `g${n}`, date: `${4 + round}/${1 + (((n % 15) * 2) % 28)}`, away, home });
      if (round < 2) logs[`g${n}`] = final(...scores[n % scores.length]!);
    }
  }
}

const ITERATIONS = 1000;
/** What the page hands the odds: the teams off the finals, rated, and the seed off the runs. */
const pageState = (settings: Settings, games: Matchup[], played: Record<string, GameLog>) => {
  const records = calculateTeams(bases, games, played, settings);
  const teams = attachAdjustedRatings(
    records,
    buildPredictionEngine(records, games, played, settings).ratings
  );
  const remaining = games.filter((game) => !played[game.id]?.isFinal);
  const seedText = simulationSeed(games, played, "odds");
  return {
    input: { teams, remaining, iterations: ITERATIONS, seedText, cutoff: 3, settings },
    seedText,
    odds: simulateGoldOddsRun(teams, remaining, ITERATIONS, seedText, 3, settings).odds,
  };
};
type PageInput = ReturnType<typeof pageState>["input"];

/** Team A's finals with `fix` put on A's side of each. */
const withA = (fix: (log: GameLog, side: "away" | "home") => GameLog): Record<string, GameLog> =>
  Object.fromEntries(
    matchups.flatMap((game) => {
      const log = logs[game.id];
      if (!log) return [];
      const side = game.away === "A" ? "away" : game.home === "A" ? "home" : undefined;
      return [[game.id, side ? fix(log, side) : log]];
    })
  );

const follows = async (before: ReturnType<typeof pageState>, after: typeof before) => {
  // The fixture is worth something: the runs, and so the seed, are the same, and the odds are not.
  expect(after.seedText).toBe(before.seedText);
  expect(after.odds).not.toEqual(before.odds);
  const { result, rerender } = renderHook(
    ({ input }: { input: PageInput }) => useSimulationOdds(input, 0),
    { initialProps: { input: before.input } }
  );
  await waitFor(() => expect(result.current.odds).toEqual(before.odds));
  rerender({ input: after.input });
  await waitFor(() => expect(result.current.odds).toEqual(after.odds));
  expect(result.current.pending).toBe(false);
};

describe("simulated odds after a correction to a final that leaves its runs alone", () => {
  it("are simulated again when its strikeouts are corrected, in machine pitch", async () => {
    const settings = settingsFor("machine");
    const fixed = withA((log, side) => ({ ...log, [side === "away" ? "awayK" : "homeK"]: "0" }));
    await follows(pageState(settings, matchups, logs), pageState(settings, matchups, fixed));
  });

  it("are simulated again when its walks are corrected, in player pitch", async () => {
    const settings = settingsFor("player");
    const fixed = withA((log, side) => ({
      ...log,
      [side === "away" ? "awayWalksAllowed" : "homeWalksAllowed"]: "9",
    }));
    await follows(pageState(settings, matchups, logs), pageState(settings, matchups, fixed));
  });

  it("are simulated again when its date is moved, which is what form is read from", async () => {
    const settings = settingsFor("player");
    const moved = matchups.map((game) =>
      logs[game.id] && (game.away === "A" || game.home === "A") && game.date.startsWith("4/")
        ? { ...game, date: game.date.replace("4/", "6/") }
        : game
    );
    await follows(pageState(settings, matchups, logs), pageState(settings, moved, logs));
  });

  /*
   * What the seed was chosen to avoid, and what every number of a team must not bring back: a
   * four-thousand-season run on each keystroke of a score still being typed. Only a final is read
   * into a team, so a game in progress moves no number of any.
   */
  it("are not simulated again for a score typed into a game still in progress", () => {
    const settings = settingsFor("machine");
    const open = matchups.find((game) => !logs[game.id])!;
    const typing = (runs: string): Record<string, GameLog> => ({
      ...logs,
      [open.id]: { ...final(0, 0), awayRuns: runs, awayK: runs, isFinal: false },
    });
    const { result, rerender } = renderHook(
      ({ input }: { input: PageInput }) => useSimulationOdds(input, 0),
      { initialProps: { input: pageState(settings, matchups, typing("1")).input } }
    );
    const key = result.current.inputKey;
    rerender({ input: pageState(settings, matchups, typing("12")).input });
    expect(result.current.inputKey).toBe(key);
  });
});
