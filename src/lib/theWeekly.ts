import { byGameTime, shiftIsoDay, startMinutes } from "./date";
import {
  countsTowardRating,
  inSegment,
  isScoutGamePlayed,
  previewMatchup,
  scoreSeenBy,
  type ScoutGame,
  type ScoutRankingRow,
  type SeasonSegment,
} from "./teamRankings";
import { byCodeUnit } from "./teamRankings/fitOrder";

/*
 * The Weekly (docs/data/views.md, "The Weekly"): a page's week, read off its board and its games.
 * The upsets of the week just played, the game of the week ahead and the longest winning streaks
 * still running, beside the moves the "This week" card names (`weekMovers`), and the week of the
 * page's own club. A device works it out from its pool; a published board carries it
 * (`BoardView.weekly`), worked out where the board is built from the games the build already holds,
 * so a member's Rankings tab reads nothing more than its board.
 *
 * The same games give the same week in whatever order they are handed over. Until board rules 15
 * three ties were left to that order, and so to the order a pool happened to be stored in: two
 * games of one day that no start tells apart, in a streak; upsets of one chance on one day, which
 * the floor under a chance (`MATCHUP_PROBABILITY_FLOOR`) makes of every rout the ratings called;
 * and two games ahead as near even between clubs as high. On the 60-clubs-a-page fixture of seed 2
 * the games shuffled gave one club of last fall's 10U board a streak of 5 where the fixture's own
 * order gave it 6. Each tie is now settled by what the games and the board themselves say, here
 * rather than by a sort where the week is asked for, so that no caller can hand over an order
 * that decides one.
 */

/** The days a week looks back over, ending yesterday, and forward over, starting today. */
export const WEEK_DAYS = 7;

/** A win the ratings gave its winner less than this chance of is an upset. */
export const UPSET_CHANCE = 0.25;

/** How many upsets and streaks are named. */
export const UPSETS_SHOWN = 3;
export const STREAKS_SHOWN = 3;

/** The fewest wins running that are a streak worth naming. */
export const STREAK_LEAST = 5;

/** The game of the week ahead is between two clubs this high on the board. */
export const MARQUEE_WITHIN = 50;

/** A result the ratings called the other way: who won, by what score, on what day, and the odds. */
export type WeeklyUpset = {
  winnerId: string;
  loserId: string;
  winnerRuns: number;
  loserRuns: number;
  date: string;
  /** The winner's chance by the board's ratings, as the page's odds read them (`previewMatchup`). */
  chance: number;
};

/** The game ahead between two of the board's top clubs whose odds are nearest even. */
export type WeeklyGame = {
  teamAId: string;
  teamBId: string;
  date: string;
  /** Side A's chance, and the margin the ratings project for it. */
  chanceA: number;
  margin: number;
  /**
   * Its start, for the card to say beside its day, in whole minutes since 1970 (`startMinutes`) as
   * the other lists a phone reads carry one (a club card's `t`, a Games list's `times`); left out
   * where the game has none, which the card says as the day alone. It picks between games only
   * where they tie on the odds, the two places and the day, as a doubleheader's two do: the earlier
   * start is the game ahead, and a game with none comes after the day's timed ones (`byStart`).
   */
  start?: number;
};

/** A club's wins running, as of its latest game that counts. */
export type WeeklyStreak = { teamId: string; wins: number };

/** A page's week: the last day of the week just played, and what it held. */
export type Weekly = {
  asOf: string;
  upsets: WeeklyUpset[];
  ahead: WeeklyGame | null;
  streaks: WeeklyStreak[];
};

const placeOf = (row: ScoutRankingRow): number => row.overallRank ?? row.rank;

/**
 * The winner's chance in a game, by the board's ratings as the page reads a matchup: undefined for
 * a game that does not count, a tie, a club the board has no row for, two clubs nothing in the pool
 * compares (`previewMatchup`'s `unconnected`), whose odds are a guess, or a game whose two clubs'
 * own schedules (`scoreSeenBy`) do not agree who won, which is no upset of either's.
 */
export const winnerChance = (
  game: ScoutGame,
  rowOf: (teamId: string) => ScoutRankingRow | undefined,
  today?: string
): number | undefined => {
  if (!countsTowardRating(game, today)) return undefined;
  const byA = scoreSeenBy(game, game.teamAId)!;
  const byB = scoreSeenBy(game, game.teamBId)!;
  if (byA.own === byA.opponent || byB.own === byB.opponent) return undefined;
  const aWon = byA.own > byA.opponent;
  if (aWon === byB.own > byB.opponent) return undefined;
  const a = rowOf(game.teamAId);
  const b = rowOf(game.teamBId);
  if (!a || !b || a.teamId === b.teamId) return undefined;
  const odds = previewMatchup(a, b);
  if (odds.unconnected) return undefined;
  return aWon ? odds.winProb : 1 - odds.winProb;
};

/** A club's runs and its opponent's in a game, as its own schedule gave them (`scoreSeenBy`). */
const ownScore = (game: ScoutGame, teamId: string) => scoreSeenBy(game, teamId)!;

/** Whether a game is one the ratings called the other way (`UPSET_CHANCE`). */
export const isUpset = (
  game: ScoutGame,
  rowOf: (teamId: string) => ScoutRankingRow | undefined,
  today?: string
): boolean => {
  const chance = winnerChance(game, rowOf, today);
  return chance !== undefined && chance < UPSET_CHANCE;
};

/** The half of a year a board is fitted on, as `inSegment` reads one: none for the whole year. */
export type WeeklyHalf = { year: number | undefined; segment: SeasonSegment | undefined };

/**
 * The page's week, from its board's rows and its rating pool's games of the board's half: the
 * upsets and the game ahead off the page's own, a streak off every page of the pool, as the
 * board's record is. `today` is an ISO day: the
 * week just played is the `WEEK_DAYS` before it, and the week ahead starts on it.
 */
export const theWeekly = (
  pageId: string,
  rows: readonly ScoutRankingRow[],
  games: readonly ScoutGame[],
  today: string,
  half?: WeeklyHalf
): Weekly => {
  const byId = new Map(rows.map((row) => [row.teamId, row]));
  const rowOf = (teamId: string) => byId.get(teamId);
  const since = shiftIsoDay(today, -WEEK_DAYS);
  const until = shiftIsoDay(today, WEEK_DAYS);
  // The pool's games of the board's half, as its record reads them, and of those the page's own.
  const pool = games.filter(
    (game) => half === undefined || inSegment(game.date, half.year, half.segment)
  );
  const page = pool.filter((game) => game.ageGroupId === pageId);

  /*
   * A result both schedules hold is one upset. Its two copies can name the sides the other way
   * round, and a chance read from the other bench is not the same number to its last bits (at the
   * floor 0.08 from the winner's own, 0.07999999999999996 as one less the loser's 0.92), so the
   * lower of the two is kept, whichever copy is read first.
   */
  const upsets = new Map<string, WeeklyUpset>();
  for (const game of page) {
    if (game.date === undefined || game.date < since || game.date >= today) continue;
    const chance = winnerChance(game, rowOf, today);
    if (chance === undefined || chance >= UPSET_CHANCE) continue;
    const aWon = game.teamAScore! > game.teamBScore!;
    const upset: WeeklyUpset = {
      winnerId: aWon ? game.teamAId : game.teamBId,
      loserId: aWon ? game.teamBId : game.teamAId,
      winnerRuns: Math.max(game.teamAScore!, game.teamBScore!),
      loserRuns: Math.min(game.teamAScore!, game.teamBScore!),
      date: game.date,
      chance,
    };
    const key = [upset.winnerId, upset.loserId, upset.date, upset.winnerRuns, upset.loserRuns];
    const held = upsets.get(key.join("|"));
    if (held === undefined || chance < held.chance) upsets.set(key.join("|"), upset);
  }

  /*
   * The game ahead: nearest even first; on a tie of that, the higher pair; on a tie of both, the
   * sooner day, then the earlier start, and last the two clubs' ids, which is every word the card
   * says of a game, so two games this leaves level are the same game to a reader.
   */
  type Ahead = { far: number; pair: number; game: WeeklyGame };
  // A game with no start after the day's timed ones, as a day's games are listed (`byStart`).
  const startOf = ({ game }: Ahead): number => game.start ?? Infinity;
  const sooner = (x: Ahead, y: Ahead): number =>
    x.far - y.far ||
    x.pair - y.pair ||
    byCodeUnit(x.game.date, y.game.date) ||
    (startOf(x) === startOf(y) ? 0 : startOf(x) < startOf(y) ? -1 : 1) ||
    byCodeUnit(x.game.teamAId, y.game.teamAId) ||
    byCodeUnit(x.game.teamBId, y.game.teamBId);
  let nearest: Ahead | null = null;
  for (const game of page) {
    if (game.date === undefined || game.date < today || game.date >= until) continue;
    if (isScoutGamePlayed(game) || game.excluded === true || game.countedElsewhere === true)
      continue;
    const a = rowOf(game.teamAId);
    const b = rowOf(game.teamBId);
    if (!a || !b || a.teamId === b.teamId) continue;
    if (placeOf(a) > MARQUEE_WITHIN || placeOf(b) > MARQUEE_WITHIN) continue;
    const odds = previewMatchup(a, b);
    if (odds.unconnected) continue;
    const start = startMinutes(game.startTs);
    const candidate: Ahead = {
      far: Math.abs(odds.winProb - 0.5),
      pair: placeOf(a) + placeOf(b),
      game: {
        teamAId: a.teamId,
        teamBId: b.teamId,
        date: game.date,
        chanceA: odds.winProb,
        margin: odds.projectedMargin,
        ...(start === undefined ? {} : { start }),
      },
    };
    if (nearest === null || sooner(candidate, nearest) < 0) nearest = candidate;
  }

  /*
   * Each ranked club's games that count, read back from its latest until one it did not win: its
   * games on every page of the pool, as the board's record counts them (`recordsFor`), so a loss
   * filed on another age's page ends a run as it does on the club's record.
   */
  const played = new Map<string, ScoutGame[]>();
  for (const game of pool) {
    if (game.date === undefined || !countsTowardRating(game, today)) continue;
    for (const club of new Set([game.teamAId, game.teamBId])) {
      if (!byId.has(club)) continue;
      const list = played.get(club);
      if (list) list.push(game);
      else played.set(club, [game]);
    }
  }
  const streaks: WeeklyStreak[] = [];
  for (const [teamId, list] of played) {
    /*
     * Oldest first, so a club's latest game is its last, in playing order (`byGameTime`) as its
     * form line reads it. A sort of its own read starts as text and put a game with no start
     * first in its day, so a day's second game listed with no time came before the first.
     *
     * Two games of one day that no start tells apart have no playing order to read. A game the
     * club did not win is read as the later of them, so a run is never counted through a loss
     * that may have ended it: a club that lost and won on one such day and has won five since is
     * on five, not six. The loop below reads nothing of a game but whether the club won it, so
     * two games this leaves level count the same either way round.
     */
    const won = (game: ScoutGame): boolean => {
      const { own, opponent } = ownScore(game, teamId);
      return own > opponent;
    };
    list.sort((a, b) => byGameTime(a, b) || Number(won(b)) - Number(won(a)));
    let wins = 0;
    for (let at = list.length - 1; at >= 0; at -= 1) {
      // Its own schedule's word, as its record on the board reads it.
      if (!won(list[at]!)) break;
      wins += 1;
    }
    if (wins >= STREAK_LEAST) streaks.push({ teamId, wins });
  }

  /*
   * The least likely upset first, then the latest. Upsets level on both, as every one at the
   * floor on one day is, go by the board: the higher the club beaten the sooner, then the lower
   * the club that beat it, which is the order a chance free of its floor would put most of them
   * in. Last by the result itself, winner, loser and score, of which no two upsets here are the
   * same (the key above), so nothing is left to the order the games came in.
   */
  const placeOfClub = (teamId: string): number => placeOf(byId.get(teamId)!);
  const result = (upset: WeeklyUpset): string =>
    [upset.winnerId, upset.loserId, upset.winnerRuns, upset.loserRuns].join("|");
  return {
    asOf: shiftIsoDay(today, -1),
    upsets: [...upsets.values()]
      .sort(
        (x, y) =>
          x.chance - y.chance ||
          byCodeUnit(y.date, x.date) ||
          placeOfClub(x.loserId) - placeOfClub(y.loserId) ||
          placeOfClub(y.winnerId) - placeOfClub(x.winnerId) ||
          byCodeUnit(result(x), result(y))
      )
      .slice(0, UPSETS_SHOWN),
    ahead: nearest?.game ?? null,
    // The longest first, then the higher club; two clubs of one place, should rows hold any, by id.
    streaks: streaks
      .sort(
        (x, y) =>
          y.wins - x.wins ||
          placeOfClub(x.teamId) - placeOfClub(y.teamId) ||
          byCodeUnit(x.teamId, y.teamId)
      )
      .slice(0, STREAKS_SHOWN),
  };
};

/** A club's week just played: its record in the games that count, and its best win by place. */
export type TeamWeek = {
  wins: number;
  losses: number;
  ties: number;
  /** The best-placed club it beat this week, and that club's place on the board. */
  bestWin?: { teamId: string; place: number };
};

/**
 * One club's week just played (`WEEK_DAYS` before `today`), from any games that hold its own, with
 * the board's rows for its best win; null for a week it played no game that counts.
 */
export const teamWeek = (
  teamId: string,
  games: readonly ScoutGame[],
  rows: readonly ScoutRankingRow[],
  today: string
): TeamWeek | null => {
  const since = shiftIsoDay(today, -WEEK_DAYS);
  const placeById = new Map(rows.map((row) => [row.teamId, placeOf(row)]));
  const week: TeamWeek = { wins: 0, losses: 0, ties: 0 };
  let any = false;
  for (const game of games) {
    if (game.teamAId !== teamId && game.teamBId !== teamId) continue;
    if (game.teamAId === game.teamBId) continue;
    if (game.date === undefined || game.date < since || game.date >= today) continue;
    if (!countsTowardRating(game, today)) continue;
    any = true;
    // Its own schedule's word, as its record on the board reads it.
    const { own, opponent: theirs } = ownScore(game, teamId);
    const opponent = game.teamAId === teamId ? game.teamBId : game.teamAId;
    if (own === theirs) week.ties += 1;
    else if (own < theirs) week.losses += 1;
    else {
      week.wins += 1;
      const place = placeById.get(opponent);
      if (place !== undefined && (week.bestWin === undefined || place < week.bestWin.place))
        week.bestWin = { teamId: opponent, place };
    }
  }
  return any ? week : null;
};
