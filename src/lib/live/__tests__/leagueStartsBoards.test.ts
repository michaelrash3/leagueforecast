import { describe, expect, it } from "vitest";
import {
  FIXTURE_TODAY,
  fingerprint,
  poolFixture,
  type PoolFixture,
} from "../../../../scripts/poolFixture";
import { NO_REMOVALS } from "../../autoRemoved";
import { ageGroupYear, isScoutGamePlayed, type ScoutGame } from "../../teamRankings";
import { dateInSquadYear } from "../../teamRankings/seasons";
import { deriveAllKnown, type SeasonReader } from "../allKnown";
import { boardViews, buildBoardsAndFacts, type BuildInput, type PageBoard } from "../views/board";
import { coerceBoardView } from "../views/boardShape";
import type { Weekly } from "../../theWeekly";

/*
 * League Standings games carry their starts into Team Rankings, and no rating reads a start: the
 * seeded fixture's boards, with every league game timed but one, whose pulled copy is, are the
 * boards of the same pool with no start anywhere, to the last digit. That is whole boards, the
 * Weekly among them, whose streaks read a club's games in playing order and so read starts: on
 * this fixture they come out the same either way. Both pins below hold on the code from before
 * the starts were carried, so they also say the change moved no board.
 */

const fixture = poolFixture({ seed: 7, clubsPerPage: 40 });
/** This year's 10U league, whose first game has a pulled copy filed by its away club. */
const LEAGUE = "fx-10u-fall";
const COPY = "pulled-league-copy";

/** The squad year of the page that claims each season, which places a league's "M/D" dates. */
const yearOfSeason = new Map(
  fixture.ageGroups.flatMap((group) =>
    group.seasonIds.map((seasonId) => [seasonId, ageGroupYear(group)] as const)
  )
);

/**
 * The fixture with a start on every league game, at 3 or 6 PM UTC on its own day, except the first
 * game of the 10U league: its pulled copy carries one instead, and gives that game's score, so the
 * league's row, which the copy folds into, keeps the copy's start.
 */
const timed = (): PoolFixture => {
  const first = fixture.seasons[LEAGUE]?.matchups[0];
  const log = first ? fixture.seasons[LEAGUE]?.logs[first.id] : undefined;
  return {
    ...fixture,
    seasons: Object.fromEntries(
      Object.entries(fixture.seasons).map(([seasonId, season]) => [
        seasonId,
        {
          ...season,
          matchups: season.matchups.map((matchup, at) => {
            const day = dateInSquadYear(matchup.date, yearOfSeason.get(seasonId));
            return seasonId === LEAGUE && at === 0
              ? matchup
              : { ...matchup, startTs: `${day}T${at % 2 ? "15" : "18"}:00:00.000Z` };
          }),
        },
      ])
    ),
    games: fixture.games.map((game): ScoutGame =>
      game.id === COPY
        ? {
            ...game,
            startTs: `${game.date}T16:00:00.000Z`,
            ...(log ? { teamAScore: Number(log.awayRuns), teamBScore: Number(log.homeRuns) } : {}),
          }
        : game
    ),
  };
};

/** The same pool with every start taken out. */
const untimed = (pool: PoolFixture): PoolFixture => ({
  ...pool,
  seasons: Object.fromEntries(
    Object.entries(pool.seasons).map(([seasonId, season]) => [
      seasonId,
      { ...season, matchups: season.matchups.map(({ startTs: _start, ...matchup }) => matchup) },
    ])
  ),
  games: pool.games.map(({ startTs: _start, ...game }) => game),
});

const readerOf =
  (pool: PoolFixture): SeasonReader =>
  (seasonId) =>
    pool.seasons[seasonId] ?? { teams: [], matchups: [], logs: {} };
const gamesOf = (pool: PoolFixture) => (year: number | undefined) =>
  pool.games.filter(
    (game) => ageGroupYear(pool.ageGroups.find((group) => group.id === game.ageGroupId)) === year
  );

const inputOf = (pool: PoolFixture): BuildInput => ({
  ageGroups: pool.ageGroups,
  teams: pool.teams,
  gamesOfYear: gamesOf(pool),
  readSeason: readerOf(pool),
  autoRemoved: NO_REMOVALS,
  today: FIXTURE_TODAY,
});
const boardsOf = (pool: PoolFixture): PageBoard[] => buildBoardsAndFacts(inputOf(pool)).boards;

/** A number to the millionth, which no engine's last bit reaches (`boardParity.test.ts`). */
const toMillionth = (value: number) => Math.round(value * 1e6) / 1e6 || 0;

/** The boards' rows less what one engine's last bit can move, in id order, as the parity pins. */
const steady = (boards: PageBoard[]) =>
  boards.map(({ pageId, half, rows }) => ({
    pageId,
    half,
    rows: rows
      .map(
        ({
          rank: _rank,
          sosRank: _sosRank,
          overallRank: _overall,
          // Added to the rows after these were pinned; it moves nothing else (`ratingError`).
          ratingError: _ratingError,
          // Likewise the year's variance, which only a matchup's margin reads (`ratingVariance`).
          ratingVariance: _ratingVariance,
          ...row
        }) => ({
          ...row,
          rating: toMillionth(row.rating),
          pointRating: toMillionth(row.pointRating),
          ...(row.levelPrior === undefined ? {} : { levelPrior: toMillionth(row.levelPrior) }),
          rawMargin: toMillionth(row.rawMargin),
          strengthOfSchedule: toMillionth(row.strengthOfSchedule),
        })
      )
      .sort((a, b) => (a.teamId < b.teamId ? -1 : a.teamId > b.teamId ? 1 : 0)),
  }));

/** A week less what one engine's last bit can move: its odds to the millionth. */
const steadyWeek = (weekly: Weekly) => ({
  ...weekly,
  upsets: weekly.upsets.map((upset) => ({ ...upset, chance: toMillionth(upset.chance) })),
  ahead: weekly.ahead && {
    ...weekly.ahead,
    chanceA: toMillionth(weekly.ahead.chanceA),
    margin: toMillionth(weekly.ahead.margin),
  },
});

/** The boards' weeks, each less what one engine's last bit can move. */
const steadyWeeks = (boards: PageBoard[]) =>
  boards.map(({ pageId, half, weekly }) => ({
    pageId,
    half,
    weekly: weekly && steadyWeek(weekly),
  }));

describe("League Standings starts on the boards", () => {
  it("are carried into what the boards are built from, the copy's onto the row it folds into", () => {
    const pool = timed();
    const first = pool.seasons[LEAGUE]?.matchups[0];
    expect(first && pool.seasons[LEAGUE]?.logs[first.id]?.isFinal).toBe(true);
    const known = deriveAllKnown({
      ageGroups: pool.ageGroups,
      teams: pool.teams,
      yearGames: gamesOf(pool)(2027),
      readSeason: readerOf(pool),
      autoRemoved: NO_REMOVALS,
    });
    const league = known.games.filter((game) => game.id.startsWith(`league_${LEAGUE}_`));
    expect(league.length).toBeGreaterThan(1);
    expect(league.filter((game) => game.startTs === undefined)).toEqual([]);
    expect(known.games.some((game) => game.id === COPY)).toBe(false);
    expect(league.find((game) => game.id === `league_${LEAGUE}_${first?.id}`)?.startTs).toBe(
      pool.games.find((game) => game.id === COPY)?.startTs
    );
  });

  it("move no board, to the last digit", () => {
    const withStarts = boardsOf(timed());
    // Whole boards: the rows, the week before, the history, the fit and the Weekly, whose streaks
    // read a club's games in playing order (`byGameTime`) and so read starts. None of the games
    // ahead here is a league game, so none carries a start onto its board (the next test's do).
    expect(withStarts).toStrictEqual(boardsOf(untimed(timed())));
    // Under board rules 12 (18 November 2026) every rating moved, so every board did too: aa8e91c9
    // under 11. Under 14 (18 December 2026) nearly every one moved again, the leagues they start
    // from found by walking the clubs by id (`fitOrder.ts`): b6a62d61 under 13.
    expect(fingerprint(steady(withStarts))).toBe("f78a4d0d");
    // 28 boards with a week, naming 22 streaks and 9 games ahead between them.
    const weeks = steadyWeeks(withStarts);
    expect(weeks.flatMap(({ weekly }) => weekly?.streaks ?? [])).toHaveLength(22);
    // The weeks' odds read the curve as wide as the two clubs' evidence since 6 November 2026
    // (`matchupOddsWidth`, board rules 11); read on the single curve they were 23a5731b, as before.
    // Under board rules 12 the ratings under them moved: 53e8d84e under 11. Under 13 (21 November
    // 2026) the game ahead's margin is pulled toward even by its two clubs' errors
    // (`matchupMarginShare`): e3162bdb under 12, which the weeks read again with the rows'
    // `ratingVariance` taken off.
    expect(fingerprint(weeks)).toBe("1c67a8da");
  });

  it("publish each board's week as a member's device reads it back, its game ahead's start too", () => {
    /*
     * The fixture's games ahead are none of them league games, so each game still to play is given
     * a start of its own as well, at 6 PM UTC on its day: every board's game of the week has one.
     */
    const pool = timed();
    const ahead: PoolFixture = {
      ...pool,
      games: pool.games.map((game) =>
        isScoutGamePlayed(game) || game.date === undefined || game.startTs !== undefined
          ? game
          : { ...game, startTs: `${game.date}T18:00:00.000Z` }
      ),
    };
    const views = boardViews(ahead.ageGroups, buildBoardsAndFacts(inputOf(ahead)));
    const published = views.flatMap(({ key, value }) =>
      value.weekly ? [{ key, weekly: JSON.parse(JSON.stringify(value.weekly)) as Weekly }] : []
    );
    expect(published).toHaveLength(28);
    // What a member's device reads back off the wire is the week the build made, field for field.
    for (const { key, value } of views)
      expect(coerceBoardView(JSON.parse(JSON.stringify(value)))?.weekly, key).toStrictEqual(
        value.weekly
      );
    // Each game ahead carries its start, in whole minutes since 1970, the start of a game it names.
    const starts = published.flatMap(({ weekly }) => (weekly.ahead ? [weekly.ahead] : []));
    expect(starts).toHaveLength(9);
    for (const game of starts) {
      expect(Number.isSafeInteger(game.start), JSON.stringify(game)).toBe(true);
      const named = ahead.games.filter(
        (one) =>
          one.date === game.date &&
          new Set([one.teamAId, one.teamBId, game.teamAId, game.teamBId]).size === 2
      );
      expect(named.map((one) => Date.parse(one.startTs ?? "") / 60_000)).toContain(game.start);
    }
    /*
     * Less the starts, the weeks published are the ones published before the start was carried,
     * fingerprint 52c07ee1 taken on the code before it, from this fixture without the starts given
     * here; and since a start plays no part in the pick, the same games with these starts too. Since
     * 6 November 2026 the weeks' odds read the curve as wide as the two clubs' evidence
     * (`matchupOddsWidth`, board rules 11), so 52c07ee1, and 9ba760b3 with the starts, are what they
     * read on the single curve. Under board rules 12 (18 November 2026) every rating under them
     * moved, and 4268dd44 and ab64f6f2, the two under 11, moved with them. Under 13 (21 November
     * 2026) each game ahead's margin is pulled toward even by its two clubs' errors
     * (`matchupMarginShare`): a7f50b19 and 6e4634f8 under 12, read again with the rows'
     * `ratingVariance` taken off.
     */
    const steadyOf = (weeks: typeof published) =>
      weeks.map(({ key, weekly }) => ({ key, weekly: steadyWeek(weekly) }));
    const unstarted = published.map(({ key, weekly }) => {
      if (!weekly.ahead) return { key, weekly };
      const { start: _start, ...game } = weekly.ahead;
      return { key, weekly: { ...weekly, ahead: game } };
    });
    expect(fingerprint(steadyOf(unstarted))).toBe("0874da26");
    expect(fingerprint(steadyOf(published))).toBe("9802ee77");
  });
});
