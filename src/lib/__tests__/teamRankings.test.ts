import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  advancedAgeGroup,
  AGE_LEVELS,
  ageGroupChain,
  ageGroupSeason,
  findAgeGroupForSeason,
  formatAgeGroupName,
  MAX_AGE_LEVEL,
  MIN_SEASON_YEAR,
  nextSeason,
  parseAgeGroupName,
  seasonAtAge,
  seasonYearOptions,
  buildScoutingReport,
  EMPTY_SCOUTING_REPORT,
  buildUpcomingSchedule,
  leagueScoutBridge,
  scoutLinkCandidates,
  NO_SCOUT_TEAM,
  buildTeamRankings,
  collapseSameGames,
  dedupeLeagueFixtures,
  deriveLeagueScoutGames,
  findDuplicateGame,
  isScoutGamePlayed,
  predictMatchup,
  previewMatchup,
  UNKNOWN_STATE,
  countsTowardRating,
  externalResultsForSeason,
  filterRankingsByState,
  normalizeState,
  statesInUse,
  findSimilarTeam,
  gamesForTeam,
  inSquadYear,
  isPlaceholderName,
  renameChoiceRows,
  renameChoices,
  renameScoutTeam,
  resolveOrCreateTeam,
  cleanTeamName,
  pulledGcTeamIds,
  squadYearWindow,
  teamNameKey,
  teamNameSuggestions,
  teamsInAgeGroup,
  ageGroupLevel,
  ageGroupYear,
  createScoutTeam,
  findGcLink,
  gameSideLevels,
  gcSeasonLabel,
  isRankedAgeLevel,
  matchExistingGame,
  mergeScoutTeams,
  MIN_RANKED_AGE_LEVEL,
  rankingPoolGroupIds,
  squadYearForGcSeason,
  teamHomeAgeLevel,
  countedInWindow,
  gcAgeLevels,
  teamRecordInPool,
  withoutReportedByB,
  teamsInRankingPool,
  unlinkGcTeam,
  type AgeGroup,
  type GcTeamLink,
  type LeagueSeasonSnapshot,
  type ScoutGame,
  type ScoutTeam,
  gcRowId,
  recordOf,
} from "../teamRankings";
import { CLOSED_START_RUNS } from "../scheduleCommunities";

const team = (id: string, name: string, isMine?: boolean): ScoutTeam => ({
  id,
  name,
  ...(isMine ? { isMine: true } : {}),
});

const game = (
  teamAId: string,
  teamBId: string,
  teamAScore: number | undefined,
  teamBScore: number | undefined,
  ageGroupId = "ag1"
): ScoutGame => ({
  id: `${teamAId}-${teamBId}-${Math.random()}`,
  teamAId,
  teamBId,
  ageGroupId,
  ...(teamAScore !== undefined ? { teamAScore } : {}),
  ...(teamBScore !== undefined ? { teamBScore } : {}),
});

/**
 * The clock this file reasons from.
 *
 * A game dated in a day that has not happened does not count towards a rating — you cannot score a
 * game early — so which fixtures count depends on what day it is, and a suite that read the wall
 * clock would start failing on its own as the year moved. Pinned to the end of squad year 2027,
 * which is the year every fixture here is written in, so all of their games are genuinely behind
 * us and the tests say what they mean.
 */
beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2027-07-31T12:00:00"));
});
afterAll(() => vi.useRealTimers());

describe("cleanTeamName", () => {
  it("drops an age label wherever it appears", () => {
    expect(cleanTeamName("South Lexington Red 9u")).toBe("South Lexington Red");
    expect(cleanTeamName("Velocirabbits 9U")).toBe("Velocirabbits");
    expect(cleanTeamName("NV Stars 9u Scout")).toBe("NV Stars Scout");
    expect(cleanTeamName("12U Thunder")).toBe("Thunder");
    expect(cleanTeamName("U10 Rockets")).toBe("Rockets");
    expect(cleanTeamName("Thunder - 9U")).toBe("Thunder");
  });

  it("drops the division letters that run on from the age", () => {
    expect(cleanTeamName("9UA Tortugas")).toBe("Tortugas");
    expect(cleanTeamName("Bandits 10UAA")).toBe("Bandits");
    expect(cleanTeamName("Rangers 9ud")).toBe("Rangers");
  });

  it("leaves names that only look like an age label alone", () => {
    expect(cleanTeamName("The 9ers")).toBe("The 9ers");
    // "12 U" here is the start of "United", not an age level.
    expect(cleanTeamName("Lexington 12 United")).toBe("Lexington 12 United");
    // A word running straight on from the age is a word, not division letters.
    expect(cleanTeamName("NV Stars 9u Scout")).toBe("NV Stars Scout");
    expect(cleanTeamName("9Ublah Raiders")).toBe("9Ublah Raiders");
  });

  it("keeps something when the name is nothing but an age label", () => {
    expect(cleanTeamName("9U")).toBe("9U");
  });

  it("drops an aside in brackets", () => {
    expect(cleanTeamName("Trash Pandas (Black)")).toBe("Trash Pandas");
    expect(cleanTeamName("Aces 11U (Fall 2026)")).toBe("Aces");
    expect(cleanTeamName("(Pool B) Rampage")).toBe("Rampage");
    // An aside inside an aside still comes apart.
    expect(cleanTeamName("Comets (12U (AA))")).toBe("Comets");
  });

  /**
   * A dash suffix is how a club tells its own squads apart, so it is the one thing standing
   * between two teams that would otherwise read alike. It stays.
   */
  it("keeps a dash suffix, which is what tells two squads of one club apart", () => {
    expect(cleanTeamName("9U North Oldham Knights - Navy")).toBe("North Oldham Knights - Navy");
    expect(cleanTeamName("Frisco Dodgers - Gomez 11UAA")).toBe("Frisco Dodgers - Gomez");
    expect(teamNameKey("Knights - Navy")).not.toBe(teamNameKey("Knights - Red"));
  });

  /**
   * A bracket is one label spanning two ages, and the level is read off the whole of it, so the
   * name has to lose the whole of it. Taken off as two labels it left the separator stranded:
   * "Premier Ohio Lopez 9U/10U" was stored as "Premier Ohio Lopez /".
   */
  it("drops a bracket as one thing, separator and all", () => {
    expect(cleanTeamName("Premier Ohio Lopez 9U/10U")).toBe("Premier Ohio Lopez");
    expect(cleanTeamName("Alvey 9U/10U | King Coconuts")).toBe("Alvey | King Coconuts");
    expect(cleanTeamName("OM 9/10U Fall 2026 White - Malone")).toBe("OM Fall 2026 White - Malone");
    expect(cleanTeamName("13u - 14u Bandits")).toBe("Bandits");
    expect(cleanTeamName("11UA/12UB Rebels")).toBe("Rebels");
    /*
     * Not a bracket, because 5 is no age the reader will take: this is a squad number beside a
     * level, so the number stays and only the level comes off. The cleaner never removes anything
     * the reader would not have read as a bracket.
     */
    expect(cleanTeamName("Team 5 - 12U")).toBe("Team 5");
    // And the debris a pool already holds: what the old cleaner stored, with no bracket left in
    // it to recognise, tidied on the next pass that reads the name.
    expect(cleanTeamName("Premier Ohio Lopez /")).toBe("Premier Ohio Lopez");
  });

  it("leaves the key a bracket name is matched by exactly where it was", () => {
    // The key already read the separator as spacing, so tidying the name moves no team: an entry
    // stored by the old cleaner heals into the tidier name instead of splitting off from it.
    expect(teamNameKey("Premier Ohio Lopez 9U/10U")).toBe("premier ohio lopez");
    expect(teamNameKey("Premier Ohio Lopez /")).toBe("premier ohio lopez");
    expect(teamNameKey("Premier Ohio Lopez")).toBe("premier ohio lopez");
  });

  it("keeps something when the name is nothing but an aside", () => {
    expect(cleanTeamName("(9U)")).toBe("(9U)");
  });
});

describe("pulledGcTeamIds", () => {
  const linked = (id: string, ...gcIds: string[]): ScoutTeam => ({
    id,
    name: id,
    gcTeams: gcIds.map((teamId) => ({
      teamId,
      name: id,
      ageGroupId: "ag1",
      importedAt: "2026-09-14T12:00:00.000Z",
    })),
  });

  it("collects every id a team was pulled as", () => {
    // A club pulled across two seasons carries two ids, and both have been fetched.
    const ids = pulledGcTeamIds([linked("S-ACES", "gcFall", "gcSpring"), linked("S-COMT", "gcC")]);
    expect([...ids].sort()).toEqual(["gcC", "gcFall", "gcSpring"]);
  });

  it("is empty for a pool of teams nobody pulled", () => {
    expect(pulledGcTeamIds([{ id: "S-ACES", name: "Aces" }]).size).toBe(0);
  });

  it("leaves a list of new teams alone and subtracts the rest", () => {
    const pulled = pulledGcTeamIds([linked("S-ACES", "gcA")]);
    const list = ["gcA", "gcB", "gcC"];
    expect(list.filter((id) => !pulled.has(id))).toEqual(["gcB", "gcC"]);
  });
});

describe("teamsInAgeGroup", () => {
  it("keeps a team out of an age group it has no games in", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 5, 2, "ag1"), game("C", "A", 3, 4, "ag2")];

    const inAg1 = teamsInAgeGroup("ag1", teams, games).map((t) => t.id);
    expect(inAg1.sort()).toEqual(["A", "B"]);
    // "Cubs" was only ever logged under ag2, so it does not appear in ag1's ranking.
    expect(inAg1).not.toContain("C");
  });

  it("does not rank a team on the strength of a game it has not played", () => {
    // A scheduled game puts an opponent in the log, not in the table. Ranking them on it would
    // show a 0-0 · +0.0 row that says nothing and pushes teams with real results down.
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const games = [game("A", "B", undefined, undefined, "ag1")];
    expect(teamsInAgeGroup("ag1", teams, games)).toEqual([]);
  });
});

const ageGroup = (id: string, continuesFromId?: string): AgeGroup => ({
  id,
  name: id.toUpperCase(),
  seasonIds: [],
  ...(continuesFromId ? { continuesFromId } : {}),
});

describe("ageGroupChain", () => {
  it("walks back through the groups an age group continues from, nearest first", () => {
    const groups = [ageGroup("u11", "u10"), ageGroup("u10", "u9"), ageGroup("u9")];
    expect(ageGroupChain("u11", groups)).toEqual(["u11", "u10", "u9"]);
  });

  it("is just the group itself when it continues from nothing", () => {
    expect(ageGroupChain("u9", [ageGroup("u9")])).toEqual(["u9"]);
  });

  it("does not loop forever when the chain points back at itself", () => {
    const groups = [ageGroup("a", "b"), ageGroup("b", "a")];
    expect(ageGroupChain("a", groups)).toEqual(["a", "b"]);
  });

  it("stops at a group that no longer exists", () => {
    expect(ageGroupChain("u10", [ageGroup("u10", "deleted")])).toEqual(["u10", "deleted"]);
  });
});

describe("teamNameSuggestions", () => {
  const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];

  it("does not suggest a team from a concurrent age group", () => {
    // The 9U and 11U squads run at the same time and share a roster store, but play nobody in
    // common — picking a 9U name while logging an 11U game is always a mistake.
    const games = [game("A", "B", 5, 2, "u9"), game("A", "C", 3, 4, "u11")];
    const groups = [ageGroup("u9"), ageGroup("u11")];

    const names = teamNameSuggestions("u11", groups, teams, games).map((t) => t.name);
    expect(names.sort()).toEqual(["Aces", "Cubs"]);
    expect(names).not.toContain("Bears");
  });

  it("carries a squad's opponents forward into the age group that continues from it", () => {
    const games = [game("A", "B", 5, 2, "u9")];
    const groups = [ageGroup("u9"), ageGroup("u10", "u9")];

    const names = teamNameSuggestions("u10", groups, teams, games).map((t) => t.name);
    expect(names.sort()).toEqual(["Aces", "Bears"]);
  });

  it("does not carry names backwards, from the newer group into the older one", () => {
    const games = [game("A", "C", 5, 2, "u10")];
    const groups = [ageGroup("u9"), ageGroup("u10", "u9")];
    expect(teamNameSuggestions("u9", groups, teams, games)).toEqual([]);
  });

  it("suggests a scheduled opponent, not just one already played", () => {
    const games = [game("A", "B", undefined, undefined, "u9")];
    expect(teamNameSuggestions("u9", [ageGroup("u9")], teams, games)).toHaveLength(2);
  });
});

describe("findDuplicateGame", () => {
  const existing: ScoutGame = {
    id: "g1",
    teamAId: "A",
    teamBId: "B",
    teamAScore: 7,
    teamBScore: 3,
    ageGroupId: "ag1",
    date: "2026-08-22",
  };

  it("matches the same game entered again, in either team order", () => {
    const sameOrder: ScoutGame = { ...existing, id: "g2" };
    expect(findDuplicateGame(sameOrder, [existing])).toBe(existing);

    const swapped: ScoutGame = {
      id: "g3",
      teamAId: "B",
      teamBId: "A",
      teamAScore: 3,
      teamBScore: 7,
      ageGroupId: "ag1",
      date: "2026-08-22",
    };
    expect(findDuplicateGame(swapped, [existing])).toBe(existing);
  });

  it("does not match a different date, score, or age group", () => {
    expect(findDuplicateGame({ ...existing, id: "g2", date: "2026-08-23" }, [existing])).toBeNull();
    expect(findDuplicateGame({ ...existing, id: "g2", teamAScore: 6 }, [existing])).toBeNull();
    expect(findDuplicateGame({ ...existing, id: "g2", ageGroupId: "ag2" }, [existing])).toBeNull();
  });

  it("matches two scoreless scheduled games on the same date", () => {
    const scheduled: ScoutGame = { id: "s1", teamAId: "A", teamBId: "B", ageGroupId: "ag1" };
    expect(findDuplicateGame({ ...scheduled, id: "s2" }, [scheduled])).toBe(scheduled);
  });

  it("never matches a game against itself", () => {
    expect(findDuplicateGame(existing, [existing])).toBeNull();
  });
});

describe("resolveOrCreateTeam", () => {
  it("matches an existing team case-insensitively and trims whitespace", () => {
    const teams = [team("S-ICEC", "Ice Cats")];
    const result = resolveOrCreateTeam("  ice cats  ", teams);
    expect(result.teamId).toBe("S-ICEC");
    expect(result.teams).toBe(teams);
  });

  it("creates a new team with a prefixed id that cannot collide with a league id", () => {
    const result = resolveOrCreateTeam("Thunder Hawks", []);
    expect(result.teamId.startsWith("S-")).toBe(true);
    expect(result.teams).toHaveLength(1);
    expect(result.teams[0]!.name).toBe("Thunder Hawks");
  });

  it("disambiguates two different names that would otherwise collide", () => {
    const first = resolveOrCreateTeam("Ice Cats", []);
    const second = resolveOrCreateTeam("Ice Castles", first.teams);
    expect(second.teamId).not.toBe(first.teamId);
    expect(second.teams).toHaveLength(2);
  });

  it("stores a new team without its age label", () => {
    const result = resolveOrCreateTeam("South Lexington Red 9u", []);
    expect(result.teams[0]!.name).toBe("South Lexington Red");
  });

  it("treats the same club at different age levels as one team", () => {
    const first = resolveOrCreateTeam("Velocirabbits 9U", []);
    const nextYear = resolveOrCreateTeam("Velocirabbits 10U", first.teams);
    expect(nextYear.teamId).toBe(first.teamId);
    expect(nextYear.teams).toHaveLength(1);
  });

  it("heals a name stored before age labels were stripped, keeping its capitalization", () => {
    const stored = [team("S-VELO", "VelociRabbits 9U")];
    const result = resolveOrCreateTeam("velocirabbits", stored);
    expect(result.teamId).toBe("S-VELO");
    expect(result.teams[0]!.name).toBe("VelociRabbits");
  });

  it("finds and makes the same teams whether or not the caller keeps the pool's ids", () => {
    // A pool with a name twice (the first is the one found), stand-ins, a name stored with its age
    // label, and names whose ids would collide; then names found, healed, and made, in turn.
    const pool: ScoutTeam[] = [
      team("S-ICEC", "Ice Cats"),
      team("S-ICEC2", "ice cats 9U"),
      { id: "S-TBD", name: "TBD", placeholder: true },
      team("S-VELO", "VelociRabbits 9U"),
      ...Array.from({ length: 200 }, (_, at) => team(`S-T${at}`, `Team ${at % 150} Blue`)),
    ];
    const names = [
      "ICE CATS",
      "Ice Castles",
      "Ice Castles 10u",
      "velocirabbits",
      "TBD",
      "TBD",
      "Team 7 Blue 11U",
      "Team 149 blue",
      "Thunder Hawks",
      "Thunder Hawks",
      "Thunder  Hawkes",
      "Team 150 Blue",
    ];
    const lookUp = (keepIds: boolean) => {
      let teams = pool;
      const ids = keepIds ? new Set(teams.map((entry) => entry.id)) : undefined;
      const found = names.map((name) => {
        const result = resolveOrCreateTeam(name, teams, ids);
        teams = result.teams;
        return result.teamId;
      });
      return { found, teams };
    };
    const without = lookUp(false);
    expect(lookUp(true)).toEqual(without);
    // What finding by name has always meant: the first club, stand-ins aside, of the name's key.
    expect(without.found.slice(0, 1)).toEqual(["S-ICEC"]);
    expect(without.found[3]).toBe("S-VELO");
    expect(without.found[6]).toBe("S-T7");
    expect(without.found[7]).toBe("S-T149");
    expect(without.found[4]).not.toBe(without.found[5]);
    expect(without.found[8]).toBe(without.found[9]);
    expect(new Set(without.teams.map((entry) => entry.id)).size).toBe(without.teams.length);
  });
});

describe("isScoutGamePlayed", () => {
  it("is true only when both scores are present", () => {
    expect(isScoutGamePlayed(game("A", "B", 5, 3))).toBe(true);
    expect(isScoutGamePlayed(game("A", "B", undefined, undefined))).toBe(false);
  });
});

describe("buildTeamRankings", () => {
  it("ranks a dominant team above a weak one and computes correct W-L-T", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 10, 2), game("A", "C", 8, 1), game("B", "C", 4, 4)];
    const rows = buildTeamRankings("ag1", teams, games);
    const byId = new Map(rows.map((row) => [row.teamId, row]));

    expect(byId.get("A")!.rank).toBe(1);
    expect(byId.get("A")!.record).toBe("2-0");
    expect(byId.get("B")!.record).toBe("0-1-1");
    expect(byId.get("A")!.rating).toBeGreaterThan(byId.get("C")!.rating);
  });

  /**
   * A club known only from somebody else's schedule has no id anybody pulled and a record made of
   * whichever fraction of its season faced a team that was. Ranking that against clubs whose whole
   * season is here is not a comparison, so it is left out of the table — while the game it played
   * still counts for the club that played it.
   */
  it("leaves a name-only club out of the table but keeps its game in the fit", () => {
    const teams = [
      team("A", "Aces"),
      team("B", "Bears"),
      { id: "N", name: "Nomads", nameOnly: true as const },
    ];
    const games = [game("A", "B", 6, 2), game("A", "N", 9, 1), game("B", "N", 3, 2)];
    const rows = buildTeamRankings("ag1", teams, games);

    expect(rows.map((row) => row.teamId).sort()).toEqual(["A", "B"]);
    // Beating the Nomads is still a win, and still counted.
    expect(rows.find((row) => row.teamId === "A")!.record).toBe("2-0");
    expect(rows.find((row) => row.teamId === "B")!.record).toBe("1-1");
  });

  it("ranks a club the moment somebody vouches for it", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("N", "Nomads")];
    const games = [game("A", "B", 6, 2), game("A", "N", 9, 1), game("B", "N", 3, 2)];
    // The same pool with the mark off — a club pulled by id, or one added by hand.
    expect(
      buildTeamRankings("ag1", teams, games)
        .map((row) => row.teamId)
        .sort()
    ).toEqual(["A", "B", "N"]);
  });

  /**
   * A game a club lists against its own name is a scrimmage of its own squad, or a namesake the
   * import could not tell from it. Either way it says nothing about the club against anyone else,
   * and read from both seats one 6-4 was two wins and two games.
   */
  it("counts no game a club lists against itself", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const games = [game("A", "B", 6, 2), game("A", "A", 6, 4)];
    const aces = buildTeamRankings("ag1", teams, games).find((row) => row.teamId === "A")!;
    expect(aces).toMatchObject({ record: "1-0", games: 1 });

    const onPage = games.map((row) => ({ ...row, ageGroupId: "u9" }));
    const pooled = buildTeamRankings("u9", teams, onPage, undefined, pool);
    expect(pooled.find((row) => row.teamId === "A")).toMatchObject({ record: "1-0", games: 1 });
    expect(teamRecordInPool("A", "u9", onPage, pool)).toMatchObject({ wins: 1, games: 1 });
  });

  it("ignores scheduled games with no score yet", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const games = [game("A", "B", undefined, undefined)];
    const rows = buildTeamRankings("ag1", teams, games);
    const byId = new Map(rows.map((row) => [row.teamId, row]));
    expect(byId.get("A")!.games).toBe(0);
    expect(byId.get("A")!.record).toBe("0-0");
  });

  it("only rates games tagged with the requested age group", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const games = [game("A", "B", 10, 0, "ag1"), game("A", "B", 0, 10, "ag2")];
    const rows = buildTeamRankings("ag1", teams, games);
    const a = rows.find((row) => row.teamId === "A")!;
    expect(a.record).toBe("1-0");
  });

  it("never lets isMine influence the rating: swapping it changes nothing but the flag", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 6, 2), game("B", "C", 5, 3), game("A", "C", 7, 1)];

    const withMine = buildTeamRankings(
      "ag1",
      teams.map((t) => (t.id === "B" ? { ...t, isMine: true } : t)),
      games
    );
    const withoutMine = buildTeamRankings("ag1", teams, games);

    withMine.forEach((row) => {
      const other = withoutMine.find((r) => r.teamId === row.teamId)!;
      expect(row.rating).toBeCloseTo(other.rating, 10);
      expect(row.rank).toBe(other.rank);
    });
  });

  it("flags the age group's own team, not the legacy global one", () => {
    const teams = [team("A", "Aces", true), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 6, 2), game("B", "C", 5, 3)];

    const rows = buildTeamRankings("ag1", teams, games, "B");
    expect(rows.filter((row) => row.isMine).map((row) => row.teamId)).toEqual(["B"]);
  });

  it("falls back to the legacy isMine flag when the age group has no team of its own", () => {
    const teams = [team("A", "Aces", true), team("B", "Bears")];
    const games = [game("A", "B", 6, 2)];

    const rows = buildTeamRankings("ag1", teams, games);
    expect(rows.find((row) => row.isMine)?.teamId).toBe("A");
  });

  it("does not let the age group's own team influence the rating either", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 6, 2), game("B", "C", 5, 3), game("A", "C", 7, 1)];

    const withMine = buildTeamRankings("ag1", teams, games, "B");
    const withoutMine = buildTeamRankings("ag1", teams, games);

    withMine.forEach((row) => {
      const other = withoutMine.find((r) => r.teamId === row.teamId)!;
      expect(row.rating).toBeCloseTo(other.rating, 10);
      expect(row.rank).toBe(other.rank);
    });
  });
});

describe("deriveLeagueScoutGames", () => {
  const fallSeason: LeagueSeasonSnapshot = {
    seasonId: "fall2026",
    teams: [
      { id: "L1", name: "Ice Cats" },
      { id: "L2", name: "Rockets" },
    ],
    matchups: [{ id: "g1", date: "10/1", away: "L1", home: "L2" }],
    logs: {
      g1: {
        awayRuns: "5",
        awayHits: "8",
        awayK: "4",
        homeRuns: "2",
        homeHits: "3",
        homeK: "6",
        innings: "6",
        isFinal: true,
      },
    },
  };
  const springSeason: LeagueSeasonSnapshot = {
    seasonId: "spring2027",
    // Same real-world teams, but a fresh per-season id namespace (as League Standings actually
    // generates them) — resolution must go by name, not by these ids.
    teams: [
      { id: "X1", name: "Ice Cats" },
      { id: "X2", name: "Comets" },
    ],
    matchups: [{ id: "g2", date: "4/1", away: "X1", home: "X2" }],
    logs: {
      g2: {
        awayRuns: "4",
        awayHits: "5",
        awayK: "3",
        homeRuns: "6",
        homeHits: "7",
        homeK: "2",
        innings: "6",
        isFinal: true,
      },
    },
  };

  it("carries over the whole schedule — a completed game gets its score, an unfinished one comes across as scheduled", () => {
    const unfinished: LeagueSeasonSnapshot = {
      seasonId: "fall2026",
      teams: fallSeason.teams,
      matchups: [{ id: "g3", date: "10/8", away: "L1", home: "L2" }],
      logs: {
        g3: {
          awayRuns: "",
          awayHits: "",
          awayK: "",
          homeRuns: "",
          homeHits: "",
          homeK: "",
          innings: "6",
          isFinal: false,
        },
      },
    };

    const result = deriveLeagueScoutGames("ag1", [fallSeason, unfinished], []);
    expect(result.games).toHaveLength(2);
    expect(result.teams.map((t) => t.name).sort()).toEqual(["Ice Cats", "Rockets"]);

    const finished = result.games.find((g) => g.id === "league_fall2026_g1")!;
    expect(finished.ageGroupId).toBe("ag1");
    expect(finished.teamAScore).toBe(5);
    expect(finished.teamBScore).toBe(2);
    expect(isScoutGamePlayed(finished)).toBe(true);

    const scheduled = result.games.find((g) => g.id === "league_fall2026_g3")!;
    expect(scheduled.ageGroupId).toBe("ag1");
    expect(scheduled.teamAScore).toBeUndefined();
    expect(scheduled.teamBScore).toBeUndefined();
    expect(isScoutGamePlayed(scheduled)).toBe(false);
  });

  it("merges multiple seasons in the same age group and resolves the same team name to one id across them", () => {
    const result = deriveLeagueScoutGames("ag1", [fallSeason, springSeason], []);
    expect(result.games).toHaveLength(2);
    // "Ice Cats" appears in both seasons under different League Standings ids — resolved once.
    const iceCats = result.teams.filter((t) => t.name === "Ice Cats");
    expect(iceCats).toHaveLength(1);
    const iceCatsGames = result.games.filter(
      (g) => g.teamAId === iceCats[0]!.id || g.teamBId === iceCats[0]!.id
    );
    expect(iceCatsGames).toHaveLength(2);
  });

  it("resolves a league team into an existing scout team with the same name instead of duplicating it", () => {
    const existing = [team("S-ICEC", "Ice Cats")];
    const result = deriveLeagueScoutGames("ag1", [fallSeason], existing);
    expect(result.teams.filter((t) => t.name === "Ice Cats")).toHaveLength(1);
    expect(result.games[0]!.teamAId).toBe("S-ICEC");
  });
});

describe("predictMatchup", () => {
  it("returns ~50% for equal ratings", () => {
    const { winProbA } = predictMatchup(2, 2);
    expect(winProbA).toBeCloseTo(0.5, 2);
  });

  it("favors the higher-rated team, clamped within [0.08, 0.92]", () => {
    const close = predictMatchup(3, 1);
    expect(close.winProbA).toBeGreaterThan(0.5);
    expect(close.winProbA).toBeLessThanOrEqual(0.92);

    const blowout = predictMatchup(50, -50);
    expect(blowout.winProbA).toBeLessThanOrEqual(0.92);
    expect(blowout.winProbB).toBeCloseTo(0.08, 6);
  });
});

describe("buildScoutingReport", () => {
  const inState = (id: string, name: string, state: string): ScoutTeam => ({
    ...team(id, name),
    state,
  });

  it("returns one tiered preview per other team, sorted by opponent rank", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 10, 1), game("A", "C", 9, 2), game("B", "C", 5, 4)];
    const rows = buildTeamRankings("ag1", teams, games);

    const report = buildScoutingReport("C", rows, teams);
    expect(report.national).toHaveLength(2);
    expect(report.national.map((r) => r.opponentId)).toEqual(["A", "B"]);
    expect(report.national.every((r) => ["Favored", "Toss-up", "Underdog"].includes(r.tier))).toBe(
      true
    );
    expect(report.opponentCount).toBe(2);
  });

  it("returns an empty report for an unknown team id", () => {
    expect(buildScoutingReport("nope", [])).toEqual(EMPTY_SCOUTING_REPORT);
  });

  it("shows the top of the table rather than all of it", () => {
    // A nationwide pool puts thousands of clubs on one page; a row each is a list nobody reads.
    const teams = Array.from({ length: 40 }, (_, i) => team(`T${i}`, `Team ${i}`));
    const games = teams
      .slice(1)
      .map((opponent, i) => game("T0", opponent.id, 10 - (i % 9), i % 9, "ag1"));
    const rows = buildTeamRankings("ag1", teams, games);

    const report = buildScoutingReport("T0", rows, teams, { nationalTop: 25 });
    expect(report.national).toHaveLength(25);
    expect(report.opponentCount).toBe(39);
    // In rank order, and never the team the report is about.
    expect(report.national.map((r) => r.opponentRank)).toEqual(
      [...report.national.map((r) => r.opponentRank)].sort((a, b) => a - b)
    );
    expect(report.national.some((r) => r.opponentId === "T0")).toBe(false);
  });

  it("adds the scouted team's own state, ranked within the state", () => {
    const teams = [
      inState("ME", "Mine", "TX"),
      inState("TX1", "Texans", "TX"),
      inState("TX2", "Longhorns", "TX"),
      inState("CA1", "Bears", "CA"),
    ];
    const games = [
      game("ME", "TX1", 3, 2),
      game("TX1", "TX2", 8, 1),
      game("CA1", "TX2", 9, 0),
      game("CA1", "ME", 7, 1),
    ];
    const rows = buildTeamRankings("ag1", teams, games);
    const report = buildScoutingReport("ME", rows, teams);

    expect(report.stateName).toBe("TX");
    expect(report.state.map((r) => r.opponentId).sort()).toEqual(["TX1", "TX2"]);
    // Their rank *within the state*, not their national one, and not renumbered to close the gap
    // where the scouted team itself sits: Mine is #2 in TX, so its opponents really are #1 and #3.
    expect(report.state.map((r) => r.opponentRank)).toEqual([1, 3]);
    // The California team is in the national list and not the state one.
    expect(report.national.some((r) => r.opponentId === "CA1")).toBe(true);
    expect(report.state.some((r) => r.opponentId === "CA1")).toBe(false);
  });

  it("leaves out the state list for a team with no state on it", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const rows = buildTeamRankings("ag1", teams, [game("A", "B", 4, 1)]);
    const report = buildScoutingReport("A", rows, teams);

    expect(report.stateName).toBeUndefined();
    expect(report.state).toEqual([]);
  });

  it("names anyone asked for, however far down they rank", () => {
    const teams = Array.from({ length: 40 }, (_, i) => team(`T${i}`, `Team ${i}`));
    const games = teams
      .slice(1)
      .map((opponent, i) => game("T0", opponent.id, 10 - (i % 9), i % 9, "ag1"));
    const rows = buildTeamRankings("ag1", teams, games);
    const bottom = rows[rows.length - 1]!.teamId;

    const report = buildScoutingReport("T0", rows, teams, {
      nationalTop: 5,
      pickedIds: [bottom],
    });
    expect(report.national).toHaveLength(5);
    expect(report.national.some((r) => r.opponentId === bottom)).toBe(false);
    expect(report.picked.map((r) => r.opponentId)).toEqual([bottom]);
  });

  it("will not let a team be its own opponent, however it is asked for", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const rows = buildTeamRankings("ag1", teams, [game("A", "B", 4, 1)]);
    const report = buildScoutingReport("A", rows, teams, { pickedIds: ["A", "B"] });

    expect(report.picked.map((r) => r.opponentId)).toEqual(["B"]);
  });

  it("pins every preview's numbers to the digit", () => {
    // Taken before the per-opponent preview moved out to `previewMatchup`, which the comparison's
    // forecast shares; the move must not change a digit. Each rating now starts at its league's
    // level (`scheduleCommunities.ts`), and this pool is too small for the resolution to split its
    // largest piece, so that piece is kept whole like the Elks and Foxes island: every club starts
    // 1.6 runs below average, which moves no margin between two of them, and these are the digits
    // from before the starting levels. While the largest piece was left a club apiece, each of its
    // four clubs started by its own game count, and every preview but Aces' moved. The odds curve a
    // tenth wider (27 October 2026) moved every chance toward even and no margin or tier.
    const teams = ["Aces", "Bears", "Cubs", "Dogs", "Elks", "Foxes"].map((name) =>
      team(name.charAt(0), name)
    );
    // Elks and Foxes are an island of their own, so one preview is of two clubs never compared.
    const games = [
      game("A", "B", 10, 1),
      game("A", "C", 9, 2),
      game("B", "C", 5, 4),
      game("C", "D", 7, 7),
      game("E", "F", 6, 2),
    ];
    const rows = buildTeamRankings("ag1", teams, games);
    const previewsOf = (from: typeof rows) => {
      const report = buildScoutingReport("B", from, teams, { pickedIds: ["D", "E"] });
      return [...report.national, ...report.picked].map((preview) => [
        preview.opponentId,
        preview.projectedMargin.toFixed(12),
        preview.winProb.toFixed(12),
        preview.tier,
        preview.unconnected,
      ]);
    };
    // The rows with their errors taken off read the single curve of the age, as a board built
    // before rows carried them is read. On 18 November 2026 the ridge fell to half a game and the
    // discount rose to 1.5 errors (board rules 12, `SCOUT_SHRINKAGE`, `EVIDENCE_STANDARD_ERRORS`),
    // so every margin and chance here moved; these are its digits.
    expect(previewsOf(rows.map(({ ratingError: _error, ...row }) => row))).toEqual([
      ["A", "-6.857142857143", "0.182110686290", "Underdog", false],
      ["E", "-2.918391822992", "0.345405420368", "Underdog", true],
      ["D", "-0.467938078660", "0.474396014546", "Toss-up", false],
      ["C", "-0.242557144437", "0.486719600532", "Toss-up", false],
      ["F", "0.281608177008", "0.515417245704", "Toss-up", true],
      ["E", "-2.918391822992", "0.345405420368", "Underdog", true],
      ["D", "-0.467938078660", "0.474396014546", "Toss-up", false],
    ]);
    // On a curve as wide as the two clubs' evidence (`matchupOddsWidth`, 6 November 2026), every
    // chance moves and no margin or tier: this pool of five games reads its noise small, so its
    // errors are read on the floor's scale (`RATING_ERROR_SCALE_FLOOR`), about as sure as before.
    // On a weight of 2.4 (18 November 2026) the Elks, a pair never compared, read as a toss-up.
    // Read without the year's variance, as a row of a board built under rules 12 is, each margin is
    // the whole gap, as it was then.
    expect(previewsOf(rows.map(({ ratingVariance: _variance, ...row }) => row))).toEqual([
      ["A", "-6.857142857143", "0.252483602627", "Underdog", false],
      ["E", "-2.918391822992", "0.406130607472", "Toss-up", true],
      ["D", "-0.467938078660", "0.483106837617", "Toss-up", false],
      ["C", "-0.242557144437", "0.490185667708", "Toss-up", false],
      ["F", "0.281608177008", "0.509165560575", "Toss-up", true],
      ["E", "-2.918391822992", "0.406130607472", "Toss-up", true],
      ["D", "-0.467938078660", "0.483106837617", "Toss-up", false],
    ]);
    // With it (21 November 2026, `MATCHUP_MARGIN_SHRINK`), every margin is pulled toward even by
    // the two clubs' errors and no chance or tier moves. This pool of five games is read on the
    // errors' floor (`RATING_ERROR_SCALE_FLOOR`), so its pull is hard: a quarter to a third is left.
    expect(previewsOf(rows)).toEqual([
      ["A", "-2.172906259417", "0.252483602627", "Underdog", false],
      ["E", "-0.659589397810", "0.406130607472", "Toss-up", true],
      ["D", "-0.126869438597", "0.483106837617", "Toss-up", false],
      ["C", "-0.079798255172", "0.490185667708", "Toss-up", false],
      ["F", "0.063646617438", "0.509165560575", "Toss-up", true],
      ["E", "-0.659589397810", "0.406130607472", "Toss-up", true],
      ["D", "-0.126869438597", "0.483106837617", "Toss-up", false],
    ]);
  });

  it("states one club against another as its own lists would, from either side", () => {
    // Compare with's forecast reads `previewMatchup`: a club set beside the report must read the
    // numbers it would added by name, and the same game seen from the other bench is its mirror.
    const names = ["Aces", "Bears", "Cubs", "Elks", "Zebras"];
    const teams = names.map((name) => team(name.charAt(0), name));
    const games = [game("A", "B", 10, 1), game("B", "C", 5, 4), game("E", "Z", 3, 1)];
    const rows = buildTeamRankings("ag1", teams, games);
    const row = (id: string) => rows.find((entry) => entry.teamId === id)!;
    const report = buildScoutingReport("B", rows, teams, { pickedIds: ["A", "E"] });
    const listed = (id: string) => report.picked.find((preview) => preview.opponentId === id)!;

    expect(previewMatchup(row("B"), row("A"))).toEqual(listed("A"));
    expect(previewMatchup(row("B"), row("E"))).toEqual(listed("E"));
    const back = previewMatchup(row("A"), row("B"));
    expect(back.opponentId).toBe("B");
    expect(back.projectedMargin).toBeCloseTo(-listed("A").projectedMargin, 12);
    expect(back.winProb).toBeCloseTo(1 - listed("A").winProb, 12);
    expect(back.tier).toBe("Favored");
    expect(previewMatchup(row("E"), row("B")).unconnected).toBe(true);
  });
});

describe("buildUpcomingSchedule", () => {
  const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
  const played = [game("A", "B", 10, 1), game("A", "C", 9, 2), game("B", "C", 5, 4)];
  const rows = () => buildTeamRankings("ag1", teams, played);

  const scheduled = (id: string, teamAId: string, teamBId: string, date: string): ScoutGame => ({
    id,
    teamAId,
    teamBId,
    ageGroupId: "ag1",
    date,
  });

  it("lists only games with no score, dated today or later, soonest first", () => {
    const games = [
      ...played,
      scheduled("g-late", "C", "A", "2026-09-27"),
      scheduled("g-soon", "C", "B", "2026-09-20"),
      scheduled("g-past", "C", "A", "2026-09-01"),
    ];
    const upcoming = buildUpcomingSchedule("C", rows(), games, teams, "2026-09-16");
    expect(upcoming.map((row) => row.gameId)).toEqual(["g-soon", "g-late"]);
    expect(upcoming[0]!.opponentName).toBe("Bears");
  });

  it("projects each game from the two ratings, as the all-comers report does", () => {
    const games = [...played, scheduled("g1", "C", "A", "2026-09-20")];
    const ranked = rows();
    const upcoming = buildUpcomingSchedule("C", ranked, games, teams, "2026-09-16");
    const everyone = buildScoutingReport("C", ranked, teams);
    const vsA = everyone.national.find((preview) => preview.opponentId === "A")!;
    expect(upcoming[0]!.projectedMargin).toBeCloseTo(vsA.projectedMargin, 10);
    expect(upcoming[0]!.winProb).toBeCloseTo(vsA.winProb, 10);
    expect(upcoming[0]!.tier).toBe(vsA.tier);
    expect(upcoming[0]!.opponentRank).toBe(vsA.opponentRank);
  });

  it("still lists a game against a team with no rating, and projects nothing", () => {
    // Nine opponents in ten arrive as a name somebody wrote down. A made-up number for them
    // would be worse than none.
    const standIn: ScoutTeam = { id: "S-STUB", name: "Somebody", nameOnly: true };
    const games = [...played, scheduled("g1", "C", "S-STUB", "2026-09-20")];
    const upcoming = buildUpcomingSchedule("C", rows(), games, [...teams, standIn], "2026-09-16");
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0]!.opponentName).toBe("Somebody");
    expect(upcoming[0]!.projectedMargin).toBeUndefined();
    expect(upcoming[0]!.tier).toBeUndefined();
  });

  it("keeps a dateless fixture, and puts it after the dated ones", () => {
    const games = [
      ...played,
      { ...scheduled("g-nodate", "C", "A", ""), date: undefined },
      scheduled("g-dated", "C", "B", "2026-09-20"),
    ];
    const upcoming = buildUpcomingSchedule("C", rows(), games, teams, "2026-09-16");
    expect(upcoming.map((row) => row.gameId)).toEqual(["g-dated", "g-nodate"]);
  });

  it("returns an empty list for a team with no rating row", () => {
    expect(buildUpcomingSchedule("nope", rows(), played, teams, "2026-09-16")).toEqual([]);
  });
});

describe("leagueScoutBridge", () => {
  const groups: AgeGroup[] = [{ id: "ag1", name: "2027", seasonIds: ["spring2027"] }];
  // The case this exists for: the league roster is short, GameChanger's listing is long.
  const pool = [
    team("S-TRAS", "Trash Pandas Baseball Club"),
    team("S-BEAR", "Bears"),
    team("S-OTHR", "Prosper Cougars"),
  ];
  const games = [game("S-TRAS", "S-OTHR", 7, 3, "ag1"), game("S-BEAR", "S-OTHR", 2, 5, "ag1")];
  const league = (over: Partial<{ id: string; name: string; scoutTeamId: string }>[] = []) =>
    [
      { id: "L-TRA", name: "Trash Pandas" },
      { id: "L-BEA", name: "Bears" },
    ].map((base, index) => ({ ...base, ...(over[index] ?? {}) }));

  it("gives a club's results to the league team that picked it, whatever either calls it", () => {
    const bridge = leagueScoutBridge(
      "spring2027",
      groups,
      pool,
      games,
      league([{ scoutTeamId: "S-TRAS" }]),
      []
    );
    expect(bridge.results).toContainEqual({
      home: "L-TRA",
      away: "S-S-OTHR",
      homeMargin: 4,
      neutral: true,
    });
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-TRA")!;
    expect(row.how).toBe("picked");
    expect(row.suggestedName).toBe("Trash Pandas Baseball Club");
    expect(bridge.linkedCount).toBe(2);
  });

  it("without a pick, that same club's results reach nobody", () => {
    // The bug, pinned: the names do not key equal, so the result lands on an id of its own.
    const bridge = leagueScoutBridge("spring2027", groups, pool, games, league(), []);
    expect(bridge.results).toContainEqual({
      home: "S-S-TRAS",
      away: "S-S-OTHR",
      homeMargin: 4,
      neutral: true,
    });
    expect(bridge.rows.find((row) => row.leagueTeamId === "L-TRA")!.how).toBe("none");
    expect(bridge.linkedCount).toBe(1);
  });

  it("still guesses by the name where nobody has answered", () => {
    const bridge = leagueScoutBridge("spring2027", groups, pool, games, league(), []);
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-BEA")!;
    expect(row.how).toBe("guessed");
    expect(row.scoutTeamId).toBe("S-BEAR");
  });

  it("never matches by name a team said not to be in Team Rankings", () => {
    const bridge = leagueScoutBridge(
      "spring2027",
      groups,
      pool,
      games,
      league([{}, { scoutTeamId: NO_SCOUT_TEAM }]),
      []
    );
    expect(bridge.rows.find((row) => row.leagueTeamId === "L-BEA")!.how).toBe("off");
    /*
     * And nothing is carried: with no league team behind any pool club, every result on the page
     * is between two clubs the forecast has never heard of. They share no opponent with the league
     * and so cannot move a single league rating — they only enlarge the fit and pull each league
     * team toward the mean of a pool it has no connection to.
     */
    expect(bridge.results).toEqual([]);
    // Neither row is linked: this one is answered, and "Trash Pandas" is the very name that does
    // not key equal to "Trash Pandas Baseball Club". An answered row must not flatter the count.
    expect(bridge.linkedCount).toBe(0);
  });

  it("does not let a namesake stand in for a club already spoken for", () => {
    // "Bears" is picked by the Trash Pandas row; the Bears row must not then claim it by name.
    const bridge = leagueScoutBridge(
      "spring2027",
      groups,
      pool,
      games,
      league([{ scoutTeamId: "S-BEAR" }]),
      []
    );
    expect(bridge.rows.find((row) => row.leagueTeamId === "L-TRA")!.how).toBe("picked");
    expect(bridge.rows.find((row) => row.leagueTeamId === "L-BEA")!.how).toBe("none");
  });

  it("honours neither pick when two league teams claim one club", () => {
    const bridge = leagueScoutBridge(
      "spring2027",
      groups,
      pool,
      games,
      league([{ scoutTeamId: "S-TRAS" }, { scoutTeamId: "S-TRAS" }]),
      []
    );
    bridge.rows.forEach((row) => {
      expect(row.how).toBe("none");
      expect(row.conflictWith).toHaveLength(1);
    });
    // Neither pick honoured means no league team is behind any club, so there is nothing on the
    // page the forecast can reach — see the answered-row case above.
    expect(bridge.results).toEqual([]);
  });

  it("falls back to the name and says so when a picked club has gone from the pool", () => {
    const bridge = leagueScoutBridge(
      "spring2027",
      groups,
      pool,
      games,
      league([{}, { scoutTeamId: "S-GONE" }]),
      []
    );
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-BEA")!;
    expect(row.staleScoutTeamId).toBe("S-GONE");
    expect(row.how).toBe("guessed");
    expect(row.scoutTeamId).toBe("S-BEAR");
  });

  it("declines a name two clubs on this season's pages share, and counts them", () => {
    const twoBears = [...pool, team("S-BEA2", "Bears")];
    const bridge = leagueScoutBridge(
      "spring2027",
      groups,
      twoBears,
      [...games, game("S-BEA2", "S-OTHR", 1, 1, "ag1")],
      league(),
      []
    );
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-BEA")!;
    expect(row.how).toBe("none");
    expect(row.ambiguousCount).toBe(2);
  });

  it("says when no age group claims the season, and brings nothing across", () => {
    const bridge = leagueScoutBridge("nobody2027", groups, pool, games, league(), []);
    expect(bridge.seasonLinked).toBe(false);
    expect(bridge.results).toEqual([]);
    expect(bridge.countedResults).toBe(0);
  });
});

describe("telling two clubs of one name apart by who they played", () => {
  const groups: AgeGroup[] = [{ id: "ag1", name: "2027", seasonIds: ["spring2027"] }];
  // Two Trash Pandas on this season's pages. Only one has played the clubs our league plays.
  // Both were pulled from GameChanger, which is what makes them worth offering at all; the
  // opponents are deliberately left unlinked, because an opponent only has to have been played.
  const linked = (id: string, name: string): ScoutTeam => ({
    ...team(id, name),
    gcTeams: [{ teamId: `gc-${id}`, name, ageGroupId: "ag1" }],
  });
  const pool = [
    linked("S-OURS", "Trash Pandas"),
    linked("S-THEIRS", "Trash Pandas"),
    team("S-BEAR", "Bears"),
    team("S-COUG", "Cougars"),
    team("S-FARAWAY", "Rivercats"),
  ];
  const games = [
    game("S-OURS", "S-BEAR", 5, 2, "ag1"),
    game("S-OURS", "S-COUG", 3, 1, "ag1"),
    game("S-THEIRS", "S-FARAWAY", 4, 4, "ag1"),
  ];
  const fixtures = [
    { away: "Trash Pandas", home: "Bears", date: "5/1" },
    { away: "Cougars", home: "Trash Pandas", date: "5/8" },
  ];
  const league = [
    { id: "L-TRA", name: "Trash Pandas" },
    { id: "L-BEA", name: "Bears" },
    { id: "L-COU", name: "Cougars" },
  ];

  it("ranks the candidates by opponents in common, most first", () => {
    const found = scoutLinkCandidates("Trash Pandas", "spring2027", groups, pool, games, fixtures);
    expect(found[0]!.scoutTeamId).toBe("S-OURS");
    expect(found[0]!.sharedOpponents).toEqual(["Bears", "Cougars"]);
    const other = found.find((candidate) => candidate.scoutTeamId === "S-THEIRS")!;
    expect(other.sharedOpponents).toEqual([]);
  });

  it("says who coaches each candidate, off its GameChanger teams", () => {
    // Invented names, spelt two ways on two links: one coach, listed once.
    const coached = pool.map((club) =>
      club.id === "S-OURS"
        ? {
            ...club,
            gcTeams: [
              { teamId: "gc-a", name: club.name, ageGroupId: "ag1", staff: ["Pat Placeholder"] },
              {
                teamId: "gc-b",
                name: club.name,
                ageGroupId: "ag1",
                staff: ["pat placeholder", "Sam Sample"],
              },
            ],
          }
        : club
    );
    const found = scoutLinkCandidates(
      "Trash Pandas",
      "spring2027",
      groups,
      coached,
      games,
      fixtures
    );
    expect(found.find((c) => c.scoutTeamId === "S-OURS")!.coaches).toEqual([
      "Pat Placeholder",
      "Sam Sample",
    ]);
    expect(found.find((c) => c.scoutTeamId === "S-THEIRS")!.coaches).toBeUndefined();
  });

  it("does not offer a club with no GameChanger team behind it, however well it matches", () => {
    // A name-only stand-in: known because somebody's schedule named it, pulled by nobody. It has
    // exactly the opponents the league plays, and it is still not a link worth making - there is
    // no schedule of its own to bridge, so searching past it is time wasted.
    const standIn = { ...team("S-GHOST", "Trash Pandas"), nameOnly: true as const };
    const withGhost = [...pool, standIn];
    const ghostGames = [
      ...games,
      game("S-GHOST", "S-BEAR", 6, 1, "ag1"),
      game("S-GHOST", "S-COUG", 2, 0, "ag1"),
    ];
    const found = scoutLinkCandidates(
      "Trash Pandas",
      "spring2027",
      groups,
      withGhost,
      ghostGames,
      fixtures
    );
    expect(found.map((candidate) => candidate.scoutTeamId)).not.toContain("S-GHOST");
    // And the linked club it was competing with is still there, still first.
    expect(found[0]!.scoutTeamId).toBe("S-OURS");
  });

  it("guesses the club whose schedule matches, where the name alone could not", () => {
    const bridge = leagueScoutBridge("spring2027", groups, pool, games, league, fixtures);
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-TRA")!;
    expect(row.how).toBe("guessed");
    expect(row.scoutTeamId).toBe("S-OURS");
    expect(row.sharedOpponents).toBe(2);
  });

  it("still declines when neither of the two has played anyone we play", () => {
    const strangers = [
      game("S-OURS", "S-FARAWAY", 5, 2, "ag1"),
      game("S-THEIRS", "S-FARAWAY", 4, 4, "ag1"),
    ];
    const bridge = leagueScoutBridge("spring2027", groups, pool, strangers, league, fixtures);
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-TRA")!;
    expect(row.how).toBe("none");
    expect(row.ambiguousCount).toBe(2);
  });

  it("declines when both have played the same number of our opponents", () => {
    const tied = [game("S-OURS", "S-BEAR", 5, 2, "ag1"), game("S-THEIRS", "S-COUG", 4, 4, "ag1")];
    const bridge = leagueScoutBridge("spring2027", groups, pool, tied, league, fixtures);
    const row = bridge.rows.find((candidate) => candidate.leagueTeamId === "L-TRA")!;
    expect(row.how).toBe("none");
    expect(row.ambiguousCount).toBe(2);
  });

  it("offers nothing when no age group claims the season", () => {
    expect(scoutLinkCandidates("Trash Pandas", "nobody", groups, pool, games, fixtures)).toEqual(
      []
    );
  });
});

/**
 * Naming which club a league team is, from a list of thousands. Two rules decide what is even
 * worth offering, and they are the two a person applies by hand: GameChanger has to know the club,
 * and it has to be at this season's age or the one below it — a 10U season is played by 10U clubs
 * and the 9U clubs that play up into it, and nothing else.
 *
 * What it looked like without the second: typing a name returned every club in the country called
 * that, at every age from 8U to 18U, and three of them read "Cincy Stix Navy · Harrison, OH" with
 * nothing on the row to choose between them.
 */
describe("which clubs are worth offering for a league team", () => {
  const groups: AgeGroup[] = [
    { id: "ag_10u_2027", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: ["spring2027"] },
  ];
  /** A club GameChanger knows, at a stated age. */
  const at = (id: string, name: string, ageLevel: number): ScoutTeam => ({
    ...team(id, name),
    city: "Harrison",
    state: "OH",
    // Filed under its own level's page rather than this one's, as a pull leaves it, so the year
    // comes from the GameChanger season the way it does on the real pool.
    gcTeams: [
      {
        teamId: `gc-${id}`,
        name: `${name} ${ageLevel}u`,
        ageGroupId: `ag_${ageLevel}u_2027`,
        ageLevel,
        seasonYear: 2027,
        season: "spring",
      },
    ],
  });
  const pool = [
    at("S-9", "Stix Navy", 9),
    at("S-10", "Stix Navy", 10),
    at("S-11", "Stix Navy", 11),
    at("S-18", "Stix Navy", 18),
    team("S-OPP", "Reds"),
  ];
  const games = pool
    .filter((club) => club.id !== "S-OPP")
    .map((club, index) => game(club.id, "S-OPP", 5, index, "ag_10u_2027"));
  const fixtures = [{ away: "Stix Navy", home: "Reds", date: "5/1" }];

  const offered = (clubs: ScoutTeam[] = pool, rows = games) =>
    scoutLinkCandidates("Stix Navy", "spring2027", groups, clubs, rows, fixtures)
      .map((candidate) => candidate.scoutTeamId)
      .sort();

  it("offers this age and the one below it, and no other", () => {
    // Every one of the four is on this page, because a page holds cross-age games. Being on it is
    // not evidence of being the right age: the 11U played down here and the 18U is not this team.
    expect(offered()).toEqual(["S-10", "S-9"]);
  });

  it("says the age on the row, so two clubs of one name in one town can be told apart", () => {
    const found = scoutLinkCandidates("Stix Navy", "spring2027", groups, pool, games, fixtures);
    expect(found.map((candidate) => candidate.ageLevel).sort((a, b) => a! - b!)).toEqual([9, 10]);
  });

  it("still offers a club whose age nobody has stated", () => {
    // A fresh pull whose link carries no age and whose name does not spell one out. Dropping it
    // would hide the very entry somebody opened the picker to choose.
    const unknown: ScoutTeam = {
      ...team("S-QUIET", "Stix Navy"),
      gcTeams: [{ teamId: "gc-quiet", name: "Stix Navy", ageGroupId: "ag_unknown" }],
    };
    expect(
      offered([...pool, unknown], [...games, game("S-QUIET", "S-OPP", 3, 2, "ag_10u_2027")])
    ).toContain("S-QUIET");
  });

  it("never offers a club GameChanger does not know, whatever its age", () => {
    const standIn: ScoutTeam = { ...team("S-GHOST", "Stix Navy"), nameOnly: true as const };
    const slot: ScoutTeam = { ...team("S-TBD", "Stix Navy"), placeholder: true as const };
    const wider = [...pool, standIn, slot];
    const rows = [
      ...games,
      game("S-GHOST", "S-OPP", 4, 1, "ag_10u_2027"),
      game("S-TBD", "S-OPP", 2, 1, "ag_10u_2027"),
    ];
    expect(offered(wider, rows)).toEqual(["S-10", "S-9"]);
  });

  it("reads a club's age in the year being asked about, not in every year it has played", () => {
    // Three seasons of the same 9U squad growing up. On the 10U 2027 board it is a 10U club.
    const grew: ScoutTeam = {
      ...team("S-GREW", "Raptors"),
      gcTeams: [
        {
          teamId: "gc-a",
          name: "Raptors 9u",
          ageGroupId: "ag_9u_2026",
          ageLevel: 9,
          seasonYear: 2026,
          season: "spring",
        },
        {
          teamId: "gc-b",
          name: "Raptors 10u",
          ageGroupId: "ag_10u_2027",
          ageLevel: 10,
          seasonYear: 2026,
          season: "fall",
        },
        {
          teamId: "gc-c",
          name: "Raptors 11u",
          ageGroupId: "ag_11u_2028",
          ageLevel: 11,
          seasonYear: 2027,
          season: "fall",
        },
      ],
    };
    expect(gcAgeLevels(grew, 2027, groups)).toEqual([10]);
    expect(gcAgeLevels(grew, 2026, groups)).toEqual([9]);
    // Every year at once only when nothing says which year to read.
    expect(gcAgeLevels(grew, undefined, groups)).toEqual([9, 10, 11]);
  });

  it("offers everyone when the season sits on a page with no age at all", () => {
    // A legacy group: there is no level to be at or below, so narrowing by one would offer nothing.
    const legacy: AgeGroup[] = [{ id: "ag_10u_2027", name: "2027", seasonIds: ["spring2027"] }];
    const found = scoutLinkCandidates("Stix Navy", "spring2027", legacy, pool, games, fixtures);
    expect(found.map((candidate) => candidate.scoutTeamId).sort()).toEqual([
      "S-10",
      "S-11",
      "S-18",
      "S-9",
    ]);
  });
});

describe("dedupeLeagueFixtures", () => {
  const leagueRow = (
    id: string,
    teamAId: string,
    teamBId: string,
    date: string,
    teamAScore?: number,
    teamBScore?: number
  ): ScoutGame => ({
    ...game(teamAId, teamBId, teamAScore, teamBScore),
    id: `league_spring2027_${id}`,
    date,
  });

  const storedRow = (
    id: string,
    teamAId: string,
    teamBId: string,
    date: string,
    teamAScore?: number,
    teamBScore?: number
  ): ScoutGame => ({
    ...game(teamAId, teamBId, teamAScore, teamBScore),
    id: `gc_t1_${id}`,
    date,
  });

  it("drops the pulled copy of a league game the league has already scored", () => {
    // The league's own book is authoritative for its own games, and the pull is a second copy of
    // the same fixture rather than a second game.
    const league = leagueRow("m1", "A", "B", "4/12", 7, 3);
    const pulled = storedRow("g1", "A", "B", "2027-04-12", 7, 3);

    const out = dedupeLeagueFixtures([league, pulled]);
    expect(out).toEqual([league]);
  });

  it("counts a fixture once in the ratings after the duplicate is dropped", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const pool = dedupeLeagueFixtures([
      leagueRow("m1", "A", "B", "4/12", 7, 3),
      storedRow("g1", "A", "B", "2027-04-12", 7, 3),
    ]);
    const rows = buildTeamRankings("ag1", teams, pool);
    expect(rows.map((row) => row.games)).toEqual([1, 1]);
    expect(rows.find((row) => row.teamId === "A")?.record).toBe("1-0");
  });

  it("keeps both when the same pair met on another day", () => {
    // Two league opponents can meet at a tournament outside league play. That is a real second
    // game and must not be folded into the league fixture.
    const league = leagueRow("m1", "A", "B", "4/12", 7, 3);
    const tournament = storedRow("g1", "A", "B", "2027-06-01", 2, 5);

    expect(dedupeLeagueFixtures([league, tournament])).toEqual([league, tournament]);
  });

  it("keeps the pulled result when the league row has no score yet", () => {
    // The pull is the only evidence the game was played, so it stands in for the empty league row.
    const league = leagueRow("m1", "A", "B", "4/12");
    const pulled = storedRow("g1", "B", "A", "2027-04-12", 3, 7);

    expect(dedupeLeagueFixtures([league, pulled])).toEqual([pulled]);
  });

  it("resolves a doubleheader by count rather than by pairing rows off", () => {
    const leagueOne = leagueRow("m1", "A", "B", "4/12", 7, 3);
    const leagueTwo = leagueRow("m2", "A", "B", "4/12", 1, 2);
    const pulledOne = storedRow("g1", "A", "B", "2027-04-12", 7, 3);
    const pulledTwo = storedRow("g2", "A", "B", "2027-04-12", 1, 2);

    const bothScored = dedupeLeagueFixtures([leagueOne, leagueTwo, pulledOne, pulledTwo]);
    expect(bothScored).toEqual([leagueOne, leagueTwo]);

    // With the league rows still empty the two pulled rows are the only results there are.
    const empty = [leagueRow("m1", "A", "B", "4/12"), leagueRow("m2", "A", "B", "4/12")];
    expect(dedupeLeagueFixtures([...empty, pulledOne, pulledTwo])).toEqual([pulledOne, pulledTwo]);
  });

  it("leaves a league row over for a fixture no stored row stands in for", () => {
    // Two league games that day, one pulled result. The pulled row stands in for one of them; the
    // other is left alone so the fixture nobody has a result for still shows as scheduled.
    const first = leagueRow("m1", "A", "B", "4/12");
    const second = leagueRow("m2", "A", "B", "4/12");
    const pulled = storedRow("g1", "A", "B", "2027-04-12", 7, 3);

    const out = dedupeLeagueFixtures([first, second, pulled]);
    expect(out).toHaveLength(2);
    expect(out.filter((row) => row.id.startsWith("league_"))).toHaveLength(1);
    expect(out).toContain(pulled);
  });

  it("leaves two hand-logged games on one day alone when no league row claims them", () => {
    // A doubleheader somebody logged twice on purpose. Only a league row triggers a collapse.
    const first = storedRow("g1", "A", "B", "2027-04-12", 7, 3);
    const second = storedRow("g2", "A", "B", "2027-04-12", 1, 2);

    expect(dedupeLeagueFixtures([first, second])).toEqual([first, second]);
  });

  it("hands back the same array when there is nothing to collapse", () => {
    const games = [
      storedRow("g1", "A", "B", "2027-04-12", 7, 3),
      storedRow("g2", "A", "C", "2027-04-19", 5, 4),
    ];
    expect(dedupeLeagueFixtures(games)).toBe(games);
  });

  it("does not fold together games filed under different age groups", () => {
    const league = { ...leagueRow("m1", "A", "B", "4/12", 7, 3), ageGroupId: "ag1" };
    const pulled = { ...storedRow("g1", "A", "B", "2027-04-12", 7, 3), ageGroupId: "ag2" };

    expect(dedupeLeagueFixtures([league, pulled])).toEqual([league, pulled]);
  });

  it("leaves a dateless game alone, since nothing says which fixture it is", () => {
    const league = leagueRow("m1", "A", "B", "", 7, 3);
    const pulled = storedRow("g1", "A", "B", "", 7, 3);

    expect(dedupeLeagueFixtures([league, pulled])).toEqual([league, pulled]);
  });
});

describe("externalResultsForSeason", () => {
  const leagueTeams = [
    { id: "L-ACE", name: "Aces" },
    { id: "L-BEA", name: "Bears" },
  ];
  const groups: AgeGroup[] = [
    { id: "ag1", name: "2027", seasonIds: ["spring2027"] },
    { id: "ag2", name: "Other", seasonIds: ["fall2030"] },
  ];
  const teams = [team("A", "Aces"), team("B", "Bears"), team("X", "Travel Club")];

  it("maps a team to its league id by name and reports the margin", () => {
    const games = [game("A", "B", 7, 3, "ag1")];
    expect(externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, [])).toEqual([
      { home: "L-ACE", away: "L-BEA", homeMargin: 4, neutral: true },
    ]);
  });

  it("never counts a game that came from the league schedule twice", () => {
    // deriveLeagueScoutGames carries the league's own games into Team Rankings. Feeding them back
    // would double the weight of every league result in the league's own forecast.
    const games: ScoutGame[] = [
      { ...game("A", "B", 7, 3, "ag1"), id: "league_spring2027_m1" },
      game("A", "B", 5, 4, "ag1"),
    ];
    const out = externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, []);
    expect(out).toEqual([{ home: "L-ACE", away: "L-BEA", homeMargin: 1, neutral: true }]);
  });

  it("keeps an outside opponent under an id of its own", () => {
    // The point of including these: the model estimates how good the travel club was, rather than
    // assuming, which is what makes a shared opponent informative.
    const games = [game("A", "X", 2, 6, "ag1")];
    const out = externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, []);
    expect(out).toHaveLength(1);
    expect(out[0]?.home).toBe("L-ACE");
    expect(out[0]?.away).not.toBe("L-BEA");
    expect(out[0]?.away).toContain("X");
    expect(out[0]?.homeMargin).toBe(-4);
  });

  it("ignores age groups that do not include this season", () => {
    const games = [game("A", "B", 7, 3, "ag2")];
    expect(externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, [])).toEqual(
      []
    );
  });

  it("returns nothing when no age group is linked to the season at all", () => {
    const games = [game("A", "B", 7, 3, "ag1")];
    expect(externalResultsForSeason("winter2099", groups, teams, games, leagueTeams, [])).toEqual(
      []
    );
  });

  it("skips a scheduled game that has no score yet", () => {
    const games = [game("A", "B", undefined, undefined, "ag1")];
    expect(externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, [])).toEqual(
      []
    );
  });

  it("skips a pulled game that is really one of this season's own fixtures", () => {
    // A GameChanger row for a league game has no `league_` id to give it away, so without the
    // season's schedule it would be fed back as an outside result and counted twice.
    const games: ScoutGame[] = [
      { ...game("A", "B", 7, 3, "ag1"), id: "gc_t1_g1", date: "2027-04-12" },
    ];
    const fixtures = [{ away: "Bears", home: "Aces", date: "4/12" }];
    expect(
      externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, fixtures)
    ).toEqual([]);
  });

  it("still returns the same pair's tournament game on another date", () => {
    const games: ScoutGame[] = [
      { ...game("A", "B", 7, 3, "ag1"), id: "gc_t1_g2", date: "2027-06-01" },
    ];
    const fixtures = [{ away: "Aces", home: "Bears", date: "4/12" }];
    expect(
      externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, fixtures)
    ).toEqual([{ home: "L-ACE", away: "L-BEA", homeMargin: 4, date: "2027-06-01", neutral: true }]);
  });

  it("matches names across age labels, as everything else here does", () => {
    const aged = [team("A", "Aces 9U"), team("B", "Bears")];
    const games = [game("A", "B", 7, 3, "ag1")];
    const out = externalResultsForSeason("spring2027", groups, aged, games, leagueTeams, []);
    expect(out[0]?.home).toBe("L-ACE");
  });
});

describe("renameScoutTeam", () => {
  const teams = [team("A", "Aces"), team("B", "Bears"), team("T", "TBD")];

  it("renames in place when the name is free", () => {
    const out = renameScoutTeam("A", "Aces Red", teams, [], []);
    expect(out.mergedInto).toBeNull();
    expect(out.teams.find((t) => t.id === "A")?.name).toBe("Aces Red");
  });

  it("strips an age label from the new name, like every other entry point", () => {
    const out = renameScoutTeam("A", "Aces 10U", teams, [], []);
    expect(out.teams.find((t) => t.id === "A")?.name).toBe("Aces");
  });

  it("merges into the existing team when the name is taken, routing its games over", () => {
    // This is how a placeholder gets sent to the team it really was.
    const games = [game("T", "B", 4, 9, "ag1"), game("A", "B", 3, 2, "ag1")];
    const out = renameScoutTeam("T", "Aces", teams, games, []);

    expect(out.mergedInto?.id).toBe("A");
    expect(out.teams.map((t) => t.id).sort()).toEqual(["A", "B"]);
    expect(out.games).toHaveLength(2);
    expect(out.games[0]?.teamAId).toBe("A");
    expect(out.games[0]?.teamBId).toBe("B");
    // The untouched game keeps its identity, so React does not see a new object for nothing.
    expect(out.games[1]).toBe(games[1]);
  });

  /*
   * A pulled club renamed to the name a stand-in already holds is folded into the stand-in, which
   * is the one that stays. It kept its `nameOnly` with the club's GameChanger id beside it, so the
   * best club on the page left the board, still in the fit, until its id was next pulled.
   */
  it("leaves a pulled club renamed onto a stand-in's name a club, and on the board", () => {
    const page: AgeGroup = { id: "p10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] };
    const linked = (id: string, name: string, gcId: string): ScoutTeam => ({
      ...team(id, name),
      gcTeams: [link(gcId, page.id, { season: "fall", seasonYear: 2026 })],
    });
    const roster: ScoutTeam[] = [
      { ...team("S-HAWK", "Hawks"), nameOnly: true },
      linked("S-HILL", "Hill Hawks Baseball", "gcHAWKS"),
      linked("S-OTTR", "Otters", "gcOTTER"),
      linked("S-WOLF", "Wolves", "gcWOLF"),
    ];
    const played = [
      { ...game("S-OTTR", "S-HAWK", 2, 6, page.id), date: "2026-09-12" },
      { ...game("S-HILL", "S-WOLF", 7, 1, page.id), date: "2026-09-13" },
      { ...game("S-OTTR", "S-WOLF", 4, 3, page.id), date: "2026-09-14" },
      { ...game("S-HILL", "S-OTTR", 5, 2, page.id), date: "2026-09-19" },
    ];
    const board = (clubs: ScoutTeam[], games: ScoutGame[]) =>
      buildTeamRankings(page.id, clubs, games, undefined, [page], undefined).map(
        (row) => `${row.teamName} ${row.record}`
      );
    expect(board(roster, played)).toEqual(["Hill Hawks Baseball 2-0", "Otters 1-2", "Wolves 0-2"]);

    const out = renameScoutTeam("S-HILL", "Hawks", roster, played, [page]);

    expect(out.mergedInto?.id).toBe("S-HAWK");
    const club = out.teams.find((one) => one.id === "S-HAWK");
    expect(club?.gcTeams?.map((one) => one.teamId)).toEqual(["gcHAWKS"]);
    expect(club?.nameOnly).toBeUndefined();
    // The stand-in's game against the Otters is the club's now, and it leads the page.
    expect(board(out.teams, out.games)).toEqual(["Hawks 3-0", "Otters 1-2", "Wolves 0-2"]);
  });

  /*
   * A name is not one club on a nationwide roster. The first club of the name in the roster was
   * the one folded into, whichever it was: a 10U Ohio game went to a 12U Texas Tigers with the
   * 10U Ohio Tigers on the same page.
   */
  it("folds a renamed team into the namesake it shares a page with, not the first in the roster", () => {
    const u10: AgeGroup = { id: "p10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] };
    const u12: AgeGroup = { id: "p12", name: "12U 2027", ageLevel: 12, year: 2027, seasonIds: [] };
    const pulledOn = (id: string, name: string, gcId: string, page: AgeGroup, state: string) => ({
      ...team(id, name),
      state,
      gcTeams: [link(gcId, page.id, { season: "fall", seasonYear: 2026 })],
    });
    const roster: ScoutTeam[] = [
      pulledOn("S-TXTIG", "Tigers", "gcTXTIGERS", u12, "TX"),
      pulledOn("S-OHTIG", "Tigers", "gcOHTIGERS", u10, "OH"),
      pulledOn("S-OTTR", "Otters", "gcOTTERS", u10, "OH"),
      { ...team("S-TIGR", "Tigres"), nameOnly: true },
    ];
    const played = [{ ...game("S-TIGR", "S-OTTR", 1, 9, u10.id), date: "2026-09-12" }];

    const out = renameScoutTeam("S-TIGR", "Tigers", roster, played, [u10, u12]);

    expect(out.mergedInto?.id).toBe("S-OHTIG");
    expect(out.games[0]?.teamAId).toBe("S-OHTIG");
    expect(out.teams.map((one) => one.id)).toEqual(["S-TXTIG", "S-OHTIG", "S-OTTR"]);
  });

  it("still folds into the first of the name where none of them shares a page", () => {
    const roster: ScoutTeam[] = [team("A1", "Aces"), team("A2", "Aces"), team("T", "Typo")];
    expect(renameScoutTeam("T", "Aces", roster, [], []).mergedInto?.id).toBe("A1");
  });

  /*
   * Two clubs of the name on the page the renamed team played on is what the page rule cannot
   * settle: it took whichever shared more pages, a pulled club before a stand-in, else the first
   * in the roster, and the question before the merge named that one alone.
   */
  describe("where several clubs of the name could be meant", () => {
    const u10: AgeGroup = { id: "p10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] };
    const u12: AgeGroup = { id: "p12", name: "12U 2027", ageLevel: 12, year: 2027, seasonIds: [] };
    const pulledOn = (id: string, name: string, gcId: string, page: AgeGroup, state: string) => ({
      ...team(id, name),
      state,
      gcTeams: [link(gcId, page.id, { season: "fall", seasonYear: 2026 })],
    });
    const roster: ScoutTeam[] = [
      pulledOn("S-TXTIG", "Tigers", "gcTXTIGERS", u12, "TX"),
      { ...pulledOn("S-OHTIG", "Tigers", "gcOHTIGERS", u10, "OH"), city: "Dayton" },
      pulledOn("S-KYTIG", "Tigers", "gcKYTIGERS", u10, "KY"),
      pulledOn("S-OTTR", "Otters", "gcOTTERS", u10, "OH"),
      { ...team("S-TIGR", "Tigres"), nameOnly: true },
    ];
    const played = [
      { ...game("S-TIGR", "S-OTTR", 1, 9, u10.id), date: "2026-09-12" },
      { ...game("S-KYTIG", "S-OTTR", 4, 2, u10.id), date: "2026-09-13" },
      { ...game("S-KYTIG", "S-OHTIG", 3, 3, u10.id), date: "2026-09-14" },
    ];

    it("offers the namesakes on the team's page, and not one that shares none", () => {
      expect(renameChoices("S-TIGR", "Tigers", roster, played).map((one) => one.id)).toEqual([
        "S-OHTIG",
        "S-KYTIG",
      ]);
      // Typed with its age, or in another case, it is the same name.
      expect(renameChoices("S-TIGR", " tigers 10U ", roster, played)).toHaveLength(2);
    });

    it("says of each what tells it from the other", () => {
      const rows = renameChoiceRows(renameChoices("S-TIGR", "Tigers", roster, played), played, [
        u10,
        u12,
      ]);
      expect(rows).toEqual([
        {
          id: "S-OHTIG",
          name: "Tigers",
          detail: "Dayton, OH · 10U 2027 · 1 game · pulled from GameChanger",
        },
        {
          id: "S-KYTIG",
          name: "Tigers",
          detail: "KY · 10U 2027 · 2 games · pulled from GameChanger",
        },
      ]);
    });

    it("folds into the one picked, whichever the page rule would have taken", () => {
      expect(renameScoutTeam("S-TIGR", "Tigers", roster, played, [u10, u12]).mergedInto?.id).toBe(
        "S-OHTIG"
      );
      const out = renameScoutTeam("S-TIGR", "Tigers", roster, played, [u10, u12], "S-KYTIG");
      expect(out.mergedInto?.id).toBe("S-KYTIG");
      expect(out.games[0]?.teamAId).toBe("S-KYTIG");
      expect(out.teams.map((one) => one.id)).toEqual(["S-TXTIG", "S-OHTIG", "S-KYTIG", "S-OTTR"]);
    });

    // It folded into the page rule's club, S-OHTIG, which is not the one that was picked.
    it("changes nothing for a pick that does not hold the name, and says the pick is stale", () => {
      const out = renameScoutTeam("S-TIGR", "Tigers", roster, played, [u10, u12], "S-OTTR");
      expect(out).toEqual({
        teams: roster,
        games: played,
        mergedInto: null,
        droppedGames: 0,
        collapsedGames: 0,
        stalePick: true,
      });
      expect(out.teams).toBe(roster);
      expect(
        renameScoutTeam("S-TIGR", "Tigers", roster, played, [u10, u12], "S-GONE")
      ).toMatchObject({ mergedInto: null, stalePick: true });
    });

    it("has nothing to ask where one namesake alone shares a page, or the name is one club's", () => {
      const oneOnPage = roster.filter((one) => one.id !== "S-KYTIG");
      const games = played.filter((one) => one.teamAId !== "S-KYTIG");
      expect(renameChoices("S-TIGR", "Tigers", oneOnPage, games)).toEqual([]);
      expect(renameChoices("S-TIGR", "Otters", roster, played)).toEqual([]);
      expect(renameChoices("S-TIGR", "Nobody", roster, played)).toEqual([]);
      expect(renameChoices("S-TIGR", "  9U ", roster, played)).toEqual([]);
    });

    it("offers every club of the name where none shares a page, a pulled club first", () => {
      const apart: ScoutTeam[] = [
        team("A1", "Aces"),
        pulledOn("A2", "Aces", "gcACES", u12, "TX"),
        team("T", "Typo"),
      ];
      expect(renameChoices("T", "Aces", apart, []).map((one) => one.id)).toEqual(["A2", "A1"]);
      expect(renameChoiceRows(renameChoices("T", "Aces", apart, []), [], [u10, u12])).toEqual([
        { id: "A2", name: "Aces", detail: "TX · 12U 2027 · 0 games · pulled from GameChanger" },
        { id: "A1", name: "Aces", detail: "0 games · known by name only" },
      ]);
    });
  });

  it("drops a game between the two teams being merged rather than keeping a self-match", () => {
    const games = [game("T", "A", 4, 9, "ag1"), game("T", "B", 1, 0, "ag1")];
    const out = renameScoutTeam("T", "Aces", teams, games, []);
    expect(out.droppedGames).toBe(1);
    expect(out.games).toHaveLength(1);
    expect(out.games[0]?.teamAId).toBe("A");
  });

  it("leaves a game some other team already played against itself", () => {
    // An intrasquad scrimmage a schedule listed under the club's own name: not the merge's to take,
    // nor a game "between the two" for the confirmation to warn about.
    const scrimmage = game("B", "B", 21, 6, "ag1");
    const games = [game("T", "A", 4, 9, "ag1"), scrimmage];
    const out = renameScoutTeam("T", "Aces", teams, games, []);
    expect(out.droppedGames).toBe(1);
    expect(out.games).toContain(scrimmage);
  });

  it("refuses a name that is empty once the age label comes off", () => {
    const out = renameScoutTeam("A", "   ", teams, [], []);
    expect(out.teams).toBe(teams);
    expect(out.mergedInto).toBeNull();
  });

  it("is a no-op rename when the name only differs by case or age label", () => {
    const out = renameScoutTeam("A", "aces 9u", teams, [], []);
    // Matching itself is not a merge; the stored spelling just updates.
    expect(out.mergedInto).toBeNull();
    expect(out.teams.find((t) => t.id === "A")?.name).toBe("aces");
  });
});

describe("gamesForTeam", () => {
  it("returns every game the team appears in, newest first, across age groups", () => {
    const games = [
      { ...game("A", "B", 1, 2, "ag1"), date: "2026-08-01" },
      { ...game("C", "A", 3, 4, "ag2"), date: "2026-09-01" },
      { ...game("B", "C", 5, 6, "ag1"), date: "2026-10-01" },
    ];
    const out = gamesForTeam("A", games);
    expect(out).toHaveLength(2);
    expect(out[0]?.date).toBe("2026-09-01");
    expect(out[1]?.date).toBe("2026-08-01");
  });

  it("has nothing to show for a team with no games", () => {
    expect(gamesForTeam("Z", [game("A", "B", 1, 2, "ag1")])).toEqual([]);
  });
});

describe("the squad year window", () => {
  it("runs from August 1 of the year before to July 31", () => {
    expect(squadYearWindow(2027)).toEqual({ start: "2026-08-01", end: "2027-07-31" });
    expect(inSquadYear("2026-08-01", 2027)).toBe(true);
    expect(inSquadYear("2027-07-31", 2027)).toBe(true);
    expect(inSquadYear("2026-07-31", 2027)).toBe(false);
    expect(inSquadYear("2025-09-07", 2027)).toBe(false);
    expect(inSquadYear("2027-08-01", 2027)).toBe(false);
  });

  it("passes a game with no date, and any game on a page with no year", () => {
    expect(inSquadYear(undefined, 2027)).toBe(true);
    expect(inSquadYear("2019-01-01", undefined)).toBe(true);
  });

  it("keeps last year's squad's games out of this year's table", () => {
    const groups: AgeGroup[] = [
      { id: "u11", name: "11U 2027", ageLevel: 11, year: 2027, seasonIds: [] },
    ];
    const teams = [team("A", "Alaska Warriors"), team("B", "Placer Grit"), team("C", "Vikings")];
    const games = [
      { ...game("A", "B", 15, 0, "u11"), date: "2026-04-25" },
      { ...game("A", "C", 3, 2, "u11"), date: "2026-09-05" },
    ];
    const rows = buildTeamRankings("u11", teams, games, undefined, groups);
    const warriors = rows.find((row) => row.teamId === "A");
    expect(warriors?.games).toBe(1);
    expect(warriors?.record).toBe("1-0");
  });
});

describe("teamNameKey spacing", () => {
  it("reads a dash, a slash or a curly quote between words as spacing", () => {
    expect(teamNameKey("Wheaton Warriors - Grey")).toBe(teamNameKey("Wheaton Warriors Grey"));
    expect(teamNameKey("Snyder Bucks Orange")).toBe(teamNameKey("Snyder Bucks - Orange"));
    expect(teamNameKey("Hit House/Ghost")).toBe(teamNameKey("Hit House Ghost"));
    expect(teamNameKey("O\u2019Neal Prospects")).toBe(teamNameKey("O'Neal Prospects"));
  });

  it("still tells a suffixed squad from the bare club", () => {
    expect(teamNameKey("Frisco Dodgers - Gomez")).not.toBe(teamNameKey("Frisco Dodgers"));
    expect(teamNameKey("Cam Town")).not.toBe(teamNameKey("CamTown"));
  });
});

describe("isPlaceholderName", () => {
  it("treats a name that is the round, not a club, as a slot", () => {
    for (const name of [
      "Tournament",
      "PLAYOFFS",
      "Bracket Play",
      "Pool Play",
      "Championship Game",
      "DH",
      "Semi-Finals",
      "Scrimmage",
    ]) {
      expect(isPlaceholderName(name), name).toBe(true);
    }
    expect(isPlaceholderName("Tournament Titans")).toBe(true);
    expect(isPlaceholderName("Dallas Tigers")).toBe(false);
    expect(isPlaceholderName("Finals Baseball Club")).toBe(true);
  });

  it("catches the ways a schedule says nobody has decided yet", () => {
    [
      "TBD",
      "tba",
      "T.B.D.",
      "BYE",
      "?",
      "--",
      "To be determined",
      "Winner of Game 3",
      "Seed 4",
    ].forEach((name) => expect(isPlaceholderName(name)).toBe(true));
  });

  it("treats a blank as a placeholder too", () => {
    expect(isPlaceholderName("   ")).toBe(true);
    expect(isPlaceholderName("9U")).toBe(true);
  });

  it("leaves real team names alone", () => {
    ["Aces", "NV Stars Scout", "606 Outlaws", "Trash Pandas", "Bye Bye Birdies"].forEach((name) =>
      expect(isPlaceholderName(name)).toBe(false)
    );
  });
});

describe("findSimilarTeam", () => {
  const teams = [
    team("A", "NV Stars"),
    team("B", "South Lexington Red"),
    team("C", "South Lexington Blue"),
    team("D", "Trash Pandas"),
  ];

  it("suggests the team a longer variant was probably meant to be", () => {
    expect(findSimilarTeam("NV Stars Scout", teams)?.id).toBe("A");
  });

  it("catches a typo", () => {
    expect(findSimilarTeam("Trash Panda", teams)?.id).toBe("D");
    expect(findSimilarTeam("Trsah Pandas", teams)?.id).toBe("D");
  });

  it("does not confuse two real teams that share a long prefix", () => {
    // The whole reason this suggests rather than applies.
    const withoutBlue = teams.filter((t) => t.id !== "C");
    expect(findSimilarTeam("South Lexington Blue", withoutBlue)).toBeNull();
  });

  it("says nothing for an exact match, which is not a near miss", () => {
    expect(findSimilarTeam("NV Stars", teams)).toBeNull();
    expect(findSimilarTeam("nv stars 9u", teams)).toBeNull();
  });

  it("says nothing for a placeholder or a name too short to judge", () => {
    expect(findSimilarTeam("TBD", teams)).toBeNull();
    expect(findSimilarTeam("NV", teams)).toBeNull();
  });

  it("says nothing when nothing is close", () => {
    expect(findSimilarTeam("Bourbon Bandits", teams)).toBeNull();
  });
});

describe("games that do not count", () => {
  const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];

  it("keeps a scheduled game out of the ratings, as before", () => {
    expect(countsTowardRating(game("A", "B", undefined, undefined, "ag1"))).toBe(false);
  });

  it("keeps an excluded game out even though it was played", () => {
    // A fall tournament pairing a 10U against an 8U: real, worth keeping, but it says nothing
    // about this age group.
    expect(countsTowardRating({ ...game("A", "B", 12, 1, "ag1"), excluded: true })).toBe(false);
    expect(countsTowardRating(game("A", "B", 12, 1, "ag1"))).toBe(true);
  });

  it("leaves an excluded game out of records and ratings", () => {
    const games = [
      game("A", "B", 6, 2, "ag1"),
      { ...game("A", "C", 20, 0, "ag1"), excluded: true },
    ];
    const rows = buildTeamRankings("ag1", teams, games);
    const aces = rows.find((row) => row.teamId === "A")!;
    expect(aces.record).toBe("1-0");
    expect(aces.games).toBe(1);
    // The 20-0 would have dominated the rating had it counted.
    const withoutIt = buildTeamRankings("ag1", teams, [games[0]!]);
    expect(aces.rating).toBeCloseTo(withoutIt.find((r) => r.teamId === "A")!.rating, 10);
  });

  it("does not rank a team whose only game here does not count", () => {
    const games = [
      game("A", "B", 6, 2, "ag1"),
      { ...game("A", "C", 20, 0, "ag1"), excluded: true },
    ];
    expect(
      teamsInAgeGroup("ag1", teams, games)
        .map((t) => t.id)
        .sort()
    ).toEqual(["A", "B"]);
  });

  it("does not rank a team that has only scheduled games", () => {
    // In the league but yet to play: a 0-0 · +0.0 row says nothing and pushes real teams down.
    const games = [game("A", "B", 6, 2, "ag1"), game("A", "C", undefined, undefined, "ag1")];
    expect(
      teamsInAgeGroup("ag1", teams, games)
        .map((t) => t.id)
        .sort()
    ).toEqual(["A", "B"]);
  });

  it("keeps an excluded game out of what reaches the league forecast", () => {
    const groups: AgeGroup[] = [{ id: "ag1", name: "2027", seasonIds: ["spring2027"] }];
    const leagueTeams = [
      { id: "L-ACE", name: "Aces" },
      { id: "L-BEA", name: "Bears" },
    ];
    const games = [{ ...game("A", "B", 12, 1, "ag1"), excluded: true }];
    expect(externalResultsForSeason("spring2027", groups, teams, games, leagueTeams, [])).toEqual(
      []
    );
  });
});

describe("state", () => {
  const teams: ScoutTeam[] = [
    { id: "A", name: "Aces", state: "KY" },
    { id: "B", name: "Bears", state: "OH" },
    { id: "C", name: "Cubs", state: "KY" },
    { id: "D", name: "Ducks" },
  ];
  const games = [
    game("A", "B", 6, 2, "ag1"),
    game("A", "C", 5, 4, "ag1"),
    game("B", "D", 3, 1, "ag1"),
  ];
  const rows = () => buildTeamRankings("ag1", teams, games);

  it("takes two letters and nothing else", () => {
    expect(normalizeState(" ky ")).toBe("KY");
    expect(normalizeState("Ky")).toBe("KY");
    expect(normalizeState("Kentucky")).toBeUndefined();
    expect(normalizeState("K")).toBeUndefined();
    expect(normalizeState("")).toBeUndefined();
    expect(normalizeState("K1")).toBeUndefined();
  });

  it("offers only states some team actually has", () => {
    expect(statesInUse(teams)).toEqual(["KY", "OH"]);
    expect(statesInUse([{ id: "X", name: "X" }])).toEqual([]);
  });

  it("narrows to one state and renumbers, keeping the overall place", () => {
    const filtered = filterRankingsByState(rows(), teams, "KY");
    expect(filtered.map((row) => row.teamId).sort()).toEqual(["A", "C"]);
    expect(filtered.map((row) => row.rank)).toEqual([1, 2]);
    // The position in the full table is still there to show alongside.
    filtered.forEach((row) => expect(row.overallRank).toBeDefined());
  });

  it("does not change any rating — filtering is presentational", () => {
    const all = rows();
    const filtered = filterRankingsByState(all, teams, "KY");
    filtered.forEach((row) => {
      const full = all.find((r) => r.teamId === row.teamId)!;
      expect(row.rating).toBe(full.rating);
      expect(row.record).toBe(full.record);
    });
  });

  it("can show the teams whose state is unknown", () => {
    const filtered = filterRankingsByState(rows(), teams, UNKNOWN_STATE);
    expect(filtered.map((row) => row.teamId)).toEqual(["D"]);
  });

  it("returns everything when no state is chosen", () => {
    expect(filterRankingsByState(rows(), teams, "")).toHaveLength(4);
  });
});

describe("age group seasons", () => {
  const group = (over: Partial<AgeGroup> & { id: string }): AgeGroup => ({
    name: "",
    seasonIds: [],
    ...over,
  });

  it("offers every age level from 8U to 18U", () => {
    expect(AGE_LEVELS[0]).toBe(8);
    expect(AGE_LEVELS[AGE_LEVELS.length - 1]).toBe(MAX_AGE_LEVEL);
    expect(AGE_LEVELS).toHaveLength(11);
  });

  it("names a season by its age and year", () => {
    expect(formatAgeGroupName(9, 2027)).toBe("9U 2027");
  });

  it("reads age and year back out of the free text older groups were named with", () => {
    expect(parseAgeGroupName("2027, 10U")).toEqual({ ageLevel: 10, year: 2027 });
    expect(parseAgeGroupName("9U 2027")).toEqual({ ageLevel: 9, year: 2027 });
    expect(parseAgeGroupName("u12 2029")).toEqual({ ageLevel: 12, year: 2029 });
  });

  it("reads only what is there, and refuses an age off the ladder", () => {
    expect(parseAgeGroupName("2028")).toEqual({ year: 2028 });
    expect(parseAgeGroupName("10U")).toEqual({ ageLevel: 10 });
    expect(parseAgeGroupName("Travel squad")).toEqual({});
    expect(parseAgeGroupName("22U 2027")).toEqual({ year: 2027 });
  });

  it("does not mistake a bare year for an age level", () => {
    expect(parseAgeGroupName("2027").ageLevel).toBeUndefined();
  });

  it("prefers the stored fields over the name", () => {
    const stored = group({ id: "a", name: "9U 2027", ageLevel: 10, year: 2028 });
    expect(ageGroupSeason(stored)).toEqual({ ageLevel: 10, year: 2028 });
  });

  it("falls back to the name when a group predates the picker", () => {
    expect(ageGroupSeason(group({ id: "a", name: "2027, 10U" }))).toEqual({
      ageLevel: 10,
      year: 2027,
    });
  });

  it("offers years from 2027 on, plus any year already in use", () => {
    const years = seasonYearOptions([group({ id: "a", name: "9U 2024" })]);
    expect(years[0]).toBe(2024);
    expect(years).toContain(MIN_SEASON_YEAR);
    expect(years).toEqual([...years].sort((a, b) => a - b));
    expect(new Set(years).size).toBe(years.length);
  });

  it("advances both the age and the year", () => {
    expect(nextSeason({ ageLevel: 9, year: 2027 })).toEqual({ ageLevel: 10, year: 2028 });
  });

  it("holds an 18U squad at 18U while the year still moves", () => {
    expect(nextSeason({ ageLevel: 18, year: 2036 })).toEqual({ ageLevel: 18, year: 2037 });
  });

  it("finds the group already covering a season, however it was named", () => {
    const groups = [group({ id: "a", name: "2028, 10U" }), group({ id: "b", name: "9U 2027" })];
    expect(findAgeGroupForSeason({ ageLevel: 10, year: 2028 }, groups)?.id).toBe("a");
    expect(findAgeGroupForSeason({ ageLevel: 11, year: 2029 }, groups)).toBeUndefined();
  });

  it("carries the squad, not the results, into the new season", () => {
    const previous = group({
      id: "a",
      name: "9U 2027",
      ageLevel: 9,
      year: 2027,
      seasonIds: ["fall-2026", "spring-2027"],
      myTeamId: "S-mine",
    });
    const next = advancedAgeGroup(previous, nextSeason({ ageLevel: 9, year: 2027 }));
    expect(next.name).toBe("10U 2028");
    expect(next.ageLevel).toBe(10);
    expect(next.year).toBe(2028);
    expect(next.continuesFromId).toBe("a");
    expect(next.myTeamId).toBe("S-mine");
    expect(next.seasonIds).toEqual([]);
    expect(next.id).not.toBe(previous.id);
  });

  it("makes the age group when the league season is put at an age that has no page yet", () => {
    const result = seasonAtAge("spring-2027", { ageLevel: 9, year: 2027 }, []);
    expect(result.created).toBe(true);
    expect(result.group?.name).toBe("9U 2027");
    expect(result.ageGroups).toHaveLength(1);
    expect(result.ageGroups[0]?.seasonIds).toEqual(["spring-2027"]);
  });

  it("uses the page the import already made rather than a second one of the same name", () => {
    const existing = group({ id: "a", name: "9U 2027", ageLevel: 9, year: 2027 });
    const result = seasonAtAge("spring-2027", { ageLevel: 9, year: 2027 }, [existing]);
    expect(result.created).toBe(false);
    expect(result.group?.id).toBe("a");
    expect(result.ageGroups).toHaveLength(1);
    expect(result.ageGroups[0]?.seasonIds).toEqual(["spring-2027"]);
  });

  it("moves a league season rather than leaving it counted on two tables", () => {
    const groups = [
      group({ id: "a", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: ["spring-2027"] }),
      group({ id: "b", name: "10U 2028", ageLevel: 10, year: 2028 }),
    ];
    const result = seasonAtAge("spring-2027", { ageLevel: 10, year: 2028 }, groups);
    expect(result.group?.id).toBe("b");
    expect(result.ageGroups.find((current) => current.id === "a")?.seasonIds).toEqual([]);
    expect(result.ageGroups.find((current) => current.id === "b")?.seasonIds).toEqual([
      "spring-2027",
    ]);
  });

  it("takes a league season off Team Rankings without touching the page it was on", () => {
    const groups = [
      group({ id: "a", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: ["spring-2027"] }),
    ];
    const result = seasonAtAge("spring-2027", null, groups);
    expect(result.group).toBeUndefined();
    expect(result.created).toBe(false);
    expect(result.ageGroups).toHaveLength(1);
    expect(result.ageGroups[0]?.seasonIds).toEqual([]);
  });

  it("links the new season to the old one, so last year's opponents stay suggested", () => {
    const previous = group({ id: "a", name: "9U 2027", ageLevel: 9, year: 2027 });
    const next = advancedAgeGroup(previous, nextSeason({ ageLevel: 9, year: 2027 }));
    expect(ageGroupChain(next.id, [previous, next])).toEqual([next.id, "a"]);
  });
});

// ---------- Season-year pools, GameChanger links and cross-age games ----------

const season = (
  id: string,
  ageLevel: number,
  year: number,
  extra: Partial<AgeGroup> = {}
): AgeGroup => ({
  id,
  name: formatAgeGroupName(ageLevel, year),
  ageLevel,
  year,
  seasonIds: [],
  ...extra,
});

const link = (teamId: string, ageGroupId: string, over: Partial<GcTeamLink> = {}): GcTeamLink => ({
  teamId,
  name: `${teamId} 9U`,
  ageGroupId,
  ...over,
});

const withLevels = (base: ScoutGame, levels: { a?: number; b?: number }): ScoutGame => ({
  ...base,
  ...(levels.a === undefined ? {} : { ageLevelA: levels.a }),
  ...(levels.b === undefined ? {} : { ageLevelB: levels.b }),
});

const u8 = season("u8", 8, 2027);
const u9 = season("u9", 9, 2027);
const u10 = season("u10", 10, 2027);
const u9next = season("u9next", 9, 2028);
// A group saved before the picker: free text that says nothing about level or year.
const legacy: AgeGroup = { id: "old", name: "Travel squad", seasonIds: [] };
const pool: AgeGroup[] = [u8, u9, u10, u9next, legacy];

describe("ageGroupLevel / ageGroupYear", () => {
  it("reads the stored fields", () => {
    expect(ageGroupLevel(u10)).toBe(10);
    expect(ageGroupYear(u10)).toBe(2027);
  });

  it("parses a group named before the picker", () => {
    const named: AgeGroup = { id: "n", name: "2027, 10U", seasonIds: [] };
    expect(ageGroupLevel(named)).toBe(10);
    expect(ageGroupYear(named)).toBe(2027);
  });

  it("is undefined for a group with nothing to read, or no group at all", () => {
    expect(ageGroupLevel(legacy)).toBeUndefined();
    expect(ageGroupYear(legacy)).toBeUndefined();
    expect(ageGroupLevel(undefined)).toBeUndefined();
    expect(ageGroupYear(undefined)).toBeUndefined();
  });
});

describe("rankingPoolGroupIds", () => {
  it("pools every group of the season year, itself included, youngest first", () => {
    expect(rankingPoolGroupIds("u10", pool)).toEqual(["u8", "u9", "u10"]);
    expect(rankingPoolGroupIds("u8", pool)).toEqual(["u8", "u9", "u10"]);
  });

  it("leaves a group with no year on its own", () => {
    expect(rankingPoolGroupIds("old", pool)).toEqual(["old"]);
  });

  it("is just the id when the group is not known", () => {
    expect(rankingPoolGroupIds("ghost", pool)).toEqual(["ghost"]);
  });

  it("pools a group whose year is only in its name", () => {
    const named: AgeGroup = { id: "named", name: "2027 11U", seasonIds: [] };
    expect(rankingPoolGroupIds("named", [u9, named])).toEqual(["u9", "named"]);
  });

  it("keeps the stored order of groups at the same level", () => {
    const twinA = season("twinA", 9, 2027);
    const twinB = season("twinB", 9, 2027);
    expect(rankingPoolGroupIds("twinB", [twinA, twinB])).toEqual(["twinA", "twinB"]);
    expect(rankingPoolGroupIds("twinB", [twinB, twinA])).toEqual(["twinB", "twinA"]);
  });
});

describe("squadYearForGcSeason", () => {
  it("rolls fall and winter into the following year", () => {
    expect(squadYearForGcSeason("fall", 2026)).toBe(2027);
    expect(squadYearForGcSeason("winter", 2026)).toBe(2027);
    expect(squadYearForGcSeason("Fall", 2026)).toBe(2027);
  });

  it("keeps spring and summer in their own year", () => {
    expect(squadYearForGcSeason("spring", 2027)).toBe(2027);
    expect(squadYearForGcSeason("summer", 2027)).toBe(2027);
  });

  it("keeps the year for a season it does not recognise", () => {
    expect(squadYearForGcSeason(undefined, 2027)).toBe(2027);
    expect(squadYearForGcSeason("autumn", 2027)).toBe(2027);
  });
});

describe("gcSeasonLabel", () => {
  it("writes the season the way GameChanger shows it", () => {
    expect(gcSeasonLabel({ season: "fall", seasonYear: 2026 })).toBe("Fall 2026");
    expect(gcSeasonLabel({ season: "SPRING", seasonYear: 2027 })).toBe("Spring 2027");
  });

  it("is empty when either half is unknown", () => {
    expect(gcSeasonLabel({ seasonYear: 2026 })).toBe("");
    expect(gcSeasonLabel({ season: "fall" })).toBe("");
    expect(gcSeasonLabel({ season: " ", seasonYear: 2026 })).toBe("");
    expect(gcSeasonLabel({})).toBe("");
  });
});

describe("findGcLink", () => {
  const teams: ScoutTeam[] = [
    team("A", "Aces"),
    { ...team("B", "Bears"), gcTeams: [link("gcB1", "u9")] },
    { ...team("C", "Cubs"), gcTeams: [link("gcC1", "u9"), link("gcC2", "u10")] },
  ];

  it("finds the team carrying a GameChanger id, and the link itself", () => {
    const found = findGcLink("gcC2", teams);
    expect(found?.team.id).toBe("C");
    expect(found?.link.ageGroupId).toBe("u10");
  });

  it("is null for an id nobody carries", () => {
    expect(findGcLink("nope", teams)).toBeNull();
    expect(findGcLink("gcB1", [team("A", "Aces")])).toBeNull();
  });
});

describe("gameSideLevels", () => {
  it("uses the level recorded on the game", () => {
    const g = withLevels(game("A", "B", 5, 3, "u10"), { a: 9 });
    expect(gameSideLevels(g, pool)).toEqual({ a: 9, b: 10 });
  });

  it("falls back to the filed group's level for both sides", () => {
    expect(gameSideLevels(game("A", "B", 5, 3, "u9"), pool)).toEqual({ a: 9, b: 9 });
  });

  it("says nothing about a side it cannot read", () => {
    expect(gameSideLevels(game("A", "B", 5, 3, "old"), pool)).toEqual({});
    expect(gameSideLevels(withLevels(game("A", "B", 5, 3, "old"), { b: 8 }), pool)).toEqual({
      b: 8,
    });
  });
});

describe("teamHomeAgeLevel", () => {
  it("takes the level of the group a GameChanger link for that year is filed under", () => {
    const teams = [{ ...team("C", "Cubs"), gcTeams: [link("gc1", "u10")] }];
    // Three games recorded at 9U do not outvote GameChanger's word.
    const games = [
      withLevels(game("C", "A", 5, 3, "u9"), { a: 9 }),
      withLevels(game("C", "A", 5, 3, "u9"), { a: 9 }),
      withLevels(game("C", "A", 5, 3, "u9"), { a: 9 }),
    ];
    expect(teamHomeAgeLevel("C", 2027, teams, games, pool)).toBe(10);
  });

  it("lets the latest season of the squad year win, whatever order the links are in", () => {
    const fall = link("gcFall", "u9", { season: "fall", seasonYear: 2026 });
    const spring = link("gcSpring", "u10", { season: "spring", seasonYear: 2027 });
    expect(
      teamHomeAgeLevel("C", 2027, [{ ...team("C", "Cubs"), gcTeams: [fall, spring] }], [], pool)
    ).toBe(10);
    expect(
      teamHomeAgeLevel("C", 2027, [{ ...team("C", "Cubs"), gcTeams: [spring, fall] }], [], pool)
    ).toBe(10);
  });

  it("ignores a link from another season year", () => {
    const teams = [{ ...team("C", "Cubs"), gcTeams: [link("gc1", "u9next")] }];
    const games = [game("C", "A", 5, 3, "u10")];
    expect(teamHomeAgeLevel("C", 2027, teams, games, pool)).toBe(10);
    expect(teamHomeAgeLevel("C", 2028, teams, games, pool)).toBe(9);
  });

  it("uses the link's own level and season when its group is gone", () => {
    const orphan = link("gc1", "deleted", { season: "fall", seasonYear: 2026, ageLevel: 11 });
    expect(
      teamHomeAgeLevel("C", 2027, [{ ...team("C", "Cubs"), gcTeams: [orphan] }], [], pool)
    ).toBe(11);
  });

  it("falls back to the level the team's games most often record for it", () => {
    const games = [
      withLevels(game("C", "A", 5, 3, "u10"), { a: 9 }),
      withLevels(game("A", "C", 5, 3, "u10"), { b: 9 }),
      withLevels(game("C", "A", 5, 3, "u9"), { a: 10 }),
    ];
    expect(teamHomeAgeLevel("C", 2027, [team("C", "Cubs")], games, pool)).toBe(9);
  });

  it("then falls back to where the games are filed", () => {
    const games = [
      game("C", "A", 5, 3, "u10"),
      game("A", "C", 5, 3, "u10"),
      game("C", "A", 5, 3, "u9"),
    ];
    expect(teamHomeAgeLevel("C", 2027, [team("C", "Cubs")], games, pool)).toBe(10);
  });

  it("is undefined for a team with nothing in that year", () => {
    const games = [game("C", "A", 5, 3, "u9next")];
    expect(teamHomeAgeLevel("C", 2027, [team("C", "Cubs")], games, pool)).toBeUndefined();
    expect(teamHomeAgeLevel("Z", 2027, [], games, pool)).toBeUndefined();
  });

  it("treats the groups with no year as a season of their own", () => {
    const games = [withLevels(game("C", "A", 5, 3, "old"), { a: 12 }), game("C", "A", 5, 3, "u9")];
    expect(teamHomeAgeLevel("C", undefined, [team("C", "Cubs")], games, pool)).toBe(12);
  });
});

describe("matchExistingGame", () => {
  const existing: ScoutGame = {
    id: "g1",
    teamAId: "A",
    teamBId: "B",
    teamAScore: 7,
    teamBScore: 3,
    ageGroupId: "u9",
    date: "2026-08-22",
  };

  it("matches the same pair on the same date in either order", () => {
    const swapped: ScoutGame = {
      id: "g2",
      teamAId: "B",
      teamBId: "A",
      ageGroupId: "u9",
      date: "2026-08-22",
    };
    // Nothing to contradict: an unscored copy of a game already here is that game.
    expect(matchExistingGame(swapped, [existing], pool)).toBe(existing);
    // And the same result seen from the other side — 7-3 becomes 3-7 — is still the same game.
    expect(matchExistingGame({ ...swapped, teamAScore: 3, teamBScore: 7 }, [existing], pool)).toBe(
      existing
    );
  });

  /**
   * Two results that contradict each other are two games. Matching them lost the second half of a
   * doubleheader whenever one club's schedule listed both and the other listed only the first.
   */
  it("is not the same game when the two rows disagree about the result", () => {
    const other: ScoutGame = {
      id: "g2",
      teamAId: "B",
      teamBId: "A",
      teamAScore: 3,
      teamBScore: 8,
      ageGroupId: "u9",
      date: "2026-08-22",
    };
    expect(matchExistingGame(other, [existing], pool)).toBeNull();
  });

  it("is not the same game when the two rows start at different times", () => {
    const later: ScoutGame = {
      id: "g2",
      teamAId: "A",
      teamBId: "B",
      ageGroupId: "u9",
      date: "2026-08-22",
      startTs: "2026-08-22T18:00:00Z",
    };
    const morning = { ...existing, startTs: "2026-08-22T14:00:00Z" };
    expect(matchExistingGame(later, [morning], pool)).toBeNull();
  });

  it("matches across the groups of one pool, but not across years", () => {
    const fromTheOtherPage: ScoutGame = { ...existing, id: "g2", ageGroupId: "u10" };
    expect(matchExistingGame(fromTheOtherPage, [existing], pool)).toBe(existing);
    expect(
      matchExistingGame({ ...existing, id: "g2", ageGroupId: "u9next" }, [existing], pool)
    ).toBeNull();
  });

  it("does not match a different date or pair, or itself", () => {
    expect(
      matchExistingGame({ ...existing, id: "g2", date: "2026-08-23" }, [existing], pool)
    ).toBeNull();
    expect(matchExistingGame({ ...existing, id: "g2", teamBId: "C" }, [existing], pool)).toBeNull();
    expect(matchExistingGame(existing, [existing], pool)).toBeNull();
  });

  it("recognises the same GameChanger game id on the same schedule first", () => {
    const source = { kind: "gamechanger" as const, teamId: "gcA", gameId: "x1" };
    const sameDay: ScoutGame = { ...existing, id: "g1", teamAScore: 2, teamBScore: 1 };
    const sourced: ScoutGame = { ...existing, id: "g2", source };
    const candidate: ScoutGame = { ...existing, id: "cand", teamAScore: 2, teamBScore: 1, source };
    expect(matchExistingGame(candidate, [sameDay, sourced], pool)).toBe(sourced);
  });

  it("never matches two different games off one schedule — a doubleheader is two games", () => {
    const first: ScoutGame = {
      ...existing,
      source: { kind: "gamechanger", teamId: "gcA", gameId: "x1" },
    };
    const second: ScoutGame = {
      ...existing,
      id: "g2",
      teamAScore: 5,
      teamBScore: 4,
      source: { kind: "gamechanger", teamId: "gcA", gameId: "x2" },
    };
    expect(matchExistingGame(second, [first], pool)).toBeNull();
  });

  it("prefers the copy whose score agrees when several fit", () => {
    const gameOne: ScoutGame = { ...existing, id: "g1", teamAScore: 7, teamBScore: 3 };
    const gameTwo: ScoutGame = { ...existing, id: "g2", teamAScore: 5, teamBScore: 4 };
    // The other team's schedule reports the second game from its own seat.
    const theirCopy: ScoutGame = {
      id: "cand",
      teamAId: "B",
      teamBId: "A",
      teamAScore: 4,
      teamBScore: 5,
      ageGroupId: "u9",
      date: "2026-08-22",
      source: { kind: "gamechanger", teamId: "gcB", gameId: "y2" },
    };
    expect(matchExistingGame(theirCopy, [gameOne, gameTwo], pool)).toBe(gameTwo);
  });

  it("matches two scoreless entries on the same date", () => {
    const scheduled: ScoutGame = { id: "s1", teamAId: "A", teamBId: "B", ageGroupId: "u9" };
    expect(matchExistingGame({ ...scheduled, id: "s2" }, [scheduled], pool)).toBe(scheduled);
  });
});

describe("collapseSameGames", () => {
  const u9: AgeGroup = { id: "u9", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: [] };
  const u10: AgeGroup = { id: "u10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] };
  const row = (
    teamAId: string,
    teamBId: string,
    a: number,
    b: number,
    ageGroupId: string,
    source: string
  ): ScoutGame => ({
    ...game(teamAId, teamBId, a, b, ageGroupId),
    id: `gc_${source}`,
    date: "2026-09-11",
    source: { kind: "gamechanger", teamId: source, gameId: "1" },
  });

  it("folds the two copies of a cross-age game, filed under different pages of one pool", () => {
    const games = [row("A", "B", 5, 4, "u9", "gcA"), row("B", "A", 4, 5, "u10", "gcB")];
    const out = collapseSameGames(games, [u9, u10]);
    expect(out.collapsed).toBe(1);
    expect(out.games.map((g) => g.id)).toEqual(["gc_gcA"]);
  });

  it("does not reach across pages that share no year", () => {
    const games = [row("A", "B", 5, 4, "u9", "gcA"), row("B", "A", 4, 5, "u10", "gcB")];
    expect(collapseSameGames(games, []).collapsed).toBe(0);
  });

  it("narrowed to one team, leaves everyone else's rows as they are", () => {
    const games = [
      row("A", "B", 5, 4, "u9", "gcA"),
      row("B", "A", 4, 5, "u9", "gcB"),
      row("C", "D", 1, 0, "u9", "gcC"),
      row("D", "C", 0, 1, "u9", "gcD"),
    ];
    const out = collapseSameGames(games, [u9], "A");
    expect(out.collapsed).toBe(1);
    expect(out.games).toHaveLength(3);
  });

  it("hands back the same array when there is nothing to fold", () => {
    const games = [row("A", "B", 5, 4, "u9", "gcA")];
    expect(collapseSameGames(games, [u9]).games).toBe(games);
  });

  const timed = (game: ScoutGame, time: string, extra: Partial<ScoutGame> = {}): ScoutGame => ({
    ...game,
    startTs: `2026-09-11T${time}:00.000Z`,
    ...extra,
  });

  it("puts the other schedule's row on record on the game that took it", () => {
    const out = collapseSameGames(
      [
        timed(row("A", "B", 5, 4, "u9", "gcA"), "17:00"),
        timed(row("B", "A", 4, 5, "u9", "gcB"), "18:00"),
      ],
      [u9]
    );
    expect(out.games).toHaveLength(1);
    expect(out.games[0]?.alsoFrom).toEqual(["gcB"]);
    // Kept whole, from its own seat, so the tidy can judge it again tomorrow.
    expect(out.games[0]?.alsoRows).toEqual([
      {
        teamId: "gcB",
        gameId: "1",
        startTs: "2026-09-11T18:00:00.000Z",
        ownScore: 4,
        opponentScore: 5,
        onSideB: true,
      },
    ]);
  });

  /*
   * Records from before rows were named say only which schedule a folded row came off. The row
   * pulled again, within the hour and agreeing, is taken back — 21 of the 23 results listed twice
   * this way on the pool of 24 September 2026 — and a different result from that schedule is its
   * second game of the day, which is what the record was kept to show.
   */
  it("takes back a row a schedule-only record is holding, and nothing that disagrees with it", () => {
    const holding = timed(row("B", "A", 11, 1, "u9", "gcB"), "15:20", { alsoFrom: ["gcA"] });
    const back = collapseSameGames(
      [holding, timed(row("A", "B", 1, 11, "u9", "gcA"), "15:00")],
      [u9]
    );
    expect(back.games).toHaveLength(1);

    const second = collapseSameGames(
      [
        timed(row("B", "A", 10, 8, "u9", "gcB"), "15:00", { alsoFrom: ["gcA"] }),
        timed(row("A", "B", 6, 8, "u9", "gcA"), "16:00"),
      ],
      [u9]
    );
    expect(second.games).toHaveLength(2);
  });

  /*
   * A day with a game typed in by hand is left to the links, which must not pair a copy with one
   * row of a game listed twice when it contradicts the other: the Raptors' all-day 10-0 for Legacy
   * is not Legacy's game listed at 09:00 as a 0-10 loss and again blank.
   */
  it("links no copy into a game whose score it contradicts, on a day typed in by hand", () => {
    const ids = (id: string, source: string, gameId: string) => ({
      id,
      source: { kind: "gamechanger" as const, teamId: source, gameId },
    });
    const out = collapseSameGames(
      [
        timed({ ...row("A", "B", 0, 10, "u9", "gcA"), ...ids("gc_gcA_a0", "gcA", "a0") }, "09:00"),
        timed(
          {
            ...row("A", "B", 0, 0, "u9", "gcA"),
            teamAScore: undefined,
            teamBScore: undefined,
            ...ids("gc_gcA_a1", "gcA", "a1"),
          },
          "09:00"
        ),
        timed(
          {
            ...row("A", "B", 0, 0, "u9", "gcA"),
            teamAScore: undefined,
            teamBScore: undefined,
            ...ids("gc_gcA_a2", "gcA", "a2"),
          },
          "11:00"
        ),
        { ...row("B", "A", 0, 10, "u9", "gcB"), ...ids("gc_gcB_r0", "gcB", "r0") },
        { ...game("A", "B", 3, 3, "u9"), id: "typed", date: "2026-09-11" },
      ],
      [u9]
    );
    const holding = (id: string) =>
      out.games.find(
        (g) => g.id === id || (g.alsoRows ?? []).some((r) => gcRowId(r.teamId, r.gameId) === id)
      )!;
    expect(holding("gc_gcB_r0")).toBe(holding("gc_gcA_a2"));
    expect(holding("gc_gcA_a0").reportedByB).toBeUndefined();
  });

  /*
   * A day with three schedules is left to the links too. Two all-day blank copies tie for one
   * all-day result, both with no gap to compare; the tie has to go the same way on every pass, or
   * the two trade places for ever.
   */
  it("breaks a tie between links with no start the same way every time, on a day of three schedules", () => {
    const blank = (id: string, source: string, a: string, b: string): ScoutGame => ({
      ...game(a, b, 0, 0, "u9"),
      teamAScore: undefined,
      teamBScore: undefined,
      id: `gc_${source}_${id}`,
      date: "2026-09-11",
      source: { kind: "gamechanger", teamId: source, gameId: id },
    });
    const day = [
      {
        ...row("A", "B", 10, 0, "u9", "gcA"),
        id: "gc_gcA_a1",
        source: { kind: "gamechanger" as const, teamId: "gcA", gameId: "a1" },
      },
      blank("b1", "gcB", "B", "A"),
      blank("b2", "gcB", "B", "A"),
      timed(blank("c1", "gcC", "A", "B"), "09:00"),
    ];
    const once = collapseSameGames(day, [u9]).games;
    const twice = collapseSameGames(once, [u9]);
    expect(twice.games).toBe(once);
    // Whichever row holds each game, the rows go together the same way from either order.
    const grouping = (games: ScoutGame[]) =>
      games
        .map((g) =>
          [g.id, ...(g.alsoRows ?? []).map((r) => gcRowId(r.teamId, r.gameId))].sort().join(",")
        )
        .sort();
    expect(grouping(collapseSameGames(day.slice().reverse(), [u9]).games)).toEqual(grouping(once));
  });

  // A score a row had only from another listing of its game is not its own, so it is not kept.
  it("keeps no score on the record of a row whose score was another listing's", () => {
    const holder = timed(row("B", "A", 3, 5, "u9", "gcB"), "09:00");
    const lent = { ...timed(row("A", "B", 5, 3, "u9", "gcA"), "09:00"), scoreFromTwin: true };
    expect(recordOf(holder, lent)).not.toHaveProperty("ownScore");
    expect(recordOf(holder, { ...lent, scoreFromTwin: undefined })).toHaveProperty("ownScore", 5);
  });

  it("keeps two games apart when each holds a schedule-only record of the other's club", () => {
    const out = collapseSameGames(
      [
        timed(row("B", "A", 10, 2, "u9", "gcB"), "21:30", { alsoFrom: ["gcA"] }),
        timed(row("A", "B", 2, 10, "u9", "gcA"), "22:00", { alsoFrom: ["gcB"] }),
      ],
      [u9]
    );
    expect(out.games).toHaveLength(2);
  });

  // Two of one club's ids, each holding a game that took one of the other club's rows: those were
  // two rows of that club's schedule, so two games, however alike the two copies look.
  it("keeps two games apart when both have taken a row off the same third schedule", () => {
    const out = collapseSameGames(
      [
        timed(row("A", "B", 2, 10, "u9", "gcA"), "21:30", { alsoFrom: ["gcB"] }),
        timed({ ...row("A", "B", 2, 10, "u9", "gcA2"), id: "gc_gcA2_1" }, "22:00", {
          alsoFrom: ["gcB"],
        }),
      ],
      [u9]
    );
    expect(out.games).toHaveLength(2);
  });

  it("keeps two games apart when each has already taken a row off both schedules", () => {
    const out = collapseSameGames(
      [
        timed(row("B", "A", 10, 2, "u9", "gcB"), "14:00", {
          alsoFrom: ["gcA"],
          alsoRows: [{ teamId: "gcA", gameId: "slot" }],
        }),
        timed({ ...row("A", "B", 2, 10, "u9", "gcA"), id: "gc_gcA_2" }, "22:00", {
          source: { kind: "gamechanger", teamId: "gcA", gameId: "2" },
          alsoFrom: ["gcB"],
          alsoRows: [{ teamId: "gcB", gameId: "late" }],
        }),
      ],
      [u9]
    );
    expect(out.games).toHaveLength(2);
  });
});

describe("mergeScoutTeams", () => {
  const fall = link("gcFall", "u9", { season: "fall", seasonYear: 2026 });
  const spring = link("gcSpring", "u9", { season: "spring", seasonYear: 2027 });
  const teams: ScoutTeam[] = [
    { ...team("A", "Aces"), state: "KY", gcTeams: [fall] },
    { ...team("B", "Aces Spring"), city: "Georgetown", gcTeams: [spring, fall] },
    team("C", "Cubs"),
  ];

  it("keeps the survivor's id and name, repoints the games and unions the links by id", () => {
    const games = [game("B", "C", 4, 9, "u9"), game("A", "C", 3, 2, "u9")];
    const out = mergeScoutTeams("B", "A", teams, games, []);

    expect(out.teams.map((t) => t.id)).toEqual(["A", "C"]);
    const survivor = out.teams.find((t) => t.id === "A")!;
    expect(survivor.name).toBe("Aces");
    expect(survivor.gcTeams?.map((l) => l.teamId)).toEqual(["gcFall", "gcSpring"]);
    expect(out.games[0]?.teamAId).toBe("A");
    // The untouched game keeps its identity.
    expect(out.games[1]).toBe(games[1]);
    expect(out.droppedGames).toBe(0);
  });

  const filed = (
    teamAId: string,
    teamBId: string,
    teamAScore: number | undefined,
    teamBScore: number | undefined,
    source: { teamId: string; gameId: string },
    ageGroupId = "u9"
  ): ScoutGame => ({
    ...game(teamAId, teamBId, teamAScore, teamBScore, ageGroupId),
    id: `gc_${source.teamId}_${source.gameId}`,
    date: "2026-09-11",
    source: { kind: "gamechanger", ...source },
  });

  it("takes the rows claimed from the team folded away along to the one it folds into", () => {
    // The Cubs' copy holds a row of another schedule's filed against "Aces Spring" by name and
    // claimed (`FoldedRow.filedAgainst`): folded into the Aces, that row goes back to the Aces.
    const claimed = {
      teamId: "gcOther",
      gameId: "o1",
      ownScore: 2,
      opponentScore: 4,
      onSideB: true as const,
    };
    const games: ScoutGame[] = [
      {
        ...filed("C", "D", 4, 2, { teamId: "gcCubs", gameId: "c1" }),
        alsoFrom: ["gcOther"],
        alsoRows: [
          { ...claimed, filedAgainst: "B", filedLevel: 10 },
          { ...claimed, gameId: "o2", filedAgainst: "C" },
        ],
      },
    ];
    const out = mergeScoutTeams("B", "A", [...teams, team("D", "Dukes")], games, []);
    expect(out.games[0]?.alsoRows).toEqual([
      { ...claimed, filedAgainst: "A", filedLevel: 10 },
      { ...claimed, gameId: "o2", filedAgainst: "C" },
    ]);
  });

  it("makes one row of the game both halves filed against the same opponent", () => {
    // Fall id and Spring id each pulled their own schedule; both had the 3-2 over the Cubs.
    const games = [
      filed("A", "C", 3, 2, { teamId: "gcFall", gameId: "f1" }),
      filed("B", "C", 3, 2, { teamId: "gcSpring", gameId: "s1" }),
    ];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    expect(out.games).toHaveLength(1);
    expect(out.games[0]?.id).toBe("gc_gcFall_f1");
    expect(out.collapsedGames).toBe(1);
    expect(out.droppedGames).toBe(0);
  });

  it("keeps one game each on one club's two ids apart where the results differ", () => {
    // Each of the club's two GameChanger teams lists one game against the Cubs that day, with no
    // start, and the results differ. Two clubs each list every game they play each other, so one
    // game a side is one game; one club's two teams need not list the same games, so this is not
    // read as two scorekeepers, and neither result goes. A row's own club is always its side A, as
    // every game pulled from GameChanger has it.
    const games = [
      filed("A", "C", 3, 2, { teamId: "gcFall", gameId: "f1" }),
      filed("B", "C", 1, 3, { teamId: "gcSpring", gameId: "s1" }),
    ];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    expect(out.games.map((g) => g.id).sort()).toEqual(["gc_gcFall_f1", "gc_gcSpring_s1"]);
    expect(out.collapsedGames).toBe(0);
  });

  it("still reads one game on one club's two ids as one where the results agree", () => {
    const games = [
      filed("A", "C", 3, 2, { teamId: "gcFall", gameId: "f1" }),
      filed("B", "C", 3, 2, { teamId: "gcSpring", gameId: "s1" }),
    ];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    expect(out.games).toHaveLength(1);
    expect(out.games[0]).toMatchObject({ id: "gc_gcFall_f1", teamAScore: 3, teamBScore: 2 });
    expect(out.collapsedGames).toBe(1);
  });

  it("keeps a real doubleheader apart: one schedule lists two games against the club that day", () => {
    const games = [
      filed("A", "C", 3, 2, { teamId: "gcFall", gameId: "f1" }),
      filed("A", "C", 1, 7, { teamId: "gcFall", gameId: "f2" }),
      filed("C", "B", 7, 1, { teamId: "gcSpring", gameId: "s1" }),
    ];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    // The Spring copy is the second game's mirror; the first game stands on its own.
    expect(out.games.map((g) => g.id).sort()).toEqual(["gc_gcFall_f1", "gc_gcFall_f2"]);
    expect(out.collapsedGames).toBe(1);
  });

  it("fills a result from the copy folded in when the kept row had none", () => {
    const games = [
      filed("A", "C", undefined, undefined, { teamId: "gcFall", gameId: "f1" }),
      filed("C", "B", 2, 3, { teamId: "gcSpring", gameId: "s1" }),
    ];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    expect(out.games).toHaveLength(1);
    expect(out.games[0]).toMatchObject({ id: "gc_gcFall_f1", teamAScore: 3, teamBScore: 2 });
  });

  it("never folds two game ids off one schedule, even with the same score", () => {
    const games = [
      filed("A", "C", 3, 2, { teamId: "gcFall", gameId: "f1" }),
      filed("A", "C", 3, 2, { teamId: "gcFall", gameId: "f2" }),
      filed("B", "C", 9, 0, { teamId: "gcSpring", gameId: "s1" }),
    ];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    expect(out.games).toHaveLength(3);
    expect(out.collapsedGames).toBe(0);
  });

  it("fills a blank state or city from the team folded in, never overwriting one", () => {
    const out = mergeScoutTeams("B", "A", teams, [], []);
    const survivor = out.teams.find((t) => t.id === "A")!;
    expect(survivor.state).toBe("KY");
    expect(survivor.city).toBe("Georgetown");

    const reverse = mergeScoutTeams("A", "B", [{ ...teams[1]!, state: "OH" }, teams[0]!], [], []);
    expect(reverse.teams.find((t) => t.id === "B")?.state).toBe("OH");
  });

  it("drops a game between the two teams rather than keeping a self-match", () => {
    const games = [game("A", "B", 4, 9, "u9"), game("B", "C", 1, 0, "u9")];
    const out = mergeScoutTeams("B", "A", teams, games, []);
    expect(out.droppedGames).toBe(1);
    expect(out.games).toHaveLength(1);
    expect(out.games[0]?.teamAId).toBe("A");
  });

  it("carries the legacy 'my team' mark over", () => {
    const out = mergeScoutTeams("B", "C", [...teams.slice(0, 2), team("C", "Cubs", true)], [], []);
    expect(out.teams.find((t) => t.id === "C")?.isMine).toBe(true);
    const other = mergeScoutTeams("C", "A", [teams[0]!, team("C", "Cubs", true)], [], []);
    expect(other.teams.find((t) => t.id === "A")?.isMine).toBe(true);
  });

  it("does nothing for an unknown team or a team merged into itself", () => {
    const games = [game("A", "C", 3, 2, "u9")];
    expect(mergeScoutTeams("Z", "A", teams, games, [])).toEqual({
      teams,
      games,
      droppedGames: 0,
      collapsedGames: 0,
    });
    expect(mergeScoutTeams("A", "Z", teams, games, [])).toEqual({
      teams,
      games,
      droppedGames: 0,
      collapsedGames: 0,
    });
    expect(mergeScoutTeams("A", "A", teams, games, []).teams).toBe(teams);
  });

  it("leaves a survivor with nothing to gain as the same object", () => {
    const out = mergeScoutTeams("C", "A", teams, [], []);
    expect(out.teams.find((t) => t.id === "A")).toBe(teams[0]);
  });

  it("marks each row that named a stand-in folded into a pulled club as naming the club", () => {
    const standIn: ScoutTeam = { ...team("S", "Aces"), nameOnly: true };
    const games: ScoutGame[] = [
      filed("C", "S", 4, 2, { teamId: "gcCubs", gameId: "c1" }),
      // The Dukes' copy, holding a row of their other schedule that faced the stand-in too.
      {
        ...filed("D", "S", 1, 0, { teamId: "gcDukes", gameId: "d1" }),
        alsoFrom: ["gcDukes2"],
        alsoRows: [{ teamId: "gcDukes2", gameId: "d2", ownScore: 1, opponentScore: 0 }],
      },
      {
        ...filed("C", "D", 3, 3, { teamId: "gcCubs", gameId: "c2" }),
        alsoFrom: ["gcDukes"],
        alsoRows: [
          { teamId: "gcDukes", gameId: "d3", ownScore: 3, opponentScore: 3, onSideB: true },
        ],
      },
    ];
    const out = mergeScoutTeams("S", "A", [...teams, standIn, team("D", "Dukes")], games, []);
    expect(out.games[0]).toMatchObject({ teamBId: "A", namedByAvatar: "A" });
    expect(out.games[1]).toMatchObject({ teamBId: "A", namedByAvatar: "A" });
    expect(out.games[1]?.alsoRows?.[0]?.namedByAvatar).toBe("A");
    // A game the stand-in was not in is left as it was.
    expect(out.games[2]).toBe(games[2]);
    // A slot folded into the club is the same word from the user, and so is a team made by hand.
    const slot: ScoutTeam = { ...team("S", "TBD"), placeholder: true };
    const fromSlot = mergeScoutTeams("S", "A", [...teams, slot], games.slice(0, 1), []);
    expect(fromSlot.games[0]?.namedByAvatar).toBe("A");
    const byHand = mergeScoutTeams("S", "A", [...teams, team("S", "Aces")], games.slice(0, 1), []);
    expect(byHand.games[0]?.namedByAvatar).toBe("A");
    // A game entered by hand stands on no schedule's row, so there is no row to mark.
    const entered = mergeScoutTeams(
      "S",
      "A",
      [...teams, standIn],
      [game("C", "S", 1, 2, "u9")],
      []
    );
    expect(entered.games[0]?.teamBId).toBe("A");
    expect(entered.games[0]?.namedByAvatar).toBeUndefined();
  });

  it("marks nothing when the team folded in was pulled, or the survivor was not", () => {
    const games = [filed("C", "B", 4, 2, { teamId: "gcCubs", gameId: "c1" })];
    expect(mergeScoutTeams("B", "A", teams, games, []).games[0]?.namedByAvatar).toBeUndefined();
    const one: ScoutTeam = { ...team("S", "Aces"), nameOnly: true };
    const other: ScoutTeam = { ...team("T", "Aces 2"), nameOnly: true };
    const onOne = [filed("C", "S", 4, 2, { teamId: "gcCubs", gameId: "c1" })];
    const out = mergeScoutTeams("S", "T", [...teams, one, other], onOne, []);
    expect(out.games[0]?.teamBId).toBe("T");
    expect(out.games[0]?.namedByAvatar).toBeUndefined();
  });

  it("is what renameScoutTeam does when the new name is taken", () => {
    const games = [game("B", "C", 4, 9, "u9")];
    const renamed = renameScoutTeam("B", "Aces", teams, games, []);
    const merged = mergeScoutTeams("B", "A", teams, games, []);
    expect(renamed.mergedInto?.id).toBe("A");
    expect(renamed.teams).toEqual(merged.teams);
    expect(renamed.games).toEqual(merged.games);
    // The links came along, which a plain rename-and-delete would have lost.
    expect(renamed.teams.find((t) => t.id === "A")?.gcTeams).toHaveLength(2);
  });
});

describe("unlinkGcTeam", () => {
  const teams: ScoutTeam[] = [
    { ...team("A", "Aces"), gcTeams: [link("gc1", "u9"), link("gc2", "u10")] },
    { ...team("B", "Bears"), gcTeams: [link("gc3", "u9")] },
  ];

  it("removes one link and leaves the rest", () => {
    const out = unlinkGcTeam("A", "gc1", teams);
    expect(out.find((t) => t.id === "A")?.gcTeams?.map((l) => l.teamId)).toEqual(["gc2"]);
    expect(out.find((t) => t.id === "B")).toBe(teams[1]);
  });

  it("leaves a plain name-only team when the last link comes off", () => {
    const out = unlinkGcTeam("B", "gc3", teams);
    expect(out.find((t) => t.id === "B")).toEqual({ id: "B", name: "Bears" });
    expect("gcTeams" in out.find((t) => t.id === "B")!).toBe(false);
  });

  it("changes nothing when the team does not carry that id", () => {
    const out = unlinkGcTeam("A", "gc3", teams);
    expect(out[0]).toBe(teams[0]);
    expect(out[1]).toBe(teams[1]);
  });
});

describe("createScoutTeam", () => {
  it("creates a team without matching an existing one by name", () => {
    const first = createScoutTeam("Yankees", []);
    const second = createScoutTeam("Yankees", first.teams);
    expect(second.teams).toHaveLength(2);
    expect(second.teamId).not.toBe(first.teamId);
    expect(second.team.name).toBe("Yankees");
  });

  it("mints ids the way resolveOrCreateTeam does", () => {
    const resolved = resolveOrCreateTeam("Thunder Hawks", []);
    const created = createScoutTeam("Thunder Hawks", []);
    expect(created.teamId).toBe(resolved.teamId);
    expect(created.teamId.startsWith("S-")).toBe(true);
  });

  it("strips the age label and applies extras, but never the id or name", () => {
    const { team: created } = createScoutTeam("NV Stars 9u Scout", [], {
      id: "hijack",
      name: "Other",
      state: "KY",
      city: "Georgetown",
      gcTeams: [link("gc1", "u9")],
    });
    expect(created.name).toBe("NV Stars Scout");
    expect(created.id).not.toBe("hijack");
    expect(created.state).toBe("KY");
    expect(created.city).toBe("Georgetown");
    expect(created.gcTeams).toHaveLength(1);
  });

  it("adds no key for an extra that is undefined", () => {
    const { team: created } = createScoutTeam("Aces", [], { state: undefined, city: undefined });
    expect(created).toEqual({ id: created.id, name: "Aces" });
    expect("state" in created).toBe(false);
  });
});

describe("teamsInRankingPool / teamRecordInPool", () => {
  const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs"), team("D", "Ducks")];
  const games = [
    game("A", "B", 5, 3, "u9"),
    withLevels(game("A", "C", 2, 6, "u10"), { a: 9 }),
    game("C", "D", undefined, undefined, "u10"),
    game("A", "D", 8, 1, "u9next"),
  ];

  it("lists every team with a counted game anywhere in the pool", () => {
    expect(
      teamsInRankingPool("u9", teams, games, pool)
        .map((t) => t.id)
        .sort()
    ).toEqual(["A", "B", "C"]);
    // teamsInAgeGroup keeps its narrower meaning.
    expect(
      teamsInAgeGroup("u9", teams, games)
        .map((t) => t.id)
        .sort()
    ).toEqual(["A", "B"]);
  });

  // Both clubs' schedules claim the win: each club's record is its own schedule's.
  it("counts each side's record by its own schedule where the two disagree", () => {
    const disputed = [
      { ...game("A", "B", 5, 4, "u9"), reportedByB: { teamAScore: 4, teamBScore: 5 } },
    ];
    expect(teamRecordInPool("A", "u9", disputed, pool)).toMatchObject({ wins: 1, losses: 0 });
    expect(teamRecordInPool("B", "u9", disputed, pool)).toMatchObject({ wins: 1, losses: 0 });
  });

  it("drops the other schedule's score when a score is typed in for both", () => {
    const disputed = {
      ...game("A", "B", 5, 4, "u9"),
      reportedByB: { teamAScore: 4, teamBScore: 5 },
    };
    expect(withoutReportedByB(disputed)).not.toHaveProperty("reportedByB");
    const plain = game("A", "B", 5, 4, "u9");
    expect(withoutReportedByB(plain)).toBe(plain);
  });

  it("counts a team's record across the pool, cross-age games included", () => {
    expect(teamRecordInPool("A", "u9", games, pool)).toEqual({
      wins: 1,
      losses: 1,
      ties: 0,
      games: 2,
      crossAgeGames: 1,
      outsideWindow: 0,
    });
    expect(teamRecordInPool("C", "u10", games, pool)).toEqual({
      wins: 1,
      losses: 0,
      ties: 0,
      games: 1,
      crossAgeGames: 1,
      outsideWindow: 0,
    });
    expect(teamRecordInPool("A", "u9next", games, pool).games).toBe(1);
  });
});

/**
 * The record in the detail panel and the record in the ranking row are the same claim about the
 * same club, and they were counted over different sets of games: the row over what the fit read,
 * the panel over everything in the pool. So a board showing the autumn sat above a panel showing
 * the whole year, and even the whole-year board disagreed, because a game dated outside the squad
 * year — last year's squad, still filed under this year's id — is out of the fit and was in the
 * panel's count.
 */
/**
 * You cannot score a game early. A pull brings back rows carrying a score on a day still to come —
 * a schedule somebody filled in ahead, or a club that exists only on paper — and "played" used to
 * mean nothing more than "both scores are numbers". One 20-0 dated eight months out took a club's
 * rating from 0.29 to 2.61 and went on doing it until somebody found it in Pool Health.
 *
 * The clock is pinned for this file to the last day of squad year 2027, so "ahead" here means
 * after 31 July 2027.
 */
describe("a game on a day that has not happened", () => {
  const dated: AgeGroup[] = [
    { id: "g10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
  ];
  const clubs = [team("A", "Aces"), team("B", "Bears")];
  const on = (id: string, aScore: number, bScore: number, date: string) => ({
    ...game("A", "B", aScore, bScore, "g10"),
    id,
    date,
  });
  const real = on("real", 3, 2, "2027-04-11");

  it("does not count towards the rating", () => {
    const ahead = on("ahead", 20, 0, "2027-09-01");

    expect(countsTowardRating(real)).toBe(true);
    expect(countsTowardRating(ahead)).toBe(false);
  });

  it("leaves the rating exactly where the games that happened put it", () => {
    const alone = buildTeamRankings("g10", clubs, [real], undefined, dated);
    const withGhost = buildTeamRankings(
      "g10",
      clubs,
      [real, on("ahead", 20, 0, "2027-09-01")],
      undefined,
      dated
    );
    const aces = (rows: ReturnType<typeof buildTeamRankings>) =>
      rows.find((row) => row.teamId === "A");

    expect(aces(withGhost)?.rating).toBe(aces(alone)?.rating);
    expect(aces(withGhost)?.record).toBe("1-0");
    expect(aces(withGhost)?.games).toBe(1);
  });

  it("counts a nil-nil that has been played, and not one that has not", () => {
    // A scoreless game is still a game once its day is behind us; ahead of it, it is a fixture.
    expect(countsTowardRating(on("nil-past", 0, 0, "2027-04-11"))).toBe(true);
    expect(countsTowardRating(on("nil-ahead", 0, 0, "2027-09-01"))).toBe(false);
  });

  it("still counts a game the league itself wrote, which carries no year to judge", () => {
    /*
     * League Standings mirrors its own fixtures into the pool under its own "M/D". There is no
     * year in that to compare, and reading it as text put every April-to-September fixture in the
     * future because "4" sorts after "2".
     */
    expect(countsTowardRating(on("league", 7, 3, "4/12"))).toBe(true);
  });
});

describe("the detail panel's record against the row's", () => {
  const dated: AgeGroup[] = [
    { id: "g10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
  ];
  const clubs = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
  const on = (id: string, a: string, b: string, aScore: number, bScore: number, date: string) => ({
    ...game(a, b, aScore, bScore, "g10"),
    id,
    date,
  });
  // Two in the autumn of squad year 2027, one in its spring, and one from the year before.
  const season = [
    on("f1", "A", "B", 6, 2, "2026-09-12"),
    on("f2", "A", "C", 5, 4, "2026-10-03"),
    on("s1", "A", "B", 1, 9, "2027-04-11"),
    on("old", "A", "C", 9, 0, "2025-05-02"),
  ];

  const rowFor = (segment?: "fall" | "spring") =>
    buildTeamRankings("g10", clubs, season, undefined, dated, segment).find(
      (r) => r.teamId === "A"
    );

  it.each([
    ["the whole year", undefined, "2-1", 3, 1],
    ["the autumn", "fall" as const, "2-0", 2, 2],
    ["the spring", "spring" as const, "0-1", 1, 3],
  ])("reads the same as the row over %s", (_label, segment, record, games, left) => {
    const panel = teamRecordInPool("A", "g10", season, dated, segment);

    expect(rowFor(segment)?.record).toBe(record);
    expect(`${panel.wins}-${panel.losses}${panel.ties ? `-${panel.ties}` : ""}`).toBe(record);
    expect(panel.games).toBe(games);
    expect(rowFor(segment)?.games).toBe(games);
    // And it says how many it left out, so a list longer than the record is accounted for.
    expect(panel.outsideWindow).toBe(left);
  });

  it("calls a game in the window counted and one outside it not", () => {
    const fall = season.map((g) => countedInWindow(g, dated, "fall"));
    expect(fall).toEqual([true, true, false, false]);
    expect(season.map((g) => countedInWindow(g, dated))).toEqual([true, true, true, false]);
  });
});

describe("buildTeamRankings with a season-year pool", () => {
  const rowsById = (rows: ReturnType<typeof buildTeamRankings>) =>
    new Map(rows.map((row) => [row.teamId, row]));

  it("rates two groups of one year together", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [
      game("A", "B", 6, 3, "u9"),
      // B, a 9U, beat a 10U on the 10U page.
      withLevels(game("B", "C", 5, 2, "u10"), { a: 9 }),
    ];
    const pooled = rowsById(buildTeamRankings("u9", teams, games, undefined, pool));
    const alone = rowsById(buildTeamRankings("u9", teams, games));

    expect([...pooled.keys()].sort()).toEqual(["A", "B"]);
    expect(pooled.get("B")!.rating).toBeGreaterThan(alone.get("B")!.rating);
    expect(pooled.get("B")!.record).toBe("1-1");
    expect(pooled.get("B")!.games).toBe(2);
    expect(pooled.get("B")!.crossAgeGames).toBe(1);
    expect(pooled.get("A")!.crossAgeGames).toBe(0);
    expect(pooled.get("A")!.ageLevel).toBe(9);
  });

  it("lists a team on the page of its home level, not where its games are filed", () => {
    const teams = [
      team("A", "Aces"),
      team("B", "Bears"),
      { ...team("C", "Cubs"), gcTeams: [link("gcC", "u10", { season: "fall", seasonYear: 2026 })] },
    ];
    // C played down in the 9U group and nothing is filed under its own page.
    const games = [game("A", "B", 6, 3, "u9"), game("C", "A", 9, 2, "u9")];

    const nine = buildTeamRankings("u9", teams, games, undefined, pool);
    expect(nine.map((row) => row.teamId).sort()).toEqual(["A", "B"]);
    // C is still a node: A's rating reflects the loss to it.
    const aloneA = buildTeamRankings("u9", teams, [games[0]!]).find((r) => r.teamId === "A")!;
    expect(nine.find((r) => r.teamId === "A")!.rating).not.toBeCloseTo(aloneA.rating, 6);

    const ten = buildTeamRankings("u10", teams, games, undefined, pool);
    expect(ten.map((row) => row.teamId)).toEqual(["C"]);
    expect(ten[0]!.ageLevel).toBe(10);
    expect(ten[0]!.fromGameChanger).toBe(true);
    expect(ten[0]!.record).toBe("1-0");
  });

  it("returns no table for an 8U page, whose games still count as evidence", () => {
    expect(isRankedAgeLevel(8)).toBe(false);
    expect(isRankedAgeLevel(MIN_RANKED_AGE_LEVEL)).toBe(true);
    const teams = [team("A", "Aces"), team("B", "Bears"), team("E", "Eights")];
    const games = [
      game("A", "B", 4, 3, "u9"),
      // A 9U playing down against an 8U, filed on the 8U page.
      withLevels(game("A", "E", 10, 2, "u8"), { a: 9 }),
    ];
    expect(buildTeamRankings("u8", teams, games, undefined, pool)).toEqual([]);
    expect(
      teamsInRankingPool("u8", teams, games, pool)
        .map((t) => t.id)
        .sort()
    ).toEqual(["A", "B", "E"]);

    const nine = rowsById(buildTeamRankings("u9", teams, games, undefined, pool));
    expect([...nine.keys()].sort()).toEqual(["A", "B"]);
    expect(nine.get("A")!.record).toBe("2-0");
    expect(nine.get("A")!.crossAgeGames).toBe(1);
  });

  it("credits playing up in strength of schedule and debits playing down", () => {
    const teams = [team("A", "Aces"), team("C", "Cubs"), team("D", "Ducks")];
    const games = [
      // Two evenly matched 10Us.
      game("C", "D", 4, 4, "u10"),
      game("D", "C", 3, 3, "u10"),
      // A 9U loses to one of them by the four runs a year of age is expected to be worth between
      // 9U and 10U (`AGE_STEP_RUNS`).
      withLevels(game("A", "C", 3, 7, "u10"), { a: 9 }),
    ];
    const nine = buildTeamRankings("u9", teams, games, undefined, pool);
    const ten = rowsById(buildTeamRankings("u10", teams, games, undefined, pool));

    expect(nine.map((row) => row.teamId)).toEqual(["A"]);
    const a = nine[0]!;
    /*
     * `pointRating` throughout this one, not `rating`. What is under test is what the fit believes
     * about a cross-age game; `rating` is that belief less a standard error for how thin it is, and
     * a side with one game is discounted hard enough to swamp the effect being measured.
     */
    // Losing by the expected margin is playing even, not losing: it is rated about level with the
    // side it lost to, each from where it started.
    expect(Math.abs(a.pointRating - ten.get("C")!.pointRating)).toBeLessThan(0.5);
    expect(a.strengthOfSchedule).toBeGreaterThan(1);
    expect(a.record).toBe("0-1");
    expect(a.sosRank).toBe(1);

    // From C's seat the 9U was worth about two runs less than its rating.
    expect(ten.get("C")!.strengthOfSchedule).toBeLessThan(0);
    expect(ten.get("C")!.strengthOfSchedule).toBeLessThan(ten.get("D")!.strengthOfSchedule);
    expect(ten.get("C")!.crossAgeGames).toBe(1);
    expect(ten.get("D")!.crossAgeGames).toBe(0);

    // The same loss read as a same-level game would have counted against A.
    const flat = buildTeamRankings("u10", teams, [
      games[0]!,
      games[1]!,
      game("A", "C", 3, 5, "u10"),
    ]);
    expect(flat.find((row) => row.teamId === "A")!.pointRating).toBeLessThan(-0.5);
  });

  it("skips a game whose team is not in the roster", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    const games = [game("A", "B", 6, 3, "u9"), game("A", "Z", 0, 9, "u9")];
    const rows = buildTeamRankings("u9", teams, games, undefined, pool);
    expect(rows.map((row) => row.teamId).sort()).toEqual(["A", "B"]);
    expect(rows.find((row) => row.teamId === "A")!.games).toBe(1);
    expect(rows.find((row) => row.teamId === "A")!.record).toBe("1-0");
  });

  it("lists only teams with a counted game in the pool", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [game("A", "B", 6, 3, "u9"), game("A", "C", undefined, undefined, "u9")];
    expect(
      buildTeamRankings("u9", teams, games, undefined, pool)
        .map((row) => row.teamId)
        .sort()
    ).toEqual(["A", "B"]);
  });

  it("keeps a team of unknown level on the page its games are filed under", () => {
    const teams = [team("A", "Aces"), team("B", "Bears")];
    // Filed under a legacy group with no level: nothing says what level anyone is.
    const games = [game("A", "B", 6, 3, "old")];
    const rows = buildTeamRankings("old", teams, games, undefined, pool);
    expect(rows.map((row) => row.teamId).sort()).toEqual(["A", "B"]);
    rows.forEach((row) => expect(row.ageLevel).toBeUndefined());
  });

  it("agrees with the single-group ranking when the pool is one group with no cross-age games", () => {
    const teams = [team("A", "Aces"), team("B", "Bears"), team("C", "Cubs")];
    const games = [
      game("A", "B", 10, 2, "u9next"),
      game("A", "C", 8, 1, "u9next"),
      game("B", "C", 4, 4, "u9next"),
    ];
    const pooled = buildTeamRankings("u9next", teams, games, undefined, pool);
    const alone = buildTeamRankings("u9next", teams, games);
    expect(pooled.map((row) => row.teamId)).toEqual(alone.map((row) => row.teamId));
    pooled.forEach((row, index) => {
      expect(row.rating).toBeCloseTo(alone[index]!.rating, 8);
      expect(row.strengthOfSchedule).toBeCloseTo(alone[index]!.strengthOfSchedule, 8);
      expect(row.record).toBe(alone[index]!.record);
      expect(row.sosRank).toBe(alone[index]!.sosRank);
    });
  });

  it("flags the page's own team the same way", () => {
    const teams = [team("A", "Aces", true), team("B", "Bears")];
    const games = [game("A", "B", 6, 3, "u9")];
    const rows = buildTeamRankings("u9", teams, games, "B", pool);
    expect(rows.filter((row) => row.isMine).map((row) => row.teamId)).toEqual(["B"]);
  });
});

describe("buildTeamRankings without ageGroups", () => {
  it("is the single-group ranking, with the new fields defaulted", () => {
    const teams = [team("A", "Aces"), { ...team("B", "Bears"), gcTeams: [link("gcB", "ag1")] }];
    // A recorded level makes no difference without age groups: nothing pools, nothing gaps.
    const games = [withLevels(game("A", "B", 6, 3, "ag1"), { b: 8 })];
    const rows = buildTeamRankings("ag1", teams, games);
    const byId = new Map(rows.map((row) => [row.teamId, row]));
    expect(byId.get("A")!.crossAgeGames).toBe(0);
    expect(byId.get("A")!.fromGameChanger).toBe(false);
    expect(byId.get("B")!.fromGameChanger).toBe(true);
    expect(byId.get("A")!.ageLevel).toBeUndefined();
    // Two clubs that only met each other are one closed league, too small to split: both start
    // at the closed level, with no games outside it, and sit either side of it.
    expect(byId.get("A")!.outsideGames).toBe(0);
    expect(byId.get("A")!.levelPrior).toBe(CLOSED_START_RUNS);
    expect(byId.get("A")!.levelPrior).toBe(byId.get("B")!.levelPrior);
    expect(byId.get("A")!.rating - byId.get("A")!.levelPrior!).toBeCloseTo(
      -(byId.get("B")!.rating - byId.get("B")!.levelPrior!),
      10
    );
  });
});

describe("teamNameSuggestions with a pool", () => {
  it("offers a team pulled onto this page before it has played anyone here", () => {
    const teams = [
      team("A", "Aces"),
      { ...team("B", "Bears"), gcTeams: [link("gcB", "u9", { season: "fall", seasonYear: 2026 })] },
      { ...team("C", "Cubs"), gcTeams: [link("gcC", "u10", { season: "fall", seasonYear: 2026 })] },
    ];
    const games = [game("A", "D", 5, 2, "u9")];
    expect(
      teamNameSuggestions("u9", pool, teams, games)
        .map((t) => t.id)
        .sort()
    ).toEqual(["A", "B"]);
    expect(teamNameSuggestions("u10", pool, teams, games).map((t) => t.id)).toEqual(["C"]);
  });

  it("does not offer a team from another season year", () => {
    const teams = [{ ...team("B", "Bears"), gcTeams: [link("gcB", "u9next")] }];
    expect(teamNameSuggestions("u9", pool, teams, [])).toEqual([]);
  });
});

describe("scout ids minted for league teams depend on what came first", () => {
  const finalLog = (away: number, home: number) => ({
    awayRuns: String(away),
    awayHits: "0",
    awayK: "0",
    homeRuns: String(home),
    homeHits: "0",
    homeK: "0",
    innings: "6",
    isFinal: true,
  });

  const nineU: LeagueSeasonSnapshot = {
    seasonId: "s9",
    teams: [
      { id: "L1", name: "Lexington Legends" },
      { id: "L2", name: "Owensboro Oilers" },
    ],
    matchups: [{ id: "m1", date: "2027-04-01", away: "L1", home: "L2" }],
    logs: { m1: finalLog(7, 3) },
  };

  const tenU: LeagueSeasonSnapshot = {
    seasonId: "s10",
    teams: [
      { id: "X1", name: "Lexington Lions" },
      { id: "X2", name: "Paducah Pirates" },
    ],
    matchups: [{ id: "n1", date: "2027-04-02", away: "X1", home: "X2" }],
    logs: { n1: finalLog(4, 1) },
  };

  const idOf = (name: string, teams: ScoutTeam[]) => teams.find((t) => t.name === name)?.id;

  /**
   * `mintScoutTeamId` breaks a name collision by counting, so which club gets the plain id is
   * decided by which one was derived first. This is the property that makes a second derivation
   * pass over a different set of age groups dangerous: it produces a whole second set of ids for
   * the same clubs, and a row carrying one set cannot be looked up in the other.
   */
  it("gives the same club a different id when another club is derived ahead of it", () => {
    const nineFirst = deriveLeagueScoutGames("g9", [nineU], []);
    const bothFromTen = deriveLeagueScoutGames(
      "g9",
      [nineU],
      deriveLeagueScoutGames("g10", [tenU], []).teams
    );

    expect(idOf("Lexington Legends", nineFirst.teams)).toBe("S-LEXI");
    expect(idOf("Lexington Legends", bothFromTen.teams)).toBe("S-LEXI2");
    // Same club, same name, two different ids — so a view must derive once and filter, never
    // derive twice over different sets of groups.
    expect(idOf("Lexington Legends", nineFirst.teams)).not.toBe(
      idOf("Lexington Legends", bothFromTen.teams)
    );
  });

  it("leaves an already stored team on the id it was saved with", () => {
    const stored: ScoutTeam[] = [{ id: "S-LEXI", name: "Lexington Legends" }];
    // The 10U season is walked first, so without the stored roster the Lions would take S-LEXI.
    const afterTen = deriveLeagueScoutGames("g10", [tenU], stored).teams;
    const afterNine = deriveLeagueScoutGames("g9", [nineU], afterTen).teams;

    expect(idOf("Lexington Legends", afterNine)).toBe("S-LEXI");
    expect(idOf("Lexington Lions", afterNine)).toBe("S-LEXI2");
  });
});

describe("what counts as a placeholder", () => {
  it("catches the shape GameChanger actually writes", () => {
    // A bracket slot arrives with the date and kick-off appended, so every one is a different
    // string — which is how a season of them ended up in the rankings as a row apiece.
    expect(isPlaceholderName("TBD- 08/04/26, 5:00 PM")).toBe(true);
    expect(isPlaceholderName("TBD- 08/30/26, 10:45 AM")).toBe(true);
    expect(isPlaceholderName("TBA 9/1")).toBe(true);
    expect(isPlaceholderName("T.B.D.")).toBe(true);
    expect(isPlaceholderName("TBD")).toBe(true);
  });

  it("still leaves real clubs alone", () => {
    expect(isPlaceholderName("Trash Pandas Baseball Club")).toBe(false);
    expect(isPlaceholderName("Tigers")).toBe(false);
    // "Bye" and "Team" are matched exactly and never as a prefix, since a club can begin with one.
    expect(isPlaceholderName("Byers Bulldogs")).toBe(false);
    expect(isPlaceholderName("Team Elite Premier")).toBe(false);
  });
});

describe("placeholders are slots, not teams", () => {
  const slotTeams = (names: string[]): { teams: ScoutTeam[]; ids: string[] } => {
    let teams: ScoutTeam[] = [];
    const ids: string[] = [];
    names.forEach((name) => {
      const made = resolveOrCreateTeam(name, teams);
      teams = made.teams;
      ids.push(made.teamId);
    });
    return { teams, ids };
  };

  it("never folds two placeholders into one team", () => {
    // The whole point: one shared "TBD" would be an opponent that unrelated teams had all played.
    const { teams, ids } = slotTeams(["TBD", "TBD", "Winner of Game 3"]);
    expect(new Set(ids).size).toBe(3);
    expect(teams).toHaveLength(3);
    expect(teams.every((team) => team.placeholder)).toBe(true);
  });

  it("still matches real names to the team already there", () => {
    const { ids } = slotTeams(["Aces", "Aces"]);
    expect(ids[0]).toBe(ids[1]);
  });

  it("keeps a real name off a slot that happens to be near it", () => {
    let teams: ScoutTeam[] = [];
    const slot = resolveOrCreateTeam("TBD", teams);
    teams = slot.teams;
    const real = resolveOrCreateTeam("Aces", teams);
    expect(real.teamId).not.toBe(slot.teamId);
  });

  it("does not rank a slot, but counts the game for the team that played it", () => {
    const groups: AgeGroup[] = [
      { id: "ag1", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: [] },
    ];
    let teams: ScoutTeam[] = [team("A", "Aces"), team("B", "Bears")];
    const slotA = resolveOrCreateTeam("TBD", teams);
    teams = slotA.teams;
    const slotB = resolveOrCreateTeam("TBD", teams);
    teams = slotB.teams;

    const games = [
      game("A", "B", 6, 2, "ag1"),
      game("A", slotA.teamId, 9, 1, "ag1"),
      game("B", slotB.teamId, 1, 7, "ag1"),
    ];
    const rows = buildTeamRankings("ag1", teams, games, undefined, groups);

    // Only the two real clubs are listed.
    expect(rows.map((row) => row.teamName).sort()).toEqual(["Aces", "Bears"]);
    // And the game against the slot is in the record, not discarded.
    const aces = rows.find((row) => row.teamName === "Aces")!;
    expect(aces.record).toBe("2-0");
    expect(aces.games).toBe(2);
    const bears = rows.find((row) => row.teamName === "Bears")!;
    expect(bears.record).toBe("0-2");
  });

  it("does not let two slots carry a comparison between the teams that played them", () => {
    const groups: AgeGroup[] = [
      { id: "ag1", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: [] },
    ];
    let teams: ScoutTeam[] = [team("A", "Aces"), team("B", "Bears")];
    const slotA = resolveOrCreateTeam("TBD", teams);
    teams = slotA.teams;
    const slotB = resolveOrCreateTeam("TBD", teams);
    teams = slotB.teams;

    // Aces thrash their slot; Bears are thrashed by theirs. Nothing here says Aces beat Bears,
    // because the two slots are different unknown clubs.
    const rows = buildTeamRankings(
      "ag1",
      teams,
      [game("A", slotA.teamId, 8, 0, "ag1"), game(slotB.teamId, "B", 8, 0, "ag1")],
      undefined,
      groups
    );
    const aces = rows.find((row) => row.teamName === "Aces")!;
    const bears = rows.find((row) => row.teamName === "Bears")!;
    // Each is judged on its own game, so neither has met the other even indirectly: their
    // strengths of schedule are the mirror image rather than a chain through one shared opponent,
    // each about where its own piece of the schedule started.
    expect(aces.strengthOfSchedule - aces.levelPrior!).toBeCloseTo(
      -(bears.strengthOfSchedule - bears.levelPrior!),
      10
    );
  });

  it("keeps a slot out of the names offered when logging a game", () => {
    const groups: AgeGroup[] = [
      { id: "ag1", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: [] },
    ];
    let teams: ScoutTeam[] = [team("A", "Aces")];
    const slot = resolveOrCreateTeam("TBD", teams);
    teams = slot.teams;
    const names = teamNameSuggestions("ag1", groups, teams, [
      game("A", slot.teamId, 5, 4, "ag1"),
    ]).map((entry) => entry.name);
    expect(names).toContain("Aces");
    expect(names).not.toContain("TBD");
  });
});
