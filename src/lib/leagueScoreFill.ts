import { normalizeDateInput, parseDateValue, seasonStartMonth, toMMDD } from "./date";
import { ageGroupYear } from "./teamRankings/seasons";
import { findSimilarTeam } from "./teamRankings/rosterNames";
import { pasteNameKey, squadNameKey, teamNameKey } from "./teamRankings/names";
import {
  isScoutGamePlayed,
  type AgeGroup,
  type ScoutGame,
  type ScoutTeam,
} from "./teamRankings/types";
import { LEAGUE_GAME_PREFIX, scoreSeenBy } from "./teamRankings/games";
import { withPicksRead } from "./teamRankings/leagueBridge";
import type { GameLog, Matchup, TeamBase } from "./types";
import { blankLog, isFinal } from "./util";
import { isDatedAhead } from "./deletedGames";
import { todayIsoDay } from "./date";
import { tournamentReason } from "./tournamentDays";

/**
 * Filling a League Standings schedule from results already in the Team Rankings pool — in
 * practice, from a GameChanger pull.
 *
 * League Standings has always fed Team Rankings: a season assigned to an age group brings its
 * whole schedule across. This is the return trip for scores, and it exists because the two halves
 * now describe the same games from opposite ends. A club that pulls its own GameChanger team has
 * every result of its league season sitting in the pool, and typing those same scores a second
 * time into the league schedule is work the app can do.
 *
 * Two teams and a day is what makes a league game and a pool result the same game. The day is the
 * part that matters: the same two clubs meeting on another date played each other outside league
 * play, and that game belongs to the pool alone.
 *
 * What this will not do is guess silently. Every row is shown before anything is written, a score
 * that disagrees with one already entered is never quietly replaced, and a game the evidence
 * cannot single out is reported rather than resolved — because the cost of a wrong score here is a
 * wrong standings table, and the person reading it has no way to tell.
 */

/** What filling one league game from the pool would do. */
export type LeagueFillAction =
  /** Nothing recorded here yet, and the two sides are named the same; the result goes in. */
  | "fill"
  /**
   * The same, except a club is spelled differently on the two sides — "Trash Pandas" here,
   * "Trash Pandas Baseball Club" on GameChanger. Offered, never applied unasked, because the
   * difference between a longer name and a different team is a judgement only the reader can make.
   */
  | "suggested"
  /**
   * The club's own schedule has the game against a slot, "TBD- 09/25/26, 7:15 PM", because it was
   * never told the opponent: the same club and day, and its only league game that day. Offered,
   * never applied unasked, since a slot names nobody and the reader is the one who knows.
   */
  | "slot"
  /**
   * The two clubs' own schedules disagree about who won, or one has a tie the other does not.
   * Both versions are offered and neither is applied unasked.
   */
  | "disputed"
  /** A different score is already recorded. Never applied unless it is asked for by name. */
  | "overwrite"
  /** The same score is already recorded, so there is nothing to do. */
  | "unchanged"
  /**
   * More than one result could be this game, and nothing distinguishes them; or its one result
   * fits it either way round, and nothing says which.
   */
  | "ambiguous";

export type LeagueFillRow = {
  matchupId: string;
  /** The league's own date for the game, as it stores it. */
  date: string;
  awayTeamId: string;
  awayName: string;
  homeTeamId: string;
  homeName: string;
  /** The pool's runs, already turned around to the league's away/home order. */
  awayRuns: number;
  homeRuns: number;
  /**
   * Where the two clubs' own schedules give different scores: whose version the runs above are,
   * and the other club's, in the same away/home order, which a person can fill instead.
   */
  reportedBy?: string;
  alternative?: { awayRuns: number; homeRuns: number; reportedBy: string };
  action: LeagueFillAction;
  /** Why, whenever the action is not a plain fill. */
  detail?: string;
  /** What the pool calls each side, given only when it differs from the league's own name. */
  poolAwayName?: string;
  poolHomeName?: string;
  /**
   * The pool game the row was read off: the runs', or one that fits either way round, which gives
   * no runs. Absent when nothing could be singled out.
   */
  scoutGameId?: string;
  /** GameChanger's own ids, when the result came from a pull rather than something typed. */
  gcTeamId?: string;
  gcGameId?: string;
  /** What the league already has, so a disagreement can be shown rather than asserted. */
  currentAwayRuns?: string;
  currentHomeRuns?: string;
  /** When the pool's game started, where GameChanger said: a League game without one takes it. */
  startTs?: string;
  event?: string;
};

/**
 * A game the pool holds between two of the league's own clubs, the teams linked to them, that no
 * game on the league's schedule is (3.7): played, on a page that claims the season, and not on a
 * day ahead. Offered to be added with its score; one that looks like a tournament meeting
 * (`tournamentReason`), a scrimmage beside a game the schedule has that day or a playoff game is
 * offered unticked, `tournament` saying why.
 */
export type LeagueMissingGame = {
  scoutGameId: string;
  /** As League Standings writes a date: "9/25". */
  date: string;
  /** Side A's club's team first, as for a start (`StartGame`): a person swaps it where it is not. */
  awayTeamId: string;
  homeTeamId: string;
  /** The two teams as the league names them. */
  awayName: string;
  homeName: string;
  awayRuns: number;
  homeRuns: number;
  /** When it started, where GameChanger said, kept on the game added. */
  startTs?: string;
  tournament?: string;
};

/**
 * Games of `LeagueFillPlan.missing` to add to the schedule, and those of them to turn round; and
 * those that are a schedule game played on another day (`movedGames`), to move rather than add.
 */
/**
 * The starts Fill can give the league's games: for each game it matched to the pool's, the pool
 * game's start, where the league's game has none yet, or has one that falls on another day both
 * than its date and than the pool game's start. A start orders a day's games and is shown on the
 * Schedule; it changes no score, so a game takes it whether or not its score was ticked.
 *
 * A start on another day is one a game kept when it was moved without it being dropped, by a
 * version from before starts went with their day or by another device's: never given again, it
 * showed the old day's time on the new day and listed the game by it there for good.
 *
 * Days are read in this device's time, as the Schedule shows a start. Where the device is in the
 * league's zone, the date and the pool's start (its game was played on the date) are one reading.
 * Further east they part: a morning in the Americas is the next day in Sydney, so read against the
 * date alone, a start of the game's own day was taken for another's and written over on every
 * Fill; and 10 AM and 2 PM in New York fall on two days in Tokyo, so read against the pool's start
 * alone, one replaced the other. A start both put on another day, which a device east of the
 * league reads of one late in the league's evening where the pool's is earlier that day, takes the
 * pool's: that game's own start, never another day's.
 */
export const startsFromFill = (
  plan: LeagueFillPlan,
  schedule: readonly Matchup[]
): Record<string, string> => {
  const dayOf = (startTs: string) => {
    const at = Date.parse(startTs);
    return Number.isFinite(at) ? toMMDD(new Date(at)) : "";
  };
  const byId = new Map(schedule.map((game) => [game.id, game]));
  const starts: Record<string, string> = {};
  for (const row of plan.rows) {
    const game = byId.get(row.matchupId);
    if (!row.startTs || !game) continue;
    if (game.startTs) {
      const day = dayOf(game.startTs);
      const poolDay = dayOf(row.startTs);
      if (!poolDay || day === normalizeDateInput(game.date) || day === poolDay) continue;
    }
    starts[row.matchupId] = row.startTs;
  }
  return starts;
};

export type FillAdditions = { add: string[]; swap: string[]; move?: string[] };

export type LeagueFillPlan = {
  rows: LeagueFillRow[];
  /**
   * Games between two of the league's clubs the schedule does not have. Absent from a plan an
   * older server made, which never looked.
   */
  missing?: LeagueMissingGame[];
  /** League games with nothing in the pool to fill them — the normal case mid-season. */
  unmatched: number;
  /** Results in the pool that no league game claimed. */
  unusedResults: number;
  /**
   * Whether any age group claims this season. Nothing can match when none does, and that is a
   * setup problem rather than an empty result, so the panel says which it is.
   */
  seasonLinked: boolean;
};

/** The two teams of a game, in an order that is the same whichever end you look from. */
const pairKey = (a: string, b: string) => [a, b].sort().join("|");

/** Each pair of teams the schedule has meeting, with the day: "A|B@5/1". */
const scheduledOn = (matchups: readonly Matchup[]): Set<string> =>
  new Set(
    matchups.map(
      (matchup) =>
        `${pairKey(matchup.away, matchup.home)}@${normalizeDateInput(matchup.date ?? "")}`
    )
  );

/**
 * The key a league game and a pool result have to agree on to be the same game: both teams and the
 * day. The league stores a date as month and day with no year, so that is the common ground —
 * `normalizeDateInput` reduces an ISO date to the same shape. Two seasons of one age group can
 * therefore collide on a date, which is exactly what the doubleheader handling below is for.
 */
const matchKey = (teamKeyA: string, teamKeyB: string, date: string) =>
  `${pairKey(teamKeyA, teamKeyB)}@${date}`;

/** What the fill reads of a league game's log: the runs its two boxes hold, and whether it is final. */
export type RecordedRuns = Pick<GameLog, "awayRuns" | "homeRuns" | "isFinal">;

const runsText = (log: RecordedRuns | undefined, side: "away" | "home") =>
  (side === "away" ? log?.awayRuns : log?.homeRuns) ?? "";

/** A league game already carries a result when both run boxes hold a number. */
const hasRecordedRuns = (log: RecordedRuns | undefined) =>
  runsText(log, "away").trim() !== "" && runsText(log, "home").trim() !== "";

type Runs = { awayRuns: number; homeRuns: number };

/** Whether a league game's log already holds these runs, away and home. */
const holdsRuns = (log: RecordedRuns | undefined, runs: Runs) =>
  hasRecordedRuns(log) &&
  Number(runsText(log, "away")) === runs.awayRuns &&
  Number(runsText(log, "home")) === runs.homeRuns;

/** What a row says of the pool game it was read off, whichever way round it was read. */
const poolGameOf = (
  game: ScoutGame
): Pick<LeagueFillRow, "scoutGameId" | "gcTeamId" | "gcGameId" | "event" | "startTs"> => ({
  scoutGameId: game.id,
  ...(game.source ? { gcTeamId: game.source.teamId, gcGameId: game.source.gameId } : {}),
  ...(game.event ? { event: game.event } : {}),
  ...(game.startTs ? { startTs: game.startTs } : {}),
});

type ClubMatch = "linked" | "exact" | "similar";

/**
 * Whether a league team and a pool team are the same club.
 *
 * "exact" is the same name once age labels and case are set aside, which is what the pool already
 * does to every name it stores. "similar" is the case this whole second pass exists for: a league
 * typed as "Trash Pandas" against a GameChanger team called "Trash Pandas Baseball Club". That is
 * `findSimilarTeam`'s judgement, reused rather than re-derived so both halves of the app agree
 * about what counts as close — and it is deliberately stricter than it looks, stopping short of
 * "South Lexington Red" against "…Blue".
 */
const clubMatch = (leagueTeam: TeamBase, poolTeam: ScoutTeam): ClubMatch | null => {
  // The club a person linked this league team to in Settings is that club, whatever either half
  // calls it: the link was made so a league's "513 Force" is the pool's "513 FORCE - BOULEY".
  if (leagueTeam.scoutTeamId === poolTeam.id) return "linked";
  // Nor, by its name or at all, the club under a pick that moved: it no longer carries the team the
  // pick was made by, and is used for nothing, as the bridge uses it (`withPicksRead`).
  if ("movedScoutTeamId" in leagueTeam && leagueTeam.movedScoutTeamId === poolTeam.id) return null;
  if (teamNameKey(leagueTeam.name) === teamNameKey(poolTeam.name)) return "exact";
  return findSimilarTeam(leagueTeam.name, [poolTeam]) ? "similar" : null;
};

/**
 * How well a pool result's clubs fit a league game's two teams one way round, or null where a side
 * does not fit at all. A side linked in Settings counts for more than both names alike, and a name
 * alike for more than one only close: more links win, then more names alike.
 */
const FIT: Record<ClubMatch, number> = { linked: 3, exact: 1, similar: 0 };
const fitOf = (away: ClubMatch | null, home: ClubMatch | null): number | null =>
  away && home ? FIT[away] + FIT[home] : null;

/**
 * How near a league team's name is to the names a pool club is known by, its GameChanger listings'
 * written in full (`GcTeamLink.name`) where its own has lost the age and the aside
 * (`cleanTeamName`): 2 written alike (`pasteNameKey`), 1 alike but for the age label
 * (`squadNameKey`, which keeps an aside), 0 neither. It is what tells "Heat (Coach A)" from "Heat
 * (Coach B)", or "Wolves 9U" from "Wolves 10U", once the pool has both clubs as "Heat" or "Wolves".
 */
const nameNearness = (leagueName: string, club: ScoutTeam): number => {
  const names = [club.name, ...(club.gcTeams ?? []).map((link) => link.name)];
  const whole = pasteNameKey(leagueName);
  if (names.some((name) => pasteNameKey(name) === whole)) return 2;
  const ageless = pasteNameKey(squadNameKey(leagueName));
  return names.some((name) => pasteNameKey(squadNameKey(name)) === ageless) ? 1 : 0;
};

/** What an unclear row says of a result that fits its game either way round (`align`). */
const EITHER_WAY =
  "The pool's result that day fits this game either way round, and nothing there says which club is which team.";

/** "The Generals’" rather than "The Generals's". */
const possessive = (name: string): string => (/s$/i.test(name) ? `${name}’` : `${name}’s`);

/** Which side is ahead: 1 the away side, -1 the home side, 0 a tie. */
const winnerOf = (away: number, home: number): number => Math.sign(away - home);

export type LeagueScoreFillInput = {
  seasonId: string;
  teams: TeamBase[];
  matchups: Matchup[];
  /** Each game's runs as recorded, and whether it is final: all the plan reads of a log. */
  logs: Record<string, RecordedRuns>;
  ageGroups: AgeGroup[];
  scoutTeams: ScoutTeam[];
  scoutGames: ScoutGame[];
  /** Today as an ISO day, so one clock decides what is still to come and a test can say which. */
  today?: string;
};

/** The two sides of a pool result, lined up with a league game's away and home teams. */
type Alignment = {
  awayRuns: number;
  homeRuns: number;
  /** "similar" when either side needed the looser name rule to line up. */
  strength: "exact" | "similar";
  poolAwayName: string;
  poolHomeName: string;
  /** A side lined up by the Settings link rather than its name, which is no reason to check it. */
  awayLinked: boolean;
  homeLinked: boolean;
  /** Whose schedule gave these runs, and the other club's own version where it differs. */
  reportedBy: string;
  alternative?: { awayRuns: number; homeRuns: number; reportedBy: string };
  /** What made it this game, when not the names: the club's own row against a slot. */
  slot?: string;
};

/**
 * A pool result that is a league game's whichever way round, with nothing to say which (`align`):
 * both ways, lined up, the way the pool listed it first.
 */
type EitherWay = { either: readonly [Alignment, Alignment] };

/**
 * Works out what could be filled in, and says so for every league game it can speak to. Pure: it
 * reads both halves and writes nothing, so the panel can show the whole plan before a decision.
 */
export const planLeagueScoreFill = ({
  seasonId,
  teams: picked,
  matchups,
  logs,
  ageGroups,
  scoutTeams,
  scoutGames,
  today = todayIsoDay(),
}: LeagueScoreFillInput): LeagueFillPlan => {
  // Each pick as the bridge reads it (`readPick`): a club whose id the pool has given to another
  // club is followed by its GameChanger id, or linked to none, never to the club the id now names,
  // not even by its name (`clubMatch`).
  const teams = withPicksRead(picked, scoutTeams);
  // The link already exists: an age group names the League Standings seasons that belong to it.
  // Reusing it means the two halves cannot disagree about which games are the same season's.
  const claiming = ageGroups.filter((group) => group.seasonIds.includes(seasonId));
  const seasonLinked = claiming.length > 0;
  const linkedGroups = new Set(claiming.map((group) => group.id));
  /*
   * The other pages of the same squad years, for the clubs a person linked a league team to in
   * Settings and nothing else. A club GameChanger lists at another age files its games on that
   * age's page: the Cincinnati Hornets' fall team is listed at 8U, and its copy of the league's 9U
   * game on 25 September sat on the 8U page, where this never looked. Only a linked club, since the
   * link says which club it is: by name alone, another page's "Aces" is as likely the same
   * organisation's older squad, playing its own game that day.
   */
  const claimedYears = new Set(
    claiming.map(ageGroupYear).filter((year): year is number => year !== undefined)
  );
  const yearGroups = new Set(
    ageGroups
      .filter((group) => {
        const year = ageGroupYear(group);
        return !linkedGroups.has(group.id) && year !== undefined && claimedYears.has(year);
      })
      .map((group) => group.id)
  );
  const linkedClubIds = new Set(
    teams.map((team) => team.scoutTeamId).filter((id): id is string => id !== undefined)
  );

  const leagueNameById = new Map(teams.map((team) => [team.id, team.name]));
  const leagueTeamById = new Map(teams.map((team) => [team.id, team]));
  /** A league team by id, or one standing in for an id the roster has lost, known by the id. */
  const leagueTeamOf = (teamId: string): TeamBase =>
    leagueTeamById.get(teamId) ?? { id: teamId, name: teamId };
  const scoutTeamById = new Map(scoutTeams.map((team) => [team.id, team]));

  /**
   * Results that could fill a league game: played, filed under an age group that claims this
   * season, and not derived from this very schedule in the first place. That last exclusion is the
   * important one — the pool carries the league's own games, and letting those flow back would be
   * the app confirming its own scores.
   */
  const usable: ScoutGame[] = [];
  const poolByKey = new Map<string, ScoutGame[]>();
  const poolByDate = new Map<string, ScoutGame[]>();
  scoutGames.forEach((game) => {
    if (
      !linkedGroups.has(game.ageGroupId) &&
      !(
        yearGroups.has(game.ageGroupId) &&
        (linkedClubIds.has(game.teamAId) || linkedClubIds.has(game.teamBId))
      )
    ) {
      return;
    }
    if (game.id.startsWith(LEAGUE_GAME_PREFIX)) return;
    if (!isScoutGamePlayed(game)) return;
    /*
     * And not a score on a day that has not happened. You cannot score a game early, so a row like
     * that is somebody's mistake or somebody's invention — and offering it here writes it into the
     * league's own book marked final, which is the one place it does real damage. `excluded` is
     * deliberately not checked: a cross-age tournament game is kept out of the ratings and is
     * still a game the league played and wants the score of.
     */
    if (isDatedAhead(game, today)) return;
    const date = normalizeDateInput(game.date ?? "");
    if (!date) return;
    const teamA = scoutTeamById.get(game.teamAId);
    const teamB = scoutTeamById.get(game.teamBId);
    if (!teamA || !teamB || teamA.id === teamB.id) return;

    usable.push(game);
    const key = matchKey(teamNameKey(teamA.name), teamNameKey(teamB.name), date);
    const keyed = poolByKey.get(key);
    if (keyed) keyed.push(game);
    else poolByKey.set(key, [game]);
    // The same results indexed by day alone, for the second pass over the names that did not
    // line up exactly.
    const dated = poolByDate.get(date);
    if (dated) dated.push(game);
    else poolByDate.set(date, [game]);
  });
  /*
   * In the order they were played, where the pull knows when each started, so a doubleheader's
   * results go to the schedule's two games first to first: GameChanger's ids say nothing of which
   * came first. Then by id, so it is zipped the same way every time this runs.
   */
  const byStart = (a: ScoutGame, b: ScoutGame) =>
    (a.startTs ?? "").localeCompare(b.startTs ?? "") || a.id.localeCompare(b.id);
  poolByKey.forEach((bucket) => bucket.sort(byStart));
  poolByDate.forEach((bucket) => bucket.sort(byStart));

  /** League games grouped the same way, so both sides of a doubleheader can be counted. */
  const leagueByKey = new Map<string, Matchup[]>();
  const leagueDates = new Map<string, string>();
  matchups.forEach((matchup) => {
    const date = normalizeDateInput(matchup.date ?? "");
    if (!date) return;
    const awayName = leagueNameById.get(matchup.away);
    const homeName = leagueNameById.get(matchup.home);
    if (!awayName || !homeName) return;
    const key = matchKey(teamNameKey(awayName), teamNameKey(homeName), date);
    leagueDates.set(matchup.id, date);
    const bucket = leagueByKey.get(key);
    if (bucket) bucket.push(matchup);
    else leagueByKey.set(key, [matchup]);
  });

  const rows: LeagueFillRow[] = [];
  const claimed = new Set<string>();
  /** League games the exact pass could not speak to; the name pass gets a turn at these. */
  const leftovers: Matchup[] = [];
  /** And the ones neither pass could reach — nothing in the pool is this game. */
  const unmatchedLeagueGames: Matchup[] = [];

  /**
   * The other club's own version of a pool result, lined up the same way, where its schedule gives
   * a different score (`ScoutGame.reportedByB`); side A's schedule is the one the row came off.
   */
  const versionsOf = (
    game: ScoutGame,
    awayIsA: boolean,
    teamA: ScoutTeam,
    teamB: ScoutTeam
  ): Pick<Alignment, "reportedBy" | "alternative"> => {
    const byB = game.reportedByB;
    const reportedBy = (game.scoreFromB ? teamB : teamA).name;
    if (!byB || (byB.teamAScore === game.teamAScore && byB.teamBScore === game.teamBScore)) {
      return { reportedBy };
    }
    return {
      reportedBy,
      alternative: {
        awayRuns: awayIsA ? byB.teamAScore : byB.teamBScore,
        homeRuns: awayIsA ? byB.teamBScore : byB.teamAScore,
        reportedBy: teamB.name,
      },
    };
  };

  /**
   * Lines a pool result up with a league game, or says it is not that game (null), or that it is
   * and nothing says which way round (`EitherWay`).
   */
  const align = (game: ScoutGame, matchup: Matchup): Alignment | EitherWay | null => {
    const teamA = scoutTeamById.get(game.teamAId);
    const teamB = scoutTeamById.get(game.teamBId);
    if (!teamA || !teamB) return null;
    const away = leagueTeamOf(matchup.away);
    const home = leagueTeamOf(matchup.home);

    // The pool stores the pulled team first, not the home team, so both orders are tried and the
    // sides are decided by who each team is rather than by where it sits.
    const asListed = { away: clubMatch(away, teamA), home: clubMatch(home, teamB) };
    const reversed = { away: clubMatch(away, teamB), home: clubMatch(home, teamA) };
    const listedFit = fitOf(asListed.away, asListed.home);
    const reversedFit = fitOf(reversed.away, reversed.home);
    if (listedFit === null && reversedFit === null) return null;

    const lineUp = (awayIsA: boolean): Alignment | null => {
      const fit = awayIsA ? asListed : reversed;
      if (!fit.away || !fit.home) return null;
      return {
        awayRuns: (awayIsA ? game.teamAScore : game.teamBScore)!,
        homeRuns: (awayIsA ? game.teamBScore : game.teamAScore)!,
        strength: fit.away !== "similar" && fit.home !== "similar" ? "exact" : "similar",
        poolAwayName: (awayIsA ? teamA : teamB).name,
        poolHomeName: (awayIsA ? teamB : teamA).name,
        awayLinked: fit.away === "linked",
        homeLinked: fit.home === "linked",
        ...versionsOf(game, awayIsA, teamA, teamB),
      };
    };
    /*
     * Two league teams the pool reads as one name, "Heat (Coach A)" and "Heat (Coach B)" or
     * "Wolves 9U" and "Wolves 10U", fit either club, so both ways round fit. The way the pool
     * listed it was taken whenever it fitted at all, and the pool lists the pulled club first,
     * which says nothing of who was home: the score went in backwards, ticked, even with both teams
     * linked to their clubs in Settings and the other way round the one the links named. The way
     * round that fits better is taken, then the one whose clubs' GameChanger names are nearer the
     * teams'; with nothing to choose, both ways are handed back rather than one guessed.
     */
    if (listedFit !== reversedFit) return lineUp((listedFit ?? -1) > (reversedFit ?? -1));
    const listedNames = nameNearness(away.name, teamA) + nameNearness(home.name, teamB);
    const reversedNames = nameNearness(away.name, teamB) + nameNearness(home.name, teamA);
    if (listedNames !== reversedNames) return lineUp(listedNames > reversedNames);
    const [listed, turned] = [lineUp(true), lineUp(false)];
    return listed && turned ? { either: [listed, turned] } : null;
  };

  /** A league game the pool cannot settle, said so: it carries no result, and is never written. */
  const unclear = (matchup: Matchup, detail: string): LeagueFillRow => ({
    matchupId: matchup.id,
    date: matchup.date,
    awayTeamId: matchup.away,
    awayName: leagueNameById.get(matchup.away) ?? matchup.away,
    homeTeamId: matchup.home,
    homeName: leagueNameById.get(matchup.home) ?? matchup.home,
    awayRuns: 0,
    homeRuns: 0,
    action: "ambiguous",
    detail,
  });

  /** Turns one aligned result into the row the panel shows. */
  const rowFor = (matchup: Matchup, game: ScoutGame, aligned: Alignment): LeagueFillRow => {
    const awayName = leagueNameById.get(matchup.away) ?? matchup.away;
    const homeName = leagueNameById.get(matchup.home) ?? matchup.home;
    const log = logs[matchup.id];
    const currentAway = runsText(log, "away");
    const currentHome = runsText(log, "home");
    const recorded = hasRecordedRuns(log);
    const isRecorded = (runs: Runs) => holdsRuns(log, runs);
    /*
     * Where the league already has the other club's version, that is the one the row shows: the
     * league agrees with a club's own schedule, and nothing is to be done.
     */
    const fit: Alignment =
      aligned.alternative && !isRecorded(aligned) && isRecorded(aligned.alternative)
        ? {
            ...aligned,
            awayRuns: aligned.alternative.awayRuns,
            homeRuns: aligned.alternative.homeRuns,
            reportedBy: aligned.alternative.reportedBy,
            alternative: {
              awayRuns: aligned.awayRuns,
              homeRuns: aligned.homeRuns,
              reportedBy: aligned.reportedBy,
            },
          }
        : aligned;
    const same = isRecorded(fit);
    const other = fit.alternative;
    /*
     * The two clubs' schedules disagreeing is common and mostly a run either way: 817 of 8,188
     * two-sided games on the 9U 2027 page of 26 September, 633 of them a run apart or less. Where
     * they agree on the winner that only says which score to write, so the fill goes ahead with
     * both shown. A different winner (34) or a tie against a result (33) changes a standings
     * table, and waits for a person to say which.
     */
    const contested =
      other !== undefined &&
      winnerOf(other.awayRuns, other.homeRuns) !== winnerOf(fit.awayRuns, fit.homeRuns);

    // A looser name match only ever holds back a fill. A game already scored still reads as a
    // disagreement or as nothing to do, because that judgement is about the runs, not the names.
    const action: LeagueFillAction = same
      ? "unchanged"
      : recorded
        ? "overwrite"
        : contested
          ? "disputed"
          : fit.slot !== undefined
            ? "slot"
            : fit.strength === "exact"
              ? "fill"
              : "suggested";

    const differing: string[] = [];
    if (
      fit.slot === undefined &&
      !fit.awayLinked &&
      teamNameKey(fit.poolAwayName) !== teamNameKey(awayName)
    ) {
      differing.push(`${awayName} is “${fit.poolAwayName}” in the pool`);
    }
    if (
      fit.slot === undefined &&
      !fit.homeLinked &&
      teamNameKey(fit.poolHomeName) !== teamNameKey(homeName)
    ) {
      differing.push(`${homeName} is “${fit.poolHomeName}” in the pool`);
    }

    const details: string[] = [];
    if (action === "overwrite") {
      details.push(
        `Already recorded as ${currentAway}–${currentHome}${isFinal(log) ? " and marked final" : ""}.`
      );
    } else if (action === "unchanged" && !isFinal(log)) {
      details.push("Same score, not yet marked final.");
    }
    if (fit.slot !== undefined) details.push(fit.slot);
    else if (differing.length > 0 && action !== "overwrite" && action !== "unchanged") {
      details.push(`${differing.join("; ")}. Check this is the same club before filling it.`);
    }
    if (other) {
      details.push(
        `The two clubs’ schedules differ: ${possessive(fit.reportedBy)} has ${fit.awayRuns}–${fit.homeRuns}, ${possessive(other.reportedBy)} ${other.awayRuns}–${other.homeRuns}.`
      );
    }
    const detail = details.length > 0 ? details.join(" ") : undefined;

    return {
      matchupId: matchup.id,
      date: matchup.date,
      awayTeamId: matchup.away,
      awayName,
      homeTeamId: matchup.home,
      homeName,
      awayRuns: fit.awayRuns,
      homeRuns: fit.homeRuns,
      ...(other ? { reportedBy: fit.reportedBy, alternative: other } : {}),
      action,
      ...(detail ? { detail } : {}),
      ...(teamNameKey(fit.poolAwayName) === teamNameKey(awayName)
        ? {}
        : { poolAwayName: fit.poolAwayName }),
      ...(teamNameKey(fit.poolHomeName) === teamNameKey(homeName)
        ? {}
        : { poolHomeName: fit.poolHomeName }),
      ...(recorded ? { currentAwayRuns: currentAway, currentHomeRuns: currentHome } : {}),
      ...poolGameOf(game),
    };
  };

  /**
   * The row for a result lined up with a game. One that fits either way round (`EitherWay`) is the
   * league's own score where the game already has it one way round, with nothing to do. Otherwise
   * it cannot be told, and still carries what the pool settles whichever way round: which game it
   * is, and when it started, which the schedule takes (`startsFromFill`).
   */
  const rowOf = (
    matchup: Matchup,
    game: ScoutGame,
    aligned: Alignment | EitherWay
  ): LeagueFillRow => {
    if (!("either" in aligned)) return rowFor(matchup, game, aligned);
    const log = logs[matchup.id];
    const recordedWay = aligned.either.find(
      (way) =>
        holdsRuns(log, way) || (way.alternative !== undefined && holdsRuns(log, way.alternative))
    );
    if (recordedWay) return rowFor(matchup, game, recordedWay);
    const currentAway = runsText(log, "away");
    const currentHome = runsText(log, "home");
    const recorded = hasRecordedRuns(log);
    return {
      ...unclear(
        matchup,
        recorded
          ? `${EITHER_WAY} Already recorded as ${currentAway}–${currentHome}${isFinal(log) ? " and marked final" : ""}, which it is neither way round. Link the teams to their clubs in Settings and the two are set side by side.`
          : `${EITHER_WAY} Link the teams to their clubs in Settings and it fills.`
      ),
      ...(recorded ? { currentAwayRuns: currentAway, currentHomeRuns: currentHome } : {}),
      ...poolGameOf(game),
    };
  };

  /** How many league games each league team has on each day, for the slot pass below. */
  const leagueGamesOn = new Map<string, number>();
  matchups.forEach((matchup) => {
    const date = leagueDates.get(matchup.id);
    if (!date) return;
    [matchup.away, matchup.home].forEach((teamId) => {
      const key = `${teamId}@${date}`;
      leagueGamesOn.set(key, (leagueGamesOn.get(key) ?? 0) + 1);
    });
  });

  /**
   * The last look at a league game neither pass could see: a club's own row of it against a slot.
   *
   * A GameChanger schedule that was never told the opponent files the game against a slot, "TBD-
   * 09/25/26, 7:15 PM", and when the other club's own schedule is not in the pool nothing names the
   * game at all: 513 Force - Bouley's 0-13 at the Cincinnati Hornets on 25 September looked like a
   * game still to play. The same club — by the Settings link or by its exact name — off its own
   * schedule, on the day, against a slot and nothing else, where that is the club's only league game
   * that day and its only such row: that is offered, never ticked. Slots only: with each real game
   * on the 9U 2027 page hidden in turn, taking stand-ins as well offered a different game in its
   * place 9.1% of the time, slots alone 1.5%.
   *
   * Read per club, as the pool's own pairing is (`leagueCopiesFiledAgainstNobody`): each club's
   * schedule holds its own copy. Both copies agreeing are one row; disagreeing about the winner,
   * both versions are offered as a dispute.
   */
  const slotCopy = (matchup: Matchup, sameDay: readonly ScoutGame[]): boolean => {
    const date = leagueDates.get(matchup.id);
    if (!date) return false;
    type Copy = {
      game: ScoutGame;
      club: ScoutTeam;
      slot: ScoutTeam;
      own: number;
      opponent: number;
    };
    const copiesOf = (leagueTeam: TeamBase): Copy[] | null => {
      if (leagueGamesOn.get(`${leagueTeam.id}@${date}`) !== 1) return [];
      const copies: Copy[] = [];
      sameDay.forEach((game) => {
        (
          [
            [game.teamAId, game.teamBId],
            [game.teamBId, game.teamAId],
          ] as const
        ).forEach(([clubId, otherId]) => {
          const club = scoutTeamById.get(clubId);
          const slot = scoutTeamById.get(otherId);
          if (!club || !slot?.placeholder) return;
          const match = clubMatch(leagueTeam, club);
          if (match !== "linked" && match !== "exact") return;
          const schedule = game.source?.teamId;
          if (!schedule || !(club.gcTeams ?? []).some((link) => link.teamId === schedule)) return;
          const seen = scoreSeenBy(game, clubId);
          if (seen) copies.push({ game, club, slot, own: seen.own, opponent: seen.opponent });
        });
      });
      // Two rows of the club's against slots that day: nothing says which is the league's.
      return copies.length > 1 ? null : copies;
    };
    const awayCopies = copiesOf(leagueTeamOf(matchup.away));
    const homeCopies = copiesOf(leagueTeamOf(matchup.home));
    if (awayCopies === null || homeCopies === null) return false;
    const fromAway = awayCopies[0];
    const fromHome = homeCopies[0];
    const first = fromAway ?? fromHome;
    if (!first) return false;

    const versionOf = (copy: Copy, clubIsAway: boolean) => ({
      awayRuns: clubIsAway ? copy.own : copy.opponent,
      homeRuns: clubIsAway ? copy.opponent : copy.own,
      reportedBy: copy.club.name,
    });
    const main = versionOf(first, first === fromAway);
    const second = fromAway && fromHome ? versionOf(fromHome, false) : undefined;
    const agree =
      !second || (second.awayRuns === main.awayRuns && second.homeRuns === main.homeRuns);
    const awayName = leagueNameById.get(matchup.away) ?? matchup.away;
    const homeName = leagueNameById.get(matchup.home) ?? matchup.home;
    const note = (copy: Copy) =>
      `${possessive(copy.club.name)} own schedule has this game against “${copy.slot.name}”`;
    [fromAway, fromHome].forEach((copy) => copy && claimed.add(copy.game.id));
    rows.push(
      rowFor(matchup, first.game, {
        awayRuns: main.awayRuns,
        homeRuns: main.homeRuns,
        strength: "similar",
        poolAwayName: first === fromAway ? first.club.name : first.slot.name,
        poolHomeName: first === fromAway ? first.slot.name : first.club.name,
        awayLinked: false,
        homeLinked: false,
        reportedBy: main.reportedBy,
        ...(agree ? {} : { alternative: second }),
        slot: `${[fromAway, fromHome]
          .filter((copy): copy is Copy => copy !== undefined)
          .map(note)
          .join(", and ")}: ${
          fromAway && fromHome ? "both clubs’" : "the club’s"
        } only league game that day, and ${
          fromAway && fromHome ? `the one ${awayName} at ${homeName}` : "nothing else names it"
        }.`,
      })
    );
    return true;
  };

  // ---------- First pass: the names agree ----------

  leagueByKey.forEach((leagueGames, key) => {
    const results = poolByKey.get(key) ?? [];
    if (results.length === 0) {
      leftovers.push(...leagueGames);
      return;
    }

    /**
     * A pair can meet twice on one day, and youth baseball schedules doubleheaders constantly.
     * When both sides count the same, the games are paired in order — the only ordering either
     * side offers. When they do not, nothing here can say which result belongs to which game, and
     * a fifty-fifty guess about a score is not worth making.
     */
    if (results.length !== leagueGames.length) {
      leagueGames.forEach((matchup) => {
        rows.push(
          unclear(
            matchup,
            results.length > leagueGames.length
              ? `${results.length} results for this pairing on this date, but ${leagueGames.length} game${leagueGames.length === 1 ? "" : "s"} on the schedule.`
              : `${leagueGames.length} games for this pairing on this date, but only ${results.length} result${results.length === 1 ? "" : "s"}.`
          )
        );
      });
      return;
    }

    /*
     * In order, but for a game that already holds one of the day's results: that result is its,
     * whichever row of the schedule it was typed into. A scorer who put the first game played
     * into the schedule's second row had the pair read in order all the same: the row with nothing
     * in it was offered the first result, which is the one already there, and the row holding it
     * was offered the second as an overwrite, left unticked. Filled as offered, both rows held the
     * first game and the second was never recorded.
     */
    const resultOf = new Map<string, ScoutGame>();
    const taken = new Set<ScoutGame>();
    if (leagueGames.length > 1) {
      leagueGames.forEach((matchup) => {
        const log = logs[matchup.id];
        if (!hasRecordedRuns(log)) return;
        const held = results.find((result) => {
          if (taken.has(result)) return false;
          const fit = align(result, matchup);
          if (!fit) return false;
          return ("either" in fit ? fit.either : [fit]).some(
            (way) =>
              holdsRuns(log, way) ||
              (way.alternative !== undefined && holdsRuns(log, way.alternative))
          );
        });
        if (!held) return;
        taken.add(held);
        resultOf.set(matchup.id, held);
      });
    }
    const inOrder = results.filter((result) => !taken.has(result));
    leagueGames.forEach((matchup) => {
      const result = resultOf.get(matchup.id) ?? inOrder.shift();
      if (!result) {
        leftovers.push(matchup);
        return;
      }
      const fit = align(result, matchup);
      if (!fit) {
        leftovers.push(matchup);
        return;
      }
      // The result is this game's whichever way round, so no other game is offered it.
      claimed.add(result.id);
      rows.push(rowOf(matchup, result, fit));
    });
  });

  // ---------- Second pass: the same club, spelled differently ----------

  /**
   * The league and GameChanger rarely agree on how long a club's name is, and a league game left
   * unmatched is indistinguishable from one that simply has not been played — which is what makes
   * the silence dangerous. So every leftover gets a second look against the results on its own
   * day, under the looser name rule, and anything that lines up is offered rather than applied.
   */
  leftovers.forEach((matchup) => {
    const date = leagueDates.get(matchup.id);
    const sameDay = (date ? (poolByDate.get(date) ?? []) : []).filter(
      (game) => !claimed.has(game.id)
    );

    const candidates = sameDay
      .map((game) => ({ game, fit: align(game, matchup) }))
      .filter((candidate): candidate is { game: ScoutGame; fit: Alignment | EitherWay } =>
        Boolean(candidate.fit)
      );

    if (candidates.length === 0) {
      if (!slotCopy(matchup, sameDay)) unmatchedLeagueGames.push(matchup);
      return;
    }
    if (candidates.length > 1) {
      // Two clubs close enough to this game's names played on this day. Naming which is which is
      // the reader's call, and there is nothing here to make it with.
      rows.push(
        unclear(
          matchup,
          `${candidates.length} results on this date could be this game, under names close to these.`
        )
      );
      return;
    }

    const only = candidates[0]!;
    claimed.add(only.game.id);
    rows.push(rowOf(matchup, only.game, only.fit));
  });

  // Schedule order, so the review reads the way the season does.
  const orderOf = new Map(matchups.map((matchup, index) => [matchup.id, index]));
  rows.sort((a, b) => (orderOf.get(a.matchupId) ?? 0) - (orderOf.get(b.matchupId) ?? 0));

  /*
   * The results between two of the league's own linked clubs on no day the schedule already has
   * those two meet: the games the schedule is missing. Every result a league game took is on such a
   * day, and so is the second game of a doubleheader the league scheduled once, which is as likely
   * a scrimmage as a league game and is left to be added by hand. Read off the same usable
   * results, so a game of the league's own making, a day ahead or an unplayed one is never offered.
   */
  /*
   * A club two league teams are linked to is a clash, which neither link stands for, so a result
   * of that club's is offered to neither: taking one would add a game to whichever team was listed
   * last.
   */
  const teamOfClub = new Map<string, string>();
  const clashing = new Set<string>();
  teams.forEach((team) => {
    if (!team.scoutTeamId) return;
    if (teamOfClub.has(team.scoutTeamId)) clashing.add(team.scoutTeamId);
    teamOfClub.set(team.scoutTeamId, team.id);
  });
  clashing.forEach((clubId) => teamOfClub.delete(clubId));
  const scheduled = scheduledOn(matchups);
  const tournamentOf = tournamentReason(scoutGames, new Set(teamOfClub.keys()));
  /*
   * Each team the schedule has playing on each day, "ACES@5/1". A day of the league's own clubs
   * alone is the league's (`tournamentReason`), which suits a start, with no schedule to say which
   * of them the league played that day. Fill has the schedule: a meeting on a day it has either
   * team playing another of its games is as likely a scrimmage as a doubleheader's second game, and
   * starts unticked. Read by the start's rule alone, it started ticked, to go in final at a tap.
   */
  const playingOn = new Set(
    matchups.flatMap((matchup) => {
      const date = normalizeDateInput(matchup.date ?? "");
      return [`${matchup.away}@${date}`, `${matchup.home}@${date}`];
    })
  );
  const besideAScheduledGame = (away: string, home: string, date: string) =>
    playingOn.has(`${away}@${date}`) || playingOn.has(`${home}@${date}`);
  /*
   * The schedule's last day, on the season's own calendar: a meeting of two of the league's clubs
   * after it passes the tournament checks when a playoff round is played one game a day, and
   * ticked, it went into the standings that seeded the bracket.
   */
  const startMonth = seasonStartMonth(matchups.map((matchup) => matchup.date));
  const lastScheduled = Math.max(
    ...matchups
      .map((matchup) => parseDateValue(matchup.date, startMonth))
      .filter((value) => Number.isFinite(value)),
    Number.NEGATIVE_INFINITY
  );
  const afterTheSchedule = (date: string) => {
    const value = parseDateValue(date, startMonth);
    return Number.isFinite(value) && value > lastScheduled;
  };
  const missing: LeagueMissingGame[] = usable
    .flatMap((game) => {
      const away = teamOfClub.get(game.teamAId);
      const home = teamOfClub.get(game.teamBId);
      const date = normalizeDateInput(game.date ?? "");
      if (!away || !home) return [];
      if (scheduled.has(`${pairKey(away, home)}@${date}`)) return [];
      const tournament =
        tournamentOf(game) ??
        (besideAScheduledGame(away, home, date)
          ? "One of the two has another game on the schedule that day, so this one was likely a scrimmage."
          : afterTheSchedule(date)
            ? "Played after the last game on the schedule, so it was likely a playoff game."
            : undefined);
      return [
        {
          scoutGameId: game.id,
          date,
          awayTeamId: away,
          homeTeamId: home,
          awayName: leagueNameById.get(away) ?? away,
          homeName: leagueNameById.get(home) ?? home,
          awayRuns: game.teamAScore ?? 0,
          homeRuns: game.teamBScore ?? 0,
          ...(tournament ? { tournament } : {}),
          ...(game.startTs ? { startTs: game.startTs } : {}),
          order: `${game.date ?? ""} ${game.startTs ?? ""} ${game.id}`,
        },
      ];
    })
    .sort((a, b) => a.order.localeCompare(b.order))
    .map(({ order: _order, ...game }) => game);

  return {
    rows,
    missing,
    unmatched: unmatchedLeagueGames.length,
    unusedResults: usable.length - claimed.size,
    seasonLinked,
  };
};

/**
 * The games of `plan.missing` a person chose (`scoutGameIds`, those of them to swap in `swapped`),
 * as the league's own: each a game on the schedule with its score entered and final. Ids are made
 * by `makeId`, one per game.
 *
 * A game whose two teams `schedule` has meeting that day is left out: the schedule as it is when
 * the review is applied, which may have gained the game since the plan was made, typed in by hand
 * or arrived from another device, and adding it again would count it twice.
 */
export const missingGamesToAdd = (
  plan: LeagueFillPlan,
  schedule: readonly Matchup[],
  scoutGameIds: readonly string[],
  swapped: readonly string[],
  innings: number,
  makeId: (index: number) => string,
  /** Those picked that are moved instead (`movesToApply`), so they are not added as well. */
  moved: readonly string[] = []
): { matchups: Matchup[]; logs: Record<string, GameLog> } => {
  const chosen = new Set(scoutGameIds);
  const moving = new Set(moved);
  const turned = new Set(swapped);
  const scheduled = scheduledOn(schedule);
  const matchups: Matchup[] = [];
  const logs: Record<string, GameLog> = {};
  (plan.missing ?? []).forEach((game) => {
    if (!chosen.has(game.scoutGameId) || moving.has(game.scoutGameId)) return;
    if (scheduled.has(`${pairKey(game.awayTeamId, game.homeTeamId)}@${game.date}`)) return;
    const swap = turned.has(game.scoutGameId);
    const id = makeId(matchups.length);
    matchups.push({
      id,
      date: game.date,
      away: swap ? game.homeTeamId : game.awayTeamId,
      home: swap ? game.awayTeamId : game.homeTeamId,
      ...(game.startTs ? { startTs: game.startTs } : {}),
    });
    logs[id] = {
      ...blankLog(String(innings)),
      awayRuns: String(swap ? game.homeRuns : game.awayRuns),
      homeRuns: String(swap ? game.awayRuns : game.homeRuns),
      isFinal: true,
    };
  });
  return { matchups, logs };
};

/**
 * The rows this would act on without being asked: a plain fill, and nothing else. A suggestion
 * rests on two names that are not the same string, so it waits to be ticked.
 */
export const defaultFillSelection = (plan: LeagueFillPlan): string[] =>
  plan.rows.filter((row) => row.action === "fill").map((row) => row.matchupId);

/**
 * Whether a game's log still holds what a plan was made from: the runs in its two boxes, as typed,
 * and whether it is final, which is all the plan reads of it.
 */
const asSeen = (now: RecordedRuns | undefined, seen: RecordedRuns | undefined): boolean =>
  runsText(now, "away") === runsText(seen, "away") &&
  runsText(now, "home") === runsText(seen, "home") &&
  Boolean(now?.isFinal) === Boolean(seen?.isFinal);

/**
 * Writes the chosen rows into the league's logs and returns a new map. Runs and the final flag are
 * all it sets: everything else a log can hold is left exactly as it was, so a game that already
 * had hits or strikeouts typed against it keeps them.
 *
 * A game whose runs or final mark have changed since the plan was made (`seen`) is left as it is
 * and counted as `changed`. The plan is made from the scores as they stood when it was asked for,
 * and on a member's device the server's answer can take many seconds to come, while the panel on
 * any device stays open as scores are typed: a "fill" row was a game with nothing recorded, and a
 * score typed in since is the person's word, not a gap for the pool to fill over.
 */
export const applyLeagueScoreFill = (
  plan: LeagueFillPlan,
  selected: Iterable<string>,
  logs: Record<string, GameLog>,
  defaultInnings: number,
  /** Rows to fill with the other club's version (`LeagueFillRow.alternative`) rather than the first. */
  otherVersion: Iterable<string> = [],
  /** The logs the plan was made from; the logs as they are, where it was made from them. */
  seen: Record<string, RecordedRuns> = logs
): { logs: Record<string, GameLog>; filled: number; changed: number } => {
  const wanted = new Set(selected);
  const theOther = new Set(otherVersion);
  const byMatchup = new Map(plan.rows.map((row) => [row.matchupId, row]));
  const next = { ...logs };
  let filled = 0;
  let changed = 0;

  wanted.forEach((matchupId) => {
    const row = byMatchup.get(matchupId);
    // Ambiguous rows carry no result, so there is nothing to write even if one is asked for.
    if (!row || row.action === "ambiguous") return;
    if (!asSeen(logs[matchupId], seen[matchupId])) {
      changed += 1;
      return;
    }
    const current = next[matchupId] ?? blankLog(String(defaultInnings));
    const runs = theOther.has(matchupId) && row.alternative ? row.alternative : row;
    next[matchupId] = {
      ...current,
      awayRuns: String(runs.awayRuns),
      homeRuns: String(runs.homeRuns),
      isFinal: true,
    };
    filled += 1;
  });

  return { logs: next, filled, changed };
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** One line for the toast, saying what was written and what was deliberately left alone. */
export const summarizeLeagueFill = (
  plan: LeagueFillPlan,
  filled: number,
  /** Games picked to fill whose score changed here after the plan was made (`applyLeagueScoreFill`). */
  changed = 0
): string => {
  const left = plan.rows.filter((row) => row.action === "overwrite").length;
  const offered = plan.rows.filter(
    (row) => row.action === "suggested" || row.action === "slot" || row.action === "disputed"
  ).length;
  const unclear = plan.rows.filter((row) => row.action === "ambiguous").length;
  const parts = [`Filled ${plural(filled, "game")}`];
  if (changed > 0) parts.push(`${changed} changed here since, left as they are`);
  if (offered > 0) parts.push(`${offered} still to confirm`);
  if (left > 0) parts.push(`${left} left as entered`);
  if (unclear > 0) parts.push(`${unclear} could not be told apart`);
  if (plan.unmatched > 0) parts.push(`${plan.unmatched} with no result yet`);
  return `${parts.join(" · ")}.`;
};

/** A game the schedule has, not played on its day, that the pool shows played on another. */
export type MovedGame = {
  /** The pool's game, among `LeagueFillPlan.missing`. */
  scoutGameId: string;
  /** The schedule's game it is. */
  matchupId: string;
  from: string;
  to: string;
};

/**
 * The games the schedule is missing that are really one of its own games played on another day: a
 * rainout's make-up. Worked out on the device from the Fill answer it already has. A played game
 * between two teams is paired with the schedule's one game between them that is still unscored,
 * fell on an earlier day, is not being filled (`filling`, the rows ticked to fill) and has no
 * result of its own day in the plan; where there are two such games, or two played games for one,
 * nothing is paired, since which is which is not for a guess.
 */
export const movedGames = (
  plan: LeagueFillPlan,
  schedule: readonly Matchup[],
  logs: Readonly<Record<string, RecordedRuns>>,
  filling: Iterable<string>
): MovedGame[] => {
  const startMonth = seasonStartMonth(schedule.map((game) => game.date));
  const order = (date: string) => parseDateValue(date, startMonth);
  /*
   * A game the plan found a result for on its own day was played that day, so a later meeting is
   * another game rather than its make-up: moving it would put the later score over the one the
   * pool has for it, or over the one being filled in now, since the logs read here are from before
   * that fill is written. Two results that could each be the game (`ambiguous`) are as good a sign
   * it was played. A name that only looks alike (`suggested`) or a slot is the reader's call, so it
   * stands in the way only once it is ticked.
   */
  const playedOnItsDay = new Set(filling);
  plan.rows.forEach((row) => {
    if (row.action !== "suggested" && row.action !== "slot") playedOnItsDay.add(row.matchupId);
  });
  const candidates = (played: LeagueMissingGame) =>
    schedule.filter(
      (game) =>
        pairKey(game.away, game.home) === pairKey(played.awayTeamId, played.homeTeamId) &&
        !hasRecordedRuns(logs[game.id]) &&
        !playedOnItsDay.has(game.id) &&
        order(game.date) < order(played.date)
    );
  const paired = (plan.missing ?? []).flatMap((played): MovedGame[] => {
    const [only, ...more] = candidates(played);
    return only && more.length === 0
      ? [{ scoutGameId: played.scoutGameId, matchupId: only.id, from: only.date, to: played.date }]
      : [];
  });
  const claims = new Map<string, number>();
  paired.forEach((move) => claims.set(move.matchupId, (claims.get(move.matchupId) ?? 0) + 1));
  return paired.filter((move) => claims.get(move.matchupId) === 1);
};

/**
 * The moves picked from `movedGames`: each schedule game to its new day, with its score, final,
 * the way round the schedule has the two teams, and at the pool game's start (`moved`).
 *
 * Runs and the final flag are all it writes onto the game's log, as `applyLeagueScoreFill` does.
 * Only runs keep a game from moving, so one can move with hits, strikeouts or an innings count of
 * its own already recorded against it, and the log returned here replaces the stored one whole.
 */
export const movesToApply = (
  plan: LeagueFillPlan,
  moved: readonly MovedGame[],
  schedule: readonly Matchup[],
  picked: readonly string[],
  innings: number,
  /** The league's logs as they are, which each moved game's score is written onto. */
  current: Readonly<Record<string, GameLog>>
): {
  dates: Record<string, string>;
  logs: Record<string, GameLog>;
  /**
   * A schedule game as it is once moved: on its new day, at the start the pool's game had, or
   * with none where that had none. A start is its day's: moved with only its date, the game kept
   * the old day's time, shown on its make-up day and listed by it there. The same object for a
   * game not moved.
   */
  moved: (matchup: Matchup) => Matchup;
} => {
  const chosen = new Set(picked);
  const played = new Map((plan.missing ?? []).map((game) => [game.scoutGameId, game]));
  const byId = new Map(schedule.map((game) => [game.id, game]));
  const dates: Record<string, string> = {};
  const starts: Record<string, string | undefined> = {};
  const logs: Record<string, GameLog> = {};
  moved.forEach((move) => {
    const game = played.get(move.scoutGameId);
    const matchup = byId.get(move.matchupId);
    if (!chosen.has(move.scoutGameId) || !game || !matchup) return;
    const sameWay = matchup.away === game.awayTeamId;
    dates[matchup.id] = move.to;
    starts[matchup.id] = game.startTs;
    logs[matchup.id] = {
      ...(current[matchup.id] ?? blankLog(String(innings))),
      awayRuns: String(sameWay ? game.awayRuns : game.homeRuns),
      homeRuns: String(sameWay ? game.homeRuns : game.awayRuns),
      isFinal: true,
    };
  });
  return {
    dates,
    logs,
    moved: (matchup) => {
      const date = dates[matchup.id];
      if (date === undefined) return matchup;
      const { startTs: _old, ...rest } = matchup;
      const startTs = starts[matchup.id];
      return startTs ? { ...rest, date, startTs } : { ...rest, date };
    },
  };
};
