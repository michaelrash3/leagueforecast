import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mulberry32 } from "../../../scripts/poolFixture";
import {
  buildTeamRankings,
  deriveLeagueScoutGames,
  opponentWeb,
  teamHomeAgeLevel,
  WEB_SAMPLE,
  type AgeGroup,
  type ScoutGame,
  type ScoutTeam,
} from "../teamRankings";
import { clubsInFitOrder, gamesInFitOrder } from "../teamRankings/fitOrder";

/*
 * The order a fit reads its clubs and games in (`teamRankings/fitOrder.ts`), and the three other
 * places a board turned on the order a pool is stored in: the sample a web's typical is read from,
 * the club of a name a league team is carried onto, and a club's home level where it has played
 * two levels as often. The boards themselves are held in `live/__tests__/boardOrder.test.ts`.
 */

const shuffled = <T>(items: readonly T[], seed: number): T[] => {
  const random = mulberry32(seed);
  const out = items.slice();
  for (let at = out.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    [out[at], out[other]] = [out[other]!, out[at]!];
  }
  return out;
};

const game = (id: string, a: string, b: string, more: Partial<ScoutGame> = {}): ScoutGame => ({
  id,
  teamAId: a,
  teamBId: b,
  ageGroupId: "g",
  teamAScore: 5,
  teamBScore: 3,
  date: "2026-10-01",
  ...more,
});

describe("the order a fit reads in", () => {
  it("puts the clubs by id, by code unit, and leaves the roster as it was", () => {
    const roster: ScoutTeam[] = ["b", "a", "Z", "a1", "é"].map((id) => ({ id, name: id }));
    expect(clubsInFitOrder(roster).map((club) => club.id)).toEqual(["Z", "a", "a1", "b", "é"]);
    expect(roster.map((club) => club.id)).toEqual(["b", "a", "Z", "a1", "é"]);
  });

  it("puts the games by their two clubs, then by what the fit reads of each, then by id", () => {
    const rated = [
      { game: game("g9", "b", "a"), ageGap: 0 },
      { game: game("g8", "a", "b", { date: "2026-10-02" }), ageGap: 0 },
      // The same two clubs on the same day: the smaller margin first, then the smaller age gap.
      // Neither arm is one the arms after it would stand in for. The wider margin is on a game
      // of no gap, so with the margins' arm out g7 comes before g5, the game of a gap; and the gap
      // is on the lower id of its two, so with the gaps' arm out g5 comes before g6 (both tried on
      // 28 December 2026). Until then the gap was on the higher id, where the ids alone put the
      // two right and the gaps' arm could be deleted with every test still passing.
      { game: game("g7", "a", "b", { teamAScore: 9 }), ageGap: 0 },
      { game: game("g6", "a", "b"), ageGap: 0 },
      { game: game("g5", "a", "b"), ageGap: 1 },
      // Nothing the fit reads tells these two apart, so their ids do.
      { game: game("g4", "a", "c"), ageGap: 0 },
      { game: game("g3", "a", "c"), ageGap: 0 },
      // Nor these, which are one id filed on two pages, so their pages do.
      { game: game("gA", "b", "c", { ageGroupId: "h" }), ageGap: 0 },
      { game: game("gA", "b", "c", { ageGroupId: "f" }), ageGap: 0 },
      // A day left off goes before any day; a side that is no club of the fit after every club,
      // by its id, on either side.
      { game: game("g2", "a", "b", { date: undefined }), ageGap: 0 },
      { game: game("g1", "x", "a"), ageGap: 0 },
      { game: game("gB", "w", "a"), ageGap: 0 },
      { game: game("g0", "a", "y"), ageGap: 0 },
      { game: game("gC", "a", "v"), ageGap: 0 },
    ];
    const order = [
      ...["g2", "g6", "g5", "g7", "g8", "g3", "g4", "gC", "g0", "g9"],
      ...["gA@f", "gA@h", "gB", "g1"],
    ];
    const named = ({ game: { id, ageGroupId } }: (typeof rated)[number]) =>
      ageGroupId === "g" ? id : `${id}@${ageGroupId}`;
    for (const seed of [1, 2, 3, 4]) {
      const sorted = gamesInFitOrder(shuffled(rated, seed), ["a", "b", "c"]);
      expect(sorted.map(named)).toEqual(order);
      // The very rows, not copies of them.
      sorted.forEach((row) => expect(rated).toContain(row));
    }
  });
});

/*
 * The table of one page built without the pages (`buildTeamRankings` with no `ageGroups`) sorts
 * its clubs and games itself, apart from a year's fit. No caller in the app makes that call, every
 * one passes the pages, so no board can show it wrong and the boards' own test cannot see it:
 * with both of its sorts undone every other test here and in `boardOrder.test.ts` passed. This
 * one fails with either undone (tried on 28 December 2026).
 */
describe("a table of one page, built without the pages", () => {
  // The call takes no day and reads the clock for which games have been played.
  beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-15T12:00:00"));
  });
  afterAll(() => vi.useRealTimers());

  it("is the same, to the last digit, from the same clubs and games in another order", () => {
    // Forty clubs in leagues of eight that mostly play their own, so there are leagues for the
    // walk to find and sums long enough for their order to show.
    const random = mulberry32(11);
    const pick = (below: number) => Math.floor(random() * below);
    const teams: ScoutTeam[] = Array.from({ length: 40 }, (_, at) => ({
      id: `c${String(at).padStart(2, "0")}`,
      name: `Club ${at}`,
    }));
    const games = Array.from({ length: 240 }, (_, at) => {
      const a = pick(40);
      const ownLeague = a - (a % 8) + (((a % 8) + 1 + pick(7)) % 8);
      const b = random() < 0.85 ? ownLeague : (a + 1 + pick(39)) % 40;
      return game(`p${at}`, teams[a]!.id, teams[b]!.id, {
        teamAScore: pick(13),
        teamBScore: pick(13),
        date: `2026-10-${String(1 + pick(28)).padStart(2, "0")}`,
      });
    });
    const rows = buildTeamRankings("g", teams, games);
    expect(rows).toHaveLength(40);
    for (const seed of [1, 2, 3]) {
      expect(
        buildTeamRankings("g", shuffled(teams, seed), games),
        `the roster, seed ${seed}`
      ).toStrictEqual(rows);
      expect(
        buildTeamRankings("g", teams, shuffled(games, seed)),
        `the games, seed ${seed}`
      ).toStrictEqual(rows);
    }
  });
});

describe("a web's typical, read off a sample", () => {
  it("is the same from the same games in another order", () => {
    // Closed leagues of 2 to 140 clubs, a hub and the clubs that play it, so a club's web reaches
    // its league's size less one: 9,869 clubs, more than the sample, reaching 1 to 139.
    const pairs: Array<[string, string]> = [];
    for (let size = 2; size <= 140; size += 1) {
      for (let at = 1; at < size; at += 1) pairs.push([`L${size}-0`, `L${size}-${at}`]);
    }
    expect(new Set(pairs.flat()).size).toBeGreaterThan(2 * WEB_SAMPLE);
    const web = opponentWeb(pairs);
    expect(web.typical).toBe(98);
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const other = opponentWeb(shuffled(pairs, seed));
      expect(other.typical, `seed ${seed}`).toBe(web.typical);
      expect(other.line).toBe(web.line);
    }
  });
});

describe("the club of a name a league team is carried onto", () => {
  const season = {
    seasonId: "s1",
    teams: [
      { id: "t1", name: "Bears" },
      { id: "t2", name: "Cubs" },
    ],
    matchups: [{ id: "m1", away: "t1", home: "t2", date: "2026-10-01" }],
    logs: {},
  };
  const roster: ScoutTeam[] = [
    { id: "S-2", name: "Bears" },
    { id: "S-1", name: "Bears" },
    { id: "S-3", name: "Cubs" },
  ];

  it("is the same club of two of the name, whichever the roster holds first", () => {
    const carriedOnto = (teams: ScoutTeam[]) =>
      deriveLeagueScoutGames("g", [season], teams).games.map(({ teamAId, teamBId }) => [
        teamAId,
        teamBId,
      ]);
    expect(carriedOnto(roster)).toEqual([["S-1", "S-3"]]);
    expect(carriedOnto([...roster].reverse())).toEqual([["S-1", "S-3"]]);
  });
});

describe("a club's home level", () => {
  const groups: AgeGroup[] = [
    { id: "g9", name: "9U 2027", ageLevel: 9, year: 2027, seasonIds: [] },
    { id: "g10", name: "10U 2027", ageLevel: 10, year: 2027, seasonIds: [] },
  ];
  const teams: ScoutTeam[] = [
    { id: "a", name: "A" },
    { id: "b", name: "B" },
  ];
  const games = [
    game("g1", "a", "b", { ageGroupId: "g10", ageLevelA: 10 }),
    game("g2", "a", "b", { ageGroupId: "g9", ageLevelA: 9 }),
    game("g3", "b", "a", { ageGroupId: "g10" }),
    game("g4", "b", "a", { ageGroupId: "g9" }),
  ];

  it("is the younger of two levels it has played as often, whichever game is stored first", () => {
    // Side A's level is recorded on two games, one at each level; side B's is read off the pages.
    for (const stored of [games, [...games].reverse()]) {
      expect(teamHomeAgeLevel("a", 2027, teams, stored, groups)).toBe(9);
      expect(teamHomeAgeLevel("b", 2027, teams, stored, groups)).toBe(9);
    }
  });

  it("is still the level it has played most", () => {
    const more = [...games, game("g5", "a", "b", { ageGroupId: "g10", ageLevelA: 10 })];
    expect(teamHomeAgeLevel("a", 2027, teams, more, groups)).toBe(10);
  });
});
