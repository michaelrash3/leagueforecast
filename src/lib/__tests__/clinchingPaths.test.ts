import { describe, expect, it } from "vitest";
import {
  clinchingPathForTeam,
  clinchingPathsForTeams,
  goldCutLineSnapshot,
} from "../clinchingPaths";
import { seasonDaysFromToday } from "../leagueFindings";
import { DEFAULT_SETTINGS, type Matchup, type SwingGame, type TeamWithProjection } from "../types";

const team = (
  overrides: Partial<TeamWithProjection> & { id: string; name?: string }
): TeamWithProjection => ({
  name: overrides.name ?? overrides.id,
  w: 0,
  l: 0,
  t: 0,
  rs: 0,
  ra: 0,
  games: 0,
  pct: 0,
  runDiff: 0,
  rsg: 0,
  rag: 0,
  hpg: 0,
  kpg: 0,
  oppKpg: 0,
  tpi: 0,
  baseTpi: 0,
  sos: 0,
  momentum: 0,
  awayK6: null,
  homeK6: null,
  totalK6: null,
  machineDifficulty: 0,
  projectedRank: overrides.projectedRank ?? overrides.rank ?? 99,
  projectedRecord: "0-0",
  projectedRunDiff: 0,
  goldPct: overrides.goldPct ?? 50,
  goldTrend: [],
  goldStatus: overrides.goldStatus ?? "Alive",
  maxPoints: overrides.maxPoints ?? 2,
  blockersAhead: overrides.blockersAhead ?? 0,
  maxPct: overrides.maxPct ?? 1,
  minPct: overrides.minPct ?? 0,
  ...overrides,
  id: overrides.id,
});

const swing = (overrides: Partial<SwingGame>): SwingGame => ({
  game: { id: "g1", date: "5/1", away: "A", home: "B" },
  opponentName: "Bears",
  teamIsAway: false,
  winSeed: 2,
  lossSeed: 4,
  modelPick: "Aces",
  winPct: 0.56,
  ...overrides,
});

const settings = { ...DEFAULT_SETTINGS, goldCutoff: 2 };
/** Every game today's, for the tests a team's next game is not what they are about. */
const allToday = () => 0;

describe("clinchingPathForTeam", () => {
  it("summarizes clinched and eliminated teams plainly", () => {
    expect(
      clinchingPathForTeam({
        team: team({ id: "A", name: "Aces", rank: 1, goldStatus: "Clinched" }),
        teams: [],
        remaining: [],
        cutoff: 2,
        settings,
        swings: [],
        daysFromToday: allToday,
      }).notes[0]
    ).toContain("clinched");

    expect(
      clinchingPathForTeam({
        team: team({ id: "D", name: "Ducks", rank: 4, goldStatus: "Eliminated" }),
        teams: [],
        remaining: [],
        cutoff: 2,
        settings,
        swings: [],
        daysFromToday: allToday,
      }).notes[0]
    ).toContain("Eliminated");
  });

  /*
   * The chip on a path wrote the odds as a bare rounded percent, where Standings and the Forecast
   * write "<1%" for a chance that rounds to none and "99%+" for one short of a clinch: one team
   * read "<1%" on Standings and "1%" on its path, another "99%+" and "100%".
   */
  it("writes a path's odds as Standings writes them", () => {
    const labelAt = (goldPct: number) =>
      clinchingPathForTeam({
        team: team({ id: "A", name: "Aces", rank: 3, goldPct }),
        teams: [],
        remaining: [],
        cutoff: 2,
        settings,
        swings: [],
        daysFromToday: allToday,
      }).goldPctLabel;
    expect(labelAt(0.6)).toBe("<1%");
    expect(labelAt(99.7)).toBe("99%+");
    expect(labelAt(42.4)).toBe("42%");
  });

  it("highlights bubble swing games in Gold path language", () => {
    const note = clinchingPathForTeam({
      team: team({ id: "A", name: "Aces", rank: 3, projectedRank: 3, goldPct: 44 }),
      teams: [team({ id: "A", rank: 3 }), team({ id: "B", rank: 2 }), team({ id: "C", rank: 1 })],
      remaining: [{ id: "g1", date: "5/1", away: "A", home: "B" }],
      cutoff: 2,
      settings,
      swings: [swing({ winSeed: 2, lossSeed: 4 })],
      exactLimit: 0,
      daysFromToday: allToday,
    });

    expect(note.notes.join(" ")).toContain("win projects inside Gold");
    expect(note.priority).toBeGreaterThan(0);
  });

  it("points outside bubble teams toward help from nearby rivals", () => {
    const teams: TeamWithProjection[] = [
      team({ id: "A", name: "Aces", rank: 3, projectedRank: 3 }),
      team({ id: "B", name: "Bears", rank: 2, projectedRank: 2 }),
      team({ id: "C", name: "Comets", rank: 1, projectedRank: 1 }),
      team({ id: "D", name: "Ducks", rank: 4, projectedRank: 4 }),
    ];
    const remaining: Matchup[] = [{ id: "g2", date: "5/2", away: "B", home: "D" }];

    const note = clinchingPathForTeam({
      team: teams.find((item) => item.id === "A")!,
      teams,
      remaining,
      cutoff: 2,
      settings,
      swings: [],
      exactLimit: 0,
      daysFromToday: allToday,
    });

    expect(note.notes.join(" ")).toContain("get help if");
  });

  /*
   * A schedule stores its games in the order they were made: a round robin its pairings, dates
   * typed in after. Read in that order, a bubble team was "Eliminated if Bears beat them next" with
   * the Ducks to play two weeks before the Bears.
   */
  it("names the opponent a team plays next, by day and start, not the one stored first", () => {
    const zeroTies = { ...settings, tiePoints: 0 };
    const teams: TeamWithProjection[] = [
      team({ id: "C", name: "Comets", w: 4, rank: 1, projectedRank: 1, goldStatus: "Clinched" }),
      team({ id: "B", name: "Bears", w: 3, l: 1, rank: 2, projectedRank: 2, goldStatus: "In" }),
      team({ id: "A", name: "Aces", w: 1, l: 1, rank: 3, projectedRank: 3 }),
      team({ id: "D", name: "Ducks", l: 2, rank: 4, projectedRank: 4, goldStatus: "Eliminated" }),
      team({ id: "E", name: "Eagles", l: 4, rank: 5, projectedRank: 5, goldStatus: "Eliminated" }),
    ];
    const remaining: Matchup[] = [
      { id: "g1", date: "5/20", away: "A", home: "B" },
      { id: "g2", date: "5/6", away: "A", home: "D" },
    ];
    const note = clinchingPathForTeam({
      team: teams[2]!,
      teams,
      remaining,
      cutoff: 2,
      settings: zeroTies,
      swings: [],
      daysFromToday: seasonDaysFromToday(["5/6", "5/20"], new Date(2026, 4, 1)),
    });
    expect(note.notes).toContain("Eliminated if Ducks beat them next.");
  });

  it("points to a rival's next game for help, not the one stored first", () => {
    const teams: TeamWithProjection[] = [
      team({ id: "A", name: "Aces", rank: 3, projectedRank: 3 }),
      team({ id: "B", name: "Bears", rank: 2, projectedRank: 2 }),
      team({ id: "C", name: "Comets", rank: 1, projectedRank: 1 }),
      team({ id: "D", name: "Ducks", rank: 4, projectedRank: 4 }),
      team({ id: "E", name: "Eagles", rank: 5, projectedRank: 5 }),
    ];
    // The Bears play the Ducks a week after the Eagles, though the Ducks game was stored first;
    // the Eagles game is the day's late one, behind a Comets game at noon.
    const remaining: Matchup[] = [
      { id: "g1", date: "5/13", away: "B", home: "D" },
      { id: "g2", date: "5/6", away: "B", home: "E", startTs: "2026-05-06T23:00:00.000Z" },
      { id: "g3", date: "5/6", away: "C", home: "B", startTs: "2026-05-06T17:00:00.000Z" },
    ];
    const note = clinchingPathForTeam({
      team: teams[0]!,
      teams,
      remaining,
      cutoff: 2,
      settings,
      swings: [],
      exactLimit: 0,
      daysFromToday: seasonDaysFromToday(["5/6", "5/13"], new Date(2026, 4, 1)),
    });
    expect(note.notes).toContain("Aces get help if Bears lose to Comets.");
  });

  it("suppresses projected swing possibilities once exact math eliminates a team", () => {
    const exactEliminated = team({
      id: "A",
      name: "Aces",
      rank: 3,
      projectedRank: 3,
      goldStatus: "Alive",
    });

    const note = clinchingPathForTeam({
      team: exactEliminated,
      teams: [
        exactEliminated,
        team({ id: "B", name: "Bears", w: 1, rank: 1, projectedRank: 1 }),
        team({ id: "C", name: "Comets", w: 1, rank: 2, projectedRank: 2 }),
      ],
      remaining: [],
      cutoff: 2,
      settings,
      swings: [swing({ winSeed: 2, lossSeed: 4 })],
      exactLimit: 0,
      daysFromToday: allToday,
    });

    expect(note.status).toBe("Eliminated");
    expect(note.notes).toEqual(["Eliminated from Gold Bracket contention; can only play spoiler."]);
    expect(note.notes.join(" ")).not.toContain("win projects");
  });
});

describe("clinchingPathsForTeams", () => {
  it("prioritizes teams near the Gold cut line", () => {
    const teams = [
      team({ id: "A", rank: 1, projectedRank: 1, goldPct: 99, goldStatus: "In" }),
      team({ id: "B", rank: 2, projectedRank: 3, goldPct: 52, goldStatus: "In" }),
      team({ id: "C", rank: 4, projectedRank: 4, goldPct: 2, goldStatus: "Alive" }),
    ];
    const paths = clinchingPathsForTeams(
      teams,
      [{ id: "g1", date: "5/1", away: "B", home: "C" }],
      2,
      settings,
      () => [],
      {
        limit: 1,
        exactLimit: 0,
        daysFromToday: allToday,
      }
    );
    expect(paths[0]?.teamId).toBe("B");
  });

  it("omits terminal teams from the active Gold paths list", () => {
    const teams = [
      team({ id: "A", rank: 1, projectedRank: 1, goldPct: 99, goldStatus: "In" }),
      team({ id: "B", rank: 2, projectedRank: 2, goldPct: 100, goldStatus: "Clinched" }),
      team({ id: "C", rank: 3, projectedRank: 3, goldPct: 0, goldStatus: "Eliminated" }),
    ];

    const paths = clinchingPathsForTeams(
      teams,
      [{ id: "g1", date: "5/1", away: "A", home: "B" }],
      2,
      settings,
      () => [swing({})],
      {
        limit: 8,
        exactLimit: 0,
        daysFromToday: allToday,
      }
    );

    expect(paths.map((path) => path.teamId)).toEqual(["A"]);
  });

  it("omits teams clinched by exact math from the active Gold paths list", () => {
    const exactClinched = team({
      id: "A",
      name: "Aces",
      w: 2,
      rank: 1,
      projectedRank: 1,
      goldStatus: "In",
    });
    const teams = [
      exactClinched,
      team({ id: "B", name: "Bears", w: 1, rank: 2, projectedRank: 2 }),
      team({ id: "C", name: "Comets", rank: 3, projectedRank: 3 }),
    ];

    const paths = clinchingPathsForTeams(teams, [], 2, settings, () => [swing({})], {
      limit: 8,
      exactLimit: 0,
      daysFromToday: allToday,
    });

    expect(paths.map((path) => path.teamId)).not.toContain("A");
  });
});

describe("goldCutLineSnapshot", () => {
  it("returns last in, first out, and points gap", () => {
    const snapshot = goldCutLineSnapshot(
      [
        team({ id: "A", name: "Aces", w: 2, rank: 1 }),
        team({ id: "B", name: "Bears", w: 1, rank: 2 }),
        team({ id: "C", name: "Comets", w: 0, rank: 3 }),
      ],
      2,
      settings
    );
    expect(snapshot.lastInName).toBe("Bears");
    expect(snapshot.firstOutName).toBe("Comets");
    expect(snapshot.pointsGap).toBe(1);
  });
});
