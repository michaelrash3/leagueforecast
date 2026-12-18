import { describe, expect, it } from "vitest";
import { buildBracketProjection } from "../bracket";
import { buildDemoSeason } from "../demoSeason";
import { calculateTeams, predictGame, rankOptionsFromSettings, rankTeams } from "../sim";
import { DEFAULT_SETTINGS, type GameLog, type Team } from "../types";

/** The day the demo is loaded on, which dates its rounds: the one its fixed table was written for. */
const DEMO_DAY = "2026-05-03";

const team = (id: string, rank: number, tpi: number, games = 0): Team => ({
  id,
  name: id,
  w: 0,
  l: 0,
  t: 0,
  rs: games * 7,
  ra: games * 7,
  games,
  pct: 0.5,
  runDiff: 0,
  rsg: 7,
  rag: 7,
  hpg: 9,
  kpg: 4,
  oppKpg: 0,
  tpi,
  baseTpi: tpi,
  sos: 0,
  momentum: 0,
  awayK6: null,
  homeK6: null,
  totalK6: null,
  machineDifficulty: 0,
  headToHead: {},
  rank,
});

const final = (awayRuns: string, homeRuns: string): GameLog => ({
  awayRuns,
  homeRuns,
  awayHits: "0",
  homeHits: "0",
  awayK: "0",
  homeK: "0",
  innings: "6",
  isFinal: true,
});

/*
 * A bracket game is the same game wherever it is forecast. Its card handed the forecast the
 * bracket's own teams, and the forecast works out the league's runs a game from the teams it is
 * given: a Gold game was scored at the Gold teams' rate and a Silver game at the Silver teams'.
 */
describe("a bracket card's forecast", () => {
  // A league of eight where the top four score far more than the bottom four.
  const scoring = (
    id: string,
    rank: number,
    tpi: number,
    runsFor: number,
    runsAgainst: number
  ) => ({
    ...team(id, rank, tpi, 10),
    rs: runsFor * 10,
    ra: runsAgainst * 10,
    rsg: runsFor,
    rag: runsAgainst,
  });
  const league = [
    scoring("A", 1, 6, 11, 5),
    scoring("B", 2, 4.5, 10, 6),
    scoring("C", 3, 3, 9, 7),
    scoring("D", 4, 1.5, 8, 7),
    scoring("E", 5, -1.5, 7, 8),
    scoring("F", 6, -3, 6, 9),
    scoring("G", 7, -4.5, 5, 10),
    scoring("H", 8, -6, 4, 11),
  ];
  const settings = { ...DEFAULT_SETTINGS, goldCutoff: 4 };

  it.each([
    ["Gold", 0, "bracket"],
    ["Silver", 4, "silver-bracket"],
  ])(
    "is the game's forecast against the whole league, in the %s bracket",
    (_, startIndex, idPrefix) => {
      const projection = buildBracketProjection({
        teams: league,
        cutoff: 4,
        startIndex,
        idPrefix,
        logs: {},
        settings,
      });
      const semi = projection.rounds[0]?.[0];
      const top = semi?.top.team;
      const bottom = semi?.bottom.team;
      if (!semi?.prediction || !top || !bottom) throw new Error("no semifinal forecast");
      const game = { id: semi.id, date: "", away: bottom.id, home: top.id };
      expect(semi.prediction).toEqual(predictGame(game, league, settings));
      // And not the forecast against the bracket's four alone, which scores it at their rate.
      const four = league.slice(startIndex, startIndex + 4);
      const alone = predictGame(game, four, settings);
      expect([semi.prediction.awayScore, semi.prediction.homeScore]).not.toEqual([
        alone.awayScore,
        alone.homeScore,
      ]);
    }
  );
});

describe("buildBracketProjection", () => {
  it("builds a seeded power-of-two bracket with byes", () => {
    const projection = buildBracketProjection({
      teams: [team("A", 1, 5), team("B", 2, 4), team("C", 3, 3)],
      cutoff: 3,
      logs: {},
      settings: DEFAULT_SETTINGS,
    });

    expect(projection.size).toBe(4);
    expect(projection.rounds).toHaveLength(2);
    expect(projection.rounds[0]).toHaveLength(2);
    expect(projection.rounds[0]?.[0]?.top.team?.id).toBe("A");
    expect(projection.rounds[0]?.[0]?.bottom.team).toBeNull();
  });

  it("uses actual final scores to advance winners over model picks", () => {
    const projection = buildBracketProjection({
      teams: [team("A", 1, 8), team("B", 2, 7), team("C", 3, 1), team("D", 4, 0)],
      cutoff: 4,
      logs: {
        "bracket-r1-g1": final("9", "3"),
        "bracket-r1-g2": final("2", "8"),
        "bracket-r2-g1": final("10", "4"),
      },
      settings: DEFAULT_SETTINGS,
    });

    expect(projection.rounds[0]?.[0]?.winnerId).toBe("D");
    expect(projection.rounds[0]?.[0]?.winnerSource).toBe("actual");
    expect(projection.champion?.id).toBe("B");
    expect(projection.championSource).toBe("actual");
  });

  it("sends the model's favourite on from a close game, the better seed or not", () => {
    // The game the bracket once gave to the underdog: seed 1 a narrow favourite over seed 4.
    const projection = buildBracketProjection({
      teams: [team("C", 1, 0.2, 6), team("B", 2, 4, 6), team("A", 3, 3, 6), team("D", 4, 0, 6)],
      cutoff: 4,
      logs: {},
      settings: DEFAULT_SETTINGS,
    });

    const closeGame = projection.rounds[0]?.[0];

    expect(closeGame?.prediction?.winnerId).toBe("C");
    expect(closeGame?.predictedWinnerId).toBe("C");
    expect(closeGame?.winnerId).toBe("C");
    expect(closeGame?.winnerSource).toBe("projected");
  });

  it("picks no team the model gives the worse chance, on the demo season at every stage", () => {
    const { teams, matchups, logs, settings } = buildDemoSeason(DEMO_DAY);
    const finals = matchups.filter((game) => logs[game.id]?.isFinal);
    let projected = 0;
    for (let played = 0; played <= finals.length; played += 1) {
      const kept: Record<string, GameLog> = {};
      for (const game of finals.slice(0, played)) {
        const log = logs[game.id];
        if (log) kept[game.id] = log;
      }
      const ranked = rankTeams(
        calculateTeams(teams, matchups, kept, settings),
        rankOptionsFromSettings(settings)
      );
      for (let cutoff = 2; cutoff <= teams.length; cutoff += 1) {
        const brackets = [
          buildBracketProjection({ teams: ranked, cutoff, logs: {}, settings }),
          buildBracketProjection({
            teams: ranked,
            cutoff: teams.length - cutoff,
            startIndex: cutoff,
            idPrefix: "silver-bracket",
            logs: {},
            settings,
          }),
        ];
        for (const game of brackets.flatMap((bracket) => bracket.rounds.flat())) {
          if (game.winnerSource !== "projected" || !game.prediction) continue;
          projected += 1;
          // The top slot is the game's home side; level, it goes on.
          const topChance = 1 - game.prediction.awayWinPct;
          const favourite = topChance >= 0.5 ? game.top.team?.id : game.bottom.team?.id;
          expect(game.predictedWinnerId, `${played} played, cutoff ${cutoff}, ${game.id}`).toBe(
            favourite
          );
        }
      }
    }
    // Enough games that the check is not vacuous; the same seasons held 159 underdog picks before.
    expect(projected).toBeGreaterThan(700);
  });

  it("can build a Silver-style bracket from teams below the Gold cutoff", () => {
    const projection = buildBracketProjection({
      teams: [
        team("G1", 1, 9),
        team("G2", 2, 8),
        team("S1", 3, 7),
        team("S2", 4, 6),
        team("S3", 5, 5),
      ],
      cutoff: 3,
      startIndex: 2,
      idPrefix: "silver-bracket",
      logs: {
        "silver-bracket-r1-g1": final("5", "6"),
      },
      settings: DEFAULT_SETTINGS,
    });

    expect(projection.entrantCount).toBe(3);
    expect(projection.rounds[0]?.[0]?.id).toBe("silver-bracket-r1-g1");
    expect(projection.rounds[0]?.[0]?.top.team?.id).toBe("S1");
    expect(projection.rounds[0]?.[0]?.winnerId).toBe("S1");
  });
});
